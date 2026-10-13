"""Shared helpers for space's Blender wallpaper scenes (run inside Blender 5.x, headless)."""

import math
import os
import sys

import bpy
import numpy as np
from mathutils import Vector

TEX = os.environ.get("SPACE_TEX", "/mnt/models2/render/tex")
OUT = os.environ.get("SPACE_OUT", "/mnt/models2/render/out")


def args():
    argv = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
    opts = {"preview": "--preview" in argv, "samples": None}
    for a in argv:
        if a.startswith("--samples="):
            opts["samples"] = int(a.split("=")[1])
    return opts


def reset():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    prefs = bpy.context.preferences.addons["cycles"].preferences
    for kind in ("OPTIX", "CUDA"):
        try:
            prefs.compute_device_type = kind
            prefs.get_devices()
            gpus = [d for d in prefs.devices if d.type == kind]
            if gpus:
                for d in prefs.devices:
                    d.use = d.type == kind
                print(f"[render] using {kind}: {[d.name for d in gpus]}")
                break
        except TypeError:
            continue
    scene.cycles.device = "GPU"
    scene.render.film_transparent = True
    scene.world = bpy.data.worlds.new("World")
    scene.world.color = (0, 0, 0)
    scene.world.use_nodes = True
    bg = scene.world.node_tree.nodes["Background"]
    bg.inputs["Color"].default_value = (0, 0, 0, 1)
    bg.inputs["Strength"].default_value = 0
    vs = scene.view_settings
    vs.view_transform = "AgX"
    for want in ("AgX - Punchy", "Punchy", "AgX - Medium High Contrast", "Medium High Contrast"):
        try:
            vs.look = want
            print(f"[render] look: {want}")
            break
        except TypeError:
            continue
    return scene


def setup_output(scene, name, opts, samples=256, res=(3840, 2160)):
    preview = opts["preview"]
    scene.render.resolution_x, scene.render.resolution_y = res
    scene.render.resolution_percentage = 25 if preview else 100
    scene.cycles.samples = opts["samples"] or (48 if preview else samples)
    scene.cycles.use_denoising = True
    scene.cycles.use_adaptive_sampling = True
    scene.cycles.adaptive_threshold = 0.015
    scene.cycles.max_bounces = 8
    scene.cycles.volume_bounces = 2
    scene.render.image_settings.file_format = "OPEN_EXR"
    scene.render.image_settings.color_mode = "RGBA"
    scene.render.image_settings.color_depth = "16"
    scene.render.image_settings.exr_codec = "ZIP"
    os.makedirs(OUT, exist_ok=True)
    scene.render.filepath = os.path.join(OUT, f"{name}{'-preview' if preview else ''}-raw.exr")
    return scene.render.filepath


def look_at(obj, target):
    direction = Vector(target) - obj.location
    obj.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()


def camera(location, target, lens=35, name="Camera"):
    data = bpy.data.cameras.new(name)
    data.lens = lens
    data.clip_start = 0.01
    data.clip_end = 1e6
    cam = bpy.data.objects.new(name, data)
    bpy.context.scene.collection.objects.link(cam)
    cam.location = location
    look_at(cam, target)
    bpy.context.scene.camera = cam
    return cam


def sun(direction, strength=6.0, angle_deg=0.53, color=(1.0, 0.97, 0.92)):
    """direction: vector pointing FROM the scene TOWARD the sun."""
    data = bpy.data.lights.new("Sun", "SUN")
    data.energy = strength
    data.angle = math.radians(angle_deg)
    data.color = color
    obj = bpy.data.objects.new("Sun", data)
    bpy.context.scene.collection.objects.link(obj)
    d = Vector(direction).normalized()
    obj.rotation_euler = (-d).to_track_quat("-Z", "Y").to_euler()
    return obj


def sphere(name, radius, location=(0, 0, 0), segments=256, rings=128):
    bpy.ops.mesh.primitive_uv_sphere_add(segments=segments, ring_count=rings, radius=radius, location=location)
    obj = bpy.context.active_object
    obj.name = name
    bpy.ops.object.shade_smooth()
    return obj


def annulus(name, r_in, r_out, segments=720):
    import bmesh

    mesh = bpy.data.meshes.new(name)
    bm = bmesh.new()
    inner, outer = [], []
    for i in range(segments):
        a = 2 * math.pi * i / segments
        c, s = math.cos(a), math.sin(a)
        inner.append(bm.verts.new((r_in * c, r_in * s, 0)))
        outer.append(bm.verts.new((r_out * c, r_out * s, 0)))
    for i in range(segments):
        j = (i + 1) % segments
        bm.faces.new((inner[i], outer[i], outer[j], inner[j]))
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.scene.collection.objects.link(obj)
    return obj


def image(path, non_color=False):
    img = bpy.data.images.load(path, check_existing=True)
    if non_color:
        img.colorspace_settings.name = "Non-Color"
    return img


class Nodes:
    """Tiny builder for shader node trees."""

    def __init__(self, material):
        material.use_nodes = True
        self.tree = material.node_tree
        self.n = self.tree.nodes
        self.l = self.tree.links
        self.n.clear()
        self.out = self.n.new("ShaderNodeOutputMaterial")

    def add(self, kind, **inputs):
        node = self.n.new(kind)
        for key, value in inputs.items():
            if key.startswith("_"):
                setattr(node, key[1:], value)
            elif hasattr(value, "bl_idname") or isinstance(value, bpy.types.NodeSocket):
                self.link(value, node.inputs[key])
            else:
                node.inputs[key].default_value = value
        return node

    def link(self, a, b):
        if isinstance(a, bpy.types.Node):
            a = a.outputs[0]
        self.l.new(a, b)

    def math(self, op, a, b=None, clamp=False):
        node = self.n.new("ShaderNodeMath")
        node.operation = op
        node.use_clamp = clamp
        for i, v in enumerate((a, b)):
            if v is None:
                continue
            if isinstance(v, (int, float)):
                node.inputs[i].default_value = v
            else:
                self.link(v, node.inputs[i])
        return node

    def vmath(self, op, a, b=None):
        node = self.n.new("ShaderNodeVectorMath")
        node.operation = op
        for i, v in enumerate((a, b)):
            if v is None:
                continue
            if isinstance(v, (tuple, list)):
                node.inputs[i].default_value = v
            else:
                self.link(v, node.inputs[i])
        return node

    def tex(self, img, vector=None, projection="FLAT", interpolation="Cubic"):
        node = self.n.new("ShaderNodeTexImage")
        node.image = img
        node.projection = projection
        node.interpolation = interpolation
        if vector is not None:
            self.link(vector, node.inputs["Vector"])
        return node

    def latlong(self, vector):
        """Equirect UV from a direction: u = atan2(y, x)/2pi + 0.5 (lon 0 at +X, east toward +Y), v = asin(z)/pi + 0.5."""
        nrm = self.vmath("NORMALIZE", vector)
        sep = self.add("ShaderNodeSeparateXYZ", Vector=nrm.outputs["Vector"])
        lon = self.math("ARCTAN2", sep.outputs["Y"], sep.outputs["X"])
        u = self.math("ADD", self.math("DIVIDE", lon, 2 * math.pi), 0.5)
        v = self.math("ADD", self.math("DIVIDE", self.math("ARCSINE", sep.outputs["Z"]), math.pi), 0.5)
        return self.add("ShaderNodeCombineXYZ", X=u, Y=v)

    def planet_tex(self, img, vector):
        node = self.tex(img, self.latlong(vector).outputs["Vector"], "FLAT")
        node.extension = "REPEAT"
        return node

    def ramp(self, factor, stops):
        node = self.n.new("ShaderNodeValToRGB")
        cr = node.color_ramp
        cr.elements[0].position, cr.elements[0].color = stops[0]
        cr.elements[1].position, cr.elements[1].color = stops[-1]
        for pos, col in stops[1:-1]:
            e = cr.elements.new(pos)
            e.color = col
        self.link(factor, node.inputs["Fac"])
        return node


def surface_vec(lat, lon):
    """Object-space unit vector for latitude/longitude (radians), matching Nodes.latlong."""
    return Vector((math.cos(lat) * math.cos(lon), math.cos(lat) * math.sin(lon), math.sin(lat)))


def orientation(lat, lon, heading):
    """Quaternion that puts (lat, lon) at world +Z with the given heading (radians from north) along world +X."""
    from mathutils import Matrix

    up = surface_vec(lat, lon)
    east = Vector((-math.sin(lon), math.cos(lon), 0))
    north = Vector((-math.sin(lat) * math.cos(lon), -math.sin(lat) * math.sin(lon), math.cos(lat)))
    fwd = (north * math.cos(heading) + east * math.sin(heading)).normalized()
    right = fwd.cross(up).normalized()
    obj = Matrix((fwd, right, up)).transposed()
    world = Matrix(((1, 0, 0), (0, -1, 0), (0, 0, 1))).transposed()
    return (world @ obj.transposed()).to_quaternion()


def material(name):
    return bpy.data.materials.new(name)


def project(scene, cam, world_point):
    from bpy_extras.object_utils import world_to_camera_view

    v = world_to_camera_view(scene, cam, Vector(world_point))
    return v.x, 1 - v.y, v.z


def render(scene):
    bpy.ops.render.render(write_still=True)
    print(f"[render] wrote {scene.render.filepath}")
    return scene.render.filepath


# ---------------------------------------------------------------- post-processing


def load_rgba(path):
    img = bpy.data.images.load(path)
    w, h = img.size
    px = np.empty(w * h * 4, dtype=np.float32)
    img.pixels.foreach_get(px)
    bpy.data.images.remove(img)
    return px.reshape(h, w, 4)[::-1].copy()


def save_linear(arr, path, quality=93):
    """Save scene-linear RGB through the scene's view transform (AgX) as JPEG."""
    h, w = arr.shape[:2]
    img = bpy.data.images.new("out", w, h, alpha=False, float_buffer=True)
    rgba = np.concatenate([np.maximum(arr, 0), np.ones((h, w, 1), np.float32)], axis=2)[::-1]
    img.pixels.foreach_set(rgba.astype(np.float32).ravel())
    settings = bpy.context.scene.render.image_settings
    settings.file_format = "JPEG"
    settings.color_mode = "RGB"
    settings.quality = quality
    img.save_render(path, scene=bpy.context.scene)
    bpy.data.images.remove(img)
    print(f"[render] wrote {path}")


def blur(a, sigma):
    """Gaussian-ish blur via three box passes on each axis."""
    if sigma < 0.3:
        return a
    r = max(1, int(round(sigma * 0.9)))
    out = a
    for axis in (0, 1):
        for _ in range(3):
            pad = [(0, 0)] * out.ndim
            pad[axis] = (r + 1, r)
            c = np.cumsum(np.pad(out, pad, mode="edge"), axis=axis, dtype=np.float64)
            sl_hi = [slice(None)] * out.ndim
            sl_lo = [slice(None)] * out.ndim
            sl_hi[axis] = slice(2 * r + 1, None)
            sl_lo[axis] = slice(0, -2 * r - 1)
            out = ((c[tuple(sl_hi)] - c[tuple(sl_lo)]) / (2 * r + 1)).astype(np.float32)
    return out


def starfield(h, w, seed=7, density=1.0, milky=None):
    """Display-space star field: crisp PSF stars, a few with diffraction spikes, optional milky-way band."""
    rng = np.random.default_rng(seed)
    scale = w / 3840
    sky = np.zeros((h, w, 3), np.float32)
    n = int(9000 * density * scale * scale)
    ys = rng.uniform(0, h, n)
    xs = rng.uniform(0, w, n)
    mag = rng.pareto(2.2, n) * 0.06 + 0.02
    mag = np.minimum(mag, 3.0)
    temp = rng.uniform(0, 1, n)
    col = np.stack([0.75 + 0.25 * temp, 0.82 + 0.12 * (1 - abs(temp - 0.5)), 1.0 - 0.3 * temp], axis=1).astype(np.float32)
    iy = np.clip(ys.astype(int), 0, h - 1)
    ix = np.clip(xs.astype(int), 0, w - 1)
    np.add.at(sky, (iy, ix), col * mag[:, None])
    core = blur(sky, 0.7 * scale + 0.35)
    glow = blur(sky, 3.5 * scale) * 0.35
    out = core * 6.0 + glow * 2.0
    bright = np.argsort(mag)[-int(14 * density) :]
    for i in bright:
        y, x, m = ys[i], xs[i], mag[i]
        length = int(60 * scale * min(m, 2.5))
        if length < 8:
            continue
        t = np.arange(-length, length + 1)
        fall = np.exp(-np.abs(t) / (length * 0.28)).astype(np.float32) * m * 0.55
        yy = np.clip(int(y), 0, h - 1)
        xx = np.clip(int(x) + t, 0, w - 1)
        out[yy, xx] += col[i] * fall[:, None]
        yy2 = np.clip(int(y) + t, 0, h - 1)
        out[yy2, np.clip(int(x), 0, w - 1)] += col[i] * fall[:, None]
    if milky is not None:
        out += milky
    return out


def milky_way(h, w, region=(0.18, 0.42, 0.62, 0.70), strength=0.55, tilt=-0.35):
    """Crop of the Solar System Scope milky way panorama, rotated and stretched to the frame."""
    path = os.path.join(TEX, "8k_stars_milky_way.jpg")
    if not os.path.exists(path):
        return None
    src = load_rgba(path)[..., :3]
    sh, sw = src.shape[:2]
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    u = xx / w - 0.5
    v = yy / h - 0.5
    cu = np.cos(tilt) * u - np.sin(tilt) * v * (h / w)
    cv = np.sin(tilt) * u * (w / h) + np.cos(tilt) * v
    x0, y0, x1, y1 = region
    sx = ((cu + 0.5) * (x1 - x0) + x0) * (sw - 1)
    sy = ((cv + 0.5) * (y1 - y0) + y0) * (sh - 1)
    sx = np.clip(sx, 0, sw - 1.001)
    sy = np.clip(sy, 0, sh - 1.001)
    x0i, y0i = sx.astype(int), sy.astype(int)
    fx, fy = (sx - x0i)[..., None], (sy - y0i)[..., None]
    a = src[y0i, x0i]
    b = src[y0i, x0i + 1]
    c = src[y0i + 1, x0i]
    d = src[y0i + 1, x0i + 1]
    img = (a * (1 - fx) + b * fx) * (1 - fy) + (c * (1 - fx) + d * fx) * fy
    img = np.maximum(img - 0.06, 0) ** 1.4 * strength
    return blur(img, 1.2)


def starburst(out, x, y, strength=1.0, color=(1.0, 0.95, 0.85), rays=6, scale=1.0, spikes_on=True):
    h, w = out.shape[:2]
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    dx, dy = (xx - x) / scale, (yy - y) / scale
    r = np.sqrt(dx * dx + dy * dy) + 1e-3
    ang = np.arctan2(dy, dx)
    core = np.exp(-r / 5.0) * 4.0 + np.exp(-r / 30.0) * 0.7 + np.exp(-r / 160.0) * 0.18
    spikes = (np.abs(np.cos(ang * rays / 2)) ** 220) * np.exp(-r / 260.0) * 0.55
    halo = np.exp(-((r - 240) ** 2) / (2 * 14.0**2)) * 0.025
    out += (core + (spikes + halo if spikes_on else 0))[..., None] * np.array(color, np.float32) * strength
    return out


def finish(raw_path, final_path, bg, extra=None, bloom=0.4, exposure=1.0):
    """Composite the premultiplied linear render over the star background, bloom, vignette, then AgX to JPEG."""
    rgba = load_rgba(raw_path)
    h, w = rgba.shape[:2]
    fg, alpha = rgba[..., :3], np.clip(rgba[..., 3:4], 0, 1)
    out = fg + bg * (1 - alpha) if bg is not None else fg
    if extra:
        out = extra(out, alpha)
    out = out * exposure
    bright = np.maximum(out - 1.0, 0)
    scale = w / 3840
    out = out + (blur(bright, 8 * scale) * 0.6 + blur(bright, 40 * scale) * 0.4) * bloom
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    vig = 1 - 0.3 * (((xx / w - 0.5) * 1.1) ** 2 + ((yy / h - 0.5) * 1.3) ** 2)
    save_linear(out * vig[..., None], final_path)
