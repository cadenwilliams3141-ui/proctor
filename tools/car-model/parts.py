"""A part as the build hands it to Blender, and shapes several modules share."""

from __future__ import annotations

import math
from dataclasses import dataclass

import numpy as np

import geom as G


@dataclass
class Part:
    name: str
    mesh: G.Mesh
    material: str
    group: str
    smooth: float | None = 35.0


SIDES = (("left", 1.0), ("right", -1.0))


def sided(mesh: G.Mesh, sign: float) -> G.Mesh:
    """A mesh drawn for the car's left side, moved to the side `sign` names."""
    return mesh if sign > 0 else G.mirror_x(mesh)


def ring_sector(r0: float, r1: float, x0: float, x1: float, a0: float, a1: float, n: int = 12) -> G.Mesh:
    """A solid piece of a thick ring about the x axis: radii r0..r1, axial x0..x1,
    angles a0..a1 (radians, measured from +z toward +y)."""
    rings = []
    for a in np.linspace(a0, a1, n):
        c, s = math.cos(a), math.sin(a)
        rings.append(np.array([[x0, r0 * s, r0 * c], [x1, r0 * s, r0 * c],
                               [x1, r1 * s, r1 * c], [x0, r1 * s, r1 * c]]))
    return G.loft(rings)


def cylinder_x(r: float, x0: float, x1: float, n: int = 24) -> G.Mesh:
    return G.lathe([(0.0, x0), (r, x0), (r, x1), (0.0, x1)], n, closed=False)


def rod(a, b, r: float, sides: int = 10) -> G.Mesh:
    """A straight round bar from a to b."""
    a, b = np.asarray(a, float), np.asarray(b, float)
    return G.tube(np.array([a, (a + b) / 2, b]), r, sides)


def ball(c, r: float, n: int = 10) -> G.Mesh:
    prof = [(r * math.sin(t), r * math.cos(t)) for t in np.linspace(0, math.pi, n)]
    v, f = G.lathe(prof, n * 2, closed=False)
    return v + np.asarray(c, float), f


def helix(a, b, coil_r: float, wire_r: float, turns: float, n_per_turn: int = 16) -> G.Mesh:
    """A coil spring wound round the line from a to b."""
    a, b = np.asarray(a, float), np.asarray(b, float)
    axis = b - a
    length = np.linalg.norm(axis)
    t = axis / length
    ref = np.array([0.0, 0.0, 1.0]) if abs(t[2]) < 0.9 else np.array([1.0, 0.0, 0.0])
    u = np.cross(t, ref)
    u /= np.linalg.norm(u)
    w = np.cross(t, u)
    k = np.linspace(0, 1, int(turns * n_per_turn) + 1)
    ang = 2 * math.pi * turns * k
    pts = a + np.outer(k * length, t) + coil_r * (np.outer(np.cos(ang), u) + np.outer(np.sin(ang), w))
    return G.tube(pts, wire_r, 6)


def rounded_box(x0, x1, y0, y1, z0, z1, r: float, steps: int = 3) -> G.Mesh:
    """A box with its edges along z rounded (a front-view rounded rectangle, extruded)."""
    poly = G.fillet([(x0, y0), (x1, y0), (x1, y1), (x0, y1), (x0, y0), (x1, y0)], r, steps)[1:-1]
    return G.prism(poly, "z", z0, z1)


def plate(poly_xz, y0: float, y1: float) -> G.Mesh:
    """A flat plate seen from above (x, z outline), y0..y1 thick."""
    return G.prism(np.asarray(poly_xz, float), "y", y0, y1)
