"""Small pieces placed on the finished surface: louvres in the vents, lamps
behind the lenses, tail lamps, mirrors, wiper and rain light.

The lamps follow the 911's in kind (oval headlamps with four small running
lights round a projector, one light bar across the tail), drawn here from
simple shapes. Nothing carries a maker's badge, emblem or wordmark."""

from __future__ import annotations

import math

import numpy as np

import body
import geom as G
from parts import SIDES, Part, rod, rounded_box, sided


def _slat(a, b, chord: float, thick: float, normal) -> G.Mesh:
    """A flat slat from a to b (its span), `chord` wide across `normal`."""
    a, b = np.asarray(a, float), np.asarray(b, float)
    span = b - a
    n = np.asarray(normal, float)
    n /= np.linalg.norm(n)
    w = np.cross(span / np.linalg.norm(span), n)
    w /= np.linalg.norm(w)
    corners = []
    for p in (a, b):
        for dw, dn in ((-1, -1), (1, -1), (1, 1), (-1, 1)):
            corners.append(p + w * dw * chord / 2 + n * dn * thick / 2)
    v = np.array(corners)
    f = [(0, 1, 2, 3), (7, 6, 5, 4), (0, 4, 5, 1), (1, 5, 6, 2), (2, 6, 7, 3), (3, 7, 4, 0)]
    return v, f


def top_louvres(v: dict, n: int, floor: bool = True) -> G.Mesh:
    """Slats across a vent seen from above (left side), each tipped to throw
    air back, and the duct's floor under them."""
    out = []
    zs = np.linspace(v["z0"] + 0.04, v["z1"] - 0.04, n)
    for z in zs:
        x0, x1 = v["x0"] + 0.01, v["x1"] - 0.01
        y0 = body.surface_y(x0, z) - 0.018
        y1 = body.surface_y(x1, z) - 0.018
        tilt = math.radians(35)
        out.append(_slat((x0, y0, z), (x1, y1, z), 0.05, 0.005, (0, math.cos(tilt), math.sin(tilt))))
    if floor:
        xs, zs2 = (v["x0"], v["x1"]), (v["z0"], v["z1"])
        yb = min(body.surface_y(x, z) for x in xs for z in zs2) - 0.09
        out.append(G.box(xs[0] + 0.005, xs[1] - 0.005, yb, yb + 0.006, zs2[0] + 0.005, zs2[1] - 0.005))
    return G.merge(*out)


def side_louvres(poly, n: int) -> G.Mesh:
    """Horizontal slats across a side vent (outline in z, y), left side."""
    poly = np.asarray(poly, float)
    ys = np.linspace(poly[:, 1].min() + 0.03, poly[:, 1].max() - 0.03, n)
    out = []
    for y in ys:
        # Where this height crosses the outline's front and back edges.
        hits = []
        for i in range(len(poly)):
            (z0, y0), (z1, y1) = poly[i], poly[(i + 1) % len(poly)]
            if (y0 - y) * (y1 - y) <= 0 and y0 != y1:
                hits.append(z0 + (z1 - z0) * (y - y0) / (y1 - y0))
        za, zb = min(hits) + 0.004, max(hits) - 0.004
        xa = body.surface_x(y, za) - 0.012
        xb = body.surface_x(y, zb) - 0.012
        out.append(_slat((xa, y, za), (xb, y, zb), 0.045, 0.005, (math.sin(0.6), math.cos(0.6), 0)))
    return G.merge(*out)


def headlamps() -> G.Mesh:
    """Behind the lens: a projector in the middle of the oval and four small
    running lights round it (left side). Each sits a set depth behind the
    lens, which leans back with the fender."""
    cx, cy = 0.700, 0.668
    out = []
    zp = body.front_z(cx, cy) - 0.045
    out.append(G.transform(G.lathe([(0.0, -0.01), (0.03, -0.01), (0.03, 0.02), (0.0, 0.02)], 24, closed=False),
                           rot=G.rot_y(-math.pi / 2), move=(cx, cy, zp)))
    for dx, dy in ((-0.058, 0.026), (0.058, 0.026), (-0.058, -0.026), (0.058, -0.026)):
        x, y = cx + dx, cy + dy
        z = body.front_z(x, y) - 0.028
        out.append(G.box(x - 0.017, x + 0.017, y - 0.006, y + 0.006, z - 0.012, z))
    return G.merge(*out)


def tail_lamps() -> G.Mesh:
    """Half the light bar (left side): a thin red strip that follows the tail's
    curve from the centre out, and a taller lamp at its outer end."""
    y0, y1 = 0.864, 0.887
    rings = []
    for x in np.linspace(0.006, 0.84, 30):
        z = body.rear_z(x, (y0 + y1) / 2) + 0.008
        rings.append(np.array([(x, y0, z), (x, y1, z), (x, y1, z + 0.02), (x, y0, z + 0.02)]))
    strip = G.loft(rings)
    end = []
    for x in np.linspace(0.70, 0.86, 8):
        z = body.rear_z(x, 0.88) + 0.008
        end.append(np.array([(x, 0.858, z), (x, 0.893, z), (x, 0.893, z + 0.024), (x, 0.858, z + 0.024)]))
    return G.merge(strip, G.loft(end))


def mirror() -> tuple[G.Mesh, G.Mesh]:
    """A race mirror on a stalk from the door's front corner (left side)."""
    base = np.array([0.80, body.belt(0.64) + 0.02, 0.64])
    centre = np.array([0.985, 1.0, 0.57])
    stalk = rod(base, centre + np.array([-0.04, -0.03, 0.02]), 0.014, 8)
    housing = rounded_box(centre[0] - 0.105, centre[0] + 0.095, centre[1] - 0.05, centre[1] + 0.05,
                          centre[2] - 0.02, centre[2] + 0.07, 0.035)
    glass = rounded_box(centre[0] - 0.095, centre[0] + 0.085, centre[1] - 0.04, centre[1] + 0.04,
                        centre[2] - 0.026, centre[2] - 0.019, 0.028)
    return G.merge(stalk, housing), glass


def wiper() -> G.Mesh:
    """One long blade across the screen, as GT cars run."""
    z0, z1 = 0.82, 0.46
    pts = []
    for t in np.linspace(0, 1, 8):
        x = 0.40 - 0.60 * t
        z = z0 + (z1 - z0) * t
        pts.append((x, body.surface_y(x, z) + 0.012, z))
    arm = G.tube(np.array(pts), 0.007, 6)
    zp = 0.86
    pivot = rod((0.43, body.surface_y(0.43, zp) - 0.01, zp), (0.43, body.surface_y(0.43, zp) + 0.02, zp), 0.016, 12)
    return G.merge(arm, pivot)


def build() -> list[Part]:
    parts = []
    for side, sign in SIDES:
        housing, glass = mirror()
        parts += [
            Part(f"hood_vent_{side}", sided(top_louvres(body.HOOD_VENT, 7), sign), "carbon", "bodywork", 30),
            Part(f"front_fender_vent_{side}", sided(G.merge(top_louvres(body.TOP_VENT, 7, floor=False),
                                                            side_louvres(body.FENDER_VENT, 6)), sign),
                 "carbon", "bodywork", 30),
            Part(f"rear_fender_vent_{side}", sided(side_louvres(body.QUARTER_VENT, 5), sign), "carbon", "bodywork",
                 30),
            Part(f"rear_deck_vent_{side}", sided(top_louvres(body.DECK_VENT, 7), sign), "carbon", "bodywork", 30),
            Part(f"headlight_lamps_{side}", sided(headlamps(), sign), "light_white", "bodywork", 30),
            Part(f"tail_light_{side}", sided(tail_lamps(), sign), "light_red", "bodywork", 30),
            Part(f"mirror_{side}", sided(housing, sign), "carbon", "bodywork", 40),
            Part(f"mirror_glass_{side}", sided(glass, sign), "mirror", "bodywork", 40),
        ]
    parts.append(Part("wiper", wiper(), "metal_dark", "bodywork", 40))
    zr = body.Z_TAIL - 0.085
    parts.append(Part("rain_light", G.box(-0.05, 0.05, 0.26, 0.30, zr - 0.02, zr), "light_red", "aero", 30))
    return parts
