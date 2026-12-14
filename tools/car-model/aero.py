"""Aero: splitter and canards, flat floor and plank, diffuser, and the rear
wing on swan-neck pylons over the engine lid."""

from __future__ import annotations

import math

import numpy as np

import body
import geom as G
from parts import SIDES, Part, plate, sided

# The wing's main plane: leading and trailing edge (z, y), span half-width.
WING_LE = (-2.02, 1.196)
WING_TE = (-2.40, 1.256)
WING_HALF = 0.99         # the span nearly the body's width, as in the maker's rear photo
PYLON_X = 0.46           # the swan necks stand well apart, over the engine lid's outer edges
# How far the wing (and so the endplates' and pylons' outlines, drawn for the
# first car this tool built) moved: (z, y).
_WING_MOVE = (0.055, -0.056)


def splitter() -> G.Mesh:
    zn = body.Z_NOSE + 0.105
    outline = G.fillet([(0.95, 1.74), (0.95, 2.10), (0.80, zn), (-0.80, zn), (-0.95, 2.10), (-0.95, 1.74),
                        (0.95, 1.74), (0.95, 2.10)], 0.09, 6)[1:-1]
    blade = plate(outline, 0.066, 0.082)
    # Fences at the outer edges, and a lip that turns the splitter's nose up.
    fences = [G.prism(np.array([(1.76, 0.08), (2.16, 0.08), (2.12, 0.18), (1.80, 0.22)]), "x", s * 0.935 - 0.006,
                      s * 0.935 + 0.006) for s in (1, -1)]
    lip = G.prism(np.array([(zn - 0.055, 0.08), (zn, 0.08), (zn, 0.094), (zn - 0.055, 0.086)]), "x", -0.78, 0.78)
    return G.merge(blade, *fences, lip)


def canards() -> G.Mesh:
    """Two dive planes on the bumper's corner, drawn for the left side."""
    out = []
    for y, z0, z1, reach in ((0.26, 1.84, 2.12, 0.075), (0.42, 1.86, 2.06, 0.055)):
        zs = np.linspace(z0, z1, 9)
        inner = [body.surface_x(y, z) - 0.02 for z in zs]
        pts = [(x, z) for x, z in zip(inner, zs)]
        tip = max(inner) + reach
        pts += [(tip, z1 - 0.06), (tip, z0 + 0.10)]
        poly = np.array(list(reversed(pts)))
        m = plate(poly, -0.004, 0.004)
        # Tilted: the trailing edge up, the leading edge down.
        zc = (z0 + z1) / 2
        out.append(G.transform(G.transform(m, move=(0, 0, -zc)), rot=G.rot_x(math.radians(-14)), move=(0, y, zc)))
    return G.merge(*out)


def floor() -> tuple[G.Mesh, G.Mesh]:
    zf, zr = body.ZF, body.ZR
    half = [(0.64, zf + 0.48), (0.64, zf - 0.23), (0.88, zf - 0.33), (0.88, zr + 0.33), (0.64, zr + 0.23),
            (0.64, zr - 0.40)]
    outline = np.array(half + [(-x, z) for x, z in reversed(half)])
    tray = plate(outline[::-1], 0.072, 0.086)
    plank = plate(np.array([(0.15, zf + 0.2), (0.15, zr + 0.1), (-0.15, zr + 0.1), (-0.15, zf + 0.2)])[::-1],
                  0.058, 0.072)
    return tray, plank


def diffuser() -> G.Mesh:
    """A ramp the floor's width, split into a centre section and two outer
    channels by a pair of strakes, with tall fences at its outer edges that
    hang down nearly to the ground at the back."""
    z0, z1 = body.ZR - 0.39, body.Z_TAIL - 0.075
    ramp = G.prism(np.array([(z0, 0.074), (z0, 0.088), (z1, 0.33), (z1, 0.314)]), "x", -0.78, 0.78)
    parts = [ramp]
    for s in (1, -1):
        strake = np.array([(z0 - 0.04, 0.085), (z1, 0.322), (z1, 0.10)])
        parts.append(G.prism(strake, "x", s * 0.36 - 0.006, s * 0.36 + 0.006))
        fence = np.array([(z0, 0.09), (z1, 0.34), (z1, 0.045), (z1 + 0.16, 0.045)])
        parts.append(G.prism(fence, "x", s * 0.76 - 0.008, s * 0.76 + 0.008))
    return G.merge(*parts)


def airfoil(le, te, thick: float = 0.10, camber: float = 0.065, n: int = 22) -> np.ndarray:
    """A cambered section (z, y) from leading to trailing edge, curved for downforce."""
    t = (1 - np.cos(np.linspace(0, math.pi, n))) / 2
    yt = 5 * thick * (0.2969 * np.sqrt(t) - 0.126 * t - 0.3516 * t**2 + 0.2843 * t**3 - 0.1036 * t**4)
    p = 0.42
    yc = np.where(t < p, camber / p**2 * (2 * p * t - t**2), camber / (1 - p) ** 2 * (1 - 2 * p + 2 * p * t - t**2))
    yc = -yc  # bowed down: the suction side underneath
    upper = np.stack([t, yc + yt], 1)
    lower = np.stack([t, yc - yt], 1)
    sec = np.concatenate([upper, lower[::-1][1:-1]])
    le, te = np.asarray(le, float), np.asarray(te, float)
    chord = te - le
    L = np.linalg.norm(chord)
    u = chord / L
    v = np.array([-u[1], u[0]])
    if v[1] < 0:
        v = -v
    return le + np.outer(sec[:, 0] * L, u) + np.outer(sec[:, 1] * L, v)


def rear_wing() -> G.Mesh:
    sec = airfoil(WING_LE, WING_TE)
    main = G.prism(sec[::-1], "x", -WING_HALF, WING_HALF)
    gz, gy = WING_TE
    gurney = G.prism(np.array([(gz + 0.004, gy - 0.004), (gz - 0.006, gy - 0.004), (gz - 0.006, gy + 0.024),
                               (gz + 0.004, gy + 0.024)]), "x", -WING_HALF, WING_HALF)
    return G.merge(main, gurney)


def wing_endplate() -> G.Mesh:
    dz, dy = _WING_MOVE
    # Tall: most of the plate hangs below the wing.
    pts = [(-2.00, 1.21), (-2.12, 1.04), (-2.44, 1.04), (-2.48, 1.10), (-2.48, 1.375), (-2.30, 1.38), (-2.05, 1.31)]
    pts = [(z + dz, y + dy) for z, y in pts]
    poly = G.fillet(pts + pts[:2], 0.025, 5)[1:-1]
    return G.prism(poly[::-1], "x", WING_HALF, WING_HALF + 0.012)


def wing_pylon() -> G.Mesh:
    """Swan neck: up from the deck, over the wing, down onto its top face."""
    dz, dy = _WING_MOVE
    up = [(-2.10, 1.14), (-2.13, 1.235), (-2.16, 1.283), (-2.19, 1.302), (-2.33, 1.325), (-2.33, 1.355),
          (-2.27, 1.385), (-2.17, 1.375), (-2.10, 1.34), (-2.03, 1.24), (-1.98, 1.12)]
    up = [(z + dz, y + dy) for z, y in up]
    za, zb = up[-1][0] + 0.05, up[0][0]
    poly = [(za, body.surface_y(PYLON_X, za) - 0.03), (zb, body.surface_y(PYLON_X, zb) - 0.03)] + up
    return G.prism(np.array(poly)[::-1], "x", PYLON_X - 0.007, PYLON_X + 0.007)


def build() -> list[Part]:
    tray, plank = floor()
    parts = [
        Part("splitter", splitter(), "carbon", "aero", 30),
        Part("floor", tray, "carbon", "aero", 30),
        Part("skid_plank", plank, "plank", "aero", 30),
        Part("diffuser", diffuser(), "carbon", "aero", 30),
        Part("rear_wing", rear_wing(), "carbon", "aero", 40),
    ]
    for side, sign in SIDES:
        parts += [
            Part(f"canard_{side}", sided(canards(), sign), "carbon", "aero", 30),
            Part(f"rear_wing_endplate_{side}", sided(wing_endplate(), sign), "carbon", "aero", 30),
            Part(f"rear_wing_pylon_{side}", sided(wing_pylon(), sign), "carbon", "aero", 30),
        ]
    return parts
