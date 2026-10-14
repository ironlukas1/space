package main

import (
	"bufio"
	"encoding/binary"
	"fmt"
	"io"
	"log"
	"net"
	"os"
	"os/exec"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"time"
)

type AU struct {
	Data []byte
	Key  bool
	TS   time.Time
}

type Encoder struct {
	Codec   string
	Profile string
	Kbps    int
	Fps     int
	Render  string
	OnAU    func(AU)
	OnInfo  func(name string)
	OnStall func()

	mu       sync.Mutex
	cmd      *exec.Cmd
	stdin    io.WriteCloser
	udp      *net.UDPConn
	w, h     int
	started  time.Time
	software bool
	restart  bool
	lastKey  time.Time
	name     string
}

func (e *Encoder) RequestKeyframe(force bool) bool {
	e.mu.Lock()
	defer e.mu.Unlock()
	if !force && time.Since(e.lastKey) < 700*time.Millisecond {
		return false
	}
	e.lastKey = time.Now()
	e.restart = true
	return true
}

func (e *Encoder) SetRate(kbps, fps int) {
	e.mu.Lock()
	defer e.mu.Unlock()
	if kbps > 0 {
		e.Kbps = kbps
	}
	if fps > 0 {
		e.Fps = fps
	}
	e.restart = true
}

func (e *Encoder) Frame(w, h int, px []byte) {
	e.mu.Lock()
	if e.cmd == nil || e.restart || w != e.w || h != e.h {
		e.stopLocked()
		if err := e.startLocked(w, h); err != nil {
			e.mu.Unlock()
			log.Printf("encoder start: %v", err)
			return
		}
	}
	stdin := e.stdin
	e.mu.Unlock()
	if _, err := stdin.Write(px); err != nil {
		e.mu.Lock()
		if e.stdin == stdin {
			e.restart = true
		}
		e.mu.Unlock()
	}
}

func (e *Encoder) Stop() {
	e.mu.Lock()
	defer e.mu.Unlock()
	e.stopLocked()
}

func (e *Encoder) stopLocked() {
	if e.cmd != nil {
		e.stdin.Close()
		e.cmd.Process.Kill()
		e.cmd = nil
	}
	if e.udp != nil {
		e.udp.Close()
		e.udp = nil
	}
}

func (e *Encoder) encoderName() string {
	hw := e.Render != "" && !e.software
	switch e.Codec {
	case "h265":
		if hw {
			return "hevc_vaapi"
		}
		return "libx265"
	case "av1":
		if hw {
			return "av1_vaapi"
		}
		return "libsvtav1"
	case "vp9":
		if hw {
			return "vp9_vaapi"
		}
		return "libvpx-vp9"
	default:
		if hw {
			return "h264_vaapi"
		}
		return "libx264"
	}
}

func (e *Encoder) args(w, h int, out []string) []string {
	name := e.encoderName()
	hw := strings.HasSuffix(name, "_vaapi")
	b := e.Kbps
	a := []string{"-hide_banner", "-loglevel", "error", "-nostats"}
	if hw {
		a = append(a, "-vaapi_device", e.Render)
	}
	a = append(a, "-f", "rawvideo", "-pix_fmt", "bgr0", "-video_size", fmt.Sprintf("%dx%d", w, h), "-framerate", strconv.Itoa(e.Fps),
		"-use_wallclock_as_timestamps", "1", "-i", "pipe:0")
	if hw {
		a = append(a, "-vf", "hwupload,scale_vaapi=format=nv12", "-c:v", name, "-async_depth", "1", "-bf", "0", "-g", "600",
			"-rc_mode", "VBR", "-b:v", fmt.Sprintf("%dk", b), "-maxrate", fmt.Sprintf("%dk", b*3/2), "-bufsize", fmt.Sprintf("%dk", max(b*3/2*4/e.Fps, 400)))
		switch e.Codec {
		case "h264":
			p := "constrained_baseline"
			if e.Profile == "high" {
				p = "high"
			}
			a = append(a, "-profile:v", p, "-sei", "0")
		case "h265":
			a = append(a, "-profile:v", "main", "-sei", "0")
		}
	} else {
		rate := []string{"-b:v", fmt.Sprintf("%dk", b), "-maxrate", fmt.Sprintf("%dk", b*3/2), "-bufsize", fmt.Sprintf("%dk", max(b*3/2*4/e.Fps, 400))}
		switch e.Codec {
		case "h265":
			a = append(a, "-vf", "format=yuv420p", "-c:v", name, "-preset", "ultrafast", "-tune", "zerolatency", "-g", "600", "-x265-params", "bframes=0:log-level=error")
		case "av1":
			a = append(a, "-vf", "format=yuv420p", "-c:v", name, "-preset", "12", "-g", "600", "-svtav1-params", "tune=0:fast-decode=1")
		case "vp9":
			a = append(a, "-vf", "format=yuv420p", "-c:v", name, "-deadline", "realtime", "-cpu-used", "8", "-row-mt", "1", "-lag-in-frames", "0", "-g", "600")
		default:
			p := "baseline"
			if e.Profile == "high" {
				p = "high"
			}
			a = append(a, "-vf", "format=yuv420p", "-c:v", name, "-preset", "ultrafast", "-tune", "zerolatency", "-profile:v", p, "-g", "600")
		}
		a = append(a, rate...)
	}
	a = append(a, "-fps_mode", "passthrough", "-flush_packets", "1")
	return append(a, out...)
}

func (e *Encoder) startLocked(w, h int) error {
	e.restart = false
	e.w, e.h = w, h
	var out []string
	ivf := e.Codec == "av1" || e.Codec == "vp9"
	if ivf {
		out = []string{"-f", "ivf", "pipe:1"}
	} else {
		udp, err := net.ListenUDP("udp4", &net.UDPAddr{IP: net.IPv4(127, 0, 0, 1)})
		if err != nil {
			return err
		}
		udp.SetReadBuffer(8 << 20)
		e.udp = udp
		out = []string{"-f", "rtp", "-payload_type", "96", fmt.Sprintf("rtp://127.0.0.1:%d?pkt_size=1400", udp.LocalAddr().(*net.UDPAddr).Port)}
	}
	cmd := exec.Command("ffmpeg", e.args(w, h, out)...)
	cmd.SysProcAttr = &syscall.SysProcAttr{Pdeathsig: syscall.SIGKILL}
	stdin, err := cmd.StdinPipe()
	if err != nil {
		return err
	}
	var stdout io.ReadCloser
	if ivf {
		if stdout, err = cmd.StdoutPipe(); err != nil {
			return err
		}
	}
	stderr, _ := cmd.StderrPipe()
	if err := cmd.Start(); err != nil {
		return err
	}
	e.cmd, e.stdin, e.started = cmd, stdin, time.Now()
	e.name = e.encoderName()
	if e.OnInfo != nil {
		e.OnInfo(e.name)
	}
	go func() {
		sc := bufio.NewScanner(stderr)
		for sc.Scan() {
			log.Printf("ffmpeg: %s", sc.Text())
		}
	}()
	if ivf {
		go readIVF(stdout, e.Codec, e.emit)
	} else {
		go readRTP(e.udp, e.Codec, e.emit, e.stall)
	}
	go func() {
		err := cmd.Wait()
		e.mu.Lock()
		defer e.mu.Unlock()
		if e.cmd != cmd {
			return
		}
		e.cmd = nil
		if time.Since(e.started) < 3*time.Second && !e.software && strings.HasSuffix(e.name, "_vaapi") {
			log.Printf("%s failed (%v), falling back to software", e.name, err)
			e.software = true
		}
		e.restart = true
		if e.OnStall != nil {
			go e.OnStall()
		}
	}()
	return nil
}

func (e *Encoder) emit(au AU) {
	if e.OnAU != nil {
		e.OnAU(au)
	}
}

func (e *Encoder) stall() {
	if e.RequestKeyframe(false) && e.OnStall != nil {
		e.OnStall()
	}
}

var startCode = []byte{0, 0, 0, 1}

func readRTP(conn *net.UDPConn, codec string, emit func(AU), stall func()) {
	buf := make([]byte, 65536)
	var au []byte
	key, broken := false, false
	var next uint16
	first := true
	for {
		n, err := conn.Read(buf)
		if err != nil {
			return
		}
		if n < 12 {
			continue
		}
		p := buf[:n]
		cc := int(p[0] & 0x0f)
		hl := 12 + 4*cc
		if p[0]&0x10 != 0 && n >= hl+4 {
			hl += 4 + 4*int(binary.BigEndian.Uint16(p[hl+2:]))
		}
		if hl >= n {
			continue
		}
		seq := binary.BigEndian.Uint16(p[2:])
		if !first && seq != next {
			broken = true
		}
		first, next = false, seq+1
		marker := p[1]&0x80 != 0
		pl := p[hl:]
		if codec == "h265" {
			au, key = depH265(pl, au, key)
		} else {
			au, key = depH264(pl, au, key)
		}
		if marker {
			if broken {
				stall()
			} else if len(au) > 0 {
				emit(AU{Data: au, Key: key, TS: time.Now()})
			}
			au, key, broken = nil, false, false
		}
	}
}

func depH264(p, au []byte, key bool) ([]byte, bool) {
	if len(p) < 1 {
		return au, key
	}
	isKey := func(t byte) bool { return t == 5 || t == 7 }
	t := p[0] & 0x1f
	switch {
	case t >= 1 && t <= 23:
		au = append(append(au, startCode...), p...)
		key = key || isKey(t)
	case t == 24:
		for i := 1; i+2 <= len(p); {
			n := int(binary.BigEndian.Uint16(p[i:]))
			i += 2
			if i+n > len(p) || n == 0 {
				break
			}
			au = append(append(au, startCode...), p[i:i+n]...)
			key = key || isKey(p[i]&0x1f)
			i += n
		}
	case t == 28 && len(p) >= 2:
		if p[1]&0x80 != 0 {
			nt := p[1] & 0x1f
			au = append(append(au, startCode...), p[0]&0xe0|nt)
			key = key || isKey(nt)
		}
		au = append(au, p[2:]...)
	}
	return au, key
}

func depH265(p, au []byte, key bool) ([]byte, bool) {
	if len(p) < 2 {
		return au, key
	}
	isKey := func(t byte) bool { return (t >= 16 && t <= 21) || (t >= 32 && t <= 34) }
	t := (p[0] >> 1) & 0x3f
	switch t {
	case 48:
		for i := 2; i+2 <= len(p); {
			n := int(binary.BigEndian.Uint16(p[i:]))
			i += 2
			if i+n > len(p) || n == 0 {
				break
			}
			au = append(append(au, startCode...), p[i:i+n]...)
			key = key || isKey((p[i]>>1)&0x3f)
			i += n
		}
	case 49:
		if len(p) < 3 {
			return au, key
		}
		fu := p[2]
		if fu&0x80 != 0 {
			nt := fu & 0x3f
			au = append(append(au, startCode...), p[0]&0x81|nt<<1, p[1])
			key = key || isKey(nt)
		}
		au = append(au, p[3:]...)
	default:
		au = append(append(au, startCode...), p...)
		key = key || isKey(t)
	}
	return au, key
}

func readIVF(rd io.Reader, codec string, emit func(AU)) {
	r := bufio.NewReaderSize(rd, 1<<20)
	if _, err := r.Discard(32); err != nil {
		return
	}
	var h [12]byte
	for {
		if _, err := io.ReadFull(r, h[:]); err != nil {
			return
		}
		data := make([]byte, binary.LittleEndian.Uint32(h[:4]))
		if _, err := io.ReadFull(r, data); err != nil {
			return
		}
		emit(AU{Data: data, Key: ivfKey(codec, data), TS: time.Now()})
	}
}

func ivfKey(codec string, d []byte) bool {
	if len(d) == 0 {
		return false
	}
	if codec == "vp9" {
		return d[0]&0xc0 == 0x80 && d[0]&0x0c == 0
	}
	for i := 0; i < len(d); {
		hd := d[i]
		typ := (hd >> 3) & 0x0f
		if typ == 1 {
			return true
		}
		i++
		if hd&0x04 != 0 {
			i++
		}
		if hd&0x02 == 0 {
			return false
		}
		size, shift := 0, 0
		for i < len(d) {
			b := d[i]
			i++
			size |= int(b&0x7f) << shift
			shift += 7
			if b&0x80 == 0 {
				break
			}
		}
		i += size
	}
	return false
}

func findRenderNode() string {
	if v := os.Getenv("SPACE_RENDER_NODE"); v != "" {
		return v
	}
	ents, _ := os.ReadDir("/sys/class/drm")
	fallback := ""
	for _, e := range ents {
		if !strings.HasPrefix(e.Name(), "renderD") {
			continue
		}
		vendor, _ := os.ReadFile("/sys/class/drm/" + e.Name() + "/device/vendor")
		v := strings.TrimSpace(string(vendor))
		if v == "0x8086" {
			return "/dev/dri/" + e.Name()
		}
		if v == "0x1002" && fallback == "" {
			fallback = "/dev/dri/" + e.Name()
		}
	}
	return fallback
}
