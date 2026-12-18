"use client";

/* The five tabs, Braking, Steering, Throttle, Line, Grip: the "Corner by
 * corner" panel of the Lap screen's workspace (components/proctor/shell/
 * Workspace.tsx). It fills its panel: the tab row stays put and the tab
 * scrolls under it.
 *
 * Each tab is the same shape, per round 1 of the redesign: two to four numbers
 * for the selected corner, ONE picture of the two laps through it, and a More
 * fold-out with the session-wide readings that pillar owns. Nothing is folded
 * deeper than that (round 2: "more depth = one level"). */

import { useMemo, useState } from "react";
import { ChevronLeft, ChevronRight, Pencil } from "lucide-react";

import CornerTrace, { LapKey, type TraceMarker } from "@/components/proctor/lap/CornerTrace";
import Fine, { More } from "@/components/proctor/lap/Fine";
import { GradeChip, PILLAR_LABEL } from "@/components/proctor/lap/ReportCard";
import GripLoadCurve from "@/components/proctor/views/GripLoadCurve";
import RacingLine from "@/components/proctor/views/RacingLine";
import TractionCircle, { SLIP_COLOR } from "@/components/proctor/views/TractionCircle";
import { CH, TEXT, dim, INK, MATCHED_BAND_S } from "@/lib/proctor/channels";
import { nearestCorner, pedal, slipsOn, type Card, type CornerRead, type Pillar } from "@/lib/proctor/card";
import { activeTarget, type PickTarget } from "@/lib/proctor/carPicker";
import { gripUsed, NEAR_G, SHORT_G, SMOOTH_SAMPLES, type CornerGripUsed } from "@/lib/proctor/gripUsed";
import type { LimitsCorner, LimitsLap } from "@/lib/proctor/limits";
import { cornerSpan } from "@/lib/proctor/lapView";
import { cornerLabel, cornerName, MAX_NAME } from "@/lib/proctor/cornerNames";
import { pctAt, sampleAt, unwrapInto } from "@/lib/proctor/scrub";
import { LAP_TABS, pickCorner, useProctor, type ThrottleView } from "@/lib/proctor/store";
import type { Corner, SessionBundle, Trace } from "@/lib/proctor/types";

/* The line view lays out a map, a to-scale corner and two charts in whatever
   height it gets; below this it would squash them, so the panel scrolls
   instead. Filling the screen with the panel gives it the room. */
const LINE_MIN_HEIGHT = 900;

type Ctx = {
  bundle: SessionBundle;
  card: Card;
  a: Trace;
  b: Trace;
  read: CornerRead | null;
  span: { from: number; to: number } | null;
  apex: number | null;
  /** The shared cursor, unwrapped into the span, or null outside it. */
  cursorAt: number | null;
  onCursor: (i: number) => void;
  /** Joins in lap A when it is the joined ideal lap, unwrapped into the span. */
  joins: number[];
};

export default function PillarTabs({
  card,
  a,
  b,
  onHint,
}: {
  card: Card;
  a: Trace;
  b: Trace;
  /** A tab button pointed at, so the Car panel can light its part. */
  onHint?: (target: PickTarget | null) => void;
}) {
  const { bundle, state, dispatch, selectedCornerId, againstLap, idealJoined } = useProctor();
  const corners = bundle?.corners ?? [];
  const n = a.speed.length;

  const read = card.corners.find((r) => r.corner.id === selectedCornerId) ?? null;
  const span = selectedCornerId != null ? cornerSpan(corners, selectedCornerId, n) : null;
  const apex = useMemo(() => {
    if (!read || !span) return null;
    const i = Math.round(read.corner.apex_pct * (n - 1));
    // Unwrap the apex into the span, which may start before the line.
    for (const k of [i, i - n, i + n]) if (k >= span.from && k <= span.to) return k;
    return null;
  }, [read, span, n]);

  if (!bundle) return null;
  const cursorAt = span ? unwrapInto(sampleAt(state.cursor, n), n, span.from, span.to) : null;
  const onCursor = (i: number) => dispatch({ t: "cursor", cursor: pctAt(i, n) });
  const joins =
    span && againstLap?.kind === "ideal" && idealJoined
      ? idealJoined.seams
          .map((p) => unwrapInto(Math.round(p * (n - 1)), n, span.from, span.to))
          .filter((k): k is number => k != null)
      : [];
  const ctx: Ctx = { bundle, card, a, b, read, span, apex, cursorAt, onCursor, joins };
  const grade = (p: Pillar) => card.lines.find((l) => l.pillar === p)?.grade ?? null;
  const line = state.tab === "line";
  const cornerTab = state.tab === "braking" || state.tab === "steering" || state.tab === "throttle";
  const lineFills = line && (bundle.trackBoundary != null || bundle.trackWidth != null);

  return (
    <section
      aria-label="Pillars"
      style={{ flex: 1, minHeight: 0, display: "flex", flexDirection: "column", minWidth: 0 }}
    >
      <div
        role="tablist"
        className="scrollpane-x"
        style={{ flex: "none", display: "flex", gap: 2, padding: "4px 8px 0", boxShadow: `inset 0 -1px 0 ${dim(8)}` }}
      >
        {LAP_TABS.map((t) => {
          const on = state.tab === t;
          return (
            <button
              key={t}
              type="button"
              role="tab"
              aria-selected={on}
              className="pk"
              onClick={() => dispatch({ t: "tab", tab: t })}
              // Lights the tab's part on the car, if the Car panel is open. For
              // Throttle that is the part for the view the tab would open on.
              onMouseEnter={() => onHint?.(activeTarget(t, state.throttleView))}
              onMouseLeave={() => onHint?.(null)}
              style={{
                display: "flex",
                alignItems: "center",
                gap: 8,
                padding: "7px 12px 9px",
                flex: "none",
                border: 0,
                background: "transparent",
                font: "500 13px var(--font-heading)",
                color: on ? "var(--color-text)" : dim(50),
                boxShadow: on ? `inset 0 -2px 0 ${CH.a}` : "none",
              }}
            >
              {t !== "line" && <GradeChip grade={grade(t)} size={18} />}
              {PILLAR_LABEL[t]}
            </button>
          );
        })}
      </div>

      <div
        className="scrollpane"
        style={{
          flex: 1,
          minHeight: 0,
          display: "flex",
          flexDirection: "column",
          padding: line ? 0 : "12px 16px 14px",
        }}
      >
        {!line && state.tab !== "grip" && (
          <CornerPicker
            corners={corners}
            selected={selectedCornerId}
            onPick={(id) => dispatch(pickCorner(corners, id))}
          />
        )}
        <div
          key={state.tab}
          style={{
            animation: "fadeIn .2s both",
            // The line view lays itself out to fill a height; when the session
            // has no road to draw it is one paragraph and needs none.
            ...(line ? { flex: "1 0 auto", display: "flex", minHeight: lineFills ? LINE_MIN_HEIGHT : undefined } : {}),
            // Never wider than the panel: a chart that sizes itself to its box
            // (LineGap starts at 900 px) would otherwise hold the box open at
            // its first width, and the tab scrolled sideways (2026-12-17).
            minWidth: 0,
            // The corner tabs are a column whose chart takes the height the
            // panel has left (CornerTrace MIN_H and up).
            ...(cornerTab ? { flex: "1 0 auto", display: "flex", flexDirection: "column" as const } : {}),
          }}
        >
          {state.tab === "braking" && <Braking {...ctx} />}
          {state.tab === "steering" && <Steering {...ctx} />}
          {state.tab === "throttle" && <Throttle {...ctx} />}
          {line && <RacingLine />}
          {state.tab === "grip" && <Grip {...ctx} />}
        </div>
      </div>
    </section>
  );
}

// ─── Shared pieces ──────────────────────────────────────────────────────────

function CornerPicker({
  corners,
  selected,
  onPick,
}: {
  corners: Corner[];
  selected: number | null;
  onPick: (id: number) => void;
}) {
  const i = corners.findIndex((c) => c.id === selected);
  const c = corners[i] ?? null;
  const step = (d: number) => {
    if (corners.length === 0) return;
    const k = ((i < 0 ? 0 : i + d) + corners.length) % corners.length;
    onPick(corners[k].id);
  };
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 12, flexWrap: "wrap" }}>
      <button type="button" className="pk" aria-label="Previous corner" onClick={() => step(-1)} style={arrow}>
        <ChevronLeft size={15} />
      </button>
      <span style={{ font: "500 15px var(--font-heading)", minWidth: 44, textAlign: "center" }}>
        {c ? cornerLabel(c) : "No corner"}
      </span>
      <button type="button" className="pk" aria-label="Next corner" onClick={() => step(1)} style={arrow}>
        <ChevronRight size={15} />
      </button>
      {c && <CornerNameEditor key={c.id} corner={c} before={i > 0 ? corners[i - 1] : corners[corners.length - 1]} />}
      {c && (
        <span style={{ fontSize: 11.5, color: dim(45) }}>
          {c.radius_m != null && c.dir != null ? `${c.dir} turn, ${c.radius_m} m radius` : "radius not fitted"}
        </span>
      )}
    </div>
  );
}

/* The corner's name, and the way to change it.
 *
 * A name is saved for the layout, so it comes back on every session driven
 * there. "Same name as …" is how two corners the detector split become one:
 * they then read "Esses a" and "Esses b". Clearing a name the driver gave
 * brings back the seeded one, if the circuit has one. */
function CornerNameEditor({ corner, before }: { corner: Corner; before: Corner | null }) {
  const { renameCorner } = useProctor();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const save = async (name: string) => {
    setBusy(true);
    setProblem(null);
    try {
      await renameCorner(corner, name);
      setEditing(false);
    } catch (e) {
      setProblem(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  // The name to share, without the a/b a shared name is shown with.
  const baseOf = (c: Corner) => c.name_base ?? c.name ?? cornerLabel(c);
  const where = corner.name_source === "seed" ? "from a public track guide" : corner.name_source === "driver" ? "named by you" : null;

  if (!editing) {
    return (
      <span style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12.5 }}>
        {/* Where the name came from is a hover, not a caption. */}
        <span style={{ color: corner.name ? "var(--color-text)" : dim(45) }} title={where ? `Name ${where}` : undefined}>
          {corner.name ?? "unnamed"}
        </span>
        <button
          type="button"
          className="pk"
          aria-label={`Rename ${cornerName(corner)}`}
          title="Name this corner for this track"
          onClick={() => {
            setDraft(corner.name_source === "driver" && corner.name ? baseOf(corner) : "");
            setEditing(true);
          }}
          style={{ ...arrow, width: 24, height: 24 }}
        >
          <Pencil size={12} />
        </button>
      </span>
    );
  }

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void save(draft);
      }}
      style={{ display: "inline-flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}
    >
      <input
        autoFocus
        value={draft}
        maxLength={MAX_NAME}
        placeholder={corner.name ?? "e.g. Turn 7, Hairpin"}
        aria-label="Corner name"
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Escape") setEditing(false);
        }}
        style={{
          width: 170,
          padding: "4px 8px",
          borderRadius: 6,
          border: 0,
          font: "500 12.5px var(--font-body)",
          color: "var(--color-text)",
          background: dim(8),
        }}
      />
      <button type="submit" className="pk" disabled={busy} style={pill(true)}>
        Save
      </button>
      {/* Only a named corner can be joined: sharing an unnamed corner's
          "T5" would pass the parser's number off as the circuit's. */}
      {before && before.id !== corner.id && before.name && (
        <button
          type="button"
          className="pk"
          disabled={busy}
          onClick={() => void save(baseOf(before))}
          style={pill(false)}
          title={`One corner with two apexes: both read "${baseOf(before)}", as a and b`}
        >
          Same as {cornerLabel(before)}
        </button>
      )}
      {corner.name_source === "driver" && (
        <button type="button" className="pk" disabled={busy} onClick={() => void save("")} style={pill(false)}>
          Clear my name
        </button>
      )}
      <button type="button" className="pk" disabled={busy} onClick={() => setEditing(false)} style={pill(false)}>
        Cancel
      </button>
      {problem && <span style={{ fontSize: 11.5, color: TEXT.loss, flexBasis: "100%" }}>{problem}</span>}
    </form>
  );
}

const pill = (primary: boolean): React.CSSProperties => ({
  padding: "4px 10px",
  borderRadius: 6,
  border: 0,
  font: "500 11.5px var(--font-heading)",
  color: primary ? INK.bg : dim(70),
  background: primary ? INK.text : dim(7),
});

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

function Stat({
  label,
  value,
  sub,
  tone,
}: {
  label: string;
  value: string;
  sub?: string;
  tone?: "loss" | "gain" | null;
}) {
  return (
    <div style={{ minWidth: 0 }}>
      <div style={{ fontSize: 11, color: dim(48), marginBottom: 3 }}>{label}</div>
      <div
        className="num"
        style={{
          font: "500 19px var(--font-heading)",
          color: tone === "loss" ? TEXT.loss : tone === "gain" ? TEXT.gain : "var(--color-text)",
        }}
      >
        {value}
      </div>
      {sub && <div style={{ fontSize: 11, color: dim(45), marginTop: 2 }}>{sub}</div>}
    </div>
  );
}

function Stats({ children }: { children: React.ReactNode }) {
  return (
    <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: 16, marginBottom: 14 }}>
      {children}
    </div>
  );
}

/** A More row: a name, a reading, one short sentence, or the reason there is
 *  no reading. Missing is never drawn as zero. */
function Reading({
  name,
  value,
  say,
  missing,
}: {
  name: string;
  value?: string | null;
  say?: string | null;
  missing?: string | null;
}) {
  const absent = value == null;
  return (
    <div
      style={{
        display: "grid",
        gridTemplateColumns: "190px 110px 1fr",
        gap: 12,
        padding: "8px 0",
        boxShadow: `inset 0 -1px 0 ${dim(6)}`,
        alignItems: "baseline",
        fontSize: 12.5,
      }}
    >
      <span style={{ color: dim(70) }}>{name}</span>
      <span className="num" style={{ color: absent ? dim(40) : "var(--color-text)" }}>
        {absent ? "—" : value}
      </span>
      <span style={{ color: dim(absent ? 45 : 62), lineHeight: 1.5 }}>
        {absent ? missing ?? "Not measured this session." : say}
      </span>
    </div>
  );
}

const signedS = (v: number) => `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v).toFixed(2)} s`;
const toneOf = (v: number) => (v > MATCHED_BAND_S ? "loss" : v < -MATCHED_BAND_S ? "gain" : null);
const kmhOf = (ms: number) => `${Math.round(ms * 3.6)} km/h`;

/** "12 m later" / "12 m earlier" / "same place" — lap B against lap A, where a
 *  bigger distance along the lap is later. */
const pctOf = (v: number | null) => (v == null ? "—" : `${Math.round(v * 100)}%`);

function moved(atA: number | null, atB: number | null, later = "later", earlier = "earlier"): string | null {
  if (atA == null || atB == null) return null;
  const d = atB - atA;
  if (Math.abs(d) < 2) return "same place";
  return `${Math.round(Math.abs(d))} m ${d > 0 ? later : earlier}`;
}

function rec(v: unknown): Record<string, unknown> | null {
  return v && typeof v === "object" ? (v as Record<string, unknown>) : null;
}
function num(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}
function str(v: unknown): string | null {
  return typeof v === "string" ? v : null;
}

function NoCorner() {
  return <div style={{ fontSize: 12.5, color: dim(50), padding: "10px 0" }}>No corners were found in this session.</div>;
}

// ─── Braking ────────────────────────────────────────────────────────────────

function Braking({ bundle, card, a, b, read, span, apex, cursorAt, onCursor, joins }: Ctx) {
  const mps = card.metresPerSample;
  const ir = bundle.inputResponse?.brake;
  const style = rec(rec(bundle.metrics.report_card)?.driving_style);
  const hill = bundle.contactPatch?.grade.braking;
  const peak = bundle.grip?.session.peak_braking_g ?? null;

  // A corner neither lap braked for was slowed for with the throttle: the
  // tab reads its lift, and draws the throttle instead of a flat brake trace.
  const lifted = read?.leastThrottleA != null;
  const markers: TraceMarker[] = [];
  if (read && mps) {
    const [atA, atB, label] = lifted ? [read.liftAtA, read.liftAtB, "lift"] : [read.brakeAtA, read.brakeAtB, "brake"];
    if (atA != null) markers.push({ at: atA / mps, lap: "A", label });
    if (atB != null) markers.push({ at: atB / mps, lap: "B", label });
  }

  const lfbMs = num(style?.median_release_to_brake_ms);
  const lfbPct = num(style?.brake_before_lift_pct);

  return (
    <>
      {!read || !span ? (
        <NoCorner />
      ) : (
        <>
          <Stats>
            {lifted ? (
              <Stat
                label="Lift point"
                value={moved(read.liftAtA, read.liftAtB) ?? (read.liftAtB == null ? "no lift" : "—")}
                sub={`least throttle ${pctOf(read.leastThrottleB)} · ${card.nameA}: ${pctOf(read.leastThrottleA)}`}
              />
            ) : (
              <Stat
                label="Brake point"
                value={moved(read.brakeAtA, read.brakeAtB) ?? "—"}
                sub={read.brakeAtB == null ? "no braking found here on this lap" : `vs ${card.nameA}`}
              />
            )}
            <Stat
              label={read.corner.kind === "lift" ? "Apex speed" : "Slowest point"}
              value={kmhOf(read.minSpeedB)}
              sub={`${card.nameA}: ${kmhOf(read.minSpeedA)}`}
            />
            <Stat label={lifted ? "Lift zone" : "Braking zone"} value={signedS(read.braking)} tone={toneOf(read.braking)} />
          </Stats>
          <CornerTrace
            a={(lifted ? a.throttle : pedal(a)).map((v) => v * 100)}
            b={(lifted ? b.throttle : pedal(b)).map((v) => v * 100)}
            from={span.from}
            to={span.to}
            apex={apex}
            metresPerSample={mps}
            domain={[0, 100]}
            fmt={(v) => `${Math.round(v)}`}
            unit={lifted ? "throttle %" : "brake %"}
            markers={markers}
            ariaLabel={`${lifted ? "Throttle" : "Brake pedal"} through ${cornerName(read.corner)}, ${card.nameA} against lap ${card.lapB}`}
            cursor={cursorAt}
            onCursor={onCursor}
            joins={joins}
          />
          <LapKey a={card.nameA} b={`lap ${card.lapB}`} />
        </>
      )}

      <More hint="hardest stop, ABS, left-foot braking, hills">
        <Reading
          name="Hardest stop"
          value={peak != null ? `${peak.toFixed(2)} g` : null}
          say="The most braking force the car showed this session."
          missing={bundle.grip?.session.braking_reason}
        />
        <Reading
          name="ABS on"
          value={ir?.measured && ir.abs ? `${ir.abs.engaged_pct_of_braking.toFixed(0)}%` : null}
          say={ir?.measured && ir.abs ? `of braking time, in ${ir.abs.activation_events} separate stops.` : null}
          missing={ir && !ir.measured ? ir.reason : "This car's file does not say when ABS is working."}
        />
        <Reading
          name="Left-foot braking"
          value={lfbMs != null ? `${lfbMs > 0 ? "+" : ""}${Math.round(lfbMs)} ms` : null}
          say={
            lfbMs != null
              ? `Typical gap from lifting off to braking. A minus means the brake went on first${lfbPct != null ? `, which happened ${Math.round(lfbPct)}% of the time` : ""}.`
              : null
          }
          missing={str(style?.reason)}
        />
        <Reading
          name="Braking, hills taken out"
          value={
            hill?.measured && hill.peak_decel_g_grade_corrected != null
              ? `${hill.peak_decel_g_grade_corrected.toFixed(2)} g`
              : null
          }
          say={
            hill?.measured && hill.peak_decel_g_uncorrected != null
              ? `Hardest stop with the slope removed; ${hill.peak_decel_g_uncorrected.toFixed(2)} g as measured. Downhill makes stopping look weaker.`
              : null
          }
          missing={hill?.reason ?? bundle.contactPatch?.grade.reason}
        />
      </More>
    </>
  );
}

// ─── Steering ───────────────────────────────────────────────────────────────

function Steering({ bundle, card, a, b, read, span, apex, cursorAt, onCursor, joins }: Ctx) {
  const deg = (t: Trace) => t.steer.map((r) => (r * 180) / Math.PI);
  const st = bundle.inputResponse?.steering;
  const cp = bundle.contactPatch;
  const fat = rec(rec(bundle.metrics.report_card)?.fatigue_curve);
  const first = num(fat?.first_third_reversals_per_min);
  const last = num(fat?.last_third_reversals_per_min);

  return (
    <>
      {!read || !span ? (
        <NoCorner />
      ) : (
        <>
          <Stats>
            <Stat label="Most lock" value={`${Math.round(read.lockB)}°`} sub={`${card.nameA}: ${Math.round(read.lockA)}°`} />
            <Stat label="Apex speed" value={kmhOf(read.minSpeedB)} sub={`${card.nameA}: ${kmhOf(read.minSpeedA)}`} />
            <Stat label="Mid-corner" value={signedS(read.mid)} tone={toneOf(read.mid)} />
          </Stats>
          <CornerTrace
            a={deg(a)}
            b={deg(b)}
            from={span.from}
            to={span.to}
            apex={apex}
            metresPerSample={card.metresPerSample}
            fmt={(v) => `${Math.round(v)}°`}
            unit="steering"
            ariaLabel={`Steering angle through ${cornerName(read.corner)}, ${card.nameA} against lap ${card.lapB}`}
            cursor={cursorAt}
            onCursor={onCursor}
            joins={joins}
          />
          <LapKey a={card.nameA} b={`lap ${card.lapB}`} />
        </>
      )}

      <More hint="most lock, lock falloff, slip angle, late-run activity">
        <Reading
          name="Most lock"
          value={st?.measured ? `${Math.round(st.peak_steer_deg)}°` : null}
          say="The most the wheel was turned at speed this session."
          missing={st && !st.measured ? st.reason : null}
        />
        <Reading
          name="Lock falloff"
          value={st?.measured && st.falloff_past_peak_g != null ? `${st.falloff_past_peak_g.toFixed(2)} g` : null}
          say={
            st?.measured && st.most_lateral_g_band
              ? `Less cornering force with more lock than ${st.most_lateral_g_band}: past that, turning further turned the car less.`
              : null
          }
          missing={st?.measured ? st.falloff_note ?? "No drop in cornering force was found with more lock." : st?.reason}
        />
        <Reading
          name="Torque against lock"
          value={cp?.steerTorque.measured && cp.steerTorque.falloff_past_peak_nm != null ? `${cp.steerTorque.falloff_past_peak_nm.toFixed(1)} Nm` : null}
          say={cp?.steerTorque.measured ? "How much the wheel went light past its heaviest point: the front tyres letting go." : null}
          missing={
            cp?.steerTorque.reason ??
            (cp?.steerTorque.measured ? cp.steerTorque.falloff_note ?? "The wheel did not go light with more lock." : null)
          }
        />
        <Reading
          name="Understeer / oversteer"
          value={cp?.rotation.measured && cp.rotation.rotated_more_than_path_pct != null ? `${cp.rotation.rotated_more_than_path_pct.toFixed(0)}%` : null}
          say="Share of cornering where the car turned more than its path (oversteer side). The rest it turned less (understeer side)."
          missing={cp?.rotation.reason}
        />
        <Reading
          name="Slip angle"
          value={cp?.slip.measured && cp.slip.peak_deg != null ? `${cp.slip.peak_deg.toFixed(1)}°` : null}
          say={cp?.slip.measured && cp.slip.median_deg != null ? `Most the car slid sideways; ${cp.slip.median_deg.toFixed(1)}° typical in corners.` : null}
          missing={cp?.slip.reason}
        />
        <Reading
          name="Late-run steering activity"
          value={first != null && last != null ? `${first.toFixed(0)} → ${last.toFixed(0)}` : null}
          say="Steering corrections per minute, first third of the session against the last."
          missing={str(fat?.reason)}
        />
      </More>
    </>
  );
}

// ─── Throttle (with RPM and gears) ──────────────────────────────────────────

function Throttle({ bundle, card, a, b, read, span, apex, cursorAt, onCursor, joins }: Ctx) {
  const { state, dispatch } = useProctor();
  const view = state.throttleView;
  const setView = (v: ThrottleView) => dispatch({ t: "throttleView", view: v });
  const mps = card.metresPerSample;
  const shift = rec(bundle.metrics.shift_analysis);
  const byGear = rec(shift?.by_gear);
  const slip = bundle.inputResponse?.throttle;

  const markers: TraceMarker[] = [];
  if (read && mps && view === "throttle") {
    if (read.fullAtA != null) markers.push({ at: read.fullAtA / mps, lap: "A", label: "flat" });
    if (read.fullAtB != null) markers.push({ at: read.fullAtB / mps, lap: "B", label: "flat" });
  }

  const channel = (t: Trace) =>
    view === "throttle" ? t.throttle.map((v) => v * 100) : view === "rpm" ? t.rpm : t.gear;

  return (
    <>
      {!read || !span ? (
        <NoCorner />
      ) : (
        <>
          <Stats>
            <Stat
              label="Back on the throttle"
              value={moved(read.pickupAtA, read.pickupAtB) ?? "—"}
              sub={`vs ${card.nameA}`}
            />
            <Stat label="Flat out" value={moved(read.fullAtA, read.fullAtB) ?? "—"} sub={read.fullAtB == null ? "not flat out before the next corner" : `vs ${card.nameA}`} />
            <Stat label="Exit speed" value={kmhOf(read.exitSpeedB)} sub={`${card.nameA}: ${kmhOf(read.exitSpeedA)}`} />
            <Stat label="Exit" value={signedS(read.exit)} tone={toneOf(read.exit)} />
          </Stats>
          <div className="seg" style={{ display: "inline-flex", alignSelf: "flex-start", marginBottom: 8 }}>
            {(["throttle", "rpm", "gears"] as const).map((v) => (
              <button
                key={v}
                type="button"
                className="seg-opt"
                data-active={view === v}
                onClick={() => setView(v)}
                style={{ fontSize: 11.5, padding: "4px 11px" }}
              >
                {v === "throttle" ? "Throttle" : v === "rpm" ? "RPM" : "Gears"}
              </button>
            ))}
          </div>
          <CornerTrace
            a={channel(a)}
            b={channel(b)}
            from={span.from}
            to={span.to}
            apex={apex}
            metresPerSample={mps}
            domain={view === "throttle" ? [0, 100] : undefined}
            fmt={(v) => (view === "rpm" ? `${Math.round(v / 100) / 10}k` : `${Math.round(v)}`)}
            unit={view === "throttle" ? "throttle %" : view === "rpm" ? "rpm" : "gear"}
            markers={markers}
            step={view === "gears"}
            ariaLabel={`${view} through ${cornerName(read.corner)}, ${card.nameA} against lap ${card.lapB}`}
            cursor={cursorAt}
            onCursor={onCursor}
            joins={joins}
          />
          <LapKey a={card.nameA} b={`lap ${card.lapB}`} />
        </>
      )}

      <More hint="shift points, wheelspin on power">
        {byGear ? (
          <>
            {Object.entries(byGear).map(([g, v]) => {
              const e = rec(v);
              const rpm = num(e?.median_rpm);
              return (
                <Reading
                  key={g}
                  name={`Shift ${g} → ${Number(g) + 1}`}
                  value={rpm != null ? `${rpm.toLocaleString()} rpm` : null}
                  say={shiftSay(e)}
                />
              );
            })}
            <Reading
              name="Rev ceiling"
              value={num(shift?.rev_ceiling_rpm) != null ? `${num(shift?.rev_ceiling_rpm)!.toLocaleString()} rpm` : null}
              say={`the most the engine turned under power this session.${str(shift?.redline_note) ? ` ${cap(str(shift?.redline_note)!)}.` : ""}`}
              missing={
                shift && "rev_ceiling_basis" in shift
                  ? "too little time on the throttle to measure"
                  : "read before 18 December 2026; upload the file again to measure it"
              }
            />
          </>
        ) : (
          <Reading name="Shift points" value={null} missing={str(shift?.reason)} />
        )}
        <Reading
          name="Wheelspin on power"
          value={slip?.measured && slip.slip ? `${slip.slip.share_of_on_power_pct.toFixed(0)}%` : null}
          say="of time on the throttle with the driven wheels turning faster than the car."
          missing={slip && !slip.measured ? slip.reason : "No wheelspin on power was found."}
        />
      </More>
    </>
  );
}

// ─── Grip ───────────────────────────────────────────────────────────────────

function Grip({ bundle, card, a, b }: Ctx) {
  const evB = useMemo(() => bundle.events.filter((e) => e.lap_number === card.lapB), [bundle.events, card.lapB]);
  const { againstLap, cleanLaps, selectedCornerId, dispatch, limits } = useProctor();
  const used = useMemo(
    () => gripUsed(bundle.corners, cleanLaps.map((n) => bundle.traces[n]).filter((t): t is Trace => t != null), a, b),
    [bundle, cleanLaps, a, b],
  );
  // Lap A's slips come from its own session (card.ts), which since Phase 2 may
  // not be this one.
  const sA = card.slipsA;
  const sB = slipsOn(bundle.events, card.lapB);
  /* Grip used is a share of a driver's OWN envelope from their own session.
     For a lap from outside this session that is a different envelope, so the
     two percentages would not be measuring the same thing. */
  const usedA = againstLap ? null : bundle.traction.laps[card.lapA];
  const usedB = bundle.traction.laps[card.lapB];
  const grip = bundle.grip;
  const drift = grip?.stint;
  const driftPct =
    drift?.measured && drift.first_third_peak_mu && drift.last_third_peak_mu != null
      ? ((drift.last_third_peak_mu - drift.first_third_peak_mu) / drift.first_third_peak_mu) * 100
      : null;

  return (
    <>
      <Stats>
        {/* A count from a session that did not keep every slip is a lower
            bound, never a count (card.ts slipsComplete). */}
        <Stat
          label="Slips this lap"
          value={card.slipsComplete ? `${sB.total}` : "—"}
          sub={card.slipsComplete ? `${sB.lock} lockup${sB.lock === 1 ? "" : "s"}, ${sB.spin} wheelspin` : "counts incomplete; re-ingest to count all"}
        />
        <Stat
          label={`Slips on ${card.nameA}`}
          value={card.slipsCompleteA ? `${sA.total}` : "—"}
          sub={card.slipsCompleteA ? `${sA.lock} lockup${sA.lock === 1 ? "" : "s"}, ${sA.spin} wheelspin` : "counts incomplete; re-ingest to count all"}
        />
        <Stat
          label="How much of your grip you used"
          value={usedB != null ? `${usedB.toFixed(0)}%` : "—"}
          sub={
            usedA != null
              ? `${card.nameA}: ${usedA.toFixed(0)}%`
              : againstLap?.kind === "ideal"
                ? `not scored for ${card.nameA}: it is joined from several laps, and grip used is scored per driven lap`
                : againstLap
                  ? `not compared with ${card.nameA}: each is a share of its own session's grip`
                  : "not scored"
          }
        />
      </Stats>

      {bundle.traction.envelope.length === 0 ? (
        <div style={{ fontSize: 12.5, color: dim(50) }}>
          {bundle.absences.find((x) => x.key === "traction_circle")?.reason ?? "No G-circle was computed for this session."}
        </div>
      ) : (
        // Side by side when there is room for both; stacked below that, or the
        // slip table is crushed to a word a line (2026-12-17, phones).
        <div className="grip-wrap">
        <div className="grip-split">
          <div>
            <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 4 }}>
              <span style={{ font: "500 12.5px var(--font-heading)" }}>G-circle</span>
              <span style={{ fontSize: 11, color: dim(45) }}>slips on lap {card.lapB} marked on the rim</span>
              <span style={{ flex: 1 }} />
              <Fine>
                Each dot is a moment of a clean lap this session: across is
                cornering force, up is accelerating, down is braking. The outline
                is the edge of what you used — your grip, not the car&apos;s
                limit. A tick outside it is a lockup or wheelspin, placed in the
                direction the car was being pushed when the wheel let go.
              </Fine>
            </div>
            <TractionCircle traction={bundle.traction} events={evB} height={400} />
          </div>
          <SlipList events={evB} corners={bundle.corners} />
        </div>
        </div>
      )}

      <GripByCorner
        rows={used}
        corners={bundle.corners}
        nameA={card.nameA}
        lapB={card.lapB}
        selected={selectedCornerId}
        onPick={(id) => dispatch(pickCorner(bundle.corners, id))}
        limits={limits}
      />

      <More hint="grip vs speed, grip drift, force vs load">
        {grip?.bands.map((g) => (
          <Reading
            key={g.band}
            name={`Grip at ${g.band}`}
            value={g.measured && g.peak_combined_g != null ? `${g.peak_combined_g.toFixed(2)} g` : null}
            say="Most combined force at this speed."
            missing={g.reason}
          />
        ))}
        <Reading
          name="Grip drift"
          value={driftPct != null ? `${driftPct > 0 ? "+" : ""}${driftPct.toFixed(0)}%` : null}
          say={driftPct != null ? `Peak grip in the last third of the session against the first.${drift?.wear_masked ? " Tire wear is frozen in this file, so this is not wear." : ""}` : null}
          missing={drift?.reason}
        />
        {grip && (
          <div style={{ marginTop: 14 }}>
            <div style={{ font: "500 12.5px var(--font-heading)", marginBottom: 6 }}>Force vs load</div>
            <GripLoadCurve grip={grip} />
          </div>
        )}
      </More>
    </>
  );
}

/** The hardest each corner was turned: this lap, lap A, and the most on any
 *  clean lap this session (gripUsed.ts). A reading, never a grade. */
function GripByCorner({
  rows,
  corners,
  nameA,
  lapB,
  selected,
  onPick,
  limits,
}: {
  rows: CornerGripUsed[];
  corners: Corner[];
  nameA: string;
  lapB: number;
  selected: number | null;
  onPick: (id: number) => void;
  /** The limits lap, for its time found and slowest speed per corner. */
  limits: LimitsLap | null;
}) {
  if (rows.length === 0) return null;
  const model = new Map((limits?.corners ?? []).map((c) => [c.cornerId, c]));
  const g = (v: number | null) => (v == null ? "—" : `${v.toFixed(2)} g`);
  const laps = rows[0]?.laps ?? 0;
  return (
    <div style={{ marginTop: 18 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 6 }}>
        <span style={{ font: "500 12.5px var(--font-heading)" }}>Hardest you turned, by corner</span>
        <span style={{ fontSize: 11, color: dim(45) }}>{laps} clean lap{laps === 1 ? "" : "s"}</span>
        <span style={{ flex: 1 }} />
        <Fine>
          The peak sideways force through each corner, averaged over {SMOOTH_SAMPLES} samples so a kerb strike is
          not counted. &ldquo;Most here&rdquo; is the hardest any clean lap this session turned there, and which lap; hover
          it for how many laps came within {NEAR_G} g of it. It shows the car was turned that hard there, not why: a different line
          turns harder too, and a car sliding wide turns less hard than one that grips.
          {limits && (
            <>
              {" "}&ldquo;Limits lap&rdquo; is how much quicker your limits lap (a model from your quickest{" "}
              {limits.laps.length} clean laps) is over each corner&apos;s share of the lap than your best lap, and how
              much faster it is at the corner&apos;s slowest point.
            </>
          )}
        </Fine>
      </div>
      <table style={{ width: "100%", maxWidth: 620, borderCollapse: "collapse", fontSize: 12 }}>
        <thead>
          <tr style={{ color: dim(45), fontSize: 10.5, textAlign: "left" }}>
            {["", `lap ${lapB}`, nameA, "most here", ...(limits ? ["limits lap"] : [])].map((h) => (
              <th key={h} style={{ fontWeight: 400, padding: "4px 10px 4px 0" }}>{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const c = corners.find((k) => k.id === r.cornerId);
            const short = r.b != null && r.most != null && r.b <= r.most - SHORT_G;
            return (
              <tr
                key={r.cornerId}
                className="num"
                onClick={() => onPick(r.cornerId)}
                style={{
                  cursor: "pointer",
                  boxShadow: `inset 0 -1px 0 ${dim(6)}`,
                  background: r.cornerId === selected ? dim(5) : undefined,
                }}
              >
                <td style={{ padding: "6px 10px 6px 0", fontFamily: "var(--font-body)" }}>{c ? cornerName(c) : r.cornerId}</td>
                <td style={{ color: short ? TEXT.loss : undefined }}>{g(r.b)}</td>
                <td>{g(r.a)}</td>
                <td title={r.near > 1 ? `${r.near} laps came within ${NEAR_G} g of this` : undefined}>
                  {g(r.most)}
                  {r.mostLap != null && <span style={{ color: dim(45) }}> lap {r.mostLap}</span>}
                </td>
                {limits && <td>{modelCell(model.get(r.cornerId))}</td>}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** The limits lap through one corner: time found, then how much faster at
 *  its slowest point than the best lap. */
function modelCell(c: LimitsCorner | undefined) {
  if (!c) return "—";
  const dv = (c.minLimits - c.minBest) * 3.6;
  return (
    <>
      {c.gain >= 0.005 ? `${c.gain.toFixed(2)} s` : "level"}
      {dv >= 0.5 && <span style={{ color: dim(45) }}> · +{dv.toFixed(0)} km/h</span>}
    </>
  );
}

export function SlipList({ events, corners }: { events: SessionBundle["events"]; corners: Corner[] }) {
  if (events.length === 0) {
    return <div style={{ fontSize: 12.5, color: dim(55), paddingTop: 30 }}>No lockups or wheelspin on this lap.</div>;
  }
  const unread = events.filter((e) => !e.inputs).length;
  return (
    <div className="slip-list" style={{ minWidth: 0 }}>
      <div style={{ font: "500 12.5px var(--font-heading)", marginBottom: 6 }}>What you were doing when it slipped</div>
      <div className="scrollpane" style={{ maxHeight: 330 }}>
        <table className="slip-table" style={{ width: "100%", borderCollapse: "collapse", fontSize: 12 }}>
          <thead>
            <tr style={{ color: dim(45), fontSize: 10.5, textAlign: "left" }}>
              {["", "where", "speed", "gear", "throttle", "brake", "steering"].map((h) => (
                <th key={h} className={h === "gear" ? "slip-gear" : undefined} style={{ fontWeight: 400 }}>
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {events.map((e, i) => {
              const c = nearestCorner(corners, e.pct);
              const x = e.inputs;
              const v = (n: number | null | undefined, u = "") => (n == null ? "—" : `${Math.round(n)}${u}`);
              return (
                <tr key={i} className="num" style={{ boxShadow: `inset 0 -1px 0 ${dim(6)}` }}>
                  <td style={{ color: SLIP_COLOR[e.kind], fontFamily: "var(--font-body)" }}>
                    {e.kind === "lockup" ? "lockup" : "wheelspin"}
                  </td>
                  <td>{c ? cornerName(c) : "—"}</td>
                  <td>{v(x?.speed_kmh, " km/h")}</td>
                  <td className="slip-gear">{x?.gear ?? "—"}</td>
                  <td>{v(x?.throttle_pct, "%")}</td>
                  <td>{v(x?.brake_pedal_pct, "%")}</td>
                  <td>{v(x?.steer_deg, "°")}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div style={{ fontSize: 10.5, color: dim(40), marginTop: 6, display: "flex", gap: 6, alignItems: "center" }}>
        <span style={{ width: 8, height: 8, borderRadius: 2, background: INK.neutral700 }} />
        readings at the moment the wheel let go; nothing here says why.
      </div>
      {unread > 0 && (
        <div style={{ fontSize: 10.5, color: dim(45), marginTop: 4 }} data-slips-unread={unread}>
          {unread === events.length ? "No readings" : `No readings for ${unread}`}: this session was read when only its
          sharpest 50 of each kind kept them. Send its file again (reingest.bat) to see every one.
        </div>
      )}
    </div>
  );
}

/** One gear's typical shift against what the file and the session measured:
 *  the file's redline only where the engine respected it, else the rev
 *  ceiling; and the car's shift light when the file gives one. */
function shiftSay(e: Record<string, unknown> | null): string {
  const parts = [`typical, over ${num(e?.count) ?? 0} shifts`];
  // A session read before 2026-12-18 may carry a redline the engine ran well
  // past (the GT4's 6,500): over 105% it is not the rev limit, so it is left out.
  const redline = num(e?.pct_of_redline);
  const ceiling = num(e?.pct_of_ceiling);
  if (redline != null && redline <= 105) parts.push(`${redline}% of the redline`);
  else if (ceiling != null) parts.push(`${ceiling}% of the rev ceiling`);
  const light = num(e?.vs_shift_light_rpm);
  if (light != null) {
    parts.push(
      light === 0 ? "at the shift light" : `${Math.abs(light).toLocaleString()} rpm ${light > 0 ? "after" : "before"} the shift light`,
    );
  }
  return `${parts.join("; ")}.`;
}

function cap(t: string): string {
  return t.charAt(0).toUpperCase() + t.slice(1);
}
