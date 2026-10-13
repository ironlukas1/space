#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
HOST="${SPACE_DEPLOY_HOST:-max}"
PROJECT=/home/admin/homelab/space

cd "$ROOT"
if [ -n "$(git status --porcelain)" ]; then
  echo "commit your changes first: every deploy is a tagged version" >&2
  git status --short >&2
  exit 1
fi
VERSION="$(git describe --exact-match --tags --match 'v[0-9]*' HEAD 2>/dev/null || true)"
if [ -z "$VERSION" ]; then
  LAST="$(git tag --list 'v[0-9]*' --sort=-v:refname | head -1)"
  VERSION="v$(( ${LAST#v} + 1 ))"
  NEW_TAG=1
fi
echo "==> deploying space $VERSION"

echo "==> typecheck"
(cd "$ROOT/apps/server" && bunx tsc --noEmit)
(cd "$ROOT/apps/web" && bunx tsc --noEmit)

echo "==> rsync to $HOST:~/builds/space"
ssh "$HOST" "mkdir -p ~/builds/space"
rsync -az --delete \
  --exclude node_modules --exclude .git --exclude 'apps/web/dist' --exclude data --exclude '*.sqlite*' \
  "$ROOT/" "$HOST:builds/space/"

echo "==> build and start"
ssh "$HOST" bash -s -- "$PROJECT" "$VERSION" <<'REMOTE'
set -euo pipefail
PROJECT="$1"
VERSION="$2"
sudo mkdir -p "$PROJECT/data"
if [ -f "$PROJECT/docker-compose.yml" ] && ! cmp -s ~/builds/space/deploy/docker-compose.yml "$PROJECT/docker-compose.yml"; then
  sudo cp "$PROJECT/docker-compose.yml" "$PROJECT/docker-compose.yml.bak-deploy"
fi
sudo cp ~/builds/space/deploy/docker-compose.yml "$PROJECT/docker-compose.yml"
cd "$PROJECT"
sudo docker compose config -q
sudo env SPACE_VERSION="$VERSION" docker compose build
sudo env SPACE_VERSION="$VERSION" docker compose up -d
for i in $(seq 1 40); do
  if [ "$(sudo docker inspect -f '{{.State.Health.Status}}' space 2>/dev/null)" = healthy ]; then
    sudo docker tag space:latest "space:$VERSION"
    echo "space $VERSION is healthy"
    sudo docker logs space 2>&1 | grep -E 'not set up yet' | tail -1 || true
    exit 0
  fi
  sleep 2
done
echo "space did not become healthy" >&2
sudo docker logs --tail 50 space >&2
exit 1
REMOTE

if [ -n "${NEW_TAG:-}" ]; then
  git tag -a "$VERSION" -m "space $VERSION (deployed $(date -I))"
fi
echo "==> space $VERSION is live: https://space.example.com"
