import { Hono } from "hono";
import { config, hostCommand } from "./config";

const PROJECT_DIR = `${config.homelabDir}/space`;

async function dockerJson(path: string) {
  const res = await fetch(`http://docker${path}`, { unix: config.dockerSocket } as RequestInit);
  if (!res.ok) throw new Error(`docker ${path}: ${res.status}`);
  return res.json();
}

export const versions = new Hono();

versions.get("/", async (c) => {
  const images = (await dockerJson(`/images/json?filters=${encodeURIComponent(JSON.stringify({ reference: ["space"] }))}`)) as {
    Id: string;
    RepoTags: string[] | null;
    Created: number;
  }[];
  const list = images
    .flatMap((img) => (img.RepoTags ?? []).filter((t) => /^space:v\d+$/.test(t)).map((t) => ({ version: t.slice(6), id: img.Id.slice(7, 19), created: img.Created * 1000 })))
    .sort((a, b) => Number(b.version.slice(1)) - Number(a.version.slice(1)));
  return c.json({ current: process.env.SPACE_VERSION ?? "dev", versions: list });
});

versions.post("/rollback", async (c) => {
  const { version } = await c.req.json<{ version: string }>();
  if (!/^v\d+$/.test(version ?? "")) return c.json({ error: "bad version" }, 400);
  if (config.hostExec !== "nsenter") return c.json({ error: "rollback requires host access via nsenter" }, 400);
  const script = `set -e; docker image inspect space:${version} >/dev/null; docker tag space:${version} space:latest; cd ${PROJECT_DIR}; docker compose up -d --no-build`;
  const proc = Bun.spawn(hostCommand(["systemd-run", "--collect", `--unit=space-rollback-${Date.now()}`, "sh", "-c", script]), {
    stdout: "pipe",
    stderr: "pipe",
  });
  const [out, err, code] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited]);
  if (code !== 0) return c.json({ error: (err || out).trim() || `exit ${code}` }, 500);
  return c.json({ ok: true, message: `Rolling back to ${version}; space restarts in a few seconds.` });
});
