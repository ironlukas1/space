#!/usr/bin/env python3
"""Copy finished renders into space's wallpaper library (run on max with sudo)."""

import json
import os
import shutil
import sys

OUT = "/mnt/models2/render/out"
DEST = "/home/admin/homelab/space/data/wallpapers/rendered"

SCENES = [
    ("earth-sunrise", "Sunrise over Europe", "Blender · NASA Blue Marble, Black Marble"),
    ("saturn", "Saturn", "Blender · Solar System Scope (CC BY 4.0)"),
    ("jupiter", "Jupiter & Io", "Blender · Solar System Scope (CC BY 4.0)"),
    ("mars", "Mars & Phobos", "Blender · Solar System Scope (CC BY 4.0)"),
    ("nebula", "Emission Nebula", "Blender · procedural volume"),
    ("galaxy", "Spiral Galaxy", "Blender · procedural volume"),
]

os.makedirs(DEST, exist_ok=True)
index = []
for sid, name, credit in SCENES:
    src = os.path.join(OUT, f"{sid}.jpg")
    if not os.path.exists(src):
        print(f"skip {sid}: not rendered")
        continue
    dst = os.path.join(DEST, f"{sid}.jpg")
    shutil.copyfile(src, dst)
    os.chown(dst, 0, 0)
    index.append({"id": sid, "name": name, "file": f"{sid}.jpg", "credit": credit})
    print(f"published {sid}")
with open(os.path.join(DEST, "index.json"), "w") as f:
    json.dump(index, f, indent=2)
print(f"{len(index)} wallpapers in {DEST}", file=sys.stderr)
