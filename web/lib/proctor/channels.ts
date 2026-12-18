/* Colours as JavaScript values, for the places CSS cannot reach.
 *
 * Data channels have to stay distinguishable at 1.3-1.8px stroke widths, which
 * a single-hue ramp cannot do, so five hues are declared for that purpose and
 * no other: lap A, lap B, loss, gain, warn.
 *
 * SVG presentation attributes (fill=, stroke=) and canvas and WebGL colours
 * cannot rely on var(), so the literals have to exist in JS. They come from
 * the look the driver picked (lib/proctor/theme.ts, the ONLY place a raw hex
 * lives); this module holds the current one. Components import from here and
 * never inline a hex.
 *
 * CH and INK are filled in place when the look changes (setPalette), so read
 * them when drawing, never into a module-level constant: a constant keeps the
 * colour of the look the page opened in. theme.test.ts fails on one.
 */

import { DEFAULT_LOOK, TEXT_MIN, legibleAt, lookFromDocument, palette, type Palette } from "@/lib/proctor/theme";

type Channels = { a: string; b: string; loss: string; gain: string; warn: string };

/** Lap A (the accent), lap B, time lost/brake/lockup, time gained/throttle,
 *  and wheelspin/anomalous/wear-masked. Loss must never read as the accent. */
export const CH: Channels = { a: "", b: "", loss: "", gain: "", warn: "" };

/** The data colours as TEXT: the same as CH but lighter where a line colour
 *  is too dark to read on a tinted row (theme.ts dataText). Use for words and
 *  numbers; CH for lines, marks and fills. */
export const TEXT: Channels = { a: "", b: "", loss: "", gain: "", warn: "" };

/** The look's roles that SVG, canvas and WebGL need as literals. */
export const INK = {
  bg: "",
  surface: "",
  text: "",
  accent: "",
  /** under-stroke for the circuit */
  neutral800: "",
  neutral700: "",
  neutral500: "",
  /** the circuit's own line under the speed colouring */
  accent2_700: "",
  accent2_600: "",
  accent800: "",
  accent900: "",
  /** text on an accent or lap A fill */
  onAccent: "",
  /** Every lap or session that is neither A nor B, drawn for context: a gray
   *  that stands back from both laps' colours for every kind of colour vision
   *  (dataviz validator; per look in theme.test.ts). */
  context: "",
  /** the broadcast map's road */
  asphalt: "",
  groove: "",
  kerbRed: "",
  kerbWhite: "",
};

/** Ramp anchors (lib/proctor/ramps.ts). */
export const RAMP = { speed: [] as string[], tire: [] as string[] };

let textRgb: [number, number, number] = [233, 233, 237];
let floor = 60;
let version = 0;

export function hexRgb(hex: string): [number, number, number] {
  let h = hex.replace("#", "");
  if (h.length === 3) h = [...h].map((c) => c + c).join("");
  const n = parseInt(h, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/** Fill CH, INK and RAMP from a look's palette. */
export function setPalette(p: Palette): void {
  const t = p.theme;
  const a = p.accent;
  Object.assign(CH, p.ch);
  Object.assign(TEXT, p.text);
  Object.assign(INK, {
    bg: t.bg,
    surface: t.surface,
    text: t.text,
    accent: a.base,
    neutral800: t.neutral[7],
    neutral700: t.neutral[6],
    neutral500: t.neutral[4],
    accent2_700: a.ramp2[6],
    accent2_600: a.ramp2[5],
    accent800: a.ramp[7],
    accent900: a.ramp[8],
    onAccent: t.onAccent,
    context: t.context,
    asphalt: t.map.asphalt,
    groove: t.map.groove,
    kerbRed: t.map.kerbRed,
    kerbWhite: t.map.kerbWhite,
  });
  RAMP.speed = [t.speed.slow, a.ramp2[5], a.ramp[3], t.speed.fast];
  RAMP.tire = [t.tire.cold, a.ramp[3], t.tire.hot];
  textRgb = hexRgb(t.text);
  floor = p.floor;
  version++;
}

/** Bumps each time the look changes; for caches built from these colours. */
export const paletteVersion = () => version;

// The look the page opened in (set on <html> before it painted), or the
// default where there is no page (the server, tests).
setPalette(palette(typeof document === "undefined" ? DEFAULT_LOOK : lookFromDocument()));

/** Text at N% strength. Muted text is a mix, never its own token.
 *  60 secondary · 45-50 tertiary · 34-42 caveats · 28-30 disabled.
 *  Text strengths are lifted to the look's legible floor (theme.ts legibleAt),
 *  so the quietest text still reads at 4.5:1. Under 26% it is a fill. */
export function dim(pct: number): string {
  return `color-mix(in srgb, var(--color-text) ${legibleAt(pct, floor)}%, transparent)`;
}

/** The text colour at an alpha, as an rgba literal for SVG and canvas: for
 *  lines, fills and marks. Text uses textInk. */
export function inkA(alpha: number): string {
  return `rgba(${textRgb[0]}, ${textRgb[1]}, ${textRgb[2]}, ${alpha})`;
}

/** inkA for SVG text: lifted to the legible floor like dim(). Text is never
 *  fainter than the floor, so an alpha under the fill range lifts too. */
export function textInk(alpha: number): string {
  return inkA(legibleAt(Math.max(Math.round(alpha * 1000) / 10, TEXT_MIN), floor) / 100);
}

/** A colour (a hex from CH or INK) at an alpha, for tints behind text. */
export function tint(hex: string, alpha: number): string {
  const [r, g, b] = hexRgb(hex);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

/** Loss/gain colouring for a delta, with a dead band where the two laps
 *  genuinely matched. Below the band a delta is not a finding. */
export const MATCHED_BAND_S = 0.004;

export function deltaColor(delta: number): string {
  if (delta > MATCHED_BAND_S) return CH.loss;
  if (delta < -MATCHED_BAND_S) return CH.gain;
  return inkA(0.45);
}

export type DeltaSense = "loss" | "gain" | "matched";

export function deltaSense(delta: number): DeltaSense {
  if (delta > MATCHED_BAND_S) return "loss";
  if (delta < -MATCHED_BAND_S) return "gain";
  return "matched";
}
