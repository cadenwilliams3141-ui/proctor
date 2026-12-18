"use client";

/* Your progress here (2026-12-18).
 *
 * Every session of the driver's in this car on this layout, each by its
 * quickest clean lap, in date order, with every one of its clean laps behind
 * it and their middle half as a bar (SessionChart, shared with Corner
 * history). The table under it carries every number, and is how the chart
 * reads without a pointer.
 *
 * A row, or a point on the chart, sets that session's quickest lap as A: every
 * view then compares against it (store "against", the Phase 2 picker).
 *
 * Every number is the server's (app/api/session/[id]/progress, stored lap
 * times; lib/proctor/progress.ts). Nothing is graded or ranked: the driver's
 * own sessions side by side, described. */

import { useEffect, useMemo, useState } from "react";

import Fine from "@/components/proctor/lap/Fine";
import SessionChart, { type SessionPoint } from "@/components/proctor/lap/SessionChart";
import { CH, dim } from "@/lib/proctor/channels";
import { MIN_SPREAD_LAPS, spreadOf } from "@/lib/proctor/consistency";
import { data } from "@/lib/proctor/data-source";
import { fmtDay, fmtLap, fmtLapTick } from "@/lib/proctor/format";
import { isLapA, lapDetail } from "@/lib/proctor/history";
import {
  PROGRESS_LIMIT,
  progressPick,
  progressSentence,
  summarizeProgress,
  type Progress as ProgressData,
  type ProgressSession,
} from "@/lib/proctor/progress";
import { useProctor } from "@/lib/proctor/store";

type Load = { id: string; progress: ProgressData } | { id: string; error: string };

export default function Progress() {
  const { bundle, dispatch, state } = useProctor();
  const sessionId = bundle ? String(bundle.session.id) : null;
  const reference = bundle?.session.role === "reference";
  const [load, setLoad] = useState<Load | null>(null);

  useEffect(() => {
    if (!sessionId || reference) return;
    let live = true;
    data.loadProgress(sessionId).then(
      (progress) => live && setLoad({ id: sessionId, progress }),
      (e: unknown) => live && setLoad({ id: sessionId, error: e instanceof Error ? e.message : String(e) }),
    );
    return () => {
      live = false;
    };
  }, [sessionId, reference]);

  // Only ever the open session's answer: a switch of session shows the
  // reading state, never the last session's rows.
  const got = load && load.id === sessionId ? load : null;
  const progress = got && "progress" in got ? got.progress : null;
  const sessions = useMemo(() => progress?.sessions ?? [], [progress]);
  const summary = useMemo(() => (progress ? summarizeProgress(progress) : null), [progress]);
  const points = useMemo(
    () =>
      sessions.map(
        (s): SessionPoint => ({
          key: s.session_id,
          value: s.best.lap_time_s,
          day: s.recorded_at,
          open: s.open,
          detail: lapDetail({ recorded_at: s.recorded_at, lap_number: s.best.lap_number, session_type: s.session_type }),
        }),
      ),
    [sessions],
  );
  const times = useMemo(() => sessions.map((s) => s.times), [sessions]);

  const isA = (s: ProgressSession) =>
    isLapA({ session_id: s.session_id, lap_number: s.best.lap_number, open: s.open }, state.against, state.lapA);
  const choose = (s: ProgressSession) => {
    if (!isA(s)) for (const a of progressPick(s)) dispatch(a);
  };

  const say = (text: string) => <p style={{ margin: 0, fontSize: 12.5, lineHeight: 1.5, color: dim(62) }}>{text}</p>;
  let body: React.ReactNode;
  if (reference) body = say("This is a reference lap, so it has no progress of yours.");
  else if (!got) body = say("Reading your sessions in this car here…");
  else if ("error" in got)
    body = (
      <>
        {say("Your sessions here could not be read.")}
        <p style={{ margin: 0, fontSize: 11.5, color: dim(42) }}>{got.error}</p>
      </>
    );
  else
    body = (
      <>
        {say(progressSentence(summary!))}
        {sessions.length > 1 && (
          <SessionChart
            points={points}
            times={times}
            what="Your quickest clean lap"
            fmt={fmtLap}
            unit=""
            fmtTick={fmtLapTick}
            axis=""
            aIndex={sessions.findIndex(isA)}
            onPick={(i) => choose(sessions[i])}
          />
        )}
        {sessions.length > 0 && (
          <Table sessions={sessions} alone={sessions.length <= 1} quickest={summary?.quickest ?? null} isA={isA} onPick={choose} />
        )}
      </>
    );

  return (
    <section
      aria-label="Progress here"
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
        <span style={{ fontSize: 12, color: dim(55) }}>
          {progress ? `${sessions.length} session${sessions.length === 1 ? "" : "s"} in this car here` : "\u00a0"}
        </span>
        <span style={{ flex: 1 }} />
        <Fine width={330}>
          <p style={{ margin: "0 0 6px" }}>
            One row per session of yours in this car on this layout, each by its quickest clean lap: valid, not an out
            lap, not flagged, with its trace stored. Lap times are the ones stored when each session was read in.
          </p>
          <p style={{ margin: "0 0 6px" }}>
            <b>slower</b>: how much slower the session&apos;s quickest lap was than your quickest here.{" "}
            <b>spread</b>: how widely the session&apos;s clean laps spread, as the middle half of them (25th to 75th
            percentile) in seconds; — under {MIN_SPREAD_LAPS} clean laps. On the chart the faint dots are those laps,
            the shaded bar their middle half and the tick in it the middle lap. A lap far slower than the rest of its
            session is left off the top, marked ▴.
          </p>
          <p style={{ margin: "0 0 6px" }}>
            Click a row or a point to set that lap as <b>A</b>: every view then compares against it.
          </p>
          <p style={{ margin: 0 }}>
            Fuel, tyres, temperature, rubber and the kind of session differ between sessions: this shows what each lap
            did, not why. Reference laps from other drivers are not here.
            {progress?.capped ? ` More sessions match than were read; these are the newest ${PROGRESS_LIMIT}.` : ""}
          </p>
        </Fine>
      </div>
      {body}
    </section>
  );
}

// ─── The table ──────────────────────────────────────────────────────────────

/* Its own height up to 45% of the panel, then it scrolls. With no chart
   above it, all the room it needs. Newest first. */
function Table({
  sessions,
  alone,
  quickest,
  isA,
  onPick,
}: {
  sessions: ProgressSession[];
  alone: boolean;
  quickest: ProgressSession | null;
  isA: (s: ProgressSession) => boolean;
  onPick: (s: ProgressSession) => void;
}) {
  const newest = [...sessions].reverse();
  const th: React.CSSProperties = {
    position: "sticky",
    top: 0,
    background: "var(--color-surface)",
    fontWeight: 400,
    padding: "4px 0 4px 10px",
    textAlign: "right",
    whiteSpace: "nowrap",
  };
  const head = (name: string, u: string) => (
    <>
      {name}
      <br />
      <span style={{ color: dim(32) }}>{u}</span>
    </>
  );
  const td: React.CSSProperties = { padding: "4px 0 4px 10px", textAlign: "right" };
  const best = quickest?.best.lap_time_s ?? null;
  return (
    <div className="hist-table" style={{ flex: "0 1 auto", minHeight: 84, maxHeight: alone ? undefined : "45%", overflow: "auto" }}>
      <table style={{ width: "100%", maxWidth: 520, borderCollapse: "collapse", fontSize: 12 }}>
        <thead>
          <tr style={{ color: dim(45), fontSize: 10.5, lineHeight: 1.3, verticalAlign: "bottom" }}>
            <th style={{ ...th, textAlign: "left", paddingLeft: 13 }}>date</th>
            <th style={th}>{head("quickest", "lap")}</th>
            <th style={th} title="how much slower than your quickest lap here">
              {head("slower", "s")}
            </th>
            <th style={th} title="clean laps in the session">
              {head("laps", "clean")}
            </th>
            <th style={th} title="how widely the session's clean laps spread: the middle half of them">
              {head("spread", "s")}
            </th>
          </tr>
        </thead>
        <tbody>
          {newest.map((s) => {
            const a = isA(s);
            const what = a
              ? "Lap A: every view compares against it"
              : s.open
                ? `Set this session's quickest, lap ${s.best.lap_number}, as A`
                : `Set lap ${s.best.lap_number} of ${fmtDay(s.recorded_at)} as A`;
            const gap = best == null ? null : Math.round((s.best.lap_time_s - best) * 1000) / 1000;
            const sp = spreadOf(s.times);
            return (
              <tr
                key={s.session_id}
                className="lrow"
                title={what}
                onClick={() => onPick(s)}
                style={{
                  background: a
                    ? "color-mix(in srgb, var(--color-accent) 13%, transparent)"
                    : s.open
                      ? dim(5)
                      : undefined,
                  color: dim(s.open || a ? 92 : 76),
                }}
              >
                <td style={{ ...td, textAlign: "left", paddingLeft: 0, whiteSpace: "nowrap" }}>
                  <button type="button" aria-pressed={a} aria-label={what} style={rowButton}>
                    <span aria-hidden style={{ width: 13, fontSize: 11, fontWeight: 500, color: a ? CH.a : "transparent" }}>
                      A
                    </span>
                    {fmtDay(s.recorded_at)}
                    {s.session_type && (
                      <span className="hist-kind" style={{ color: dim(45) }}>
                        &nbsp;· {s.session_type.toLowerCase()}
                      </span>
                    )}
                    {s.open && <span className="hist-this" style={{ color: dim(45) }}>&nbsp;· this</span>}
                  </button>
                </td>
                <td className="num" style={td}>
                  {fmtLap(s.best.lap_time_s)}
                </td>
                <td className="num" style={td} title={gap === 0 ? "your quickest here" : undefined}>
                  {gap == null ? "—" : gap.toFixed(3)}
                </td>
                <td className="num" style={td}>
                  {s.times.length}
                </td>
                <td
                  className="num"
                  style={td}
                  title={
                    sp
                      ? `the middle half of ${sp.n} clean laps: ${fmtLap(sp.q1)} to ${fmtLap(sp.q3)}`
                      : `${s.times.length} clean lap${s.times.length === 1 ? "" : "s"}: a middle half needs ${MIN_SPREAD_LAPS}`
                  }
                >
                  {sp ? sp.mid.toFixed(2) : "—"}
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
