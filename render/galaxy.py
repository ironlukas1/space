"""A grand-design spiral galaxy seen at an angle: warm bulge, blue arms with pink star-forming knots, dust lanes."""

import math
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import bpy
from mathutils import Vector

import lib

opts = lib.args()
scene = lib.reset()
RAD, HALF = 10.0, 1.2

bpy.ops.mesh.primitive_cylinder_add(vertices=96, radius=RAD, depth=2 * HALF)
dom = bpy.context.active_object
dom.name = "Galaxy"
dom.rotation_euler = (math.radians(71), 0, math.radians(-24))

m = lib.material("Galaxy")
n = lib.Nodes(m)
tc = n.add("ShaderNodeTexCoord")
p = tc.outputs["Object"]
sep = n.add("ShaderNodeSeparateXYZ", Vector=p)
r = n.math("SQRT", n.math("ADD", n.math("MULTIPLY", sep.outputs["X"], sep.outputs["X"]), n.math("MULTIPLY", sep.outputs["Y"], sep.outputs["Y"])))
theta = n.math("ARCTAN2", sep.outputs["Y"], sep.outputs["X"])
az = n.math("ABSOLUTE", sep.outputs["Z"])
wob = n.add("ShaderNodeTexNoise", Vector=p, Scale=0.45, Detail=4.0)
phase = n.math("SUBTRACT", n.math("MULTIPLY", theta, 2.0), n.math("MULTIPLY", n.math("LOGARITHM", n.math("ADD", r, 0.4), math.e), 4.4))
phase = n.math("ADD", phase, n.math("MULTIPLY", wob.outputs["Fac"], 2.2))
arms = n.math("POWER", n.math("ADD", n.math("MULTIPLY", n.math("COSINE", phase), 0.5), 0.5), 3.0)
lanes = n.math("POWER", n.math("ADD", n.math("MULTIPLY", n.math("COSINE", n.math("ADD", phase, 0.85)), 0.5), 0.5), 6.0)

disk = n.math("EXPONENT", n.math("DIVIDE", r, -3.0))
thin = n.math("EXPONENT", n.math("DIVIDE", az, -0.16))
bulge = n.math("EXPONENT", n.math("DIVIDE", n.math("SQRT", n.math("ADD", n.math("MULTIPLY", r, r), n.math("MULTIPLY", n.math("MULTIPLY", az, az), 6.0))), -0.75))
edge = n.add("ShaderNodeMapRange", Value=r, **{"From Min": RAD * 0.95, "From Max": RAD * 0.7})

clump = n.add("ShaderNodeTexNoise", Vector=p, Scale=2.4, Detail=8.0, Roughness=0.6)
star_density = n.math("MULTIPLY", n.math("MULTIPLY", n.math("MULTIPLY", disk, thin), n.math("ADD", n.math("MULTIPLY", arms, 0.85), 0.15)), clump.outputs["Fac"])

vor = n.add("ShaderNodeTexVoronoi", Vector=p, Scale=3.2)
knot = n.add("ShaderNodeMapRange", Value=vor.outputs["Distance"], **{"From Min": 0.16, "From Max": 0.02})
knots = n.math("MULTIPLY", n.math("MULTIPLY", knot.outputs["Result"], arms), n.math("MULTIPLY", thin, disk))

emit_disk = n.math("MULTIPLY", star_density, 5.0)
emit_bulge = n.math("MULTIPLY", bulge, 2.6)
emit_knots = n.math("MULTIPLY", knots, 30.0)
total = n.math("MULTIPLY", n.math("ADD", n.math("ADD", emit_disk, emit_bulge), emit_knots), edge.outputs["Result"])

c1 = n.add("ShaderNodeMix", _data_type="RGBA")
n.link(n.math("MINIMUM", n.math("DIVIDE", emit_bulge, n.math("ADD", emit_disk, 0.4)), 1.0), c1.inputs[0])
c1.inputs[6].default_value = (0.42, 0.6, 1.0, 1)
c1.inputs[7].default_value = (1.0, 0.82, 0.55, 1)
c2 = n.add("ShaderNodeMix", _data_type="RGBA")
n.link(n.math("MINIMUM", n.math("MULTIPLY", knots, 2.5), 1.0), c2.inputs[0])
n.link(c1.outputs[2], c2.inputs[6])
c2.inputs[7].default_value = (1.0, 0.25, 0.55, 1)

dust_tex = n.add("ShaderNodeTexNoise", Vector=p, Scale=1.6, Detail=10.0, Roughness=0.65)
dust = n.math(
    "MULTIPLY",
    n.math("MULTIPLY", n.math("MULTIPLY", lanes, n.math("EXPONENT", n.math("DIVIDE", az, -0.07))), n.math("MULTIPLY", disk, 40.0)),
    n.math("POWER", dust_tex.outputs["Fac"], 1.5),
)
vol = n.add(
    "ShaderNodeVolumePrincipled",
    Density=n.math("MULTIPLY", dust, edge.outputs["Result"]),
    Color=(0.5, 0.42, 0.36, 1),
    **{"Emission Strength": total, "Absorption Color": (0.05, 0.035, 0.03, 1)},
)
n.link(c2.outputs[2], vol.inputs["Emission Color"])
n.link(vol, n.out.inputs["Volume"])
dom.data.materials.append(m)

cam = lib.camera(Vector((0.0, -25.0, 2.0)), Vector((2.6, 0, -0.4)), lens=34)

raw = lib.setup_output(scene, "galaxy", opts, samples=160)
scene.cycles.volume_bounces = 0
lib.render(scene)

h = scene.render.resolution_y * scene.render.resolution_percentage // 100
w = scene.render.resolution_x * scene.render.resolution_percentage // 100
bg = lib.starfield(h, w, seed=67, density=0.9)
final = os.path.join(lib.OUT, f"galaxy{'-preview' if opts['preview'] else ''}.jpg")
lib.finish(raw, final, bg, bloom=0.4)
