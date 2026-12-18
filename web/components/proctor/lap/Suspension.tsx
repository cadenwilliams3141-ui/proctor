"use client";

/* Dampers and ride height on the Analysis page (2026-12-18), read from the
 * parser's suspension module (parser/proctor_parser/analysis/suspension.py).
 *
 * Each corner's damper histogram: how the shock's speed was spread over the
 * session's clean laps, in 10 mm/s bands. Which side is bump comes from the
 * payload, which worked it out from the file (the side the corner's ride
 * height falls with); where it could not, the sides are + and −, as the file
 * signs them. Ride height per lap: the axle's lowest and its median.
 *
 * Nothing here is a number of its own: every figure is the payload's. A
 * session read before the module, or a file without the channels, says so. */

import { INK, TEXT, dim, inkA, textInk, tint } from "@/lib/proctor/channels";

type Damper =
  | { available: false; reason: string }
  | {
      available: true;
      share_pct: number[];
      below_pct: number;
      above_pct: number;
      p5_mm_s: number;
      p50_mm_s: number;
      p95_mm_s: number;
      positive_pct: number;
      negative_pct: number;
      bump_sign: 1 | -1 | null;
      bump_pct?: number;
      rebound_pct?: number;
    };

type Ride = { available: false; reason: string } | { available: true; per_lap: { lap: number; lowest_mm: number; median_mm: number }[] };

export interface SuspensionPayload {
  insufficient_data?: boolean;
  reason?: string;
  laps_read?: string;
  bin_mm_s?: number;
  range_mm_s?: number;
  dampers?: Record<"lf" | "rf" | "lr" | "rr", Damper>;
  dampers_available?: boolean;
  ride_height?: { front: Ride; rear: Ride };
  absent_channels?: string[];
  error?: string;
}

const CORNER_NAME = { lf: "Left front", rf: "Right front", lr: "Left rear", rr: "Right rear" } as const;

export default function Suspension({ payload, lapA, lapB }: { payload: SuspensionPayload | undefined; lapA: number | null; lapB: number | null }) {
  let body: React.ReactNode;
  if (!payload) {
    body = <p className="an-note">This session was read before dampers and ride height were kept. Upload its file again to add them.</p>;
  } else if (payload.error) {
    body = <p className="an-note">The suspension reading failed on this session, so nothing is shown.</p>;
  } else if (payload.insufficient_data) {
    body = <p className="an-note">{cap(payload.reason ?? "no suspension reading")}.</p>;
  } else {
    body = (
      <>
        {payload.dampers_available && payload.dampers ? (
          <div className="an-dampers">
            {(["lf", "rf", "lr", "rr"] as const).map((c) => (
              <DamperChart key={c} name={CORNER_NAME[c]} d={payload.dampers![c]} bin={payload.bin_mm_s ?? 10} range={payload.range_mm_s ?? 200} />
            ))}
          </div>
        ) : (
          <p className="an-note">No shock-velocity channels in this file, so no damper histograms.</p>
        )}
        {payload.ride_height && <RideTable ride={payload.ride_height} lapA={lapA} lapB={lapB} />}
        <p className="an-note">
          From the {payload.laps_read ?? "clean laps"}, moving only. Bump is the side the corner&apos;s ride height fell with, read from the file;
          where it could not be read, the sides are + and −.
          {payload.absent_channels && payload.absent_channels.length > 0 ? ` Not in this file: ${payload.absent_channels.join(", ")}.` : ""}
        </p>
      </>
    );
  }
  return (
    <section aria-label="Suspension" className="an-susp">
      <h3 className="an-h">Dampers and ride height</h3>
      {body}
    </section>
  );
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

function DamperChart({ name, d, bin, range }: { name: string; d: Damper; bin: number; range: number }) {
  if (!d.available) {
    return (
      <figure className="an-damper">
        <figcaption>{name}</figcaption>
        <p className="an-note">{cap(d.reason)}.</p>
      </figure>
    );
  }
  const w = 260;
  const h = 96;
  const base = h - 16;
  const top = Math.max(...d.share_pct, 0.01);
  const n = d.share_pct.length;
  const bw = w / n;
  const X = (mm: number) => ((mm + range) / (2 * range)) * w;
  // Which side each label belongs to: bump_sign +1 puts bump on the right.
  const right = d.bump_sign == null ? "+" : d.bump_sign > 0 ? "bump" : "rebound";
  const left = d.bump_sign == null ? "−" : d.bump_sign > 0 ? "rebound" : "bump";
  const leftPct = d.bump_sign == null ? d.negative_pct : d.bump_sign > 0 ? d.rebound_pct : d.bump_pct;
  const rightPct = d.bump_sign == null ? d.positive_pct : d.bump_sign > 0 ? d.bump_pct : d.rebound_pct;
  return (
    <figure className="an-damper">
      <figcaption>{name}</figcaption>
      <svg viewBox={`0 0 ${w} ${h}`} role="img" aria-label={`${name} damper speeds: ${left} ${leftPct}%, ${right} ${rightPct}%`}>
        <rect x={0} y={0} width={w} height={base} fill={tint(INK.text, 0.03)} />
        {d.share_pct.map((p, k) => {
          const bh = (p / top) * (base - 6);
          const mid = -range + (k + 0.5) * bin;
          return p > 0 ? <rect key={k} x={k * bw + 0.5} y={base - bh} width={Math.max(1, bw - 1)} height={bh} fill={inkA(mid < 0 ? 0.45 : 0.7)} rx={1} /> : null;
        })}
        <line x1={X(0)} x2={X(0)} y1={0} y2={base} stroke={inkA(0.35)} />
        <text x={2} y={h - 3} fill={textInk(0.6)} fontSize={10}>
          −{range}
        </text>
        <text x={X(0)} y={h - 3} fill={textInk(0.6)} fontSize={10} textAnchor="middle">
          0 mm/s
        </text>
        <text x={w - 2} y={h - 3} fill={textInk(0.6)} fontSize={10} textAnchor="end">
          +{range}
        </text>
      </svg>
      <p className="an-damper-read">
        <span>
          {left} <b>{leftPct}%</b>
        </span>
        <span>
          {right} <b>{rightPct}%</b>
        </span>
        <span style={{ color: dim(60) }}>
          middle 90%: {d.p5_mm_s} to {d.p95_mm_s} mm/s
        </span>
      </p>
      {(d.below_pct > 0 || d.above_pct > 0) && (
        <p className="an-note">
          Past ±{range} mm/s: {d.below_pct}% below, {d.above_pct}% above.
        </p>
      )}
    </figure>
  );
}

function RideTable({ ride, lapA, lapB }: { ride: { front: Ride; rear: Ride }; lapA: number | null; lapB: number | null }) {
  const laps = new Map<number, { f?: { lowest_mm: number; median_mm: number }; r?: { lowest_mm: number; median_mm: number } }>();
  if (ride.front.available) for (const r of ride.front.per_lap) laps.set(r.lap, { ...laps.get(r.lap), f: r });
  if (ride.rear.available) for (const r of ride.rear.per_lap) laps.set(r.lap, { ...laps.get(r.lap), r });
  if (laps.size === 0) {
    const why = [ride.front, ride.rear].map((x) => (x.available ? null : x.reason)).filter(Boolean)[0];
    return <p className="an-note">No ride height: {why ?? "not in this file"}.</p>;
  }
  const cell = (v: number | undefined) => (v == null ? "—" : v.toFixed(1));
  return (
    <div className="scrollpane-x">
      <table className="table an-ride" aria-label="Ride height per lap">
        <thead>
          <tr>
            <th>Lap</th>
            <th>Front lowest</th>
            <th>Front median</th>
            <th>Rear lowest</th>
            <th>Rear median</th>
          </tr>
        </thead>
        <tbody>
          {[...laps.entries()].map(([lap, r]) => (
            <tr key={lap} data-a={lap === lapA || undefined} data-b={lap === lapB || undefined}>
              <td>
                {lap}
                {lap === lapA ? <span style={{ color: TEXT.a }}> A</span> : lap === lapB ? <span style={{ color: TEXT.b }}> B</span> : null}
              </td>
              <td className="num">{cell(r.f?.lowest_mm)}</td>
              <td className="num">{cell(r.f?.median_mm)}</td>
              <td className="num">{cell(r.r?.lowest_mm)}</td>
              <td className="num">{cell(r.r?.median_mm)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="an-note">Millimetres, the axle&apos;s two corners averaged, moving only.</p>
    </div>
  );
}
