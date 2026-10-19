package main

import (
	"bufio"
	"bytes"
	"encoding/base64"
	"encoding/binary"
	"encoding/json"
	"flag"
	"fmt"
	"image"
	"image/png"
	"io"
	"log"
	"os"
	"os/signal"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"syscall"
	"time"
	"unsafe"

	"github.com/pion/webrtc/v4"
)

type Out struct {
	mu sync.Mutex
	w  *bufio.Writer
}

func (o *Out) send(t byte, parts ...[]byte) {
	n := 0
	for _, p := range parts {
		n += len(p)
	}
	var h [5]byte
	h[0] = t
	binary.BigEndian.PutUint32(h[1:], uint32(n))
	o.mu.Lock()
	defer o.mu.Unlock()
	o.w.Write(h[:])
	for _, p := range parts {
		o.w.Write(p)
	}
	o.w.Flush()
}

func (o *Out) json(v any) {
	b, _ := json.Marshal(v)
	o.send(1, b)
}

type In struct {
	T         string                   `json:"t"`
	Codec     string                   `json:"codec"`
	Fmtp      string                   `json:"fmtp"`
	Profile   string                   `json:"profile"`
	Transport string                   `json:"transport"`
	Kbps      int                      `json:"kbps"`
	Fps       int                      `json:"fps"`
	SDP       string                   `json:"sdp"`
	Candidate *webrtc.ICECandidateInit `json:"candidate"`
	S         uint32                   `json:"s"`
	C         uint32                   `json:"c"`
	D         int                      `json:"d"`
	X         int                      `json:"x"`
	Y         int                      `json:"y"`
	W         int                      `json:"w"`
	H         int                      `json:"h"`
	B         byte                     `json:"b"`
	DX        float64                  `json:"dx"`
	DY        float64                  `json:"dy"`
	Text      string                   `json:"text"`
}

type Console interface {
	Key(keysym, scancode uint32, down bool)
	Pointer(x, y int, mask byte)
	Wheel(dx, dy float64)
	Type(text string)
	CtrlAltDel()
	Fit(w, h int)
	SetClipboard(text string)
}

type Session struct {
	out        *Out
	con        Console
	rfb        *RFB
	db         *DBusSource
	enc        *Encoder
	hw         *HWEncoder
	opus       atomic.Pointer[OpusEncoder]
	stun       string
	pmin, pmax uint16
	dirty      chan struct{}
	mu         sync.Mutex
	transport  string
	rtc        *RTC
	started    bool
	lastKey    time.Time
	frames     atomic.Int64
	bytes      atomic.Int64
	encName    atomic.Value
	glErr      atomic.Bool
	glIn       atomic.Int64
	glTime     atomic.Int64
	glFast     atomic.Int64
	glLast     atomic.Int64
	flipped    atomic.Int32
	audioIn    atomic.Int64
	audioOut   atomic.Int64
	kbps       int
	rateKbps   int
	rateAt     time.Time
	exiting    sync.Once
}

func (s *Session) adapt(bps int) {
	want := min(bps*9/10/1000, s.kbps)
	s.mu.Lock()
	cur := s.rateKbps
	if cur == 0 {
		cur = s.kbps
	}
	if time.Since(s.rateAt) < 3*time.Second || (want > cur*3/4 && want < cur*5/4) {
		s.mu.Unlock()
		return
	}
	s.rateKbps, s.rateAt = want, time.Now()
	s.mu.Unlock()
	log.Printf("bandwidth estimate %d kb/s, encoder now %d kb/s", bps/1000, want)
	s.out.json(map[string]any{"t": "rate", "kbps": want})
	if s.hw != nil {
		s.hw.SetRate(want, 0)
	}
	if s.enc != nil {
		s.enc.SetRate(want, 0)
	}
}

func (s *Session) setFlip(v bool) {
	n := int32(1)
	if v {
		n = 2
	}
	if s.flipped.Swap(n) != n {
		s.out.json(map[string]any{"t": "flip", "v": v})
	}
}

func main() {
	vnc := flag.String("vnc", "", "VNC unix socket")
	dbusAddr := flag.String("dbus", "", "D-Bus address of the VM's display")
	snapshot := flag.Bool("snapshot", false, "print one frame (\"W H\\n\" + BGRX) and exit (D-Bus only)")
	stun := flag.String("stun", "", "STUN server host:port")
	ports := flag.String("ports", "50000-50999", "UDP port range for WebRTC")
	flag.Parse()
	log.SetFlags(0)
	log.SetPrefix("[stream] ")
	out := &Out{w: bufio.NewWriterSize(os.Stdout, 1<<20)}
	s := &Session{out: out, stun: *stun, dirty: make(chan struct{}, 1)}
	if *dbusAddr != "" {
		db, err := DialDBus(*dbusAddr)
		if err != nil {
			fail(out, *snapshot, err)
		}
		if *snapshot {
			os.Exit(snap(db))
		}
		s.db, s.con = db, db
	} else {
		rfb, err := DialRFB(*vnc)
		if err != nil {
			fail(out, false, err)
		}
		s.rfb, s.con = rfb, rfb
	}
	if a, b, ok := strings.Cut(*ports, "-"); ok {
		lo, _ := strconv.Atoi(a)
		hi, _ := strconv.Atoi(b)
		s.pmin, s.pmax = uint16(lo), uint16(hi)
	}
	sig := make(chan os.Signal, 1)
	signal.Notify(sig, syscall.SIGTERM, syscall.SIGINT)
	go func() {
		<-sig
		s.shutdown(0)
	}()
	s.readLoop(os.Stdin)
	s.shutdown(0)
}

func fail(out *Out, raw bool, err error) {
	if raw {
		fmt.Fprintln(os.Stderr, err)
	} else {
		out.json(map[string]any{"t": "error", "msg": err.Error()})
	}
	os.Exit(1)
}

func snap(db *DBusSource) int {
	if err := db.Start(false); err != nil {
		fmt.Fprintln(os.Stderr, err)
		return 1
	}
	defer db.Close()
	for i := 0; i < 30; i++ {
		time.Sleep(100 * time.Millisecond)
		if w, h, px, err := db.Snapshot(); err == nil {
			fmt.Printf("%d %d\n", w, h)
			os.Stdout.Write(px)
			return 0
		}
	}
	fmt.Fprintln(os.Stderr, "no picture from the VM")
	return 1
}

// shutdown is called from several goroutines (stdin EOF, signal, console end); the first one exits the process and the rest wait.
func (s *Session) shutdown(code int) {
	s.exiting.Do(func() { s.doShutdown(code) })
}

func (s *Session) doShutdown(code int) {
	if s.enc != nil {
		s.enc.Stop()
	}
	if s.hw != nil {
		s.hw.Close()
	}
	if o := s.opus.Load(); o != nil {
		o.Close()
	}
	s.mu.Lock()
	if s.rtc != nil {
		s.rtc.Close()
	}
	s.mu.Unlock()
	if s.rfb != nil {
		s.rfb.Close()
	}
	if s.db != nil {
		s.db.Close()
	}
	os.Exit(code)
}

func (s *Session) readLoop(r io.Reader) {
	br := bufio.NewReader(r)
	var h [5]byte
	for {
		if _, err := io.ReadFull(br, h[:]); err != nil {
			return
		}
		p := make([]byte, binary.BigEndian.Uint32(h[1:]))
		if _, err := io.ReadFull(br, p); err != nil {
			return
		}
		var m In
		if h[0] != 1 || json.Unmarshal(p, &m) != nil {
			continue
		}
		s.handle(m)
	}
}

func (s *Session) handle(m In) {
	switch m.T {
	case "hello":
		s.start(m)
	case "answer":
		if r := s.getRTC(); r != nil {
			if err := r.Answer(m.SDP); err != nil {
				log.Printf("answer: %v", err)
				s.useWS()
			}
		}
	case "ice":
		if r := s.getRTC(); r != nil && m.Candidate != nil {
			r.AddCandidate(*m.Candidate)
		}
	case "transport":
		if m.Transport == "ws" {
			s.useWS()
		}
	default:
		s.input(m)
	}
}

func (s *Session) input(m In) {
	switch m.T {
	case "k":
		s.con.Key(m.S, m.C, m.D == 1)
	case "m":
		if s.flipped.Load() == 2 && s.db != nil {
			m.Y = s.db.H - 1 - m.Y
		}
		s.con.Pointer(m.X, m.Y, m.B)
	case "w":
		s.con.Wheel(m.DX, m.DY)
	case "type":
		s.con.Type(m.Text)
	case "cad":
		s.con.CtrlAltDel()
	case "fit":
		s.con.Fit(m.W, m.H)
	case "clip":
		s.con.SetClipboard(m.Text)
	case "idr":
		s.keyframe(false)
	case "rate":
		if s.enc != nil {
			s.enc.SetRate(m.Kbps, m.Fps)
			s.kick()
		}
		if s.hw != nil {
			s.hw.SetRate(m.Kbps, m.Fps)
			s.refresh()
		}
	}
}

func (s *Session) getRTC() *RTC {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.rtc
}

func (s *Session) start(h In) {
	if s.started {
		return
	}
	s.started = true
	codec := h.Codec
	if codec != "h265" && codec != "av1" && codec != "vp9" {
		codec = "h264"
	}
	kbps := h.Kbps
	if kbps <= 0 {
		kbps = 12000
	}
	kbps = min(max(kbps, 500), 80000)
	fps := min(max(h.Fps, 5), 60)
	if h.Fps == 0 {
		fps = 30
	}
	s.kbps = kbps
	onCursor := s.onCursor
	if s.db != nil {
		node := findRenderNode()
		hw, err := NewHWEncoder(node, codec, h.Profile, kbps, fps, s.onAU)
		if err != nil {
			s.out.json(map[string]any{"t": "error", "msg": err.Error()})
			s.shutdown(1)
		}
		s.hw = hw
		s.encName.Store(hw.Name)
		s.out.json(map[string]any{"t": "encoder", "name": hw.Name})
		db := s.db
		db.OnResize = func(w, h int) { s.out.json(map[string]any{"t": "size", "w": w, "h": h}) }
		db.OnCursor = onCursor
		db.OnClipboard = func(text string) { s.out.json(map[string]any{"t": "clip", "text": text}) }
		db.OnGLFrame = s.encodeGL
		db.OnCPUFrame = s.kick
		db.OnAudioInit = func(rate, channels, bits int, isFloat, isSigned bool) {
			if os.Getenv("STREAM_DEBUG") != "" {
				log.Printf("audio init %d Hz, %d ch, %d bit float=%v signed=%v", rate, channels, bits, isFloat, isSigned)
			}
			enc, err := NewOpusEncoder(rate, channels, bits, isFloat, isSigned, 128)
			if err != nil {
				log.Printf("audio: %v", err)
				return
			}
			if old := s.opus.Swap(enc); old != nil {
				old.Close()
			}
		}
		db.OnAudio = func(pcm []byte) {
			s.audioIn.Add(int64(len(pcm)))
			if o := s.opus.Load(); o != nil {
				o.Push(pcm, s.onAudio)
			}
		}
		if err := db.Start(true); err != nil {
			s.out.json(map[string]any{"t": "error", "msg": err.Error()})
			s.shutdown(1)
		}
		s.out.json(map[string]any{"t": "size", "w": db.W, "h": db.H})
		s.out.json(map[string]any{"t": "caps", "audio": true, "clipboard": true, "fit": true})
		go func() {
			err := db.Wait()
			s.out.json(map[string]any{"t": "bye", "msg": err.Error()})
			s.shutdown(0)
		}()
	} else {
		s.enc = &Encoder{
			Codec: codec, Profile: h.Profile, Kbps: kbps, Fps: fps, Render: findRenderNode(),
			OnAU: s.onAU,
			OnInfo: func(name string) {
				s.encName.Store(name)
				s.out.json(map[string]any{"t": "encoder", "name": name})
			},
			OnStall: s.kick,
		}
		s.rfb.OnFrame = s.kick
		s.rfb.OnResize = func(w, h int) { s.out.json(map[string]any{"t": "size", "w": w, "h": h}) }
		s.rfb.OnCursor = onCursor
		s.rfb.OnClipboard = func(text string) { s.out.json(map[string]any{"t": "clip", "text": text}) }
		s.out.json(map[string]any{"t": "size", "w": s.rfb.W, "h": s.rfb.H})
		s.out.json(map[string]any{"t": "caps", "audio": false, "clipboard": true, "fit": true})
		go func() {
			err := s.rfb.Run()
			msg := "console closed"
			if err != nil {
				msg = err.Error()
			}
			s.out.json(map[string]any{"t": "bye", "msg": msg})
			s.shutdown(0)
		}()
	}
	go s.pump()
	go s.statsLoop()
	if h.Transport == "webrtc" {
		s.startRTC(codec, h.Fmtp)
	} else {
		s.useWS()
	}
}

func (s *Session) startRTC(codec, fmtp string) {
	r, offer, err := NewRTC(RTCOptions{
		Codec: codec, Fmtp: fmtp, Stun: s.stun, PortMin: s.pmin, PortMax: s.pmax, Audio: s.db != nil, Kbps: s.kbps,
		OnBitrate:   s.adapt,
		OnCandidate: func(c webrtc.ICECandidateInit) { s.out.json(map[string]any{"t": "ice", "candidate": c}) },
		OnState: func(st string) {
			s.out.json(map[string]any{"t": "rtc", "state": st})
			if st == "connected" {
				s.keyframe(true)
			}
		},
		OnInput: func(b []byte) {
			var m In
			if json.Unmarshal(b, &m) == nil {
				s.input(m)
			}
		},
		OnKeyframe: func() { s.keyframe(false) },
	})
	if err != nil {
		log.Printf("webrtc: %v", err)
		s.out.json(map[string]any{"t": "rtc", "state": "failed", "msg": err.Error()})
		s.useWS()
		return
	}
	s.mu.Lock()
	s.transport, s.rtc = "webrtc", r
	s.mu.Unlock()
	s.out.json(map[string]any{"t": "offer", "sdp": offer.SDP})
}

func (s *Session) useWS() {
	s.mu.Lock()
	r := s.rtc
	s.rtc, s.transport = nil, "ws"
	s.mu.Unlock()
	if r != nil {
		go r.Close()
	}
	s.out.json(map[string]any{"t": "transport", "v": "ws"})
	s.keyframe(true)
}

func (s *Session) sinkReady() bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.transport == "ws" || (s.rtc != nil && s.rtc.Ready())
}

func (s *Session) keyframe(force bool) {
	if s.hw != nil {
		s.mu.Lock()
		if !force && time.Since(s.lastKey) < 700*time.Millisecond {
			s.mu.Unlock()
			return
		}
		s.lastKey = time.Now()
		s.mu.Unlock()
		s.hw.RequestKeyframe()
		s.refresh()
		return
	}
	if s.enc != nil && s.enc.RequestKeyframe(force) {
		s.kick()
	}
}

func (s *Session) refresh() {
	if s.db != nil && s.sinkReady() {
		go s.db.Refresh()
	}
}

func (s *Session) encodeGL(g *glScanout) {
	s.glIn.Add(1)
	now := time.Now().UnixNano()
	if d := now - s.glLast.Swap(now); d < int64(20*time.Millisecond) {
		s.glFast.Add(1)
	}
	if !s.sinkReady() {
		return
	}
	t := time.Now()
	defer func() { s.glTime.Add(int64(time.Since(t))) }()
	s.setFlip(g.flip)
	if err := s.hw.PushDMABUF(g.fd, g.w, g.h, g.stride, g.fourcc, g.modifier, false); err != nil && !s.glErr.Swap(true) {
		log.Printf("encode: %v", err)
	}
}

func (s *Session) kick() {
	select {
	case s.dirty <- struct{}{}:
	default:
	}
}

func (s *Session) pump() {
	var buf []byte
	var last time.Time
	for range s.dirty {
		if !s.sinkReady() {
			continue
		}
		if s.db != nil {
			if wait := 8*time.Millisecond - time.Since(last); wait > 0 {
				time.Sleep(wait)
			}
			last = time.Now()
			s.db.CPUFrame(func(p unsafe.Pointer, w, h, stride int, rgb bool) {
				s.setFlip(false)
				if err := s.hw.PushCPU(p, w, h, stride, rgb); err != nil && !s.glErr.Swap(true) {
					log.Printf("encode: %v", err)
				}
			})
			continue
		}
		w, h, b := s.rfb.Snapshot(buf)
		buf = b
		if w < 16 || h < 16 {
			continue
		}
		s.enc.Frame(w, h, buf)
	}
}

func (s *Session) onAU(au AU) {
	s.frames.Add(1)
	s.bytes.Add(int64(len(au.Data)))
	s.mu.Lock()
	t, r := s.transport, s.rtc
	s.mu.Unlock()
	if t == "ws" {
		var h [9]byte
		if au.Key {
			h[0] = 1
		}
		binary.BigEndian.PutUint64(h[1:], uint64(au.TS.UnixMicro()))
		s.out.send(2, h[:], au.Data)
	} else if r != nil {
		r.Write(au)
	}
}

func (s *Session) onAudio(pkt []byte) {
	s.audioOut.Add(1)
	if r := s.getRTC(); r != nil {
		r.WriteAudio(pkt, 10*time.Millisecond)
	}
}

func (s *Session) onCursor(c Cursor) {
	if c.W == 0 || c.H == 0 {
		s.out.json(map[string]any{"t": "cursor", "w": 0, "h": 0})
		return
	}
	img := &image.NRGBA{Pix: c.RGBA, Stride: c.W * 4, Rect: image.Rect(0, 0, c.W, c.H)}
	var buf bytes.Buffer
	if png.Encode(&buf, img) != nil {
		return
	}
	s.out.json(map[string]any{"t": "cursor", "w": c.W, "h": c.H, "x": c.HotX, "y": c.HotY, "png": base64.StdEncoding.EncodeToString(buf.Bytes())})
}

func (s *Session) statsLoop() {
	t := time.NewTicker(time.Second)
	for range t.C {
		f := s.frames.Swap(0)
		b := s.bytes.Swap(0)
		name, _ := s.encName.Load().(string)
		s.out.json(map[string]any{"t": "stats", "fps": f, "kbps": b * 8 / 1000, "encoder": name})
		if os.Getenv("STREAM_DEBUG") != "" {
			n, d := s.glIn.Swap(0), s.glTime.Swap(0)
			if a, p := s.audioIn.Swap(0), s.audioOut.Swap(0); a > 0 || p > 0 {
				log.Printf("audio in %d bytes, %d opus packets", a, p)
			}
			if n > 0 {
				log.Printf("gl frames in %d (%d at 60 fps pace), encoded %d, avg push %.1f ms", n, s.glFast.Swap(0), f, float64(d)/float64(n)/1e6)
			}
		}
	}
}
