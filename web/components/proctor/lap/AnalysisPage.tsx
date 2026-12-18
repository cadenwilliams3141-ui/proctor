"use client";

/* The Analysis page (2026-12-18): MoTeC-style tools the driver chose from the
 * mockups (docs/decisions.md, "MoTeC round").
 *
 *   - the track map coloured by any channel, lap A or lap B, on one scale
 *     both laps share, with the corners named and a readout at the cursor;
 *   - math channels: the driver's own formulas over the channels every lap
 *     carries (lib/proctor/mathChannels.ts), kept in this browser, which
 *     colour the map like any other channel and are drawn against distance
 *     under it.
 *
 * Nothing here is a measurement of its own: every number is a channel of the
 * lap, or the driver's arithmetic on those channels, labelled as theirs. */

import { useEffect, useMemo, useRef, useState } from "react";
import { Plus, X } from "lucide-react";

import Suspension, { type SuspensionPayload } from "@/components/proctor/lap/Suspension";
import { CH, INK, TEXT, dim, inkA, textInk, tint } from "@/lib/proctor/channels";
import { MAP_CHANNELS, colourRuns, drawable, position, sharedRange, type MapChannel } from "@/lib/proctor/channelMap";
import { cornerLabel } from "@/lib/proctor/cornerNames";
import { gpsToLocal, project } from "@/lib/proctor/geometry";
import {
  EXAMPLES,
  FUNCTIONS,
  FormulaError,
  MATH_KEY,
  MAX_CHANNELS,
  VARIABLES,
  evaluate,
  isYesNo,
  parseFormula,
  readStoredChannels,
  type MathChannel,
} from "@/lib/proctor/mathChannels";
import { speedRamp } from "@/lib/proctor/ramps";
import { cornerAt, sampleAt } from "@/lib/proctor/scrub";
import { useProctor } from "@/lib/proctor/store";
import type { Trace } from "@/lib/proctor/types";

const STEPS = 24;
const W = 800;
const H = 520;

function fmtValue(v: number, unit: string): string {
  if (!Number.isFinite(v)) return "—";
  const a = Math.abs(v);
  const s = a >= 100 ? v.toFixed(0) : a >= 10 ? v.toFixed(1) : v.toFixed(2);
  return unit ? `${s} ${unit}` : s;
}

/** A math channel as a map channel: its formula worked out per lap. */
function fromMath(m: MathChannel): MapChannel | null {
  try {
    const tree = parseFormula(m.formula);
    const flag = isYesNo(tree);
    return {
      id: `math:${m.id}`,
      label: m.name,
      unit: flag ? "" : m.unit,
      kind: flag ? "flag" : "scale",
      blurb: `your channel: ${m.formula}`,
      absent: "the formula reads a channel this lap does not record",
      fmt: flag ? (v) => (v ? "yes" : "no") : (v) => fmtValue(v, ""),
      values: (t) => {
        const r = evaluate(tree, t);
        return r.missing.length ? null : r.values;
      },
    };
  } catch {
    return null;
  }
}

function readMath(): MathChannel[] {
  try {
    return readStoredChannels(JSON.parse(localStorage.getItem(MATH_KEY) ?? "[]"));
  } catch {
    return [];
  }
}

export default function AnalysisPage({ a, b, nameA, nameB }: { a: Trace; b: Trace; nameA: string; nameB: string }) {
  const { bundle, state, dispatch } = useProctor();
  const corners = useMemo(() => bundle?.corners ?? [], [bundle]);
  const [chosen, setChosen] = useState("speed");
  const [lap, setLap] = useState<"A" | "B">("A");
  const [math, setMath] = useState<MathChannel[]>([]);
  useEffect(() => setMath(readMath()), []);
  const saveMath = (next: MathChannel[]) => {
    setMath(next);
    try {
      localStorage.setItem(MATH_KEY, JSON.stringify(next));
    } catch {
      /* private mode: kept for this visit only */
    }
  };

  const channels = useMemo(() => [...MAP_CHANNELS, ...(math.map(fromMath).filter(Boolean) as MapChannel[])], [math]);
  const channel = channels.find((c) => c.id === chosen) ?? channels[0];
  const shown = lap === "A" ? a : b;

  const va = useMemo(() => channel.values(a), [channel, a]);
  const vb = useMemo(() => channel.values(b), [channel, b]);
  const range = useMemo(() => sharedRange(va, vb), [va, vb]);
  const vs = lap === "A" ? va : vb;

  // The lap's own line, in metres, fitted to the box.
  const geo = useMemo(() => {
    const origin = { lat: shown.lat_gps.find(Number.isFinite) ?? 0, lon: shown.lon_gps.find(Number.isFinite) ?? 0 };
    const { x, y } = gpsToLocal(shown.lat_gps, shown.lon_gps, origin);
    const ok = (i: number) => drawable(shown, i);
    const p = project(x.map((v, i) => (ok(i) ? v : NaN)), y.map((v, i) => (ok(i) ? v : NaN)), W, H, 28);
    return { X: x.map(p.X), Y: y.map(p.Y), ok };
  }, [shown]);

  const n = shown.grid_pct.length;
  const runs = useMemo(() => {
    if (!vs || !range) return [];
    const pos = vs.map((v) => (channel.kind === "flag" ? (v ? 1 : 0) : position(v, range)));
    return colourRuns(pos, geo.ok, channel.kind === "flag" ? 2 : STEPS);
  }, [vs, range, geo, channel.kind]);
  const stepColour = (s: number) => (channel.kind === "flag" ? (s ? CH.warn : null) : speedRamp((s + 0.5) / STEPS));

  const i = sampleAt(state.cursor, n);
  const here = cornerAt(corners, state.cursor, n);
  const focus = corners.find((c) => c.id === state.focus) ?? null;
  const inFocus = (k: number) => {
    if (!focus) return true;
    const pct = shown.grid_pct[k];
    return focus.start_pct <= focus.end_pct ? pct >= focus.start_pct && pct <= focus.end_pct : pct >= focus.start_pct || pct <= focus.end_pct;
  };

  const svg = useRef<SVGSVGElement>(null);
  // How many map units a screen pixel is: labels and marks grow by it on a
  // narrow screen, so a corner's name stays readable on a phone.
  const [scale, setScale] = useState(1);
  useEffect(() => {
    const el = svg.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setScale(Math.min(2.2, Math.max(1, W / Math.max(1, e.contentRect.width)))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const onMove = (e: React.PointerEvent) => {
    const el = svg.current;
    const m = el?.getScreenCTM();
    if (!el || !m) return;
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(m.inverse());
    let best = -1;
    let bestD = 30 * 30;
    for (let k = 0; k < n; k++) {
      if (!geo.ok(k)) continue;
      const d = (geo.X[k] - p.x) ** 2 + (geo.Y[k] - p.y) ** 2;
      if (d < bestD) (bestD = d), (best = k);
    }
    if (best >= 0) dispatch({ t: "cursor", cursor: shown.grid_pct[best] });
  };

  const path = (from: number, to: number) => {
    let d = "";
    for (let k = from; k <= to; k++) d += `${k === from ? "M" : "L"}${geo.X[k].toFixed(1)},${geo.Y[k].toFixed(1)}`;
    return d;
  };
  const lapM = bundle?.session.track_length_km != null ? bundle.session.track_length_km * 1000 : null;
  const where = lapM != null ? `${(((shown.grid_pct[i] ?? 0) * lapM) / 1000).toFixed(2)} km` : `${Math.round((shown.grid_pct[i] ?? 0) * 100)}% round`;

  return (
    <section aria-label="Analysis" className="scrollpane" style={{ flex: 1, minHeight: 0, minWidth: 0, display: "flex", flexDirection: "column" }}>
      <div className="tp-head">
        <span style={{ fontSize: 12, color: dim(60) }}>Colour the map by</span>
        <div className="tp-corners scrollpane-x" role="group" aria-label="Colour the map by">
          {channels.map((c) => (
            <button
              key={c.id}
              type="button"
              className="pk an-chip"
              aria-pressed={c.id === channel.id}
              onClick={() => setChosen(c.id)}
              title={c.blurb}
            >
              {c.label}
            </button>
          ))}
        </div>
        <div className="seg" role="group" aria-label="Lap on the map" style={{ marginLeft: "auto" }}>
          {(["A", "B"] as const).map((l) => (
            <button key={l} type="button" className="seg-opt" aria-pressed={lap === l} data-active={lap === l} onClick={() => setLap(l)}>
              <span style={{ display: "inline-block", width: 10, height: 3, borderRadius: 2, marginRight: 6, verticalAlign: "middle", background: l === "A" ? CH.a : CH.b }} />
              {l === "A" ? nameA : nameB}
            </button>
          ))}
        </div>
      </div>

      <div className="tp-body tp-split an-body">
        <div className="an-main">
          <svg
            ref={svg}
            viewBox={`0 0 ${W} ${H}`}
            role="img"
            aria-label={`Track map coloured by ${channel.label}, ${lap === "A" ? nameA : nameB}`}
            className="an-map"
            onPointerMove={onMove}
            onPointerDown={onMove}
          >
            {/* The road under the colours: what shows where a value is missing. */}
            <path d={runsAll(n, geo.ok, path)} fill="none" stroke={INK.asphalt} strokeWidth={14} strokeLinejoin="round" strokeLinecap="round" />
            {runs.map((r, k) => {
              const c = stepColour(r.step);
              if (!c) return null;
              const dimmed = focus && !inFocus(r.from) && !inFocus(r.to);
              return (
                <path key={k} d={path(r.from, r.to)} fill="none" stroke={c} strokeWidth={7} strokeLinecap="round" strokeLinejoin="round" opacity={dimmed ? 0.25 : 1} />
              );
            })}
            {corners.map((c) => {
              const at = sampleAt(c.apex_pct, n);
              if (!geo.ok(at)) return null;
              return (
                <g key={c.id} style={{ cursor: "pointer" }} onClick={() => dispatch({ t: "corner", id: c.id, at: c.apex_pct })}>
                  <circle cx={geo.X[at]} cy={geo.Y[at]} r={11 * scale} fill={INK.bg} opacity={0.85} />
                  <text x={geo.X[at]} y={geo.Y[at] + 3.6 * scale} fill={textInk(0.75)} fontSize={10 * scale} fontWeight={600} textAnchor="middle">
                    {cornerLabel(c)}
                  </text>
                </g>
              );
            })}
            {geo.ok(i) && <circle cx={geo.X[i]} cy={geo.Y[i]} r={6 * scale} fill="none" stroke={INK.text} strokeWidth={2 * scale} />}
          </svg>
          <Legend channel={channel} range={range} missing={!vs} lapName={lap === "A" ? nameA : nameB} never={channel.kind === "flag" && !!vs && !vs.some((v) => v > 0.5)} />
          <div className="an-readout" aria-live="polite">
            <span style={{ color: dim(60) }}>
              {where}
              {here ? ` · ${cornerLabel(here)}` : ""}
            </span>
            <span>
              <span style={{ color: TEXT.a }}>{nameA}</span>{" "}
              <b style={{ fontWeight: 600 }}>
                {va && Number.isFinite(va[i]) ? channel.fmt(va[i]) : "—"}
                {channel.unit && va && Number.isFinite(va[i]) ? ` ${channel.unit}` : ""}
              </b>
            </span>
            <span>
              <span style={{ color: TEXT.b }}>{nameB}</span>{" "}
              <b style={{ fontWeight: 600 }}>
                {vb && Number.isFinite(vb[i]) ? channel.fmt(vb[i]) : "—"}
                {channel.unit && vb && Number.isFinite(vb[i]) ? ` ${channel.unit}` : ""}
              </b>
            </span>
          </div>
          <Strip channel={channel} va={va} vb={vb} range={range} i={i} nameA={nameA} nameB={nameB} />
          <Suspension payload={bundle?.metrics.suspension as SuspensionPayload | undefined} lapA={state.lapA} lapB={state.lapB} />
        </div>
        <aside className="tp-side scrollpane an-side" aria-label="Your channels">
          <MathEditor list={math} onChange={saveMath} chosen={channel.id} onChoose={setChosen} />
        </aside>
      </div>
    </section>
  );
}

/** The whole drawable line, broken where it cannot be drawn. */
function runsAll(n: number, ok: (i: number) => boolean, path: (a: number, b: number) => string): string {
  let d = "";
  let start = -1;
  for (let k = 0; k <= n; k++) {
    if (k < n && ok(k)) {
      if (start < 0) start = k;
    } else if (start >= 0) {
      if (k - 1 > start) d += path(start, k - 1);
      start = -1;
    }
  }
  return d;
}

function Legend({
  channel,
  range,
  missing,
  lapName,
  never,
}: {
  channel: MapChannel;
  range: [number, number] | null;
  missing: boolean;
  lapName: string;
  /** A yes/no channel that was not once yes on the lap on the map. */
  never: boolean;
}) {
  if (missing || !range) {
    return (
      <p className="an-legend" style={{ color: dim(60) }}>
        {lapName} has no {channel.label.toLowerCase()}
        {channel.absent ? `: ${channel.absent}` : ""}. The road is left bare.
      </p>
    );
  }
  if (channel.kind === "flag") {
    return (
      <p className="an-legend">
        <span className="an-swatch" style={{ background: CH.warn }} /> {channel.blurb}
        <span style={{ color: dim(60) }}>{never ? ` · not once on ${lapName}` : " · bare road elsewhere"}</span>
      </p>
    );
  }
  const stops = Array.from({ length: STEPS }, (_, k) => speedRamp((k + 0.5) / STEPS));
  return (
    <p className="an-legend">
      <span className="num">{channel.fmt(range[0])}</span>
      <span className="an-ramp" style={{ background: `linear-gradient(90deg, ${stops.join(", ")})` }} aria-hidden />
      <span className="num">
        {channel.fmt(range[1])}
        {channel.unit ? ` ${channel.unit}` : ""}
      </span>
      <span style={{ color: dim(60) }}>{channel.blurb}, on both laps&apos; own range</span>
    </p>
  );
}

/** The channel against distance, lap A and lap B, with the cursor. A yes/no
 *  channel is two lanes, lap A over lap B, filled where it was yes. */
function Strip({
  channel,
  va,
  vb,
  range,
  i,
  nameA,
  nameB,
}: {
  channel: MapChannel;
  va: number[] | null;
  vb: number[] | null;
  range: [number, number] | null;
  i: number;
  nameA: string;
  nameB: string;
}) {
  // Drawn at its own width, so the labels keep their size on a phone.
  const box = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(800);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setW(Math.max(240, Math.round(e.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const h = 110;
  const gutter = 64;
  const pad = 8;
  if (!range || (!va && !vb)) return <div ref={box} />;
  const n = (va ?? vb)!.length;
  const X = (k: number) => gutter + (k / Math.max(1, n - 1)) * (w - gutter);
  const label = (y: number, text: string, color = textInk(0.6)) => (
    <text x={gutter - 6} y={y} fill={color} fontSize={10.5} textAnchor="end" dominantBaseline="middle">
      {text}
    </text>
  );
  if (channel.kind === "flag") {
    const lane = (vs: number[] | null, y: number, hh: number, color: string) => {
      if (!vs) return <text x={gutter + 6} y={y + hh / 2} fill={textInk(0.6)} fontSize={10.5} dominantBaseline="middle">not recorded</text>;
      const out: React.ReactNode[] = [];
      let from = -1;
      for (let k = 0; k <= n; k++) {
        const on = k < n && vs[k] > 0.5;
        if (on && from < 0) from = k;
        if (!on && from >= 0) {
          out.push(<rect key={from} x={X(from)} y={y} width={Math.max(1.5, X(k) - X(from))} height={hh} fill={color} />);
          from = -1;
        }
      }
      return <g>{out}</g>;
    };
    const hh = (h - 3 * pad) / 2;
    return (
      <div ref={box}>
      <svg viewBox={`0 0 ${w} ${h}`} className="an-strip" role="img" aria-label={`${channel.label} against distance, ${nameA} over ${nameB}`}>
        <rect x={gutter} y={0} width={w - gutter} height={h} fill={tint(INK.text, 0.03)} />
        {label(pad + hh / 2, "A", TEXT.a)}
        {label(2 * pad + hh * 1.5, "B", TEXT.b)}
        {lane(va, pad, hh, CH.a)}
        {lane(vb, 2 * pad + hh, hh, CH.b)}
        <line x1={X(i)} x2={X(i)} y1={0} y2={h} stroke={inkA(0.4)} />
      </svg>
      </div>
    );
  }
  const [lo, hi] = range[0] === range[1] ? [range[0] - 1, range[1] + 1] : range;
  const Y = (v: number) => pad + (1 - (v - lo) / (hi - lo)) * (h - 2 * pad);
  const line = (vs: number[]) => {
    let d = "";
    let pen = false;
    vs.forEach((v, k) => {
      if (!Number.isFinite(v)) return void (pen = false);
      d += `${pen ? "L" : "M"}${X(k).toFixed(1)},${Y(v).toFixed(1)}`;
      pen = true;
    });
    return d;
  };
  return (
    <div ref={box}>
    <svg viewBox={`0 0 ${w} ${h}`} className="an-strip" role="img" aria-label={`${channel.label} against distance`}>
      <rect x={gutter} y={0} width={w - gutter} height={h} fill={tint(INK.text, 0.03)} />
      {label(Y(range[1]), `${channel.fmt(range[1])}${channel.unit ? ` ${channel.unit}` : ""}`)}
      {label(Y(range[0]), channel.fmt(range[0]))}
      {vb && <path d={line(vb)} fill="none" stroke={CH.b} strokeWidth={1.3} />}
      {va && <path d={line(va)} fill="none" stroke={CH.a} strokeWidth={1.3} />}
      <line x1={X(i)} x2={X(i)} y1={0} y2={h} stroke={inkA(0.4)} />
    </svg>
    </div>
  );
}

function MathEditor({
  list,
  onChange,
  chosen,
  onChoose,
}: {
  list: MathChannel[];
  onChange: (next: MathChannel[]) => void;
  chosen: string;
  onChoose: (id: string) => void;
}) {
  const [name, setName] = useState("");
  const [formula, setFormula] = useState("");
  const [unit, setUnit] = useState("");
  const [error, setError] = useState<string | null>(null);
  const full = list.length >= MAX_CHANNELS;

  const add = (m: Omit<MathChannel, "id">) => {
    try {
      parseFormula(m.formula);
    } catch (e) {
      setError(e instanceof FormulaError ? `${e.message} (at character ${e.at + 1})` : "that formula cannot be read");
      return;
    }
    const id = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    onChange([...list, { ...m, name: m.name.trim() || m.formula.slice(0, 24), id }]);
    onChoose(`math:${id}`);
    setName("");
    setFormula("");
    setUnit("");
    setError(null);
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 10, fontSize: 12.5 }}>
      <h3 className="an-h">Your channels</h3>
      <p style={{ margin: 0, color: dim(62), lineHeight: 1.45 }}>
        A formula over the channels every lap carries, worked out at each point of both laps. Kept in this browser.
      </p>
      {list.length > 0 && (
        <ul className="an-list">
          {list.map((m) => (
            <li key={m.id} data-on={chosen === `math:${m.id}` || undefined}>
              <button type="button" className="pk an-pick" onClick={() => onChoose(`math:${m.id}`)} title="Colour the map by it">
                <span style={{ fontWeight: 600 }}>{m.name}</span>
                <code>{m.formula}</code>
              </button>
              <button
                type="button"
                className="pk an-del"
                aria-label={`Remove ${m.name}`}
                onClick={() => {
                  onChange(list.filter((x) => x.id !== m.id));
                  if (chosen === `math:${m.id}`) onChoose("speed");
                }}
              >
                <X size={13} />
              </button>
            </li>
          ))}
        </ul>
      )}
      <form
        className="an-form"
        onSubmit={(e) => {
          e.preventDefault();
          if (!full) add({ name, formula, unit });
        }}
      >
        <label>
          <span>Name</span>
          <input className="input" value={name} onChange={(e) => setName(e.target.value)} maxLength={40} placeholder="Coasting" />
        </label>
        <label>
          <span>Formula</span>
          <input
            className="input"
            value={formula}
            onChange={(e) => {
              setFormula(e.target.value);
              setError(null);
            }}
            maxLength={400}
            placeholder="throttle < 5 and pedal < 5"
            spellCheck={false}
            aria-invalid={error ? true : undefined}
          />
        </label>
        <label style={{ maxWidth: 90 }}>
          <span>Unit</span>
          <input className="input" value={unit} onChange={(e) => setUnit(e.target.value)} maxLength={8} placeholder="%" />
        </label>
        <button type="submit" className="btn btn-secondary" disabled={full || !formula.trim()}>
          <Plus size={13} /> Add
        </button>
      </form>
      {error && (
        <p role="alert" style={{ margin: 0, color: TEXT.loss }}>
          {error}
        </p>
      )}
      {full && <p style={{ margin: 0, color: dim(62) }}>{MAX_CHANNELS} channels is the most kept; remove one to add another.</p>}
      <div style={{ display: "flex", flexWrap: "wrap", gap: 4, alignItems: "center" }}>
        <span style={{ color: dim(62) }}>Start from</span>
        {EXAMPLES.map((ex) => (
          <button key={ex.name} type="button" className="pk an-chip" disabled={full} onClick={() => add(ex)} title={ex.formula}>
            + {ex.name}
          </button>
        ))}
      </div>
      <details className="an-help">
        <summary>What a formula can use</summary>
        <dl>
          {Object.entries(VARIABLES).map(([k, v]) => (
            <div key={k}>
              <dt>
                <code>{k}</code>
              </dt>
              <dd>
                {v.about}
                {v.unit ? `, ${v.unit}` : ""}
              </dd>
            </div>
          ))}
        </dl>
        <p>
          Functions: {Object.keys(FUNCTIONS).map((f) => `${f}()`).join(", ")}. Operators: + − * / ^, &lt; &lt;= &gt; &gt;= == !=, and, or,
          not. A comparison gives 1 where true and 0 where not, and colours the map like a flag. Where a channel is missing, the
          answer is missing too, never 0.
        </p>
      </details>
    </div>
  );
}
