package main

import (
	"log"
	"strings"
	"sync"
	"time"

	"github.com/pion/interceptor"
	"github.com/pion/interceptor/pkg/cc"
	"github.com/pion/interceptor/pkg/gcc"
	"github.com/pion/rtcp"
	"github.com/pion/rtp"
	"github.com/pion/rtp/codecs"
	"github.com/pion/webrtc/v4"
	"github.com/pion/webrtc/v4/pkg/media"
)

type RTC struct {
	pc    *webrtc.PeerConnection
	audio *webrtc.TrackLocalStaticSample
	track *webrtc.TrackLocalStaticRTP
	pay   rtp.Payloader
	mu    sync.Mutex
	seq   uint16
	t0    time.Time
	ready bool
}

type RTCOptions struct {
	Codec, Fmtp      string
	Stun             string
	PortMin, PortMax uint16
	Audio            bool
	Kbps             int
	OnBitrate        func(bps int)
	OnCandidate      func(webrtc.ICECandidateInit)
	OnState          func(string)
	OnInput          func([]byte)
	OnKeyframe       func()
}

func NewRTC(o RTCOptions) (*RTC, *webrtc.SessionDescription, error) {
	mime, pay := webrtc.MimeTypeH264, rtp.Payloader(&codecs.H264Payloader{})
	switch o.Codec {
	case "h265":
		mime, pay = webrtc.MimeTypeH265, &codecs.H265Payloader{}
	case "av1":
		mime, pay = webrtc.MimeTypeAV1, &codecs.AV1Payloader{}
	case "vp9":
		mime, pay = webrtc.MimeTypeVP9, &codecs.VP9Payloader{}
	}
	fb := []webrtc.RTCPFeedback{{Type: "goog-remb"}, {Type: "ccm", Parameter: "fir"}, {Type: "nack"}, {Type: "nack", Parameter: "pli"}, {Type: "transport-cc"}}
	capability := webrtc.RTPCodecCapability{MimeType: mime, ClockRate: 90000, SDPFmtpLine: o.Fmtp, RTCPFeedback: fb}
	m := &webrtc.MediaEngine{}
	if err := m.RegisterCodec(webrtc.RTPCodecParameters{RTPCodecCapability: capability, PayloadType: 96}, webrtc.RTPCodecTypeVideo); err != nil {
		return nil, nil, err
	}
	opus := webrtc.RTPCodecCapability{MimeType: webrtc.MimeTypeOpus, ClockRate: 48000, Channels: 2, SDPFmtpLine: "minptime=10;useinbandfec=1;stereo=1"}
	if o.Audio {
		if err := m.RegisterCodec(webrtc.RTPCodecParameters{RTPCodecCapability: opus, PayloadType: 111}, webrtc.RTPCodecTypeAudio); err != nil {
			return nil, nil, err
		}
	}
	reg := &interceptor.Registry{}
	if err := webrtc.RegisterDefaultInterceptors(m, reg); err != nil {
		return nil, nil, err
	}
	maxBps := max(o.Kbps, 1000) * 1000
	ccf, err := cc.NewInterceptor(func() (cc.BandwidthEstimator, error) {
		return gcc.NewSendSideBWE(gcc.SendSideBWEInitialBitrate(maxBps*3/4), gcc.SendSideBWEMinBitrate(800_000), gcc.SendSideBWEMaxBitrate(maxBps))
	})
	if err != nil {
		return nil, nil, err
	}
	ccf.OnNewPeerConnection(func(_ string, est cc.BandwidthEstimator) {
		if o.OnBitrate != nil {
			est.OnTargetBitrateChange(o.OnBitrate)
		}
	})
	reg.Add(ccf)
	if err := webrtc.ConfigureTWCCHeaderExtensionSender(m, reg); err != nil {
		return nil, nil, err
	}
	se := webrtc.SettingEngine{}
	if o.PortMin > 0 {
		se.SetEphemeralUDPPortRange(o.PortMin, o.PortMax)
	}
	se.SetICEMaxBindingRequests(40)
	se.SetInterfaceFilter(func(n string) bool {
		for _, p := range []string{"docker", "br-", "veth", "virbr", "vnet", "lo", "tap", "cni", "flannel"} {
			if strings.HasPrefix(n, p) {
				return false
			}
		}
		return true
	})
	se.SetNetworkTypes([]webrtc.NetworkType{webrtc.NetworkTypeUDP4})
	api := webrtc.NewAPI(webrtc.WithMediaEngine(m), webrtc.WithInterceptorRegistry(reg), webrtc.WithSettingEngine(se))
	cfg := webrtc.Configuration{}
	if o.Stun != "" {
		cfg.ICEServers = []webrtc.ICEServer{{URLs: []string{"stun:" + o.Stun}}}
	}
	pc, err := api.NewPeerConnection(cfg)
	if err != nil {
		return nil, nil, err
	}
	r := &RTC{pc: pc, pay: pay, t0: time.Now()}
	track, err := webrtc.NewTrackLocalStaticRTP(capability, "video", "vm")
	if err != nil {
		pc.Close()
		return nil, nil, err
	}
	r.track = track
	tr, err := pc.AddTransceiverFromTrack(track, webrtc.RTPTransceiverInit{Direction: webrtc.RTPTransceiverDirectionSendonly})
	if err != nil {
		pc.Close()
		return nil, nil, err
	}
	go func() {
		for {
			pkts, _, err := tr.Sender().ReadRTCP()
			if err != nil {
				return
			}
			for _, p := range pkts {
				switch p.(type) {
				case *rtcp.PictureLossIndication, *rtcp.FullIntraRequest:
					o.OnKeyframe()
				}
			}
		}
	}()
	if o.Audio {
		at, err := webrtc.NewTrackLocalStaticSample(opus, "audio", "vm")
		if err == nil {
			if _, err = pc.AddTransceiverFromTrack(at, webrtc.RTPTransceiverInit{Direction: webrtc.RTPTransceiverDirectionSendonly}); err == nil {
				r.audio = at
			}
		}
	}
	ordered := true
	dc, err := pc.CreateDataChannel("input", &webrtc.DataChannelInit{Ordered: &ordered})
	if err != nil {
		pc.Close()
		return nil, nil, err
	}
	dc.OnMessage(func(msg webrtc.DataChannelMessage) { o.OnInput(msg.Data) })
	pc.OnICECandidate(func(c *webrtc.ICECandidate) {
		if c != nil {
			o.OnCandidate(c.ToJSON())
		}
	})
	pc.OnConnectionStateChange(func(s webrtc.PeerConnectionState) {
		r.mu.Lock()
		r.ready = s == webrtc.PeerConnectionStateConnected
		r.mu.Unlock()
		o.OnState(s.String())
	})
	offer, err := pc.CreateOffer(nil)
	if err != nil {
		pc.Close()
		return nil, nil, err
	}
	if err := pc.SetLocalDescription(offer); err != nil {
		pc.Close()
		return nil, nil, err
	}
	return r, pc.LocalDescription(), nil
}

func (r *RTC) Answer(sdp string) error {
	return r.pc.SetRemoteDescription(webrtc.SessionDescription{Type: webrtc.SDPTypeAnswer, SDP: sdp})
}

func (r *RTC) AddCandidate(c webrtc.ICECandidateInit) {
	time.AfterFunc(600*time.Millisecond, func() {
		if err := r.pc.AddICECandidate(c); err != nil {
			log.Printf("candidate %q: %v", c.Candidate, err)
		}
	})
}

func (r *RTC) Ready() bool {
	r.mu.Lock()
	defer r.mu.Unlock()
	return r.ready
}

func (r *RTC) Write(au AU) {
	r.mu.Lock()
	defer r.mu.Unlock()
	if !r.ready {
		return
	}
	payloads := r.pay.Payload(1200, au.Data)
	ts := uint32(au.TS.Sub(r.t0).Microseconds() * 9 / 100)
	for i, p := range payloads {
		pkt := &rtp.Packet{Header: rtp.Header{Version: 2, PayloadType: 96, SequenceNumber: r.seq, Timestamp: ts, Marker: i == len(payloads)-1}, Payload: p}
		r.seq++
		r.track.WriteRTP(pkt)
	}
}

func (r *RTC) WriteAudio(pkt []byte, d time.Duration) {
	if r.audio != nil && r.Ready() {
		r.audio.WriteSample(media.Sample{Data: pkt, Duration: d})
	}
}

func (r *RTC) Close() { r.pc.Close() }
