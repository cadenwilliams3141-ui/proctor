"""The livery: a white body, a red band round the nose and along both sides,
and a black lower body. Colours and stripes only, no marks of any kind.

Each painted panel is cut along the livery's edges and its faces painted by
which side of each edge they lie on. The edges are planes, straight lines
seen from the side, so a colour change is a clean line on the surface and
does not step from face to face. Because every panel is cut by the same
planes, a stripe lines up across a shut line.

Seen from the side an edge is y = y0 + RISE * (Z_FRONT - z): it starts at
y0 at the nose and climbs gently toward the tail, so the band sweeps up.
"""

from __future__ import annotations

import bmesh
import numpy as np

import blender as B
import body

Z_FRONT = body.Z_NOSE
RISE = 0.022             # metres of climb per metre toward the tail
BLACK_TOP = 0.365        # the black lower body: below this at the nose
RED_LO = 0.405           # the red band: a white pinstripe above the black,
RED_HI = 0.515           # and up to just under the front lid's shut line
# The band stops short of the tail on a raked cut, so it reads as
# a stripe along the side rather than a ring round the car: z = END_Z at
# RED_LO, END_LEAN further back at RED_HI.
END_Z = -2.06
END_LEAN = 0.09

PAINTED = ("front_bumper", "front_fender", "door", "rear_fender", "rear_bumper")


def _edge(y0: float):
    """A livery edge as a plane, in Blender coordinates (x, -z, y)."""
    # y - RISE * (Z_FRONT - z) - y0 = 0  →  normal (0, dy/d(by), dy) with by = -z.
    co = (0.0, -Z_FRONT, y0)
    no = (0.0, -RISE, 1.0)
    return co, no


def _end_plane():
    # Through (z, y) = (END_Z, RED_LO) and (END_Z - END_LEAN, RED_HI).
    dz, dy = -END_LEAN, RED_HI - RED_LO
    # Normal in (z, y), perpendicular to (dz, dy), pointing forward (+z).
    nz, ny = dy, -dz
    if nz < 0:
        nz, ny = -nz, -ny
    return (0.0, -END_Z, RED_LO), (0.0, -nz, ny)


def _side(co, no, p) -> float:
    return float(np.dot(np.subtract(p, co), no))


def paint(panels: dict) -> None:
    """Cut and paint every panel the livery reaches, in place."""
    edges = [_edge(BLACK_TOP), _edge(RED_LO), _edge(RED_HI)]
    end = _end_plane()
    black, red_lo, red_hi = edges
    for name, ob in panels.items():
        if not name.startswith(PAINTED):
            continue
        bm = bmesh.new()
        bm.from_mesh(ob.data)
        for co, no in edges + [end]:
            geom = bm.verts[:] + bm.edges[:] + bm.faces[:]
            bmesh.ops.bisect_plane(bm, geom=geom, dist=1e-7, plane_co=co, plane_no=no)
        ob.data.materials.clear()
        for m in ("paint", "livery_red", "livery_black"):
            ob.data.materials.append(B.mat(m))
        for f in bm.faces:
            c = f.calc_center_median()
            if _side(*black, c) < 0:
                f.material_index = 2
            elif _side(*red_lo, c) > 0 and _side(*red_hi, c) < 0 and _side(*end, c) > 0:
                f.material_index = 1
            else:
                f.material_index = 0
        bm.to_mesh(ob.data)
        bm.free()
        B.shade(ob, 32)
