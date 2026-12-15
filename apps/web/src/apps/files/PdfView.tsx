import { useEffect, useRef, useState } from "react";
import * as pdfjs from "pdfjs-dist/legacy/build/pdf.mjs";
import workerUrl from "pdfjs-dist/legacy/build/pdf.worker.min.mjs?url";

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

export default function PdfView({ url }: { url: string }) {
  const box = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<{ pages: number; error?: string } | null>(null);

  useEffect(() => {
    let cancelled = false;
    const task = pdfjs.getDocument({ url, withCredentials: true });
    (async () => {
      try {
        const doc = await task.promise;
        if (cancelled) return;
        setState({ pages: doc.numPages });
        const container = box.current!;
        const width = Math.min(container.clientWidth - 48, 1100);
        const dpr = Math.min(devicePixelRatio || 1, 2);
        for (let n = 1; n <= doc.numPages && !cancelled; n++) {
          const page = await doc.getPage(n);
          const base = page.getViewport({ scale: 1 });
          const viewport = page.getViewport({ scale: (width / base.width) * dpr });
          const canvas = document.createElement("canvas");
          canvas.width = viewport.width;
          canvas.height = viewport.height;
          canvas.style.width = `${viewport.width / dpr}px`;
          canvas.className = "mx-auto mb-4 rounded-sm bg-white shadow-xl";
          container.appendChild(canvas);
          await page.render({ canvas, viewport }).promise;
        }
      } catch (err) {
        if (!cancelled) setState({ pages: 0, error: (err as Error).message });
      }
    })();
    return () => {
      cancelled = true;
      task.destroy();
      if (box.current) box.current.innerHTML = "";
    };
  }, [url]);

  return (
    <div className="scroll-thin absolute inset-0 overflow-y-auto bg-[#1b1e2b] py-6">
      {state?.error && <div className="p-6 text-center text-[13px] text-bad">Couldn't open this PDF: {state.error}</div>}
      {!state && <div className="p-6 text-center text-[13px] text-ink-dim">Loading…</div>}
      <div ref={box} />
    </div>
  );
}
