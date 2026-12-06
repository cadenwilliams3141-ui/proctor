/* Pure helpers behind the Lap screen's pictures. No React, so they are tested.
 *
 * Every number here comes from the two traces handed in; nothing is a literal
 * about a session. */

import { CH, INK } from "@/lib/proctor/channels";
import { cornerWindows, deltaCurve } from "@/lib/proctor/ledger";
import type { Corner, Trace } from "@/lib/proctor/types";

/** Linear blend of two #rrggbb colours. t=0 gives `a`, t=1 gives `b`. */
export function mixHex(a: string, b: string, t: number): string {
  const k = Math.max(0, Math.min(1, t));
  const ch = (hex: string, i: number) => parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16);
  const out = [0, 1, 2].map((i) => Math.round(ch(a, i) + (ch(b, i) - ch(a, i)) * k));
  return `#${out.map((v) => v.toString(16).padStart(2, "0")).join("")}`;
}

/** How fast lap B was losing (+) or gaining (−) time on lap A at each sample,
 *  smoothed over `half` samples either side so a single noisy step does not
 *  paint a stripe. Seconds per sample. */
export function lossRate(a: Trace, b: Trace, half = 6): number[] {
  const d = deltaCurve(a, b);
  const n = d.length;
  if (n < 2) return new Array(n).fill(0);
  const step = d.map((v, i) => (i === 0 ? 0 : v - d[i - 1]));
  const out = new Array<number>(n);
  for (let i = 0; i < n; i++) {
    let s = 0;
    let k = 0;
    for (let j = i - half; j <= i + half; j++) {
      s += step[((j % n) + n) % n];
      k++;
    }
    out[i] = s / k;
  }
  return out;
}

/** The map's colour at each sample: red where this lap lost time to the lap it
 *  is compared with, green where it gained, grey where they matched.
 *
 *  Scaled to the lap's own 95th-percentile rate, so the picture always uses its
 *  full range — the colour says WHERE, the card's numbers say HOW MUCH. */
export function timeColors(a: Trace, b: Trace): string[] {
  const rate = lossRate(a, b);
  const mags = rate.map(Math.abs).sort((p, q) => p - q);
  const top = mags[Math.floor(mags.length * 0.95)] || 0;
  const base = INK.neutral700;
  if (top <= 0) return rate.map(() => base);
  return rate.map((r) => {
    const t = Math.min(1, Math.abs(r) / top);
    // Below a fifth of the scale reads as matched: a faint tint would claim a
    // difference the eye cannot weigh.
    if (t < 0.2) return base;
    return mixHex(base, r > 0 ? CH.loss : CH.gain, 0.35 + 0.65 * t);
  });
}

/** One corner's share of the lap, as sample indices, which may run past either
 *  end of the lap (`from` < 0 or `to` >= n) when the corner straddles the line. */
export function cornerSpan(corners: Corner[], id: number, n: number): { from: number; to: number } | null {
  const i = corners.findIndex((c) => c.id === id);
  if (i < 0) return null;
  return cornerWindows(corners, n)[i] ?? null;
}

/** Values of a channel over a span that may wrap past the end of the lap. */
export function sliceWrapped(values: number[], from: number, to: number): number[] {
  const n = values.length;
  const out: number[] = [];
  for (let i = from; i <= to; i++) out.push(values[((i % n) + n) % n]);
  return out;
}
