"""Sectors and car setup: read from the file's session info, passed on as
they are, honest when absent, and the setup's per-session readings left out."""

from __future__ import annotations

import json

from proctor_parser import parse_ibt
from proctor_parser.analysis import car_setup, compute_all, sectors
from proctor_parser.meta import clean_sector_starts, parse_yaml_meta
from tests.synthetic import DEFAULT_YAML, build_ibt, make_core_channels

SPLITS_AND_SETUP = """SplitTimeInfo:
 Sectors:
 - SectorNum: 0
   SectorStartPct: 0.000000
 - SectorNum: 1
   SectorStartPct: 0.338011
 - SectorNum: 2
   SectorStartPct: 0.672113
CarSetup:
 UpdateCount: 3
 TiresAero:
  LeftFront:
   StartingPressure: 152 kPa
   LastHotPressure: 160 kPa
   LastTempsOMI: 80C, 82C, 84C
   TreadRemaining: 99%, 99%, 99%
  AeroSettings:
   RearWingAngle: 7.5 deg
 Chassis:
  Front:
   ArbBlades: 3
  InCarDials:
   BrakePressureBias: 52.0%
   AbsSetting: 5 (ABS)
"""


def _yaml(extra: str = SPLITS_AND_SETUP, setup_name: str = "race v3.sto", modified: int = 1) -> str:
    text = DEFAULT_YAML.replace(
        " DriverCarRedLine: 9000.000\n",
        f" DriverCarRedLine: 9000.000\n DriverSetupName: {setup_name}\n DriverSetupIsModified: {modified}\n",
    )
    return text.replace("...\n", extra + "...\n")


def _session(yaml_text: str):
    return parse_ibt(build_ibt(make_core_channels(), yaml_text=yaml_text))[0]


def test_sector_starts_are_read_from_the_file():
    s = _session(_yaml())
    assert s.meta.sector_starts == [0.0, 0.338011, 0.672113]
    out = sectors.compute(s)
    assert out["available"] is True
    assert out["starts_pct"] == [0.0, 0.338011, 0.672113]
    assert out["count"] == 3
    assert "SplitTimeInfo" in out["source"]
    assert out["basis"]
    json.dumps(out)


def test_no_split_points_is_said_not_zeroed():
    out = sectors.compute(_session(DEFAULT_YAML))
    assert out["available"] is False
    assert out["insufficient_data"] is True
    assert "SplitTimeInfo" in out["reason"]
    assert "starts_pct" not in out


def test_sector_starts_are_cleaned():
    # Unordered, a duplicate, one out of range, and the line missing.
    assert clean_sector_starts(["0.5", 0.25, 0.25, 1.2, -0.1]) == [0.0, 0.25, 0.5]
    # One sector is no split.
    assert clean_sector_starts([0.0]) == []
    assert clean_sector_starts([]) == []


def test_the_setup_is_flattened_without_its_readings():
    s = _session(_yaml())
    out = car_setup.compute(s)
    assert out["available"] is True
    assert out["setup_name"] == "race v3.sto"
    assert out["modified"] is True
    assert out["car_path"] == "testcargt3"
    rows = {"/".join(r["path"]): r["value"] for r in out["items"]}
    assert rows == {
        "TiresAero/LeftFront/StartingPressure": "152 kPa",
        "TiresAero/AeroSettings/RearWingAngle": "7.5 deg",
        "Chassis/Front/ArbBlades": "3",
        "Chassis/InCarDials/BrakePressureBias": "52.0%",
        "Chassis/InCarDials/AbsSetting": "5 (ABS)",
    }
    # The file's own order, so a sheet reads the way the garage does.
    assert [r["path"][-1] for r in out["items"]][:2] == ["StartingPressure", "RearWingAngle"]
    assert set(out["left_out"]) == {"UpdateCount", "LastHotPressure", "LastTempsOMI", "TreadRemaining"}
    assert "last recorded" in out["caveat"]
    json.dumps(out)


def test_no_setup_is_said_not_zeroed():
    out = car_setup.compute(_session(DEFAULT_YAML))
    assert out["available"] is False
    assert out["insufficient_data"] is True
    assert "items" not in out


def test_a_setup_of_only_readings_is_not_a_setup():
    only = "CarSetup:\n UpdateCount: 2\n TiresAero:\n  LeftFront:\n   LastHotPressure: 160 kPa\n"
    out = car_setup.compute(_session(_yaml(only)))
    assert out["available"] is False


def test_both_survive_yaml_the_full_loader_rejects():
    # An unquoted value the whole-document loader chokes on, elsewhere in the
    # file: the two sections are still read on their own.
    broken = _yaml().replace("TrackDisplayName: Testland", 'TrackDisplayName: Testland: "x')
    meta = parse_yaml_meta(broken)
    assert meta.sector_starts == [0.0, 0.338011, 0.672113]
    assert meta.car_setup is not None and meta.car_setup["Chassis"]["Front"]["ArbBlades"] == 3
    assert meta.setup_name == "race v3.sto"
    assert meta.setup_modified is True


def test_both_are_registered():
    out = compute_all(_session(_yaml()))
    assert out["sectors"]["available"] is True
    assert out["car_setup"]["available"] is True
