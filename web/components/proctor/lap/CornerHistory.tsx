"use client";

/* Corner history (2026-12-14).
 *
 * One corner of this session beside the same corner in each of the driver's
 * other sessions in this car on this layout, each by that session's quickest
 * clean lap. The time through it is drawn session by session in date order,
 * this session in lap A's colour; the table under it carries every number,
 * the ones the chart does not draw included (slowest point, brake point,
 * exit speed), and is how the chart reads without a pointer.
 *
 * Behind each session's point, faintly, every one of its clean laps through
 * the corner, and the middle half of them as a bar (lib/proctor/consistency):
 * how widely the session's laps spread there, beside how quick its best was.
 *
 * A row, or a point on the chart, also sets that session's lap as A: every
 * view then compares against it (store "against", the Phase 2 picker). A
 * marks the row whose lap is A, and the chart draws that session in lap A's
 * colour, whichever session it is.
 *
 * Every number is the server's (app/api/session/[id]/history, measured by
 * lib/proctor/history.ts). The panel invents none and grades none: the
 * driver's own sessions side by side, described. */

import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";

import Fine from "@/components/proctor/lap/Fine";
import { CH, CONTEXT_INK, INK, dim, inkA } from "@/lib/proctor/channels";
import { MIN_SPREAD_LAPS, fmtMid, spreadCeiling, spreadOf, swarmLanes } from "@/lib/proctor/consistency";
import { cornerLabel } from "@/lib/proctor/cornerNames";
import { loadHistoryShared } from "@/lib/proctor/historyCache";
import { fmtDay, kmh } from "@/lib/proctor/format";
import {
  SPREAD_LAP_LIMIT,
  cornerRows,
  historyPick,
  historySentence,
  isLapA,
  summarize,
  timeDomain,
  type CornerHistory as History,
  type CornerMark,
  type CornerRow,
  type HistoryLap,
} from "@/lib/proctor/history";
import { niceStep, ticks } from "@/lib/proctor/lapTraces";
import { pickCorner, useProctor } from "@/lib/proctor/store";

/** Every session but this one (channels.CONTEXT_INK). */
const CONTEXT = CONTEXT_INK;
/** This session when another session's lap is A: the text ink, lighter than
 *  every other session's gray, and still not lap A's colour. */
const HERE = inkA(0.86);

type Load = { id: string; history: History } | { id: string; error: string };
type Timed = CornerRow & { mark: CornerMark };

export default function CornerHistory() {
  const { bundle, selectedCornerId, dispatch, state } = useProctor();
  const sessionId = bundle ? String(bundle.session.id) : null;
  const reference = bundle?.session.role === "reference";
  const [load, setLoad] = useState<Load | null>(null);

  useEffect(() => {
    if (!sessionId || reference) return;
    let live = true;
    loadHistoryShared(sessionId).then(
      (history) => live && setLoad({ id: sessionId, history }),
      (e: unknown) => live && setLoad({ id: sessionId, error: e instanceof Error ? e.message : String(e) }),
    );
    return () => {
      live = false;
    };
  }, [sessionId, reference]);

  const corners = useMemo(() => bundle?.corners ?? [], [bundle]);
  const found = corners.findIndex((c) => c.id === selectedCornerId);
  const index = found < 0 ? 0 : found;
  const corner = corners[index] ?? null;
  const step = (d: number) => {
    if (corners.length === 0) return;
    dispatch(pickCorner(corners, corners[(index + d + corners.length) % corners.length].id));
  };

  // Only ever the open session's answer: a switch of session shows the
  // reading state, never the last session's rows.
  const got = load && load.id === sessionId ? load : null;
  const history = got && "history" in got ? got.history : null;
  const rows = useMemo(() => (history && corner ? cornerRows(history, corner.id) : []), [history, corner]);
  const summary = useMemo(() => summarize(rows), [rows]);
  const timed = useMemo(() => rows.filter((r): r is Timed => r.mark != null), [rows]);
  // Every clean lap of each charted session through this corner, where read.
  const lapTimes = useMemo(() => (corner ? timed.map((r) => r.lap.times?.[corner.id] ?? null) : []), [timed, corner]);
  // Which row's lap every view compares against, and choosing another.
  const isA = (lap: HistoryLap) => isLapA(lap, state.against, state.lapA);
  const choose = (lap: HistoryLap) => {
    if (!isA(lap)) for (const a of historyPick(lap, corner?.id ?? null)) dispatch(a);
  };

  const say = (text: string) => <p style={{ margin: 0, fontSize: 12.5, lineHeight: 1.5, color: dim(62) }}>{text}</p>;
  let body: React.ReactNode;
  if (reference) body = say("This is a reference lap, so it has no history of yours.");
  else if (corners.length === 0) body = say("No corners were found on this lap, so there is nothing to follow across sessions.");
  else if (!got) body = say("Reading your sessions in this car here…");
  else if ("error" in got)
    body = (
      <>
        {say("Your other sessions here could not be read.")}
        <p style={{ margin: 0, fontSize: 11.5, color: dim(42) }}>{got.error}</p>
      </>
    );
  else if (rows.length === 0) body = say("No clean lap in this car here has a trace to read yet.");
  else
    body = (
      <>
        {say(historySentence(summary))}
        {timed.length > 1 && (
          <Chart
            rows={timed}
            times={lapTimes}
            label={corner ? cornerLabel(corner) : "this corner"}
            aIndex={timed.findIndex((r) => isA(r.lap))}
            onPick={(i) => choose(timed[i].lap)}
          />
        )}
        <Table
          rows={rows}
          alone={timed.length <= 1}
          metres={history?.metres ?? true}
          cornerId={corner?.id ?? null}
          lifted={corner?.kind === "lift"}
          spreadCapped={history?.spreadCapped ?? false}
          isA={isA}
          onPick={choose}
        />
      </>
    );

  return (
    <section
      aria-label="Corner history"
      style={{
        flex: 1,
        minHeight: 0,
        display: "flex",
        flexDirection: "column",
        gap: 8,
        padding: "8px 12px 10px",
        // A panel shorter than the chart and table need scrolls, rather than
        // losing the table, which is the only place every number is.
        overflowY: "auto",
      }}
    >
      <div style={{ flex: "none", display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}>
        <button type="button" className="pk" aria-label="Previous corner" onClick={() => step(-1)} style={arrow}>
          <ChevronLeft size={15} />
        </button>
        <span style={{ font: "500 15px var(--font-heading)", minWidth: 40, textAlign: "center" }}>
          {corner ? cornerLabel(corner) : "—"}
        </span>
        <button type="button" className="pk" aria-label="Next corner" onClick={() => step(1)} style={arrow}>
          <ChevronRight size={15} />
        </button>
        {corner?.name && (
          <span
            style={{ fontSize: 12, color: dim(55), minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}
          >
            {corner.name}
          </span>
        )}
        <span style={{ flex: 1 }} />
        <Fine width={330}>
          <p style={{ margin: "0 0 6px" }}>
            One row per session of yours in this car on this layout, each by its quickest clean lap, read through this
            session&apos;s corner and metre scale, so every row is the same stretch of road measured the same way.
          </p>
          <p style={{ margin: "0 0 6px" }}>
            <b>time</b>: across the stretch the report card gives this corner (the corner and a little road either
            side, stopped halfway to the next one), by the lap&apos;s own clock, read between its 60 ticks a second. ≈
            marks a clock rebuilt from speed and path, for a lap read in before the clock was kept: less exact.
          </p>
          <p style={{ margin: "0 0 6px" }}>
            <b>slowest</b>: the lowest speed in this turn; <b>apex</b> instead for a bend your best lap lifted
            through without slowing much, where speed can climb all the way round, so its speed is read where the line
            is tightest. <b>brakes</b>: metres before the apex the brake went on; — where the lap did not brake for this
            turn. <b>exit</b>: the speed where the stretch ends.
          </p>
          <p style={{ margin: "0 0 6px" }}>
            <b>spread</b>: how widely the session&apos;s clean laps spread through this corner, as the middle half of
            them (25th to 75th percentile) in seconds; — under {MIN_SPREAD_LAPS} clean laps. On the chart the faint dots
            are those laps, the shaded bar their middle half and the tick in it the middle lap. The line joins each
            session&apos;s quickest lap, which is not always its quickest through this corner. A lap far slower than the
            rest of its session is left off the top, marked ▴.
          </p>
          <p style={{ margin: "0 0 6px" }}>
            Click a row or a point to set that lap as <b>A</b>: every view then compares against it.
          </p>
          <p style={{ margin: 0 }}>
            Fuel, tyres, temperature and rubber differ between sessions: this shows what each lap did, not why.
            {history?.capped ? " More sessions match than were read; these are the quickest of them." : ""}
            {history && !history.metres ? " This layout's length is not known, so no brake point has metres." : ""}
            {history?.spreadCapped
              ? ` Spreads were read for the newest sessions, ${SPREAD_LAP_LIMIT} laps at most; older ones show —.`
              : ""}
          </p>
        </Fine>
      </div>
      {body}
    </section>
  );
}

const arrow: React.CSSProperties = {
  width: 26,
  height: 26,
  borderRadius: 7,
  border: 0,
  display: "grid",
  placeItems: "center",
  color: dim(70),
  background: dim(6),
};

// ─── The chart ──────────────────────────────────────────────────────────────

/* Drawn at the size it is shown at, measured, so its text is real 10px text.
   Sessions sit evenly in date order, not on a calendar: two sessions an hour
   apart would otherwise sit on top of each other. */
const L = 40;
const R = 14;
const T = 26;
const B = 20;
const MIN_H = 120;
/** A single lap's dot behind a session's point. */
const DOT = 1.8;

function Chart({
  rows,
  times,
  label,
  aIndex,
  onPick,
}: {
  rows: Timed[];
  /** Every clean lap of each row's session through the corner, seconds; null
   *  where not read. */
  times: (number[] | null)[];
  label: string;
  /** The row whose lap is A, or -1. */
  aIndex: number;
  onPick: (i: number) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [{ W, H }, setSize] = useState({ W: 360, H: 160 });
  const [hover, setAt] = useState<number | null>(null);
  /* How the chart is being read. A tap shows a session's numbers and a
     mouse click chooses it; on a touchscreen the table's rows choose, so
     reading the chart never changes lap A by accident. */
  const [via, setVia] = useState<"mouse" | "touch" | "key">("mouse");
  const viaIs = (v: "mouse" | "touch" | "key") => setVia((p) => (p === v ? p : v));

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => {
      const next = { W: Math.max(220, Math.round(e.contentRect.width)), H: Math.max(MIN_H, Math.round(e.contentRect.height)) };
      setSize((s) => (s.W === next.W && s.H === next.H ? s : next));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const m = rows.length;
  // The corner can change under a focused chart ([ and ]): a stale index is dropped.
  const at = hover != null && hover < m ? hover : null;
  const spreads = useMemo(() => times.map((t) => (t ? spreadOf(t) : null)), [times]);
  const g = useMemo(() => {
    // Every lap on the scale, up to each session's fence: a lap with a
    // moment in it is left off the top (consistency.spreadCeiling).
    const ceiling = spreadCeiling(times);
    const laps = times.flatMap((t) => t ?? []).filter((v) => ceiling == null || v <= ceiling);
    const [lo, hi] = timeDomain([...rows.map((r) => r.mark.timeS), ...laps]);
    const count = H >= 220 ? 4 : 3;
    const dp = Math.max(0, -Math.floor(Math.log10(niceStep(hi - lo, count)) + 1e-9));
    // Clouds need room either side of the first and last sessions.
    const inset = times.some((t) => t && t.length > 1) ? 10 : 0;
    const span = W - L - R - 2 * inset;
    const X = (i: number) => (m === 1 ? (L + W - R) / 2 : L + inset + (i / (m - 1)) * span);
    const Y = (v: number) => T + (1 - (v - lo) / (hi - lo)) * (H - T - B);
    const path = rows.map((r, i) => `${i ? "L" : "M"}${X(i).toFixed(1)},${Y(r.mark.timeS).toFixed(1)}`).join("");
    // Each session's laps as dots in lanes either side of its x, as many
    // lanes as the room between sessions allows; none below 6 px of room.
    const room = span / Math.max(1, m - 1);
    const lanes = room >= 30 ? 5 : room >= 14 ? 3 : room >= 6 ? 1 : 0;
    const clouds = times.map((t, i) => {
      if (!t) return null;
      const on = t.filter((v) => v <= hi);
      const ys = on.map(Y);
      const lane = lanes ? swarmLanes(ys, 2 * DOT + 0.6, lanes) : [];
      return {
        dots: lanes ? ys.map((y, k) => ({ x: X(i) + lane[k] * (2 * DOT + 0.6), y })) : [],
        above: t.length - on.length,
      };
    });
    const bar = Math.max(3, Math.min(14, room * 0.6));
    return { X, Y, yt: ticks(lo, hi, count), dp, path, lo, hi, inset, span, clouds, bar };
  }, [rows, times, W, H, m]);

  const open = rows.findIndex((r) => r.lap.open);
  // The oldest on a tie, as the sentence above names it (history.summarize).
  const quick = rows.reduce((q, r, i) => (r.mark.timeS < rows[q].mark.timeS ? i : q), 0);
  // Past about one dot per 9 px the dots touch: only the ones named are drawn.
  const roomy = (W - L - R) / Math.max(1, m - 1) >= 9;
  const nearest = (x: number) => Math.max(0, Math.min(m - 1, Math.round(((x - L - g.inset) / g.span) * (m - 1))));
  const move = (to: number) => setAt(Math.max(0, Math.min(m - 1, to)));

  // Direct labels on the dots the sentence names and on lap A's, kept off
  // each other: left to right, a label that would sit on the one before it
  // moves to the other side of its dot.
  const anchor = (x: number) => (x < L + 24 ? "start" : x > W - R - 24 ? "end" : "middle");
  const labels = [...new Set([open, quick, aIndex].filter((i) => i >= 0))]
    .map((i) => {
      const x = g.X(i);
      const y = g.Y(rows[i].mark.timeS);
      return { i, x, y, below: y - 9 < T + 2 };
    })
    .sort((p, q) => p.x - q.x);
  for (let k = 1; k < labels.length; k++) {
    const [p, q] = [labels[k - 1], labels[k]];
    if (Math.abs(p.x - q.x) < 48 && Math.abs(p.y - q.y) < 16 && p.below === q.below) q.below = !q.below;
  }

  const t = (v: number) => v.toFixed(2);
  const sel = at == null ? null : rows[at];
  const tipLeft = at != null && g.X(at) < W * 0.6;
  const openRow = open >= 0 ? rows[open] : null;
  const aria =
    `Time through ${label} in ${m} sessions, oldest first: from ${t(Math.min(...rows.map((r) => r.mark.timeS)))} ` +
    `to ${t(Math.max(...rows.map((r) => r.mark.timeS)))} s` +
    (openRow ? `; this session ${t(openRow.mark.timeS)} s.` : ".");

  return (
    <div
      ref={box}
      tabIndex={0}
      role="group"
      aria-label={`${aria} Arrow keys step through the sessions; Enter sets one's lap as A.`}
      onFocus={() => setAt((i) => (i != null && i < m ? i : open >= 0 ? open : m - 1))}
      onBlur={() => setAt(null)}
      onKeyDown={(e) => {
        viaIs("key");
        if ((e.key === "Enter" || e.key === " ") && at != null) {
          onPick(at);
          e.preventDefault();
          e.stopPropagation();
          return;
        }
        const to =
          e.key === "ArrowLeft" ? (at ?? m) - 1 : e.key === "ArrowRight" ? (at ?? -1) + 1 : e.key === "Home" ? 0 : e.key === "End" ? m - 1 : null;
        if (to != null) {
          move(to);
          e.preventDefault();
          e.stopPropagation();
        } else if (e.key === "Escape" && at != null) {
          setAt(null);
          e.stopPropagation();
        }
      }}
      style={{ position: "relative", flex: "1 0 auto", minHeight: MIN_H, outlineOffset: 2, borderRadius: 6 }}
    >
      <svg
        width={W}
        height={H}
        style={{ position: "absolute", inset: 0, display: "block", touchAction: "pan-y", cursor: "pointer" }}
        aria-hidden
        onPointerMove={(e) => {
          viaIs(e.pointerType === "touch" ? "touch" : "mouse");
          setAt(nearest(e.clientX - e.currentTarget.getBoundingClientRect().left));
        }}
        onPointerDown={(e) => {
          viaIs(e.pointerType === "touch" ? "touch" : "mouse");
          setAt(nearest(e.clientX - e.currentTarget.getBoundingClientRect().left));
        }}
        /* A finger "leaves" as it lifts, before the tap focuses the chart;
           clearing then sent the tooltip to this session instead of the one
           tapped. A touch keeps its session until the chart loses focus. */
        onPointerLeave={(e) => e.pointerType !== "touch" && setAt(null)}
        onClick={(e) => {
          if (via !== "touch") onPick(nearest(e.clientX - e.currentTarget.getBoundingClientRect().left));
        }}
      >
        {g.yt.map((v) => (
          <g key={v}>
            <line x1={L} x2={W - R} y1={g.Y(v)} y2={g.Y(v)} stroke={inkA(0.06)} />
            <text x={L - 6} y={g.Y(v) + 3} textAnchor="end" fontSize={10} fill={inkA(0.38)} className="num">
              {v.toFixed(g.dp)}
            </text>
          </g>
        ))}
        <text x={4} y={11} fontSize={10} fill={inkA(0.36)}>
          s
        </text>
        <text x={g.X(0)} y={H - 5} textAnchor="start" fontSize={10} fill={inkA(0.36)}>
          {fmtDay(rows[0].lap.recorded_at)}
        </text>
        <text x={g.X(m - 1)} y={H - 5} textAnchor="end" fontSize={10} fill={inkA(0.36)}>
          {fmtDay(rows[m - 1].lap.recorded_at)}
        </text>

        {open >= 0 && (
          <g>
            <line x1={g.X(open)} x2={g.X(open)} y1={T - 4} y2={H - B} stroke={inkA(0.16)} strokeDasharray="3 3" />
            <text x={g.X(open)} y={12} textAnchor={anchor(g.X(open))} fontSize={10} fill={inkA(0.5)}>
              this session
            </text>
          </g>
        )}
        {at != null && <line x1={g.X(at)} x2={g.X(at)} y1={T - 4} y2={H - B} stroke={inkA(0.28)} />}

        {spreads.map((sp, i) =>
          sp ? (
            <g key={`band${rows[i].lap.session_id}`}>
              <rect
                x={g.X(i) - g.bar / 2}
                y={g.Y(sp.q3)}
                width={g.bar}
                height={Math.max(2, g.Y(sp.q1) - g.Y(sp.q3))}
                rx={2}
                fill={inkA(i === at ? 0.13 : 0.08)}
              />
              <line
                x1={g.X(i) - g.bar / 2}
                x2={g.X(i) + g.bar / 2}
                y1={g.Y(sp.median)}
                y2={g.Y(sp.median)}
                stroke={inkA(0.32)}
                strokeWidth={1.5}
              />
            </g>
          ) : null,
        )}
        {g.clouds.map((c, i) =>
          c ? (
            <g key={`laps${rows[i].lap.session_id}`} fill={CONTEXT} opacity={i === at ? 0.95 : 0.55}>
              {c.dots.map((d, k) => (
                <circle key={k} cx={d.x} cy={d.y} r={DOT} />
              ))}
              {c.above > 0 && <path d={`M${g.X(i) - 3.5},${T + 1}L${g.X(i)},${T - 4}L${g.X(i) + 3.5},${T + 1}Z`} />}
            </g>
          ) : null,
        )}
        <path d={g.path} fill="none" stroke={CONTEXT} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
        {rows.map((r, i) =>
          i === open || i === aIndex || !(roomy || i === quick || i === at) ? null : (
            <circle
              key={r.lap.session_id}
              cx={g.X(i)}
              cy={g.Y(r.mark.timeS)}
              r={i === at ? 5 : 4}
              fill={CONTEXT}
              stroke={INK.surface}
              strokeWidth={2}
            />
          ),
        )}
        {openRow && (
          <circle
            cx={g.X(open)}
            cy={g.Y(openRow.mark.timeS)}
            r={at === open ? 6.5 : 5.5}
            fill={open === aIndex ? CH.a : HERE}
            stroke={INK.surface}
            strokeWidth={2}
          />
        )}
        {aIndex >= 0 && aIndex !== open && (
          <circle
            cx={g.X(aIndex)}
            cy={g.Y(rows[aIndex].mark.timeS)}
            r={at === aIndex ? 6.5 : 5.5}
            fill={CH.a}
            stroke={INK.surface}
            strokeWidth={2}
          />
        )}
        {labels.map((l) => (
          <text
            key={l.i}
            x={l.x}
            y={l.below ? l.y + 16 : l.y - 9}
            textAnchor={anchor(l.x)}
            fontSize={10.5}
            fill={inkA(0.78)}
            // A halo of the surface, so a label over a session's laps reads.
            stroke={INK.surface}
            strokeWidth={3}
            paintOrder="stroke"
            className="num"
          >
            {t(rows[l.i].mark.timeS)}
          </text>
        ))}
      </svg>

      {sel && at != null && (
        <div
          role="status"
          style={{
            position: "absolute",
            top: T - 6,
            ...(tipLeft ? { left: g.X(at) + 10 } : { right: W - g.X(at) + 10 }),
            pointerEvents: "none",
            padding: "6px 9px",
            borderRadius: "var(--radius-sm)",
            background: "var(--color-bg)",
            boxShadow: "var(--shadow-md)",
            whiteSpace: "nowrap",
            fontSize: 11,
            color: dim(60),
            lineHeight: 1.45,
          }}
        >
          <div className="num" style={{ font: "600 13px var(--font-heading)", color: dim(92) }}>
            {sel.lap.clock === "rebuilt" ? "≈" : ""}
            {t(sel.mark.timeS)} s
          </div>
          <div>
            {fmtDay(sel.lap.recorded_at)} · lap {sel.lap.lap_number}
            {sel.lap.session_type ? ` · ${sel.lap.session_type.toLowerCase()}` : ""}
          </div>
          {sel.lap.open && <div>this session</div>}
          {spreads[at] ? (
            <div>
              {spreads[at]!.n} clean laps · middle half {fmtMid(spreads[at]!)}
            </div>
          ) : times[at] ? (
            <div>
              {times[at]!.length} clean lap{times[at]!.length === 1 ? "" : "s"}: too few for a middle half
            </div>
          ) : null}
          {(g.clouds[at]?.above ?? 0) > 0 && (
            <div>
              {g.clouds[at]!.above} slower lap{g.clouds[at]!.above === 1 ? "" : "s"} off the top ▴
            </div>
          )}
          {at === aIndex ? (
            <div>lap A: every view compares against it</div>
          ) : via !== "touch" ? (
            <div style={{ color: dim(45) }}>{via === "key" ? "Enter" : "click"} to set as A</div>
          ) : null}
        </div>
      )}
    </div>
  );
}

// ─── The table ──────────────────────────────────────────────────────────────

/* Its own height up to 45% of the panel, then it scrolls; never less than
   its header and two rows. With no chart above it, all the room it needs. */
function Table({
  rows,
  alone,
  metres,
  cornerId,
  lifted,
  spreadCapped,
  isA,
  onPick,
}: {
  rows: CornerRow[];
  alone: boolean;
  metres: boolean;
  cornerId: number | null;
  /** A bend lifted through: its speed is read at the apex (types.ts). */
  lifted: boolean;
  /** Some sessions' laps were not read (CornerHistory.spreadCapped). */
  spreadCapped: boolean;
  isA: (lap: HistoryLap) => boolean;
  onPick: (lap: HistoryLap) => void;
}) {
  const newest = [...rows].reverse();
  const th: React.CSSProperties = {
    position: "sticky",
    top: 0,
    background: "var(--color-surface)",
    fontWeight: 400,
    padding: "4px 0 4px 10px",
    textAlign: "right",
    whiteSpace: "nowrap",
  };
  // The unit under the name, so a narrow panel keeps every column.
  const head = (name: string, u: string) => (
    <>
      {name}
      <br />
      <span style={{ color: dim(32) }}>{u}</span>
    </>
  );
  const td: React.CSSProperties = { padding: "4px 0 4px 10px", textAlign: "right" };
  return (
    <div className="hist-table" style={{ flex: "0 1 auto", minHeight: 84, maxHeight: alone ? undefined : "45%", overflow: "auto" }}>
      {/* Not wider than it needs: across a full-screen panel a row could not be read. */}
      <table style={{ width: "100%", maxWidth: 520, borderCollapse: "collapse", fontSize: 12 }}>
        <thead>
          <tr style={{ color: dim(45), fontSize: 10.5, lineHeight: 1.3, verticalAlign: "bottom" }}>
            <th style={{ ...th, textAlign: "left", paddingLeft: 13 }}>date</th>
            <th style={th}>{head("time", "s")}</th>
            <th style={th} title="how widely the session's clean laps spread through this corner: the middle half of them">
              {head("spread", "s")}
            </th>
            <th style={th} title={lifted ? "the speed at the apex of this bend, which was lifted through" : "the lowest speed in this turn"}>
              {head(lifted ? "apex" : "slowest", "km/h")}
            </th>
            <th style={th} title="metres before the apex the brake went on for this turn">
              {head("brakes", "m")}
            </th>
            <th style={th}>{head("exit", "km/h")}</th>
          </tr>
        </thead>
        <tbody>
          {newest.map(({ lap, mark }) => {
            const a = isA(lap);
            // The row is the target for a pointer; its button is the one for a
            // keyboard and a screen reader, and its click lands here too.
            const what = a
              ? "Lap A: every view compares against it"
              : lap.open
                ? `Set this session's best, lap ${lap.lap_number}, as A`
                : `Set lap ${lap.lap_number} of ${fmtDay(lap.recorded_at)} as A`;
            return (
            <tr
              key={lap.session_id}
              className="lrow"
              title={what}
              onClick={() => onPick(lap)}
              style={{
                background: a
                  ? "color-mix(in srgb, var(--color-accent) 13%, transparent)"
                  : lap.open
                    ? dim(5)
                    : undefined,
                color: dim(lap.open || a ? 92 : 76),
              }}
            >
              <td style={{ ...td, textAlign: "left", paddingLeft: 0, whiteSpace: "nowrap" }}>
                <button type="button" aria-pressed={a} aria-label={what} style={rowButton}>
                  <span aria-hidden style={{ width: 13, fontSize: 11, fontWeight: 500, color: a ? CH.a : "transparent" }}>
                    A
                  </span>
                  {fmtDay(lap.recorded_at)}
                  {lap.open && <span className="hist-this" style={{ color: dim(45) }}>&nbsp;· this</span>}
                </button>
              </td>
              <td className="num" style={td} title={lap.clock === "rebuilt" ? "clock rebuilt from speed and path" : undefined}>
                {mark ? `${lap.clock === "rebuilt" ? "≈" : ""}${mark.timeS.toFixed(2)}` : "—"}
              </td>
              <SpreadCell times={cornerId == null ? undefined : lap.times?.[cornerId]} capped={spreadCapped} style={td} />
              <td className="num" style={td}>
                {mark ? kmh(mark.minSpeed) : "—"}
              </td>
              <td
                className="num"
                style={td}
                title={mark && mark.brakeM == null ? (metres ? "did not brake for this turn" : "this layout's length is not known") : undefined}
              >
                {mark?.brakeM != null ? Math.round(mark.brakeM) : "—"}
              </td>
              <td className="num" style={td}>
                {mark ? kmh(mark.exitSpeed) : "—"}
              </td>
            </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** The date cell's button: reads as the row's text, not as a control. */
const rowButton: React.CSSProperties = {
  display: "inline-flex",
  alignItems: "baseline",
  padding: 0,
  border: 0,
  background: "transparent",
  color: "inherit",
  font: "inherit",
  cursor: "pointer",
  textAlign: "left",
};

/** A session's middle half through the corner, or why it has none. */
function SpreadCell({ times, capped, style }: { times: number[] | undefined; capped: boolean; style: React.CSSProperties }) {
  const sp = times ? spreadOf(times) : null;
  const why = sp
    ? `the middle half of ${sp.n} clean laps: ${sp.q1.toFixed(2)} to ${sp.q3.toFixed(2)} s`
    : times
      ? `${times.length} clean lap${times.length === 1 ? "" : "s"}: a middle half needs ${MIN_SPREAD_LAPS}`
      : capped
        ? `not read: spreads are read for the newest sessions, ${SPREAD_LAP_LIMIT} laps at most`
        : "not read";
  return (
    <td className="num" style={style} title={why}>
      {sp ? sp.mid.toFixed(2) : "—"}
    </td>
  );
}
