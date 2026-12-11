"""Small pieces placed on the finished surface: louvres in the vents, lamps
behind the lenses, tail lamps, mirrors, wiper and rain light.

The lamp layout follows the GT3's road car in kind (slim headlamps with
three-bar running lights, three-bar tail lamps), drawn here from simple bars.
Nothing carries a maker's badge, emblem or wordmark."""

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


def hood_louvres() -> G.Mesh:
    """Slats across the hood vent, left side, each tipped to throw air back."""
    v = body.HOOD_VENT
    out = []
    zs = np.linspace(v["z0"] + 0.04, v["z1"] - 0.04, 8)
    for z in zs:
        x0, x1 = v["x0"] + 0.01, v["x1"] - 0.01
        y0 = body.surface_y(x0, z) - 0.018
        y1 = body.surface_y(x1, z) - 0.018
        tilt = math.radians(35)
        out.append(_slat((x0, y0, z), (x1, y1, z), 0.05, 0.005, (0, math.cos(tilt), math.sin(tilt))))
    # The duct under it.
    xs, zs2 = (v["x0"], v["x1"]), (v["z0"], v["z1"])
    yb = min(body.surface_y(x, z) for x in xs for z in zs2) - 0.09
    floor_ = G.box(xs[0] + 0.005, xs[1] - 0.005, yb, yb + 0.006, zs2[0] + 0.005, zs2[1] - 0.005)
    return G.merge(*out, floor_)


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
    """Behind the lens: three upright running-light bars at the outer end, a
    projector, and a small auxiliary lamp at the grille end (left side)."""
    out = []
    for x in (0.775, 0.808, 0.841):
        y0, y1 = 0.618, 0.664
        z = body.front_z(x, (y0 + y1) / 2) - 0.022
        out.append(G.box(x - 0.008, x + 0.008, y0, y1, z - 0.012, z))
    zp = body.front_z(0.60, 0.64) - 0.03
    out.append(G.transform(G.lathe([(0.0, -0.01), (0.026, -0.01), (0.026, 0.02), (0.0, 0.02)], 20, closed=False),
                           rot=G.rot_y(-math.pi / 2), move=(0.60, 0.640, zp)))
    za = body.front_z(0.40, 0.606) - 0.036
    out.append(G.box(0.36, 0.44, 0.592, 0.62, za - 0.012, za))
    # A thin light line along the lamp's upper edge.
    xs = np.linspace(0.52, 0.765, 12)
    ys = 0.659 + (xs - 0.52) * 0.012
    line = np.array([(x, y, body.front_z(x, y) - 0.016) for x, y in zip(xs, ys)])
    out.append(G.tube(line, 0.0045, 6))
    return G.merge(*out)


def tail_lamps() -> G.Mesh:
    out = []
    y0, y1 = 0.846, 0.942
    for x, lean in ((0.53, 0.016), (0.625, 0.022), (0.72, 0.028)):
        z = body.rear_z(x, (y0 + y1) / 2) + 0.006
        poly = np.array([(x - 0.026, y0), (x + 0.026, y0), (x + 0.026 + lean, y1), (x - 0.026 + lean, y1)])
        out.append(G.prism(poly, "z", z, z + 0.03))
    return G.merge(*out)


def mirror() -> tuple[G.Mesh, G.Mesh]:
    """A race mirror on a stalk from the door's front corner (left side)."""
    base = np.array([0.80, body.belt(0.80) + 0.02, 0.80])
    centre = np.array([0.985, 1.065, 0.73])
    stalk = rod(base, centre + np.array([-0.04, -0.03, 0.02]), 0.014, 8)
    housing = rounded_box(centre[0] - 0.105, centre[0] + 0.095, centre[1] - 0.05, centre[1] + 0.05,
                          centre[2] - 0.02, centre[2] + 0.07, 0.035)
    glass = rounded_box(centre[0] - 0.095, centre[0] + 0.085, centre[1] - 0.04, centre[1] + 0.04,
                        centre[2] - 0.026, centre[2] - 0.019, 0.028)
    return G.merge(stalk, housing), glass


def wiper() -> G.Mesh:
    """One long blade across the screen, as GT cars run."""
    z0, z1 = 0.93, 0.50
    pts = []
    for t in np.linspace(0, 1, 8):
        x = 0.42 - 0.62 * t
        z = z0 + (z1 - z0) * t
        pts.append((x, body.surface_y(x, z) + 0.012, z))
    arm = G.tube(np.array(pts), 0.007, 6)
    pivot = rod((0.45, body.surface_y(0.45, 0.96) - 0.01, 0.96), (0.45, body.surface_y(0.45, 0.96) + 0.02, 0.96),
                0.016, 12)
    return G.merge(arm, pivot)


def build() -> list[Part]:
    parts = []
    for side, sign in SIDES:
        housing, glass = mirror()
        parts += [
            Part(f"hood_vent_{side}", sided(hood_louvres(), sign), "carbon", "bodywork", 30),
            Part(f"front_fender_vent_{side}", sided(side_louvres(body.FENDER_VENT, 8), sign), "carbon", "bodywork",
                 30),
            Part(f"rear_fender_vent_{side}", sided(side_louvres(body.QUARTER_VENT, 6), sign), "carbon", "bodywork",
                 30),
            Part(f"headlight_lamps_{side}", sided(headlamps(), sign), "light_white", "bodywork", 30),
            Part(f"tail_light_{side}", sided(tail_lamps(), sign), "light_red", "bodywork", 30),
            Part(f"mirror_{side}", sided(housing, sign), "carbon", "bodywork", 40),
            Part(f"mirror_glass_{side}", sided(glass, sign), "mirror", "bodywork", 40),
        ]
    parts.append(Part("wiper", wiper(), "metal_dark", "bodywork", 40))
    parts.append(Part("rain_light", G.box(-0.05, 0.05, 0.26, 0.30, -2.475, -2.455), "light_red", "aero", 30))
    return parts
