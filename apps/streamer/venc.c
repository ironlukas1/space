#include "venc.h"

#include <libavcodec/avcodec.h>
#include <libavfilter/avfilter.h>
#include <libavfilter/buffersink.h>
#include <libavfilter/buffersrc.h>
#include <libavutil/audio_fifo.h>
#include <libavutil/hwcontext.h>
#include <libavutil/hwcontext_drm.h>
#include <libavutil/hwcontext_vaapi.h>
#include <libavutil/opt.h>
#include <libswresample/swresample.h>
#include <pthread.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/stat.h>
#include <errno.h>
#include <unistd.h>
#include <va/va.h>

#define FOURCC(a, b, c, d) ((uint32_t)(a) | ((uint32_t)(b) << 8) | ((uint32_t)(c) << 16) | ((uint32_t)(d) << 24))

enum { KIND_NONE, KIND_DMABUF, KIND_CPU };

#define QUEUE 3
#define CACHE 4

typedef struct {
    ino_t ino;
    AVFrame *va;
    int64_t used;
} mapped;

struct venc {
    AVBufferRef *va_dev, *drm_dev, *in_frames, *map_frames;
    mapped cache[CACHE];
    int64_t tick;
    AVFilterGraph *graph;
    AVFilterContext *src, *sink;
    AVCodecContext *cc;
    AVBufferRef *cc_frames;
    AVPacket *pkt;
    AVFrame *out;
    char codec[32];
    int high, kbps, fps;
    int kind, w, h, flip, rgb, dirty;
    uint32_t fourcc;
    uint64_t modifier;
    pthread_mutex_t qlock;
    AVFrame *queue[QUEUE];
    int queued;
    char err[256];
};

static int fail(venc *e, int ret, const char *what) {
    char buf[128];
    av_strerror(ret, buf, sizeof buf);
    snprintf(e->err, sizeof e->err, "%s: %s", what, buf);
    return ret < 0 ? ret : -1;
}

static void teardown(venc *e) {
    avfilter_graph_free(&e->graph);
    e->src = e->sink = NULL;
    for (int i = 0; i < CACHE; i++) {
        av_frame_free(&e->cache[i].va);
        e->cache[i].ino = 0;
    }
    av_buffer_unref(&e->map_frames);
    av_buffer_unref(&e->in_frames);
    e->kind = KIND_NONE;
}

static void close_encoder(venc *e) {
    avcodec_free_context(&e->cc);
    av_buffer_unref(&e->cc_frames);
}

venc *venc_open(const char *node, const char *codec, int high, int kbps, int fps, char *err, int errlen) {
    venc *e = calloc(1, sizeof *e);
    char buf[128];
    int ret = av_hwdevice_ctx_create(&e->drm_dev, AV_HWDEVICE_TYPE_DRM, node, NULL, 0);
    if (ret >= 0)
        ret = av_hwdevice_ctx_create_derived(&e->va_dev, AV_HWDEVICE_TYPE_VAAPI, e->drm_dev, 0);
    if (ret < 0) {
        av_strerror(ret, buf, sizeof buf);
        snprintf(err, errlen, "VAAPI on %s: %s", node, buf);
        av_buffer_unref(&e->va_dev);
        av_buffer_unref(&e->drm_dev);
        free(e);
        return NULL;
    }
    pthread_mutex_init(&e->qlock, NULL);
    snprintf(e->codec, sizeof e->codec, "%s", codec);
    e->high = high;
    e->kbps = kbps;
    e->fps = fps;
    e->pkt = av_packet_alloc();
    e->out = av_frame_alloc();
    return e;
}

static enum AVPixelFormat drm_sw_format(uint32_t f) {
    switch (f) {
    case FOURCC('A', 'B', '2', '4'): return AV_PIX_FMT_RGBA;
    case FOURCC('X', 'B', '2', '4'): return AV_PIX_FMT_RGB0;
    case FOURCC('A', 'R', '2', '4'): return AV_PIX_FMT_BGRA;
    case FOURCC('X', 'R', '2', '4'): return AV_PIX_FMT_BGR0;
    default: return AV_PIX_FMT_NONE;
    }
}

static int open_encoder(venc *e, AVFrame *f) {
    close_encoder(e);
    const AVCodec *c = avcodec_find_encoder_by_name(e->codec);
    if (!c)
        return fail(e, AVERROR_ENCODER_NOT_FOUND, e->codec);
    e->cc = avcodec_alloc_context3(c);
    e->cc->width = f->width;
    e->cc->height = f->height;
    e->cc->pix_fmt = AV_PIX_FMT_VAAPI;
    e->cc->hw_frames_ctx = av_buffer_ref(f->hw_frames_ctx);
    e->cc_frames = av_buffer_ref(f->hw_frames_ctx);
    e->cc->time_base = (AVRational){1, 1000000};
    e->cc->framerate = (AVRational){e->fps, 1};
    e->cc->bit_rate = (int64_t)e->kbps * 1000;
    e->cc->rc_max_rate = (int64_t)e->kbps * 1500;
    int64_t vbv = (int64_t)e->kbps * 1500 * 4 / e->fps;
    e->cc->rc_buffer_size = vbv < 400000 ? 400000 : vbv;
    e->cc->gop_size = 100000;
    e->cc->max_b_frames = 0;
    av_opt_set(e->cc->priv_data, "rc_mode", "VBR", 0);
    av_opt_set_int(e->cc->priv_data, "async_depth", 1, 0);
    if (!strcmp(e->codec, "h264_vaapi")) {
        av_opt_set(e->cc->priv_data, "profile", e->high ? "high" : "constrained_baseline", 0);
        av_opt_set(e->cc->priv_data, "sei", "0", 0);
    } else if (!strcmp(e->codec, "hevc_vaapi")) {
        av_opt_set(e->cc->priv_data, "profile", "main", 0);
        av_opt_set(e->cc->priv_data, "sei", "0", 0);
    }
    int ret = avcodec_open2(e->cc, c, NULL);
    if (ret < 0) {
        close_encoder(e);
        return fail(e, ret, "open encoder");
    }
    e->dirty = 0;
    return 0;
}

static int configure(venc *e, int kind, int w, int h, uint32_t fourcc, uint64_t modifier, int flip, int rgb) {
    teardown(e);
    char args[256], desc[256];
    int ret;
    enum AVPixelFormat in_fmt;
    if (kind == KIND_DMABUF) {
        enum AVPixelFormat sw = drm_sw_format(fourcc);
        if (sw == AV_PIX_FMT_NONE) {
            snprintf(e->err, sizeof e->err, "unsupported dmabuf format %#x", fourcc);
            return -1;
        }
        e->in_frames = av_hwframe_ctx_alloc(e->drm_dev);
        AVHWFramesContext *fc = (AVHWFramesContext *)e->in_frames->data;
        fc->format = AV_PIX_FMT_DRM_PRIME;
        fc->sw_format = sw;
        fc->width = w;
        fc->height = h;
        if ((ret = av_hwframe_ctx_init(e->in_frames)) < 0)
            return fail(e, ret, "dmabuf frames");
        if ((ret = av_hwframe_ctx_create_derived(&e->map_frames, AV_PIX_FMT_VAAPI, e->va_dev, e->in_frames, AV_HWFRAME_MAP_READ)) < 0)
            return fail(e, ret, "map frames");
        in_fmt = AV_PIX_FMT_VAAPI;
    } else {
        in_fmt = rgb ? AV_PIX_FMT_RGB0 : AV_PIX_FMT_BGR0;
    }
    e->graph = avfilter_graph_alloc();
    snprintf(args, sizeof args, "video_size=%dx%d:pix_fmt=%d:time_base=1/1000000:pixel_aspect=1/1", w, h, in_fmt);
    if ((ret = avfilter_graph_create_filter(&e->src, avfilter_get_by_name("buffer"), "in", args, NULL, e->graph)) < 0)
        return fail(e, ret, "buffer source");
    if (kind == KIND_DMABUF) {
        AVBufferSrcParameters *par = av_buffersrc_parameters_alloc();
        par->hw_frames_ctx = e->map_frames;
        ret = av_buffersrc_parameters_set(e->src, par);
        av_free(par);
        if (ret < 0)
            return fail(e, ret, "buffer source frames");
    }
    if ((ret = avfilter_graph_create_filter(&e->sink, avfilter_get_by_name("buffersink"), "out", NULL, NULL, e->graph)) < 0)
        return fail(e, ret, "buffer sink");
    int ow = w & ~1, oh = h & ~1;
    if (kind == KIND_DMABUF)
        snprintf(desc, sizeof desc, "%sscale_vaapi=w=%d:h=%d:format=nv12", flip ? "transpose_vaapi=dir=vflip," : "", ow, oh);
    else
        snprintf(desc, sizeof desc, "hwupload,scale_vaapi=w=%d:h=%d:format=nv12", ow, oh);
    AVFilterInOut *outs = avfilter_inout_alloc(), *ins = avfilter_inout_alloc();
    outs->name = av_strdup("in");
    outs->filter_ctx = e->src;
    ins->name = av_strdup("out");
    ins->filter_ctx = e->sink;
    ret = avfilter_graph_parse_ptr(e->graph, desc, &ins, &outs, NULL);
    avfilter_inout_free(&ins);
    avfilter_inout_free(&outs);
    if (ret < 0)
        return fail(e, ret, "filter graph");
    for (unsigned i = 0; i < e->graph->nb_filters; i++) {
        AVFilterContext *f = e->graph->filters[i];
        if (!strcmp(f->filter->name, "hwupload") || !strcmp(f->filter->name, "hwmap"))
            f->hw_device_ctx = av_buffer_ref(e->va_dev);
    }
    if ((ret = avfilter_graph_config(e->graph, NULL)) < 0)
        return fail(e, ret, "configure filters");
    e->kind = kind;
    e->w = w;
    e->h = h;
    e->fourcc = fourcc;
    e->modifier = modifier;
    e->flip = flip;
    e->rgb = rgb;
    return 0;
}

static int enqueue_filtered(venc *e) {
    int ret;
    for (;;) {
        AVFrame *f = av_frame_alloc();
        ret = av_buffersink_get_frame(e->sink, f);
        if (ret < 0) {
            av_frame_free(&f);
            break;
        }
        pthread_mutex_lock(&e->qlock);
        if (e->queued == QUEUE) {
            av_frame_free(&e->queue[0]);
            memmove(e->queue, e->queue + 1, sizeof(AVFrame *) * (QUEUE - 1));
            e->queued--;
        }
        e->queue[e->queued++] = f;
        pthread_mutex_unlock(&e->qlock);
    }
    return (ret == AVERROR(EAGAIN) || ret == AVERROR_EOF) ? 0 : fail(e, ret, "filter");
}

int venc_encode(venc *e, int key) {
    for (;;) {
        pthread_mutex_lock(&e->qlock);
        AVFrame *f = e->queued ? e->queue[0] : NULL;
        if (f) {
            memmove(e->queue, e->queue + 1, sizeof(AVFrame *) * (QUEUE - 1));
            e->queued--;
        }
        pthread_mutex_unlock(&e->qlock);
        if (!f)
            return 0;
        int ret = 0;
        if (!e->cc || e->dirty || e->cc->width != f->width || e->cc->height != f->height || e->cc_frames->data != f->hw_frames_ctx->data) {
            ret = open_encoder(e, f);
            key = 1;
        }
        if (ret >= 0) {
            f->pict_type = key ? AV_PICTURE_TYPE_I : AV_PICTURE_TYPE_NONE;
            key = 0;
            ret = avcodec_send_frame(e->cc, f);
            if (ret == AVERROR(EAGAIN))
                ret = 0;
            else if (ret < 0)
                fail(e, ret, "encode");
        }
        av_frame_free(&f);
        if (ret < 0)
            return ret;
    }
}

static void free_desc(void *opaque, uint8_t *data) {
    av_free(data);
}

int venc_push_dmabuf(venc *e, int fd, int w, int h, uint32_t stride, uint32_t fourcc, uint64_t modifier, int flip, int64_t pts) {
    int ret;
    if (e->kind != KIND_DMABUF || e->w != w || e->h != h || e->fourcc != fourcc || e->modifier != modifier || e->flip != flip) {
        if ((ret = configure(e, KIND_DMABUF, w, h, fourcc, modifier, flip, 0)) < 0) {
            teardown(e);
            return ret;
        }
    }
    struct stat st;
    if (fstat(fd, &st) < 0)
        return fail(e, AVERROR(errno), "stat dmabuf");
    mapped *m = NULL, *oldest = &e->cache[0];
    for (int i = 0; i < CACHE; i++) {
        if (e->cache[i].va && e->cache[i].ino == st.st_ino)
            m = &e->cache[i];
        if (!e->cache[i].va || e->cache[i].used < oldest->used)
            oldest = &e->cache[i];
    }
    if (!m) {
        AVDRMFrameDescriptor *d = av_mallocz(sizeof *d);
        off_t size = lseek(fd, 0, SEEK_END);
        d->nb_objects = 1;
        d->objects[0].fd = fd;
        d->objects[0].size = size > 0 ? (size_t)size : (size_t)stride * h;
        d->objects[0].format_modifier = modifier;
        d->nb_layers = 1;
        d->layers[0].format = fourcc;
        d->layers[0].nb_planes = 1;
        d->layers[0].planes[0].object_index = 0;
        d->layers[0].planes[0].offset = 0;
        d->layers[0].planes[0].pitch = stride;
        AVFrame *drm = av_frame_alloc();
        drm->format = AV_PIX_FMT_DRM_PRIME;
        drm->width = w;
        drm->height = h;
        drm->data[0] = (uint8_t *)d;
        drm->buf[0] = av_buffer_create((uint8_t *)d, sizeof *d, free_desc, NULL, 0);
        drm->hw_frames_ctx = av_buffer_ref(e->in_frames);
        AVFrame *va = av_frame_alloc();
        va->format = AV_PIX_FMT_VAAPI;
        va->hw_frames_ctx = av_buffer_ref(e->map_frames);
        ret = av_hwframe_map(va, drm, AV_HWFRAME_MAP_READ);
        av_frame_free(&drm);
        if (ret < 0) {
            av_frame_free(&va);
            return fail(e, ret, "import dmabuf");
        }
        av_frame_free(&oldest->va);
        oldest->va = va;
        oldest->ino = st.st_ino;
        m = oldest;
    }
    m->used = ++e->tick;
    AVFrame *f = av_frame_clone(m->va);
    f->pts = pts;
    ret = av_buffersrc_add_frame(e->src, f);
    av_frame_free(&f);
    if (ret < 0)
        return fail(e, ret, "push dmabuf");
    return enqueue_filtered(e);
}

int venc_push_cpu(venc *e, const uint8_t *data, int w, int h, int stride, int rgb, int64_t pts) {
    int ret;
    if (e->kind != KIND_CPU || e->w != w || e->h != h || e->rgb != rgb) {
        if ((ret = configure(e, KIND_CPU, w, h, 0, 0, 0, rgb)) < 0) {
            teardown(e);
            return ret;
        }
    }
    AVFrame *f = av_frame_alloc();
    f->format = rgb ? AV_PIX_FMT_RGB0 : AV_PIX_FMT_BGR0;
    f->width = w;
    f->height = h;
    f->data[0] = (uint8_t *)data;
    f->linesize[0] = stride;
    f->pts = pts;
    ret = av_buffersrc_write_frame(e->src, f);
    av_frame_free(&f);
    if (ret < 0)
        return fail(e, ret, "push frame");
    return enqueue_filtered(e);
}

int venc_pull(venc *e, const uint8_t **data, int *size, int *key) {
    if (!e->cc)
        return 0;
    av_packet_unref(e->pkt);
    int ret = avcodec_receive_packet(e->cc, e->pkt);
    if (ret == AVERROR(EAGAIN) || ret == AVERROR_EOF)
        return 0;
    if (ret < 0)
        return fail(e, ret, "receive packet");
    *data = e->pkt->data;
    *size = e->pkt->size;
    *key = (e->pkt->flags & AV_PKT_FLAG_KEY) != 0;
    return 1;
}

void venc_rate(venc *e, int kbps, int fps) {
    if (kbps > 0)
        e->kbps = kbps;
    if (fps > 0)
        e->fps = fps;
    e->dirty = 1;
}

const char *venc_error(venc *e) {
    return e->err;
}

void venc_close(venc *e) {
    if (!e)
        return;
    teardown(e);
    close_encoder(e);
    for (int i = 0; i < e->queued; i++)
        av_frame_free(&e->queue[i]);
    pthread_mutex_destroy(&e->qlock);
    av_packet_free(&e->pkt);
    av_frame_free(&e->out);
    av_buffer_unref(&e->va_dev);
    av_buffer_unref(&e->drm_dev);
    free(e);
}

struct aenc {
    AVCodecContext *cc;
    SwrContext *swr;
    AVAudioFifo *fifo;
    AVFrame *frame;
    AVPacket *pkt;
    int in_frame_bytes;
    int64_t pts;
};

aenc *aenc_open(int rate, int channels, int bits, int is_float, int is_signed, int kbps) {
    enum AVSampleFormat in_fmt;
    if (is_float && bits == 32)
        in_fmt = AV_SAMPLE_FMT_FLT;
    else if (bits == 16 && is_signed)
        in_fmt = AV_SAMPLE_FMT_S16;
    else if (bits == 32 && is_signed)
        in_fmt = AV_SAMPLE_FMT_S32;
    else if (bits == 8 && !is_signed)
        in_fmt = AV_SAMPLE_FMT_U8;
    else
        return NULL;
    const AVCodec *c = avcodec_find_encoder_by_name("libopus");
    if (!c || channels < 1)
        return NULL;
    aenc *a = calloc(1, sizeof *a);
    a->cc = avcodec_alloc_context3(c);
    a->cc->sample_rate = 48000;
    a->cc->sample_fmt = AV_SAMPLE_FMT_S16;
    av_channel_layout_default(&a->cc->ch_layout, 2);
    a->cc->bit_rate = (int64_t)kbps * 1000;
    a->cc->time_base = (AVRational){1, 48000};
    av_opt_set(a->cc->priv_data, "application", "lowdelay", 0);
    av_opt_set(a->cc->priv_data, "frame_duration", "10", 0);
    AVChannelLayout in_layout;
    av_channel_layout_default(&in_layout, channels);
    if (avcodec_open2(a->cc, c, NULL) < 0 ||
        swr_alloc_set_opts2(&a->swr, &a->cc->ch_layout, AV_SAMPLE_FMT_S16, 48000, &in_layout, in_fmt, rate, 0, NULL) < 0 ||
        swr_init(a->swr) < 0) {
        aenc_close(a);
        return NULL;
    }
    a->in_frame_bytes = channels * bits / 8;
    a->fifo = av_audio_fifo_alloc(AV_SAMPLE_FMT_S16, 2, 9600);
    a->frame = av_frame_alloc();
    a->frame->nb_samples = a->cc->frame_size;
    a->frame->format = AV_SAMPLE_FMT_S16;
    a->frame->sample_rate = 48000;
    av_channel_layout_copy(&a->frame->ch_layout, &a->cc->ch_layout);
    av_frame_get_buffer(a->frame, 0);
    a->pkt = av_packet_alloc();
    return a;
}

int aenc_push(aenc *a, const uint8_t *pcm, int bytes) {
    int n = bytes / a->in_frame_bytes;
    int cap = swr_get_out_samples(a->swr, n);
    uint8_t *out[1] = {NULL};
    if (cap <= 0 || av_samples_alloc(out, NULL, 2, cap, AV_SAMPLE_FMT_S16, 0) < 0)
        return -1;
    const uint8_t *in[1] = {pcm};
    int got = swr_convert(a->swr, out, cap, in, n);
    if (got > 0)
        av_audio_fifo_write(a->fifo, (void **)out, got);
    av_freep(&out[0]);
    return got < 0 ? got : 0;
}

int aenc_pull(aenc *a, const uint8_t **data, int *size) {
    av_packet_unref(a->pkt);
    for (;;) {
        int ret = avcodec_receive_packet(a->cc, a->pkt);
        if (ret == 0) {
            *data = a->pkt->data;
            *size = a->pkt->size;
            return 1;
        }
        if (ret != AVERROR(EAGAIN))
            return ret == AVERROR_EOF ? 0 : ret;
        if (av_audio_fifo_size(a->fifo) < a->cc->frame_size)
            return 0;
        av_frame_make_writable(a->frame);
        av_audio_fifo_read(a->fifo, (void **)a->frame->data, a->cc->frame_size);
        a->frame->pts = a->pts;
        a->pts += a->cc->frame_size;
        if ((ret = avcodec_send_frame(a->cc, a->frame)) < 0)
            return ret;
    }
}

void aenc_close(aenc *a) {
    if (!a)
        return;
    avcodec_free_context(&a->cc);
    swr_free(&a->swr);
    if (a->fifo)
        av_audio_fifo_free(a->fifo);
    av_frame_free(&a->frame);
    av_packet_free(&a->pkt);
    free(a);
}
