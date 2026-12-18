# Anatomy: the exploded car

The **Anatomy** item in the left rail (`?screen=anatomy`) opens a GT3 endurance race car that comes apart
into its systems, each tagged with the piece of sim hardware that stands in for it at home. Orbit it, click a
part or a chip, step through with the arrow keys.

## What it is, and what it is not

- **An explainer, not a reading.** It draws one fixed car and shows general reference text, the same for
  every driver. It reads no session and needs none.
- **The numbers in it are not measurements.** Ranges like "5 Nm entry level to 25 Nm+" describe a class of
  hardware. They live in `web/lib/proctor/anatomy.ts`, not in a screen's source, and the panel says at its
  foot that nothing there comes from a rig or a session.
- **The car is drawn after the Porsche 911 GT3 R (992).** It replaced a Mustang GT3-shaped car on 2026-12-12,
  which had replaced the original prototype on 2026-12-11, each at the user's request.
  - The package uses the published figures: 2.507 m wheelbase, 4.62 m long without the aero devices, 2.04 m
    wide at the front axle and 2.05 m at the rear, 18-inch wheels.
  - The shape is matched by eye to public photos: oval lamps on raised front fenders, the roofline running down
    into the engine lid, wide hips, a light bar across the tail, louvres over the front wheels, a swan-neck
    wing over the engine lid.
  - The layout is a 911's: flat-six behind the rear axle, gearbox ahead of it, no prop shaft. The radiator in
    the nose, the fuel cell ahead of the footwell, the oil tank and the airbox are placed from 911 practice;
    Porsche does not publish where they sit.
  - It is not the maker's data.
  - Its livery is a factory-works look in colours only: a white body, a red band round the nose and along both
    sides, and a black lower body under black aero (2026-12-18, the user's choice). `tools/car-model/livery.py`
    draws it.
  - It carries no badge, emblem, wordmark, number or logo. Keep the marks off it if it is restyled. A test
    checks that no component is named after them.
  - The panel's footnote says this.

## Where it came from

The car itself is built by `tools/car-model` (see its README). The view around it was designed as a standalone page (the "Sim Rig Exploded View" artifact) around a model built
locally from FreeCAD scripts and finished in Blender. This is that view, moved into the app:

- same nine parts and text, same explode choreography, tags, panel, chips and keys (the model has since been
  replaced; see above)
- restyled to the app's Nocturne tokens and type, in place of the page's own orange and condensed type
- the page's big headline is gone, because the top bar already names the screen
- the page's design-time options (livery colours, x-ray body, explode distance) are not exposed; the car
  uses the livery baked into the model
- under reduced motion the car arrives already apart and does not turn on its own

## The pieces

| Path | What it is |
|---|---|
| `web/public/anatomy/gt3_endurance.glb` | The car: 125 top-level nodes, one per component, about 220,000 triangles, 1.2 MB meshopt-compressed (5.1 MB before). Y up, metres, nose toward +Z. Also drawn on the Lap screen as the tab picker (`web/components/proctor/lap/CarPicker.tsx`). |
| `tools/car-model/` | The Blender (bpy) scripts that build the car from scratch, about 10 seconds a build. |
| `web/lib/proctor/anatomy.ts` | The nine parts and their text, the explode rules, and the tag-placement arithmetic. |
| `web/lib/proctor/anatomy.test.ts` | Opens the GLB and checks every component is claimed by a rule, every tag points at a component that exists, and left and right mirror each other. |
| `web/components/proctor/views/AnatomyScene.tsx` | The three.js scene and the chrome over it. |
| `web/components/proctor/screens/AnatomyScreen.tsx` | The screen: loads the scene only when it is opened. |

## How a component knows where to go

Every node in the model is named for what it is (`front_left_brake_disc`, `rear_deck_vent_left`, `steering_rack`).
`EXPLODE_RULES` is a list of name patterns, first match wins. Each rule says which part of the story the
component belongs to (or none, for bodywork and aero), where it travels to, and in which wave it leaves.
A `_right` component mirrors its `_left` twin.

Rebuilding the model with a renamed or added component fails `anatomy.test.ts` until a rule claims it.

## Compression

The model is meshopt-compressed. Every `GLTFLoader` that loads it needs `setMeshoptDecoder(MeshoptDecoder)`, from
three's own `three/addons/libs/meshopt_decoder.module.js`. `anatomy.test.ts` fails if one does not. Without the
decoder the model fails to load, and the Lap screen's strip removes itself when that happens, so a missing decoder
would otherwise show only as an absence.

- **How:** `npx @gltf-transform/cli@4.5.1 meshopt raw.glb gt3_endurance.glb`, with the defaults: level high,
  positions quantized to 14 bits, normals to 10. The build steps are in `tools/car-model/README.md`.
- **The old prototype car** is in git: uncompressed at `fc54bf7`, compressed at `b06703f`.

## Python outside /render-service and /parser

`tools/car-model` is Python, which bends CLAUDE.md's rule that Python lives only in `/render-service` and
`/parser`. The rule keeps the services apart: the runtime talks only through Neon. This tool is not a service. It
runs by hand, makes one asset file, and nothing deploys or imports it. Blender's scripting API is Python, so the
tool is too. Flagged to Caden on 2026-12-11. If that is not wanted, the scripts can move out of the repo, and only
the GLB needs to stay.

## Not done

- **No phone-specific version.** The phone app (`/m`) was removed in the 2026-12 redesign. The screen narrows
  its own layout on small widths.
- **The look is matched by eye, from photos.** No dimensions were published. A side-by-side with real side-on
  photos would tighten the overhangs and roof height, which are the least certain numbers.
