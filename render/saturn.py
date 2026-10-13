"""Saturn from above the ring plane: lit rings, ring shadows on the cloud bands, planet shadow across the rings."""

import math
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import bpy
from mathutils import Vector

import lib

opts = lib.args()
scene = lib.reset()
R = 6.0
RING_IN, RING_OUT = 1.11 * R, 2.35 * R

sun_dir = Vector((-0.78, -0.45, 0.32)).normalized()
lib.sun(sun_dir, strength=7.0, angle_deg=0.06, color=(1.0, 0.96, 0.9))

elev = math.radians(17)
dist = 6.4 * R
cam_pos = Vector((math.cos(elev) * -0.35, -math.cos(elev), math.sin(elev))).normalized() * dist
target = Vector((-1.15 * R, 0.0, 0.1 * R))
cam = lib.camera(cam_pos, target, lens=34)
cam.rotation_euler.rotate_axis("Z", math.radians(-11))

planet = lib.sphere("Saturn", R, segments=384, rings=192)
planet.scale.z = 0.902
mat = lib.material("Saturn")
n = lib.Nodes(mat)
coord = n.add("ShaderNodeTexCoord")
tex = n.planet_tex(lib.image(os.path.join(lib.TEX, "8k_saturn.jpg")), coord.outputs["Object"])
tone = n.add("ShaderNodeHueSaturation", Saturation=1.25, Value=1.05, Color=tex.outputs["Color"])
bsdf = n.add("ShaderNodeBsdfPrincipled", **{"Base Color": tone.outputs["Color"], "Roughness": 0.95})
n.link(bsdf, n.out.inputs["Surface"])
planet.data.materials.append(mat)

haze = lib.sphere("Haze", R * 1.012, segments=256, rings=128)
haze.scale.z = 0.902
hm = lib.material("Haze")
hn = lib.Nodes(hm)
hc = hn.add("ShaderNodeTexCoord")
halt = hn.math("SUBTRACT", hn.vmath("LENGTH", hc.outputs["Object"]).outputs["Value"], R)
hd = hn.math("MULTIPLY", hn.math("EXPONENT", hn.math("DIVIDE", halt, -0.02)), 1.4)
hs = hn.add("ShaderNodeVolumeScatter", Color=(0.95, 0.85, 0.65, 1), Density=hd, Anisotropy=0.5)
hn.link(hs, hn.out.inputs["Volume"])
haze.data.materials.append(hm)

rings = lib.annulus("Rings", RING_IN, RING_OUT)
rm = lib.material("Rings")
rn = lib.Nodes(rm)
rc = rn.add("ShaderNodeTexCoord")
radius = rn.vmath("LENGTH", rc.outputs["Object"]).outputs["Value"]
u = rn.math("DIVIDE", rn.math("SUBTRACT", radius, RING_IN), RING_OUT - RING_IN, clamp=True)
uv = rn.add("ShaderNodeCombineXYZ", X=u, Y=0.5)
rtex = rn.tex(lib.image(os.path.join(lib.TEX, "8k_saturn_ring_alpha.png")), uv.outputs["Vector"], "FLAT", "Linear")
rtex.extension = "EXTEND"
alpha = rn.math("POWER", rtex.outputs["Alpha"], 0.85)
ring_col = rn.add("ShaderNodeHueSaturation", Saturation=0.9, Value=2.6, Color=rtex.outputs["Color"])
diffuse = rn.add("ShaderNodeBsdfDiffuse", Color=ring_col.outputs["Color"])
translucent = rn.add("ShaderNodeBsdfTranslucent", Color=ring_col.outputs["Color"])
lit = rn.add("ShaderNodeMixShader", Fac=0.35)
rn.link(diffuse, lit.inputs[1])
rn.link(translucent, lit.inputs[2])
transparent = rn.add("ShaderNodeBsdfTransparent")
mix = rn.add("ShaderNodeMixShader", Fac=alpha)
rn.link(transparent, mix.inputs[1])
rn.link(lit, mix.inputs[2])
rn.link(mix, rn.out.inputs["Surface"])
rings.data.materials.append(rm)

titan = lib.sphere("Titan", 0.09 * R, location=(-6.5 * R, -9.0 * R, 1.6 * R), segments=96, rings=48)
tm = lib.material("Titan")
tn = lib.Nodes(tm)
tb = tn.add("ShaderNodeBsdfPrincipled", **{"Base Color": (0.75, 0.48, 0.2, 1), "Roughness": 1.0})
tn.link(tb, tn.out.inputs["Surface"])
titan.data.materials.append(tm)

raw = lib.setup_output(scene, "saturn", opts, samples=256)
lib.render(scene)

h = scene.render.resolution_y * scene.render.resolution_percentage // 100
w = scene.render.resolution_x * scene.render.resolution_percentage // 100
bg = lib.starfield(h, w, seed=23, density=0.7, milky=lib.milky_way(h, w, region=(0.55, 0.32, 0.9, 0.66), strength=0.5, tilt=-0.2))
final = os.path.join(lib.OUT, f"saturn{'-preview' if opts['preview'] else ''}.jpg")
lib.finish(raw, final, bg, bloom=0.3)
