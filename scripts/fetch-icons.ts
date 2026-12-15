import { existsSync, mkdirSync, readdirSync } from "node:fs";
import { join } from "node:path";
import YAML from "yaml";

const root = join(import.meta.dir, "..");
const out = join(root, "apps/web/public/icons");
mkdirSync(out, { recursive: true });
const { apps } = YAML.parse(await Bun.file(join(root, "catalog/apps.yaml")).text()) as { apps: { icon: string }[] };
const base = "https://cdn.jsdelivr.net/gh/homarr-labs/dashboard-icons";

const extra = ["docker", "ubuntu-linux", "debian-linux", "fedora", "windows-11", "linux", "qemu"];

for (const slug of [...new Set([...apps.map((a) => a.icon), ...extra])]) {
  if (existsSync(join(out, `${slug}.svg`)) || existsSync(join(out, `${slug}.png`))) continue;
  let saved = false;
  for (const [ext, variant] of [["svg", "-light"], ["svg", ""], ["png", "-light"], ["png", ""]]) {
    const res = await fetch(`${base}/${ext}/${slug}${variant}.${ext}`);
    if (!res.ok) continue;
    await Bun.write(join(out, `${slug}.${ext}`), await res.arrayBuffer());
    console.log(`ok   ${slug}${variant}.${ext}`);
    saved = true;
    break;
  }
  if (!saved) console.log(`MISS ${slug}`);
}

const manifest = Object.fromEntries(
  readdirSync(out)
    .filter((f) => /\.(svg|png)$/.test(f))
    .map((f) => [f.replace(/\.(svg|png)$/, ""), `/icons/${f}`]),
);
await Bun.write(join(root, "apps/web/src/icons/manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
console.log(`manifest: ${Object.keys(manifest).length} icons`);
