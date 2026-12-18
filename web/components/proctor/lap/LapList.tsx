"use client";

/* The Laps panel. It was a fixed 248px column down the left of the Lap screen
 * until the 2026-12-12 workspace; the session's name, car and tags moved to
 * the top bar, and the list became a panel the driver can put anywhere.
 *
 * It replaced the two <select> elements the old LapAnalysis used to pick laps
 * with — the comparison is the primary act on this screen, so it gets
 * persistent chrome rather than a dropdown.
 *
 * ┌ WHY EVERY LAP IS SELECTABLE NOW ────────────────────────────────────────┐
 * │ Lap A used to be pinned to the reference lap, and only clean laps could │
 * │ go in lap B. Between them those two rules made most comparisons         │
 * │ unaskable: lap 7 against lap 12 when neither is the fastest, or the     │
 * │ flagged lap against the clean one either side of it — which is exactly  │
 * │ the comparison you want when you are trying to understand what the      │
 * │ flagged lap did.                                                        │
 * │                                                                         │
 * │ So both slots are selectable, and the only thing that disqualifies a    │
 * │ lap is having no stored trace — with no channels there is nothing to    │
 * │ compare. Choosing an excluded lap is allowed and SAYS SO: the row keeps │
 * │ its tag, and the screen carries a banner naming what is unusual about   │
 * │ it. The honesty rule is that an excluded lap is never silently averaged │
 * │ in; it was never that you may not look at one deliberately.             │
 * └─────────────────────────────────────────────────────────────────────────┘
 *
 * Unusable laps stay VISIBLE and stay EXCLUDED from anything automatic —
 * dimmed, never dropped. A lap that vanishes from the list is a lap the driver
 * cannot reason about.
 *
 * With a corner focused (2026-12-18) the list reads that corner: each lap's
 * time through it, and the gap to the quickest clean lap there, so the lap to
 * put in A or B at that corner can be found at a glance. The time through a
 * corner is the one Consistency and Corner history show (history.ts
 * windowTimes), so it is one number wherever it appears.
 *
 * Sectors (2026-12-18): a switch at the top shows each lap split where
 * iRacing splits the track (sectors.ts), the best clean time in each sector
 * marked, and the best sectors added up under them. */

import { useMemo, useState } from "react";

import Fine from "@/components/proctor/lap/Fine";
import { CH, TEXT, dim, tint } from "@/lib/proctor/channels";
import { cornerLabel } from "@/lib/proctor/cornerNames";
import { fmtLap } from "@/lib/proctor/format";
import { windowTimes } from "@/lib/proctor/history";
import { elapsedCurve } from "@/lib/proctor/ledger";
import { fmtSector, sectorSplit, sectorTable } from "@/lib/proctor/sectors";
import { useProctor } from "@/lib/proctor/store";
import { isUsable, type Lap } from "@/lib/proctor/types";

export default function LapList() {
  const { bundle, state, dispatch, referenceLap, againstLap, whoA } = useProctor();
  const [mode, setMode] = useState<"lap" | "sectors">("lap");

  const sectors = useMemo(
    () => (bundle && mode === "sectors" ? sectorTable(bundle.laps, bundle.traces, sectorSplit(bundle.metrics.sectors)) : null),
    [bundle, mode],
  );
  const sectorOf = useMemo(() => new Map((sectors?.rows ?? []).map((r) => [r.lap, r])), [sectors]);

  const lapScale = useMemo(() => {
    if (!bundle) return null;
    const times = bundle.laps.filter(isUsable).map((l) => l.lap_time_s as number);
    if (times.length === 0) return null;
    return { best: Math.min(...times), worst: Math.max(...times) };
  }, [bundle]);

  /* The focused corner, read lap by lap: seconds through its window, and the
     quickest and slowest of the clean laps there. A lap with no trace or no
     recorded time has no time through it, and shows none. */
  const focusId = state.focus;
  const through = useMemo(() => {
    if (!bundle || focusId == null || mode === "sectors") return null;
    const k = bundle.corners.findIndex((c) => c.id === focusId);
    if (k < 0) return null;
    const times = new Map<number, number>();
    for (const lap of bundle.laps) {
      const tr = bundle.traces[lap.lap_number];
      if (!tr || !(tr.lap_time_s > 0)) continue;
      const v = windowTimes(bundle.corners, elapsedCurve(tr), tr.lap_time_s)[k];
      if (Number.isFinite(v)) times.set(lap.lap_number, v);
    }
    const clean = bundle.laps
      .filter(isUsable)
      .map((l) => times.get(l.lap_number))
      .filter((v): v is number => v != null);
    const scale = clean.length ? { best: Math.min(...clean), worst: Math.max(...clean) } : null;
    return { label: cornerLabel(bundle.corners[k]), times, scale };
  }, [bundle, focusId, mode]);

  if (!bundle) return null;

  const { laps } = bundle;

  return (
    <section style={LIST} aria-label="Laps">
      {/* Which slot a click fills. Two buttons rather than a modifier key,
          because a modifier key is a thing you have to already know. */}
      <div style={{ flex: "none", padding: "8px 10px 8px" }}>
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 6,
            font: "500 9.5px var(--font-heading)",
            letterSpacing: ".1em",
            textTransform: "uppercase",
            color: dim(38),
            marginBottom: 5,
          }}
        >
          <span style={{ flex: 1 }}>clicking a lap sets</span>
          <div className="seg" role="group" aria-label="Show">
            {(["lap", "sectors"] as const).map((m) => (
              <button
                key={m}
                type="button"
                className="seg-opt"
                data-active={mode === m}
                aria-pressed={mode === m}
                onClick={() => setMode(m)}
                style={{ fontSize: 10, padding: "2px 7px", letterSpacing: 0, textTransform: "none" }}
              >
                {m === "lap" ? "Lap" : "Sectors"}
              </button>
            ))}
          </div>
          <Fine label="About this list">
            Any lap with a stored trace can go in either slot — including out, in and flagged laps, which stay marked
            wherever they appear. Bars are the gap to your own best valid lap. With a corner focused, each lap&apos;s
            time is its time through that corner, from halfway along the straight before it to halfway along the one
            after, and the bars are the gap to your quickest clean lap there. Sectors splits each lap where iRacing
            splits this track, timed off the lap&apos;s own clock, so a lap&apos;s sectors add up to its lap time. The
            marked time in each sector is the quickest among your clean laps; under them, those best sectors added up
            (a sum of your own times, not a lap you drove).
          </Fine>
        </div>
        <div className="seg" style={{ width: "100%" }}>
          {(["A", "B"] as const).map((which) => (
            <button
              key={which}
              type="button"
              className="seg-opt"
              data-active={state.pick === which}
              onClick={() => dispatch({ t: "pick", which })}
              title={
                which === "A"
                  ? "Lap A is the lap everything is measured against."
                  : "Lap B is the lap being measured."
              }
              style={{ flex: 1, fontSize: 11, padding: "4px 8px" }}
            >
              <span style={{ color: which === "A" ? TEXT.a : TEXT.b, fontWeight: 600 }}>{which}</span>
              <span style={{ marginLeft: 5, color: dim(50) }}>
                {/* Lap A from outside the session has no row below: its
                    name stands in for the number. */}
                {which === "A" ? (againstLap ? whoA?.short : state.lapA ?? "—") : state.lapB ?? "—"}
              </span>
            </button>
          ))}
        </div>
      </div>

      {sectors && (
        <div className="sec-row sec-head num" style={{ "--k": sectors.split.starts.length } as React.CSSProperties}>
          <span />
          <span />
          {sectors.split.starts.map((_, k) => (
            <span key={k}>{sectors.split.source === "thirds" ? `⅓ ${k + 1}` : `S${k + 1}`}</span>
          ))}
          <span>Lap</span>
        </div>
      )}
      {through && (
        <div style={{ flex: "none", padding: "0 12px 6px", fontSize: 11, color: dim(55) }}>
          Through <span style={{ color: "var(--color-text)", fontWeight: 500 }}>{through.label}</span>: each lap&apos;s
          time there, and its gap to the quickest clean lap there
        </div>
      )}
      <div className="rule" style={{ "--fade": "40px", flex: "none" } as React.CSSProperties} />

      {/* Lap list */}
      <div
        className="scrollpane"
        style={{ flex: 1, minHeight: 0, padding: "4px var(--space-2) var(--space-2)" }}
      >
        {laps.map((lap, i) => {
          const usable = isUsable(lap);
          const hasTrace = bundle.traces[lap.lap_number] != null;
          const isA = !againstLap && lap.lap_number === state.lapA;
          const isB = lap.lap_number === state.lapB;
          const isReference = lap.lap_number === referenceLap;
          // With a corner focused the row reads that corner (see the top).
          const t = through ? (through.times.get(lap.lap_number) ?? null) : lap.lap_time_s;
          const scale = through ? through.scale : lapScale;

          // Bar is the gap to the driver's OWN best valid lap, not to a target.
          const width =
            usable && scale && t != null
              ? `${Math.max(3, ((t - scale.best) / Math.max(scale.worst - scale.best, 1e-6)) * 100).toFixed(1)}%`
              : "0%";

          // The ONLY disqualifier: no channels means nothing to compare.
          const selectable = hasTrace;
          const why = !hasTrace
            ? "No trace was stored for this lap, so there is nothing to compare."
            : `${
                (state.pick === "A" ? isA : isB)
                  ? `Lap ${lap.lap_number} is lap ${state.pick}`
                  : isA || isB
                    ? `Lap ${lap.lap_number} is lap ${isA ? "A" : "B"}; click to make it lap ${state.pick}`
                    : `Set lap ${lap.lap_number} as lap ${state.pick}`
              }${excludedReason(lap) ? ` — ${excludedReason(lap)}` : ""}${isReference ? " · your fastest clean lap" : ""}`;

          return (
            <button
              key={lap.lap_number}
              type="button"
              data-lap={lap.lap_number}
              data-slot={isA ? "A" : isB ? "B" : undefined}
              disabled={!selectable}
              title={why}
              onClick={() =>
                selectable &&
                dispatch(
                  state.pick === "A"
                    ? { t: "lapA", lap: lap.lap_number }
                    : { t: "lapB", lap: lap.lap_number },
                )
              }
              className={[selectable ? "lrow" : "", sectors ? "sec-row" : ""].join(" ").trim() || undefined}
              style={{
                ...(sectors ? ({ "--k": sectors.split.starts.length } as React.CSSProperties) : {}),
                display: sectors ? "grid" : "flex",
                width: "100%",
                alignItems: "center",
                gap: "var(--space-2)",
                padding: "5px 6px",
                borderRadius: 6,
                marginBottom: 2,
                border: 0,
                textAlign: "left",
                font: "inherit",
                cursor: selectable ? "pointer" : "default",
                background: isA
                  ? "color-mix(in srgb, var(--color-accent) 13%, transparent)"
                  : isB
                    ? tint(CH.b, 0.11)
                    : "transparent",
                boxShadow: isA
                  ? "inset 0 0 0 1px color-mix(in srgb, var(--color-accent) 45%, transparent)"
                  : isB
                    ? `inset 0 0 0 1px ${tint(CH.b, 0.32)}`
                    : "none",
                // Entrance delay is written once per row and never rebuilt, so a
                // re-render (a new lap B, say) does not replay the whole list.
                animation: "fadeUp .4s both",
                animationDelay: `${(i * 0.018).toFixed(3)}s`,
              }}
            >
              <span
                className="num"
                style={{
                  width: 17,
                  textAlign: "right",
                  font: "500 11px var(--font-heading)",
                  color: usable ? "var(--color-text)" : dim(34),
                }}
              >
                {lap.lap_number}
              </span>
              <span
                style={{
                  width: 13,
                  fontSize: 11,
                  fontWeight: 500,
                  color: isA ? "var(--ch-a)" : isB ? "var(--ch-b)" : "transparent",
                }}
              >
                {isA ? "A" : isB ? "B" : ""}
              </span>
              {sectors ? (
                <SectorCells row={sectorOf.get(lap.lap_number)} best={sectors.best} usable={usable} />
              ) : (
                <>
              <span
                className="num"
                style={{
                  width: 58,
                  fontSize: 11.5,
                  color: usable ? dim(80) : dim(40),
                }}
              >
                {through ? (t != null ? `${t.toFixed(3)} s` : "—") : fmtLap(t)}
              </span>
              <span
                style={{
                  flex: 1,
                  height: 5,
                  borderRadius: 3,
                  background: dim(7),
                  overflow: "hidden",
                  display: "block",
                }}
              >
                <span
                  style={{
                    display: "block",
                    height: "100%",
                    width,
                    borderRadius: 3,
                    background: isA ? "var(--ch-a)" : isB ? "var(--ch-b)" : dim(24),
                    transformOrigin: "left",
                    animation: "growX .5s cubic-bezier(.2,.8,.2,1) both",
                    animationDelay: `${(0.1 + i * 0.018).toFixed(3)}s`,
                  }}
                />
              </span>
              {/* An excluded lap keeps a mark on it wherever it is shown, so a
                  comparison against one can never look like a clean one. */}
              <span
                style={{
                  width: 40,
                  textAlign: "right",
                  fontSize: 10.5,
                  color: usable ? dim(50) : CH.warn,
                }}
                className={usable ? "num" : undefined}
              >
                {!hasTrace
                  ? "—"
                  : !usable
                    ? shortTag(lap)
                    : scale && t != null
                      ? t === scale.best
                        ? "best"
                        : `+${(t - scale.best).toFixed(2)}`
                      : "—"}
              </span>
                </>
              )}
            </button>
          );
        })}
        {sectors && (
          <div className="sec-row sec-foot num" style={{ "--k": sectors.split.starts.length } as React.CSSProperties}>
            <span />
            <span />
            {sectors.best.map((v, k) => (
              <span key={k} title={sectors.bestLap[k] != null ? `Lap ${sectors.bestLap[k]}` : undefined}>
                {v != null ? fmtSector(v) : "—"}
              </span>
            ))}
            <span title="Your best sectors added up: a sum of your own times, not a lap you drove">
              {sectors.addedUp != null ? fmtLap(sectors.addedUp) : "—"}
            </span>
          </div>
        )}
        {sectors && (
          <p className="sec-note">
            {sectors.split.source === "iracing"
              ? `Best clean sectors, and those added up. iRacing's ${sectors.split.starts.length} sectors for this track.`
              : "Thirds of the lap by distance, not iRacing's sectors: this session was read before Proctor kept them. Reading the file again brings them."}
            {sectors.clean === 0 ? " No clean lap has sector times, so nothing is marked." : ""}
          </p>
        )}
      </div>
    </section>
  );
}

/** One lap's sectors and lap time; the best clean time in each sector marked. */
function SectorCells({ row, best, usable }: { row: { sectors: number[] | null; lapTime: number | null } | undefined; best: (number | null)[]; usable: boolean }) {
  return (
    <>
      {best.map((b, k) => {
        const v = row?.sectors?.[k];
        const top = usable && v != null && b != null && v === b;
        return (
          <span key={k} className="num sec-cell" data-best={top || undefined} style={{ color: usable ? dim(80) : dim(40) }}>
            {v != null ? fmtSector(v) : "—"}
          </span>
        );
      })}
      <span className="num sec-cell" style={{ color: usable ? dim(80) : dim(40) }}>
        {row?.lapTime != null ? fmtLap(row.lapTime) : "—"}
      </span>
    </>
  );
}

/** Why a lap is excluded from anything automatic, in a few words. */
export function excludedReason(lap: Lap): string | null {
  if (isUsable(lap)) return null;
  if (lap.lap_time_s == null) return "no complete lap time was recorded for it";
  if (lap.is_out_lap) return "an out or in lap, so not a representative flying lap";
  if (lap.is_anomalous) {
    return lap.incident_delta > 0
      ? `flagged: ${lap.incident_delta} incident${lap.incident_delta === 1 ? " was" : "s were"} logged on it`
      : "flagged: its speed profile is unlike your other laps this session";
  }
  return "not a valid lap";
}

export function shortTag(lap: Lap): string {
  if (lap.lap_time_s == null) return "part";
  if (lap.is_out_lap) return "out";
  if (lap.is_anomalous) return "flag";
  return "excl";
}

const LIST: React.CSSProperties = {
  flex: 1,
  display: "flex",
  flexDirection: "column",
  minHeight: 0,
};
