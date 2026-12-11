"""The body: one smooth volume, hollowed and cut along real shut lines.

The shape is a loft. At each station along the car a cross-section is drawn
from a handful of numbers that change along the car (the tables below), and
the sections are skinned together. Two lofts make the car: the lower body (to
the shoulder, with the hood and deck as its top) and the greenhouse (cabin
and fastback) that rises out of it. Their union is the outer volume.

The same section drawn `d` metres smaller is the inside of the panels, so the
shell is the outer volume minus the inner one, `T` thick everywhere. Wheel
arches, windows, vents and lamp openings are cut from that shell, and it is
then split into panels by intersecting it with one region per panel. Panels
cut from one shell fit each other exactly, which is what makes the exploded
view read as a car that came apart rather than a set of shapes.

Proportions follow the 2024 Mustang GT3 as far as photos show them: wheelbase
2.72 m (the road car's), about 4.9 m long with splitter and diffuser, about
2.05 m wide over the arches. No maker's marks.
"""

from __future__ import annotations

import math

import numpy as np

import blender as B
import geom as G
from geom import Table, smoothstep

# ── Package ──────────────────────────────────────────────────────────────────
WB = 2.72
ZF, ZR = WB / 2, -WB / 2          # axle lines
RF, RR = 0.340, 0.355             # tyre radii
Z_NOSE, Z_TAIL = 2.43, -2.35      # body ends (splitter and diffuser stand out beyond)
T = 0.022                         # panel thickness
GAP = 0.0045                      # half a shut-line gap

# ── Lower body: values along the car (z) ────────────────────────────────────
# Box-flared arches over a narrower door: the GT3's wide-body stance.
W_ = Table([(-2.35, 0.86), (-2.24, 0.95), (-2.05, 1.01), (-1.85, 1.035), (-1.36, 1.042), (-1.0, 1.025),
            (-0.82, 0.975), (-0.62, 0.935), (0.45, 0.93), (0.70, 0.955), (0.92, 1.0), (1.36, 1.022),
            (1.80, 1.012), (2.0, 0.99), (2.2, 0.955), (2.33, 0.91), (2.43, 0.86)])
S_ = Table([(-2.35, 0.76), (-2.22, 0.84), (-2.0, 0.90), (-1.65, 0.94), (-1.36, 0.945), (-1.0, 0.905),
            (-0.6, 0.86), (0.2, 0.85), (0.6, 0.862), (0.95, 0.89), (1.36, 0.915), (1.85, 0.90),
            (2.15, 0.855), (2.43, 0.78)])
# Height of the top: hood, beltline through the cabin, deck and ducktail.
YT_ = Table([(-2.35, 0.95), (-2.29, 1.045), (-2.22, 1.068), (-2.08, 1.058), (-1.85, 1.045), (-1.45, 1.03),
             (-0.9, 0.998), (-0.2, 0.968), (0.5, 0.948), (0.95, 0.935), (1.35, 0.905), (1.85, 0.845),
             (2.2, 0.795), (2.43, 0.755)])
YB_ = Table([(-2.35, 0.34), (-2.18, 0.24), (-1.95, 0.13), (-1.7, 0.105), (1.95, 0.105), (2.2, 0.13),
             (2.43, 0.18)])
BELLY_ = Table([(-2.35, 0.55), (-2.0, 0.46), (-1.4, 0.42), (1.4, 0.42), (2.1, 0.46), (2.43, 0.52)])
RT_ = Table([(-2.35, 0.06), (-2.0, 0.085), (-1.36, 0.10), (0.0, 0.075), (1.36, 0.10), (2.1, 0.085),
             (2.43, 0.07)])
RB = 0.06
# The hood's power dome: height along the car, and its plateau across it.
DOME_ = Table([(1.02, 0.0), (1.25, 0.052), (1.95, 0.052), (2.28, 0.0)])
DOME_HALF, DOME_EDGE = 0.24, 0.15
CROWN_ = Table([(-2.35, 0.01), (0.8, 0.012), (2.43, 0.008)])
# The front fenders stand above the hood: a ridge over each wheel, with the
# hood's vents in the valley between ridge and dome.
FPEAK_ = Table([(0.55, 0.0), (1.0, 0.022), (1.36, 0.046), (1.9, 0.036), (2.3, 0.0)])
X_VALLEY0, X_VALLEY1 = 0.44, 0.64

# ── Greenhouse ───────────────────────────────────────────────────────────────
GZ0, GZ1 = 1.10, -1.64            # stations, front (inside the hood) to back (inside the deck)
GY_ = Table([(1.10, 0.90), (1.02, 0.935), (0.80, 1.03), (0.55, 1.136), (0.32, 1.226), (0.10, 1.276),
             (-0.15, 1.298), (-0.45, 1.29), (-0.75, 1.255), (-1.05, 1.195), (-1.30, 1.13),
             (-1.45, 1.086), (-1.64, 1.03)])
GB_ = Table([(1.10, 0.80), (0.80, 0.815), (0.0, 0.835), (-0.8, 0.845), (-1.3, 0.83), (-1.64, 0.78)])
GT_ = Table([(1.10, 0.66), (0.80, 0.63), (0.35, 0.59), (-0.3, 0.575), (-0.8, 0.59), (-1.2, 0.635),
             (-1.64, 0.71)])

# Section sampling: points per stretch of the half-section.
N_BOTTOM, N_LCORNER, N_SIDE, N_TUMBLE, N_SHOULDER, N_TOP = 8, 6, 8, 14, 9, 18


def _ring_from_half(half: np.ndarray, z) -> np.ndarray:
    """Mirror a half-section (bottom centre → top centre, on +x) into a ring at z.

    `z` may be one number or one per point (the nose leans)."""
    left = half
    right = half[-2:0:-1] * np.array([-1, 1])
    pts = np.concatenate([left, right])
    zz = np.broadcast_to(np.asarray(z, float), (len(left),))
    zz = np.concatenate([zz, zz[-2:0:-1]])
    return np.stack([pts[:, 0], pts[:, 1], zz], 1)


def lower_half(z: float, d: float = 0.0) -> np.ndarray:
    W, S = float(W_(z)) - d, float(S_(z)) - d
    peak = float(FPEAK_(z))
    yb, yt = float(YB_(z)) + d, float(YT_(z)) - d + peak
    rb = max(RB - d, 0.012)
    rt = max(float(RT_(z)) - d, 0.012)
    yb_top = yb + rb
    ybelly = max(float(BELLY_(z)), yb_top + 0.03)
    ysh = yt - rt
    ybelly = min(ybelly, ysh - 0.04)
    h = ysh - ybelly
    bottom = np.stack([np.linspace(0, W - rb, N_BOTTOM, endpoint=False), np.full(N_BOTTOM, yb)], 1)
    lcorner = G.arc(W - rb, yb + rb, rb, -math.pi / 2, 0, N_LCORNER + 1)[:-1]
    side = np.stack([np.full(N_SIDE, W), np.linspace(yb_top, ybelly, N_SIDE, endpoint=False)], 1)
    tumble = G.bezier((W, ybelly), (W, ybelly + 0.45 * h), (S, ysh - 0.40 * h), (S, ysh), N_TUMBLE + 1)[:-1]
    shoulder = G.arc(S - rt, ysh, rt, 0, math.pi / 2, N_SHOULDER + 1)[:-1]
    a = S - rt
    x = np.linspace(a, 0, N_TOP)
    dome = float(DOME_(z)) * (1 - smoothstep(DOME_HALF, DOME_HALF + DOME_EDGE, x))
    crown = float(CROWN_(z)) * (1 - (x / max(a, 1e-6)) ** 2)
    valley = peak * (1 - smoothstep(X_VALLEY0, X_VALLEY1, x))
    top = np.stack([x, yt + dome + crown - valley], 1)
    return np.concatenate([bottom, lcorner, side, tumble, shoulder, top])


def green_half(z: float, d: float = 0.0) -> np.ndarray:
    ytop = float(GY_(z)) - d
    gb, gt = float(GB_(z)) - d, float(GT_(z)) - d
    ybase = 0.86
    rr = max(min(0.11, 0.45 * (ytop - ybase)) - d, 0.01)
    yside = ytop - rr
    h = yside - ybase
    bottom = np.stack([np.linspace(0, gb, N_BOTTOM, endpoint=False), np.full(N_BOTTOM, ybase)], 1)
    side = G.bezier((gb, ybase), (gb - 0.15 * (gb - gt), ybase + 0.5 * h), (gt + 0.02, yside - 0.3 * h),
                    (gt, yside), N_TUMBLE + N_SIDE + N_LCORNER + 1)[:-1]
    corner = G.arc(gt - rr, yside, rr, 0, math.pi / 2, N_SHOULDER + 1)[:-1]
    a = gt - rr
    x = np.linspace(a, 0, N_TOP)
    top = np.stack([x, ytop + 0.025 * (1 - (x / max(a, 1e-6)) ** 2)], 1)
    return np.concatenate([bottom, side, corner, top])


def _end_inset(z: float, z_end: float, radius: float) -> float:
    """How far a section is drawn in near an end, so the end is rounded."""
    dist = abs(z_end - z)
    if dist >= radius:
        return 0.0
    return radius - math.sqrt(max(0.0, radius**2 - (radius - dist) ** 2))


def _stations(z0: float, z1: float, step: float, fine_ends: float = 0.0) -> np.ndarray:
    n = max(2, int(round(abs(z1 - z0) / step)) + 1)
    s = np.linspace(0, 1, n)
    if fine_ends:
        # Pack stations toward both ends, where the fillets turn quickly.
        s = 0.5 - 0.5 * np.cos(np.pi * s) * (1 - fine_ends) - 0.5 * fine_ends * np.cos(np.pi * s) ** 3
        s = (s - s[0]) / (s[-1] - s[0])
    return z0 + (z1 - z0) * s


def nose_lean(y, z):
    """The shark nose: the face leans forward toward the hood's lip."""
    if np.all(np.asarray(z) <= 2.0):
        return 0.0
    return 0.075 * smoothstep(0.40, 0.76, y) * smoothstep(2.0, 2.4, z)


def lower_loft(d: float = 0.0) -> G.Mesh:
    rings = []
    # The inside stops `d` short of each end, so the shell is closed there.
    for z in _stations(Z_TAIL + d, Z_NOSE - d, 0.022, fine_ends=0.5):
        e = _end_inset(z, Z_NOSE, 0.11) + _end_inset(z, Z_TAIL, 0.09)
        half = lower_half(z, d + e)
        rings.append(_ring_from_half(half, z + nose_lean(half[:, 1], z)))
    return G.loft(rings)


def green_loft(d: float = 0.0) -> G.Mesh:
    rings = [_ring_from_half(green_half(z, d), z) for z in _stations(GZ1, GZ0, 0.022)]
    return G.loft(rings)


def belt(z) -> float:
    """The shoulder line through the cabin: the top of the doors."""
    return float(YT_(z)) + float(FPEAK_(z))


# ── Probes: where the outer surface is, for placing inserts flush ──────────


def _half_at(z: float) -> list[np.ndarray]:
    out = [lower_half(z, _end_inset(z, Z_NOSE, 0.11) + _end_inset(z, Z_TAIL, 0.09))]
    if GZ1 <= z <= GZ0:
        out.append(green_half(z))
    return out


def surface_y(x: float, z: float) -> float:
    """Height of the top surface at (x, z)."""
    best = -1.0
    for half in _half_at(z):
        top = half[np.argmax(half[:, 0]) :]
        xs, ys = top[:, 0], top[:, 1]
        order = np.argsort(xs)
        if abs(x) <= xs.max():
            best = max(best, float(np.interp(abs(x), xs[order], ys[order])))
    return best


def surface_x(y: float, z: float) -> float:
    """Half-width of the outer surface at height y, station z."""
    best = 0.0
    for half in _half_at(z):
        for i in range(len(half) - 1):
            (x0, y0), (x1, y1) = half[i], half[i + 1]
            if (y0 - y) * (y1 - y) <= 0 and y0 != y1:
                best = max(best, x0 + (x1 - x0) * (y - y0) / (y1 - y0))
    return best


def front_z(x: float, y: float) -> float:
    """Where the nose surface is at (x, y), searching back from the tip."""
    for z in np.arange(Z_NOSE + 0.06, Z_NOSE - 0.8, -0.004):
        if surface_x(y, z) >= abs(x) and surface_y(x, z) >= y:
            return float(z + nose_lean(y, z))
    return Z_NOSE - 0.8


def rear_z(x: float, y: float) -> float:
    for z in np.arange(Z_TAIL - 0.02, Z_TAIL + 0.8, 0.004):
        if surface_x(y, z) >= abs(x) and surface_y(x, z) >= y:
            return float(z)
    return Z_TAIL + 0.8


# ── Seams ────────────────────────────────────────────────────────────────────
Z_COWL = 1.04          # hood's back edge
X_HOOD = 0.66          # hood / fender seam, just inside the fender ridge
Y_NOSE_SEAM = 0.685    # hood and fenders above, bumper below, at the nose
Y_CHIN = 0.42          # painted bumper above, carbon valance below
Z_FB = 1.90            # bumper / fender seam on the side
Z_DOOR_F, Z_DOOR_R = 0.70, -0.33
Z_RB = -1.97           # rear bumper / quarter seam on the side
Y_TAIL_SEAM = 0.80     # deck above, bumper below, at the tail
Y_REAR_VALANCE = 0.56  # painted bumper above, carbon valance below
Z_DECK = -1.43         # rear window's foot / deck's front edge
X_DECK = 0.66
Y_SILL = 0.27          # doors and fenders stop here; the side skirt is below


def _belt_poly(z_from: float, z_to: float, lift: float, n: int = 24) -> list[tuple[float, float]]:
    return [(z, belt(z) + lift) for z in np.linspace(z_from, z_to, n)]


def side_region(poly: list[tuple[float, float]], x0: float, x1: float) -> G.Mesh:
    return G.prism(np.array(poly), "x", x0, x1)


def build_shell():
    """The outer volume, the hollow shell, and a thin skin for the glass."""
    outer = B.make("_outer", G.merge(lower_loft()), smooth=None)
    B.boolean(outer, B.make("_g", green_loft(), smooth=None), "UNION")
    inner = B.make("_inner", lower_loft(T), smooth=None)
    B.boolean(inner, B.make("_gi", green_loft(T), smooth=None), "UNION")
    skin_in = B.make("_skin_in", lower_loft(0.006), smooth=None)
    B.boolean(skin_in, B.make("_gs", green_loft(0.006), smooth=None), "UNION")
    for name in ("_g", "_gi", "_gs"):
        B.drop(__import__("bpy").data.objects[name])
    shell = B.copy(outer, "_shell")
    B.boolean(shell, inner, "DIFFERENCE")
    skin = B.copy(outer, "_skin")
    B.boolean(skin, skin_in, "DIFFERENCE")
    B.drop(inner, skin_in)
    return outer, shell, skin


# ── Openings ─────────────────────────────────────────────────────────────────


def arch_cutters():
    out = []
    for z, r in ((ZF, RF), (ZR, RR)):
        R = r + 0.045
        cyl = G.lathe([(0.0, -1.4), (R, -1.4), (R, 1.4), (0.0, 1.4)], 56, closed=True)
        out.append(B.cutter(G.transform(cyl, move=(0, r, z))))
    return out


HEADLIGHT = [(0.47, 0.608), (0.79, 0.622), (0.865, 0.652), (0.858, 0.678), (0.50, 0.672)]
GRILLE = [(-0.43, 0.556), (0.43, 0.556), (0.49, 0.666), (-0.49, 0.666)]
INTAKE = [(-0.62, 0.17), (0.62, 0.17), (0.56, 0.392), (-0.56, 0.392)]
TAIL_BAND = [(-0.865, 0.835), (0.865, 0.835), (0.84, 0.952), (-0.84, 0.952)]


def _mirror_poly(poly):
    return [(-x, y) for x, y in reversed(poly)]


def nose_cutters():
    polys = [HEADLIGHT, _mirror_poly(HEADLIGHT), GRILLE, INTAKE]
    out = [B.cutter(G.prism(np.array(p), "z", 1.95, 2.9)) for p in polys]
    out.append(B.cutter(G.prism(np.array(TAIL_BAND), "z", -2.9, -2.05)))
    return out


HOOD_VENT = dict(x0=0.37, x1=0.60, z0=1.50, z1=2.02)
FENDER_VENT = [(0.76, 0.40), (0.90, 0.40), (0.975, 0.80), (0.835, 0.80)]
QUARTER_VENT = [(-1.795, 0.37), (-1.925, 0.37), (-1.95, 0.665), (-1.82, 0.665)]


def _rounded_rect(x0, x1, z0, z1, r):
    return G.fillet([(x0, z0), (x1, z0), (x1, z1), (x0, z1), (x0, z0), (x1, z0)], r, 6)[1:-1]


def hood_vent_poly(side: int = 1):
    v = HOOD_VENT
    p = _rounded_rect(v["x0"], v["x1"], v["z0"], v["z1"], 0.045)
    if side < 0:
        p = p * np.array([-1, 1])
    return p


def window_polys():
    """Windscreen and rear window (top view, x/z); door and quarter glass (side view, z/y)."""
    ws = G.fillet([(-0.675, 0.985), (0.675, 0.985), (0.565, 0.33), (-0.565, 0.33), (-0.675, 0.985),
                   (0.675, 0.985)], 0.06, 6)[1:-1]
    rw = G.fillet([(-0.47, -0.52), (0.47, -0.52), (0.60, -1.39), (-0.60, -1.39), (-0.47, -0.52),
                   (0.47, -0.52)], 0.05, 6)[1:-1]
    top = [(z, float(GY_(z)) - 0.08) for z in np.linspace(0.24, -0.62, 14)]
    top += [(-0.78, float(GY_(-0.78)) - 0.092), (-0.90, float(GY_(-0.90)) - 0.11)]
    tip = (-1.05, belt(-1.05) + 0.03)
    bottom = [(z, belt(z) + 0.022) for z in np.linspace(-0.96, 0.86, 18)]
    dlo = [(0.86, belt(0.86) + 0.022), (0.24, float(GY_(0.24)) - 0.08)] + top[1:] + [tip] + bottom
    return ws, rw, dlo


def _clip_z(poly, z0, z1):
    """Clip a side-view polygon (z, y) to z0 <= z <= z1 (Sutherland–Hodgman, two edges)."""
    def clip(pts, keep, at):
        out = []
        for i in range(len(pts)):
            a, b = pts[i], pts[(i + 1) % len(pts)]
            ka, kb = keep(a), keep(b)
            if ka:
                out.append(a)
            if ka != kb:
                t = (at - a[0]) / (b[0] - a[0])
                out.append((at, a[1] + t * (b[1] - a[1])))
        return out
    pts = clip(list(poly), lambda p: p[0] >= z0, z0)
    return clip(pts, lambda p: p[0] <= z1, z1)


def window_cutters(grow: float = 0.0):
    """Cutters for every pane, `grow` larger all round (the frame's gap)."""
    ws, rw, dlo = window_polys()
    g = grow

    def inflate2(poly):
        poly = np.asarray(poly, float)
        c = poly.mean(0)
        d = poly - c
        n = np.linalg.norm(d, axis=1, keepdims=True)
        return c + d * (1 + g / np.maximum(n, 1e-6))

    out = {
        "windscreen": B.cutter(G.prism(inflate2(ws), "y", 0.90, 1.7)),
        "rear_window": B.cutter(G.prism(inflate2(rw), "y", 0.99, 1.7)),
    }
    door = _clip_z(dlo, -0.26 - g, 2.0)
    quarter = _clip_z(dlo, -3.0, -0.345 + g)
    for side, (x0, x1) in (("left", (0.35, 1.5)), ("right", (-1.5, -0.35))):
        out[f"door_window_{side}"] = B.cutter(G.prism(inflate2(door), "x", x0, x1))
        out[f"quarter_window_{side}"] = B.cutter(G.prism(inflate2(quarter), "x", x0, x1))
    return out


# ── Panels ───────────────────────────────────────────────────────────────────


def _side_pair(poly, x0, x1):
    """The same side-view region on the left (x0..x1) and right (-x1..-x0)."""
    return G.prism(np.array(poly), "x", x0, x1), G.prism(np.array(poly), "x", -x1, -x0)


def panel_regions():
    """One region per panel (lists are joined), each GAP short of its neighbours."""
    g = GAP
    R = {}
    R["front_bumper"] = [G.box(-1.5, 1.5, Y_CHIN + g, Y_NOSE_SEAM - g, Z_FB + g, 3.0)]
    R["front_valance"] = [G.box(-1.5, 1.5, -0.3, Y_CHIN - g, Z_FB + g, 3.0)]
    R["hood"] = [G.box(-X_HOOD + g, X_HOOD - g, Y_NOSE_SEAM + g, 2.0, Z_COWL + g, 3.0)]
    # Ahead of the front axle and behind the rear one the fenders run down to
    # the bottom; between the arches the side skirt takes the bottom strip.
    fender = [(Z_DOOR_F + g, Y_SILL + g), (ZF, Y_SILL + g), (ZF, -0.3), (Z_FB - g, -0.3),
              (Z_FB - g, Y_NOSE_SEAM + g), (3.0, Y_NOSE_SEAM + g), (3.0, 2.0), (1.0, 2.0), (Z_DOOR_F + g, 1.0)]
    door = [(Z_DOOR_R + g, Y_SILL + g), (Z_DOOR_F - g, Y_SILL + g)] + _belt_poly(Z_DOOR_F - g, Z_DOOR_R + g, 0.012)
    quarter = ([(Z_RB + g, -0.3), (ZR, -0.3), (ZR, Y_SILL + g), (Z_DOOR_R - g, Y_SILL + g)]
               + _belt_poly(Z_DOOR_R - g, Z_DECK - g, 0.012)
               + [(Z_DECK - g, 2.0), (-3.0, 2.0), (-3.0, Y_TAIL_SEAM + g), (Z_RB + g, Y_TAIL_SEAM + g)])
    skirt = [(ZR, -0.3), (ZF, -0.3), (ZF, Y_SILL - g), (ZR, Y_SILL - g)]
    for name, poly, x0 in (("front_fender", fender, X_HOOD + g), ("door", door, 0.40), ("rear_fender", quarter, 0.40),
                           ("side_skirt", skirt, 0.40)):
        left, right = _side_pair(poly, x0, 1.5)
        R[f"{name}_left"], R[f"{name}_right"] = [left], [right]
    # The quarter panel's top corners behind the deck seam only outboard of the deck lid.
    R["rear_fender_left"] = [G.prism(np.array(quarter), "x", 0.40, 1.5)]
    R["rear_fender_right"] = [G.prism(np.array(quarter), "x", -1.5, -0.40)]
    R["rear_deck"] = [G.box(-X_DECK + g, X_DECK - g, Y_TAIL_SEAM + g, 2.0, -3.0, Z_DECK - g)]
    R["rear_bumper"] = [G.box(-1.5, 1.5, Y_REAR_VALANCE + g, Y_TAIL_SEAM - g, -3.0, Z_RB - g)]
    R["rear_valance"] = [G.box(-1.5, 1.5, -0.3, Y_REAR_VALANCE - g, -3.0, Z_RB - g)]
    roof = _belt_poly(Z_DECK + g, Z_COWL - g, 0.012 + 2 * g) + [(Z_COWL - g, 2.0), (Z_DECK + g, 2.0)]
    R["roof"] = [G.prism(np.array(roof), "x", -1.5, 1.5)]
    return R


PANEL_MATERIAL = {"side_skirt": "carbon", "front_valance": "carbon", "rear_valance": "carbon"}


def build_panels(shell, skin) -> dict:
    """Cut the shell into panels and the skin into glass. Returns name → object."""
    import bpy

    arches = arch_cutters()
    nose = nose_cutters()
    B.boolean(shell, arches + nose, "DIFFERENCE")
    B.boolean(skin, arches + nose, "DIFFERENCE")
    B.drop(arches, nose)

    # Where the quarter panel and the deck lid overlap behind the deck seam,
    # the lid wins: take the lid's region out of each quarter.
    regions = panel_regions()
    deck_box = B.cutter(G.box(-X_DECK - GAP, X_DECK + GAP, Y_TAIL_SEAM - GAP, 2.0, -3.0, Z_DECK + GAP))
    bumper_box = B.cutter(G.box(-1.5, 1.5, -0.3, Y_TAIL_SEAM + GAP, -3.0, Z_RB + GAP))

    panels = {}
    for name, meshes in regions.items():
        parts = []
        for m in meshes:
            c = B.cutter(m)
            p = B.copy(shell, f"_{name}")
            B.boolean(p, c, "INTERSECT")
            B.drop(c)
            parts.append(p)
        ob = parts[0] if len(parts) == 1 else B.join(f"_{name}", parts)
        if name.startswith("rear_fender"):
            B.boolean(ob, [deck_box, bumper_box], "DIFFERENCE")
        ob.name = name
        panels[name] = ob
    B.drop(deck_box, bumper_box)

    # Windows: the frame loses a pane-sized hole, the skin gives the pane.
    holes = window_cutters(GAP)
    B.boolean(panels["roof"], list(holes.values()), "DIFFERENCE")
    B.drop(list(holes.values()))
    panes = window_cutters(0.0)
    for name, c in panes.items():
        p = B.copy(skin, name)
        B.boolean(p, c, "INTERSECT")
        panels[name] = p
    B.drop(list(panes.values()))

    # Vents.
    vents = [B.cutter(G.prism(hood_vent_poly(s), "y", 0.6, 1.5)) for s in (1, -1)]
    B.boolean(panels["hood"], vents, "DIFFERENCE")
    B.drop(vents)
    for side, sgn in (("left", 1), ("right", -1)):
        x0, x1 = (0.55, 1.5) if sgn > 0 else (-1.5, -0.55)
        fv = B.cutter(G.prism(np.array(FENDER_VENT), "x", x0, x1))
        B.boolean(panels[f"front_fender_{side}"], fv, "DIFFERENCE")
        qv = B.cutter(G.prism(np.array(QUARTER_VENT), "x", x0, x1))
        B.boolean(panels[f"rear_fender_{side}"], qv, "DIFFERENCE")
        B.drop(fv, qv)

    for ob in panels.values():
        ob.data.name = ob.name
        for k in list(ob.keys()):
            del ob[k]
        ob["group"] = "bodywork"
        is_glass = "window" in ob.name or ob.name == "windscreen"
        B.set_material(ob, "glass" if is_glass else PANEL_MATERIAL.get(ob.name.rsplit("_left")[0].rsplit("_right")[0],
                                                                       "paint"))
        B.shade(ob, 32)
    _ = bpy
    return panels


# ── Inserts: what fills the lamp and grille openings ─────────────────────────


def _layer(d0: float, d1: float):
    """The lower body's volume between d0 and d1 inside its surface."""
    a = B.make("_layer", lower_loft(d0), smooth=None)
    b = B.make("_layer_in", lower_loft(d1), smooth=None)
    B.boolean(a, b, "DIFFERENCE")
    B.drop(b)
    return a


def _insert(name, layer, poly, z0, z1, material, smooth=30):
    c = B.cutter(G.prism(np.array(poly), "z", z0, z1))
    ob = B.copy(layer, name)
    B.boolean(ob, c, "INTERSECT")
    B.drop(c)
    ob["group"] = "bodywork"
    B.set_material(ob, material)
    B.shade(ob, smooth)
    return ob


def _shrink(poly, by):
    poly = np.asarray(poly, float)
    c = poly.mean(0)
    d = poly - c
    n = np.linalg.norm(d, axis=1, keepdims=True)
    return c + d * (1 - by / np.maximum(n, 1e-6))


def build_inserts() -> dict:
    """Headlamp lenses and housings, the grille band, the intake mesh and the
    black tail panel: each a slice of the body's own volume, so it sits flush
    with (or a set depth inside) the surface it fills."""
    out = {}
    lens = _layer(0.004, 0.010)
    house = _layer(0.010, 0.070)
    for side, poly in (("left", HEADLIGHT), ("right", _mirror_poly(HEADLIGHT))):
        out[f"headlight_lens_{side}"] = _insert(f"headlight_lens_{side}", lens, _shrink(poly, 0.002), 1.9, 2.9,
                                               "light_lens")
        out[f"headlight_housing_{side}"] = _insert(f"headlight_housing_{side}", house, _shrink(poly, 0.002), 1.9,
                                                  2.9, "plastic")
    B.drop(lens, house)
    band = _layer(0.030, 0.042)
    out["front_grille"] = _insert("front_grille", band, _shrink(GRILLE, 0.002), 1.9, 2.9, "mesh")
    B.drop(band)
    deep = _layer(0.060, 0.072)
    out["front_intake_mesh"] = _insert("front_intake_mesh", deep, _shrink(INTAKE, 0.002), 1.9, 2.9, "mesh")
    B.drop(deep)
    tail = _layer(0.014, 0.060)
    out["rear_panel"] = _insert("rear_panel", tail, _shrink(TAIL_BAND, 0.002), -2.9, -2.0, "plastic")
    B.drop(tail)
    return out


# ── Stripes: the livery's twin bands over hood, roof and deck ────────────────
STRIPE_BANDS = ((0.07, 0.235), (-0.235, -0.07))
STRIPED = ("front_bumper", "hood", "roof", "rear_deck", "rear_bumper")
STRIPE_LIFT = 0.0012


def build_stripes(outer) -> dict:
    """Twin stripes as a film a little proud of each painted panel they cross,
    one node per panel so each stripe leaves with its panel when the car comes
    apart. Openings (glass, lamps, grille, vents) are cut out of the film."""
    film = B.make("_film", lower_loft(-STRIPE_LIFT), smooth=None)
    B.boolean(film, B.make("_film_g", green_loft(-STRIPE_LIFT), smooth=None), "UNION")
    __import__("bpy").data.objects.remove(__import__("bpy").data.objects["_film_g"])
    B.boolean(film, outer, "DIFFERENCE")
    holes = arch_cutters() + nose_cutters() + list(window_cutters(GAP).values())
    holes += [B.cutter(G.prism(hood_vent_poly(s), "y", 0.6, 1.5)) for s in (1, -1)]
    B.boolean(film, holes, "DIFFERENCE")
    B.drop(holes)
    regions = panel_regions()
    out = {}
    for name in STRIPED:
        parts = []
        for x0, x1 in STRIPE_BANDS:
            band = B.cutter(G.box(x0, x1, -0.5, 2.5, -3.0, 3.0))
            for m in regions[name]:
                c = B.cutter(m)
                p = B.copy(film, f"_{name}_stripe")
                B.boolean(p, [c, band], "INTERSECT")
                B.drop(c)
                if len(p.data.polygons):
                    parts.append(p)
                else:
                    B.drop(p)
            B.drop(band)
        if not parts:
            continue
        ob = parts[0] if len(parts) == 1 else B.join(f"{name}_stripe", parts)
        ob.name = ob.data.name = f"{name}_stripe"
        ob["group"] = "bodywork"
        B.set_material(ob, "paint_accent")
        B.shade(ob, 32)
        out[ob.name] = ob
    B.drop(film)
    return out
