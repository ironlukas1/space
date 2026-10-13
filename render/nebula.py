"""Emission nebula: a cavity blown out by a young star cluster, glowing hydrogen walls, oxygen-teal core, dark dust lanes."""

import math
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import bpy
from mathutils import Vector

import lib

opts = lib.args()
scene = lib.reset()
SIZE = (16.0, 9.0, 9.0)
CORE = Vector((-1.6, 0.4, 0.6))

bpy.ops.mesh.primitive_cube_add(size=1)
dom = bpy.context.active_object
dom.name = "Nebula"
dom.scale = SIZE
bpy.ops.object.transform_apply(scale=True)

m = lib.material("Nebula")
n = lib.Nodes(m)
tc = n.add("ShaderNodeTexCoord")
p = tc.outputs["Object"]
warp_tex = n.add("ShaderNodeTexNoise", Vector=p, Scale=0.18, Detail=3.0, Roughness=0.5)
warp = n.vmath("SCALE", n.vmath("SUBTRACT", warp_tex.outputs["Color"], (0.5, 0.5, 0.5)))
warp.inputs["Scale"].default_value = 6.0
q = n.vmath("ADD", p, warp)
body = n.add("ShaderNodeTexNoise", Vector=q.outputs["Vector"], Scale=0.22, Detail=9.0, Roughness=0.62, Distortion=0.6)
fil_tex = n.add("ShaderNodeTexNoise", Vector=q.outputs["Vector"], Scale=0.9, Detail=12.0, Roughness=0.68, Distortion=1.2)
filaments = n.add("ShaderNodeMapRange", Value=fil_tex.outputs["Fac"], **{"From Min": 0.42, "From Max": 0.68})
shape = n.add("ShaderNodeMapRange", Value=body.outputs["Fac"], **{"From Min": 0.5, "From Max": 0.7})
dist = n.vmath("DISTANCE", p, tuple(CORE)).outputs["Value"]
cavity = n.add("ShaderNodeMapRange", Value=dist, **{"From Min": 2.2, "From Max": 5.2})
ell = n.vmath("LENGTH", n.vmath("DIVIDE", p, tuple(s / 2 for s in SIZE)))
ragged = n.math("ADD", ell.outputs["Value"], n.math("MULTIPLY", n.math("SUBTRACT", warp_tex.outputs["Fac"], 0.5), 1.1))
fall = n.add("ShaderNodeMapRange", Value=ragged, **{"From Min": 0.95, "From Max": 0.35})
density = n.math("MULTIPLY", n.math("MULTIPLY", shape.outputs["Result"], cavity.outputs["Result"]), fall.outputs["Result"])
density = n.math("MULTIPLY", density, n.math("ADD", n.math("MULTIPLY", filaments.outputs["Result"], 0.85), 0.15))
density = n.math("MULTIPLY", n.math("POWER", density, 1.3), 0.9)

near = n.add("ShaderNodeMapRange", Value=dist, **{"From Min": 3.0, "From Max": 9.5})
heat = n.math("SUBTRACT", 1.0, near.outputs["Result"])
core = n.add("ShaderNodeMapRange", Value=dist, **{"From Min": 2.4, "From Max": 5.0})
oiii = n.math("SUBTRACT", 1.0, core.outputs["Result"])
hue = n.add("ShaderNodeTexNoise", Vector=p, Scale=0.09, Detail=2.0)
red = n.add("ShaderNodeMix", _data_type="RGBA")
n.link(hue.outputs["Fac"], red.inputs[0])
red.inputs[6].default_value = (1.0, 0.08, 0.22, 1)
red.inputs[7].default_value = (0.95, 0.3, 0.7, 1)
col = n.add("ShaderNodeMix", _data_type="RGBA")
n.link(oiii, col.inputs[0])
n.link(red.outputs[2], col.inputs[6])
col.inputs[7].default_value = (0.08, 0.85, 0.95, 1)
emit = n.math("MULTIPLY", n.math("MULTIPLY", density, n.math("ADD", n.math("POWER", heat, 1.8), 0.06)), 2.6)

dust_tex = n.add("ShaderNodeTexNoise", Vector=q.outputs["Vector"], Scale=0.55, Detail=10.0, Roughness=0.7)
dust = n.add("ShaderNodeMapRange", Value=dust_tex.outputs["Fac"], **{"From Min": 0.6, "From Max": 0.78})
dust_d = n.math("MULTIPLY", n.math("MULTIPLY", dust.outputs["Result"], fall.outputs["Result"]), 3.5)

vol = n.add(
    "ShaderNodeVolumePrincipled",
    Density=n.math("ADD", density, dust_d),
    Color=(0.35, 0.22, 0.28, 1),
    Anisotropy=0.35,
    **{"Emission Strength": emit, "Absorption Color": (0.08, 0.05, 0.04, 1)},
)
n.link(col.outputs[2], vol.inputs["Emission Color"])
n.link(vol, n.out.inputs["Volume"])
dom.data.materials.append(m)

for i, (off, power) in enumerate([((0, 0, 0), 450), ((0.6, -0.4, 0.3), 220), ((-0.5, 0.3, -0.4), 220), ((0.2, 0.5, -0.6), 150)]):
    data = bpy.data.lights.new(f"Star{i}", "POINT")
    data.energy = power
    data.color = (0.75, 0.85, 1.0)
    data.shadow_soft_size = 0.05
    obj = bpy.data.objects.new(f"Star{i}", data)
    obj.location = CORE + Vector(off)
    scene.collection.objects.link(obj)

cam = lib.camera(Vector((1.5, -21.0, 1.0)), Vector((0.3, 0, 0.2)), lens=36)
cam.rotation_euler.rotate_axis("Z", math.radians(6))

raw = lib.setup_output(scene, "nebula", opts, samples=192)
scene.cycles.volume_bounces = 1
lib.render(scene)

h = scene.render.resolution_y * scene.render.resolution_percentage // 100
w = scene.render.resolution_x * scene.render.resolution_percentage // 100
bg = lib.starfield(h, w, seed=53, density=1.2)
cx, cy, cz = lib.project(scene, cam, CORE)


def cluster(out, alpha):
    rng = __import__("numpy").random.default_rng(5)
    s = w / 3840
    for _ in range(28):
        dx, dy = rng.normal(0, 70 * s, 2)
        lib.starburst(out, cx * w + dx, cy * h + dy, strength=rng.uniform(0.1, 0.6), color=(0.8, 0.88, 1.0), scale=s * rng.uniform(0.25, 0.6), spikes_on=False)
    return out


final = os.path.join(lib.OUT, f"nebula{'-preview' if opts['preview'] else ''}.jpg")
lib.finish(raw, final, bg, extra=cluster, bloom=0.45, exposure=1.5)
