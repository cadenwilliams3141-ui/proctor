# The Anatomy car: how it is built

`web/public/anatomy/gt3_endurance.glb` is the car the Anatomy screen takes apart and the Lap screen uses as its tab
picker. These scripts build it from scratch. It is a GT3 endurance racer drawn in the shape of the Porsche 911 GT3 R
(992).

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
- **Size:** 5.1 MB raw, 1.2 MB after meshopt. The app's loaders already register the meshopt decoder.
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
| `livery.py` | Paints the body panels: white, a red band and a black lower body. See "The livery" below. |
| `body.py` | The body. See below. |
| `wheels.py` | Tyres, ten-spoke centre-lock rims, discs and calipers, uprights, wishbones and coil-over dampers. |
| `mech.py` | Rear flat-six, airbox, gearbox ahead of the engine, radiator in the nose and its pipes, exhausts out through the tail, fuel cell, shell, roll cage and cockpit. |
| `aero.py` | Splitter, canards, flat floor and plank, diffuser, and the rear wing on swan-neck pylons. |
| `trim.py` | Louvres in the vents, lamps behind the lenses, the light bar across the tail, mirrors, wiper and rain light. |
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

### The livery

A white body, a red band round the nose and along both sides, and a black lower body. The aero parts are carbon, so
they read black too. `livery.py` paints it after the panels are cut:

- **The edges are planes.** Each colour edge is a straight line seen from the side, climbing 22 mm per metre toward
  the tail. Every painted panel is cut along each edge, then each face takes the colour of the strip it lies in. A
  colour change is a clean line on the surface, not a staircase of faces, and a stripe lines up across shut lines.
- **The red band** stops short of the tail on a raked cut, so it reads as a stripe along the side, not a ring.
- **A panel with several colours** exports as one node with one mesh per colour. The app's loaders walk each node's
  meshes, so this needs nothing from them.
- To move or recolour the band, change the numbers at the top of `livery.py` and the colours in `palette.py`.

## The look, and where it came from

The package uses the published figures for the 911 GT3 R (992), from
[Porsche Motorsport](https://racing.porsche.com/en-US/cars/911-gt3-r-992) and the
[stuttcars.com specification sheet](https://www.stuttcars.com/porsche-911-gt3-r-992-1-2023-2025-specifications-performance/):

- wheelbase 2,507 mm
- 4,619 mm long without the aero devices
- 2,039 mm wide at the front axle, 2,050 mm at the rear
- 18-inch wheels: 12.5J × 18 front, 13J × 18 rear
- rear flat-six (4.2 L), six-speed sequential gearbox, double wishbones at the front and a multilink at the rear

The height is not published. The roof is drawn at about 1.27 m and the rest of the shape was matched to public
photos of the car. The nose and tail (2026-12-14) were matched to the maker's own press photos of the car from the
front, rear, side, top and three-quarters
([newsroom.porsche.com, 2022 premiere](https://newsroom.porsche.com/en/2022/motorsports/porsche-911-gt3-r-generation-992-customer-racing-car-premiere-29201.html)).
Heights in the side-on photo were read by scaling it to the published wheelbase. None of the photos are in this repo.

What was matched:
- round lamps (about 250 mm across) on the steep slope where the fenders fall to the nose, each with four square
  light modules in a block; the front lid low between the fenders
- one wide, low intake just above the splitter, split into three by two thin pillars
- the radiator's outlet at the back of the front lid, by the windscreen
- louvres over each front wheel and an outlet behind it, high on the fender
- the fastback roofline running down over the rear window into a low engine lid, with louvres in the lid
- wide, round hips over the rear wheels, and an intake ahead of each
- a thin light bar across the tail in a dark band under the lid's edge, with a lamp at each corner
- a low opening in the middle of the rear bumper, raised round the exhaust's two tips side by side
- a diffuser with two strakes and tall outer fences that hang nearly to the ground
- the high wing, nearly the car's width, on swan necks set wide over the engine lid, with tall endplates

The mechanical layout is a 911's: the flat-six hangs behind the rear axle, the gearbox sits ahead of it with the
differential on the axle line, and there is no prop shaft. Porsche does not publish where the radiator, the fuel cell,
the oil tank and the airbox sit. Here the radiator is in the nose with pipes running back to the engine, the fuel cell
is ahead of the footwell, the oil tank is ahead of the right rear wheel and the airbox breathes through the engine
lid, as on other 911 racers. The rear suspension is drawn as two wishbones and a toe link, which is how a multilink
reads at this size. The shapes are simplified. They show the right parts in the right places, not engineering
drawings.

What was left off on purpose: every badge, emblem, wordmark, race number and maker's logo. The livery is colours
only (see below), not a team's. `anatomy.test.ts` checks that no component is named after a maker or a badge.

This car replaced a Mustang GT3-shaped one on 2026-12-12, at the user's request. Git history has that version.
