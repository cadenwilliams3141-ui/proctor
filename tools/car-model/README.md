# The Anatomy car: how it is built

`web/public/anatomy/gt3_endurance.glb` is the car the Anatomy screen takes apart and the Lap screen uses as its tab
picker. These scripts build it from scratch. It is a GT3 endurance racer drawn in the shape of the Mustang GT3.

This is a build-time tool. It is not deployed and nothing in the app imports it. It is Python because Blender's API
is, which is an exception to "Python only in /render-service and /parser" (see `docs/anatomy/README.md`).

## Build it

Blender runs here as a Python module, with no Blender install and no window. You need Python 3.13.

```bash
python3.13 -m venv .venv && .venv/bin/pip install bpy==5.3.1 numpy scipy
```

```bash
.venv/bin/python build_gt3.py /tmp/gt3_raw.glb
```

```bash
npx @gltf-transform/cli@4.5.1 meshopt /tmp/gt3_raw.glb ../../web/public/anatomy/gt3_endurance.glb
```

- **Time:** about 10 seconds on a laptop CPU.
- **Size:** 4.8 MB raw, 1.1 MB after meshopt. The app's loaders already register the meshopt decoder.
- **Harmless errors:** the glTF exporter prints errors about its own Draco and meshopt libraries. It does not use
  them, because compression is the second step.
- **Repeatable:** the same source builds the same bytes. If a rebuild changes the GLB, the source changed.
- **Tested with:** bpy 5.3.1, numpy 2.5.5 and scipy 1.18.1 on Python 3.13.

After a rebuild, run `cd web && npx vitest run`. `anatomy.test.ts` and `carPicker.test.ts` open the GLB. They fail if a
component is renamed or added without an explode rule, or if a picker target loses a part.

## How it is made

| File | What it does |
|---|---|
| `build_gt3.py` | Runs the steps below in order and exports one node per component, each tagged with `extras.group`. |
| `geom.py` | Plain numpy geometry in car coordinates (x to the car's left, y up, z toward the nose, metres): smooth tables, lofts, lathes, tubes, prisms. |
| `blender.py` | Turns meshes into Blender objects, applies booleans (Manifold solver), sets materials and exports the GLB. |
| `palette.py` | Materials. AnatomyScene reads three names: `glass`, `light_*` and `mirror` (see-through or glowing, no shadow). |
| `body.py` | The body. See below. |
| `wheels.py` | Tyres, ten-spoke centre-lock rims, discs and calipers, uprights, double wishbones and coil-over dampers. |
| `mech.py` | Front-mid V8, airbox, radiator, exhausts that exit at the side, prop shaft, rear transaxle, fuel cell, shell, roll cage and cockpit. |
| `aero.py` | Splitter, canards, flat floor and plank, diffuser, and the rear wing on swan-neck pylons. |
| `trim.py` | Louvres in the vents, lamps behind the lenses, three-bar tail lamps, mirrors, wiper and rain light. |
| `parts.py` | The `Part` record and small shared shapes. |

### The body

The body is one smooth volume: two lofts, the lower body and the greenhouse, joined together.

- **The cross-sections** come from a few numbers that change along the car: width, shoulder, top height and so on.
  These are the `Table`s at the top of `body.py`, and that is where to change the car's shape.
- **The shell** is that volume minus a copy drawn 22 mm smaller.
- **The openings** are cut out of the shell: arches, windows, vents and lamp openings.
- **The panels** come from intersecting the shell with one region per panel. Because every panel is cut from the same
  shell, the panels meet exactly along their shut lines. That is what makes the exploded view read as a car that came
  apart.
- **The glass** is a 6 mm skin of the same volume, cut to each window.
- **The stripes** are a 1.2 mm film just above the panels, one node per panel they cross, so each stripe leaves with
  its panel.

## The look, and where it came from

Shape and proportions come from public photos of the car racing in 2024–2026, mostly Wikimedia Commons, and from the
[Multimatic overview](https://multimaticmotorsports.com/wp-content/uploads/2024/08/2024_08_05-Mustang-GT3-Overview.pdf).
None of the photos are in this repo.

No dimensions were published, so the package uses the road car's 2.72 m wheelbase. The rest was matched by eye: about
5.0 m long with the splitter and wing, 2.16 m over the mirrors and 1.39 m to the wing tips.

What was matched:
- the long hood with a central dome and two louvred vents
- the shark nose: slim lamps under the hood's lip, a black upper grille band and a large lower intake
- box-flared arches, with vents behind both wheels
- the fastback with a pointed rear quarter window, and the ducktail
- three-bar tail lamps in a black panel
- the high wing on swan necks
- the exhaust exiting at the side ahead of the rear wheel

What was left off on purpose: every badge, emblem, wordmark and maker's logo. The livery (blue with twin white stripes)
is a generic pony-car look, not a team's. `anatomy.test.ts` checks that no component is named after a maker or a badge.

The mechanical layout follows the published spec: 5.4 L V8, dry sump, carbon prop shaft, rear six-speed transaxle,
double wishbones front and rear. The shapes are simplified. They show the right parts in the right places, not
engineering drawings.
