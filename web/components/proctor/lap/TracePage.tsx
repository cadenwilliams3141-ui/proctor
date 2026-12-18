"use client";

/* One pillar's page of the Lap screen (2026-12-18), styled on MoTeC.
 *
 * Braking, Steering, Throttle, Line and Grip each open a page of traces
 * against distance: the time gap across the top, then the page's own input
 * and speed, laps A and B laid over each other on one shared cursor. More
 * channels are added from the Channels menu (lib/proctor/traceChannels.ts);
 * the page's own input always stays. A table under the traces reads every
 * channel at the cursor for both laps, and the difference.
 *
 * Drag across the traces to zoom in on a stretch, as in MoTeC; double-click
 * or "Whole lap" to zoom out; scroll to zoom about the pointer. Once zoomed,
 * "Read this stretch" reads what is on screen against lap A, the same reading
 * the Whole lap panel's highlight gives (lib/proctor/stretch.ts). A click
 * moves the cursor, which the map and every other view share.
 *
 * The Line page keeps the circuit and the corner at true scale beside its
 * traces, the Grip page the G-circle and its slips: a line or a grip reading
 * is easier to see on the track than as a trace alone.
 *
 * Every line, scale and reading is the two laps' own data; nothing drawn here
 * is a number of its own. */

import { useEffect, useId, useMemo, useRef, useState } from "react";
import { ChevronDown, SlidersHorizontal } from "lucide-react";

import Fine from "@/components/proctor/lap/Fine";
import { SlipList } from "@/components/proctor/lap/PillarTabs";
import { PILLAR_LABEL } from "@/components/proctor/lap/ReportCard";
import StretchCard from "@/components/proctor/lap/StretchCard";
import Floating from "@/components/proctor/ui/Floating";
import RacingLine from "@/components/proctor/views/RacingLine";
import TractionCircle from "@/components/proctor/views/TractionCircle";
import { NOTICE_METRES, type Card } from "@/lib/proctor/card";
import { CH, TEXT, MATCHED_BAND_S, dim, inkA } from "@/lib/proctor/channels";
import { cornerLabel, cornerName } from "@/lib/proctor/cornerNames";
import { cornerBands, distanceTicks, linePath, panView, ticks, zoomView, type View } from "@/lib/proctor/lapTraces";
import {
  cornerStart,
  everyLap,
  lapsAtCorner,
  MIN_FOR_THIRDS,
  rankColor,
  rebaseAt,
  SEPARATE_KMH,
  SEPARATE_SPREAD,
  type EveryLap,
} from "@/lib/proctor/everyLap";
import { deltaCurve } from "@/lib/proctor/ledger";
import { cornerAt, pctAt, sampleAt } from "@/lib/proctor/scrub";
import type { LapTab } from "@/lib/proctor/screens";
import { focusCorner, useProctor } from "@/lib/proctor/store";
import { toStretch, type Stretch, type StretchRead } from "@/lib/proctor/stretch";
import {
  CHANNELS,
  CHANNEL_KEYS,
  PAGE_CHANNELS_KEY,
  PAGE_MAIN,
  buildChannel,
  cornerView,
  defaultChannels,
  domainIn,
  gapSeries,
  laneRects,
  minLanesHeight,
  readAt,
  readChannels,
  runs,
  stepPath,
  laneY,
  toggleChannel,
  unitAfter,
  viewAround,
  widenFor,
  type Built,
  type ChannelKey,
  type ChannelInfo,
  type Series,
} from "@/lib/proctor/traceChannels";
import { SURFACE, type Corner, type Trace } from "@/lib/proctor/types";

/* Drawing room, in pixels. The SVG is drawn at the size it is shown at. */
const GUTTER = 44;
const RIGHT = 8;
const TOP = 16;
const AXIS = 18;
const LANE_GAP = 8;

/* A surface strip's colours: the road itself is left blank, so what shows is
   where the car was on the white line, a kerb, or off. */
/* A function: the colours are the look's at the moment they are drawn. */
const surfaceInk = (s: number): string | null =>
  s === SURFACE.paint ? dim(62) : s === SURFACE.kerb ? CH.warn : s === SURFACE.off ? CH.loss : null;

// ─── Which channels a page shows, kept in this browser ─────────────────────

type Stored = Partial<Record<LapTab, unknown>>;

function readStored(): Stored {
  try {
    const raw = window.localStorage.getItem(PAGE_CHANNELS_KEY);
    const v = raw ? (JSON.parse(raw) as unknown) : null;
    return v && typeof v === "object" ? (v as Stored) : {};
  } catch {
    return {};
  }
}

function writeStored(v: Stored) {
  try {
    window.localStorage.setItem(PAGE_CHANNELS_KEY, JSON.stringify(v));
  } catch {
    // A browser that keeps nothing still shows the page; it forgets on reload.
  }
}

/** Put `key` on `page` before it opens: the car's engine opens the Throttle
 *  page with RPM on it, its gearbox with the gear. */
export function ensurePageChannel(page: LapTab, key: ChannelKey) {
  const all = readStored();
  const list = readChannels(all[page], page);
  if (!list.includes(key)) writeStored({ ...all, [page]: [...list, key] });
}

function usePageChannels(page: LapTab) {
  const [stored, setStored] = useState<Stored | null>(null);
  useEffect(() => setStored(readStored()), []);
  const keys = stored ? readChannels(stored[page] ?? defaultChannels(page), page) : defaultChannels(page);
  const save = (next: ChannelKey[] | null) => {
    const all = { ...(stored ?? readStored()) };
    if (next) all[page] = next;
    else delete all[page];
    setStored(all);
    writeStored(all);
  };
  return {
    keys,
    toggle: (k: ChannelKey) => save(toggleChannel(keys, k, page)),
    reset: () => save(null),
  };
}

// ─── The page ───────────────────────────────────────────────────────────────

export default function TracePage({
  page,
  card,
  a,
  b,
  view,
  onView,
  stretchRead,
  joins,
  nameA,
  nameB,
  allLaps,
  onAllLaps,
}: {
  page: LapTab;
  card: Card;
  a: Trace;
  b: Trace;
  /** The zoomed stretch, a pair of lap fractions; shared by every page, so a
   *  corner looked at on one is still on screen on the next. */
  view: View;
  onView: (v: View) => void;
  stretchRead: StretchRead | null;
  /** Lap fractions where lap A, the joined ideal lap, hands over. */
  joins: number[];
  nameA: string;
  nameB: string;
  /** Every clean lap at the focused corner, under A and B (everyLap.ts). */
  allLaps: boolean;
  onAllLaps: (on: boolean) => void;
}) {
  const { bundle, state, dispatch, selectedCornerId, cleanLaps } = useProctor();
  const corners = bundle?.corners ?? [];
  const n = a.speed.length;
  const { keys, toggle, reset } = usePageChannels(page);

  const gap = useMemo(() => deltaCurve(a, b), [a, b]);
  const built = useMemo(() => {
    const out = {} as Record<ChannelKey, Built>;
    for (const k of CHANNEL_KEYS) out[k] = buildChannel(k, a, b, card.lineWindow);
    return out;
  }, [a, b, card.lineWindow]);

  /* Every clean lap at the focused corner (2026-12-18): each read the card's
     way against lap A, quickest first, and drawn in the order's colour. */
  const focused = corners.find((c) => c.id === state.focus) ?? null;
  const clean = useMemo(
    () => (bundle ? cleanLaps.map((k) => bundle.traces[k]).filter((t): t is Trace => t != null) : []),
    [bundle, cleanLaps],
  );
  const canAll = focused != null && clean.length >= 2;
  const atCorner = useMemo(
    () => (allLaps && canAll && focused ? lapsAtCorner(focused.id, corners, a, clean, card.metresPerSample) : null),
    [allLaps, canAll, focused, corners, a, clean, card.metresPerSample],
  );
  const every = useMemo<EveryLap | null>(
    () => (atCorner && focused ? everyLap(focused, atCorner, card.metresPerSample) : null),
    [atCorner, focused, card.metresPerSample],
  );

  const series = useMemo<Series[]>(() => {
    const base = [
      // Never narrower than the band the app calls level, or a lap matched to
      // the thousandth would be drawn as a wild line.
      gapSeries(gap, MATCHED_BAND_S * 5),
      ...keys.flatMap((k) => {
        const c = built[k];
        return c.ok ? [c.series] : [];
      }),
    ];
    if (!atCorner) return base;
    const byLap = new Map(clean.map((t) => [t.lap_number, t]));
    // The time gap adds up round the lap: each lap's line is moved to meet
    // lap B's at the start of this corner, so the spread is this corner's.
    const start = focused ? cornerStart(focused.id, corners, n) : -1;
    const laps = atCorner.flatMap((l, rank) => {
      const t = byLap.get(l.lap);
      return t ? [{ l, t, color: rankColor(rank, atCorner.length) }] : [];
    });
    return base.map((s) => {
      if (s.kind === "flag" || s.kind === "code") return s;
      const others = laps.flatMap(({ l, t, color }) => {
        if (s.key === "gap") return [{ lap: l.lap, values: rebaseAt(deltaCurve(a, t), gap, start), color }];
        // An offset is the lap against lap A; a line is the lap's own values.
        const own = s.kind === "offset" ? buildChannel(s.key as ChannelKey, a, t, card.lineWindow) : buildChannel(s.key as ChannelKey, t, t, card.lineWindow);
        return own.ok && own.series.a ? [{ lap: l.lap, values: own.series.a, color }] : [];
      });
      // ■ each lap's slowest point on the speed trace; ● where it started
      // braking, on the brake trace when the page shows one, else on speed.
      const brakeLane = keys.includes("brake") ? "brake" : keys.includes("pedal") ? "pedal" : "speed";
      const marks: NonNullable<Series["marks"]> = [];
      if (s.key === "speed" || s.key === brakeLane) {
        for (const { l, color } of laps) {
          const v = others.find((o) => o.lap === l.lap)?.values;
          if (!v) continue;
          if (s.key === "speed") marks.push({ i: l.apexAt, v: v[l.apexAt], color, shape: "square" });
          const mps = card.metresPerSample;
          if (s.key === brakeLane && l.brakeAt != null && mps != null && mps > 0) {
            const at = ((Math.round(l.brakeAt / mps) % n) + n) % n;
            marks.push({ i: at, v: v[at], color, shape: "dot" });
          }
        }
      }
      const domain = s.kind === "line" ? widenFor(s.domain, others.map((o) => o.values)) : s.domain;
      return { ...s, domain, others, marks: marks.length ? marks : undefined };
    });
  }, [gap, keys, built, atCorner, clean, a, card.lineWindow, card.metresPerSample, n, focused, corners]);
  // The page's own input when it cannot be drawn: said, not left blank.
  const mainMissing = built[PAGE_MAIN[page]].ok ? null : (built[PAGE_MAIN[page]] as { reason: string }).reason;

  // Keep the cursor in sight: when the arrow keys or [ ] move it off the
  // zoomed stretch, the stretch slides to it.
  useEffect(() => {
    if (state.cursor >= view[0] && state.cursor <= view[1]) return;
    const w = view[1] - view[0];
    onView(panView(view, state.cursor - (view[0] + w / 2)));
    // Only a cursor move slides the view; a zoom that leaves the cursor
    // behind is the driver's choice.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.cursor]);

  const zoomed = view[0] > 0 || view[1] < 1;
  /* A corner button focuses the corner (corner focus, 2026-12-18): every view
     on the Lap screen follows, and the overview comes back to it. */
  const goCorner = (c: Corner) => {
    dispatch(focusCorner(corners, c.id));
    onView(cornerView(c));
  };
  const wholeLap = () => {
    if (state.focus != null) dispatch(focusCorner(corners, null));
    onView([0, 1]);
  };
  const setStretch = (s: Stretch | null) => dispatch({ t: "stretch", stretch: s });
  const readable = zoomed ? toStretch(view[0], view[1], n) : null;

  const side = page === "line" || page === "grip";
  const i = sampleAt(state.cursor, n);
  const here = cornerAt(corners, state.cursor, n);
  const lapM = card.metresPerSample != null ? card.metresPerSample * n : null;

  return (
    <section
      aria-label={`${PILLAR_LABEL[page]}: traces`}
      className="scrollpane"
      style={{ flex: 1, minHeight: 0, minWidth: 0, display: "flex", flexDirection: "column" }}
    >
      <div className="tp-head">
        <Key color={CH.a}>{nameA}</Key>
        <Key color={CH.b}>{nameB}</Key>
        {every && (
          <span className="tp-rank" aria-label="Every lap's colour">
            <Key color={CH.gain}>quicker here</Key>
            <Key color={rankColor(1, 3)}>middle</Key>
            <Key color={CH.loss}>slower</Key>
          </span>
        )}
        <div className="tp-corners scrollpane-x" role="group" aria-label="Corners">
          {corners.map((c) => (
            <button
              key={c.id}
              type="button"
              className="pk"
              aria-pressed={c.id === selectedCornerId}
              title={`${cornerName(c)}: zoom to it`}
              onClick={() => goCorner(c)}
              style={{ ...chip, background: c.id === selectedCornerId ? dim(18) : dim(6), fontWeight: c.id === selectedCornerId ? 600 : 500 }}
            >
              {cornerLabel(c)}
            </button>
          ))}
        </div>
        <span style={{ flex: 1 }} />
        {readable && (
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => setStretch(readable)}
            style={{ fontSize: 11.5, padding: "3px 10px", whiteSpace: "nowrap" }}
          >
            Read this stretch
          </button>
        )}
        {canAll && (
          <button
            type="button"
            className="pk"
            aria-pressed={allLaps}
            title={`Every clean lap through ${cornerName(focused!)}, coloured from quicker to slower there`}
            onClick={() => onAllLaps(!allLaps)}
            style={{ ...chip, background: allLaps ? dim(18) : dim(6), fontWeight: allLaps ? 600 : 500 }}
          >
            Every clean lap · {clean.length}
          </button>
        )}
        {zoomed && (
          <button type="button" className="pk" onClick={wholeLap} style={chip}>
            Whole lap
          </button>
        )}
        <ChannelMenu page={page} keys={keys} built={built} onToggle={toggle} onReset={reset} />
        <Fine>
          Both laps against distance round the lap. The time gap on top is how far {nameB} was behind (above the middle
          line) or ahead (below) of {nameA}: the curve the map is coloured by and the card adds up. Drag across the traces
          to zoom in on a stretch, double-click for the whole lap, scroll to zoom about the pointer. Once zoomed, Read this
          stretch reads what is on screen against {nameA}. Click to move the marker. Channels adds more traces; the
          page&apos;s own input always stays. The table under the traces reads every trace at the marker.
        </Fine>
      </div>

      {state.stretch && stretchRead && (
        <div style={{ flex: "none", padding: "0 10px" }}>
          <StretchCard
            read={stretchRead}
            nameA={nameA}
            nameB={nameB}
            onZoom={() => onView(viewAround(state.stretch!.from, state.stretch!.to))}
            onClear={() => setStretch(null)}
          />
        </div>
      )}

      <div className={side ? "tp-body tp-split" : "tp-body"}>
        {page === "line" && (
          <aside className="tp-side" aria-label="The line on the track">
            <RacingLine layout="side" />
          </aside>
        )}
        {page === "grip" && bundle && (
          <aside className="tp-side scrollpane" aria-label="The G-circle">
            <GripSide card={card} />
          </aside>
        )}
        <div style={{ flex: 1, minWidth: 0, minHeight: 0, display: "flex", flexDirection: "column", gap: 6 }}>
          {mainMissing && (
            <div style={{ flex: "none", fontSize: 12, color: dim(55), padding: "0 4px" }}>
              {CHANNELS[PAGE_MAIN[page]].label}: {mainMissing}.
            </div>
          )}
          <Traces
            series={series}
            corners={corners}
            selected={selectedCornerId}
            onCorner={goCorner}
            n={n}
            view={view}
            onView={onView}
            cursor={state.cursor}
            onCursor={(p) => dispatch({ t: "cursor", cursor: p })}
            joins={joins}
            lapM={lapM}
            stretch={state.stretch}
          />
          <Readout
            series={series}
            i={i}
            nameA={nameA}
            nameB={nameB}
            where={`${lapM != null ? fmtDistance(pctAt(i, n) * lapM) : `${Math.round(pctAt(i, n) * 100)}% round`}${here ? ` · ${cornerName(here)}` : ""}`}
          />
          {every && <EveryLapTable every={every} />}
        </div>
      </div>
    </section>
  );
}

const fmtDistance = (m: number) => (m >= 1000 ? `${(m / 1000).toFixed(2)} km` : `${Math.round(m)} m`);

// ─── The channels menu ──────────────────────────────────────────────────────

const GROUPS: ChannelInfo["group"][] = ["Driver", "Engine", "Forces", "Track"];

function ChannelMenu({
  page,
  keys,
  built,
  onToggle,
  onReset,
}: {
  page: LapTab;
  keys: ChannelKey[];
  built: Record<ChannelKey, Built>;
  onToggle: (k: ChannelKey) => void;
  onReset: () => void;
}) {
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLButtonElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => {
      const t = e.target as Node;
      if (anchor.current?.contains(t) || pop.current?.contains(t)) return;
      setOpen(false);
    };
    const esc = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setOpen(false);
      e.preventDefault();
    };
    document.addEventListener("mousedown", away);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("mousedown", away);
      document.removeEventListener("keydown", esc);
    };
  }, [open]);
  const main = PAGE_MAIN[page];
  const extra = keys.length - 1;

  return (
    <>
      <button
        ref={anchor}
        type="button"
        className="pk"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        style={{
          display: "inline-flex",
          alignItems: "center",
          gap: 6,
          padding: "3px 8px",
          border: 0,
          borderRadius: "var(--radius-md)",
          fontSize: 11.5,
          color: dim(75),
          background: open ? dim(8) : "transparent",
          boxShadow: `inset 0 0 0 1px ${dim(open ? 18 : 12)}`,
          whiteSpace: "nowrap",
        }}
      >
        <SlidersHorizontal size={12} strokeWidth={2} />
        Channels{extra > 0 ? ` · ${keys.length}` : ""}
        <ChevronDown size={12} strokeWidth={2} color={dim(50)} />
      </button>
      {open && (
        <Floating
          ref={pop}
          anchor={anchor}
          align="right"
          role="dialog"
          aria-label="Channels"
          style={{
            zIndex: 60,
            width: 300,
            maxHeight: "70vh",
            overflowY: "auto",
            padding: 6,
            borderRadius: "var(--radius-md)",
            background: "var(--color-surface)",
            boxShadow: "var(--shadow-md)",
            fontSize: 12,
          }}
        >
          {GROUPS.map((g) => (
            <div key={g}>
              <div style={{ fontSize: 10.5, color: dim(42), padding: "6px 8px 2px", textTransform: "uppercase", letterSpacing: ".06em" }}>
                {g}
              </div>
              {CHANNEL_KEYS.filter((k) => CHANNELS[k].group === g).map((k) => {
                const c = CHANNELS[k];
                const b = built[k];
                const on = keys.includes(k);
                const own = k === main;
                const why = b.ok ? null : b.reason;
                return (
                  <label
                    key={k}
                    className="lrow"
                    style={{
                      display: "flex",
                      gap: 9,
                      alignItems: "flex-start",
                      padding: "5px 8px",
                      borderRadius: 6,
                      opacity: why ? 0.6 : 1,
                    }}
                  >
                    <input
                      type="checkbox"
                      checked={on && !why}
                      disabled={own || why != null}
                      onChange={() => onToggle(k)}
                      style={{ marginTop: 2, accentColor: CH.a }}
                    />
                    <span style={{ minWidth: 0 }}>
                      <span style={{ display: "block", color: on ? "var(--color-text)" : dim(65), fontWeight: 500 }}>
                        {c.label}
                        {own && <span style={{ color: dim(42), fontWeight: 400 }}> · this page&apos;s own</span>}
                      </span>
                      <span style={{ display: "block", fontSize: 11, color: dim(45), lineHeight: 1.4 }}>{why ?? c.blurb}</span>
                    </span>
                  </label>
                );
              })}
            </div>
          ))}
          <div style={{ display: "flex", padding: "8px 8px 4px", boxShadow: `inset 0 1px 0 ${dim(8)}`, marginTop: 4 }}>
            <button
              type="button"
              className="pk"
              onClick={onReset}
              style={{ ...chip, background: "transparent", color: dim(60), padding: "2px 0" }}
            >
              Back to {CHANNELS[main].label.toLowerCase()} and speed
            </button>
          </div>
        </Floating>
      )}
    </>
  );
}

// ─── The traces ─────────────────────────────────────────────────────────────

function Traces({
  series,
  corners,
  selected,
  onCorner,
  n,
  view,
  onView,
  cursor,
  onCursor,
  joins,
  lapM,
  stretch,
}: {
  series: Series[];
  corners: Corner[];
  selected: number | null;
  onCorner: (c: Corner) => void;
  n: number;
  view: View;
  onView: (v: View) => void;
  cursor: number;
  onCursor: (p: number) => void;
  joins: number[];
  lapM: number | null;
  stretch: Stretch | null;
}) {
  const bands = useMemo(() => cornerBands(corners), [corners]);
  const joinIdx = useMemo(() => new Set(joins.map((p) => sampleAt(p, n))), [joins, n]);
  const uid = useId().replace(/:/g, "");
  const clip = `tp-plot-${uid}`;

  const box = useRef<HTMLDivElement>(null);
  const svg = useRef<SVGSVGElement>(null);
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => {
      const w = Math.max(1, Math.floor(e.contentRect.width));
      const h = Math.max(1, Math.floor(e.contentRect.height));
      setSize((s) => (s && s.w === w && s.h === h ? s : { w, h }));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const W = size?.w ?? 0;
  const H = size?.h ?? 0;
  const plotW = Math.max(1, W - GUTTER - RIGHT);
  const plotTop = TOP;
  const plotBottom = Math.max(plotTop + 1, H - AXIS);
  const rects = useMemo(() => laneRects(series, plotTop, plotBottom, LANE_GAP), [series, plotTop, plotBottom]);
  const minH = minLanesHeight(series, LANE_GAP) + TOP + AXIS;

  const [v0, v1] = view;
  const xOfPct = (p: number) => GUTTER + ((p - v0) / (v1 - v0)) * plotW;
  const xOf = (k: number) => xOfPct(pctAt(k, n));
  const i0 = Math.floor(v0 * n - 0.5) - 1;
  const i1 = Math.ceil(v1 * n - 0.5) + 1;

  const paths = useMemo(() => {
    if (!size) return null;
    return series.map((s, k) => {
      const { y, h } = rects[k];
      const [lo, hi] = domainIn(s, i0, i1);
      const yOf = laneY(lo, hi, y, h);
      const draw = (vals: number[] | null, breaks: Set<number>) =>
        vals == null ? null : s.kind === "step" ? stepPath(vals, i0, i1, xOf, yOf) : linePath(vals, i0, i1, xOf, yOf, breaks);
      const lined = s.kind === "line" || s.kind === "step" || s.kind === "offset";
      return {
        others: lined && s.others ? s.others.map((o) => ({ d: draw(o.values, new Set()), color: o.color, lap: o.lap })) : [],
        marks: s.marks
          ? s.marks
              .filter((mk) => mk.i >= i0 && mk.i <= i1 && Number.isFinite(mk.v))
              .map((mk) => ({ x: xOf(mk.i), y: yOf(mk.v), color: mk.color, shape: mk.shape }))
          : [],
        a: lined ? draw(s.a, joinIdx) : null,
        b: lined ? draw(s.b, new Set()) : null,
        zero: lined && lo < 0 && hi > 0 ? yOf(0) : null,
        grid: lined ? ticks(lo, hi, Math.max(1, Math.floor(h / 30))).map((v) => ({ v, y: yOf(v) })) : [],
        runsA: !lined && s.a ? runs(s.a, i0, i1) : null,
        runsB: !lined && s.b ? runs(s.b, i0, i1) : null,
      };
    });
    // xOf depends only on the view, the size and n, all listed.
  }, [series, rects, size, v0, v1, n, joinIdx, i0, i1]);

  const axis = useMemo(() => {
    if (!size) return [];
    const count = Math.max(2, Math.floor(plotW / 90));
    if (lapM != null) return distanceTicks(v0 * lapM, v1 * lapM, count).map(({ m, label }) => ({ p: m / lapM, label }));
    return ticks(v0 * 100, v1 * 100, count).map((q) => ({ p: q / 100, label: `${q}%` }));
  }, [size, lapM, v0, v1, plotW]);

  /* Pointer: a click moves the cursor; a drag zooms to what it crossed. */
  const pctAtClient = (clientX: number) => {
    const r = svg.current?.getBoundingClientRect();
    if (!r) return null;
    return Math.min(1, Math.max(0, v0 + ((clientX - r.left - GUTTER) / plotW) * (v1 - v0)));
  };
  const drag = useRef<{ p0: number; x0: number; zooming: boolean } | null>(null);
  const [rubber, setRubber] = useState<[number, number] | null>(null);

  const live = useRef({ view, plotW, onView });
  live.current = { view, plotW, onView };
  useEffect(() => {
    const el = svg.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      const r = el.getBoundingClientRect();
      const { view: v, plotW: pw, onView: set } = live.current;
      const at = v[0] + ((e.clientX - r.left - GUTTER) / pw) * (v[1] - v[0]);
      if (at < v[0] || at > v[1]) return;
      e.preventDefault();
      const sideways = e.shiftKey ? e.deltaY : e.deltaX;
      if (Math.abs(sideways) > Math.abs(e.shiftKey ? 0 : e.deltaY)) set(panView(v, (sideways / pw) * (v[1] - v[0])));
      else set(zoomView(v, at, e.deltaY > 0 ? 1.25 : 0.8));
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [size]);

  const cursorX = cursor >= v0 && cursor <= v1 ? xOfPct(cursor) : null;

  return (
    <div ref={box} style={{ flex: "1 0 auto", minHeight: minH, position: "relative" }}>
      {size && paths && (
        <svg
          ref={svg}
          width={W}
          height={H}
          viewBox={`0 0 ${W} ${H}`}
          role="img"
          aria-label="Traces against distance"
          style={{ position: "absolute", inset: 0, display: "block", cursor: "crosshair", userSelect: "none", touchAction: "pan-y" }}
          onPointerDown={(e) => {
            if (e.button !== 0) return;
            const p = pctAtClient(e.clientX);
            if (p == null) return;
            drag.current = { p0: p, x0: e.clientX, zooming: false };
            e.currentTarget.setPointerCapture(e.pointerId);
          }}
          onPointerMove={(e) => {
            const d = drag.current;
            if (!d) return;
            const p = pctAtClient(e.clientX);
            if (p == null) return;
            if (!d.zooming && Math.abs(e.clientX - d.x0) > 5) d.zooming = true;
            if (d.zooming) setRubber([Math.min(d.p0, p), Math.max(d.p0, p)]);
          }}
          onPointerUp={(e) => {
            const d = drag.current;
            drag.current = null;
            setRubber(null);
            if (!d) return;
            const p = pctAtClient(e.clientX);
            if (p == null) return;
            if (d.zooming) onView(viewAround(d.p0, p));
            else onCursor(p);
          }}
          onPointerCancel={() => {
            drag.current = null;
            setRubber(null);
          }}
          onDoubleClick={() => onView([0, 1])}
        >
          <defs>
            <clipPath id={clip}>
              <rect x={GUTTER} y={0} width={plotW} height={H} />
            </clipPath>
          </defs>

          {/* Corner bands, behind everything, with their names on top. */}
          <g clipPath={`url(#${clip})`}>
            {bands.map((band, k) => {
              const on = band.id === selected;
              const x0 = xOfPct(band.from);
              const x1 = xOfPct(band.to);
              const corner = corners.find((q) => q.id === band.id)!;
              return (
                <g key={k}>
                  <rect x={x0} y={plotTop} width={Math.max(0, x1 - x0)} height={plotBottom - plotTop} fill={inkA(on ? 0.075 : 0.03)} />
                  {/* A corner whose band ends before the view starts has no
                      name on screen: held at the edge, names pile up there. */}
                  {band.labelled && x1 > GUTTER + 14 && (
                    <text
                      x={Math.max(GUTTER + 2, x0 + 2)}
                      y={11}
                      fontSize={10}
                      fontWeight={on ? 600 : 500}
                      fill={on ? "var(--color-text)" : dim(48)}
                      style={{ cursor: "pointer" }}
                      onPointerDown={(e) => e.stopPropagation()}
                      onClick={() => onCorner(corner)}
                    >
                      {cornerLabel(corner)}
                    </text>
                  )}
                </g>
              );
            })}
          </g>

          {/* The stretch being read, over the bands and under the lines. */}
          {stretch && (
            <g clipPath={`url(#${clip})`} style={{ pointerEvents: "none" }}>
              <rect
                x={xOfPct(stretch.from)}
                y={plotTop}
                width={Math.max(1, xOfPct(stretch.to) - xOfPct(stretch.from))}
                height={plotBottom - plotTop}
                fill="var(--color-text)"
                opacity={0.06}
              />
            </g>
          )}

          {series.map((s, k) => {
            const { y, h } = rects[k];
            const p = paths[k];
            const strips = s.kind === "flag" || s.kind === "code";
            return (
              <g key={s.key}>
                <rect x={GUTTER} y={y} width={plotW} height={h} fill="none" stroke={dim(7)} />
                {p.grid.map((g) => (
                  <g key={g.v}>
                    <line x1={GUTTER} x2={GUTTER + plotW} y1={g.y} y2={g.y} stroke={dim(5)} />
                    <text
                      x={GUTTER - 5}
                      y={g.y - y < 6 ? g.y + 8 : y + h - g.y < 6 ? g.y - 1 : g.y + 3}
                      fontSize={9}
                      textAnchor="end"
                      fill={dim(34)}
                      className="num"
                    >
                      {s.fmt(g.v)}
                    </text>
                  </g>
                ))}
                {p.zero != null && (
                  <line
                    x1={GUTTER}
                    x2={GUTTER + plotW}
                    y1={p.zero}
                    y2={p.zero}
                    // The line's zero IS lap A's line: drawn in A's colour.
                    stroke={s.key === "line" ? CH.a : dim(s.key === "gap" ? 26 : 12)}
                    strokeOpacity={s.key === "line" ? 0.7 : 1}
                  />
                )}
                <g clipPath={`url(#${clip})`}>
                  {/* Every clean lap at the corner, under laps A and B. */}
                  {p.others.map((o) =>
                    o.d ? <path key={o.lap} d={o.d} fill="none" stroke={o.color} strokeWidth={1} strokeOpacity={0.8} strokeLinejoin="round" /> : null,
                  )}
                  {s.key === "gap" && p.a ? (
                    <GapCurve id={`${clip}-gap`} d={p.a} zero={p.zero ?? y + h / 2} y={y} h={h} x0={GUTTER} w={plotW} />
                  ) : strips ? (
                    <Strips s={s} runsA={p.runsA} runsB={p.runsB} y={y} xOf={xOf} />
                  ) : (
                    <>
                      {p.b && <path d={p.b} fill="none" stroke={CH.b} strokeWidth={1.3} strokeLinejoin="round" />}
                      {p.a && (
                        <path d={p.a} fill="none" stroke={s.kind === "offset" ? CH.b : CH.a} strokeWidth={1.3} strokeLinejoin="round" />
                      )}
                    </>
                  )}
                </g>
                {p.marks.length > 0 && (
                  <g clipPath={`url(#${clip})`} style={{ pointerEvents: "none" }}>
                    {p.marks.map((mk, k) =>
                      mk.shape === "square" ? (
                        <rect key={k} x={mk.x - 3} y={mk.y - 3} width={6} height={6} fill={mk.color} stroke="var(--color-surface)" strokeWidth={1.5} />
                      ) : (
                        <circle key={k} cx={mk.x} cy={mk.y} r={3.2} fill={mk.color} stroke="var(--color-surface)" strokeWidth={1.5} />
                      ),
                    )}
                  </g>
                )}
                {strips && (
                  <>
                    <text x={GUTTER - 5} y={y + 20} fontSize={9} textAnchor="end" fill={CH.a}>
                      A
                    </text>
                    <text x={GUTTER - 5} y={y + 31} fontSize={9} textAnchor="end" fill={TEXT.b}>
                      B
                    </text>
                  </>
                )}
                <LaneLabel s={s} x={GUTTER + 5} y={y + 11} />
              </g>
            );
          })}

          {/* Joins in lap A when it is the joined ideal lap. */}
          <g clipPath={`url(#${clip})`}>
            {joins.map((p, k) => {
              const x = xOfPct(p);
              return <line key={k} x1={x} x2={x} y1={plotTop} y2={plotBottom} stroke={dim(40)} strokeDasharray="3 3" />;
            })}
          </g>

          {axis.map((t) => {
            const x = xOfPct(t.p);
            if (x < GUTTER - 0.5 || x > GUTTER + plotW + 0.5) return null;
            return (
              <g key={t.p}>
                <line x1={x} x2={x} y1={plotBottom} y2={plotBottom + 3} stroke={dim(25)} />
                <text x={x} y={plotBottom + 13} fontSize={9} textAnchor="middle" fill={dim(38)} className="num">
                  {t.label}
                </text>
              </g>
            );
          })}

          {rubber && (
            <rect
              x={xOfPct(rubber[0])}
              y={plotTop}
              width={Math.max(1, xOfPct(rubber[1]) - xOfPct(rubber[0]))}
              height={plotBottom - plotTop}
              fill={CH.a}
              fillOpacity={0.1}
              stroke={CH.a}
              strokeOpacity={0.5}
              style={{ pointerEvents: "none" }}
            />
          )}

          {cursorX != null && (
            <line x1={cursorX} x2={cursorX} y1={plotTop} y2={plotBottom} stroke="var(--color-text)" strokeOpacity={0.55} />
          )}
        </svg>
      )}
    </div>
  );
}

/** A flag's or a code's strips: one per lap, blank where the lap reads
 *  nothing, and a note where the lap does not record the channel at all. */
function Strips({
  s,
  runsA,
  runsB,
  y,
  xOf,
}: {
  s: Series;
  runsA: { from: number; to: number; v: number }[] | null;
  runsB: { from: number; to: number; v: number }[] | null;
  y: number;
  xOf: (i: number) => number;
}) {
  const ink = (v: number, lap: "a" | "b") => (s.kind === "flag" ? (v > 0 ? (lap === "a" ? CH.a : CH.b) : null) : surfaceInk(v));
  const strip = (rs: typeof runsA, top: number, lap: "a" | "b") =>
    rs == null ? (
      <text x={GUTTER + 4} y={top + 8} fontSize={9} fill={dim(38)}>
        not recorded on this lap
      </text>
    ) : (
      rs.map((r, k) => {
        const c = ink(r.v, lap);
        if (!c) return null;
        // Each sample covers half the way to its neighbours.
        const x0 = (xOf(r.from - 1) + xOf(r.from)) / 2;
        const x1 = (xOf(r.to) + xOf(r.to + 1)) / 2;
        return <rect key={k} x={x0} y={top} width={Math.max(1, x1 - x0)} height={9} rx={1.5} fill={c} fillOpacity={0.85} />;
      })
    );
  return (
    <>
      {strip(runsA, y + 13, "a")}
      {strip(runsB, y + 24, "b")}
    </>
  );
}

/** A lane's name and unit, and for an offset what above the line means. */
function LaneLabel({ s, x, y }: { s: Series; x: number; y: number }) {
  const hint =
    s.key === "gap" ? "above: B behind" : s.key === "line" ? "above: B left of A" : s.key === "surface" ? "kerb, white line, off" : "";
  return (
    <text
      x={x}
      y={y}
      fontSize={10}
      stroke="var(--color-surface)"
      strokeWidth={3}
      paintOrder="stroke"
      strokeLinejoin="round"
      style={{ pointerEvents: "none" }}
    >
      <tspan fill={dim(66)} fontWeight={500}>
        {s.label}
      </tspan>
      {unitAfter(s.label, s.unit) && <tspan fill={dim(38)}> {s.unit}</tspan>}
      {hint && <tspan fill={dim(36)} dx={8}>{hint}</tspan>}
    </text>
  );
}

/** The gap: one line, red above zero (lap B behind) and green below. */
function GapCurve({ id, d, zero, y, h, x0, w }: { id: string; d: string; zero: number; y: number; h: number; x0: number; w: number }) {
  return (
    <>
      <defs>
        <clipPath id={`${id}-up`}>
          <rect x={x0} y={y} width={w} height={Math.max(0, zero - y)} />
        </clipPath>
        <clipPath id={`${id}-dn`}>
          <rect x={x0} y={zero} width={w} height={Math.max(0, y + h - zero)} />
        </clipPath>
      </defs>
      <path d={d} fill="none" stroke={CH.loss} strokeWidth={1.4} clipPath={`url(#${id}-up)`} />
      <path d={d} fill="none" stroke={CH.gain} strokeWidth={1.4} clipPath={`url(#${id}-dn)`} />
    </>
  );
}

// ─── The table under the traces ─────────────────────────────────────────────

function Readout({ series, i, nameA, nameB, where }: { series: Series[]; i: number; nameA: string; nameB: string; where: string }) {
  return (
    <div className="tp-readout" style={{ flex: "none", minWidth: 0, maxWidth: 760 }}>
      <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 12 }}>
        <caption style={{ textAlign: "left", fontSize: 11, color: dim(50), padding: "0 0 4px 2px" }}>
          At the marker: <span className="num" style={{ color: dim(75) }}>{where}</span>
        </caption>
        <thead>
          <tr style={{ color: dim(45), fontSize: 10.5, textAlign: "right" }}>
            <th style={{ fontWeight: 400, textAlign: "left" }}>channel</th>
            <th style={{ fontWeight: 400 }}>
              <Swatch color={CH.a} />
              {nameA}
            </th>
            <th style={{ fontWeight: 400 }}>
              <Swatch color={CH.b} />
              {nameB}
            </th>
            <th style={{ fontWeight: 400 }} title={`${nameB} against ${nameA}`}>
              B − A
            </th>
          </tr>
        </thead>
        <tbody>
          {series.map((s) => {
            const r = readAt(s, i);
            return (
              <tr key={s.key} style={{ boxShadow: `inset 0 -1px 0 ${dim(6)}` }}>
                <td style={{ color: dim(70), padding: "3px 2px", whiteSpace: "nowrap" }}>
                  {s.label}
                  {unitAfter(s.label, s.unit) && <span style={{ color: dim(38) }}> {s.unit}</span>}
                </td>
                <td className="num" style={cell()}>
                  {r.a}
                </td>
                <td className="num" style={cell()}>
                  {r.b}
                </td>
                <td className="num" style={{ ...cell(), color: s.key === "gap" ? gapTone(s.a?.[i]) : dim(80) }}>
                  {r.diff ?? ""}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

const gapTone = (v: number | undefined) =>
  v == null || !Number.isFinite(v) || Math.abs(v) < MATCHED_BAND_S ? dim(75) : v > 0 ? TEXT.loss : TEXT.gain;

const cell = (): React.CSSProperties => ({ textAlign: "right", padding: "3px 4px", whiteSpace: "nowrap", color: dim(80) });

/** Every clean lap at the focused corner, read side by side: the quickest
 *  third against the slowest, all of them, and the range; then one sentence
 *  on what set the quicker third apart, or that nothing did. */
function EveryLapTable({ every }: { every: EveryLap }) {
  const n = every.laps.length;
  return (
    <section aria-label="Every clean lap at the corner" className="every-lap">
      <p className="every-say">{every.say}</p>
      <div role="table" className="every-table num">
        <div role="row" className="et-head">
          <span role="columnheader" />
          <span role="columnheader">quickest {every.third || "—"}</span>
          <span role="columnheader">slowest {every.third || "—"}</span>
          <span role="columnheader">all {n}</span>
          <span role="columnheader">range</span>
        </div>
        {every.rows.map((r) => (
          <div role="row" key={r.label}>
            <span role="rowheader">{r.label}</span>
            <span role="cell">{r.quick ?? "—"}</span>
            <span role="cell">{r.slow ?? "—"}</span>
            <span role="cell">{r.all}</span>
            <span role="cell">{r.range}</span>
          </div>
        ))}
      </div>
      <Fine>
        Every clean lap of this session through {cornerName(every.corner)}, each read the way the card reads a corner and
        put in order by its time there: green the quicker, red the slower. ● is where a lap started braking (on the brake
        trace when the page shows it) and ■ its slowest point, on the speed trace. On the time gap each lap&apos;s line is moved to meet {"lap B's"} where this
        corner&apos;s share of the lap begins, so the spread is this corner&apos;s. Each third&apos;s figure is its middle
        lap&apos;s reading. Thirds need {MIN_FOR_THIRDS} laps. A reading sets the quicker third apart only when the two thirds differ by
        at least {NOTICE_METRES} m or {SEPARATE_KMH} km/h, and by at least {Math.round(SEPARATE_SPREAD * 100)}% of how
        widely the middle half of the laps vary. Your own laps only.
      </Fine>
    </section>
  );
}

function Swatch({ color }: { color: string }) {
  return <span style={{ display: "inline-block", width: 8, height: 3, borderRadius: 2, background: color, marginRight: 5, verticalAlign: "middle" }} />;
}

// ─── The Grip page's side ───────────────────────────────────────────────────

function GripSide({ card }: { card: Card }) {
  const { bundle } = useProctor();
  const evB = useMemo(() => bundle?.events.filter((e) => e.lap_number === card.lapB) ?? [], [bundle, card.lapB]);
  if (!bundle) return null;
  if (bundle.traction.envelope.length === 0) {
    return (
      <div style={{ fontSize: 12.5, color: dim(50), padding: 8 }}>
        {bundle.absences.find((x) => x.key === "traction_circle")?.reason ?? "No G-circle was computed for this session."}
      </div>
    );
  }
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 10, minWidth: 0 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
        <span style={{ font: "500 12.5px var(--font-heading)" }}>G-circle</span>
        <span style={{ fontSize: 11, color: dim(45) }}>slips on lap {card.lapB} on the rim</span>
        <span style={{ flex: 1 }} />
        <Fine>
          Each dot is a moment of a clean lap this session: across is cornering force, up is accelerating, down is
          braking. The outline is the edge of what you used: your grip, not the car&apos;s limit. A tick outside it is a
          lockup or wheelspin, placed in the direction the car was being pushed when the wheel let go.
        </Fine>
      </div>
      <TractionCircle traction={bundle.traction} events={evB} height={340} />
      <SlipList events={evB} corners={bundle.corners} />
    </div>
  );
}

// ─── Small pieces ───────────────────────────────────────────────────────────

function Key({ color, children }: { color: string; children: React.ReactNode }) {
  return (
    <span style={{ display: "inline-flex", alignItems: "center", gap: 5, whiteSpace: "nowrap", minWidth: 0, flex: "none", fontSize: 11.5, color: dim(60) }}>
      <span style={{ width: 12, height: 3, borderRadius: 2, background: color, flex: "none" }} />
      <span style={{ overflow: "hidden", textOverflow: "ellipsis", maxWidth: 160 }}>{children}</span>
    </span>
  );
}

const chip: React.CSSProperties = {
  padding: "2px 8px",
  border: 0,
  borderRadius: 6,
  fontSize: 11,
  color: "var(--color-text)",
  background: dim(7),
  whiteSpace: "nowrap",
  flex: "none",
};
