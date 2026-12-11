"""Track map (module 2): draw the circuit from the reference lap's native GPS.

Observes the geographic path the car actually traced — no reconstruction from
speed/heading, just the recorded Lat/Lon projected to local meters so a UI can
plot it and colour it by any grid-aligned channel. Purely descriptive geometry.
"""

from __future__ import annotations

import numpy as np

from proctor_parser.session import ParsedSession

METRIC_KEY = "track_map"

# Degrees of latitude per metre is ~constant; longitude shrinks by cos(lat).
_M_PER_DEG = 111320.0

# A lap is mappable only if its GPS actually moves — a constant/absent Lat/Lon
# would collapse to a single point, which is not a track.
_MIN_SPAN_DEG = 1e-6


def _mappable(lap) -> bool:
    lat = lap.grid.get("lat_gps")
    lon = lap.grid.get("lon_gps")
    if lat is None or lon is None:
        return False
    if not (np.isfinite(lat).all() and np.isfinite(lon).all()):
        return False
    span = max(float(lat.max() - lat.min()), float(lon.max() - lon.min()))
    return span > _MIN_SPAN_DEG


def _gps_span(lap) -> float:
    lat, lon = lap.grid["lat_gps"], lap.grid["lon_gps"]
    return float(lat.max() - lat.min()) + float(lon.max() - lon.min())


def position_resolution(lap) -> dict:
    """How finely the FILE could say where the car was.

    A measured fact about the recording, not about the driving: iRacing declares
    each channel's storage type in the .ibt, and a 4-byte float can only step in
    fixed amounts that grow with the number stored. The line, the band of road
    used and every "metres nearer the inside" are no finer than this, so it
    travels with the map instead of being assumed.
    """
    lat, lon = lap.raw["lat_gps"], lap.raw["lon_gps"]
    lat_mid = float(np.median(lat))
    lon_mid = float(np.median(lon))
    ns = float(np.spacing(np.abs(lat.dtype.type(lat_mid)))) * _M_PER_DEG
    ew = float(np.spacing(np.abs(lon.dtype.type(lon_mid)))) * _M_PER_DEG * np.cos(np.radians(lat_mid))
    return {
        "file_type": f"{lat.dtype.name}/{lon.dtype.name}",
        # Significant figures, not decimals: a double's step is around a
        # nanometre, and six decimals would print it as a flat 0.
        "north_south_m": float(f"{ns:.3g}"),
        "east_west_m": float(f"{ew:.3g}"),
        "note": (
            "the smallest step the file's own number type can record at this "
            "track; positions are no finer than this, whatever the screen shows"
        ),
    }


def compute(session: ParsedSession) -> dict:
    mappable = [lap for lap in session.laps if _mappable(lap)]
    if not mappable:
        return {
            "insufficient_data": True,
            "reason": "no lap in this session carries usable GPS position data",
            "basis": "self-comparison within this session",
        }

    # Reference lap = fastest valid non-anomalous (contract rule 4), then
    # fastest valid, then — rather than refuse — any lap with a real GPS path,
    # flagged in a caveat: a map is still drawable from an out lap.
    clean = [lap for lap in mappable if lap.is_valid and not lap.is_anomalous]
    valid = [lap for lap in mappable if lap.is_valid]
    caveat: str | None = None
    if clean:
        ref = min(clean, key=lambda l: l.lap_time_s)
    elif valid:
        ref = min(valid, key=lambda l: l.lap_time_s)
        caveat = "no clean laps this session; map drawn from the fastest valid lap"
    else:
        ref = max(mappable, key=_gps_span)
        caveat = (
            f"no valid laps this session; map drawn from lap {ref.lap_number}, "
            "an out/in/partial lap — geometry only, not a representative line"
        )

    lat = ref.grid["lat_gps"].astype(np.float64)
    lon = ref.grid["lon_gps"].astype(np.float64)
    lat_mean = float(np.mean(lat))
    lon_mean = float(np.mean(lon))

    # Local equirectangular projection about the lap centroid. Exact enough
    # over a single circuit; keeps x and y in metres and centred on 0.
    x = (lon - lon_mean) * _M_PER_DEG * np.cos(np.radians(lat_mean))
    y = (lat - lat_mean) * _M_PER_DEG

    payload = {
        "basis": "reference lap = fastest valid non-anomalous lap (self-comparison within this session)",
        "source_lap": int(ref.lap_number),
        "projection": "local_equirectangular_meters",
        "x_m": [round(float(v), 2) for v in x],
        "y_m": [round(float(v), 2) for v in y],
        "grid_pct": [round(float(v), 4) for v in ref.grid["grid_pct"]],
        "note": "color by any lap_traces channel via index alignment",
        "position_resolution": position_resolution(ref),
    }
    if caveat is not None:
        payload["caveat"] = caveat
    return payload
