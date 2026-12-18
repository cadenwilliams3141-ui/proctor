/* The rig's parts drawn from the catalogue's figures, in three.js.
 *
 * Each builder returns a group in its slot's own frame (see lib/proctor/rigDraw.ts
 * for the frames and for which figures are drawn to size). The scene adds the
 * group under the slot, hides the generic part it replaces, and treats every
 * mesh in it as part of that slot: clickable, highlighted on hover, measured
 * for its caption.
 *
 * Materials come from the loaded model by name (`mat`), so a drawn part wears
 * the same anodising, suede and steel as the rest of the rig. The screens'
 * picture and the wheel's display are the scene's own shared materials. */

import * as THREE from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";

import type { BaseSpec, MonitorSpec, PedalSpec, RimSpec } from "@/lib/proctor/rigCatalog";
import { panelSize, type PanelSize } from "@/lib/proctor/rigAdvice";
import { BASE_DECK_Y, BASE_FRONT_Z, baseBody, brakeLook, panelArc, pedalRow, rimOutline } from "@/lib/proctor/rigDraw";

/** A fresh copy of the model's material of this name. */
export type MaterialSource = (name: string) => THREE.Material;

const UP = new THREE.Vector3(0, 1, 0);

function mesh(geo: THREE.BufferGeometry, material: THREE.Material, at?: [number, number, number]): THREE.Mesh {
  const m = new THREE.Mesh(geo, material);
  if (at) m.position.set(at[0], at[1], at[2]);
  m.castShadow = true;
  m.receiveShadow = true;
  return m;
}

/** A cylinder whose axis runs from a to b. */
function rod(a: THREE.Vector3, b: THREE.Vector3, radius: number, material: THREE.Material, segs = 14): THREE.Mesh {
  const d = new THREE.Vector3().subVectors(b, a);
  const m = mesh(new THREE.CylinderGeometry(radius, radius, d.length(), segs), material);
  m.position.copy(a).addScaledVector(d, 0.5);
  m.quaternion.setFromUnitVectors(UP, d.normalize());
  return m;
}

/** A cylinder along z, front face at z0, running back by `depth`. */
function drum(radius: number, depth: number, z0: number, material: THREE.Material, y = 0, segs = 28): THREE.Mesh {
  const m = mesh(new THREE.CylinderGeometry(radius, radius, depth, segs), material, [0, y, z0 - depth / 2]);
  m.rotation.x = Math.PI / 2;
  return m;
}

/* ── Rim ──────────────────────────────────────────────────────────────────── */

const GRIP = 0.0135;

export function buildRim(spec: RimSpec, mat: MaterialSource, dash: THREE.Material): THREE.Group | null {
  const o = rimOutline(spec, GRIP);
  if (!o) return null;
  const g = new THREE.Group();
  g.name = "drawn_rim";
  const grip = mat("suede");
  const body = mat("carbon");
  const metal = mat("alu_black");

  // the quick release and hub, back toward the base
  g.add(drum(0.024, 0.05, -0.03, mat("steel_brushed")));
  g.add(drum(0.036, 0.022, -0.004, metal));

  if (o.shape === "formula") {
    const w = o.width;
    const bw = w * 0.6;
    const bh = w * 0.4;
    g.add(mesh(new RoundedBoxGeometry(bw, bh, 0.03, 3, 0.012), body, [0, 0.005, 0.004]));
    for (const s of [-1, 1]) {
      const h = mesh(new THREE.CapsuleGeometry(0.021, 0.085, 6, 14), grip, [s * (w / 2 - 0.024), -0.004, 0.006]);
      h.rotation.z = s * 0.12;
      g.add(h);
      g.add(mesh(new THREE.BoxGeometry(w / 2 - bw / 2 - 0.02, 0.05, 0.022), body, [s * (bw / 2 + (w / 2 - bw / 2 - 0.02) / 2), -0.004, 0.004]));
    }
    if (spec.display) g.add(display(dash, 0.11, 0.048, [0, 0.03, 0.0205]));
    return g;
  }

  const pts = o.loop.map(([x, y]) => new THREE.Vector3(x, y, 0.004));
  const curve = new THREE.CatmullRomCurve3(pts, true, "centripetal");
  g.add(mesh(new THREE.TubeGeometry(curve, 160, GRIP, 12, true), grip));

  if (o.shape === "gt") {
    const w = o.width;
    const h = o.height;
    g.add(mesh(new RoundedBoxGeometry(w * 0.56, h * 0.6, 0.026, 3, 0.012), body, [0, -0.004, 0.0]));
    for (const s of [-1, 1]) {
      // thicker side grips where the hands sit
      g.add(mesh(new THREE.CapsuleGeometry(0.019, h * 0.42, 6, 14), grip, [s * (w / 2 - GRIP), 0, 0.004]));
      g.add(mesh(new THREE.BoxGeometry(w * 0.2, 0.034, 0.018), body, [s * w * 0.36, -0.004, 0.0]));
    }
    if (spec.display) g.add(display(dash, Math.min(0.11, w * 0.34), 0.05, [0, 0.016, 0.0135]));
    return g;
  }

  // round and flat-bottomed: three spokes to the hub
  const R = o.width / 2 - GRIP;
  for (const deg of [0, 180, 270]) {
    const a = (deg * Math.PI) / 180;
    const len = (o.shape === "flat" && deg === 270 ? 0.82 * R : R) - 0.03;
    const s = mesh(new THREE.BoxGeometry(len, 0.03, 0.012), metal);
    s.position.set(Math.cos(a) * (0.03 + len / 2), Math.sin(a) * (0.03 + len / 2), 0.002);
    s.rotation.z = a;
    g.add(s);
  }
  g.add(mesh(new RoundedBoxGeometry(0.11, 0.07, 0.02, 3, 0.008), body, [0, 0.008, 0.004]));
  if (spec.display) g.add(display(dash, 0.07, 0.03, [0, 0.016, 0.0145]));
  return g;
}

function display(dash: THREE.Material, w: number, h: number, at: [number, number, number]): THREE.Mesh {
  const d = new THREE.Mesh(new THREE.PlaneGeometry(w, h), dash);
  d.position.set(at[0], at[1], at[2]);
  d.userData.display = true;
  return d;
}

/* ── Wheel base ───────────────────────────────────────────────────────────── */

export function buildBase(spec: BaseSpec, mat: MaterialSource): THREE.Group | null {
  const b = baseBody(spec);
  if (!b) return null;
  const g = new THREE.Group();
  g.name = "drawn_wheelbase";
  const shell = mat("alu_black");
  const trim = mat("anodized");
  const steel = mat("steel_black");

  if (b.kind === "desk") {
    g.add(mesh(new RoundedBoxGeometry(b.width, b.height, b.length, 4, 0.03), mat("plastic"), [0, b.centerY, b.centerZ]));
    // the shaft comes out near the top of a belt or gear unit
    g.add(drum(0.03, 0.018, BASE_FRONT_Z, trim));
    return g;
  }

  const front = b.centerZ + b.length / 2;
  g.add(mesh(new RoundedBoxGeometry(b.width, b.height, b.length, 4, b.width * 0.16), shell, [0, 0, b.centerZ]));
  // front plate and quick release
  g.add(mesh(new RoundedBoxGeometry(b.width + 0.008, b.height + 0.008, 0.012, 2, 0.01), steel, [0, 0, front + 0.004]));
  g.add(drum(0.033, BASE_FRONT_Z - front - 0.008, BASE_FRONT_Z, trim));
  // cooling ribs along the back half
  for (let i = 0; i < 5; i++) {
    const z = b.centerZ - b.length * 0.1 - i * (b.length * 0.07);
    g.add(mesh(new THREE.BoxGeometry(b.width + 0.004, b.height + 0.004, 0.006), steel, [0, 0, z]));
  }
  // a bracket down to the deck, for a housing that does not reach it
  const gap = -b.height / 2 - BASE_DECK_Y;
  if (gap > 0.004) {
    g.add(mesh(new THREE.BoxGeometry(b.width * 0.7, gap, b.length * 0.6), steel, [0, BASE_DECK_Y + gap / 2, b.centerZ]));
    g.add(mesh(new THREE.BoxGeometry(b.width + 0.05, 0.008, b.length * 0.8), steel, [0, BASE_DECK_Y + 0.004, b.centerZ]));
  }
  return g;
}

/* ── Pedals ───────────────────────────────────────────────────────────────── */

const ARM_TILT = (-28 * Math.PI) / 180; // from upright, leaning away from the seat

export function buildPedals(spec: PedalSpec, mat: MaterialSource): THREE.Group | null {
  const row = pedalRow(spec);
  if (!row) return null;
  const g = new THREE.Group();
  g.name = "drawn_pedals";
  const plateW = row.length === 3 ? 0.44 : 0.32;
  g.add(mesh(new THREE.BoxGeometry(plateW, 0.012, 0.3), mat("steel_black"), [0, -0.006, 0]));

  const dir = new THREE.Vector3(0, Math.cos(ARM_TILT), Math.sin(ARM_TILT)); // up the arm
  const normal = new THREE.Vector3(0, -Math.sin(ARM_TILT), Math.cos(ARM_TILT)); // out of the pedal face
  const look = brakeLook(spec);

  for (const { role, x } of row) {
    const pivot = new THREE.Vector3(x, 0.03, 0.1);
    g.add(mesh(new THREE.BoxGeometry(0.04, 0.03, 0.04), mat("steel_black"), [x, 0.015, 0.1]));

    const arm = mesh(new THREE.BoxGeometry(0.022, 0.2, 0.014), mat("alu_black"));
    arm.position.copy(pivot).addScaledVector(dir, 0.1);
    arm.rotation.x = ARM_TILT;
    g.add(arm);

    const [fw, fh] = role === "throttle" ? [0.06, 0.15] : [0.08, 0.11];
    const face = mesh(new RoundedBoxGeometry(fw, fh, 0.012, 2, 0.004), mat("anodized"));
    face.position.copy(pivot).addScaledVector(dir, role === "throttle" ? 0.15 : 0.17).addScaledVector(normal, 0.013);
    face.rotation.x = ARM_TILT;
    g.add(face);

    // what holds the pedal back: a rear post and, between it and the arm,
    // a spring or the brake's own sensor
    const a = pivot.clone().addScaledVector(dir, 0.12).addScaledVector(normal, -0.008);
    const post = new THREE.Vector3(x, 0.06, -0.12);
    g.add(mesh(new THREE.BoxGeometry(0.03, 0.075, 0.03), mat("steel_black"), [x, 0.0375, -0.125]));
    const kind = role === "brake" ? look : "spring";
    if (kind === "spring") {
      g.add(rod(a, post, 0.012, mat("spring")));
    } else if (kind === "stack") {
      const mid = a.clone().lerp(post, 0.55);
      g.add(rod(a, mid, 0.005, mat("chrome")));
      g.add(rod(mid, post, 0.018, mat("elastomer")));
    } else if (kind === "cylinder") {
      const mid = a.clone().lerp(post, 0.35);
      g.add(rod(a, mid, 0.006, mat("chrome")));
      g.add(rod(mid, post, 0.017, mat("chrome")));
      g.add(mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.03, 14), mat("plastic"), [x, post.y + 0.035, post.z + 0.02]));
    } else {
      const motor = mesh(new RoundedBoxGeometry(0.07, 0.07, 0.13, 3, 0.012), mat("alu_black"));
      motor.position.copy(a).lerp(post, 0.6);
      motor.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, -1), post.clone().sub(a).normalize());
      g.add(motor);
      g.add(rod(a, a.clone().lerp(post, 0.3), 0.006, mat("chrome")));
    }
  }
  return g;
}

/* ── Screens ──────────────────────────────────────────────────────────────── */

/** A curved (or flat) sheet across a panel's front, facing +z, its middle at
 *  z = 0 and offset back by `offset`. Winding faces the viewer. */
function arcSheet(width: number, height: number, curveR: number | null, offset = 0, bottomExtra = 0): THREE.BufferGeometry {
  const n = curveR ? 32 : 1;
  const arc = panelArc(width, curveR, n, offset);
  const pos: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  const y0 = -height / 2 - bottomExtra;
  const y1 = height / 2;
  arc.forEach(([x, z], i) => {
    pos.push(x, y0, z, x, y1, z);
    uv.push(i / n, 0, i / n, 1);
  });
  for (let i = 0; i < n; i++) {
    const a = i * 2;
    idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return geo;
}

export const SCREEN_BEZEL_M = 0.008;

export interface DrawnPanel {
  group: THREE.Group;
  glass: THREE.Mesh;
  size: PanelSize;
}

/** One screen: the glass (which takes the scene's road picture), a thin bezel
 *  behind it, and the back housing. Middle of the glass at the origin. */
export function buildPanel(m: MonitorSpec, mat: MaterialSource, picture: THREE.Material): DrawnPanel {
  const size = panelSize(m);
  const g = new THREE.Group();
  g.name = "drawn_panel";
  const glass = new THREE.Mesh(arcSheet(size.widthM, size.heightM, m.curveR), picture);
  glass.userData.glass = true;
  g.add(glass);
  const shell = mat("plastic");
  (shell as THREE.MeshStandardMaterial).side = THREE.DoubleSide;
  const b = SCREEN_BEZEL_M;
  g.add(mesh(arcSheet(size.widthM + 2 * b, size.heightM + 2 * b, m.curveR, 0.003, 0.008), shell));
  // the back of the housing: a shallow box behind the middle, where the stand bolts on
  g.add(mesh(new RoundedBoxGeometry(size.chordM * 0.55, size.heightM * 0.6, 0.035, 3, 0.01), mat("plastic"), [0, -0.01, -0.022]));
  return { group: g, glass, size };
}
