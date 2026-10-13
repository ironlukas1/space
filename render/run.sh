#!/usr/bin/env bash
# Render the given scenes at full quality on max: ./run.sh earth saturn ...
set -uo pipefail
cd "$(dirname "$0")/.."
for scene in "$@"; do
  echo "=== $scene $(date +%T)"
  ./blender/blender -b --factory-startup -P "scripts/$scene.py" 2>&1 | grep -E "\[render\]|Error|Traceback|line [0-9]+"
done
echo "=== all done $(date +%T)"
