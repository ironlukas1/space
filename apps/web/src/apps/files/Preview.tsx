import { ChevronLeft, ChevronRight, Download, Save, X } from "lucide-react";
import { motion } from "motion/react";
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { api } from "../../lib/api";
import { useNotify } from "../../lib/notify";
import { Button } from "../ui";
import { joinPath, kindOf, KindIcon, rawUrl, type Entry } from "./types";

const PdfView = lazy(() => import("./PdfView"));

export function Preview({
  root,
  dir,
  entry,
  siblings,
  onNavigate,
  onClose,
}: {
  root: string;
  dir: string;
  entry: Entry;
  siblings: Entry[];
  onNavigate: (e: Entry) => void;
  onClose: () => void;
}) {
  const path = joinPath(dir, entry.name);
  const kind = kindOf(entry);
  const browsable = siblings.filter((s) => ["image", "video", "audio", "pdf"].includes(kindOf(s)));
  const idx = browsable.findIndex((s) => s.name === entry.name);
  const dirty = useRef(false);
  const close = () => {
    if (dirty.current && !confirm("Discard your unsaved changes to this file?")) return;
    onClose();
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).tagName === "TEXTAREA") return;
      if (e.key === "Escape") close();
      if (e.key === "ArrowRight" && idx >= 0 && browsable[idx + 1]) onNavigate(browsable[idx + 1]);
      if (e.key === "ArrowLeft" && idx > 0) onNavigate(browsable[idx - 1]);
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, [entry.name, idx]);

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      className="absolute inset-0 z-20 flex flex-col bg-[#07080f]/95 backdrop-blur-xl"
    >
      <div className="flex h-11 shrink-0 items-center gap-2 border-b border-white/[0.07] px-3">
        <span className="truncate text-[13px] font-medium">{entry.name}</span>
        <div className="ml-auto flex items-center gap-1">
          {idx >= 0 && browsable.length > 1 && (
            <span className="mr-2 text-[12px] text-ink-faint tabular-nums">
              {idx + 1} / {browsable.length}
            </span>
          )}
          <Button variant="ghost" onClick={() => window.open(rawUrl(root, path, true), "_self")}>
            <Download size={14} />
          </Button>
          <Button variant="ghost" onClick={close}>
            <X size={15} />
          </Button>
        </div>
      </div>
      <div className="relative min-h-0 flex-1">
        {kind === "image" && <img src={rawUrl(root, path)} className="absolute inset-0 m-auto max-h-full max-w-full object-contain p-4" alt="" />}
        {kind === "video" && <video src={rawUrl(root, path)} controls autoPlay className="absolute inset-0 m-auto max-h-full max-w-full" />}
        {kind === "audio" && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-6">
            <KindIcon kind="audio" size={96} />
            <audio src={rawUrl(root, path)} controls autoPlay className="w-[420px]" />
          </div>
        )}
        {kind === "pdf" && (
          <Suspense fallback={null}>
            <PdfView url={rawUrl(root, path)} />
          </Suspense>
        )}
        {kind === "text" && <TextEditor root={root} path={path} onDirty={(d) => (dirty.current = d)} />}
        {!["image", "video", "audio", "pdf", "text"].includes(kind) && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-4 text-ink-dim">
            <KindIcon kind={kind} size={96} />
            <div className="text-[13px]">No preview for this file type.</div>
            <Button variant="primary" onClick={() => window.open(rawUrl(root, path, true), "_self")}>
              <Download size={14} /> Download
            </Button>
          </div>
        )}
        {idx > 0 && (
          <button onClick={() => onNavigate(browsable[idx - 1])} className="absolute top-1/2 left-3 -translate-y-1/2 rounded-full bg-black/40 p-2 hover:bg-black/60">
            <ChevronLeft size={20} />
          </button>
        )}
        {idx >= 0 && idx < browsable.length - 1 && (
          <button onClick={() => onNavigate(browsable[idx + 1])} className="absolute top-1/2 right-3 -translate-y-1/2 rounded-full bg-black/40 p-2 hover:bg-black/60">
            <ChevronRight size={20} />
          </button>
        )}
      </div>
    </motion.div>
  );
}

function TextEditor({ root, path, onDirty }: { root: string; path: string; onDirty: (dirty: boolean) => void }) {
  const [text, setText] = useState<string | null>(null);
  const [orig, setOrig] = useState("");
  useEffect(() => {
    onDirty(text !== null && text !== orig);
    return () => onDirty(false);
  }, [text, orig]);
  const [mtime, setMtime] = useState<number | undefined>();
  const [error, setError] = useState<string | null>(null);
  const toast = useNotify((s) => s.toast);

  useEffect(() => {
    api
      .get<{ content: string; mtime: number }>(`/files/text?root=${encodeURIComponent(root)}&path=${encodeURIComponent(path)}`)
      .then((r) => {
        setText(r.content);
        setOrig(r.content);
        setMtime(r.mtime);
      })
      .catch((e) => setError(e.message));
  }, [root, path]);

  const save = async () => {
    try {
      const r = await api.put<{ mtime: number }>("/files/text", { root, path, content: text, mtime });
      setMtime(r.mtime);
      setOrig(text!);
      toast({ title: "Saved", level: "success" });
    } catch (e) {
      toast({ title: "Save failed", body: (e as Error).message, level: "error" });
    }
  };

  if (error) return <div className="p-6 text-[13px] text-bad">{error}</div>;
  if (text === null) return <div className="p-6 text-[13px] text-ink-dim">Loading…</div>;
  return (
    <div className="absolute inset-0 flex flex-col">
      <textarea
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if ((e.ctrlKey || e.metaKey) && e.key === "s") {
            e.preventDefault();
            save();
          }
        }}
        spellCheck={false}
        className="scroll-thin flex-1 resize-none bg-black/30 p-4 font-mono text-[12.5px] leading-relaxed text-ink outline-none"
      />
      <div className="flex h-11 shrink-0 items-center gap-2 border-t border-white/[0.07] px-3">
        <span className="text-[12px] text-ink-faint">{text !== orig ? "Unsaved changes" : "Saved"}</span>
        <Button variant="primary" className="ml-auto" disabled={text === orig} onClick={save}>
          <Save size={14} /> Save
        </Button>
      </div>
    </div>
  );
}
