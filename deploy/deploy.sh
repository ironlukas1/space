#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
HOST="${SPACE_DEPLOY_HOST:-max}"
PROJECT=/home/admin/homelab/space

echo "==> typecheck"
(cd "$ROOT/apps/server" && bunx tsc --noEmit)
(cd "$ROOT/apps/web" && bunx tsc --noEmit)

echo "==> rsync to $HOST:~/builds/space"
ssh "$HOST" "mkdir -p ~/builds/space"
rsync -az --delete \
  --exclude node_modules --exclude .git --exclude 'apps/web/dist' --exclude data --exclude '*.sqlite*' \
  "$ROOT/" "$HOST:builds/space/"

echo "==> build and start"
ssh "$HOST" bash -s -- "$PROJECT" <<'REMOTE'
set -euo pipefail
PROJECT="$1"
sudo mkdir -p "$PROJECT/data"
if [ -f "$PROJECT/docker-compose.yml" ] && ! cmp -s ~/builds/space/deploy/docker-compose.yml "$PROJECT/docker-compose.yml"; then
  sudo cp "$PROJECT/docker-compose.yml" "$PROJECT/docker-compose.yml.bak-deploy"
fi
sudo cp ~/builds/space/deploy/docker-compose.yml "$PROJECT/docker-compose.yml"
cd "$PROJECT"
sudo docker compose config -q
sudo docker compose build
sudo docker compose up -d
for i in $(seq 1 40); do
  if [ "$(sudo docker inspect -f '{{.State.Health.Status}}' space 2>/dev/null)" = healthy ]; then
    echo "space is healthy"
    sudo docker logs space 2>&1 | grep -E 'not set up yet' | tail -1 || true
    exit 0
  fi
  sleep 2
done
echo "space did not become healthy" >&2
sudo docker logs --tail 50 space >&2
exit 1
REMOTE
