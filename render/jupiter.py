"""Jupiter close up with Io in transit, its shadow falling on the cloud bands."""

import math
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import bpy
from mathutils import Vector

import lib

opts = lib.args()
scene = lib.reset()
R = 7.0

sun_dir = Vector((0.85, -0.42, 0.22)).normalized()
lib.sun(sun_dir, strength=6.0, angle_deg=0.1)

cam_pos = Vector((1.0, -3.6, 0.45)) * R
cam = lib.camera(cam_pos, Vector((1.25 * R, 0, -0.1 * R)), lens=28)
cam.rotation_euler.rotate_axis("Z", math.radians(12))

planet = lib.sphere("Jupiter", R, segments=384, rings=192)
planet.scale.z = 0.935
planet.rotation_euler.z = math.radians(205)
mat = lib.material("Jupiter")
n = lib.Nodes(mat)
coord = n.add("ShaderNodeTexCoord")
tex = n.planet_tex(lib.image(os.path.join(lib.TEX, "8k_jupiter.jpg")), coord.outputs["Object"])
tone = n.add("ShaderNodeHueSaturation", Saturation=1.3, Value=1.0, Color=tex.outputs["Color"])
bump_src = n.add("ShaderNodeRGBToBW", Color=tex.outputs["Color"])
bump = n.add("ShaderNodeBump", Strength=0.08, Distance=0.02, Height=bump_src)
bsdf = n.add("ShaderNodeBsdfPrincipled", **{"Base Color": tone.outputs["Color"], "Roughness": 0.9, "Normal": bump.outputs["Normal"]})
n.link(bsdf, n.out.inputs["Surface"])
planet.data.materials.append(mat)

haze = lib.sphere("Haze", R * 1.01, segments=256, rings=128)
haze.scale.z = 0.935
hm = lib.material("Haze")
hn = lib.Nodes(hm)
hc = hn.add("ShaderNodeTexCoord")
halt = hn.math("SUBTRACT", hn.vmath("LENGTH", hc.outputs["Object"]).outputs["Value"], R)
hd = hn.math("MULTIPLY", hn.math("EXPONENT", hn.math("DIVIDE", halt, -0.018)), 2.0)
hs = hn.add("ShaderNodeVolumeScatter", Color=(0.75, 0.85, 1.0, 1), Density=hd, Anisotropy=0.4)
hn.link(hs, hn.out.inputs["Volume"])
haze.data.materials.append(hm)

io_r = 0.026 * R * 2.6
shadow_spot = (cam_pos.normalized() * 1.0 + sun_dir * 0.9).normalized() * R
shadow_spot.z += 0.28 * R
io_pos = shadow_spot + sun_dir * 1.05 * R
io = lib.sphere("Io", io_r, location=io_pos, segments=128, rings=64)
im = lib.material("Io")
inn = lib.Nodes(im)
ic = inn.add("ShaderNodeTexCoord")
noise = inn.add("ShaderNodeTexNoise", Vector=ic.outputs["Object"], Scale=6.0, Detail=10.0, Roughness=0.62)
spots = inn.add("ShaderNodeTexVoronoi", Vector=ic.outputs["Object"], Scale=9.0)
col = inn.ramp(
    noise.outputs["Fac"],
    [(0.3, (0.55, 0.42, 0.12, 1)), (0.45, (0.92, 0.82, 0.38, 1)), (0.6, (0.98, 0.9, 0.55, 1)), (0.75, (0.7, 0.3, 0.1, 1))],
)
dark = inn.math("LESS_THAN", spots.outputs["Distance"], 0.12)
dmix = inn.add("ShaderNodeMix", _data_type="RGBA")
inn.link(dark, dmix.inputs[0])
inn.link(col, dmix.inputs[6])
dmix.inputs[7].default_value = (0.18, 0.1, 0.05, 1)
ib = inn.add("ShaderNodeBsdfPrincipled", Roughness=0.95)
inn.link(dmix.outputs[2], ib.inputs["Base Color"])
inn.link(ib, inn.out.inputs["Surface"])
io.data.materials.append(im)

raw = lib.setup_output(scene, "jupiter", opts, samples=256)
lib.render(scene)

h = scene.render.resolution_y * scene.render.resolution_percentage // 100
w = scene.render.resolution_x * scene.render.resolution_percentage // 100
bg = lib.starfield(h, w, seed=31, density=0.6)
final = os.path.join(lib.OUT, f"jupiter{'-preview' if opts['preview'] else ''}.jpg")
lib.finish(raw, final, bg, bloom=0.25)
