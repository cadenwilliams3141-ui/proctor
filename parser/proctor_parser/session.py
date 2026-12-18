"""Parser output contract: bytes in → ParsedSession list out.

This is the hub. Pure function: no DB, no HTTP. The Render service calls
parse_ibt() and handles persistence. Analysis modules receive these objects
and must not reach back into the binary.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from datetime import datetime

import numpy as np

from proctor_parser.ibt import IbtFile
from proctor_parser.laps import (
    GRID_POINTS,
    anomalous_by_profile,
    contiguous_runs,
    grid_clock,
    grid_surface,
    grid_wheels,
    line_to_line,
    resample_to_grid,
)
from proctor_parser.meta import parse_yaml_meta

# Contract key -> .ibt channel name for the per-tick raw arrays (5.4).
RAW_CHANNEL_MAP = {
    "dist": "LapDistPct",
    "speed": "Speed",
    "throttle": "Throttle",
    "brake": "Brake",
    "brake_raw": "BrakeRaw",
    "steer": "SteeringWheelAngle",
    "gear": "Gear",
    "rpm": "RPM",
    "lat_accel": "LatAccel",
    "long_accel": "LongAccel",
    "vert_accel": "VertAccel",
    "yaw_rate": "YawRate",
    # Heading and velocity in the car's own frame. These are core channels
    # (every file is rejected without them) that v1 validated and then threw
    # away. vel_x/vel_y are what make chassis slip angle a MEASUREMENT --
    # atan2(vel_y, vel_x) is the angle between where the car points and where
    # it is actually going -- rather than something fitted from a model.
    "yaw": "Yaw",
    "vel_x": "VelocityX",
    "vel_y": "VelocityY",
    "lat_gps": "Lat",
    "lon_gps": "Lon",
    # Elevation, for the road grade under the car. LongAccel carries the
    # component of gravity along a slope, so braking g at an elevation-changing
    # circuit is wrong by g*sin(theta) until this is subtracted.
    "alt": "Alt",
    "lf_speed": "LFspeed",
    "rf_speed": "RFspeed",
    "lr_speed": "LRspeed",
    "rr_speed": "RRspeed",
    "abs_active": "BrakeABSactive",
    "abs_cut": "BrakeABScutPct",
    "ffb_stops": "SteeringWheelPctTorqueSignStops",
    "ffb_pct": "SteeringWheelPctTorque",
    # Absolute self-aligning torque at the column, in Nm. ffb_pct is the same
    # force normalised to the rig's own range and so cannot be compared across
    # sessions or settings; this one can, and it is the physical quantity the
    # front tires actually send back to the driver's hands.
    "steer_torque": "SteeringWheelTorque",
    "fuel": "FuelLevel",
    "lf_temp_l": "LFtempL",
    "lf_temp_m": "LFtempM",
    "lf_temp_r": "LFtempR",
    "brake_bias": "dcBrakeBias",
    "frame_rate": "FrameRate",
}

# Raw keys that also get resampled onto the fixed distance grid (5.4).
GRID_CHANNELS = (
    "speed", "throttle", "brake", "brake_raw", "steer", "gear", "rpm",
    "lat_accel", "long_accel", "lat_gps", "lon_gps", "abs_active",
)

# Channels that are read WHEN PRESENT and simply absent when not.
#
# These are deliberately not in CORE_CHANNELS. A core channel missing fails the
# whole file with MissingChannelsError, which is right for Speed and wrong for
# these: they have been in iRacing telemetry for years, but a file recorded by
# an older build, or a future one that renames them, should still parse into
# every other module rather than being rejected outright.
#
# A module that wants one checks `if "track_surface" in lap.raw` and reports
# itself unavailable otherwise. Absent stays absent — it never becomes a zero,
# which for `track_surface` would read as OffTrack for the entire session.
OPTIONAL_CHANNEL_MAP = {
    # irsdk_TrkLoc: -1 NotInWorld, 0 OffTrack, 1 InPitStall, 2 AproachingPits,
    # 3 OnTrack. The sim's own answer to "was the car on the racing surface",
    # which is the one thing a .ibt can say about where the track ENDS.
    "track_surface": "PlayerTrackSurface",
    # irsdk_TrkSurf: 1-4 asphalt, 5-6 concrete, 9-10 paint, 11-14 rumble
    # (kerbs), 15-18 grass, 19-22 dirt, 23 sand, 24-25 gravel, and so on.
    "track_surface_material": "PlayerTrackSurfaceMaterial",
    # The suspension, per corner (2026-12-18, the Analysis page). iRacing
    # writes these to disk telemetry for most cars; a car without them (or a
    # file without them) simply has no damper or ride-height reading.
    # Deflection and ride height in metres, shock velocity in m/s, each signed
    # as the sim signs it: the suspension module works out which way is bump
    # from the file itself rather than assuming.
    "lf_shock_defl": "LFshockDefl",
    "rf_shock_defl": "RFshockDefl",
    "lr_shock_defl": "LRshockDefl",
    "rr_shock_defl": "RRshockDefl",
    "lf_shock_vel": "LFshockVel",
    "rf_shock_vel": "RFshockVel",
    "lr_shock_vel": "LRshockVel",
    "rr_shock_vel": "RRshockVel",
    "lf_ride": "LFrideHeight",
    "rf_ride": "RFrideHeight",
    "lr_ride": "LRrideHeight",
    "rr_ride": "RRrideHeight",
    # Rig and PC health (2026-12-18, the Rig page; analysis/rig_health.py).
    # None is promised in a disk file, so each is present-or-absent and a
    # reading that needs one says the file lacks it. SessionTime shows gaps in
    # the record; ThrottleRaw is the pedal before the car's own blips and cuts;
    # the load and latency channels are iRacing's own measures of the PC and
    # the server link (an offline session reads zero latency: missing, not
    # zero); SteeringWheelMaxForceNm is the driver's force-feedback setting.
    "session_time": "SessionTime",
    "throttle_raw": "ThrottleRaw",
    "cpu_fg": "CpuUsageFG",
    "cpu_bg": "CpuUsageBG",
    "gpu": "GpuUsage",
    "net_latency": "ChanLatency",
    "net_avg_latency": "ChanAvgLatency",
    "net_quality": "ChanQuality",
    "ffb_max_nm": "SteeringWheelMaxForceNm",
}


class MissingChannelsError(ValueError):
    """Core channels absent from the file. Missing ≠ zero: fail loudly."""

    def __init__(self, missing: list[str]):
        self.missing = missing
        super().__init__(f"core channels missing from file: {missing}")


@dataclass
class SessionMeta:
    track_name: str | None
    car_name: str | None
    session_type: str | None
    session_num: int
    track_length_km: float | None
    car_redline_rpm: float | None
    tick_rate: int
    recorded_at: datetime | None
    wear_masked: bool
    # Identity, from the file's YAML. None when the file does not say.
    # Keys per-layout assets (track edges, corner names) and decides whether a
    # reference lap is the same car on the same layout.
    track_id: int | None = None
    track_config: str | None = None
    track_code: str | None = None
    car_id: int | None = None
    car_path: str | None = None
    driver_name: str | None = None
    # The car's shift lights, from the file: where they ask for the shift and
    # where they flash. None when the file gives no figure (or 0).
    car_shift_light_rpm: float | None = None
    car_shift_blink_rpm: float | None = None
    driver_user_id: int | None = None
    # From the file's YAML (meta.YamlMeta): iRacing's sector split points, and
    # the car's setup as the file last recorded it. Empty / None: not there.
    sector_starts: list[float] = field(default_factory=list)
    car_setup: dict | None = None
    setup_name: str | None = None
    setup_modified: bool | None = None


@dataclass
class ParsedLap:
    lap_number: int
    lap_time_s: float | None
    is_valid: bool
    is_out_lap: bool
    incident_delta: int
    is_anomalous: bool
    raw: dict[str, np.ndarray]   # per-tick arrays, all equal length
    grid: dict[str, np.ndarray]  # fixed GRID_POINTS-length arrays
    # lap_time_s runs from line to line, read between ticks (laps.line_to_line).
    # False: the line was not found at both ends (an out lap from the pits, a
    # reset), and lap_time_s counts the lap counter's ticks, good to one tick.
    timed_at_line: bool = False


@dataclass
class ParsedSession:
    meta: SessionMeta
    laps: list[ParsedLap]


def parse_ibt(data: bytes | IbtFile, recorded_at: datetime | None = None) -> list[ParsedSession]:
    """Parse an .ibt file into one ParsedSession per SessionNum run.

    Raises MissingChannelsError if any of the 42 core channels is absent,
    IbtFormatError if the binary layout is invalid.
    """
    ibt = data if isinstance(data, IbtFile) else IbtFile(data)

    missing = ibt.missing_core_channels()
    if missing:
        raise MissingChannelsError(missing)

    ymeta = parse_yaml_meta(ibt.session_yaml())

    raw_full = {key: ibt.channel(ch) for key, ch in RAW_CHANNEL_MAP.items()}
    # Present-or-absent, never substituted. See OPTIONAL_CHANNEL_MAP.
    for key, ch in OPTIONAL_CHANNEL_MAP.items():
        if ibt.has_channel(ch):
            raw_full[key] = ibt.channel(ch)
    lap_ch = ibt.channel("Lap").astype(np.int64)
    session_num_ch = ibt.channel("SessionNum").astype(np.int64)
    on_pit = ibt.channel("OnPitRoad").astype(bool)
    incidents = ibt.channel("PlayerCarMyIncidentCount").astype(np.int64)
    lf_wear = ibt.channel("LFwearM").astype(np.float64)

    # Tire wear frozen for the whole file (official races): detect, record,
    # don't fight it. Modules skip wear analysis when true.
    wear_masked = bool(np.nanstd(lf_wear) == 0.0)

    tick_rate = ibt.header.tick_rate
    sessions: list[ParsedSession] = []

    for session_num, s_start, s_end in contiguous_runs(session_num_ch):
        lap_runs = contiguous_runs(lap_ch[s_start:s_end])
        parsed_laps: list[ParsedLap] = []
        # iRacing's lap counter repeats after resets/tows (0,1,2,0,1,…).
        # lap_number must be unique per session — for modules keying dicts by
        # it and for the DB constraint — so reused numbers are remapped to
        # max_used+1, preserving chronological order.
        used_numbers: set[int] = set()

        for run_idx, (lap_number, l_start, l_end) in enumerate(lap_runs):
            if lap_number in used_numbers:
                lap_number = max(used_numbers) + 1
            used_numbers.add(lap_number)
            a, b = s_start + l_start, s_start + l_end
            n_ticks = b - a

            is_first = run_idx == 0
            is_last = run_idx == len(lap_runs) - 1
            touches_pit = bool(on_pit[a:b].any())
            is_out_lap = is_first or touches_pit
            # Final run has no closing lap-increment, so it is partial.
            is_partial = is_last

            # A valid lap must actually cover the track and last a plausible
            # time — real files contain 1-tick lap runs from resets/tows.
            dist_slice = raw_full["dist"][a:b]
            covers_track = bool(
                float(dist_slice.min()) < 0.05 and float(dist_slice.max()) > 0.95
            )
            plausible_duration = n_ticks >= tick_rate * 10
            is_valid = (
                not (is_out_lap or is_partial)
                and covers_track
                and plausible_duration
            )

            # Timed from line to line, between ticks, where the line can be
            # found at both ends (laps.line_to_line); otherwise by counting
            # the lap counter's ticks, which is good to one tick.
            at_line = (
                line_to_line(raw_full["dist"], a, b, s_start, s_end, tick_rate)
                if tick_rate and not is_partial
                else None
            )
            # Partial laps have no closing boundary, so no honest time exists.
            if is_partial or not tick_rate:
                lap_time_s = None
            elif at_line is not None:
                lap_time_s = at_line[0] / tick_rate
            else:
                lap_time_s = n_ticks / tick_rate
            incident_delta = int(incidents[b - 1] - incidents[a])

            raw = {key: arr[a:b] for key, arr in raw_full.items()}
            grid = resample_to_grid(
                raw["dist"],
                {key: raw[key].astype(np.float64) for key in GRID_CHANNELS},
            )
            # Wheel slip per axle and, where the file has it, ride height
            # (laps.grid_wheels): each slice's most telling value.
            grid.update(grid_wheels(raw["dist"], raw))
            if "track_surface" in raw:
                # What was under the middle of the car at each grid point
                # (laps.grid_surface). Absent with the channel: never a zero.
                grid["surface"] = grid_surface(
                    raw["dist"], raw["track_surface"], raw.get("track_surface_material")
                )
            if tick_rate:
                # The lap's own clock at each grid point (laps.grid_clock), read
                # over the lap as the line bounds it when the line was found,
                # so grid point 0 and the last one are timed between ticks too
                # and coming round to grid point 0 again takes lap_time_s.
                clock_dist = at_line[1] if at_line is not None else raw["dist"]
                grid["elapsed_s"] = grid_clock(clock_dist, tick_rate)

            parsed_laps.append(ParsedLap(
                lap_number=lap_number,
                lap_time_s=lap_time_s,
                is_valid=is_valid,
                is_out_lap=is_out_lap,
                incident_delta=incident_delta,
                is_anomalous=incident_delta > 0,  # profile pass may add more below
                raw=raw,
                grid=grid,
                timed_at_line=at_line is not None,
            ))

        profile_flagged = anomalous_by_profile({
            lap.lap_number: lap.grid["speed"] for lap in parsed_laps if lap.is_valid
        })
        for lap in parsed_laps:
            if lap.lap_number in profile_flagged:
                lap.is_anomalous = True

        sessions.append(ParsedSession(
            meta=SessionMeta(
                track_name=ymeta.track_name,
                car_name=ymeta.car_name,
                session_type=ymeta.session_types.get(session_num) or ymeta.event_type,
                session_num=session_num,
                track_length_km=ymeta.track_length_km,
                car_redline_rpm=ymeta.car_redline_rpm,
                car_shift_light_rpm=ymeta.car_shift_light_rpm or None,
                car_shift_blink_rpm=ymeta.car_shift_blink_rpm or None,
                tick_rate=tick_rate,
                recorded_at=recorded_at,
                wear_masked=wear_masked,
                track_id=ymeta.track_id,
                track_config=ymeta.track_config,
                track_code=ymeta.track_code,
                car_id=ymeta.car_id,
                car_path=ymeta.car_path,
                driver_name=ymeta.driver_name,
                driver_user_id=ymeta.driver_user_id,
                sector_starts=list(ymeta.sector_starts),
                car_setup=ymeta.car_setup,
                setup_name=ymeta.setup_name,
                setup_modified=ymeta.setup_modified,
            ),
            laps=parsed_laps,
        ))

    return sessions
