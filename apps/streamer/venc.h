#include <stdint.h>

typedef struct venc venc;

venc *venc_open(const char *node, const char *codec, int high, int kbps, int fps, char *err, int errlen);
int venc_push_dmabuf(venc *e, int fd, int w, int h, uint32_t stride, uint32_t fourcc, uint64_t modifier, int flip, int64_t pts);
int venc_push_cpu(venc *e, const uint8_t *data, int w, int h, int stride, int rgb, int64_t pts);
int venc_encode(venc *e, int key);
int venc_pull(venc *e, const uint8_t **data, int *size, int *key);
void venc_rate(venc *e, int kbps, int fps);
const char *venc_error(venc *e);
void venc_close(venc *e);

typedef struct aenc aenc;

aenc *aenc_open(int rate, int channels, int bits, int is_float, int is_signed, int kbps);
int aenc_push(aenc *a, const uint8_t *pcm, int bytes);
int aenc_pull(aenc *a, const uint8_t **data, int *size);
void aenc_close(aenc *a);
