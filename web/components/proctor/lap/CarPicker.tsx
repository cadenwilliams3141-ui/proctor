"use client";

/* The car as a picker for the Lap screen's tabs (round 2 of the 2026-12
 * redesign). Since the 2026-12-12 workspace it is the optional Car panel, off
 * in both preset layouts, and fills whatever panel it is given (`fill`); as a
 * fixed strip it is PICKER_HEIGHT tall.
 *
 * The same GT3 car the Anatomy screen takes apart, with its bodywork drawn
 * see-through so the systems show.
 * Each system opens a tab — the brakes Braking, the engine the Throttle tab's
 * RPM view, and so on (lib/proctor/carPicker.ts). The part for the tab on
 * screen is lit in the accent; the rest wait in a muted grey.
 *
 * WHAT THIS IS NOT. It is not the driver's car and it reads nothing from a
 * session except the grade beside each label, which is the report card's own.
 * The (i) says so.
 *
 * The tab buttons in the Corner by corner panel do the same job with a
 * keyboard and a screen reader, so the car and its labels are a pointer
 * shortcut and stay out of the tab order.
 *
 * WHY IT IS IMPERATIVE, and why it draws only when something moves: it sits on
 * a screen a driver reads for minutes at a time. The scene renders when the
 * view, the pointer or the tab changes, eases for a moment, and stops. It loads
 * when it comes near the viewport, and if WebGL or the model fails, the panel
 * says so and the tab buttons are all there is. */

import { useCallback, useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { MeshoptDecoder } from "three/addons/libs/meshopt_decoder.module.js";

import Fine from "@/components/proctor/lap/Fine";
import { GradeChip } from "@/components/proctor/lap/ReportCard";
import { ensurePageChannel } from "@/components/proctor/lap/TracePage";
import { ANATOMY_MODEL_URL, placeTag, tagRect, type Rect } from "@/lib/proctor/anatomy";
import type { Card, Pillar } from "@/lib/proctor/card";
import { COVERED_BY, PICKER_HEIGHT, PICK_TARGETS, activeTarget, pickTargetOf, rigTag, type PickTarget } from "@/lib/proctor/carPicker";
import { CH, INK, dim } from "@/lib/proctor/channels";
import { useProctor } from "@/lib/proctor/store";

/* One download per page, however often the strip mounts: each mount clones the
   parsed scene, which shares its geometry, and gives the clone materials of its
   own. A failed load is forgotten so the next mount can try again. */
let modelPromise: Promise<THREE.Group> | null = null;
function loadModel(): Promise<THREE.Group> {
  if (!modelPromise) {
    modelPromise = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).loadAsync(ANATOMY_MODEL_URL).then((g) => g.scene);
    modelPromise.catch(() => {
      modelPromise = null;
    });
  }
  return modelPromise;
}

interface Live {
  active: PickTarget;
  hover: PickTarget | null;
}

interface Hooks {
  onHover(id: PickTarget | null): void;
  onPick(id: PickTarget): void;
  onReady(): void;
  onError(): void;
}

interface Handle {
  invalidate(): void;
  dispose(): void;
}

interface Group {
  id: PickTarget;
  mat: THREE.MeshStandardMaterial;
  anchor: THREE.Object3D | null;
  /** Eased 0..1: pointed at, lit, and drawn see-through. */
  hov: number;
  on: number;
  see: number;
  /** Where the label sat last frame. */
  left?: boolean;
  down?: boolean;
  lead?: number;
}

const THETA0 = 0.38;
const PHI0 = 0.32;
const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));

/* The part's colours: waiting, pointed at, and lit. */
/* Read when the scene is built (it is rebuilt when the look changes). */
const rest = () => new THREE.Color(INK.neutral700).lerp(new THREE.Color(INK.neutral500), 0.3);
const hover = () => new THREE.Color(INK.neutral500).lerp(new THREE.Color(INK.text), 0.35);
const lit = () => new THREE.Color(CH.a);

function createPicker(root: HTMLDivElement, canvas: HTMLCanvasElement, live: { current: Live }, hooks: Hooks, still: boolean): Handle | null {
  const REST = rest();
  const HOVER = hover();
  const LIT = lit();
  let renderer: THREE.WebGLRenderer;
  try {
    renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
  } catch {
    return null;
  }
  const listeners = new AbortController();
  const on = { signal: listeners.signal };
  let dead = false;

  renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
  renderer.setClearColor(0x000000, 0);
  renderer.toneMapping = THREE.NeutralToneMapping;

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(26, 1, 0.1, 80);
  const pmrem = new THREE.PMREMGenerator(renderer);
  const room = pmrem.fromScene(new RoomEnvironment(), 0.04);
  scene.environment = room.texture;
  scene.environmentIntensity = 0.5;
  scene.add(new THREE.HemisphereLight(INK.text, INK.bg, 1.1));
  const key = new THREE.DirectionalLight(INK.text, 2.2);
  key.position.set(5, 10, 6);
  const rim = new THREE.DirectionalLight(INK.neutral500, 0.8);
  rim.position.set(-6, 4, -7);
  scene.add(key, rim);

  // The bodywork: one shared glass so every panel fades the same, and the
  // systems inside read through it.
  const ghost = new THREE.MeshStandardMaterial({
    color: INK.neutral500,
    roughness: 0.7,
    metalness: 0,
    transparent: true,
    opacity: 0.1,
    depthWrite: false,
  });
  const groups = new Map<PickTarget, Group>();
  for (const t of PICK_TARGETS) {
    groups.set(t.id, {
      id: t.id,
      mat: new THREE.MeshStandardMaterial({ color: REST, roughness: 0.5, metalness: 0.2 }),
      anchor: null,
      hov: 0,
      on: 0,
      see: 0,
    });
  }
  const pickables: THREE.Mesh[] = [];
  const labels = new Map<PickTarget, HTMLElement>();
  const center = new THREE.Vector3();
  const corners: THREE.Vector3[] = [];
  const v = new THREE.Vector3();
  const dir = new THREE.Vector3();
  const box = new THREE.Box3();
  const ray = new THREE.Raycaster();
  const mouse = new THREE.Vector2(9, 9);
  const size = { w: 0, h: 0 };
  const cam = { theta: THETA0, phi: PHI0, r: 12 };
  const goal = { theta: THETA0, phi: PHI0 };
  let ready = false;
  let running = false;
  let hoverDirty = false;
  let last = 0;

  loadModel().then(
    (source) => {
      if (dead) return;
      const model = source.clone(true);
      const bounds = new THREE.Box3().setFromObject(model);
      const c = bounds.getCenter(new THREE.Vector3());
      model.position.set(-c.x, -bounds.min.y, -c.z);
      scene.add(model);
      model.updateMatrixWorld(true);
      for (const obj of model.children) {
        const id = pickTargetOf(obj.name);
        const G = id ? groups.get(id)! : null;
        if (G && PICK_TARGETS.find((t) => t.id === id)?.anchor === obj.name) G.anchor = obj;
        obj.traverse((o) => {
          const mesh = o as THREE.Mesh;
          if (!mesh.isMesh) return;
          mesh.material = G ? G.mat : ghost;
          if (G) {
            mesh.userData.pick = G.id;
            pickables.push(mesh);
          }
        });
      }
      box.setFromObject(model);
      box.getCenter(center);
      // The car is rounded, so its own box is a loose fit; the corners of each
      // component's box trace its outline far closer.
      for (const obj of model.children) {
        box.setFromObject(obj);
        if (box.isEmpty()) continue;
        for (let i = 0; i < 8; i++) {
          corners.push(new THREE.Vector3(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z));
        }
      }
      root.querySelectorAll<HTMLElement>("[data-pick]").forEach((el) => labels.set(el.dataset.pick as PickTarget, el));
      ready = true;
      hooks.onReady();
      invalidate();
    },
    () => {
      if (!dead) hooks.onError();
    },
  );

  /* ── Pointer: drag to turn the car, click a part to open its tab ─────── */
  let down: { x: number; y: number; theta: number; phi: number; moved: boolean } | null = null;
  const setMouse = (e: PointerEvent) => {
    const r = canvas.getBoundingClientRect();
    mouse.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
  };
  /* The first part under the pointer — except that a part drawn see-through
     (the wheels while the brakes are lit) lets the pointer through to what it
     covers, and only answers if nothing is behind it. */
  function pickAt(): PickTarget | null {
    ray.setFromCamera(mouse, camera);
    let behind: PickTarget | null = null;
    for (const hit of ray.intersectObjects(pickables, false)) {
      const id = hit.object.userData.pick as PickTarget;
      if (groups.get(id)!.see > 0.5) behind ??= id;
      else return id;
    }
    return behind;
  }
  canvas.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    setMouse(e);
    down = { x: e.clientX, y: e.clientY, theta: goal.theta, phi: goal.phi, moved: false };
    try {
      canvas.setPointerCapture(e.pointerId);
    } catch {
      /* fine without it */
    }
  }, on);
  canvas.addEventListener("pointermove", (e) => {
    setMouse(e);
    if (!down) {
      hoverDirty = true;
      invalidate();
      return;
    }
    const dx = e.clientX - down.x;
    const dy = e.clientY - down.y;
    if (Math.abs(dx) + Math.abs(dy) > (e.pointerType === "touch" ? 10 : 5)) {
      down.moved = true;
      canvas.style.cursor = "grabbing";
    }
    if (down.moved) {
      goal.theta = down.theta + dx * 0.007; // the car turns the way the hand moves
      if (e.pointerType !== "touch") goal.phi = clamp(down.phi + dy * 0.004, 0.08, 0.95);
      invalidate();
    }
  }, on);
  const release = (e: PointerEvent) => {
    const d = down;
    down = null;
    canvas.style.cursor = "";
    hoverDirty = true;
    if (d && !d.moved && e.type === "pointerup" && ready) {
      setMouse(e);
      const id = pickAt();
      if (id) hooks.onPick(id);
    }
    invalidate();
  };
  canvas.addEventListener("pointerup", release, on);
  canvas.addEventListener("pointercancel", release, on);
  canvas.addEventListener("pointerleave", () => {
    if (down) return;
    mouse.set(9, 9);
    hooks.onHover(null);
    canvas.style.cursor = "";
  }, on);
  canvas.addEventListener("dblclick", () => {
    // Back to the view it opened on, unwound to the nearest whole turn.
    const turn = 2 * Math.PI;
    goal.theta = THETA0 + Math.round((goal.theta - THETA0) / turn) * turn;
    goal.phi = PHI0;
    invalidate();
  }, on);

  /* ── Camera: fit the car's box to the strip, whatever way it faces ───── */
  function fit() {
    dir.set(Math.cos(cam.phi) * Math.cos(cam.theta), Math.sin(cam.phi), Math.cos(cam.phi) * Math.sin(cam.theta));
    // A margin at each side, and the top of the strip for the labels.
    const fx = 0.86;
    const fy = 0.7;
    let r = cam.r;
    camera.clearViewOffset();
    for (let i = 0; i < 4; i++) {
      camera.position.copy(center).addScaledVector(dir, r);
      camera.lookAt(center);
      camera.updateMatrixWorld();
      let mx = 0;
      let my = 0;
      for (const p of corners) {
        v.copy(p).project(camera);
        mx = Math.max(mx, Math.abs(v.x));
        my = Math.max(my, Math.abs(v.y));
      }
      r *= Math.max(mx / fx, my / fy);
    }
    cam.r = r;
    camera.position.copy(center).addScaledVector(dir, r);
    camera.lookAt(center);
    // Lower the car in the strip, so the labels standing above it fit.
    camera.setViewOffset(size.w, size.h, 0, -size.h * 0.08, size.w, size.h);
    camera.updateMatrixWorld();
  }

  function resize(): boolean {
    const w = Math.max(1, root.clientWidth);
    const h = Math.max(1, root.clientHeight);
    if (w === size.w && h === size.h) return false;
    size.w = w;
    size.h = h;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    return true;
  }

  /* ── Frame: ease, place the labels, draw; stop once nothing moves ────── */
  function frame(now: number) {
    if (!running || dead) return;
    const dt = Math.min(0.1, (now - last) / 1000 || 0.016);
    last = now;
    const k = still ? 1 : 1 - Math.exp(-dt * 10);
    const kc = still ? 1 : 1 - Math.exp(-dt * 8);
    let moving = false;
    const ease = (from: number, to: number, kk: number) => {
      const next = from + (to - from) * kk;
      if (Math.abs(to - next) > 0.002) moving = true;
      return Math.abs(to - next) > 0.002 ? next : to;
    };

    if (hoverDirty && !down) {
      hoverDirty = false;
      const id = pickAt();
      canvas.style.cursor = id ? "pointer" : "grab";
      hooks.onHover(id);
    }

    const { active, hover } = live.current;
    const hidden = new Set<PickTarget>();
    for (const t of [active, hover]) {
      const cover = t ? COVERED_BY[t] : undefined;
      if (cover && cover !== active && cover !== hover) hidden.add(cover);
    }
    for (const G of groups.values()) {
      G.hov = ease(G.hov, G.id === hover ? 1 : 0, k);
      G.on = ease(G.on, G.id === active ? 1 : 0, k);
      G.see = ease(G.see, hidden.has(G.id) ? 1 : 0, k);
      const m = G.mat;
      m.color.copy(REST).lerp(HOVER, G.hov * (1 - G.on)).lerp(LIT, G.on);
      m.emissive.copy(LIT).multiplyScalar(G.on * 0.22 + G.hov * 0.08);
      const see = G.see > 0.001;
      if (m.transparent !== see) {
        m.transparent = see;
        m.depthWrite = !see;
        m.needsUpdate = true;
      }
      m.opacity = 1 - 0.85 * G.see;
    }

    resize();
    cam.theta = ease(cam.theta, goal.theta, kc);
    cam.phi = ease(cam.phi, goal.phi, kc);
    fit();

    /* Labels: project each anchor, then find each a clear place. The lit one
       and the pointed-at one are placed first so they never lose out. */
    const { w, h } = size;
    const items: { G: Group; el: HTMLElement; x: number; y: number; first: boolean }[] = [];
    for (const [id, el] of labels) {
      const G = groups.get(id)!;
      if (!G.anchor) continue;
      box.setFromObject(G.anchor);
      v.set((box.min.x + box.max.x) / 2, box.max.y + 0.02, (box.min.z + box.max.z) / 2).project(camera);
      const x = ((v.x + 1) / 2) * w;
      const y = ((1 - v.y) / 2) * h;
      el.style.transform = `translate(${x.toFixed(1)}px,${y.toFixed(1)}px)`;
      const first = id === active || id === hover;
      el.style.zIndex = first ? "2" : "1";
      items.push({ G, el, x, y, first });
    }
    items.sort((p, q) => Number(q.first) - Number(p.first) || p.y - q.y);
    // Every part's dot is taken before any label is placed, so no label sits
    // on the point another one names.
    const taken: Rect[] = items.map((it) => [it.x - 6, it.y - 6, it.x + 6, it.y + 6] as const);
    const o = root.getBoundingClientRect();
    root.querySelectorAll("[data-avoid]").forEach((n) => {
      const r = n.getBoundingClientRect();
      taken.push([r.left - o.left - 6, r.top - o.top - 4, r.right - o.left + 6, r.bottom - o.top + 4]);
    });
    for (const it of items) {
      const lead = it.el.children[1] as HTMLElement;
      const tag = it.el.children[2] as HTMLElement;
      const tw = tag.offsetWidth || 90;
      const th = tag.offsetHeight || 24;
      let place = placeTag(it.x, it.y, tw, th, taken, w, h);
      if (!place && it.first) {
        const left = it.x + tw + 16 > w;
        place = { lead: 30, left, down: false, rect: tagRect(it.x, it.y, tw, th, 30, left, false) };
      }
      it.el.style.visibility = place ? "visible" : "hidden";
      if (!place) continue;
      taken.push(place.rect);
      const G = it.G;
      if (G.left !== place.left) {
        G.left = place.left;
        tag.style.left = place.left ? "auto" : "0px";
        tag.style.right = place.left ? "0px" : "auto";
      }
      G.down = place.down;
      G.lead = G.lead === undefined || still ? place.lead : ease(G.lead, place.lead, k);
      const L = G.lead;
      lead.style.height = `${L.toFixed(1)}px`;
      if (place.down) {
        lead.style.top = "4px";
        tag.style.bottom = "auto";
        tag.style.top = `${(L + 4).toFixed(1)}px`;
      } else {
        lead.style.top = `${(-(L + 4)).toFixed(1)}px`;
        tag.style.top = "auto";
        tag.style.bottom = `${(L + 4).toFixed(1)}px`;
      }
    }

    renderer.render(scene, camera);
    if (moving || down) requestAnimationFrame(frame);
    else running = false;
  }

  function invalidate() {
    if (!ready || dead || running) return;
    running = true;
    last = performance.now();
    requestAnimationFrame(frame);
  }

  const sizeWatch = new ResizeObserver(() => invalidate());
  sizeWatch.observe(root);

  return {
    invalidate,
    dispose() {
      dead = true;
      running = false;
      listeners.abort();
      sizeWatch.disconnect();
      // The geometry belongs to the cached model and stays; the materials,
      // the environment and the renderer are this mount's own.
      ghost.dispose();
      for (const G of groups.values()) G.mat.dispose();
      room.dispose();
      pmrem.dispose();
      renderer.dispose();
    },
  };
}

type Status = "idle" | "loading" | "ready" | "failed";

const GRADED: Partial<Record<PickTarget, Pillar>> = { braking: "braking", steering: "steering", throttle: "throttle", grip: "grip" };

export default function CarPicker({
  card,
  hint,
  fill = false,
}: {
  card: Card;
  hint: PickTarget | null;
  /** Fill the panel it sits in rather than draw a strip of PICKER_HEIGHT. */
  fill?: boolean;
}) {
  const { state, dispatch } = useProctor();
  const root = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const handle = useRef<Handle | null>(null);
  const [status, setStatus] = useState<Status>("idle");
  const [hover, setHover] = useState<PickTarget | null>(null);

  const active = activeTarget(state.tab, state.throttleView);
  const shown = hover ?? hint;
  const live = useRef<Live>({ active, hover: shown });
  useEffect(() => {
    live.current = { active, hover: shown };
    handle.current?.invalidate();
  }, [active, shown]);

  // `dispatch` never changes, so the scene can hold this from its first frame.
  const open = useCallback(
    (id: PickTarget) => {
      const t = PICK_TARGETS.find((p) => p.id === id)!;
      dispatch({ t: "tab", tab: t.tab, view: t.view });
      // Each system opens its pillar's page (2026-12-18): the engine with the
      // revs on it, the gearbox with the gear.
      if (t.view === "rpm") ensurePageChannel(t.tab, "rpm");
      if (t.view === "gears") ensurePageChannel(t.tab, "gear");
      dispatch({ t: "page", page: t.tab });
    },
    [dispatch],
  );

  /* Start only when the strip comes near the screen: the model is 7 MB. */
  useEffect(() => {
    const el = root.current;
    if (!el || status !== "idle") return;
    const watch = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          watch.disconnect();
          setStatus("loading");
        }
      },
      { rootMargin: "200px" },
    );
    watch.observe(el);
    return () => watch.disconnect();
  }, [status]);

  const started = status === "loading" || status === "ready";
  useEffect(() => {
    if (!started || !root.current || !canvas.current) return;
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const h = createPicker(
      root.current,
      canvas.current,
      live,
      {
        onHover: (id) => setHover(id),
        onPick: open,
        onReady: () => setStatus("ready"),
        onError: () => setStatus("failed"),
      },
      still,
    );
    if (!h) {
      setStatus("failed");
      return;
    }
    handle.current = h;
    return () => {
      h.dispose();
      handle.current = null;
    };
  }, [started, open]);

  if (status === "failed") {
    // As a strip it simply goes; as a panel it says why the panel is empty.
    return fill ? (
      <div style={{ padding: "14px 16px", fontSize: 12, lineHeight: 1.55, color: dim(55) }}>
        The car could not be drawn in this browser (no WebGL, or the model did not load). The tab buttons in Corner by
        corner do the same job.
      </div>
    ) : null;
  }

  return (
    <div
      ref={root}
      className="cp-root"
      data-state={status}
      style={fill ? { flex: 1, minHeight: 0, boxShadow: "none" } : { height: PICKER_HEIGHT }}
    >
      <canvas ref={canvas} aria-hidden="true" />
      <div className="ana-tags" aria-hidden="true">
        {PICK_TARGETS.map((t) => {
          const grade = GRADED[t.id];
          const rig = rigTag(t.id);
          const on = t.id === active;
          return (
            <div key={t.id} data-pick={t.id} className="ana-label" style={{ visibility: "hidden" }}>
              <span className="ana-dot" data-on={on} />
              <span className="ana-lead" data-on={on} />
              <button
                type="button"
                tabIndex={-1}
                className="ana-tag cp-tag"
                data-hi={on}
                data-hover={t.id === shown}
                onClick={() => open(t.id)}
                onMouseEnter={() => setHover(t.id)}
                onMouseLeave={() => setHover(null)}
              >
                {grade && <GradeChip grade={card.lines.find((l) => l.pillar === grade)?.grade ?? null} size={16} />}
                <span className="cp-t">{t.label}</span>
                {rig && <span className="cp-rig">{rig}</span>}
              </button>
            </div>
          );
        })}
      </div>
      <div className="cp-top">
        <span data-avoid style={{ font: "500 12px var(--font-body)", color: dim(50) }}>
          Pick a part to open its tab
        </span>
        <span data-avoid>
          <Fine label="About this car">
            A GT3 endurance racer, the same one the Anatomy screen takes apart. It is not the car in this session, and nothing on
            it is measured: it is a way to pick a tab. The lit part is the tab on screen. The grey word on each label is the rig
            hardware that stands in for that part at home. Drag to turn the car, double-click to put it back.
          </Fine>
        </span>
      </div>
      {status !== "ready" && (
        <div className="cp-wait" style={{ color: dim(34) }}>
          Loading the car…
        </div>
      )}
    </div>
  );
}
