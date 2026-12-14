"""Chassis, cockpit and powertrain.

A 911's layout: a water-cooled flat-six hung behind the rear axle, its
gearbox ahead of it with the differential on the axle line, so there is no
prop shaft. The radiator sits in the nose and its pipes run the length of the
car to the engine; the fuel cell sits ahead of the driver's feet. A steel
shell with a welded cage. The driver sits on the left. Shapes are simplified:
they read as the right parts in the right places, not as engineering drawings.

Published (911 GT3 R, 992): rear flat-six, 4.2 L; six-speed sequential
gearbox; double wishbones at the front, multilink at the rear. Not published,
and drawn here from 911 practice: where the radiator, the fuel cell, the oil
tank and the airbox sit.
"""

from __future__ import annotations

import math

import numpy as np

import body
import geom as G
from parts import SIDES, Part, cylinder_x, rod, rounded_box, sided

ZF, ZR = body.ZF, body.ZR
DRIVER_X = 0.36
CRANK_Y = 0.30
ENGINE_Z = (-2.06, -1.50)              # engine's back and front faces
CYL_Z = (-1.63, -1.79, -1.95)          # the three cylinders on each bank
BULKHEAD_F, BULKHEAD_R = 0.78, -0.80   # the cockpit's front and back walls


def _along_z(profile, x: float, y: float, z: float) -> G.Mesh:
    """A lathe whose axis runs toward the nose from (x, y, z)."""
    return G.transform(G.lathe(profile, 24, closed=False), rot=G.rot_y(-math.pi / 2), move=(x, y, z))


# ── Powertrain ───────────────────────────────────────────────────────────────


def engine_block() -> G.Mesh:
    """Crankcase, the six finned barrels (each bank's three a little staggered,
    as a boxer's are), the sump and the belt drive at the back."""
    z0, z1 = ENGINE_Z
    case = rounded_box(-0.17, 0.17, 0.17, 0.43, z0, z1, 0.05)
    sump = rounded_box(-0.14, 0.14, 0.10, 0.19, z0 + 0.05, z1 - 0.05, 0.03)
    barrels = []
    for s in (1, -1):
        for z in CYL_Z:
            zc = z + (0.025 if s > 0 else -0.025)
            barrels.append(G.transform(cylinder_x(0.066, 0.16, 0.33, 20), move=(0, CRANK_Y, zc)) if s > 0 else
                           G.transform(cylinder_x(0.066, -0.33, -0.16, 20), move=(0, CRANK_Y, zc)))
            for k in range(3):
                x = s * (0.20 + 0.045 * k)
                barrels.append(G.transform(cylinder_x(0.078, x - 0.006, x + 0.006, 20), move=(0, CRANK_Y, zc)))
    belt_drive = _along_z([(0.0, 0.0), (0.085, 0.0), (0.085, 0.035), (0.0, 0.035)], 0, 0.36, z0 - 0.04)
    cover = rounded_box(-0.15, 0.15, 0.20, 0.44, z0 - 0.03, z0 + 0.005, 0.05)
    return G.merge(case, sump, *barrels, belt_drive, cover)


def cylinder_head(sign: float) -> G.Mesh:
    """One bank's head and cam cover, at the outer ends of its barrels."""
    z0, z1 = CYL_Z[-1] - 0.10, CYL_Z[0] + 0.10
    head = rounded_box(0.33, 0.405, 0.20, 0.42, z0, z1, 0.02)
    cover = rounded_box(0.405, 0.44, 0.23, 0.39, z0 + 0.02, z1 - 0.02, 0.015)
    m = G.merge(head, cover)
    return m if sign > 0 else G.mirror_x(m)


def intake_plenum() -> G.Mesh:
    """The plenum over the crankcase, three runners down to the top of each
    head, and the throttle body at its front."""
    z0, z1 = CYL_Z[-1] - 0.07, CYL_Z[0] + 0.07
    plenum = rounded_box(-0.20, 0.20, 0.52, 0.66, z0, z1, 0.05)
    runners = []
    for s in (1, -1):
        for z in CYL_Z:
            zc = z + (0.025 if s > 0 else -0.025)
            path = np.array([(s * 0.16, 0.58, zc), (s * 0.30, 0.55, zc), (s * 0.37, 0.43, zc)])
            runners.append(G.tube(G.fillet(path, 0.06, 4), 0.028, 10))
    throttle = _along_z([(0.0, 0.0), (0.055, 0.0), (0.055, 0.10), (0.0, 0.10)], 0, 0.60, z1)
    return G.merge(plenum, *runners, throttle)


def airbox() -> G.Mesh:
    """From the plenum up to the louvres in the engine lid, where the engine
    breathes."""
    v = body.DECK_VENT
    # Its top meets the floor under the louvres, wherever the lid's surface is.
    top = min(body.surface_y(x, z) for x in (v["x0"], v["x1"]) for z in (v["z0"], v["z1"])) - 0.06
    lower = rounded_box(-0.20, 0.20, top - 0.20, top - 0.08, v["z0"] - 0.24, v["z1"] + 0.02, 0.05)
    upper = rounded_box(-v["x1"] - 0.01, v["x1"] + 0.01, top - 0.08, top, v["z0"] - 0.01, v["z1"] + 0.01, 0.04)
    return G.merge(lower, upper)


def exhaust() -> G.Mesh:
    """Three primaries off the bottom of the left head into a collector behind
    the engine, then in toward the centre line and out through the opening
    low in the tail, where the two tips sit side by side (left side)."""
    coll = np.array([0.24, 0.14, ENGINE_Z[0] - 0.05])
    out = []
    for z in CYL_Z:
        zc = z + 0.025
        port = np.array([0.37, 0.21, zc])
        mid = np.array([0.33, 0.13, zc - 0.04])
        out.append(G.tube(G.fillet(np.array([port, mid, coll]), 0.05, 4), 0.019, 8))
    tip = np.array([0.072, 0.48])
    z_tip = body.rear_z(*tip)
    main = np.array([coll, [0.20, 0.26, ENGINE_Z[0] - 0.07], [0.10, 0.46, ENGINE_Z[0] - 0.09],
                     [0.072, 0.48, z_tip + 0.10]])
    out.append(G.tube(G.fillet(main, 0.03, 5), 0.038, 12))
    out.append(_along_z([(0.0, 0.0), (0.05, 0.0), (0.05, 0.11), (0.044, 0.11), (0.044, 0.01), (0.0, 0.01)],
                        tip[0], tip[1], z_tip - 0.012))
    return G.merge(*out)


def radiator() -> G.Mesh:
    """In the nose behind the central intake, leaning back so its air leaves
    through the vent in the front lid."""
    core = rounded_box(-0.40, 0.40, 0.0, 0.30, -0.035, 0.035, 0.015)
    tanks = [rounded_box(s * 0.40 - 0.035, s * 0.40 + 0.035, -0.01, 0.31, -0.045, 0.045, 0.02) for s in (1, -1)]
    return G.transform(G.merge(core, *tanks), rot=G.rot_x(math.radians(-38)), move=(0, 0.23, 1.96))


def coolant_pipe() -> G.Mesh:
    """From the radiator's side tank, down under the front suspension, back
    along the sill and in to the front of the engine (left side)."""
    path = np.array([(0.42, 0.30, 1.93), (0.40, 0.14, 1.80), (0.42, 0.115, 1.50), (0.50, 0.115, 0.98),
                     (0.62, 0.135, 0.70), (0.62, 0.135, -0.70), (0.46, 0.115, -1.0), (0.29, 0.13, -1.32),
                     (0.21, 0.26, ENGINE_Z[1] - 0.01)])
    return G.tube(G.fillet(path, 0.12, 5), 0.021, 10)


def oil_tank() -> G.Mesh:
    """The dry sump's tank, upright ahead of the right rear wheel."""
    tank = G.lathe([(0.0, 0.0), (0.075, 0.0), (0.075, 0.36), (0.06, 0.39), (0.0, 0.39)], 24, closed=False)
    return G.transform(tank, rot=G.rot_z(math.pi / 2), move=(-0.56, 0.21, BULKHEAD_R - 0.07))


def bellhousing() -> G.Mesh:
    """Between the engine's front face and the differential."""
    return _along_z([(0.0, 0.0), (0.20, 0.0), (0.18, 0.06), (0.12, 0.15), (0.0, 0.15)], 0, CRANK_Y, ENGINE_Z[1])


def gearbox() -> G.Mesh:
    """The differential on the axle line and the gear case ahead of it, under
    the cage's rear stays."""
    diff = G.transform(cylinder_x(0.14, -0.20, 0.20, 28), move=(0, body.RR, ZR))
    case = rounded_box(-0.15, 0.15, 0.19, 0.45, ZR + 0.08, ZR + 0.40, 0.05)
    cover = rounded_box(-0.11, 0.11, 0.23, 0.41, ZR + 0.40, ZR + 0.44, 0.03)
    neck = rounded_box(-0.13, 0.13, 0.20, 0.44, ZR - 0.10, ZR + 0.08, 0.05)
    return G.merge(diff, case, cover, neck)


def driveshaft() -> G.Mesh:
    y, z = body.RR, ZR
    shaft = rod((0.20, y, z), (0.70, y, z), 0.022, 12)
    boots = [G.transform(G.lathe([(0.0, -0.05), (0.032, -0.05), (0.05, 0.0), (0.032, 0.05), (0.0, 0.05)], 16,
                                 closed=False), move=(x, y, z)) for x in (0.27, 0.66)]
    return G.merge(shaft, *boots)


def fuel_cell() -> G.Mesh:
    """Ahead of the footwell, between the front wheels."""
    outline = G.fillet([(-0.38, 0.13), (0.38, 0.13), (0.38, 0.46), (-0.38, 0.46), (-0.38, 0.13), (0.38, 0.13)],
                       0.06, 3)[1:-1]
    return G.prism(outline, "z", BULKHEAD_F + 0.03, ZF - 0.24)


# ── Chassis and cockpit ──────────────────────────────────────────────────────


def chassis() -> G.Mesh:
    """The welded steel shell, cut down to what carries load: floor, sills,
    tunnel, bulkheads, rails and the damper towers."""
    zb, zf = BULKHEAD_R, BULKHEAD_F
    parts = [
        G.box(-0.80, 0.80, 0.095, 0.11, zb, zf),                                                       # floor pan
        G.prism(np.array([(-0.16, 0.10), (0.16, 0.10), (0.14, 0.34), (-0.14, 0.34)]), "z", zb, zf),   # tunnel
        G.prism(np.array([(0.62, 0.11), (0.70, 0.84), (-0.70, 0.84), (-0.62, 0.11)]), "z", zf - 0.02, zf),
        G.prism(np.array([(0.74, 0.11), (0.74, 0.84), (-0.74, 0.84), (-0.74, 0.11)]), "z", zb - 0.02, zb),
    ]

    def across(s, a, b):
        """The x span a..b on the side s names, low end first."""
        return min(s * a, s * b), max(s * a, s * b)

    for s in (1, -1):
        parts += [
            G.box(*across(s, 0.68, 0.82), 0.10, 0.30, zb, zf + 0.08),                         # sill
            G.box(*across(s, 0.40, 0.48), 0.24, 0.34, zf, ZF + 0.62),                         # front rail
            G.box(*across(s, 0.46, 0.54), 0.30, 0.42, ZR + 0.25, body.Z_TAIL + 0.16),         # rear rail
            rounded_box(*across(s, 0.44, 0.58), 0.40, 0.74, ZF - 0.08, ZF + 0.08, 0.03),      # front tower
            rounded_box(*across(s, 0.42, 0.56), 0.42, 0.78, ZR - 0.07, ZR + 0.07, 0.03),      # rear tower
        ]
    return G.merge(*parts)


def _under_roof(z: float, x: float, drop: float = 0.065) -> float:
    """A height just inside the roof at (x, z), for the cage's top tubes."""
    ytop, _, rr, _, gt = body.green_dims(z)
    a = gt - rr
    if abs(x) <= a:
        return ytop - drop
    return ytop - rr + math.sqrt(max(rr**2 - (abs(x) - a) ** 2, 0.0)) - drop


ZH = -0.62                     # main hoop, behind the seat
ZA = 0.30                      # the front hoop's header, at the top of the windscreen


def roll_cage() -> G.Mesh:
    r = 0.019
    tubes = []

    def t(*pts):
        tubes.append(G.tube(G.fillet(np.array(pts, float), 0.08, 5), r, 8))

    xh, xa = 0.48, 0.47
    yh, ya = _under_roof(ZH, xh), _under_roof(ZA, xa)
    # Main hoop and front hoop, each down to the floor on both sides.
    t((0.70, 0.12, ZH), (0.70, 0.92, ZH), (xh, yh, ZH), (-xh, yh, ZH), (-0.70, 0.92, ZH), (-0.70, 0.12, ZH))
    for s in (1, -1):
        t((s * 0.66, 0.12, BULKHEAD_F - 0.06), (s * 0.66, 0.84, 0.66), (s * xa, ya, ZA), (s * xh, yh, ZH))
        # Rear stays, back over the gearbox to the rear towers.
        t((s * xh, yh, ZH), (s * 0.48, 0.92, -1.00), (s * 0.48, 0.80, ZR - 0.05))
    t((xa, ya, ZA), (-xa, ya, ZA))                                                           # header
    t((0.66, 0.80, 0.62), (-0.66, 0.80, 0.62))                                               # dash bar
    t((0.70, 0.92, ZH), (-0.70, 0.13, ZH))                                                   # hoop diagonal
    t((xh, yh, ZH), (-xa, ya, ZA))                                                           # roof diagonal
    # Door bars: a cross on the driver's side, a pair on the other.
    zd = (BULKHEAD_F - 0.08 + ZH) / 2
    t((0.70, 0.30, BULKHEAD_F - 0.10), (0.74, 0.30, zd), (0.70, 0.30, ZH))
    t((0.67, 0.76, 0.56), (0.74, 0.50, zd), (0.70, 0.14, ZH))
    t((0.68, 0.16, BULKHEAD_F - 0.10), (0.74, 0.50, zd), (0.70, 0.80, ZH))
    t((-0.70, 0.30, BULKHEAD_F - 0.10), (-0.70, 0.30, ZH))
    t((-0.67, 0.70, 0.56), (-0.70, 0.40, ZH))
    return G.merge(*tubes)


def dashboard() -> G.Mesh:
    poly = [(0.70, 0.68), (0.70, 0.76), (0.55, 0.84), (0.40, 0.83), (0.36, 0.76), (0.44, 0.60)]
    panel = G.prism(np.array(poly), "x", -0.64, 0.64)
    console = G.box(-0.10, 0.10, 0.36, 0.68, 0.34, 0.52)
    return G.merge(panel, console)


SEAT_Z = -0.38                 # the cushion's back edge, where the seat back rises


def seat() -> G.Mesh:
    x = DRIVER_X
    out = []
    # Cushion, then the back reclined about 30 degrees, with bolsters and head wings.
    out.append(rounded_box(x - 0.20, x + 0.20, 0.13, 0.22, SEAT_Z, SEAT_Z + 0.46, 0.04))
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
    base = np.array([x, 0.20, SEAT_Z])
    v = base + np.outer(v[:, 0], [1, 0, 0]) + np.outer(v[:, 1], fwd) + np.outer(v[:, 2], up)
    out.append((v, f))
    for s in (1, -1):
        out.append(rounded_box(x + s * 0.20 - 0.035, x + s * 0.20 + 0.035, 0.18, 0.30, SEAT_Z + 0.04,
                               SEAT_Z + 0.42, 0.03))
    return G.merge(*out)


WHEEL_C = np.array([DRIVER_X, 0.72, 0.12])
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


RACK_Z = ZF + 0.15


def steering_column() -> G.Mesh:
    hub = WHEEL_C + np.array([0, -0.03 * math.sin(WHEEL_TILT), 0.03])
    path = np.array([hub, (DRIVER_X, 0.58, 0.45), (0.43, 0.44, BULKHEAD_F + 0.08), (0.30, 0.37, RACK_Z - 0.05)])
    return G.tube(path, 0.017, 8)


def steering_rack() -> G.Mesh:
    body_ = cylinder_x(0.03, -0.34, 0.34, 16)
    boots = [G.transform(G.lathe([(0.0, -0.05), (0.022, -0.05), (0.036, 0.0), (0.022, 0.05), (0.0, 0.05)], 14,
                                 closed=False), move=(x, 0, 0)) for x in (0.30, -0.30)]
    pinion = G.transform(G.lathe([(0.0, 0.0), (0.035, 0.0), (0.035, 0.08), (0.0, 0.08)], 14, closed=False),
                         move=(0.26, 0, 0))
    return G.transform(G.merge(body_, *boots, pinion), move=(0, 0.36, RACK_Z))


def pedal_box() -> G.Mesh:
    z0 = BULKHEAD_F - 0.28
    out = [G.box(DRIVER_X - 0.17, DRIVER_X + 0.17, 0.11, 0.13, z0, BULKHEAD_F - 0.02)]
    for dx, wide in ((-0.11, 0.05), (0.0, 0.07), (0.10, 0.05)):
        x = DRIVER_X + dx
        out.append(rod((x, 0.34, BULKHEAD_F - 0.06), (x, 0.19, BULKHEAD_F - 0.12), 0.011, 8))
        out.append(rounded_box(x - wide / 2, x + wide / 2, 0.15, 0.24, BULKHEAD_F - 0.135, BULKHEAD_F - 0.12,
                               0.01))
    return G.merge(*out)


def crash_structures() -> tuple[G.Mesh, G.Mesh]:
    zn, zt = body.Z_NOSE, body.Z_TAIL
    front = G.merge(rounded_box(-0.72, 0.72, 0.12, 0.21, zn - 0.21, zn - 0.15, 0.02),
                    *[G.box(s * 0.44 - 0.05, s * 0.44 + 0.05, 0.12, 0.21, ZF + 0.62, zn - 0.21) for s in (1, -1)])
    rear = G.merge(rounded_box(-0.72, 0.72, 0.30, 0.42, zt + 0.08, zt + 0.14, 0.02),
                   *[G.box(s * 0.50 - 0.04, s * 0.50 + 0.04, 0.30, 0.42, zt + 0.14, zt + 0.26) for s in (1, -1)])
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
