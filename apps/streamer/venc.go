package main

/*
#cgo pkg-config: libavcodec libavfilter libavutil libswresample libva
#include <stdlib.h>
#include "venc.h"
*/
import "C"

import (
	"errors"
	"sync"
	"sync/atomic"
	"time"
	"unsafe"
)

var vaapiNames = map[string]string{"h264": "h264_vaapi", "h265": "hevc_vaapi", "av1": "av1_vaapi", "vp9": "vp9_vaapi"}

type HWEncoder struct {
	graphMu sync.Mutex
	encMu   sync.Mutex
	e       *C.venc
	Name    string
	onAU    func(AU)
	key     atomic.Bool
	wake    chan struct{}
	done    chan struct{}
	closing sync.Once
	t0      time.Time
}

func NewHWEncoder(node, codec, profile string, kbps, fps int, onAU func(AU)) (*HWEncoder, error) {
	name := vaapiNames[codec]
	if name == "" {
		name = "h264_vaapi"
	}
	cnode, cname := C.CString(node), C.CString(name)
	defer C.free(unsafe.Pointer(cnode))
	defer C.free(unsafe.Pointer(cname))
	high := C.int(0)
	if profile == "high" {
		high = 1
	}
	errbuf := make([]byte, 256)
	e := C.venc_open(cnode, cname, high, C.int(kbps), C.int(fps), (*C.char)(unsafe.Pointer(&errbuf[0])), 256)
	if e == nil {
		return nil, errors.New(C.GoString((*C.char)(unsafe.Pointer(&errbuf[0]))))
	}
	h := &HWEncoder{e: e, Name: name, onAU: onAU, wake: make(chan struct{}, 1), done: make(chan struct{}), t0: time.Now()}
	h.key.Store(true)
	go h.worker()
	return h, nil
}

func (h *HWEncoder) worker() {
	for {
		select {
		case <-h.done:
			return
		case <-h.wake:
		}
		h.encMu.Lock()
		if h.e != nil {
			k := C.int(0)
			if h.key.Swap(false) {
				k = 1
			}
			if C.venc_encode(h.e, k) < 0 {
				h.key.Store(true)
			}
			for {
				var p *C.uint8_t
				var n, key C.int
				if C.venc_pull(h.e, &p, &n, &key) <= 0 {
					break
				}
				h.onAU(AU{Data: C.GoBytes(unsafe.Pointer(p), n), Key: key != 0, TS: time.Now()})
			}
		}
		h.encMu.Unlock()
	}
}

func (h *HWEncoder) signal() {
	select {
	case h.wake <- struct{}{}:
	default:
	}
}

func (h *HWEncoder) PushDMABUF(fd, w, ht int, stride, fourcc uint32, modifier uint64, flip bool) error {
	h.graphMu.Lock()
	defer h.graphMu.Unlock()
	if h.e == nil {
		return nil
	}
	f := C.int(0)
	if flip {
		f = 1
	}
	pts := C.int64_t(time.Since(h.t0).Microseconds())
	if C.venc_push_dmabuf(h.e, C.int(fd), C.int(w), C.int(ht), C.uint32_t(stride), C.uint32_t(fourcc), C.uint64_t(modifier), f, pts) < 0 {
		return errors.New(C.GoString(C.venc_error(h.e)))
	}
	h.signal()
	return nil
}

func (h *HWEncoder) PushCPU(data unsafe.Pointer, w, ht, stride int, rgb bool) error {
	h.graphMu.Lock()
	defer h.graphMu.Unlock()
	if h.e == nil {
		return nil
	}
	r := C.int(0)
	if rgb {
		r = 1
	}
	pts := C.int64_t(time.Since(h.t0).Microseconds())
	if C.venc_push_cpu(h.e, (*C.uint8_t)(data), C.int(w), C.int(ht), C.int(stride), r, pts) < 0 {
		return errors.New(C.GoString(C.venc_error(h.e)))
	}
	h.signal()
	return nil
}

func (h *HWEncoder) RequestKeyframe() { h.key.Store(true) }

func (h *HWEncoder) SetRate(kbps, fps int) {
	h.encMu.Lock()
	defer h.encMu.Unlock()
	if h.e != nil {
		C.venc_rate(h.e, C.int(kbps), C.int(fps))
	}
}

func (h *HWEncoder) Close() {
	h.closing.Do(func() { close(h.done) })
	h.graphMu.Lock()
	h.encMu.Lock()
	defer h.graphMu.Unlock()
	defer h.encMu.Unlock()
	if h.e != nil {
		C.venc_close(h.e)
		h.e = nil
	}
}

type OpusEncoder struct {
	mu sync.Mutex
	a  *C.aenc
}

func NewOpusEncoder(rate, channels, bits int, isFloat, isSigned bool, kbps int) (*OpusEncoder, error) {
	b := func(v bool) C.int {
		if v {
			return 1
		}
		return 0
	}
	a := C.aenc_open(C.int(rate), C.int(channels), C.int(bits), b(isFloat), b(isSigned), C.int(kbps))
	if a == nil {
		return nil, errors.New("opus encoder unavailable for this audio format")
	}
	return &OpusEncoder{a: a}, nil
}

func (o *OpusEncoder) Push(pcm []byte, emit func([]byte)) {
	o.mu.Lock()
	defer o.mu.Unlock()
	if o.a == nil || len(pcm) == 0 {
		return
	}
	C.aenc_push(o.a, (*C.uint8_t)(unsafe.Pointer(&pcm[0])), C.int(len(pcm)))
	for {
		var p *C.uint8_t
		var n C.int
		if C.aenc_pull(o.a, &p, &n) <= 0 {
			return
		}
		emit(C.GoBytes(unsafe.Pointer(p), n))
	}
}

func (o *OpusEncoder) Close() {
	o.mu.Lock()
	defer o.mu.Unlock()
	if o.a != nil {
		C.aenc_close(o.a)
		o.a = nil
	}
}
