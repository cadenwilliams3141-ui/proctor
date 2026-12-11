"""Chassis, cockpit and powertrain.

A front-mid V8 (block behind the front axle line), a carbon prop shaft down a
tunnel to a rear transaxle, a fuel cell behind the seat, a steel shell with a
welded cage. The driver sits on the left. Shapes are simplified: they read as
the right parts in the right places, not as engineering drawings.
"""

from __future__ import annotations

import math

import numpy as np

import body
import geom as G
from parts import SIDES, Part, ball, cylinder_x, rod, rounded_box, sided

DRIVER_X = 0.36
CRANK = np.array([0.0, 0.30])          # crank centre, front view (x, y)
BLOCK_Z = (0.64, 1.24)                 # block's back and front faces
BANK = math.radians(45)


def _bank_box(sign: float, centre_r: float, half_len: float, half_w: float, z0: float, z1: float) -> G.Mesh:
    """A box on one cylinder bank's axis, `centre_r` out from the crank."""
    a = np.array([sign * math.sin(BANK), math.cos(BANK)])
    b = np.array([a[1], -a[0]])
    c = CRANK + a * centre_r
    poly = [c - a * half_len - b * half_w, c - a * half_len + b * half_w, c + a * half_len + b * half_w,
            c + a * half_len - b * half_w]
    return G.prism(np.array(poly), "z", z0, z1)


# ── Powertrain ───────────────────────────────────────────────────────────────


def engine_block() -> G.Mesh:
    z0, z1 = BLOCK_Z
    pan = rounded_box(-0.17, 0.17, 0.125, 0.25, z0 + 0.04, z1 - 0.06, 0.03)
    case = rounded_box(-0.23, 0.23, 0.22, 0.34, z0, z1, 0.04)
    banks = [_bank_box(s, 0.16, 0.13, 0.095, z0, z1) for s in (1, -1)]
    timing = rounded_box(-0.20, 0.20, 0.18, 0.50, z1, z1 + 0.05, 0.06)
    pulley = G.transform(G.lathe([(0.0, 0.0), (0.075, 0.0), (0.075, 0.035), (0.0, 0.035)], 24, closed=False),
                         rot=G.rot_y(-math.pi / 2), move=(0, 0.25, z1 + 0.05))
    return G.merge(pan, case, *banks, timing, pulley)


def cylinder_head(sign: float) -> G.Mesh:
    z0, z1 = BLOCK_Z
    head = _bank_box(sign, 0.285, 0.05, 0.105, z0 + 0.01, z1 - 0.01)
    cover = _bank_box(sign, 0.345, 0.025, 0.085, z0 + 0.03, z1 - 0.03)
    return G.merge(head, cover)


def intake_plenum() -> G.Mesh:
    z0, z1 = BLOCK_Z
    plenum = rounded_box(-0.16, 0.16, 0.50, 0.70, z0 + 0.05, z1 - 0.04, 0.06)
    throttle = G.transform(G.lathe([(0.0, 0.0), (0.055, 0.0), (0.055, 0.11), (0.0, 0.11)], 24, closed=False),
                           rot=G.rot_y(-math.pi / 2), move=(0, 0.62, z1 - 0.06))
    runners = []
    for s in (1, -1):
        for z in np.linspace(z0 + 0.10, z1 - 0.10, 4):
            runners.append(rod((s * 0.10, 0.56, z), (s * 0.17, 0.50, z), 0.026, 8))
    return G.merge(plenum, throttle, *runners)


def airbox() -> G.Mesh:
    rings = []
    for z, hw, y0, y1 in ((1.17, 0.07, 0.57, 0.67), (1.30, 0.17, 0.55, 0.75), (1.62, 0.21, 0.55, 0.78),
                          (1.86, 0.30, 0.56, 0.70), (1.94, 0.33, 0.57, 0.68)):
        sec = G.fillet([(-hw, y0), (hw, y0), (hw, y1), (-hw, y1), (-hw, y0), (hw, y0)], 0.04, 3)[1:-1]
        rings.append(np.column_stack([sec, np.full(len(sec), z)]))
    return G.loft(rings)


def exhaust() -> G.Mesh:
    """Four primaries off the left head into a collector, back along the
    inside of the sill, and out through the side ahead of the rear wheel."""
    coll = np.array([0.46, 0.19, 0.66])
    out = []
    for z in np.linspace(0.74, 1.16, 4):
        port = np.array([0.335, 0.44, z])
        mid = np.array([0.44, 0.33, z - 0.06])
        path = np.array([port, port + (mid - port) * 0.5 + np.array([0.02, 0, 0]), mid,
                         mid + (coll - mid) * 0.5, coll])
        out.append(G.tube(path, 0.019, 8))
    main = np.array([coll, [0.54, 0.15, 0.40], [0.60, 0.145, 0.0], [0.64, 0.15, -0.50], [0.72, 0.165, -0.74],
                     [0.86, 0.18, -0.83]])
    out.append(G.tube(G.fillet(main, 0.12, 6), 0.042, 12))
    tip_x = body.surface_x(0.18, -0.86)
    out.append(G.transform(G.lathe([(0.0, 0.0), (0.052, 0.0), (0.052, tip_x - 0.84), (0.046, tip_x - 0.84),
                                    (0.046, 0.01), (0.0, 0.01)], 20, closed=False),
                           move=(0.84, 0.18, -0.86)))
    return G.merge(*out)


def radiator() -> G.Mesh:
    core = rounded_box(-0.40, 0.40, 0.17, 0.56, -0.04, 0.04, 0.015)
    tanks = [rounded_box(s * 0.40 - 0.035, s * 0.40 + 0.035, 0.16, 0.57, -0.05, 0.05, 0.02) for s in (1, -1)]
    return G.transform(G.merge(core, *tanks), rot=G.rot_x(math.radians(-28)), move=(0, 0.0, 2.04))


def coolant_pipe() -> G.Mesh:
    path = np.array([(0.37, 0.44, 2.0), (0.34, 0.50, 1.80), (0.22, 0.48, 1.50), (0.12, 0.44, 1.30)])
    return G.tube(path, 0.024, 10)


def oil_tank() -> G.Mesh:
    tank = G.lathe([(0.0, 0.0), (0.075, 0.0), (0.075, 0.38), (0.06, 0.41), (0.0, 0.41)], 24, closed=False)
    return G.transform(tank, rot=G.rot_z(math.pi / 2), move=(-0.50, 0.20, 0.74))


def bellhousing() -> G.Mesh:
    m = G.lathe([(0.0, 0.0), (0.21, 0.0), (0.19, 0.08), (0.11, 0.22), (0.0, 0.22)], 28, closed=False)
    return G.transform(m, rot=G.rot_y(math.pi / 2), move=(0, 0.28, BLOCK_Z[0] - 0.22))


def prop_shaft() -> G.Mesh:
    shaft = rod((0, 0.27, 0.42), (0, 0.30, -0.98), 0.034, 14)
    joints = [ball((0, 0.27, 0.42), 0.05), ball((0, 0.30, -0.98), 0.05)]
    return G.merge(shaft, *joints)


def gearbox() -> G.Mesh:
    front = rounded_box(-0.12, 0.12, 0.20, 0.40, -1.24, -0.98, 0.04)
    diff = cylinder_x(0.14, -0.21, 0.21, 28)
    diff = G.transform(diff, move=(0, 0.355, -1.36))
    case = rounded_box(-0.16, 0.16, 0.19, 0.46, -1.86, -1.40, 0.05)
    cover = rounded_box(-0.12, 0.12, 0.23, 0.42, -1.90, -1.86, 0.03)
    return G.merge(front, diff, case, cover)


def driveshaft() -> G.Mesh:
    y, z = 0.355, -1.36
    shaft = rod((0.20, y, z), (0.70, y, z), 0.022, 12)
    boots = [G.transform(G.lathe([(0.0, -0.05), (0.032, -0.05), (0.05, 0.0), (0.032, 0.05), (0.0, 0.05)], 16,
                                 closed=False), move=(x, y, z)) for x in (0.27, 0.66)]
    return G.merge(shaft, *boots)


def fuel_cell() -> G.Mesh:
    outline = G.fillet([(-0.62, 0.12), (-0.17, 0.12), (-0.17, 0.37), (0.17, 0.37), (0.17, 0.12), (0.62, 0.12),
                        (0.62, 0.55), (-0.62, 0.55), (-0.62, 0.12), (-0.17, 0.12)], 0.05, 3)[1:-1]
    return G.prism(outline, "z", -1.06, -0.70)


# ── Chassis and cockpit ──────────────────────────────────────────────────────


def chassis() -> G.Mesh:
    """The welded steel shell, cut down to what carries load: floor, sills,
    tunnel, bulkheads, rails and the damper towers."""
    parts = [
        G.box(-0.80, 0.80, 0.095, 0.11, -1.0, 0.62),                       # floor pan
        G.prism(np.array([(-0.16, 0.10), (0.16, 0.10), (0.14, 0.38), (-0.14, 0.38)]), "z", -1.0, 0.62),  # tunnel
        G.prism(np.array([(0.62, 0.11), (0.70, 0.86), (-0.70, 0.86), (-0.62, 0.11)]), "z", 0.60, 0.62),  # firewall
        G.prism(np.array([(0.74, 0.11), (0.74, 0.80), (-0.74, 0.80), (-0.74, 0.11)]), "z", -1.10, -1.08),
    ]
    def across(s, a, b):
        """The x span a..b on the side s names, low end first."""
        return min(s * a, s * b), max(s * a, s * b)

    for s in (1, -1):
        parts += [
            G.box(*across(s, 0.68, 0.82), 0.10, 0.30, -1.0, 0.70),                    # sill
            G.box(*across(s, 0.40, 0.48), 0.24, 0.34, 0.62, 2.10),                    # front rail
            G.box(*across(s, 0.40, 0.48), 0.28, 0.40, -2.18, -1.08),                  # rear rail
            rounded_box(*across(s, 0.44, 0.58), 0.40, 0.74, 1.30, 1.46, 0.03),        # front tower
            rounded_box(*across(s, 0.42, 0.56), 0.42, 0.76, -1.47, -1.33, 0.03),      # rear tower
        ]
    return G.merge(*parts)


def roll_cage() -> G.Mesh:
    r = 0.019
    zh = -0.64                         # main hoop, behind the seat
    tubes = []

    def t(*pts):
        tubes.append(G.tube(G.fillet(np.array(pts, float), 0.08, 5), r, 8))

    # Main hoop and front hoop, each down to the floor on both sides.
    top = 1.20
    t((0.70, 0.12, zh), (0.69, 0.94, zh), (0.52, top, zh), (-0.52, top, zh), (-0.69, 0.94, zh), (-0.70, 0.12, zh))
    for s in (1, -1):
        t((s * 0.66, 0.12, 0.60), (s * 0.67, 0.86, 0.70), (s * 0.55, top - 0.01, 0.24), (s * 0.52, top, zh))
        t((s * 0.52, top, zh), (s * 0.50, 0.96, -1.05), (s * 0.48, 0.76, -1.40))          # rear stays
    t((0.55, top - 0.01, 0.24), (-0.55, top - 0.01, 0.24))                                # header
    t((0.67, 0.80, 0.68), (-0.67, 0.80, 0.68))                                            # dash bar
    t((0.69, 0.94, zh), (-0.70, 0.13, zh))                                                # hoop diagonal
    t((0.52, top, zh), (-0.55, top - 0.01, 0.24))                                         # roof diagonal
    # Door bars: a cross on the driver's side, a pair on the other.
    t((0.70, 0.30, 0.58), (0.74, 0.30, -0.10), (0.70, 0.30, zh))
    t((0.68, 0.76, 0.62), (0.74, 0.50, -0.02), (0.70, 0.14, zh))
    t((0.68, 0.16, 0.60), (0.74, 0.50, -0.02), (0.69, 0.80, zh))
    t((-0.70, 0.30, 0.58), (-0.70, 0.30, zh))
    t((-0.68, 0.70, 0.62), (-0.70, 0.40, zh))
    return G.merge(*tubes)


def dashboard() -> G.Mesh:
    poly = [(0.80, 0.70), (0.80, 0.77), (0.64, 0.86), (0.48, 0.85), (0.44, 0.78), (0.52, 0.62)]
    panel = G.prism(np.array(poly), "x", -0.66, 0.66)
    console = G.box(-0.10, 0.10, 0.40, 0.70, 0.44, 0.60)
    return G.merge(panel, console)


def seat() -> G.Mesh:
    x = DRIVER_X
    out = []
    # Cushion, then the back reclined about 30 degrees, with bolsters and head wings.
    out.append(rounded_box(x - 0.20, x + 0.20, 0.13, 0.22, -0.30, 0.16, 0.04))
    back = rounded_box(-0.21, 0.21, -0.05, 0.03, 0.0, 0.70, 0.04)    # z here runs up the back
    for s in (1, -1):
        back = G.merge(back, rounded_box(s * 0.17 - 0.04, s * 0.17 + 0.04, 0.0, 0.13, 0.05, 0.62, 0.03))
    back = G.merge(back, rounded_box(-0.13, 0.13, 0.0, 0.16, 0.52, 0.70, 0.04))
    tilt = math.radians(30)
    # Turn the back's (x, y=depth, z=height) into the car's: height runs up and back.
    v, f = back
    v = np.asarray(v, float)
    up = np.array([0.0, math.cos(tilt), -math.sin(tilt)])
    fwd = np.array([0.0, math.sin(tilt), math.cos(tilt)])
    base = np.array([x, 0.20, -0.30])
    v = base + np.outer(v[:, 0], [1, 0, 0]) + np.outer(v[:, 1], fwd) + np.outer(v[:, 2], up)
    out.append((v, f))
    for s in (1, -1):
        out.append(rounded_box(x + s * 0.20 - 0.035, x + s * 0.20 + 0.035, 0.18, 0.30, -0.26, 0.12, 0.03))
    return G.merge(*out)


WHEEL_C = np.array([DRIVER_X, 0.72, 0.20])
WHEEL_TILT = math.radians(22)        # rim plane leans back from upright


def _on_wheel(mesh: G.Mesh) -> G.Mesh:
    """Place a mesh drawn in the wheel's plane (x across, y up, z toward the driver)."""
    v, f = mesh
    v = np.asarray(v, float) * np.array([1, 1, -1])
    v = v @ G.rot_x(WHEEL_TILT).T
    return v + WHEEL_C, f


def steering_wheel() -> G.Mesh:
    grips = []
    for s in (1, -1):
        path = np.array([(s * 0.12, -0.08, 0), (s * 0.155, -0.02, 0), (s * 0.155, 0.05, 0), (s * 0.11, 0.10, 0)])
        grips.append(G.tube(G.fillet(path, 0.04, 4), 0.022, 10))
    top = rod((-0.11, 0.10, 0), (0.11, 0.10, 0), 0.016, 8)
    bottom = rod((-0.12, -0.08, 0), (0.12, -0.08, 0), 0.016, 8)
    plate_ = rounded_box(-0.13, 0.13, -0.085, 0.07, -0.012, 0.012, 0.03)
    paddles = [rounded_box(s * 0.10 - 0.035, s * 0.10 + 0.035, -0.01, 0.07, 0.03, 0.036, 0.015) for s in (1, -1)]
    return _on_wheel(G.merge(*grips, top, bottom, plate_, *paddles))


def steering_display() -> G.Mesh:
    return _on_wheel(rounded_box(-0.055, 0.055, -0.005, 0.06, -0.022, -0.012, 0.008))


def steering_column() -> G.Mesh:
    hub = WHEEL_C + np.array([0, -0.03 * math.sin(WHEEL_TILT), 0.03])
    path = np.array([hub, (DRIVER_X, 0.58, 0.55), (0.42, 0.42, 0.95), (0.30, 0.37, 1.46)])
    return G.tube(path, 0.017, 8)


def steering_rack() -> G.Mesh:
    body_ = cylinder_x(0.03, -0.34, 0.34, 16)
    boots = [G.transform(G.lathe([(0.0, -0.05), (0.022, -0.05), (0.036, 0.0), (0.022, 0.05), (0.0, 0.05)], 14,
                                 closed=False), move=(x, 0, 0)) for x in (0.30, -0.30)]
    pinion = G.transform(G.lathe([(0.0, 0.0), (0.035, 0.0), (0.035, 0.08), (0.0, 0.08)], 14, closed=False),
                         move=(0.26, 0, 0))
    return G.transform(G.merge(body_, *boots, pinion), move=(0, 0.36, 1.51))


def pedal_box() -> G.Mesh:
    out = [G.box(DRIVER_X - 0.17, DRIVER_X + 0.17, 0.11, 0.13, 0.66, 0.92)]
    for dx, wide in ((-0.11, 0.05), (0.0, 0.07), (0.10, 0.05)):
        x = DRIVER_X + dx
        out.append(rod((x, 0.34, 0.84), (x, 0.19, 0.78), 0.011, 8))
        out.append(rounded_box(x - wide / 2, x + wide / 2, 0.15, 0.24, 0.755, 0.77, 0.01))
    return G.merge(*out)


def crash_structures() -> tuple[G.Mesh, G.Mesh]:
    front = G.merge(rounded_box(-0.80, 0.80, 0.30, 0.42, 2.24, 2.30, 0.02),
                    *[G.box(s * 0.44 - 0.05, s * 0.44 + 0.05, 0.28, 0.40, 2.08, 2.24) for s in (1, -1)])
    rear = G.merge(rounded_box(-0.75, 0.75, 0.42, 0.54, -2.26, -2.20, 0.02),
                   *[G.box(s * 0.44 - 0.05, s * 0.44 + 0.05, 0.30, 0.42, -2.20, -2.06) for s in (1, -1)])
    return front, rear


def build() -> list[Part]:
    front_crash, rear_crash = crash_structures()
    parts = [
        Part("engine_block", engine_block(), "engine", "powertrain"),
        Part("intake_plenum", intake_plenum(), "engine_cover", "powertrain"),
        Part("airbox", airbox(), "carbon", "powertrain"),
        Part("radiator", radiator(), "radiator", "powertrain"),
        Part("oil_tank", oil_tank(), "metal", "powertrain"),
        Part("bellhousing", bellhousing(), "engine", "powertrain"),
        Part("prop_shaft", prop_shaft(), "carbon", "powertrain"),
        Part("gearbox", gearbox(), "engine", "powertrain"),
        Part("fuel_cell", fuel_cell(), "fuel", "powertrain"),
        Part("chassis", chassis(), "metal_dark", "chassis", 30),
        Part("roll_cage", roll_cage(), "cage", "chassis"),
        Part("dashboard", dashboard(), "carbon", "chassis", 30),
        Part("seat", seat(), "fabric", "chassis"),
        Part("steering_wheel", steering_wheel(), "carbon", "chassis"),
        Part("steering_display", steering_display(), "display", "chassis"),
        Part("steering_column", steering_column(), "metal", "chassis"),
        Part("steering_rack", steering_rack(), "metal", "chassis"),
        Part("pedal_box", pedal_box(), "metal", "chassis"),
        Part("front_crash_structure", front_crash, "metal", "chassis", 30),
        Part("rear_crash_structure", rear_crash, "metal", "chassis", 30),
    ]
    for side, sign in SIDES:
        parts += [
            Part(f"cylinder_head_{side}", cylinder_head(sign), "engine_cover", "powertrain"),
            Part(f"exhaust_{side}", sided(exhaust(), sign), "exhaust", "powertrain"),
            Part(f"coolant_pipe_{side}", sided(coolant_pipe(), sign), "hose", "powertrain"),
            Part(f"driveshaft_{side}", sided(driveshaft(), sign), "metal", "powertrain"),
        ]
    return parts
