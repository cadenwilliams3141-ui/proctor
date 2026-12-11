"""The Blender side of the build: meshes, booleans, materials, export.

Geometry arrives in car coordinates (x left, y up, z forward). Blender is
z-up, and its glTF exporter turns Blender's (x, y, z) into glTF's
(x, z, -y), so a car point (x, y, z) is stored in Blender as (x, -z, y) and
comes out of the exporter exactly as it went in.
"""

from __future__ import annotations

import math

import bpy  # noqa: I001 — bpy must load before bmesh
import bmesh
import numpy as np

from geom import Mesh

SOLVER = "MANIFOLD"


def reset() -> None:
    bpy.ops.wm.read_factory_settings(use_empty=True)


def to_blender(v: np.ndarray) -> np.ndarray:
    v = np.asarray(v, float)
    return np.stack([v[:, 0], -v[:, 2], v[:, 1]], 1)


def make(name: str, mesh: Mesh, material: str | None = None, group: str | None = None,
         smooth: float | None = 35.0, link: bool = True) -> bpy.types.Object:
    """A Blender object from a car-coordinate mesh.

    `smooth` is the angle in degrees above which an edge stays sharp; None
    leaves the part flat-shaded."""
    verts, faces = mesh
    me = bpy.data.meshes.new(name)
    me.from_pydata(to_blender(verts).tolist(), [], [tuple(int(i) for i in f) for f in faces])
    me.validate(clean_customdata=False)
    bm = bmesh.new()
    bm.from_mesh(me)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-6)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(me)
    bm.free()
    ob = bpy.data.objects.new(name, me)
    if link:
        bpy.context.scene.collection.objects.link(ob)
    if material:
        ob.data.materials.append(mat(material))
    if group:
        ob["group"] = group
    if smooth is not None:
        shade(ob, smooth)
    return ob


def shade(ob: bpy.types.Object, angle: float = 35.0) -> None:
    ob.data.shade_smooth()
    ob.data.set_sharp_from_angle(angle=math.radians(angle))


def apply_modifiers(ob: bpy.types.Object) -> None:
    dg = bpy.context.evaluated_depsgraph_get()
    ev = ob.evaluated_get(dg)
    me = bpy.data.meshes.new_from_object(ev)
    old = ob.data
    ob.modifiers.clear()
    ob.data = me
    me.name = ob.name
    if old.users == 0:
        bpy.data.meshes.remove(old)


def boolean(ob: bpy.types.Object, cutter: bpy.types.Object | list, op: str = "DIFFERENCE") -> bpy.types.Object:
    """Apply one boolean (or a run of them) to `ob` in place."""
    for c in cutter if isinstance(cutter, list) else [cutter]:
        m = ob.modifiers.new("bool", "BOOLEAN")
        m.operation = op
        m.solver = SOLVER
        m.object = c
        apply_modifiers(ob)
    return ob


def copy(ob: bpy.types.Object, name: str) -> bpy.types.Object:
    new = ob.copy()
    new.data = ob.data.copy()
    new.name = name
    new.data.name = name
    for k in list(new.keys()):
        del new[k]
    bpy.context.scene.collection.objects.link(new)
    return new


def cutter(mesh: Mesh) -> bpy.types.Object:
    """A boolean tool: linked so it evaluates, removed by `drop`."""
    return make("_cutter", mesh, smooth=None)


def drop(*obs) -> None:
    for ob in obs:
        if isinstance(ob, list):
            drop(*ob)
            continue
        me = ob.data
        bpy.data.objects.remove(ob)
        if me and me.users == 0:
            bpy.data.meshes.remove(me)


def bevel(ob: bpy.types.Object, width: float, segments: int = 2, angle: float = 40.0) -> bpy.types.Object:
    m = ob.modifiers.new("bevel", "BEVEL")
    m.width = width
    m.segments = segments
    m.limit_method = "ANGLE"
    m.angle_limit = math.radians(angle)
    apply_modifiers(ob)
    return ob


def join(name: str, obs: list[bpy.types.Object]) -> bpy.types.Object:
    """Many objects into one, keeping each one's materials."""
    obs = [o for o in obs if o is not None]
    bm = bmesh.new()
    mats: list[bpy.types.Material] = []
    for o in obs:
        me = o.data
        index = []
        for m in me.materials:
            if m not in mats:
                mats.append(m)
            index.append(mats.index(m))
        tmp = bmesh.new()
        tmp.from_mesh(me)
        tmp.transform(o.matrix_world)
        for f in tmp.faces:
            if index:
                f.material_index = index[f.material_index] if f.material_index < len(index) else index[0]
        m2 = bpy.data.meshes.new("_tmp")
        tmp.to_mesh(m2)
        tmp.free()
        bm.from_mesh(m2)
        bpy.data.meshes.remove(m2)
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    for m in mats:
        me.materials.append(m)
    ob = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(ob)
    drop(*obs)
    return ob


def set_material(ob: bpy.types.Object, name: str) -> None:
    ob.data.materials.clear()
    ob.data.materials.append(mat(name))


# ── Materials ────────────────────────────────────────────────────────────────
# Names are kept from the model this replaces: the app reads some of them
# (AnatomyScene treats `glass`, `light_*` and `mirror` as see-through or
# glowing and keeps them out of the shadow pass).

PALETTE: dict[str, dict] = {}


def define(name: str, color, metallic=0.0, roughness=0.5, coat=0.0, emission=None, strength=1.0, alpha=1.0):
    PALETTE[name] = dict(color=color, metallic=metallic, roughness=roughness, coat=coat,
                         emission=emission, strength=strength, alpha=alpha)


def mat(name: str) -> bpy.types.Material:
    m = bpy.data.materials.get(name)
    if m:
        return m
    spec = PALETTE[name]
    m = bpy.data.materials.new(name)
    nt = m.node_tree if m.node_tree else None
    if nt is None:
        m.use_nodes = True
        nt = m.node_tree
    p = nt.nodes.get("Principled BSDF")
    p.inputs["Base Color"].default_value = (*spec["color"], 1.0)
    p.inputs["Metallic"].default_value = spec["metallic"]
    p.inputs["Roughness"].default_value = spec["roughness"]
    if spec["coat"]:
        p.inputs["Coat Weight"].default_value = spec["coat"]
        p.inputs["Coat Roughness"].default_value = 0.05
    if spec["emission"] is not None:
        p.inputs["Emission Color"].default_value = (*spec["emission"], 1.0)
        p.inputs["Emission Strength"].default_value = spec["strength"]
    if spec["alpha"] < 1:
        p.inputs["Alpha"].default_value = spec["alpha"]
        m.surface_render_method = "BLENDED"
    return m


def export(path: str) -> None:
    bpy.ops.export_scene.gltf(
        filepath=path,
        export_format="GLB",
        export_yup=True,
        export_apply=True,
        export_extras=True,
        export_texcoords=False,
        export_normals=True,
        export_tangents=False,
        export_materials="EXPORT",
        export_cameras=False,
        export_lights=False,
        export_animations=False,
        export_skins=False,
        export_morph=False,
    )
