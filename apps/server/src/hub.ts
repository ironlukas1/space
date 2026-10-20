export type HubResult = { name: string; description: string; stars: number; pulls: number; official: boolean };

const hub = async (path: string) => {
  const res = await fetch(`https://hub.docker.com/v2/${path}`, { signal: AbortSignal.timeout(10_000), headers: { "user-agent": "space" } });
  if (!res.ok) throw new Error(`Docker Hub ${res.status}`);
  return res.json() as Promise<any>;
};

export async function hubSearch(q: string): Promise<HubResult[]> {
  if (q.trim().length < 2) return [];
  const body = await hub(`search/repositories/?query=${encodeURIComponent(q.trim())}&page_size=20`);
  return (body.results ?? []).map((r: any) => ({
    name: String(r.repo_name),
    description: String(r.short_description ?? ""),
    stars: Number(r.star_count ?? 0),
    pulls: Number(r.pull_count ?? 0),
    official: !!r.is_official,
  }));
}

export async function hubTags(image: string): Promise<string[]> {
  const repo = image.split(":")[0];
  const parts = repo.split("/");
  if (parts.length > 2 || (parts.length === 2 && /[.:]/.test(parts[0])) || !/^[a-z0-9][a-z0-9._-]*(\/[a-z0-9][a-z0-9._-]*)?$/i.test(repo)) return [];
  const path = parts.length === 1 ? `library/${repo}` : repo;
  const body = await hub(`repositories/${path}/tags?page_size=12&ordering=last_updated`);
  return (body.results ?? []).map((t: any) => String(t.name));
}
