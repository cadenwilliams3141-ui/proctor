"use client";

/* "Since last session": the corners that cost most last time here, and what
 * changed at them (lib/proctor/since.ts). Same car, same layout, read through
 * this session's corners. Observations only: it says what moved, never that
 * the card moved it. */

import { useEffect, useMemo, useState } from "react";

import Fine from "@/components/proctor/lap/Fine";
import { TEXT, dim } from "@/lib/proctor/channels";
import { cornerName } from "@/lib/proctor/cornerNames";
import { fmtDay, fmtLap } from "@/lib/proctor/format";
import type { CornerHistory } from "@/lib/proctor/history";
import { loadHistoryShared } from "@/lib/proctor/historyCache";
import { MIN_SINCE_LAPS, SINCE_CORNERS, sinceLast } from "@/lib/proctor/since";
import { pickCorner, useProctor } from "@/lib/proctor/store";

type Load = { id: string; history: CornerHistory } | { id: string; error: string };

/** Seconds, signed, two places: "−0.30 s". Level reads "level". */
function change(s: number): string {
  if (Math.abs(s) < 0.005) return "level";
  return `${s > 0 ? "+" : "−"}${Math.abs(s).toFixed(2)} s`;
}
const tone = (s: number) => (Math.abs(s) < 0.005 ? dim(60) : s < 0 ? TEXT.gain : TEXT.loss);

export default function SinceLast() {
  const { bundle, selectedCornerId, dispatch } = useProctor();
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
  const got = load && load.id === sessionId ? load : null;
  const result = useMemo(
    () => (got && "history" in got ? sinceLast(got.history, corners) : null),
    [got, corners],
  );

  const say = (text: string) => <p style={{ margin: 0, fontSize: 12.5, lineHeight: 1.5, color: dim(62) }}>{text}</p>;
  let body: React.ReactNode;
  if (reference) body = say("This is a reference lap, so it has no sessions of yours to compare.");
  else if (corners.length === 0) body = say("No corners were found on this lap.");
  else if (!got) body = say("Reading your sessions in this car here…");
  else if ("error" in got) body = say(`Your other sessions here could not be read: ${got.error}`);
  else if (result && "missing" in result) body = say(result.missing);
  else if (result) {
    const s = result.ok;
    body = (
      <>
        <div style={{ fontSize: 12, color: dim(62), lineHeight: 1.5 }}>
          Best lap <span className="num">{fmtLap(s.previous.lap_time_s)}</span> →{" "}
          <span className="num">{fmtLap(s.open.lap_time_s)}</span>{" "}
          <span className="num" style={{ color: tone(s.bestChange) }}>
            {change(s.bestChange)}
          </span>
        </div>
        <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 12 }}>
          <thead>
            <tr style={{ color: dim(45), fontSize: 10.5, textAlign: "left" }}>
              {["", "lost then", "typical", "quickest", "lost now"].map((h) => (
                <th key={h} style={{ fontWeight: 400, padding: "4px 8px 4px 0" }}>
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {s.corners.map((c) => {
              const k = corners.find((x) => x.id === c.cornerId);
              return (
                <tr
                  key={c.cornerId}
                  className="num"
                  onClick={() => dispatch(pickCorner(corners, c.cornerId))}
                  style={{
                    cursor: "pointer",
                    boxShadow: `inset 0 -1px 0 ${dim(6)}`,
                    background: c.cornerId === selectedCornerId ? dim(5) : undefined,
                  }}
                >
                  <td style={{ padding: "6px 8px 6px 0", fontFamily: "var(--font-body)" }}>
                    {k ? cornerName(k) : c.cornerId}
                  </td>
                  <td>{c.lostThen.toFixed(2)} s</td>
                  <td style={{ color: tone(c.typicalChange) }}>{change(c.typicalChange)}</td>
                  <td style={{ color: tone(c.quickestChange) }}>{change(c.quickestChange)}</td>
                  <td>{c.lostNow.toFixed(2)} s</td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <div style={{ fontSize: 11.5, color: dim(55), lineHeight: 1.5 }}>
          Typical lap through these{" "}
          <span className="num" style={{ color: tone(s.listedChange) }}>
            {change(s.listedChange)}
          </span>
          {s.otherCount > 0 && (
            <>
              ; the other {s.otherCount === 1 ? "corner" : `${s.otherCount} corners`}{" "}
              <span className="num" style={{ color: tone(s.otherChange) }}>
                {change(s.otherChange)}
              </span>
            </>
          )}
          .
        </div>
      </>
    );
  }

  const ok = result && "ok" in result ? result.ok : null;
  return (
    <section
      aria-label="Since last session"
      className="scrollpane"
      style={{ flex: 1, minHeight: 0, display: "flex", flexDirection: "column", gap: 8, padding: "8px 12px 10px" }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
        <span style={{ font: "500 12.5px var(--font-heading)" }}>
          {ok ? `Since ${fmtDay(ok.previous.recorded_at)}` : "Since last session"}
        </span>
        {ok && <span style={{ fontSize: 11, color: dim(45) }}>where your typical lap lost most then</span>}
        <span style={{ flex: 1 }} />
        <Fine>
          Your session here before this one, against this one, over this session&apos;s corners. A corner&apos;s
          typical time is the median of your clean laps through it (it needs {MIN_SINCE_LAPS}), and &ldquo;lost&rdquo;
          is how much the typical lap gave away there to your quickest lap through that corner that day. Listed: up to{" "}
          {SINCE_CORNERS} corners that lost most last time, with what your typical and quickest laps did there now.
          It says what changed, not why: practice, setup, the track and the weather all move these. Click a corner to
          open it.
        </Fine>
      </div>
      {body}
    </section>
  );
}
