/* What the grip readings can honestly say (2026-12-14).
 *
 * THE PHYSICS. The car's accelerometer reads the force on the car from
 * everything but gravity, per unit of mass. Sideways and fore-aft, that is the
 * tires (and a little drag): the grip the car USED. Vertically it is the road
 * holding the car up, and downforce does not move it: the wings push the car
 * down and the road pushes back just as hard, so on a level road the reading
 * stays at 1 g whatever the speed. Measured: 0.97–1.0 g in every speed band of
 * Road Atlanta's GT3 R session, 252+ km/h included. What does move it is the
 * road's shape: a compression reads more, a crest less.
 *
 * So the vertical reading is the car's weight plus what bumps, crests and
 * compressions add. It is not the tires' load (downforce adds to that, unseen),
 * and force over it is not the tires' friction coefficient. Nothing here reads
 * downforce, or the rubber's load sensitivity, off it. More force in faster
 * corners is what downforce allows, but the file cannot separate that from the
 * corners themselves, so it is described, never diagnosed. */

import type { GripBand, GripLoadBin, GripLoadCurve } from "@/lib/proctor/types";

/** Below this a load bin is thin: drawn hollow, and not used for the ends. */
export const SPARSE_TICKS = 120;

type MeasuredBin = GripLoadBin & { peak_horizontal_g: number };

/** The bins with a measured force, and the ones thick enough to trust (the
 *  thin ones only when fewer than two are thick). */
export function loadBins(curve: GripLoadCurve | null): { bins: MeasuredBin[]; solid: MeasuredBin[]; ends: MeasuredBin[] } {
  const bins = (curve?.bins ?? []).filter(
    (b): b is MeasuredBin => b.measured && typeof b.peak_horizontal_g === "number" && Number.isFinite(b.peak_horizontal_g),
  );
  const solid = bins.filter((b) => b.ticks >= SPARSE_TICKS);
  return { bins, solid, ends: solid.length >= 2 ? solid : bins };
}

/** One sentence on the force-against-load curve: its two ends, as measured.
 *  null without two bins. */
export function describeLoadCurve(curve: GripLoadCurve | null): string | null {
  if (!curve || !curve.measured) return null;
  const { ends } = loadBins(curve);
  if (ends.length < 2) return null;
  const lo = ends[0];
  const hi = ends[ends.length - 1];
  return `From the lightest bin (${lo.load_g.toFixed(2)} g) to the heaviest (${hi.load_g.toFixed(2)} g), the most force went from ${lo.peak_horizontal_g.toFixed(2)} g to ${hi.peak_horizontal_g.toFixed(2)} g.`;
}

/** The speed band where the car made the most force, against the slowest band.
 *
 *  Not the fastest band: at most circuits that is a straight, where nothing
 *  asks for force, and comparing it with the slowest corners read as "the car
 *  found less grip at speed" (Road Atlanta: 1.35 g at 252+ km/h, while
 *  144–198 km/h reached 2.32 g). null without two measured bands, or when the
 *  slowest band is where the most force was made. */
export function forceBySpeed(bands: GripBand[]): { top: GripBand; slow: GripBand } | null {
  const measured = bands.filter(
    (b) => b.measured && typeof b.peak_combined_g === "number" && Number.isFinite(b.peak_combined_g),
  );
  if (measured.length < 2) return null;
  const lower = (b: GripBand) => {
    const m = /^(\d+(?:\.\d+)?)/.exec(b.band);
    return m ? Number(m[1]) : Infinity;
  };
  const slow = measured.reduce((s, b) => (lower(b) < lower(s) ? b : s));
  const top = measured.reduce((t, b) => (b.peak_combined_g! > t.peak_combined_g! ? b : t));
  return top === slow ? null : { top, slow };
}
