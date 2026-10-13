#!/usr/bin/env bash
set -euo pipefail

VERSION="${1:?usage: deploy/rollback.sh vN   (images on max: ssh max sudo docker image ls space)}"
HOST="${SPACE_DEPLOY_HOST:-max}"
[[ "$VERSION" =~ ^v[0-9]+$ ]] || { echo "version must look like v3" >&2; exit 1; }

ssh "$HOST" bash -s -- "$VERSION" <<'REMOTE'
set -euo pipefail
sudo docker image inspect "space:$1" >/dev/null
sudo docker tag "space:$1" space:latest
cd /home/admin/homelab/space
sudo docker compose up -d --no-build
echo "rolled back to $1"
REMOTE
