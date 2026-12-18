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

Proportions follow the published figures for the 911 GT3 R (992): wheelbase
2.507 m, 4.62 m long without the aero devices, 2.04 m wide at the front axle
and 2.05 m at the rear. The rest (heights, the roofline, the lamps) is matched
by eye to public photos. No maker's marks.
"""

from __future__ import annotations

import math

import numpy as np

import blender as B
import geom as G
from geom import Table, smoothstep

# ── Package ──────────────────────────────────────────────────────────────────
WB = 2.507
ZF, ZR = WB / 2, -WB / 2          # axle lines
RF, RR = 0.340, 0.355             # tyre radii
Z_NOSE, Z_TAIL = 2.27, -2.32      # body ends (splitter and diffuser stand out beyond)
T = 0.022                         # panel thickness
GAP = 0.0045                      # half a shut-line gap

# ── Lower body: values along the car (z) ────────────────────────────────────
# Wide hips over the rear wheels, flared front arches, a narrower door, and a
# nose that rounds off in plan as well as in profile.
W_ = Table([(-2.32, 0.78), (-2.24, 0.885), (-2.10, 0.96), (-1.90, 1.012), (-1.55, 1.027), (-1.25, 1.028),
            (-0.95, 1.008), (-0.74, 0.965), (-0.54, 0.93), (0.42, 0.925), (0.62, 0.95), (0.86, 0.995),
            (1.25, 1.02), (1.62, 1.012), (1.86, 0.985), (2.04, 0.94), (2.17, 0.875), (2.27, 0.78)])
S_ = Table([(-2.32, 0.68), (-2.20, 0.82), (-2.0, 0.895), (-1.6, 0.925), (-1.25, 0.93), (-0.95, 0.905),
            (-0.62, 0.86), (0.2, 0.85), (0.6, 0.862), (0.9, 0.90), (1.25, 0.925), (1.7, 0.905),
            (2.0, 0.86), (2.27, 0.73)])
# Height of the top at the centre line: the low front lid, the beltline through
# the cabin rising toward the back, and the engine lid.
YT_ = Table([(-2.32, 0.805), (-2.27, 0.848), (-2.22, 0.862), (-2.12, 0.858), (-1.95, 0.856), (-1.70, 0.885),
             (-1.40, 0.922), (-1.10, 0.932), (-0.85, 0.915), (-0.3, 0.882), (0.3, 0.858), (0.7, 0.845),
             (0.95, 0.825), (1.30, 0.770), (1.65, 0.700), (1.90, 0.630), (2.08, 0.565), (2.20, 0.505),
             (2.27, 0.462)])
YB_ = Table([(-2.32, 0.36), (-2.18, 0.26), (-1.95, 0.14), (-1.65, 0.10), (1.75, 0.10), (2.05, 0.12),
             (2.27, 0.155)])
BELLY_ = Table([(-2.32, 0.55), (-2.0, 0.48), (-1.3, 0.44), (1.3, 0.42), (2.0, 0.44), (2.27, 0.48)])
RT_ = Table([(-2.32, 0.06), (-2.10, 0.13), (-1.85, 0.18), (-1.25, 0.20), (-0.95, 0.15), (-0.70, 0.10), (0.0, 0.08), (0.8, 0.10),
             (1.25, 0.14), (1.9, 0.12), (2.27, 0.07)])
RB = 0.06
CROWN_ = Table([(-2.32, 0.008), (-1.4, 0.012), (0.8, 0.012), (1.6, 0.016), (2.27, 0.01)])
# The fenders stand above the lids: high round ridges at the front, and lower
# ones over the hips. Between ridge and lid is a valley, where the lid's shut
# line runs. Ahead of the front wheel the ridge falls steeply to the nose, and
# the lamps sit on that slope (measured off the maker's side-on press photo).
FPEAK_ = Table([(-2.30, 0.0), (-2.12, 0.012), (-1.90, 0.028), (-1.55, 0.036), (-1.15, 0.03), (-0.85, 0.012),
                (-0.62, 0.0), (0.65, 0.0), (0.85, 0.02), (1.05, 0.045), (1.25, 0.08), (1.45, 0.115),
                (1.60, 0.135), (1.72, 0.140), (1.82, 0.128), (1.92, 0.108), (2.02, 0.085), (2.12, 0.055),
                (2.20, 0.03), (2.27, 0.01)])
XV0_ = Table([(-2.3, 0.56), (-0.6, 0.60), (0.6, 0.50), (1.25, 0.52), (2.27, 0.50)])
XV_WIDTH = 0.17

# ── Greenhouse ───────────────────────────────────────────────────────────────
# One line from the windscreen's foot over the roof and down the rear window
# into the engine lid: the flyline. GY_ is the roof's height at its edges (the
# middle stands GREEN_CROWN higher); GB_ and GT_ are the half-widths at the
# foot and at the roof's edge, so the side glass leans in.
GZ0, GZ1 = 0.98, -2.02            # stations, front (inside the lid) to back (inside the engine lid)
GY_ = Table([(0.98, 0.78), (0.90, 0.828), (0.75, 0.914), (0.60, 1.004), (0.45, 1.088), (0.30, 1.158),
             (0.15, 1.207), (0.0, 1.235), (-0.15, 1.245), (-0.35, 1.238), (-0.55, 1.214), (-0.75, 1.178),
             (-0.95, 1.132), (-1.15, 1.072), (-1.35, 1.012), (-1.55, 0.952), (-1.75, 0.908), (-1.92, 0.884),
             (-2.02, 0.866)])
GB_ = Table([(0.98, 0.68), (0.6, 0.765), (0.0, 0.79), (-0.6, 0.80), (-0.95, 0.83), (-1.35, 0.84), (-1.70, 0.76), (-2.02, 0.62)])
GT_ = Table([(0.98, 0.60), (0.6, 0.578), (0.2, 0.56), (-0.3, 0.55), (-0.8, 0.535), (-1.2, 0.52), (-1.70, 0.50), (-2.02, 0.46)])
GREEN_CROWN = 0.025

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
    crown = float(CROWN_(z)) * (1 - (x / max(a, 1e-6)) ** 2)
    xv1 = min(float(XV0_(z)) + XV_WIDTH, a)
    xv0 = min(float(XV0_(z)), xv1 - 0.05)
    valley = peak * (1 - smoothstep(xv0, xv1, x))
    top = np.stack([x, yt + crown - valley], 1)
    return np.concatenate([bottom, lcorner, side, tumble, shoulder, top])


def green_dims(z: float, d: float = 0.0) -> tuple[float, float, float, float, float]:
    """The greenhouse section's numbers at z: roof-edge height, foot height,
    roof-corner radius, foot and roof-edge half-widths."""
    ytop = float(GY_(z)) - d
    ybase = min(float(YT_(z)) - 0.04, float(GY_(z)) - 0.03)
    rr = max(min(0.09, 0.45 * (ytop - ybase)) - d, 0.01)
    return ytop, ybase, rr, float(GB_(z)) - d, float(GT_(z)) - d


def green_half(z: float, d: float = 0.0) -> np.ndarray:
    ytop, ybase, rr, gb, gt = green_dims(z, d)
    yside = ytop - rr
    h = yside - ybase
    bottom = np.stack([np.linspace(0, gb, N_BOTTOM, endpoint=False), np.full(N_BOTTOM, ybase)], 1)
    side = G.bezier((gb, ybase), (gb - 0.15 * (gb - gt), ybase + 0.5 * h), (gt + 0.02, yside - 0.3 * h),
                    (gt, yside), N_TUMBLE + N_SIDE + N_LCORNER + 1)[:-1]
    corner = G.arc(gt - rr, yside, rr, 0, math.pi / 2, N_SHOULDER + 1)[:-1]
    a = gt - rr
    x = np.linspace(a, 0, N_TOP)
    top = np.stack([x, ytop + GREEN_CROWN * (1 - (x / max(a, 1e-6)) ** 2)], 1)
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


def lower_loft(d: float = 0.0) -> G.Mesh:
    rings = []
    # The inside stops `d` short of each end, so the shell is closed there.
    for z in _stations(Z_TAIL + d, Z_NOSE - d, 0.022, fine_ends=0.5):
        e = _end_inset(z, Z_NOSE, 0.16) + _end_inset(z, Z_TAIL, 0.13)
        rings.append(_ring_from_half(lower_half(z, d + e), z))
    return G.loft(rings)


def green_loft(d: float = 0.0) -> G.Mesh:
    rings = [_ring_from_half(green_half(z, d), z) for z in _stations(GZ1, GZ0, 0.022)]
    return G.loft(rings)


def belt(z) -> float:
    """The shoulder line through the cabin: the top of the doors."""
    return float(YT_(z)) + float(FPEAK_(z))


# ── Probes: where the outer surface is, for placing inserts flush ──────────


def _half_at(z: float, d: float = 0.0) -> list[np.ndarray]:
    """The section at z, `d` inside the outer surface (0: the surface)."""
    out = [lower_half(z, _end_inset(z, Z_NOSE, 0.16) + _end_inset(z, Z_TAIL, 0.13) + d)]
    if GZ1 <= z <= GZ0:
        out.append(green_half(z, d))
    return out


def surface_y(x: float, z: float, d: float = 0.0) -> float:
    """Height of the top surface at (x, z)."""
    best = -1.0
    for half in _half_at(z, d):
        top = half[np.argmax(half[:, 0]) :]
        xs, ys = top[:, 0], top[:, 1]
        order = np.argsort(xs)
        if abs(x) <= xs.max():
            best = max(best, float(np.interp(abs(x), xs[order], ys[order])))
    return best


def surface_x(y: float, z: float, d: float = 0.0) -> float:
    """Half-width of the outer surface at height y, station z."""
    best = 0.0
    for half in _half_at(z, d):
        for i in range(len(half) - 1):
            (x0, y0), (x1, y1) = half[i], half[i + 1]
            if (y0 - y) * (y1 - y) <= 0 and y0 != y1:
                best = max(best, x0 + (x1 - x0) * (y - y0) / (y1 - y0))
    return best


def front_z(x: float, y: float, d: float = 0.0) -> float:
    """Where the nose surface (or the surface `d` inside it) is at (x, y),
    searching back from the tip."""
    for z in np.arange(Z_NOSE + 0.06, Z_NOSE - 0.8, -0.002):
        if surface_x(y, z, d) >= abs(x) and surface_y(x, z, d) >= y:
            return float(z)
    return Z_NOSE - 0.8


def rear_z(x: float, y: float) -> float:
    for z in np.arange(Z_TAIL - 0.02, Z_TAIL + 0.8, 0.004):
        if surface_x(y, z) >= abs(x) and surface_y(x, z) >= y:
            return float(z)
    return Z_TAIL + 0.8


# ── Seams ────────────────────────────────────────────────────────────────────
Z_COWL = 0.92          # front lid's back edge
X_HOOD = 0.555         # front lid / fender seam, in the valley beside the fender ridge
Y_NOSE_SEAM = 0.525    # lid and fenders above, bumper below, at the nose
Y_CHIN = 0.22          # painted bumper above, carbon lip below
Z_FB = 1.78            # bumper / fender seam on the side, ahead of the front arch
Z_DOOR_F, Z_DOOR_R = 0.70, -0.42
Z_RB = -1.80           # rear bumper / quarter seam on the side
Y_TAIL_SEAM = 0.815    # engine lid above, bumper below, at the tail
Y_REAR_VALANCE = 0.40  # painted bumper above, carbon valance below
Z_DECK = -1.50         # rear window's foot / engine lid's front edge
X_DECK = 0.60
Y_SILL = 0.27          # doors and fenders stop here; the side skirt is below
X_ROOF = 0.845         # outboard of this the hips' ridge stays with the quarter panel


def roof_line(z) -> float:
    """Where the greenhouse rises out of the lower body, seen from the side:
    the top of the lids at the centre line, not the fender ridge."""
    return float(YT_(z)) + float(CROWN_(z))


def _belt_poly(z_from: float, z_to: float, lift: float, n: int = 24, line=belt) -> list[tuple[float, float]]:
    return [(z, line(z) + lift) for z in np.linspace(z_from, z_to, n)]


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


def _ellipse(cx, cy, a, b, n=40, tilt=0.0):
    t = np.linspace(0, 2 * math.pi, n, endpoint=False)
    x, y = a * np.cos(t), b * np.sin(t)
    c, s = math.cos(tilt), math.sin(tilt)
    return [(cx + c * xi - s * yi, cy + s * xi + c * yi) for xi, yi in zip(x, y)]


# Front view (x, y). The lamps are round seen from ahead; cut straight back,
# they open onto the fender's falling slope as long ovals, which is how they
# look from the side and from above.
LAMP_X, LAMP_Y, LAMP_R = 0.730, 0.662, 0.124
HEADLIGHT = _ellipse(LAMP_X, LAMP_Y, LAMP_R, LAMP_R, n=48)
LAMP_Z0 = 1.50          # how far back the lamp's cut reaches: past the top of the slope
# One wide, low intake just above the splitter, split by two thin pillars into
# a centre opening and a smaller one each side.
GRILLE = [(-0.355, 0.18), (0.355, 0.18), (0.355, 0.36), (-0.355, 0.36)]
INTAKE = [(0.385, 0.18), (0.585, 0.19), (0.615, 0.345), (0.385, 0.36)]
# Rear view: the light bar in a dark band under the engine lid's edge, and a
# low opening in the middle of the bumper, raised at the centre round the
# exhaust's two tips.
TAIL_BAND = [(-0.87, 0.712), (0.87, 0.712), (0.86, 0.766), (-0.86, 0.766)]
REAR_GRILLE = [(-0.55, 0.30), (0.55, 0.30), (0.55, 0.44), (0.25, 0.44), (0.21, 0.55), (-0.21, 0.55),
               (-0.25, 0.44), (-0.55, 0.44)]


def _mirror_poly(poly):
    return [(-x, y) for x, y in reversed(poly)]


def nose_cutters():
    out = [B.cutter(G.prism(np.array(p), "z", LAMP_Z0, 2.9)) for p in (HEADLIGHT, _mirror_poly(HEADLIGHT))]
    out += [B.cutter(G.prism(np.array(p), "z", 1.90, 2.9)) for p in (GRILLE, INTAKE, _mirror_poly(INTAKE))]
    out += [B.cutter(G.prism(np.array(p), "z", -2.9, -2.05)) for p in (TAIL_BAND, REAR_GRILLE)]
    return out


# Vents, from above (x, z) or from the side (z, y).
HOOD_VENT = {"x0": 0.02, "x1": 0.33, "z0": 1.12, "z1": 1.44}      # the radiator's outlet by the screen, a thin bar down its middle
TOP_VENT = {"x0": 0.66, "x1": 0.88, "z0": 0.98, "z1": 1.40}       # over each front wheel
DECK_VENT = {"x0": 0.035, "x1": 0.27, "z0": -1.98, "z1": -1.56}   # the engine's air, through the engine lid
FENDER_VENT = [(0.735, 0.48), (0.835, 0.48), (0.885, 0.76), (0.785, 0.76)]
QUARTER_VENT = [(-0.58, 0.42), (-0.80, 0.42), (-0.84, 0.70), (-0.64, 0.74)]


def _rounded_rect(x0, x1, z0, z1, r):
    return G.fillet([(x0, z0), (x1, z0), (x1, z1), (x0, z1), (x0, z0), (x1, z0)], r, 6)[1:-1]


def vent_poly(v: dict, side: int = 1, r: float = 0.04):
    p = _rounded_rect(v["x0"], v["x1"], v["z0"], v["z1"], r)
    if side < 0:
        p = p * np.array([-1, 1])
    return p


def _glass_edge(z: float, inset: float = 0.012) -> float:
    """Half-width of the windscreen or rear window at z: partway round the
    roof's corner, so the glass is wide and the pillars beside it thin, as
    on the 911."""
    _, _, rr, _, gt = green_dims(z)
    return gt - 0.45 * rr - inset


DLO_DROP = 0.05       # the side glass's top edge, below the roof's edge


def window_polys():
    """Windscreen and rear window (top view, x/z); door and quarter glass (side view, z/y)."""
    def pane(z_a, z_b, r):
        zs = np.linspace(z_a, z_b, 12)
        right = [(-_glass_edge(z), z) for z in zs]
        left = [(_glass_edge(z), z) for z in zs[::-1]]
        loop = right + left
        return G.fillet(loop + loop[:2], r, 6)[1:-1]

    ws = pane(0.86, 0.26, 0.06)
    rw = pane(-0.62, -1.46, 0.05)
    # Side glass: under the roof's corner, over the belt, its front end where
    # the two meet (the A-pillar's foot) and its back end the 911's tapering
    # point over the hips.
    z_a = next(z for z in np.linspace(0.8, 0.0, 161) if float(GY_(z)) - DLO_DROP >= belt(z) + 0.03)
    top = [(z, float(GY_(z)) - DLO_DROP) for z in np.linspace(z_a, -0.66, 18)]
    top += [(-0.78, float(GY_(-0.78)) - DLO_DROP - 0.014), (-0.90, float(GY_(-0.90)) - DLO_DROP - 0.04),
            (-0.99, float(GY_(-0.99)) - DLO_DROP - 0.075)]
    tip = (-1.06, belt(-1.06) + 0.03)
    bottom = [(z, belt(z) + 0.022) for z in np.linspace(-0.96, z_a + 0.02, 18)]
    dlo = top + [tip] + bottom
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
        "windscreen": B.cutter(G.prism(inflate2(ws), "y", 0.85, 1.7)),
        "rear_window": B.cutter(G.prism(inflate2(rw), "y", 0.955, 1.7)),
    }
    door = _clip_z(dlo, Z_DOOR_R + 0.07 - g, 2.0)
    quarter = _clip_z(dlo, -3.0, Z_DOOR_R - 0.015 + g)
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
    fender = ([(Z_DOOR_F + g, Y_SILL + g), (ZF, Y_SILL + g), (ZF, -0.3), (Z_FB - g, -0.3),
               (Z_FB - g, Y_NOSE_SEAM + g), (3.0, Y_NOSE_SEAM + g), (3.0, 2.0), (Z_COWL + g, 2.0)]
              + _belt_poly(Z_COWL + g, Z_DOOR_F + g, 0.012))
    door = [(Z_DOOR_R + g, Y_SILL + g), (Z_DOOR_F - g, Y_SILL + g)] + _belt_poly(Z_DOOR_F - g, Z_DOOR_R + g, 0.012)
    # The quarter panel: below the roof's line from the door back to the
    # engine lid, plus (outboard of X_ROOF) the hips' ridge above that line,
    # plus everything behind the engine lid's front edge above the bumper.
    quarter = ([(Z_RB + g, -0.3), (ZR, -0.3), (ZR, Y_SILL + g), (Z_DOOR_R - g, Y_SILL + g)]
               + _belt_poly(Z_DOOR_R - g, Z_DECK - g, 0.012, line=roof_line)
               + [(Z_DECK - g, 2.0), (-3.0, 2.0), (-3.0, Y_TAIL_SEAM + g), (Z_RB + g, Y_TAIL_SEAM + g)])
    hips = _belt_poly(Z_DOOR_R - g, Z_DECK - g, 0.012, line=roof_line) + [(Z_DECK - g, 2.0), (Z_DOOR_R - g, 2.0)]
    skirt = [(ZR, -0.3), (ZF, -0.3), (ZF, Y_SILL - g), (ZR, Y_SILL - g)]
    for name, poly, x0 in (("front_fender", fender, X_HOOD + g), ("door", door, 0.40), ("side_skirt", skirt, 0.40)):
        left, right = _side_pair(poly, x0, 1.5)
        R[f"{name}_left"], R[f"{name}_right"] = [left], [right]
    q_left, q_right = _side_pair(quarter, 0.40, 1.5)
    h_left, h_right = _side_pair(hips, X_ROOF + g, 1.5)
    R["rear_fender_left"], R["rear_fender_right"] = [q_left, h_left], [q_right, h_right]
    R["rear_deck"] = [G.box(-X_DECK + g, X_DECK - g, Y_TAIL_SEAM + g, 2.0, -3.0, Z_DECK - g)]
    R["rear_bumper"] = [G.box(-1.5, 1.5, Y_REAR_VALANCE + g, Y_TAIL_SEAM - g, -3.0, Z_RB - g)]
    R["rear_valance"] = [G.box(-1.5, 1.5, -0.3, Y_REAR_VALANCE - g, -3.0, Z_RB - g)]
    # The roof: above the belt from the cowl to the door's back edge, and above
    # the roof's line (inboard of the hips) from there to the engine lid.
    front = _belt_poly(Z_DOOR_R + g, Z_COWL - g, 0.012 + 2 * g) + [(Z_COWL - g, 2.0), (Z_DOOR_R + g, 2.0)]
    back = (_belt_poly(Z_DECK + g, Z_DOOR_R + g, 0.012 + 2 * g, line=roof_line)
            + [(Z_DOOR_R + g, 2.0), (Z_DECK + g, 2.0)])
    R["roof"] = [G.prism(np.array(front), "x", -1.5, 1.5), G.prism(np.array(back), "x", -X_ROOF + g, X_ROOF - g)]
    return R


PANEL_MATERIAL = {"side_skirt": "carbon", "front_valance": "carbon", "rear_valance": "carbon"}


def build_panels(shell, skin) -> dict:
    """Cut the shell into panels and the skin into glass. Returns name → object."""
    arches = arch_cutters()
    nose = nose_cutters()
    B.boolean(shell, arches + nose, "DIFFERENCE")
    B.boolean(skin, arches + nose, "DIFFERENCE")
    B.drop(arches, nose)

    # Where the quarter panel and the engine lid overlap behind the lid's
    # seam, the lid wins: take the lid's region out of each quarter.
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
            if len(p.data.polygons):
                parts.append(p)
            else:
                B.drop(p)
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
    def cut(panel, polys, axis, a0, a1):
        cs = [B.cutter(G.prism(np.asarray(p, float), axis, a0, a1)) for p in polys]
        B.boolean(panels[panel], cs, "DIFFERENCE")
        B.drop(cs)

    cut("hood", [vent_poly(HOOD_VENT, s) for s in (1, -1)], "y", 0.6, 1.5)
    cut("rear_deck", [vent_poly(DECK_VENT, s) for s in (1, -1)], "y", 0.85, 1.5)
    for side, sgn in (("left", 1), ("right", -1)):
        x0, x1 = (0.55, 1.5) if sgn > 0 else (-1.5, -0.55)
        cut(f"front_fender_{side}", [vent_poly(TOP_VENT, sgn)], "y", 0.74, 1.5)
        cut(f"front_fender_{side}", [FENDER_VENT], "x", x0, x1)
        cut(f"rear_fender_{side}", [QUARTER_VENT], "x", x0, x1)

    for ob in panels.values():
        ob.data.name = ob.name
        for k in list(ob.keys()):
            del ob[k]
        ob["group"] = "bodywork"
        is_glass = "window" in ob.name or ob.name == "windscreen"
        B.set_material(ob, "glass" if is_glass else PANEL_MATERIAL.get(ob.name.rsplit("_left")[0].rsplit("_right")[0],
                                                                       "paint"))
        B.shade(ob, 32)
    return panels


# ── Inserts: what fills the lamp and grille openings ─────────────────────────


def _layer(d0: float, d1: float):
    """The lower body's volume between d0 and d1 inside its surface."""
    a = B.make("_layer", lower_loft(d0), smooth=None)
    b = B.make("_layer_in", lower_loft(d1), smooth=None)
    B.boolean(a, b, "DIFFERENCE")
    B.drop(b)
    return a


def _insert(name, layer, polys, z0, z1, material, smooth=30):
    cs = [B.cutter(G.prism(np.array(p), "z", z0, z1)) for p in polys]
    parts = []
    for i, c in enumerate(cs):
        ob = B.copy(layer, f"_{name}_{i}")
        B.boolean(ob, c, "INTERSECT")
        parts.append(ob)
    B.drop(cs)
    ob = parts[0] if len(parts) == 1 else B.join(name, parts)
    ob.name = ob.data.name = name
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
    """Lamp lenses and housings, the intakes' mesh, the light bar's black band
    and the rear mesh: each a slice of the body's own volume, so it sits flush
    with (or a set depth inside) the surface it fills."""
    out = {}
    lens = _layer(0.004, 0.010)
    house = _layer(0.024, 0.075)     # the gap in front of it holds the lamp's modules
    for side, poly in (("left", HEADLIGHT), ("right", _mirror_poly(HEADLIGHT))):
        p = [_shrink(poly, 0.002)]
        out[f"headlight_lens_{side}"] = _insert(f"headlight_lens_{side}", lens, p, LAMP_Z0, 2.9, "light_lens")
        out[f"headlight_housing_{side}"] = _insert(f"headlight_housing_{side}", house, p, LAMP_Z0, 2.9, "plastic")
    B.drop(lens, house)
    deep = _layer(0.060, 0.072)
    out["front_grille"] = _insert("front_grille", deep, [_shrink(GRILLE, 0.002)], 1.85, 2.9, "mesh")
    out["front_intake_mesh"] = _insert("front_intake_mesh", deep,
                                       [_shrink(INTAKE, 0.002), _shrink(_mirror_poly(INTAKE), 0.002)], 1.85, 2.9,
                                       "mesh")
    out["rear_grille"] = _insert("rear_grille", deep, [_shrink(REAR_GRILLE, 0.002)], -2.9, -2.0, "mesh")
    B.drop(deep)
    tail = _layer(0.014, 0.060)
    out["rear_panel"] = _insert("rear_panel", tail, [_shrink(TAIL_BAND, 0.002)], -2.9, -2.0, "plastic")
    B.drop(tail)
    return out
