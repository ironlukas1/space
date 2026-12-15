"""Mars at dawn from Phobos' orbit: half-lit disk, dusty limb, Phobos tumbling in the foreground."""

import math
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import bpy
from mathutils import Vector

import lib

opts = lib.args()
scene = lib.reset()
R = 3.39

sun_dir = Vector((-0.8, -0.5, 0.33)).normalized()
lib.sun(sun_dir, strength=4.5, angle_deg=0.35, color=(1.0, 0.95, 0.88))

cam_pos = Vector((0.0, -10.4, 1.2))
cam = lib.camera(cam_pos, Vector((2.3, 0, -0.2)), lens=26)
cam.rotation_euler.rotate_axis("Z", math.radians(-8))

planet = lib.sphere("Mars", R, segments=384, rings=192)
planet.rotation_euler.z = math.radians(110)
mat = lib.material("Mars")
n = lib.Nodes(mat)
coord = n.add("ShaderNodeTexCoord")
tex = n.planet_tex(lib.image(os.path.join(lib.TEX, "8k_mars.jpg")), coord.outputs["Object"])
tone = n.add("ShaderNodeHueSaturation", Saturation=1.05, Value=1.15, Color=tex.outputs["Color"])
height = n.add("ShaderNodeRGBToBW", Color=tex.outputs["Color"])
bump = n.add("ShaderNodeBump", Strength=0.35, Distance=0.004, Height=height)
bsdf = n.add("ShaderNodeBsdfPrincipled", **{"Base Color": tone.outputs["Color"], "Roughness": 0.97, "Normal": bump.outputs["Normal"]})
n.link(bsdf, n.out.inputs["Surface"])
planet.data.materials.append(mat)

atmo = lib.sphere("Atmosphere", R + 0.12, segments=256, rings=128)
am = lib.material("Atmosphere")
an = lib.Nodes(am)
ac = an.add("ShaderNodeTexCoord")
alt = an.math("SUBTRACT", an.vmath("LENGTH", ac.outputs["Object"]).outputs["Value"], R)
dust = an.math("MULTIPLY", an.math("EXPONENT", an.math("DIVIDE", alt, -0.022)), 2.6)
blue = an.math("MULTIPLY", an.math("EXPONENT", an.math("DIVIDE", alt, -0.012)), 1.2)
s1 = an.add("ShaderNodeVolumeScatter", Color=(1.0, 0.62, 0.42, 1), Density=dust, Anisotropy=0.65)
s2 = an.add("ShaderNodeVolumeScatter", Color=(0.35, 0.55, 1.0, 1), Density=blue, Anisotropy=0.0)
add = an.add("ShaderNodeAddShader")
an.link(s1, add.inputs[0])
an.link(s2, add.inputs[1])
an.link(add, an.out.inputs["Volume"])
atmo.data.materials.append(am)

phobos = lib.sphere("Phobos", 0.06, location=cam_pos + Vector((-0.55, 1.6, -0.3)), segments=192, rings=96)
phobos.scale = (1.0, 0.82, 0.68)
phobos.rotation_euler = (0.4, 0.9, 0.2)
tx = bpy.data.textures.new("Lumps", type="CLOUDS")
tx.noise_scale = 0.06
tx.noise_depth = 4
disp = phobos.modifiers.new("Displace", "DISPLACE")
disp.texture = tx
disp.strength = 0.016
disp.texture_coords = "LOCAL"
pm = lib.material("Phobos")
pn = lib.Nodes(pm)
pc = pn.add("ShaderNodeTexCoord")
vor = pn.add("ShaderNodeTexVoronoi", Vector=pc.outputs["Object"], Scale=55.0)
crater = pn.math("POWER", pn.math("MINIMUM", pn.math("MULTIPLY", vor.outputs["Distance"], 3.2), 1.0), 0.6)
fine = pn.add("ShaderNodeTexNoise", Vector=pc.outputs["Object"], Scale=140.0, Detail=12.0)
hgt = pn.math("ADD", crater, pn.math("MULTIPLY", fine.outputs["Fac"], 0.35))
pbump = pn.add("ShaderNodeBump", Strength=0.9, Distance=0.002, Height=hgt)
pcol = pn.ramp(fine.outputs["Fac"], [(0.3, (0.26, 0.21, 0.18, 1)), (0.7, (0.46, 0.38, 0.32, 1))])
pb = pn.add("ShaderNodeBsdfPrincipled", Roughness=1.0, Normal=pbump.outputs["Normal"])
pn.link(pcol, pb.inputs["Base Color"])
pn.link(pb, pn.out.inputs["Surface"])
phobos.data.materials.append(pm)

raw = lib.setup_output(scene, "mars", opts, samples=256)
lib.render(scene)

h = scene.render.resolution_y * scene.render.resolution_percentage // 100
w = scene.render.resolution_x * scene.render.resolution_percentage // 100
bg = lib.starfield(h, w, seed=41, density=0.9, milky=lib.milky_way(h, w, region=(0.3, 0.3, 0.7, 0.7), strength=0.3, tilt=0.8))
final = os.path.join(lib.OUT, f"mars{'-preview' if opts['preview'] else ''}.jpg")
lib.finish(raw, final, bg, bloom=0.25)
