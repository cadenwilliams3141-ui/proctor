"use client";

/* The report card: what the driver's best lap did differently, in five lines.
 *
 * Read top to bottom it is a coach's note on one lap — the gap, where in the
 * corners it went, what went well, then one line per pillar with a grade. Every
 * line describes ("your best lap braked 60 m later"); none advises. The grades
 * are the one exception to "observations, not verdicts", chosen in round 2 of
 * the 2026-12 redesign, and they are only ever a rank among the driver's own
 * clean laps of this session (CLAUDE.md, honesty rules).
 *
 * Clicking a line opens its page on the corner the sentence is about.
 *
 * Corner focus (2026-12-18): the corners that cost the most are chips here,
 * since the card leads the Lap screen. A chip focuses its corner, and then the
 * card reads that corner alone: what it cost in each phase, and what each lap
 * did there side by side (lib/proctor/focus.ts). */

import AgainstPicker from "@/components/proctor/lap/AgainstPicker";
import Fine from "@/components/proctor/lap/Fine";
import { cornerName } from "@/lib/proctor/cornerNames";
import { CH, TEXT, dim, INK } from "@/lib/proctor/channels";
import {
  CARD_THRESHOLDS,
  JOIN_KMH,
  GRADES,
  MIN_GRADED_LAPS,
  NOTICE_METRES,
  type Card,
  type Grade,
  type Pillar,
  type PillarLine,
} from "@/lib/proctor/card";
import type { CornerFocus, CostlyCorner } from "@/lib/proctor/focus";
import { fmtLap } from "@/lib/proctor/format";
import { LIMITS_LAPS, type LimitsLap } from "@/lib/proctor/limits";
import { mixHex } from "@/lib/proctor/lapView";

export const PILLAR_LABEL: Record<Pillar, string> = {
  braking: "Braking",
  steering: "Steering",
  throttle: "Throttle",
  line: "Line",
  grip: "Grip",
};

const pct = (v: number) => `${Math.round(v * 100)}%`;

/** What each row's (i) says: how its sentence and mark were measured. */
const FINE: Record<Pillar, string> = {
  braking: `The braking zone runs from whichever lap braked first to where the lap it’s compared with came off the brake, in each corner. A braking point is where the pedal passes ${pct(CARD_THRESHOLDS.brakeHold)} on its way past ${pct(CARD_THRESHOLDS.brakeOn)}, read between samples. Points less than ${NOTICE_METRES} m apart (or one grid step, if longer) count as level. In a corner neither lap braked for, the lift stands in: from where the throttle dropped under ${pct(1 - CARD_THRESHOLDS.brakeHold)} on its way below ${pct(1 - CARD_THRESHOLDS.brakeOn)}, to where it was back up. The time is how much this lap lost or gained there, all corners added up.`,
  steering: `Mid-corner runs from coming off the brake to being back on the throttle (${pct(CARD_THRESHOLDS.pickup)}). Lock is the most the wheel was turned into the corner; turned the other way, as in a catch, doesn’t count.`,
  throttle: `The exit runs from back on the throttle (${pct(CARD_THRESHOLDS.pickup)}) to the end of the corner. Flat out means ${pct(CARD_THRESHOLDS.full)} throttle or more. Points less than ${NOTICE_METRES} m apart (or one grid step, if longer) count as level.`,
  line: "How far apart the two laps were across the track at the apex, from GPS. The file rounds GPS to about half a metre, so smaller gaps are not shown.",
  grip: "A slip is a lockup or a wheelspin: a wheel turning clearly slower or faster than the car is travelling. Counted per lap, by where it happened.",
};

export function gradeColor(g: Grade): string {
  const i = GRADES.indexOf(g);
  return mixHex(CH.gain, CH.loss, i / (GRADES.length - 1));
}

export function GradeChip({ grade, size = 26 }: { grade: Grade | null; size?: number }) {
  return (
    <span
      aria-label={grade ? `Grade ${grade}` : "No grade"}
      style={{
        width: size,
        height: size,
        flex: "none",
        borderRadius: 6,
        display: "grid",
        placeItems: "center",
        font: `600 ${Math.round(size * 0.52)}px var(--font-heading)`,
        color: grade ? INK.bg : dim(40),
        background: grade ? gradeColor(grade) : "transparent",
        boxShadow: grade ? "none" : `inset 0 0 0 1px ${dim(18)}`,
      }}
    >
      {grade ?? "–"}
    </span>
  );
}

/* Getters: the colours are the look's at the moment they are drawn. */
const TONE: Record<PillarLine["mark"]["tone"], string> = {
  get loss() {
    return TEXT.loss;
  },
  get gain() {
    return TEXT.gain;
  },
  plain: "var(--color-text)",
};

function signed(v: number): string {
  return `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v).toFixed(2)} s`;
}

export default function ReportCard({
  card,
  lapBTime,
  nameA,
  cleanCount,
  onLine,
  activePillar,
  limits = null,
  limitsMissing = null,
  costly = [],
  focus = null,
  onCorner,
  onWholeLap,
}: {
  card: Card;
  lapBTime: number;
  /** "your best lap" or "lap 7". */
  nameA: string;
  cleanCount: number;
  onLine: (pillar: Pillar, cornerId: number | null) => void;
  activePillar: Pillar | null;
  /** "Your limits lap" (lib/proctor/limits.ts), or why there is none. */
  limits?: LimitsLap | null;
  limitsMissing?: string | null;
  /** The corners that cost the most, costliest first (focus.ts). */
  costly?: CostlyCorner[];
  /** The focused corner, read for the card; null on the whole lap. */
  focus?: CornerFocus | null;
  onCorner?: (id: number) => void;
  onWholeLap?: () => void;
}) {
  const { split } = card;
  const parts = [
    { key: "braking", label: "braking zones", v: split.braking },
    { key: "mid", label: "mid-corner", v: split.mid },
    { key: "exit", label: "exits", v: split.exit },
    // Shown only when it is big enough to see: a sliver labelled "straights"
    // would claim a share the bar cannot draw.
    ...(Math.abs(split.straights) >= 0.01 ? [{ key: "straights", label: "straights", v: split.straights }] : []),
  ];
  const total = parts.reduce((s, p) => s + Math.abs(p.v), 0);
  const ahead = card.lapDelta < 0;
  const well = card.wellIds.map((id) => {
    const c = card.corners.find((r) => r.corner.id === id)?.corner;
    return c ? cornerName(c) : `T${id}`;
  });

  return (
    /* The panel round it is the card's frame and carries its title; the card
       scrolls inside it when the panel is shorter than the card. */
    <section
      aria-label="Report card"
      className="scrollpane"
      style={{
        flex: 1,
        minHeight: 0,
        padding: "12px 16px 14px",
        display: "flex",
        flexDirection: "column",
        gap: 14,
        minWidth: 0,
      }}
    >
      {/* Wraps when the panel is too narrow for both: the gap goes under the lap
          rather than over its time. */}
      <header style={{ display: "flex", flexWrap: "wrap", alignItems: "flex-end", gap: "8px 14px", flex: "none" }}>
        <div style={{ minWidth: 0, flex: "1 1 180px" }}>
          <div style={{ font: "500 22px var(--font-heading)" }}>
            Lap {card.lapB} <span className="num" style={{ fontSize: 15, color: dim(55) }}>{fmtLap(lapBTime)}</span>
          </div>
          <AgainstPicker />
        </div>
        <div style={{ textAlign: "right", flex: "none" }}>
          <div className="num" style={{ font: "500 26px var(--font-heading)", color: ahead ? TEXT.gain : TEXT.loss }}>
            {signed(card.lapDelta)}
          </div>
          <div style={{ fontSize: 11, color: dim(45) }}>{ahead ? "ahead" : "behind"}</div>
        </div>
      </header>

      <CostlyChips costly={costly} focused={focus?.corner.id ?? null} nameA={nameA} onCorner={onCorner} />

      {focus ? (
        <FocusSection focus={focus} card={card} nameA={nameA} onLine={onLine} onWholeLap={onWholeLap} />
      ) : (
      <>
      {/* Where the gap went: the corners split into their three phases. */}
      <div>
        <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 7 }}>
          <span style={{ font: "500 12px var(--font-heading)" }}>Where the gap went</span>
          <span style={{ flex: 1 }} />
          <Fine>
            Each corner is cut into three: braking, from whichever lap braked
            first (or lifted, where neither braked); the middle, from where
            {nameA} came off the brake; and the
            exit, from where {nameA} was back on the throttle. Everything else
            counts as straights. The parts add up to the whole gap.
          </Fine>
        </div>
        <div style={{ display: "flex", height: 12, borderRadius: 6, overflow: "hidden", gap: 2, background: total > 0 ? "transparent" : INK.neutral800 }}>
          {total > 0 &&
            parts.map((p) => (
              <span
                key={p.key}
                title={`${p.label} ${signed(p.v)}`}
                style={{
                  width: `${((Math.abs(p.v) / total) * 100).toFixed(1)}%`,
                  background: p.v > 0 ? CH.loss : CH.gain,
                  opacity: p.key === "straights" ? 0.45 : 0.85,
                }}
              />
            ))}
        </div>
        <div style={{ display: "flex", flexWrap: "wrap", gap: "4px 16px", marginTop: 7, fontSize: 11.5, color: dim(60) }}>
          {parts.map((p) => (
            <span key={p.key}>
              {p.label}{" "}
              <span className="num" style={{ color: p.v > 0 ? TEXT.loss : p.v < 0 ? TEXT.gain : dim(60) }}>
                {signed(p.v)}
              </span>
            </span>
          ))}
        </div>
      </div>

      <div style={{ display: "flex", flexDirection: "column", gap: 6, fontSize: 12.5, lineHeight: 1.5 }}>
        {well.length > 0 && (
          <div style={{ color: dim(78) }} title={`Corners where this lap matched or beat ${nameA}`}>
            <span style={{ color: TEXT.gain, fontWeight: 500 }}>Went well: </span>
            {listOf(well)}
          </div>
        )}
        <Targets card={card} limits={limits} limitsMissing={limitsMissing} />
      </div>

      <div role="list" style={{ display: "flex", flexDirection: "column", boxShadow: `inset 0 1px 0 ${dim(8)}` }}>
        {card.lines.map((l) => (
          <Row
            key={l.pillar}
            line={l}
            active={activePillar === l.pillar}
            onClick={() => onLine(l.pillar, l.cornerId)}
          />
        ))}
      </div>

      <div style={{ display: "flex", gap: 8, alignItems: "flex-start", fontSize: 11, color: dim(45), lineHeight: 1.5 }}>
        <span style={{ flex: 1 }}>
          {card.gradesMissing ?? `Ranked among your ${cleanCount} clean laps.`}
        </span>
        <Fine label="How grades and lines are measured" width={360}>
          <span style={{ display: "block" }}>
            A grade is this lap&apos;s place among your own clean laps of this session, never a standard. The quickest
            fifth gets A, then B, C, D, and the slowest fifth F. Braking, steering and throttle rank by time in that
            phase; grip ranks by slips, fewest first. Line has no grade: a wider or tighter line is not better or worse
            by itself. Grades need {MIN_GRADED_LAPS} clean laps.
          </span>
          {card.lines.map((l) => (
            <span key={l.pillar} style={{ display: "block", marginTop: 8 }}>
              <b style={{ fontWeight: 500, color: "var(--color-text)" }}>{PILLAR_LABEL[l.pillar]}.</b>{" "}
              {FINE[l.pillar]}
            </span>
          ))}
          <span style={{ display: "block", marginTop: 8 }}>Click a line to open its page on that corner.</span>
        </Fine>
      </div>
      </>
      )}
    </section>
  );
}

/** The corners that cost the most, each one click from being focused. */
function CostlyChips({
  costly,
  focused,
  nameA,
  onCorner,
}: {
  costly: CostlyCorner[];
  focused: number | null;
  nameA: string;
  onCorner?: (id: number) => void;
}) {
  return (
    <div style={{ flex: "none" }}>
      <div style={{ fontSize: 11, color: dim(45), marginBottom: 6 }}>
        {costly.length > 0 ? "Corners that cost the most" : `No corner cost time against ${nameA}.`}
      </div>
      {costly.length > 0 && (
        <div role="group" aria-label="Corners that cost the most" style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
          {costly.map((c) => {
            const on = c.id === focused;
            return (
              <button
                key={c.id}
                type="button"
                className="pk"
                aria-pressed={on}
                title={on ? `${c.name ?? c.label}: back to the whole lap` : `${c.name ?? c.label}: focus every view on it`}
                onClick={() => onCorner?.(c.id)}
                style={{
                  display: "inline-flex",
                  alignItems: "baseline",
                  gap: 6,
                  padding: "4px 9px",
                  borderRadius: 7,
                  border: 0,
                  font: "500 12px var(--font-heading)",
                  color: on ? INK.bg : "var(--color-text)",
                  background: on ? INK.text : dim(6),
                }}
              >
                {c.label}
                {c.name && <span style={{ fontWeight: 400, fontSize: 11.5, color: on ? INK.bg : dim(55) }}>{c.name}</span>}
                <span className="num" style={{ fontSize: 11.5, color: on ? INK.bg : TEXT.loss }}>
                  +{c.cost.toFixed(2)}
                </span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

const PHASES = [
  { key: "braking", label: "braking" },
  { key: "mid", label: "mid-corner" },
  { key: "exit", label: "exit" },
] as const;

/** One corner, read alone: its cost by phase, one sentence, and what each lap
 *  did there. Every figure is the card's own corner read. */
function FocusSection({
  focus,
  card,
  nameA,
  onLine,
  onWholeLap,
}: {
  focus: CornerFocus;
  card: Card;
  nameA: string;
  onLine: (pillar: Pillar, cornerId: number | null) => void;
  onWholeLap?: () => void;
}) {
  const { corner, total } = focus;
  const tone = total > 0.004 ? TEXT.loss : total < -0.004 ? TEXT.gain : dim(60);
  const name = cornerName(corner);
  const label = corner.label ?? `T${corner.id}`;
  return (
    <section aria-label={`Focused on ${name}`} className="focus-card">
      <div style={{ display: "flex", alignItems: "baseline", gap: 10, flexWrap: "wrap" }}>
        <span style={{ font: "500 17px var(--font-heading)" }}>{label}</span>
        {name !== label && <span style={{ fontSize: 13, color: dim(60) }}>{name}</span>}
        <span style={{ flex: 1 }} />
        <span className="num" style={{ font: "500 17px var(--font-heading)", color: tone }}>
          {signed(total)}
        </span>
        <span style={{ fontSize: 11, color: dim(45) }}>here</span>
      </div>
      <div style={{ display: "flex", flexWrap: "wrap", gap: "4px 16px", fontSize: 11.5, color: dim(60) }}>
        {PHASES.map((p) => {
          const v = focus[p.key];
          return (
            <span key={p.key}>
              {p.label}{" "}
              <span className="num" style={{ color: v > 0.004 ? TEXT.loss : v < -0.004 ? TEXT.gain : dim(60) }}>
                {signed(v)}
              </span>
            </span>
          );
        })}
      </div>
      <p style={{ margin: 0, fontSize: 13, lineHeight: 1.5, color: dim(85) }}>{focus.say}</p>
      <div role="table" aria-label={`${name}, lap by lap`} className="focus-table">
        <div role="row" className="ft-head">
          <span role="columnheader" />
          <span role="columnheader" className="ft-num">
            <Dot color={CH.a} />
            {nameA}
          </span>
          <span role="columnheader" className="ft-num">
            <Dot color={CH.b} />
            lap {card.lapB}
          </span>
          <span role="columnheader" className="ft-num">
            lap {card.lapB} was
          </span>
        </div>
        {focus.rows.map((r) => (
          <div role="row" key={r.label}>
            <span role="rowheader">{r.label}</span>
            <span role="cell" className="num ft-num">{r.a}</span>
            <span role="cell" className="num ft-num">{r.b}</span>
            <span role="cell" className="ft-num" style={{ color: "var(--color-text)" }}>{r.diff}</span>
          </div>
        ))}
      </div>
      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 6, fontSize: 11.5, color: dim(50) }}>
        <span>See it on</span>
        {(["braking", "steering", "throttle", "line", "grip"] as const).map((p) => (
          <button key={p} type="button" className="pk focus-link" onClick={() => onLine(p, corner.id)}>
            {PILLAR_LABEL[p]}
          </button>
        ))}
        <span style={{ flex: 1 }} />
        {onWholeLap && (
          <button type="button" className="btn btn-secondary" onClick={onWholeLap} style={{ fontSize: 11.5, padding: "3px 10px" }}>
            Whole lap
          </button>
        )}
      </div>
    </section>
  );
}

function Dot({ color }: { color: string }) {
  return <span style={{ display: "inline-block", width: 7, height: 7, borderRadius: 4, background: color, marginRight: 5 }} />;
}

function Row({ line, active, onClick }: { line: PillarLine; active: boolean; onClick: () => void }) {
  return (
    <div
      role="listitem"
      className="crow card-row"
      onClick={onClick}
      onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), onClick())}
      tabIndex={0}
      aria-current={active ? "true" : undefined}
      style={{
        /* The grid is in globals.css (.card-row), because it changes with the
           panel's width: in a narrow panel the sentence takes its own line.
           The value column is capped: an `auto` track takes its full
           one-line width before `1fr` gets any, so a long sub-label
           ("widest gap to your best line on 16 Jul", or a reference
           driver's name) squeezed the sentence to one word a line. */
        alignItems: "center",
        padding: "9px 6px",
        margin: "0 -6px",
        borderRadius: "var(--radius-sm)",
        cursor: "pointer",
        boxShadow: `inset 0 -1px 0 ${dim(6)}`,
        background: active ? dim(5) : "transparent",
      }}
    >
      <span className="cr-chip">
        <GradeChip grade={line.grade} />
      </span>
      <span className="cr-label" style={{ font: "500 12.5px var(--font-heading)" }}>
        {PILLAR_LABEL[line.pillar]}
      </span>
      <span className="cr-say" style={{ fontSize: 12.5, lineHeight: 1.45, color: line.say ? dim(82) : dim(45), minWidth: 0 }}>
        {line.say ?? line.missing ?? "Nothing to compare here."}
      </span>
      <span className="cr-mark" style={{ textAlign: "right" }}>
        <span className="num" style={{ display: "block", fontSize: 12.5, color: TONE[line.mark.tone] }}>
          {line.mark.value}
        </span>
        {line.mark.sub && <span style={{ display: "block", fontSize: 10.5, color: dim(42) }}>{line.mark.sub}</span>}
      </span>
    </div>
  );
}

/** The ideal lap and the limits lap side by side, each as its time and how far
 * under the best lap it is. One (i) explains both; a missing one says why. */
function Targets({
  card,
  limits,
  limitsMissing,
}: {
  card: Card;
  limits: LimitsLap | null;
  limitsMissing: string | null;
}) {
  const cells = [
    { key: "ideal", label: "Ideal lap", time: card.ideal?.time ?? null, under: card.ideal?.underBest ?? 0 },
    ...(limits || limitsMissing
      ? [
          {
            key: "limits",
            label: limits ? `Limits lap · model of ${limits.laps.length}` : "Limits lap",
            time: limits?.time ?? null,
            under: limits?.underBest ?? 0,
          },
        ]
      : []),
  ];
  const missing = [card.ideal ? null : card.idealMissing, limits ? null : limitsMissing].filter(
    (m): m is string => !!m,
  );
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
      <div style={{ display: "flex", flexWrap: "wrap", gap: "6px 18px", alignItems: "flex-end" }}>
        {cells.map((c) => (
          <div key={c.key} style={{ minWidth: 0 }}>
            <div style={{ fontSize: 10.5, color: dim(45) }}>{c.label}</div>
            {c.time != null ? (
              <div className="num" style={{ fontSize: 13.5, color: "var(--color-text)" }}>
                {fmtLap(c.time)}
                {/* Only a difference that survives rounding: never "−0.00 s". */}
                {c.under >= 0.005 && (
                  <span style={{ fontSize: 11.5, color: dim(55) }}> −{c.under.toFixed(2)} s</span>
                )}
              </div>
            ) : (
              <div style={{ fontSize: 13.5, color: dim(40) }}>–</div>
            )}
          </div>
        ))}
        <span style={{ flex: 1 }} />
        <Fine label="About the ideal and limits laps" width={340}>
          <span style={{ display: "block" }}>
            Both are against your best lap: the small number is how much quicker each is.
          </span>
          <span style={{ display: "block", marginTop: 8 }}>
            <b style={{ fontWeight: 500, color: "var(--color-text)" }}>Ideal lap.</b> Your quickest version of every
            corner this session, joined up. Each corner runs from halfway along the straight before it to halfway
            along the straight after, so the pieces join with no gap and no overlap. Two laps only hand over where they
            were within {JOIN_KMH} km/h of each other, so no join is a jump the car could not make; of those choices,
            the quickest in total. It is a lap you drove in pieces, not one you drove.
          </span>
          <span style={{ display: "block", marginTop: 8 }}>
            <b style={{ fontWeight: 500, color: "var(--color-text)" }}>Limits lap.</b> A model, not a lap anyone
            drove. At each place on the lap it allows the hardest you turned, braked and gathered speed there on any
            of your quickest {limits ? limits.laps.length : LIMITS_LAPS} clean laps, held for a few metres so a kerb strike
            does not count, then drives your best lap&apos;s line as fast as that allows. The hill is in it. It knows
            nothing of grip you never used, so it is not the car&apos;s limit or a professional&apos;s lap. Not
            graded. The whole-lap traces can draw its speed.
          </span>
        </Fine>
      </div>
      {missing.map((m) => (
        <div key={m} style={{ fontSize: 11.5, color: dim(50) }}>
          {m}
        </div>
      ))}
    </div>
  );
}

function listOf(items: string[]): string {
  if (items.length <= 1) return items.join("");
  return `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}
