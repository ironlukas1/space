export async function captureFrame(path: string, timeoutMs = 4000): Promise<{ width: number; height: number; pixels: Uint8Array }> {
  let buf = new Uint8Array(0);
  let wake: (() => void) | null = null;
  let closed = false;
  const sock = await Bun.connect({
    unix: path,
    socket: {
      data(_s, chunk) {
        const next = new Uint8Array(buf.length + chunk.length);
        next.set(buf);
        next.set(chunk, buf.length);
        buf = next;
        wake?.();
      },
      close() {
        closed = true;
        wake?.();
      },
      error() {
        closed = true;
        wake?.();
      },
    },
  });
  const deadline = Date.now() + timeoutMs;
  const need = async (n: number) => {
    while (buf.length < n) {
      if (closed) throw new Error("VNC closed");
      if (Date.now() > deadline) throw new Error("VNC timed out");
      await new Promise<void>((r) => {
        wake = r;
        setTimeout(r, 200);
      });
      wake = null;
    }
  };
  const take = async (n: number) => {
    await need(n);
    const out = buf.slice(0, n);
    buf = buf.slice(n);
    return out;
  };
  const u16 = (b: Uint8Array, o = 0) => (b[o] << 8) | b[o + 1];
  const u32 = (b: Uint8Array, o = 0) => ((b[o] << 24) >>> 0) + (b[o + 1] << 16) + (b[o + 2] << 8) + b[o + 3];
  try {
    await take(12);
    sock.write("RFB 003.008\n");
    const n = (await take(1))[0];
    await take(n);
    sock.write(new Uint8Array([1]));
    await take(4);
    sock.write(new Uint8Array([1]));
    const init = await take(24);
    const width = u16(init, 0);
    const height = u16(init, 2);
    await take(u32(init, 20));
    const pf = new Uint8Array(20);
    pf.set([0, 0, 0, 0, 32, 24, 0, 1, 0, 255, 0, 255, 0, 255, 16, 8, 0, 0, 0, 0]);
    sock.write(pf);
    sock.write(new Uint8Array([2, 0, 0, 1, 0, 0, 0, 0]));
    sock.write(new Uint8Array([3, 0, 0, 0, 0, 0, width >> 8, width & 255, height >> 8, height & 255]));
    const pixels = new Uint8Array(width * height * 4);
    for (;;) {
      const type = (await take(1))[0];
      if (type !== 0) continue;
      const head = await take(3);
      const rects = u16(head, 1);
      for (let i = 0; i < rects; i++) {
        const r = await take(12);
        const x = u16(r, 0);
        const y = u16(r, 2);
        const w = u16(r, 4);
        const h = u16(r, 6);
        const enc = (u32(r, 8) | 0) as number;
        if (enc !== 0) throw new Error(`unexpected encoding ${enc}`);
        const data = await take(w * h * 4);
        for (let row = 0; row < h; row++) pixels.set(data.subarray(row * w * 4, (row + 1) * w * 4), ((y + row) * width + x) * 4);
      }
      return { width, height, pixels };
    }
  } finally {
    sock.end();
  }
}
