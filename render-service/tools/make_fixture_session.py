"""Build realistic synthetic sessions and push them through the REAL ingest path.

DEV TOOL. Nothing in the product imports this and it never runs on Render.

Not a UI fixture. The bytes go parser -> compute_all -> Postgres exactly as an
uploaded .ibt does, so every screen is then exercised against the real shaping
code, the real absence machinery and the real API routes rather than against
hand-written JSON. That distinction is the whole point: the honesty rules live
in the seam between a module's payload and what a screen makes of it, and a
hand-written bundle steps over that seam.

    createdb proctordb
    DATABASE_URL=postgresql://localhost/proctordb python render-service/tools/make_fixture_session.py

The schema comes from the service's own migrations, applied first. The web
smoke test (web/e2e/) is built on this database.

Writes five sessions, chosen because they are the shapes that break different
things:

  1. twelve laps, nine of them clean, one flagged  -> the healthy case
  2. four laps, two clean                          -> a thin session
  3. two laps, NONE clean                          -> no reference lap exists,
                                                      which is what exposes a
                                                      spinner that never
                                                      resolves
  4. five laps, every complete one flagged         -> no clean lap, but laps to
                                                      open on (2026-12-17)
  5. ten laps the next day, other paces            -> the newest session, with
                                                      a session before it to
                                                      compare (corner history,
                                                      since last session)

TWO TRAPS THIS FILE EXISTS TO AVOID REPEATING. Both were hit while writing it,
and both produce a fixture that renders without complaint and proves nothing:

  * tests.synthetic.make_core_channels holds speed CONSTANT, so no corner is
    ever detected and every corner-shaped module reports insufficient_data.
  * it also uses a fixed ticks_per_lap, so every lap takes exactly the same
    time and the Analyze screen reads "0 of 12 corners costing time" with every
    delta at +0.000.

So this builds lap by lap with a per-lap tick count, and the corners alternate
left/right — which is realistic AND is what lets the fixture see a bug that is
symmetric in steering sign (see the FFB clipping fix of 2026-09-01: a
one-directional fixture could not tell the broken code from the fixed code).
"""
import sys, pathlib, numpy as np

_ROOT = pathlib.Path(__file__).resolve().parents[2]
sys.path.insert(0, str(_ROOT / "parser"))
sys.path.insert(0, str(_ROOT / "render-service"))

from tests.synthetic import DEFAULT_YAML, build_ibt, make_core_channels

R_LAT, R_LON = 33.80, -84.27          # Road-Atlanta-ish corner of the world
N_CORNERS = 6


SUSPENSION = [f"{c}{k}" for c in ("LF", "RF", "LR", "RR") for k in ("shockVel", "shockDefl", "rideHeight")]
RIG = ["SessionTime", "ThrottleRaw", "CpuUsageFG", "CpuUsageBG", "GpuUsage", "ChanLatency", "ChanQuality"]


def circuit(n_laps=12, ticks_per_lap=900, slow_lap=None, incident_lap=None,
            clean=True, seed=7, no_fix_ticks=0, stall=None, incident_every_lap=False,
            suspension=False, rig=None):
    """A lap-by-lap build, so laps can differ in LENGTH and therefore in TIME.

    make_core_channels uses a fixed ticks_per_lap, which makes every lap take
    exactly the same time — the Analyze screen then reads "0 of 12 corners
    costing time" and every delta is +0.000, which tells you nothing about
    whether the screen works. Here each lap gets its own tick count.

    Two faults the real files have, for the line check
    (web/lib/proctor/lineCheck.ts) to meet in a browser:
      no_fix_ticks  the out lap's first ticks have no position: the sim writes
                    Lat and Lon as 0 until the car has a fix, in the pits.
      stall         (lap, fraction, ticks): lap distance stops for that many
                    ticks while the car goes on, as in a spin. The lap's line
                    jumps there, and is drawn dashed across the jump.
      incident_every_lap  two incident points halfway round every lap, so
                    every complete lap is flagged and none is clean (Road
                    America's session in the real store): the Lap screen opens
                    on the two quickest complete laps (web/lib/proctor/opening.ts).
      suspension    each corner's shock velocity, deflection and ride height
                    (2026-12-18): the car sinks with speed, the nose dips under
                    braking, and the road shakes it; the shock velocity is the
                    ride height's fall, so bump reads as positive.
      rig           the rig and PC channels (2026-12-18), for the Rig page's
                    health rows: "offline" or "online". Both carry the sim's
                    clock with three ticks dropped on lap 3, a throttle that
                    tops out at 96.2% with one one-tick drop on lap 5, and CPU
                    and GPU load, the GPU flat out where the frame rate dips.
                    "offline" has latency reading zero (no server); "online"
                    has a 38 ms link with one spike on lap 6, and the file's
                    max-force setting.
    """
    base = make_core_channels(n_laps=2, ticks_per_lap=ticks_per_lap)
    keys = (list(base.keys()) + (SUSPENSION if suspension else []) + (RIG if rig else [])
            + (["SteeringWheelMaxForceNm"] if rig == "online" else []))
    clock = 0.0
    per_lap = {k: [] for k in keys}

    rng = np.random.default_rng(seed)
    for L in range(n_laps):
        # Lap 0 is the out lap; the last lap is deliberately partial.
        pace = 1.0 + 0.028 * rng.random() + (0.06 if L == 0 else 0.0)
        if slow_lap is not None and L == slow_lap:
            pace += 0.22                       # a scruffy lap, clearly slower
        m = int(round(ticks_per_lap * pace))
        if L == n_laps - 1:
            m = int(m * 0.4)                   # partial
        t = np.arange(m)
        d = t / (ticks_per_lap * pace)          # 0..1 round the lap
        tau = 2 * np.pi * d
        reported = d.copy()                     # what LapDistPct says
        if stall is not None and L == stall[0]:
            s0 = int(m * stall[1])
            reported[s0:s0 + stall[2]] = d[s0]
        turn = np.sin(N_CORNERS * tau)
        cp = np.abs(turn)
        speed = (62.0 - 26.0 * cp ** 1.4) / pace
        if L == 0:
            speed[:10] = 0.0
        if not clean:
            speed[t > m * 0.5] *= 0.25

        on = speed > 0.001
        decel = np.gradient(speed)
        steer = 0.62 * turn * cp
        lat = steer * speed * 0.62
        brake = np.clip(-decel * 6.0, 0, 1) * on
        brake_raw = brake.copy()
        if L == 0:
            brake[:10] = 1.0
            brake_raw[:10] = 0.0
        rx = 900.0 + 260.0 * np.sin(3 * tau)
        stops = np.clip(np.clip(lat / 9.0, -1.4, 1.4), -1.0, 1.0)

        vals = {
            "Lap": np.full(m, float(L)),
            "LapDistPct": np.clip(reported, 0, 0.9999),
            "Speed": speed,
            "Throttle": np.clip(decel * 6.0 + 0.35, 0, 1) * on,
            "Brake": brake,
            "BrakeRaw": brake_raw,
            "SteeringWheelAngle": steer,
            "Gear": np.clip(np.round(speed / 13.0), 1, 6).astype(float),
            "RPM": 3200 + (speed / 62.0) * 4600,
            "LatAccel": lat,
            "LongAccel": decel * 55.0,
            "VertAccel": -(9.81 + 5.5 * (speed / 62.0) ** 2),
            "YawRate": lat / np.clip(speed, 1, None),
            "Yaw": np.cumsum(lat / np.clip(speed, 1, None)) * 0.016,
            "VelocityX": speed,
            "VelocityY": speed * 0.052 * turn * cp,
            "Lat": R_LAT + (700.0 * np.sin(tau) + 150.0 * np.sin(2 * tau)) / 111320.0,
            "Lon": R_LON + (rx * np.cos(tau)) / (111320.0 * np.cos(np.radians(R_LAT))),
            "Alt": 300.0 + 32.0 * np.sin(tau) + 9.0 * np.sin(4 * tau),
            "FuelLevel": np.full(m, 78.0 - 3.9 * L),
            "LFspeed": np.where(brake_raw > 0.55, speed * 0.42, speed),
            "RFspeed": speed.copy(),
            "LRspeed": speed.copy(),
            "RRspeed": np.where(np.clip(decel * 6.0 + 0.35, 0, 1) * on > 0.85, speed * 1.16, speed),
            "BrakeABSactive": (brake_raw > 0.7).astype(float),
            "BrakeABScutPct": np.where(brake_raw > 0.7, 12.0, 0.0),
            "dcBrakeBias": np.full(m, 50.8 if L < n_laps // 2 else 52.0),
            "ShiftIndicatorPct": np.zeros(m),
            "ShiftGrindRPM": np.zeros(m),
            "SteeringWheelPctTorqueSignStops": stops,
            "SteeringWheelPctTorque": np.abs(stops),
            "SteeringWheelTorque": np.sign(steer) * np.where(np.abs(steer) > 0.40, 6.5,
                                                             2.0 + 18.0 * np.abs(steer)),
            "LFtempL": np.full(m, 78.0) + 6 * cp + L * 0.4,
            "LFtempM": np.full(m, 86.0) + 6 * cp + L * 0.4,
            "LFtempR": np.full(m, 94.0) + 6 * cp + L * 0.4,
            "PlayerCarMyIncidentCount": (
                2.0 * L + 2.0 * (t >= m // 2) if incident_every_lap
                else np.full(m, 4.0 if (incident_lap is not None and L > incident_lap) else 0.0)
            ),
            "SessionNum": np.zeros(m),
            "OnPitRoad": (np.arange(m) < 10) & (L == 0),
            "FrameRate": np.where(np.arange(m) % 2200 < 24, 52.0, 141.0),
            "PlayerTrackSurface": np.where((np.arange(m) < 10) & (L == 0), 1.0, 3.0),
            "PlayerTrackSurfaceMaterial": np.full(m, 1.0),
        }
        if suspension:
            for k, c in enumerate(("LF", "RF", "LR", "RR")):
                front = c[1] == "F"
                ride = (
                    (0.058 if front else 0.072)
                    - (0.012 if front else 0.016) * (speed / 62.0) ** 2
                    - (0.005 * brake if front else -0.002 * brake)
                    + 0.0015 * np.sin(t * (0.9 + 0.13 * k)) + 0.0006 * rng.standard_normal(m)
                )
                vals[f"{c}rideHeight"] = ride
                vals[f"{c}shockVel"] = -np.gradient(ride) * 60.0
                vals[f"{c}shockDefl"] = 0.050 - (ride - 0.060)
        if rig:
            st = clock + t / 60.0
            if L == 3:
                st[400:] += 3 / 60.0           # three ticks the PC did not write
            vals["SessionTime"] = st
            thr = np.minimum(vals["Throttle"], 0.962)
            if L == 5:
                # one tick dropping out of a held throttle and straight back:
                # a sensor or its cable, not a foot
                flat = np.flatnonzero((thr[:-2] >= 0.962) & (thr[1:-1] >= 0.962) & (thr[2:] >= 0.962)) + 1
                flat = flat[flat > 100]
                if flat.size:
                    thr[flat[0]] = 0.5
            vals["ThrottleRaw"] = thr
            dip = vals["FrameRate"] < 100
            vals["GpuUsage"] = np.where(dip, 0.99, 0.72 + 0.04 * rng.standard_normal(m)).clip(0, 1)
            vals["CpuUsageFG"] = (0.46 + 0.03 * rng.standard_normal(m)).clip(0, 1)
            vals["CpuUsageBG"] = (0.12 + 0.02 * rng.standard_normal(m)).clip(0, 1)
            if rig == "online":
                lat_s = 0.038 + 0.002 * rng.standard_normal(m)
                if L == 6:
                    lat_s[300:340] = 0.21
                vals["ChanLatency"] = lat_s
                vals["ChanQuality"] = np.full(m, 0.98)
                vals["SteeringWheelMaxForceNm"] = np.full(m, 18.0)
            else:
                vals["ChanLatency"] = np.zeros(m)
                vals["ChanQuality"] = np.zeros(m)
        clock += m / 60.0
        if L == 0 and no_fix_ticks:
            vals["Lat"][:no_fix_ticks] = 0.0
            vals["Lon"][:no_fix_ticks] = 0.0
        # a worn brake sensor bleeding on the straights
        br = vals["BrakeRaw"].copy()
        straight = (vals["Throttle"] > 0.9) & (br < 0.05)
        si = np.where(straight)[0][::37]
        br[si] = 0.004
        vals["BrakeRaw"] = br

        for k in keys:
            if k in vals:
                per_lap[k].append(np.asarray(vals[k], dtype=float))
            else:
                # anything the synthetic carries that this builder does not name
                per_lap[k].append(np.full(m, float(np.asarray(base[k]).ravel()[0])))

    return {k: np.concatenate(v) for k, v in per_lap.items()}


def with_setup(wing: str, bias: str, pressure: str, setup_name: str) -> str:
    """The file's session info with iRacing's sector split points and a car
    setup in it (2026-12-18), in the shape the sim writes them, so the Laps
    panel's sectors and the Car setup panel read real module output. The
    readings the sim adds after running (LastHotPressure, TreadRemaining) are
    there too, as in a real file, to be left out."""
    driver = (
        " DriverCarRedLine: 9000.000\n"
        f" DriverSetupName: {setup_name}\n"
        " DriverSetupIsModified: 0\n"
    )
    extra = (
        "SplitTimeInfo:\n"
        " Sectors:\n"
        " - SectorNum: 0\n   SectorStartPct: 0.000000\n"
        " - SectorNum: 1\n   SectorStartPct: 0.331207\n"
        " - SectorNum: 2\n   SectorStartPct: 0.684512\n"
        "CarSetup:\n"
        " UpdateCount: 2\n"
        " TiresAero:\n"
        "  LeftFront:\n"
        f"   StartingPressure: {pressure}\n"
        "   LastHotPressure: 171 kPa\n"
        "   TreadRemaining: 99%, 98%, 98%\n"
        "  AeroSettings:\n"
        f"   RearWingAngle: {wing}\n"
        " Chassis:\n"
        "  Front:\n"
        "   ArbBlades: 3\n"
        "   ToeIn: -1.0 mm\n"
        "  InCarDials:\n"
        f"   BrakePressureBias: {bias}\n"
        "   AbsSetting: 5 (ABS)\n"
    )
    text = DEFAULT_YAML.replace(" DriverCarRedLine: 9000.000\n", driver)
    return text.replace("...\n", extra + "...\n")


def main():
    from app.ingest import process_file
    from app.db import apply_migrations, connect

    # The schema the service itself would boot with, so the tool needs only an
    # empty database (it is idempotent, as on Render).
    apply_migrations()
    conn = connect()
    # Sessions 1 and 5 carry sector points and a setup; 5's setup differs from
    # 1's in two settings, which the Car setup panel marks. The others carry
    # neither, which is the "the file carries no setup" path.
    setups = {
        "19-04-11": with_setup("7.5 deg", "52.0%", "152 kPa", "race v2.sto"),
        "18-30-00": with_setup("8.0 deg", "51.2%", "152 kPa", "race v3.sto"),
    }
    for filename, kwargs in [
        ("porsche992rgt3_roadatlanta full 2026-08-30 19-04-11.ibt",
         dict(n_laps=12, slow_lap=7, incident_lap=9, clean=True, suspension=True, rig="offline")),
        ("porsche992rgt3_roadatlanta full 2026-08-30 20-11-02.ibt",
         dict(n_laps=4, slow_lap=None, incident_lap=None, clean=False)),
        ("porsche992rgt3_roadatlanta full 2026-08-30 21-40-00.ibt",
         dict(n_laps=2, slow_lap=None, incident_lap=0, clean=False)),
        # Every complete lap flagged: no clean lap, but laps to look at.
        ("porsche992rgt3_roadatlanta full 2026-08-30 22-15-00.ibt",
         dict(n_laps=5, slow_lap=None, incident_lap=None, clean=True, seed=5,
              incident_every_lap=True)),
        # The next day, same car and layout, other paces: the newest session,
        # so the app opens on it, and session 1 is the one before it with
        # clean laps — what Corner history and Since last session read.
        ("porsche992rgt3_roadatlanta full 2026-08-31 18-30-00.ibt",
         dict(n_laps=10, slow_lap=4, incident_lap=None, clean=True, seed=11,
              no_fix_ticks=10, stall=(2, 0.3, 6), suspension=True, rig="online")),
    ]:
        stamp = filename[-12:-4]
        data = build_ibt(circuit(**kwargs), yaml_text=setups.get(stamp, DEFAULT_YAML),
                         var_types={"SessionTime": 5})
        row = conn.execute(
            "INSERT INTO ingest_files (user_id, filename, sha256) VALUES (%s,%s,%s) RETURNING id",
            ("caden", filename, filename),
        ).fetchone()
        process_file(row[0], filename, data, "caden")
        st = conn.execute("SELECT status, error_detail FROM ingest_files WHERE id=%s",
                          (row[0],)).fetchone()
        print(f"{filename[:52]:52s} -> {st[0]}  {st[1] or ''}")

    for r in conn.execute(
        "SELECT s.id, s.track_name, count(l.id) FROM sessions s "
        "LEFT JOIN laps l ON l.session_id=s.id GROUP BY s.id, s.track_name ORDER BY s.id"
    ).fetchall():
        print("session", r)
    print("metric keys:", [r[0] for r in conn.execute(
        "SELECT DISTINCT metric_key FROM session_metrics ORDER BY 1").fetchall()])


if __name__ == "__main__":
    main()
