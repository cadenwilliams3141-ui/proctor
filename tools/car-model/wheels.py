"""Wheels, brakes and suspension: four corners.

Each wheel is drawn once, for the left side, about its own hub with x pointing
outboard, then moved to its corner (and mirrored for the right). The car runs
18-inch centre-lock wheels (12.5J front, 13J rear, the 911 GT3 R's published
sizes), with the coil-over damper on the lower arm, so there are no pushrods
or rockers here, unlike a prototype. The published suspension is double
wishbones at the front and a multilink at the rear; the rear is drawn as two
wishbones and a toe link, which is how a multilink reads at this size.
"""

from __future__ import annotations

import math

import numpy as np

import body
import geom as G
from parts import SIDES, Part, ball, cylinder_x, helix, ring_sector, rod, sided

# Per axle: tyre radius and width, wheel centre's distance from the car's
# centre line, disc radius, damper top mount.
AXLES = {
    "front": dict(z=body.ZF, r=0.340, w=0.300, x=0.842, disc=0.190, top=(0.50, 0.70, 0.02)),
    "rear": dict(z=body.ZR, r=0.355, w=0.320, x=0.848, disc=0.178, top=(0.48, 0.72, -0.05)),
}
RIM_R = 0.229      # 18-inch bead seat
BARREL_IN = 0.214  # inside of the barrel: what fits within the wheel


def tyre(R: float, w: float) -> G.Mesh:
    hw = w / 2
    sh = 0.045  # shoulder radius
    prof = [(RIM_R + 0.004, -hw + 0.018), (RIM_R + 0.022, -hw + 0.002), (0.29, -hw - 0.006)]
    prof += [(R - sh + sh * math.sin(a), -hw + sh - sh * math.cos(a)) for a in np.linspace(0.15, math.pi / 2, 7)]
    prof += [(R + 0.003 * (1 - (x / hw) ** 2), x) for x in np.linspace(-hw + sh + 0.02, hw - sh - 0.02, 7)]
    prof += [(R - sh + sh * math.sin(a), hw - sh + sh * math.cos(a)) for a in np.linspace(math.pi / 2, 0.15, 7)]
    prof += [(0.29, hw + 0.006), (RIM_R + 0.022, hw - 0.002), (RIM_R + 0.004, hw - 0.018)]
    return G.lathe(prof, 72, closed=True)


def rim() -> G.Mesh:
    # The barrel: a thin turned shell with a lip at each side.
    barrel = G.lathe([(BARREL_IN, -0.148), (RIM_R + 0.016, -0.152), (RIM_R + 0.016, -0.140), (RIM_R, -0.128),
                      (RIM_R, 0.128), (RIM_R + 0.018, 0.142), (RIM_R + 0.018, 0.156), (BARREL_IN, 0.150)],
                     64, closed=True)
    # Hub: a boss that carries the centre lock.
    hub = G.lathe([(0.030, 0.050), (0.088, 0.050), (0.092, 0.072), (0.080, 0.108), (0.030, 0.108)], 40,
                  closed=True)
    # Ten spokes, dished: they leave the hub inboard and reach the lip outboard.
    spokes = []
    for k in range(10):
        a = 2 * math.pi * k / 10
        rings = []
        for r in np.linspace(0.078, BARREL_IN + 0.004, 7):
            t = (r - 0.078) / (BARREL_IN - 0.074)
            x_mid = 0.080 + 0.064 * t ** 0.8
            half_w = 0.019 - 0.007 * t
            depth = 0.030 - 0.010 * t
            c, s = math.cos(a), math.sin(a)
            tang = np.array([0.0, c, -s])   # across the spoke
            rad = np.array([0.0, s, c])     # along it
            ring = []
            for dx, dw in ((-depth / 2, -half_w), (depth / 2, -half_w * 0.8), (depth / 2, half_w * 0.8),
                           (-depth / 2, half_w)):
                ring.append(rad * r + tang * dw + np.array([x_mid + dx, 0, 0]))
            rings.append(np.array(ring))
        spokes.append(G.loft(rings))
    return G.merge(barrel, hub, *spokes)


def wheel_nut() -> G.Mesh:
    hexa = G.lathe([(0.0, 0.100), (0.050, 0.100), (0.050, 0.132), (0.044, 0.140), (0.0, 0.140)], 6, closed=False)
    cone = G.lathe([(0.0, 0.138), (0.030, 0.138), (0.022, 0.166), (0.0, 0.168)], 24, closed=False)
    return G.merge(hexa, cone)


def brake_disc(R: float) -> G.Mesh:
    # The friction ring and its bell, which bolts to the hub.
    ring = G.lathe([(R - 0.085, -0.028), (R, -0.028), (R, 0.006), (R - 0.085, 0.006)], 64, closed=True)
    bell = G.lathe([(0.090, 0.006), (R - 0.080, 0.006), (R - 0.080, 0.014), (0.098, 0.050), (0.050, 0.050),
                    (0.050, 0.040), (0.088, 0.040)], 48, closed=True)
    return G.merge(ring, bell)


def brake_caliper(R: float, axle: str) -> G.Mesh:
    # Behind the axle, a little above it: a monobloc that straddles the disc.
    mid = math.radians(150 if axle == "front" else 140)
    span = math.radians(27 if axle == "front" else 22)
    body = ring_sector(R - 0.062, R + 0.020, -0.062, 0.040, mid - span, mid + span, 12)
    bridge = ring_sector(R + 0.004, R + 0.024, -0.050, 0.030, mid - span * 0.75, mid + span * 0.75, 10)
    return G.merge(body, bridge)


def upright() -> tuple[G.Mesh, np.ndarray, np.ndarray, np.ndarray]:
    """The hub carrier, and its upper and lower ball joints and steering arm (local)."""
    up_j = np.array([-0.120, 0.180, -0.010])
    lo_j = np.array([-0.075, -0.170, 0.005])
    arm = np.array([-0.120, 0.020, 0.150])
    spine = np.array([lo_j, [-0.105, -0.05, 0.0], [-0.115, 0.08, -0.005], up_j])
    body = G.tube(spine, np.array([0.040, 0.050, 0.046, 0.026]), 10)
    spindle = cylinder_x(0.048, -0.120, 0.046, 24)
    boss = cylinder_x(0.078, -0.130, -0.075, 24)
    steer = rod([-0.110, 0.02, 0.02], arm, 0.016, 8)
    return G.merge(body, spindle, boss, steer, ball(up_j, 0.022), ball(lo_j, 0.026)), up_j, lo_j, arm


def corner(axle: str, side: str, sign: float) -> list[Part]:
    a = AXLES[axle]
    R, z, xw = a["r"], a["z"], a["x"]
    pre = f"{axle}_{side}_"
    wheel_g, susp_g = f"wheel_{axle}_{side}", f"suspension_{axle}_{side}"

    def place(mesh, steer: bool = False):
        # Local hub frame (x outboard) → car, then to the side.
        v, f = mesh
        v = np.asarray(v, float) + np.array([xw, R, z])
        return sided((v, f), sign)

    up_mesh, up_j, lo_j, arm = upright()
    hub = np.array([xw, R, z])
    up_c, lo_c, arm_c = hub + up_j, hub + lo_j, hub + arm

    # Wishbones: an A from each ball joint to two pivots on the chassis.
    if axle == "front":
        lo_in = [(0.30, 0.16, z + 0.20), (0.30, 0.17, z - 0.22)]
        up_in = [(0.42, R + 0.16, z + 0.14), (0.42, R + 0.17, z - 0.16)]
        link_in = np.array([0.34, R + 0.02, z + 0.15])
        link_name = "tie_rod"
    else:
        lo_in = [(0.30, 0.17, z + 0.24), (0.30, 0.17, z - 0.18)]
        up_in = [(0.44, R + 0.15, z + 0.16), (0.44, R + 0.16, z - 0.14)]
        arm_c = hub + np.array([-0.110, 0.010, -0.150])
        link_in = np.array([0.34, R + 0.01, z - 0.17])
        link_name = "toe_link"

    def wishbone(outer, inner):
        bars = [rod(outer, p, 0.0145, 10) for p in inner]
        bushes = [G.transform(G.lathe([(0.0, -0.025), (0.024, -0.025), (0.024, 0.025), (0.0, 0.025)], 14,
                                      closed=False), rot=G.rot_y(math.pi / 2), move=p) for p in inner]
        return G.merge(*bars, *bushes, ball(outer, 0.02))

    # Coil-over: from the lower wishbone, near its outer end, up to the tower.
    d_lo = lo_c + 0.30 * (np.mean(lo_in, 0) - lo_c) + np.array([0, 0.035, 0])
    d_hi = np.array(a["top"]) + np.array([0, 0, z])
    t = (d_hi - d_lo) / np.linalg.norm(d_hi - d_lo)
    body_end = d_lo + t * 0.20
    damper = G.merge(
        rod(d_lo, body_end, 0.026, 16), rod(body_end, d_hi, 0.010, 10),
        rod(d_hi - t * 0.04, d_hi + t * 0.012, 0.036, 16),          # top mount
        rod(body_end - t * 0.03, body_end, 0.042, 16),              # spring seat
        helix(body_end, d_hi - t * 0.045, 0.040, 0.0065, 5.5),
    )

    parts = [
        Part(pre + "tyre", place(tyre(R, a["w"])), "tyre", wheel_g, 40),
        Part(pre + "rim", place(rim()), "rim", wheel_g, 40),
        Part(pre + "wheel_nut", place(wheel_nut()), "titanium", wheel_g, 40),
        Part(pre + "brake_disc", place(brake_disc(a["disc"])), "brake_disc", wheel_g, 40),
        Part(pre + "brake_caliper", place(brake_caliper(a["disc"], axle)), "caliper", wheel_g, 40),
        Part(pre + "upright", place(up_mesh), "metal_dark", wheel_g, 40),
        Part(pre + "lower_wishbone", sided(wishbone(lo_c, lo_in), sign), "metal", susp_g),
        Part(pre + "upper_wishbone", sided(wishbone(up_c, up_in), sign), "metal", susp_g),
        Part(pre + "damper", sided(damper, sign), "spring", susp_g, 50),
        Part(pre + link_name, sided(G.merge(rod(arm_c, link_in, 0.011, 8), ball(link_in, 0.018)), sign), "metal",
             susp_g),
    ]
    return parts


def build() -> list[Part]:
    out = []
    for axle in ("front", "rear"):
        for side, sign in SIDES:
            out += corner(axle, side, sign)
    return out
