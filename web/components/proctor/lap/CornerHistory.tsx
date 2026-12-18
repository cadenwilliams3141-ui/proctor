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

import { useEffect, useMemo, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";

import Fine from "@/components/proctor/lap/Fine";
import SessionChart, { type SessionPoint } from "@/components/proctor/lap/SessionChart";
import { CH, dim } from "@/lib/proctor/channels";
import { MIN_SPREAD_LAPS, spreadOf } from "@/lib/proctor/consistency";
import { cornerLabel } from "@/lib/proctor/cornerNames";
import { loadHistoryShared } from "@/lib/proctor/historyCache";
import { fmtDay, kmh } from "@/lib/proctor/format";
import {
  SPREAD_LAP_LIMIT,
  cornerRows,
  historyPick,
  historySentence,
  isLapA,
  lapDetail,
  summarize,
  type CornerHistory as History,
  type CornerMark,
  type CornerRow,
  type HistoryLap,
} from "@/lib/proctor/history";
import { pickCorner, useProctor } from "@/lib/proctor/store";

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
  const points = useMemo(
    () =>
      timed.map((r): SessionPoint => ({
        key: r.lap.session_id,
        value: r.mark.timeS,
        day: r.lap.recorded_at,
        open: r.lap.open,
        approx: r.lap.clock === "rebuilt",
        detail: lapDetail(r.lap),
      })),
    [timed],
  );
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
          <SessionChart
            points={points}
            times={lapTimes}
            what={`Time through ${corner ? cornerLabel(corner) : "this corner"}`}
            fmt={secs2}
            unit=" s"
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

/** Seconds through a corner, as the chart labels them. */
const secs2 = (v: number) => v.toFixed(2);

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
