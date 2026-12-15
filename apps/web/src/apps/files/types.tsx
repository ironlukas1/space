import { FileArchive, FileAudio, FileCode2, FileImage, FileText, FileVideo, File as FileIcon, Link2Off, FileType } from "lucide-react";

export type Entry = { name: string; type: "dir" | "file" | "broken"; size: number; mtime: number; link: boolean };
export type Kind = "dir" | "image" | "video" | "audio" | "pdf" | "text" | "archive" | "other" | "broken";

const EXT: Record<string, Kind> = {};
for (const e of ["png", "jpg", "jpeg", "gif", "webp", "avif", "svg", "bmp", "ico"]) EXT[e] = "image";
for (const e of ["mp4", "m4v", "webm", "mkv", "mov"]) EXT[e] = "video";
for (const e of ["mp3", "m4a", "flac", "wav", "ogg", "opus"]) EXT[e] = "audio";
for (const e of ["zip", "tar", "gz", "tgz", "xz", "zst", "7z", "rar", "bz2"]) EXT[e] = "archive";
for (const e of [
  "txt", "md", "json", "yml", "yaml", "toml", "ini", "conf", "cfg", "env", "log", "csv", "xml", "html", "css", "js", "ts", "tsx", "jsx",
  "py", "sh", "fish", "bash", "go", "rs", "c", "h", "cpp", "java", "kt", "sql", "lua", "nix", "service", "timer", "properties", "gitignore",
  "dockerfile", "srt", "vtt", "nfo",
])
  EXT[e] = "text";
EXT.pdf = "pdf";

export function kindOf(e: Pick<Entry, "name" | "type">): Kind {
  if (e.type === "dir") return "dir";
  if (e.type === "broken") return "broken";
  const lower = e.name.toLowerCase();
  if (["dockerfile", "makefile", "license", "readme", ".env"].includes(lower) || lower.startsWith(".env")) return "text";
  const ext = lower.includes(".") ? lower.split(".").pop()! : "";
  return EXT[ext] ?? "other";
}

export function FolderGlyph({ size = 56 }: { size?: number }) {
  return (
    <svg viewBox="0 0 64 52" width={size} height={(size * 52) / 64} aria-hidden>
      <defs>
        <linearGradient id="fg-back" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#7cc0ff" />
          <stop offset="1" stopColor="#3f8cf0" />
        </linearGradient>
        <linearGradient id="fg-front" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#9fd2ff" />
          <stop offset="1" stopColor="#5aa4f7" />
        </linearGradient>
      </defs>
      <path d="M4 8a4 4 0 0 1 4-4h14l5 5h29a4 4 0 0 1 4 4v31a4 4 0 0 1-4 4H8a4 4 0 0 1-4-4z" fill="url(#fg-back)" />
      <path d="M2 18a4 4 0 0 1 4-4h52a4 4 0 0 1 4 4l-2 26a4 4 0 0 1-4 4H8a4 4 0 0 1-4-4z" fill="url(#fg-front)" />
      <path d="M2 18a4 4 0 0 1 4-4h52a4 4 0 0 1 4 4" fill="none" stroke="#fff" strokeOpacity=".45" />
    </svg>
  );
}

const TINT: Record<Kind, string> = {
  dir: "#5aa4f7",
  image: "#f472b6",
  video: "#a78bfa",
  audio: "#fb923c",
  pdf: "#f87171",
  text: "#94a3b8",
  archive: "#facc15",
  other: "#94a3b8",
  broken: "#64748b",
};

export function KindIcon({ kind, size = 56 }: { kind: Kind; size?: number }) {
  if (kind === "dir") return <FolderGlyph size={size} />;
  const Icon = { image: FileImage, video: FileVideo, audio: FileAudio, pdf: FileType, text: FileCode2, archive: FileArchive, other: FileIcon, broken: Link2Off }[kind] ?? FileText;
  return (
    <div
      className="flex items-center justify-center rounded-[10px]"
      style={{ width: size * 0.78, height: size, background: `linear-gradient(180deg, ${TINT[kind]}33, ${TINT[kind]}18)`, boxShadow: `inset 0 0 0 1px ${TINT[kind]}55` }}
    >
      <Icon size={size * 0.42} color={TINT[kind]} strokeWidth={1.6} />
    </div>
  );
}

export function rawUrl(root: string, path: string, download = false) {
  return `/api/files/raw?root=${encodeURIComponent(root)}&path=${encodeURIComponent(path)}${download ? "&download=1" : ""}`;
}

export function joinPath(a: string, b: string) {
  return a ? `${a}/${b}` : b;
}
