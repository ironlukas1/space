package main

import (
	"bufio"
	"bytes"
	"encoding/base64"
	"encoding/binary"
	"encoding/json"
	"flag"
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
	B         byte                     `json:"b"`
	DX        float64                  `json:"dx"`
	DY        float64                  `json:"dy"`
	Text      string                   `json:"text"`
}

type Session struct {
	out        *Out
	rfb        *RFB
	enc        *Encoder
	stun       string
	pmin, pmax uint16
	dirty      chan struct{}
	mu         sync.Mutex
	transport  string
	rtc        *RTC
	started    bool
	frames     atomic.Int64
	bytes      atomic.Int64
	encName    atomic.Value
}

func main() {
	vnc := flag.String("vnc", "", "VNC unix socket")
	stun := flag.String("stun", "", "STUN server host:port")
	ports := flag.String("ports", "50000-50999", "UDP port range for WebRTC")
	flag.Parse()
	log.SetFlags(0)
	log.SetPrefix("[stream] ")
	out := &Out{w: bufio.NewWriterSize(os.Stdout, 1<<20)}
	rfb, err := DialRFB(*vnc)
	if err != nil {
		out.json(map[string]any{"t": "error", "msg": err.Error()})
		os.Exit(1)
	}
	s := &Session{out: out, rfb: rfb, stun: *stun, dirty: make(chan struct{}, 1)}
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

func (s *Session) shutdown(code int) {
	if s.enc != nil {
		s.enc.Stop()
	}
	s.mu.Lock()
	if s.rtc != nil {
		s.rtc.Close()
	}
	s.mu.Unlock()
	s.rfb.Close()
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
		s.rfb.Key(m.S, m.C, m.D == 1)
	case "m":
		s.rfb.Pointer(m.X, m.Y, m.B)
	case "w":
		s.rfb.Wheel(m.DX, m.DY)
	case "type":
		s.rfb.Type(m.Text)
	case "cad":
		s.rfb.CtrlAltDel()
	case "idr":
		s.keyframe(false)
	case "rate":
		if s.enc != nil {
			s.enc.SetRate(m.Kbps, m.Fps)
			s.kick()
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
	s.rfb.OnCursor = s.onCursor
	s.out.json(map[string]any{"t": "size", "w": s.rfb.W, "h": s.rfb.H})
	go s.pump()
	go func() {
		err := s.rfb.Run()
		msg := "console closed"
		if err != nil {
			msg = err.Error()
		}
		s.out.json(map[string]any{"t": "bye", "msg": msg})
		s.shutdown(0)
	}()
	go s.statsLoop()
	if h.Transport == "webrtc" {
		s.startRTC(codec, h.Fmtp)
	} else {
		s.useWS()
	}
}

func (s *Session) startRTC(codec, fmtp string) {
	r, offer, err := NewRTC(RTCOptions{
		Codec: codec, Fmtp: fmtp, Stun: s.stun, PortMin: s.pmin, PortMax: s.pmax,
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
	if s.enc == nil {
		return
	}
	if s.enc.RequestKeyframe(force) {
		s.kick()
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
	for range s.dirty {
		if !s.sinkReady() {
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
	}
}
