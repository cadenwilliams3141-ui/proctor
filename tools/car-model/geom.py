"""Geometry helpers for the car build, in plain numpy.

Everything here works in CAR coordinates, the same axes the app uses for the
model: x to the car's left, y up, z toward the nose, metres. blender.py turns
them into Blender's axes when a mesh is made.

A mesh here is a (verts, faces) pair: verts an (n, 3) float array, faces a list
of index tuples (triangles, quads or n-gons).
"""

from __future__ import annotations

import math

import numpy as np
from scipy.interpolate import PchipInterpolator

Mesh = tuple[np.ndarray, list[tuple[int, ...]]]


# ── Tables: a value that changes along the car ──────────────────────────────


class Table:
    """A smooth function of one variable through (x, value) keys.

    Monotone cubic (PCHIP), so it never overshoots between keys: a body line
    drawn through these points does not ripple. Outside the keys it holds the
    end value."""

    def __init__(self, keys: list[tuple[float, float]]):
        keys = sorted(keys)
        self.x = np.array([k[0] for k in keys], float)
        self.y = np.array([k[1] for k in keys], float)
        self.f = PchipInterpolator(self.x, self.y, extrapolate=False)

    def __call__(self, x):
        x = np.clip(x, self.x[0], self.x[-1])
        return self.f(x)


def smoothstep(e0: float, e1: float, x):
    t = np.clip((np.asarray(x, float) - e0) / (e1 - e0), 0.0, 1.0)
    return t * t * (3 - 2 * t)


def bump(x, centre: float, half: float, edge: float):
    """1 within `half` of `centre`, easing to 0 over `edge` beyond it."""
    d = np.abs(np.asarray(x, float) - centre)
    return 1.0 - smoothstep(half, half + edge, d)


# ── Building blocks ─────────────────────────────────────────────────────────


def arc(cx: float, cy: float, r: float, a0: float, a1: float, n: int) -> np.ndarray:
    a = np.linspace(a0, a1, n)
    return np.stack([cx + r * np.cos(a), cy + r * np.sin(a)], 1)


def bezier(p0, p1, p2, p3, n: int) -> np.ndarray:
    t = np.linspace(0, 1, n)[:, None]
    p0, p1, p2, p3 = (np.asarray(p, float) for p in (p0, p1, p2, p3))
    return (1 - t) ** 3 * p0 + 3 * (1 - t) ** 2 * t * p1 + 3 * (1 - t) * t**2 * p2 + t**3 * p3


def loft(rings: list[np.ndarray], cap_start: bool = True, cap_end: bool = True) -> Mesh:
    """Skin a run of closed rings that all have the same vertex count.

    Rings are (m, 3) arrays. Ends are closed with a fan from the ring's
    centroid, so a ring must be star-shaped about it (every section here is)."""
    m = len(rings[0])
    verts = np.concatenate(rings)
    faces: list[tuple[int, ...]] = []
    for k in range(len(rings) - 1):
        a, b = k * m, (k + 1) * m
        for i in range(m):
            j = (i + 1) % m
            faces.append((a + i, a + j, b + j, b + i))
    extra = []
    if cap_start:
        c = len(verts) + len(extra)
        extra.append(rings[0].mean(0))
        faces += [(c, (i + 1) % m, i) for i in range(m)]
    if cap_end:
        c = len(verts) + len(extra)
        extra.append(rings[-1].mean(0))
        base = (len(rings) - 1) * m
        faces += [(c, base + i, base + (i + 1) % m) for i in range(m)]
    if extra:
        verts = np.concatenate([verts, np.array(extra)])
    return verts, faces


def lathe(profile: list[tuple[float, float]], segments: int = 48, closed: bool = True) -> Mesh:
    """Turn a (radius, axial) profile about the car's x axis (a wheel's axle).

    The profile runs from one end of the part to the other; `closed` joins it
    back to its start, for a ring-shaped section such as a tyre's."""
    p = np.asarray(profile, float)
    a = np.linspace(0, 2 * math.pi, segments, endpoint=False)
    verts = np.zeros((segments * len(p), 3))
    for s, ang in enumerate(a):
        verts[s * len(p) : (s + 1) * len(p)] = np.stack(
            [p[:, 1], p[:, 0] * np.cos(ang), p[:, 0] * np.sin(ang)], 1
        )
    n = len(p)
    faces = []
    last = n if closed else n - 1
    for s in range(segments):
        t = (s + 1) % segments
        for i in range(last):
            j = (i + 1) % n
            faces.append((s * n + i, t * n + i, t * n + j, s * n + j))
    return verts, faces


def frames(path: np.ndarray) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Tangents and a twist-free normal/binormal pair along a path."""
    t = np.gradient(path, axis=0)
    t /= np.linalg.norm(t, axis=1, keepdims=True) + 1e-12
    ref = np.array([0.0, 1.0, 0.0]) if abs(t[0][1]) < 0.9 else np.array([1.0, 0.0, 0.0])
    n = np.cross(t[0], ref)
    n /= np.linalg.norm(n)
    ns, bs = [], []
    for i in range(len(path)):
        n = n - np.dot(n, t[i]) * t[i]
        n /= np.linalg.norm(n) + 1e-12
        ns.append(n)
        bs.append(np.cross(t[i], n))
    return t, np.array(ns), np.array(bs)


def fillet(points, r: float, steps: int = 8) -> np.ndarray:
    """A polyline with every inside corner rounded to radius r (where room)."""
    p = [np.asarray(q, float) for q in points]
    out = [p[0]]
    for i in range(1, len(p) - 1):
        a, b, c = p[i - 1], p[i], p[i + 1]
        u, v = a - b, c - b
        lu, lv = np.linalg.norm(u), np.linalg.norm(v)
        if lu < 1e-9 or lv < 1e-9:
            continue
        u, v = u / lu, v / lv
        cosang = np.clip(np.dot(u, v), -1, 1)
        ang = math.acos(cosang)
        if ang > math.pi - 1e-3:
            out.append(b)
            continue
        d = min(r / math.tan(ang / 2), 0.45 * lu, 0.45 * lv)
        p0, p1 = b + u * d, b + v * d
        for k in range(steps + 1):
            t = k / steps
            out.append((1 - t) ** 2 * p0 + 2 * (1 - t) * t * b + t**2 * p1)
    out.append(p[-1])
    return np.array(out)


def tube(path, radius, sides: int = 12, caps: bool = True) -> Mesh:
    """Sweep a circle (or per-point radii) along a path."""
    path = np.asarray(path, float)
    rad = np.broadcast_to(np.asarray(radius, float), (len(path),))
    _, n, b = frames(path)
    a = np.linspace(0, 2 * math.pi, sides, endpoint=False)
    rings = [path[i] + rad[i] * (np.outer(np.cos(a), n[i]) + np.outer(np.sin(a), b[i])) for i in range(len(path))]
    return loft(rings, caps, caps)


def box(x0, x1, y0, y1, z0, z1) -> Mesh:
    v = np.array(
        [[x, y, z] for z in (z0, z1) for y in (y0, y1) for x in (x0, x1)], float
    )
    f = [(0, 2, 3, 1), (4, 5, 7, 6), (0, 1, 5, 4), (2, 6, 7, 3), (0, 4, 6, 2), (1, 3, 7, 5)]
    return v, f


def prism(poly: np.ndarray, axis: str, a0: float, a1: float) -> Mesh:
    """Extrude a simple polygon given in the plane across `axis`.

    axis 'x': poly is (z, y) — a side-view outline, extruded across the car.
    axis 'y': poly is (x, z) — a top-view outline, extruded up.
    axis 'z': poly is (x, y) — a front-view outline, extruded along the car."""
    poly = np.asarray(poly, float)
    n = len(poly)

    def place(p, a):
        if axis == "x":
            return [a, p[1], p[0]]
        if axis == "y":
            return [p[0], a, p[1]]
        return [p[0], p[1], a]

    v = np.array([place(p, a0) for p in poly] + [place(p, a1) for p in poly])
    faces = [tuple(range(n))[::-1], tuple(range(n, 2 * n))]
    faces += [(i, (i + 1) % n, n + (i + 1) % n, n + i) for i in range(n)]
    return v, faces


def merge(*meshes: Mesh) -> Mesh:
    verts, faces, off = [], [], 0
    for v, f in meshes:
        verts.append(v)
        faces += [tuple(i + off for i in face) for face in f]
        off += len(v)
    return np.concatenate(verts), faces


def transform(mesh: Mesh, rot=None, move=(0, 0, 0), scale=1.0) -> Mesh:
    v, f = mesh
    v = np.asarray(v, float) * scale
    if rot is not None:
        v = v @ np.asarray(rot, float).T
    return v + np.asarray(move, float), f


def rot_x(a):
    c, s = math.cos(a), math.sin(a)
    return np.array([[1, 0, 0], [0, c, -s], [0, s, c]])


def rot_y(a):
    c, s = math.cos(a), math.sin(a)
    return np.array([[c, 0, s], [0, 1, 0], [-s, 0, c]])


def rot_z(a):
    c, s = math.cos(a), math.sin(a)
    return np.array([[c, -s, 0], [s, c, 0], [0, 0, 1]])


def mirror_x(mesh: Mesh) -> Mesh:
    """The other side of the car: x negated, faces turned so normals stay out."""
    v, f = mesh
    v = np.asarray(v, float) * np.array([-1, 1, 1])
    return v, [tuple(reversed(face)) for face in f]
