"""Sunrise over Europe from low orbit: night side with city lights, atmospheric limb, sun breaking the horizon."""

import math
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import bpy
from mathutils import Vector

import lib

opts = lib.args()
scene = lib.reset()
R = 6.371
ALT = 0.42
LAT, LON, HEADING = math.radians(47.5), math.radians(4.0), math.radians(88)


rot = lib.orientation(LAT, LON, HEADING)

d = R + ALT
dip = math.degrees(math.acos(R / d))
cam_pos = Vector((0, 0, d))
pitch = math.radians(-(dip - 7.5))
roll = math.radians(-5)
view = Vector((math.cos(pitch), 0, math.sin(pitch)))
cam = lib.camera(cam_pos, cam_pos + view, lens=22)
cam.rotation_mode = "XYZ"
cam.rotation_euler.rotate_axis("Z", roll)

sun_el = math.radians(-(dip - 1.3))
sun_az = math.radians(9)
sun_dir = Vector((math.cos(sun_el) * math.cos(sun_az), math.cos(sun_el) * math.sin(sun_az), math.sin(sun_el)))
lib.sun(sun_dir, strength=9.0, angle_deg=0.53)
lib.sun(Vector((-0.3, -0.5, 1.0)), strength=0.035, angle_deg=0.5, color=(0.6, 0.72, 1.0))


def oriented(obj):
    obj.rotation_mode = "QUATERNION"
    obj.rotation_quaternion = rot


# ---------------------------------------------------------------- earth surface
earth = lib.sphere("Earth", R, segments=512, rings=256)
oriented(earth)
mat = lib.material("Earth")
n = lib.Nodes(mat)
coord = n.add("ShaderNodeTexCoord")
day = n.planet_tex(lib.image(os.path.join(lib.TEX, "world.200412.3x21600x10800.jpg")), coord.outputs["Object"])
night = n.planet_tex(lib.image(os.path.join(lib.TEX, "BlackMarble_2016_3km.jpg")), coord.outputs["Object"])
water = n.planet_tex(lib.image(os.path.join(lib.TEX, "8k_earth_specular_map.tif"), non_color=True), coord.outputs["Object"])
sat = n.add("ShaderNodeHueSaturation", Saturation=1.15, Value=0.95, Color=day.outputs["Color"])
rough = n.add("ShaderNodeMapRange", Value=water.outputs["Color"], **{"To Min": 0.85, "To Max": 0.22})
geo = n.add("ShaderNodeNewGeometry")
facing = n.vmath("DOT_PRODUCT", geo.outputs["Normal"], tuple(sun_dir))
nightmask = n.add("ShaderNodeMapRange", Value=facing.outputs["Value"], **{"From Min": 0.08, "From Max": -0.12})
lights = n.vmath("MULTIPLY", night.outputs["Color"], (1.0, 0.72, 0.42))
glow = n.math("POWER", n.add("ShaderNodeRGBToBW", Color=lights.outputs["Vector"]), 1.25)
strength = n.math("MULTIPLY", n.math("MULTIPLY", glow, nightmask.outputs["Result"]), 16.0)
bsdf = n.add(
    "ShaderNodeBsdfPrincipled",
    **{"Base Color": sat.outputs["Color"], "Roughness": rough.outputs["Result"], "Emission Color": lights.outputs["Vector"], "Emission Strength": strength},
)
n.link(bsdf, n.out.inputs["Surface"])
earth.data.materials.append(mat)

# ---------------------------------------------------------------- clouds
clouds = lib.sphere("Clouds", R * 1.0016, segments=512, rings=256)
oriented(clouds)
cm = lib.material("Clouds")
cn = lib.Nodes(cm)
ccoord = cn.add("ShaderNodeTexCoord")
ctex = cn.planet_tex(lib.image(os.path.join(lib.TEX, "8k_earth_clouds.jpg"), non_color=True), ccoord.outputs["Object"])
calpha = cn.math("POWER", cn.add("ShaderNodeRGBToBW", Color=ctex.outputs["Color"]), 1.3)
cbsdf = cn.add("ShaderNodeBsdfDiffuse", Color=(0.92, 0.94, 0.97, 1))
ctrans = cn.add("ShaderNodeBsdfTransparent")
cmix = cn.add("ShaderNodeMixShader", Fac=calpha, **{})
cn.link(ctrans, cmix.inputs[1])
cn.link(cbsdf, cmix.inputs[2])
cn.link(cmix, cn.out.inputs["Surface"])
clouds.data.materials.append(cm)

# ---------------------------------------------------------------- atmosphere (rayleigh + mie)
TOP = 0.2
atmo = lib.sphere("Atmosphere", R + TOP, segments=256, rings=128)
am = lib.material("Atmosphere")
an = lib.Nodes(am)
acoord = an.add("ShaderNodeTexCoord")
alt = an.math("SUBTRACT", an.vmath("LENGTH", acoord.outputs["Object"]).outputs["Value"], R)
ray_d = an.math("ADD", an.math("MULTIPLY", an.math("EXPONENT", an.math("DIVIDE", alt, -0.03)), 9.0), an.math("MULTIPLY", an.math("EXPONENT", an.math("DIVIDE", alt, -0.06)), 0.7))
mie_d = an.math("MULTIPLY", an.math("EXPONENT", an.math("DIVIDE", alt, -0.014)), 2.0)
band = an.math("EXPONENT", an.math("MULTIPLY", an.math("POWER", an.math("DIVIDE", an.math("SUBTRACT", alt, 0.1), 0.006), 2.0), -0.5))
airglow = an.add("ShaderNodeEmission", Color=(0.35, 1.0, 0.55, 1), Strength=an.math("MULTIPLY", band, 0.1))
rayleigh = an.add("ShaderNodeVolumeScatter", Color=(0.16, 0.42, 1.0, 1), Density=ray_d, Anisotropy=0.0)
mie = an.add("ShaderNodeVolumeScatter", Color=(1.0, 0.92, 0.84, 1), Density=mie_d, Anisotropy=0.78)
absorb = an.add("ShaderNodeVolumeAbsorption", Color=(1.0, 0.93, 0.85, 1), Density=an.math("MULTIPLY", mie_d, 0.4))
add1 = an.add("ShaderNodeAddShader")
an.link(rayleigh, add1.inputs[0])
an.link(mie, add1.inputs[1])
add2 = an.add("ShaderNodeAddShader")
an.link(add1, add2.inputs[0])
an.link(absorb, add2.inputs[1])
add3 = an.add("ShaderNodeAddShader")
an.link(add2, add3.inputs[0])
an.link(airglow, add3.inputs[1])
an.link(add3, an.out.inputs["Volume"])
atmo.data.materials.append(am)

raw = lib.setup_output(scene, "earth-sunrise", opts, samples=384)
scene.cycles.volume_bounces = 3
lib.render(scene)

h = scene.render.resolution_y * scene.render.resolution_percentage // 100
w = scene.render.resolution_x * scene.render.resolution_percentage // 100
sx, sy, sz = lib.project(scene, cam, cam_pos + sun_dir * 1000)
bg = lib.starfield(h, w, seed=11, density=0.8, milky=lib.milky_way(h, w, region=(0.05, 0.3, 0.45, 0.62), strength=0.35, tilt=0.5))


def sunburst(out, alpha):
    px, py = sx * w, sy * h
    if sz > 0 and 0 <= px < w and 0 <= py < h:
        occ = alpha[int(py), int(px), 0]
        lib.starburst(out, px, py, strength=2.5 * (1 - 0.85 * occ), color=(1.0, 0.9, 0.78), rays=6, scale=0.55 * w / 3840)
    return out


final = os.path.join(lib.OUT, f"earth-sunrise{'-preview' if opts['preview'] else ''}.jpg")
lib.finish(raw, final, bg, extra=sunburst, bloom=0.5)
