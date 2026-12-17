"""Structural tests on synthetic .ibt files — no real telemetry required."""

import numpy as np
import pytest

from proctor_parser import (
    GRID_POINTS,
    IbtFile,
    IbtFormatError,
    MissingChannelsError,
    moving_mask,
    parse_ibt,
)
from tests.synthetic import build_ibt, make_core_channels


def test_header_and_record_count():
    ch = make_core_channels()
    ibt = IbtFile(build_ibt(ch))
    assert ibt.header.num_vars == 42
    assert ibt.header.tick_rate == 60
    assert ibt.record_count == len(ch["Speed"])


def test_by_name_lookup_survives_reordering():
    ch = make_core_channels()
    order_a = list(ch)
    order_b = list(reversed(order_a))
    ibt_a = IbtFile(build_ibt(ch, channel_order=order_a))
    ibt_b = IbtFile(build_ibt(ch, channel_order=order_b))
    assert ibt_a.channels["Speed"].offset != ibt_b.channels["Speed"].offset
    np.testing.assert_array_equal(ibt_a.channel("Speed"), ibt_b.channel("Speed"))
    np.testing.assert_array_equal(ibt_a.channel("dcBrakeBias"), ibt_b.channel("dcBrakeBias"))


def test_truncated_file_fails_cleanly():
    data = build_ibt(make_core_channels())
    with pytest.raises(IbtFormatError):
        IbtFile(data[:100])
    with pytest.raises(IbtFormatError):
        IbtFile(b"\x00" * 200)


def test_missing_core_channel_raises_with_names():
    ch = make_core_channels()
    del ch["dcBrakeBias"]
    order = [c for c in ch]
    data = build_ibt(ch, channel_order=order)
    with pytest.raises(MissingChannelsError) as exc:
        parse_ibt(data)
    assert "dcBrakeBias" in exc.value.missing


def test_lap_flags_and_times():
    sessions = parse_ibt(build_ibt(make_core_channels()))
    assert len(sessions) == 1
    laps = sessions[0].laps
    assert len(laps) == 7

    out_lap = laps[0]
    assert out_lap.is_out_lap and not out_lap.is_valid

    partial = laps[-1]
    assert not partial.is_valid and partial.lap_time_s is None

    for lap in laps[1:-1]:
        assert lap.is_valid
        assert lap.lap_time_s == pytest.approx(12.0)  # 720 ticks @ 60 Hz


def test_anomaly_flags():
    sessions = parse_ibt(build_ibt(make_core_channels(slow_lap=3, incident_lap=5)))
    by_num = {lap.lap_number: lap for lap in sessions[0].laps}
    assert by_num[3].is_anomalous          # speed-profile outlier
    assert by_num[5].incident_delta == 4   # counter stepped mid-lap
    assert by_num[5].is_anomalous          # incident-flagged
    assert not by_num[2].is_anomalous


def test_wear_masked_detection():
    frozen = parse_ibt(build_ibt(make_core_channels(wear_varies=False)))
    live = parse_ibt(build_ibt(make_core_channels(wear_varies=True)))
    assert frozen[0].meta.wear_masked is True
    assert live[0].meta.wear_masked is False


def test_stationary_auto_brake_guard():
    ch = make_core_channels()
    ibt = IbtFile(build_ibt(ch))
    speed = ibt.channel("Speed")
    brake = ibt.channel("Brake")
    brake_raw = ibt.channel("BrakeRaw")

    stationary = ~moving_mask(speed)
    # The trap exists in the data: stopped ticks show full Brake, zero BrakeRaw.
    assert np.all(brake[stationary][:10] == 1.0)
    assert np.all(brake_raw[stationary][:10] == 0.0)
    # With the guard applied there is no Brake-vs-BrakeRaw divergence.
    moving = moving_mask(speed)
    assert np.max(np.abs(brake[moving] - brake_raw[moving])) < 1e-6


def test_session_num_split():
    data = build_ibt(make_core_channels(session_break_at_lap=4, incident_lap=None))
    sessions = parse_ibt(data)
    assert [s.meta.session_num for s in sessions] == [0, 1]
    assert sessions[0].meta.session_type == "Testing"
    assert sessions[1].meta.session_type == "Race"
    assert len(sessions[0].laps) == 4
    assert len(sessions[1].laps) == 3


def test_yaml_meta():
    sessions = parse_ibt(build_ibt(make_core_channels()))
    meta = sessions[0].meta
    assert meta.track_name == "Testland"
    assert meta.car_name == "Test Car GT3"
    assert meta.track_length_km == pytest.approx(4.0)
    assert meta.car_redline_rpm == pytest.approx(9000.0)


def test_grid_shape_and_monotonicity():
    sessions = parse_ibt(build_ibt(make_core_channels()))
    lap = sessions[0].laps[2]
    for key, arr in lap.grid.items():
        assert len(arr) == GRID_POINTS, key
    assert np.all(np.diff(lap.grid["grid_pct"]) > 0)
    raw_len = len(lap.raw["speed"])
    assert all(len(v) == raw_len for v in lap.raw.values())


def test_grid_clock_is_the_laps_own_time_at_each_grid_point():
    """When the car crossed each grid point, read between ticks.

    This lap's second half took twice as long as its first. The lap's own
    ticks say so directly; integrating 1/speed over an evenly spaced grid
    only knows the speeds, and assumes the path between grid points was the
    same length on every lap.
    """
    from proctor_parser.laps import grid_clock

    first = 0.0002 + np.arange(300) * (0.5 / 300)    # 300 ticks for 0..0.5
    second = 0.5002 + np.arange(600) * (0.5 / 600)   # 600 ticks for 0.5..1
    clock = grid_clock(np.concatenate([first, second]), 60)

    assert len(clock) == GRID_POINTS
    assert clock[0] == 0.0                      # counted from grid point 0
    assert np.all(np.diff(clock) > 0)
    assert clock[250] == pytest.approx(2.5, abs=1e-6)    # a quarter lap in 2.5 s
    assert clock[500] == pytest.approx(5.003, abs=1e-6)  # between ticks 300 and 301
    assert clock[750] == pytest.approx(10.003, abs=1e-6) # the next quarter took 5 s
    assert clock[-1] < 900 / 60


def test_every_lap_carries_its_clock_on_the_grid():
    session = parse_ibt(build_ibt(make_core_channels()))[0]
    for lap in session.laps:
        clock = lap.grid["elapsed_s"]
        assert len(clock) == GRID_POINTS
        assert clock[0] == 0.0
        assert np.all(np.diff(clock) >= 0)
        if lap.is_valid:
            # Its last grid point is one cell short of the line.
            assert 0.98 * lap.lap_time_s < clock[-1] < lap.lap_time_s


def test_repeated_lap_numbers_are_remapped_unique():
    ch = make_core_channels(n_laps=6, incident_lap=None, slow_lap=None)
    n = len(ch["Lap"])
    ch["Lap"] = ch["Lap"] % 3  # reset/tow pattern: 0,1,2,0,1,2
    sessions = parse_ibt(build_ibt(ch))
    numbers = [lap.lap_number for lap in sessions[0].laps]
    assert len(numbers) == 6
    assert len(set(numbers)) == 6, f"lap numbers must be unique, got {numbers}"
    assert numbers == sorted(numbers)  # chronological order preserved


# --- identity and position precision (2026-12-11) ---------------------------

def test_yaml_identity_comes_from_the_recorded_car():
    # The pace car sits at CarIdx 0; the recorded car is CarIdx 1. Identity
    # must come from the recorded car's own entry, never the first in the list.
    meta = parse_ibt(build_ibt(make_core_channels()))[0].meta
    assert meta.track_id == 412
    assert meta.track_config == "Grand Prix"
    assert meta.track_code == "testland grandprix"
    assert meta.car_id == 169
    assert meta.car_path == "testcargt3"
    assert meta.driver_name == "Test Driver"
    assert meta.driver_user_id == 765432


def test_yaml_identity_regex_fallback_picks_the_recorded_car():
    from proctor_parser.meta import parse_yaml_meta
    from tests.synthetic import DEFAULT_YAML

    # A value PyYAML refuses forces every field down the regex path.
    broken = DEFAULT_YAML.replace("EventType: Test", 'EventType: "unclosed')
    meta = parse_yaml_meta(broken)
    assert meta.track_id == 412
    assert meta.track_config == "Grand Prix"
    assert meta.driver_name == "Test Driver"
    assert meta.car_path == "testcargt3"
    assert meta.car_id == 169


def test_yaml_identity_absent_stays_none():
    from proctor_parser.meta import parse_yaml_meta

    meta = parse_yaml_meta(
        "---\nWeekendInfo:\n TrackDisplayName: Nowhere\n TrackConfigName: \n TrackCity: Elsewhere\n...\n"
    )
    assert meta.track_name == "Nowhere"
    assert meta.track_id is None
    assert meta.track_config is None  # blank is missing, not ""
    assert meta.driver_name is None
    assert meta.car_id is None


def test_grid_keeps_position_precision():
    # A 1 cm sideways wobble on a file that stores Lat/Lon as doubles must
    # survive the resample to the grid. As float32 it would vanish: near 33
    # degrees a float32 can only step 0.42 m.
    ch = make_core_channels(slow_lap=None, incident_lap=None)
    dist = ch["LapDistPct"]
    wobble_deg = 0.01 / 111320.0 * np.sin(dist * 40 * np.pi)
    ch["Lat"] = 33.0 + dist * 0.01 + wobble_deg
    data = build_ibt(ch, var_types={"Lat": 5, "Lon": 5})
    lap = parse_ibt(data)[0].laps[2]
    assert lap.grid["lat_gps"].dtype == np.float64
    assert lap.grid["lon_gps"].dtype == np.float64
    assert lap.grid["speed"].dtype == np.float32
    expected = 33.0 + lap.grid["grid_pct"].astype(np.float64) * 0.01 + (
        0.01 / 111320.0 * np.sin(lap.grid["grid_pct"].astype(np.float64) * 40 * np.pi)
    )
    err_m = np.abs(lap.grid["lat_gps"] - expected) * 111320.0
    # Grid points past the last recorded tick hold the edge value by design.
    driven = lap.grid["grid_pct"] <= lap.raw["dist"].max()
    assert float(np.max(err_m[driven])) < 0.002


def test_grid_positions_skip_ticks_with_no_fix():
    # The sim writes Lat/Lon as 0 until the car has a fix. Blended into the
    # first real position they drew a straight line in from the Gulf of
    # Guinea; read only where there is a fix, the grid holds the first one.
    from proctor_parser.laps import position_fix, resample_to_grid

    dist = np.linspace(0.0, 0.999, 600)
    lat = 33.0 + dist * 0.01
    lon = -84.0 + dist * 0.01
    lat[:120] = 0.0
    lon[:120] = 0.0
    lat[300] = np.nan
    assert int(position_fix(lat, lon).sum()) == 479
    grid = resample_to_grid(dist, {"lat_gps": lat, "lon_gps": lon, "speed": np.full(600, 30.0)})
    first = 33.0 + dist[120] * 0.01
    assert np.all(np.isfinite(grid["lat_gps"]))
    assert float(grid["lat_gps"].min()) == pytest.approx(first, abs=1e-12)
    held = grid["grid_pct"] < dist[120]
    assert np.all(grid["lat_gps"][held] == grid["lat_gps"][0])
    driven = ~held & (grid["grid_pct"] <= dist[-1])
    expected = 33.0 + grid["grid_pct"].astype(np.float64)[driven] * 0.01
    assert float(np.max(np.abs(grid["lat_gps"][driven] - expected))) < 1e-9
    # Nothing else is read differently.
    assert np.all(grid["speed"] == 30.0)
    # With no fix at all there is nothing to hold: the zeros stand.
    none = resample_to_grid(dist, {"lat_gps": np.zeros(600), "lon_gps": np.zeros(600)})
    assert np.all(none["lat_gps"] == 0.0)


def test_track_map_reports_the_files_position_resolution():
    from proctor_parser.analysis import track_map

    as_float = parse_ibt(build_ibt(make_core_channels()))[0]
    res = track_map.compute(as_float)["position_resolution"]
    assert res["file_type"] == "float32/float32"
    assert res["north_south_m"] == pytest.approx(0.42, abs=0.01)

    as_double = parse_ibt(build_ibt(make_core_channels(), var_types={"Lat": 5, "Lon": 5}))[0]
    res = track_map.compute(as_double)["position_resolution"]
    assert res["file_type"] == "float64/float64"
    assert res["north_south_m"] < 1e-6
