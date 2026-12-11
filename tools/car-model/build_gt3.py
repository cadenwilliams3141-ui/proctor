"""Build the Anatomy car: a GT3 endurance racer in the Mustang GT3's shape.

    python build_gt3.py OUT.glb

Runs under Blender's Python module (bpy). See README.md for setup and for the
compression step that follows. Every part becomes one node named for what it
is, tagged with `extras.group`; the app explodes and labels nodes by name.
"""

from __future__ import annotations

import sys
import time

import aero
import blender as B
import body
import mech
import palette
import trim
import wheels


def build(out: str) -> None:
    t0 = time.time()
    B.reset()
    palette.define_all()

    outer, shell, skin = body.build_shell()
    panels = body.build_panels(shell, skin)
    stripes = body.build_stripes(outer)
    B.drop(outer, shell, skin)
    inserts = body.build_inserts()
    print(f"body: {len(panels)} panels, {len(stripes)} stripes, {len(inserts)} inserts ({time.time() - t0:.1f} s)")

    count = 0
    for module in (trim, aero, wheels, mech):
        for p in module.build():
            B.make(p.name, p.mesh, p.material, p.group, p.smooth)
            count += 1
    print(f"parts: {count} ({time.time() - t0:.1f} s)")
    B.export(out)
    print(f"wrote {out} ({time.time() - t0:.1f} s)")


if __name__ == "__main__":
    build(sys.argv[1] if len(sys.argv) > 1 else "gt3_endurance.glb")
