package main

import (
	"errors"
	"log"
	"net"
	"os"
	"strconv"
	"sync"
	"syscall"
	"time"
	"unsafe"

	"github.com/godbus/dbus/v5"
	"github.com/godbus/dbus/v5/prop"
)

const (
	pixmanX8R8G8B8 = 0x20020888
	pixmanA8R8G8B8 = 0x20028888
	pixmanX8B8G8R8 = 0x20030888
	pixmanA8B8G8R8 = 0x20038888
	pixmanR5G6B5   = 0x10020565
	clipMime       = "text/plain;charset=utf-8"
)

type glScanout struct {
	fd             int
	w, h           int
	stride, fourcc uint32
	modifier       uint64
	flip           bool
}

type DBusSource struct {
	bus     *dbus.Conn
	console dbus.BusObject
	clip    dbus.BusObject
	peers   []*dbus.Conn

	mu       sync.Mutex
	gl       *glScanout
	cpu      []byte
	mapped   []byte
	cpuOff   int
	cpuW     int
	cpuH     int
	cpuStr   int
	cpuRGB   bool
	cpu16    bool
	W, H     int
	abs      bool
	mask     byte
	px, py   int
	cursor   *Cursor
	hidden   bool
	clipSer  uint32
	clipText string
	shift    map[uint32]bool
	wrapped  map[uint32]bool
	done     chan error

	OnResize    func(w, h int)
	OnCursor    func(c Cursor)
	OnClipboard func(text string)
	OnCPUFrame  func()
	OnGLFrame   func(g *glScanout)
	OnAudioInit func(rate, channels, bits int, isFloat, isSigned bool)
	OnAudio     func(pcm []byte)
}

func DialDBus(addr string) (*DBusSource, error) {
	bus, err := dbus.Connect(addr)
	if err != nil {
		return nil, err
	}
	s := &DBusSource{bus: bus, done: make(chan error, 1), shift: map[uint32]bool{}, wrapped: map[uint32]bool{}}
	s.console = bus.Object("org.qemu", "/org/qemu/Display1/Console_0")
	s.clip = bus.Object("org.qemu", "/org/qemu/Display1/Clipboard")
	if v, err := s.console.GetProperty("org.qemu.Display1.Console.Width"); err == nil {
		s.W = int(v.Value().(uint32))
	}
	if v, err := s.console.GetProperty("org.qemu.Display1.Console.Height"); err == nil {
		s.H = int(v.Value().(uint32))
	}
	if v, err := s.console.GetProperty("org.qemu.Display1.Mouse.IsAbsolute"); err == nil {
		s.abs, _ = v.Value().(bool)
	}
	return s, nil
}

func (s *DBusSource) peer(obj dbus.BusObject, method string, path dbus.ObjectPath, exports map[string]any, ifaces []string) error {
	fds, err := syscall.Socketpair(syscall.AF_UNIX, syscall.SOCK_STREAM|syscall.SOCK_CLOEXEC, 0)
	if err != nil {
		return err
	}
	f := os.NewFile(uintptr(fds[0]), "peer")
	c, err := net.FileConn(f)
	f.Close()
	if err != nil {
		syscall.Close(fds[1])
		return err
	}
	conn, err := dbus.DialUnix(c.(*net.UnixConn), dbus.WithSerialCalls())
	if err != nil {
		syscall.Close(fds[1])
		return err
	}
	for iface, v := range exports {
		if err := conn.Export(v, path, iface); err != nil {
			syscall.Close(fds[1])
			return err
		}
	}
	main := ""
	for iface := range exports {
		if main == "" || len(iface) < len(main) {
			main = iface
		}
	}
	if _, err := prop.Export(conn, path, prop.Map{main: {"Interfaces": {Value: ifaces, Writable: false, Emit: prop.EmitFalse}}}); err != nil {
		syscall.Close(fds[1])
		return err
	}
	auth := make(chan error, 1)
	go func() { auth <- conn.Auth([]dbus.Auth{dbus.AuthExternal(strconv.Itoa(os.Getuid()))}) }()
	call := obj.Call(method, 0, dbus.UnixFD(fds[1]))
	syscall.Close(fds[1])
	if call.Err != nil {
		conn.Close()
		return call.Err
	}
	select {
	case err := <-auth:
		if err != nil {
			conn.Close()
			return err
		}
	case <-time.After(5 * time.Second):
		conn.Close()
		return errors.New("display listener authentication timed out")
	}
	s.peers = append(s.peers, conn)
	go func() {
		<-conn.Context().Done()
		select {
		case s.done <- errors.New("console closed"):
		default:
		}
	}()
	return nil
}

func (s *DBusSource) Start(audio bool) error {
	path := dbus.ObjectPath("/org/qemu/Display1/Listener")
	l := &dbusListener{s}
	if err := s.peer(s.console, "org.qemu.Display1.Console.RegisterListener", path, map[string]any{
		"org.qemu.Display1.Listener":          l,
		"org.qemu.Display1.Listener.Unix.Map": l,
	}, []string{"org.qemu.Display1.Listener.Unix.Map"}); err != nil {
		return err
	}
	if err := s.bus.Export(&dbusClipboard{s}, "/org/qemu/Display1/Clipboard", "org.qemu.Display1.Clipboard"); err == nil {
		if call := s.clip.Call("org.qemu.Display1.Clipboard.Register", 0); call.Err != nil {
			log.Printf("clipboard: %v", call.Err)
		}
	}
	if audio {
		a := s.bus.Object("org.qemu", "/org/qemu/Display1/Audio")
		if err := s.peer(a, "org.qemu.Display1.Audio.RegisterOutListener", "/org/qemu/Display1/AudioOutListener",
			map[string]any{"org.qemu.Display1.AudioOutListener": &dbusAudio{s}}, []string{}); err != nil {
			log.Printf("audio: %v", err)
		}
	}
	return nil
}

func (s *DBusSource) Wait() error { return <-s.done }

func (s *DBusSource) Close() {
	for _, p := range s.peers {
		p.Close()
	}
	s.bus.Close()
	s.mu.Lock()
	s.dropScanouts()
	s.mu.Unlock()
}

func (s *DBusSource) dropScanouts() {
	if s.gl != nil {
		syscall.Close(s.gl.fd)
		s.gl = nil
	}
	if s.mapped != nil {
		syscall.Munmap(s.mapped)
		s.mapped = nil
	}
}

func (s *DBusSource) setSize(w, h int) {
	if w == s.W && h == s.H {
		return
	}
	s.W, s.H = w, h
	if s.OnResize != nil {
		go s.OnResize(w, h)
	}
}

func (s *DBusSource) Refresh() {
	s.mu.Lock()
	g := s.gl
	if g != nil && s.OnGLFrame != nil {
		s.OnGLFrame(g)
	}
	s.mu.Unlock()
	if g == nil && s.OnCPUFrame != nil {
		s.OnCPUFrame()
	}
}

func (s *DBusSource) CPUFrame(fn func(p unsafe.Pointer, w, h, stride int, rgb bool)) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.gl != nil || s.cpuW < 16 || s.cpuH < 16 {
		return
	}
	buf := s.cpu
	if s.mapped != nil {
		buf = s.mapped[s.cpuOff:]
	}
	if len(buf) < s.cpuStr*s.cpuH {
		return
	}
	if s.cpu16 {
		out := make([]byte, s.cpuW*s.cpuH*4)
		for y := 0; y < s.cpuH; y++ {
			for x := 0; x < s.cpuW; x++ {
				v := uint16(buf[y*s.cpuStr+x*2]) | uint16(buf[y*s.cpuStr+x*2+1])<<8
				o := (y*s.cpuW + x) * 4
				out[o] = byte(v&0x1f) << 3
				out[o+1] = byte(v>>5&0x3f) << 2
				out[o+2] = byte(v>>11) << 3
			}
		}
		fn(unsafe.Pointer(&out[0]), s.cpuW, s.cpuH, s.cpuW*4, false)
		return
	}
	fn(unsafe.Pointer(&buf[0]), s.cpuW, s.cpuH, s.cpuStr, s.cpuRGB)
}

func (s *DBusSource) Snapshot() (int, int, []byte, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if g := s.gl; g != nil {
		if g.modifier != 0 {
			return 0, 0, nil, errors.New("tiled scanout")
		}
		size := int(g.stride) * g.h
		m, err := syscall.Mmap(g.fd, 0, size, syscall.PROT_READ, syscall.MAP_SHARED)
		if err != nil {
			return 0, 0, nil, err
		}
		defer syscall.Munmap(m)
		out := make([]byte, g.w*g.h*4)
		swap := g.fourcc == fourcc('A', 'B', '2', '4') || g.fourcc == fourcc('X', 'B', '2', '4')
		for y := 0; y < g.h; y++ {
			sy := y
			if g.flip {
				sy = g.h - 1 - y
			}
			row := m[sy*int(g.stride):]
			for x := 0; x < g.w; x++ {
				o, i := (y*g.w+x)*4, x*4
				if swap {
					out[o], out[o+1], out[o+2] = row[i+2], row[i+1], row[i]
				} else {
					out[o], out[o+1], out[o+2] = row[i], row[i+1], row[i+2]
				}
			}
		}
		return g.w, g.h, out, nil
	}
	var res []byte
	var w, h int
	s.mu.Unlock()
	s.CPUFrame(func(p unsafe.Pointer, fw, fh, stride int, rgb bool) {
		w, h = fw, fh
		src := unsafe.Slice((*byte)(p), stride*fh)
		res = make([]byte, fw*fh*4)
		for y := 0; y < fh; y++ {
			for x := 0; x < fw; x++ {
				o, i := (y*fw+x)*4, y*stride+x*4
				if rgb {
					res[o], res[o+1], res[o+2] = src[i+2], src[i+1], src[i]
				} else {
					copy(res[o:o+3], src[i:i+3])
				}
			}
		}
	})
	s.mu.Lock()
	if res == nil {
		return 0, 0, nil, errors.New("no picture yet")
	}
	return w, h, res, nil
}

func fourcc(a, b, c, d byte) uint32 {
	return uint32(a) | uint32(b)<<8 | uint32(c)<<16 | uint32(d)<<24
}

type dbusListener struct{ s *DBusSource }

func (l *dbusListener) setCPU(w, h, stride int, format uint32) bool {
	s := l.s
	switch format {
	case pixmanX8R8G8B8, pixmanA8R8G8B8:
		s.cpuRGB, s.cpu16 = false, false
	case pixmanX8B8G8R8, pixmanA8B8G8R8:
		s.cpuRGB, s.cpu16 = true, false
	case pixmanR5G6B5:
		s.cpuRGB, s.cpu16 = false, true
	default:
		return false
	}
	s.cpuW, s.cpuH, s.cpuStr = w, h, stride
	if s.gl != nil {
		syscall.Close(s.gl.fd)
		s.gl = nil
	}
	s.setSize(w, h)
	return true
}

func (l *dbusListener) Scanout(w, h, stride, format uint32, data []byte) *dbus.Error {
	s := l.s
	s.mu.Lock()
	if s.mapped != nil {
		syscall.Munmap(s.mapped)
		s.mapped = nil
	}
	ok := l.setCPU(int(w), int(h), int(stride), format)
	if ok {
		s.cpu = append(s.cpu[:0], data...)
	}
	s.mu.Unlock()
	if ok && s.OnCPUFrame != nil {
		s.OnCPUFrame()
	}
	return nil
}

func (l *dbusListener) Update(x, y, w, h int32, stride, format uint32, data []byte) *dbus.Error {
	s := l.s
	s.mu.Lock()
	bpp := 4
	if s.cpu16 {
		bpp = 2
	}
	if s.mapped == nil && s.gl == nil && int(x+w) <= s.cpuW && int(y+h) <= s.cpuH && len(s.cpu) >= s.cpuStr*s.cpuH {
		for row := 0; row < int(h); row++ {
			src := data[row*int(stride):]
			dst := s.cpu[(int(y)+row)*s.cpuStr+int(x)*bpp:]
			copy(dst[:int(w)*bpp], src[:int(w)*bpp])
		}
	}
	s.mu.Unlock()
	if s.OnCPUFrame != nil {
		s.OnCPUFrame()
	}
	return nil
}

func (l *dbusListener) ScanoutMap(fd dbus.UnixFD, offset, w, h, stride, format uint32) *dbus.Error {
	s := l.s
	defer syscall.Close(int(fd))
	m, err := syscall.Mmap(int(fd), 0, int(offset)+int(stride)*int(h), syscall.PROT_READ, syscall.MAP_SHARED)
	if err != nil {
		return dbus.MakeFailedError(err)
	}
	s.mu.Lock()
	if s.mapped != nil {
		syscall.Munmap(s.mapped)
	}
	s.mapped, s.cpuOff = m, int(offset)
	l.setCPU(int(w), int(h), int(stride), format)
	s.mu.Unlock()
	if s.OnCPUFrame != nil {
		s.OnCPUFrame()
	}
	return nil
}

func (l *dbusListener) UpdateMap(x, y, w, h int32) *dbus.Error {
	if l.s.OnCPUFrame != nil {
		l.s.OnCPUFrame()
	}
	return nil
}

func (l *dbusListener) ScanoutDMABUF(fd dbus.UnixFD, w, h, stride, fourcc uint32, modifier uint64, y0top bool) *dbus.Error {
	s := l.s
	s.mu.Lock()
	if s.gl != nil {
		syscall.Close(s.gl.fd)
	}
	if s.mapped != nil {
		syscall.Munmap(s.mapped)
		s.mapped = nil
	}
	s.gl = &glScanout{fd: int(fd), w: int(w), h: int(h), stride: stride, fourcc: fourcc, modifier: modifier, flip: y0top}
	s.setSize(int(w), int(h))
	s.mu.Unlock()
	return nil
}

func (l *dbusListener) UpdateDMABUF(x, y, w, h int32) *dbus.Error {
	s := l.s
	s.mu.Lock()
	if s.gl != nil && s.OnGLFrame != nil {
		s.OnGLFrame(s.gl)
	}
	s.mu.Unlock()
	return nil
}

func (l *dbusListener) Disable() *dbus.Error {
	s := l.s
	s.mu.Lock()
	s.dropScanouts()
	s.mu.Unlock()
	return nil
}

func (l *dbusListener) MouseSet(x, y, on int32) *dbus.Error {
	s := l.s
	s.mu.Lock()
	hidden := on == 0
	changed := hidden != s.hidden
	s.hidden = hidden
	c := s.cursor
	s.mu.Unlock()
	if changed && s.OnCursor != nil {
		if hidden || c == nil {
			s.OnCursor(Cursor{})
		} else {
			s.OnCursor(*c)
		}
	}
	return nil
}

func (l *dbusListener) CursorDefine(w, h, hotX, hotY int32, data []byte) *dbus.Error {
	s := l.s
	if int(w)*int(h)*4 > len(data) {
		return nil
	}
	rgba := make([]byte, int(w)*int(h)*4)
	for i := 0; i < len(rgba); i += 4 {
		rgba[i], rgba[i+1], rgba[i+2], rgba[i+3] = data[i+2], data[i+1], data[i], data[i+3]
	}
	c := Cursor{W: int(w), H: int(h), HotX: int(hotX), HotY: int(hotY), RGBA: rgba}
	s.mu.Lock()
	s.cursor = &c
	hidden := s.hidden
	s.mu.Unlock()
	if !hidden && s.OnCursor != nil {
		s.OnCursor(c)
	}
	return nil
}

type dbusClipboard struct{ s *DBusSource }

func (c *dbusClipboard) Grab(selection, serial uint32, mimes []string) *dbus.Error {
	s := c.s
	if os.Getenv("STREAM_DEBUG") != "" {
		log.Printf("clipboard grab from guest sel=%d serial=%d mimes=%v", selection, serial, mimes)
	}
	s.mu.Lock()
	if serial > s.clipSer {
		s.clipSer = serial
	}
	s.mu.Unlock()
	if selection != 0 {
		return nil
	}
	for _, m := range mimes {
		if m == clipMime {
			go func() {
				var mime string
				var data []byte
				if err := s.clip.Call("org.qemu.Display1.Clipboard.Request", 0, selection, []string{clipMime}).Store(&mime, &data); err == nil && s.OnClipboard != nil {
					s.OnClipboard(string(data))
				}
			}()
			break
		}
	}
	return nil
}

func (c *dbusClipboard) Release(selection uint32) *dbus.Error { return nil }

func (c *dbusClipboard) Request(selection uint32, mimes []string) (string, []byte, *dbus.Error) {
	s := c.s
	if os.Getenv("STREAM_DEBUG") != "" {
		log.Printf("clipboard request sel=%d mimes=%v", selection, mimes)
	}
	s.mu.Lock()
	text := s.clipText
	s.mu.Unlock()
	return clipMime, []byte(text), nil
}

func (c *dbusClipboard) Register() *dbus.Error   { return nil }
func (c *dbusClipboard) Unregister() *dbus.Error { return nil }

type dbusAudio struct{ s *DBusSource }

func (a *dbusAudio) Init(id uint64, bits byte, isSigned, isFloat bool, freq uint32, channels byte, bytesPerFrame, bytesPerSecond uint32, be bool) *dbus.Error {
	if a.s.OnAudioInit != nil && !be {
		a.s.OnAudioInit(int(freq), int(channels), int(bits), isFloat, isSigned)
	}
	return nil
}

func (a *dbusAudio) Fini(id uint64) *dbus.Error                                { return nil }
func (a *dbusAudio) SetEnabled(id uint64, enabled bool) *dbus.Error            { return nil }
func (a *dbusAudio) SetVolume(id uint64, mute bool, volume []byte) *dbus.Error { return nil }

func (a *dbusAudio) Write(id uint64, data []byte) *dbus.Error {
	if a.s.OnAudio != nil {
		a.s.OnAudio(data)
	}
	return nil
}

func (s *DBusSource) call(method string, args ...any) {
	s.console.Go(method, dbus.FlagNoReplyExpected, nil, args...)
}

func xtToQnum(sc uint32) uint32 {
	if sc>>8 == 0xe0 {
		return sc&0x7f | 0x80
	}
	return sc
}

func (s *DBusSource) Key(keysym, scancode uint32, down bool) {
	k, known := usKeys[rune(keysym)]
	if scancode == 0 {
		if !known {
			return
		}
		scancode = k.sc
	}
	code := xtToQnum(scancode)
	s.mu.Lock()
	if code == 0x2a || code == 0x36 {
		s.shift[code] = down
	}
	held := s.shift[0x2a] || s.shift[0x36]
	wrap := down && known && k.shift && k.sc == scancode && !held
	if wrap {
		s.wrapped[code] = true
	}
	unwrap := !down && s.wrapped[code]
	delete(s.wrapped, code)
	if wrap {
		s.wrapped[code] = true
	}
	s.mu.Unlock()
	if wrap {
		s.call("org.qemu.Display1.Keyboard.Press", uint32(0x2a))
	}
	m := "org.qemu.Display1.Keyboard.Release"
	if down {
		m = "org.qemu.Display1.Keyboard.Press"
	}
	s.call(m, code)
	if unwrap {
		s.call("org.qemu.Display1.Keyboard.Release", uint32(0x2a))
	}
}

var qemuButtons = []uint32{0, 1, 2}

func (s *DBusSource) Pointer(x, y int, mask byte) {
	s.mu.Lock()
	w, h, abs := s.W, s.H, s.abs
	px, py, old := s.px, s.py, s.mask
	s.px, s.py, s.mask = x, y, mask
	s.mu.Unlock()
	if abs {
		s.call("org.qemu.Display1.Mouse.SetAbsPosition", uint32(min(max(x, 0), max(w-1, 0))), uint32(min(max(y, 0), max(h-1, 0))))
	} else if x != px || y != py {
		s.call("org.qemu.Display1.Mouse.RelMotion", int32(x-px), int32(y-py))
	}
	for i, b := range qemuButtons {
		bit := byte(1) << i
		if mask&bit != old&bit {
			m := "org.qemu.Display1.Mouse.Release"
			if mask&bit != 0 {
				m = "org.qemu.Display1.Mouse.Press"
			}
			s.call(m, b)
		}
	}
}

func (s *DBusSource) Wheel(dx, dy float64) {
	click := func(b uint32, n int) {
		for i := 0; i < n; i++ {
			s.call("org.qemu.Display1.Mouse.Press", b)
			s.call("org.qemu.Display1.Mouse.Release", b)
		}
	}
	steps := func(v float64) int { return min(10, max(1, int(abs(v)/50+0.5))) }
	if dy < 0 {
		click(3, steps(dy))
	} else if dy > 0 {
		click(4, steps(dy))
	}
	if dx < 0 {
		click(7, steps(dx))
	} else if dx > 0 {
		click(8, steps(dx))
	}
}

func (s *DBusSource) Type(text string) {
	for _, r := range text {
		k, ok := usKeys[r]
		if !ok {
			continue
		}
		if k.shift {
			s.call("org.qemu.Display1.Keyboard.Press", uint32(0x2a))
		}
		s.call("org.qemu.Display1.Keyboard.Press", k.sc)
		s.call("org.qemu.Display1.Keyboard.Release", k.sc)
		if k.shift {
			s.call("org.qemu.Display1.Keyboard.Release", uint32(0x2a))
		}
	}
}

func (s *DBusSource) CtrlAltDel() {
	for _, k := range []uint32{0x1d, 0x38, 0xd3} {
		s.call("org.qemu.Display1.Keyboard.Press", k)
	}
	for _, k := range []uint32{0xd3, 0x38, 0x1d} {
		s.call("org.qemu.Display1.Keyboard.Release", k)
	}
}

func (s *DBusSource) Fit(w, h int) {
	w, h = w&^7, h&^1
	if w < 640 || h < 400 {
		return
	}
	s.console.Go("org.qemu.Display1.Console.SetUIInfo", 0, nil, uint16(w*254/960), uint16(h*254/960), int32(0), int32(0), uint32(w), uint32(h))
}

func (s *DBusSource) SetClipboard(text string) {
	s.mu.Lock()
	s.clipText = text
	s.clipSer++
	serial := s.clipSer
	s.mu.Unlock()
	if call := s.clip.Call("org.qemu.Display1.Clipboard.Grab", 0, uint32(0), serial, []string{clipMime}); call.Err != nil {
		log.Printf("clipboard grab: %v", call.Err)
	} else if os.Getenv("STREAM_DEBUG") != "" {
		log.Printf("clipboard grabbed for the guest, serial %d", serial)
	}
}

type usKey struct {
	sc    uint32
	shift bool
}

var usKeys = func() map[rune]usKey {
	m := map[rune]usKey{' ': {0x39, false}, '\n': {0x1c, false}, '\r': {0x1c, false}, '\t': {0x0f, false}}
	rows := []struct {
		plain, shifted string
		start          uint32
	}{
		{"1234567890-=", "!@#$%^&*()_+", 0x02},
		{"qwertyuiop[]", "QWERTYUIOP{}", 0x10},
		{"asdfghjkl;'`", "ASDFGHJKL:\"~", 0x1e},
		{"\\zxcvbnm,./", "|ZXCVBNM<>?", 0x2b},
	}
	for _, r := range rows {
		p, sh := []rune(r.plain), []rune(r.shifted)
		for i := range p {
			m[p[i]] = usKey{r.start + uint32(i), false}
			m[sh[i]] = usKey{r.start + uint32(i), true}
		}
	}
	return m
}()
