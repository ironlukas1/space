package main

import (
	"bufio"
	"encoding/binary"
	"errors"
	"fmt"
	"io"
	"net"
	"sync"
)

const (
	encRaw         = 0
	encDesktopSize = -223
	encExtDesktop  = -308
	encQEMUExtKey  = -258
	encCursor      = -239
	encLastRect    = -224
)

type Cursor struct {
	W, H, HotX, HotY int
	RGBA             []byte
}

type RFB struct {
	conn   net.Conn
	r      *bufio.Reader
	wmu    sync.Mutex
	fbmu   sync.Mutex
	W, H   int
	fb     []byte
	extKey bool
	mask   byte
	px, py int

	OnFrame     func()
	OnResize    func(w, h int)
	OnCursor    func(c Cursor)
	OnClipboard func(text string)
}

func DialRFB(path string) (*RFB, error) {
	conn, err := net.Dial("unix", path)
	if err != nil {
		return nil, err
	}
	c := &RFB{conn: conn, r: bufio.NewReaderSize(conn, 1<<20)}
	if err := c.handshake(); err != nil {
		conn.Close()
		return nil, err
	}
	return c, nil
}

func (c *RFB) handshake() error {
	ver := make([]byte, 12)
	if _, err := io.ReadFull(c.r, ver); err != nil {
		return err
	}
	if _, err := c.conn.Write([]byte("RFB 003.008\n")); err != nil {
		return err
	}
	n, err := c.r.ReadByte()
	if err != nil {
		return err
	}
	if n == 0 {
		return errors.New("VNC server refused the connection")
	}
	types := make([]byte, n)
	if _, err := io.ReadFull(c.r, types); err != nil {
		return err
	}
	ok := false
	for _, t := range types {
		ok = ok || t == 1
	}
	if !ok {
		return fmt.Errorf("VNC needs authentication (types %v)", types)
	}
	c.conn.Write([]byte{1})
	var res uint32
	if err := binary.Read(c.r, binary.BigEndian, &res); err != nil {
		return err
	}
	if res != 0 {
		return errors.New("VNC security handshake failed")
	}
	c.conn.Write([]byte{1})
	init := make([]byte, 24)
	if _, err := io.ReadFull(c.r, init); err != nil {
		return err
	}
	c.W = int(binary.BigEndian.Uint16(init[0:]))
	c.H = int(binary.BigEndian.Uint16(init[2:]))
	if _, err := c.r.Discard(int(binary.BigEndian.Uint32(init[20:]))); err != nil {
		return err
	}
	c.fb = make([]byte, c.W*c.H*4)
	c.write([]byte{0, 0, 0, 0, 32, 24, 0, 1, 0, 255, 0, 255, 0, 255, 16, 8, 0, 0, 0, 0})
	encs := []int32{encRaw, encDesktopSize, encExtDesktop, encQEMUExtKey, encCursor, encLastRect}
	msg := make([]byte, 4+4*len(encs))
	msg[0] = 2
	binary.BigEndian.PutUint16(msg[2:], uint16(len(encs)))
	for i, e := range encs {
		binary.BigEndian.PutUint32(msg[4+4*i:], uint32(e))
	}
	c.write(msg)
	c.request(false)
	return nil
}

func (c *RFB) write(b []byte) error {
	c.wmu.Lock()
	defer c.wmu.Unlock()
	_, err := c.conn.Write(b)
	return err
}

func (c *RFB) request(incremental bool) {
	m := []byte{3, 0, 0, 0, 0, 0, 0, 0, 0, 0}
	if incremental {
		m[1] = 1
	}
	binary.BigEndian.PutUint16(m[6:], uint16(c.W))
	binary.BigEndian.PutUint16(m[8:], uint16(c.H))
	c.write(m)
}

func (c *RFB) Close() { c.conn.Close() }

func (c *RFB) Snapshot(dst []byte) (int, int, []byte) {
	c.fbmu.Lock()
	defer c.fbmu.Unlock()
	if cap(dst) < len(c.fb) {
		dst = make([]byte, len(c.fb))
	}
	dst = dst[:len(c.fb)]
	copy(dst, c.fb)
	return c.W, c.H, dst
}

func (c *RFB) resize(w, h int) {
	c.fbmu.Lock()
	c.W, c.H = w, h
	c.fb = make([]byte, w*h*4)
	c.fbmu.Unlock()
	if c.OnResize != nil {
		c.OnResize(w, h)
	}
}

func (c *RFB) Run() error {
	hdr := make([]byte, 12)
	for {
		t, err := c.r.ReadByte()
		if err != nil {
			return err
		}
		switch t {
		case 0:
			var h [3]byte
			if _, err := io.ReadFull(c.r, h[:]); err != nil {
				return err
			}
			n := int(binary.BigEndian.Uint16(h[1:]))
			changed, resized := false, false
			for i := 0; i < n; i++ {
				if _, err := io.ReadFull(c.r, hdr); err != nil {
					return err
				}
				x := int(binary.BigEndian.Uint16(hdr[0:]))
				y := int(binary.BigEndian.Uint16(hdr[2:]))
				w := int(binary.BigEndian.Uint16(hdr[4:]))
				hh := int(binary.BigEndian.Uint16(hdr[6:]))
				enc := int32(binary.BigEndian.Uint32(hdr[8:]))
				if enc == encLastRect {
					break
				}
				switch enc {
				case encRaw:
					if err := c.readRaw(x, y, w, hh); err != nil {
						return err
					}
					changed = true
				case encDesktopSize:
					c.resize(w, hh)
					resized = true
				case encExtDesktop:
					var s [4]byte
					if _, err := io.ReadFull(c.r, s[:]); err != nil {
						return err
					}
					if _, err := c.r.Discard(16 * int(s[0])); err != nil {
						return err
					}
					if w != c.W || hh != c.H {
						c.resize(w, hh)
						resized = true
					}
				case encCursor:
					if err := c.readCursor(x, y, w, hh); err != nil {
						return err
					}
				case encQEMUExtKey:
					c.extKey = true
				default:
					return fmt.Errorf("unexpected VNC encoding %d", enc)
				}
			}
			if resized {
				c.request(false)
			} else {
				c.request(true)
			}
			if changed && c.OnFrame != nil {
				c.OnFrame()
			}
		case 1:
			var h [5]byte
			if _, err := io.ReadFull(c.r, h[:]); err != nil {
				return err
			}
			if _, err := c.r.Discard(6 * int(binary.BigEndian.Uint16(h[3:]))); err != nil {
				return err
			}
		case 2:
		case 3:
			var h [7]byte
			if _, err := io.ReadFull(c.r, h[:]); err != nil {
				return err
			}
			n := int32(binary.BigEndian.Uint32(h[3:]))
			if n < 0 || n > 1<<24 {
				return fmt.Errorf("unsupported clipboard message (%d)", n)
			}
			text := make([]byte, n)
			if _, err := io.ReadFull(c.r, text); err != nil {
				return err
			}
			if c.OnClipboard != nil {
				runes := make([]rune, len(text))
				for i, b := range text {
					runes[i] = rune(b)
				}
				c.OnClipboard(string(runes))
			}
		default:
			return fmt.Errorf("unexpected VNC message %d", t)
		}
	}
}

func (c *RFB) readRaw(x, y, w, h int) error {
	c.fbmu.Lock()
	defer c.fbmu.Unlock()
	if x+w > c.W || y+h > c.H {
		_, err := c.r.Discard(w * h * 4)
		return err
	}
	for row := 0; row < h; row++ {
		off := ((y+row)*c.W + x) * 4
		if _, err := io.ReadFull(c.r, c.fb[off:off+w*4]); err != nil {
			return err
		}
	}
	return nil
}

func (c *RFB) readCursor(hx, hy, w, h int) error {
	px := make([]byte, w*h*4)
	if _, err := io.ReadFull(c.r, px); err != nil {
		return err
	}
	stride := (w + 7) / 8
	mask := make([]byte, stride*h)
	if _, err := io.ReadFull(c.r, mask); err != nil {
		return err
	}
	rgba := make([]byte, w*h*4)
	for y := 0; y < h; y++ {
		for x := 0; x < w; x++ {
			i := (y*w + x) * 4
			rgba[i], rgba[i+1], rgba[i+2] = px[i+2], px[i+1], px[i]
			if mask[y*stride+x/8]&(0x80>>(x%8)) != 0 {
				rgba[i+3] = 255
			}
		}
	}
	if c.OnCursor != nil {
		c.OnCursor(Cursor{W: w, H: h, HotX: hx, HotY: hy, RGBA: rgba})
	}
	return nil
}

func (c *RFB) Pointer(x, y int, mask byte) {
	c.px, c.py, c.mask = x, y, mask
	m := []byte{5, mask, 0, 0, 0, 0}
	binary.BigEndian.PutUint16(m[2:], uint16(max(0, x)))
	binary.BigEndian.PutUint16(m[4:], uint16(max(0, y)))
	c.write(m)
}

func (c *RFB) Wheel(dx, dy float64) {
	click := func(bit byte, n int) {
		for i := 0; i < n; i++ {
			c.Pointer(c.px, c.py, c.mask|bit)
			c.Pointer(c.px, c.py, c.mask&^bit)
		}
	}
	steps := func(v float64) int { return min(10, max(1, int(abs(v)/50+0.5))) }
	if dy < 0 {
		click(1<<3, steps(dy))
	} else if dy > 0 {
		click(1<<4, steps(dy))
	}
	if dx < 0 {
		click(1<<5, steps(dx))
	} else if dx > 0 {
		click(1<<6, steps(dx))
	}
}

func abs(v float64) float64 {
	if v < 0 {
		return -v
	}
	return v
}

func (c *RFB) Key(keysym, scancode uint32, down bool) {
	d := byte(0)
	if down {
		d = 1
	}
	if c.extKey && scancode != 0 {
		code := scancode
		if scancode>>8 == 0xe0 && scancode&0xff < 0x7f {
			code = scancode&0xff | 0x80
		}
		m := make([]byte, 12)
		m[0], m[1], m[3] = 255, 0, d
		binary.BigEndian.PutUint32(m[4:], keysym)
		binary.BigEndian.PutUint32(m[8:], code)
		c.write(m)
		return
	}
	if keysym == 0 {
		return
	}
	m := []byte{4, d, 0, 0, 0, 0, 0, 0}
	binary.BigEndian.PutUint32(m[4:], keysym)
	c.write(m)
}

func (c *RFB) Type(text string) {
	for _, r := range text {
		ks := uint32(r)
		switch {
		case r == '\n':
			ks = 0xff0d
		case r == '\t':
			ks = 0xff09
		case r >= 0x100:
			ks = 0x01000000 + uint32(r)
		}
		c.writeKeysym(ks, true)
		c.writeKeysym(ks, false)
	}
}

func (c *RFB) writeKeysym(ks uint32, down bool) {
	d := byte(0)
	if down {
		d = 1
	}
	m := []byte{4, d, 0, 0, 0, 0, 0, 0}
	binary.BigEndian.PutUint32(m[4:], ks)
	c.write(m)
}

func (c *RFB) CtrlAltDel() {
	keys := []struct{ ks, sc uint32 }{{0xffe3, 0x1d}, {0xffe9, 0x38}, {0xffff, 0xe053}}
	for _, k := range keys {
		c.Key(k.ks, k.sc, true)
	}
	for i := len(keys) - 1; i >= 0; i-- {
		c.Key(keys[i].ks, keys[i].sc, false)
	}
}

func (c *RFB) Fit(w, h int) {
	w, h = w&^7, h&^1
	if w < 640 || h < 400 {
		return
	}
	m := make([]byte, 24)
	m[0] = 251
	binary.BigEndian.PutUint16(m[2:], uint16(w))
	binary.BigEndian.PutUint16(m[4:], uint16(h))
	m[6] = 1
	binary.BigEndian.PutUint16(m[16:], uint16(w))
	binary.BigEndian.PutUint16(m[18:], uint16(h))
	c.write(m)
}

func (c *RFB) SetClipboard(text string) {
	latin := make([]byte, 0, len(text))
	for _, r := range text {
		if r < 256 {
			latin = append(latin, byte(r))
		}
	}
	m := make([]byte, 8, 8+len(latin))
	m[0] = 6
	binary.BigEndian.PutUint32(m[4:], uint32(len(latin)))
	c.write(append(m, latin...))
}
