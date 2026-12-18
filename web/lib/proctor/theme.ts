/* Looks: a theme (the ground and its greys) and an accent (the hue that marks
 * what is chosen, and lap A). The driver picks both; nothing else changes.
 *
 * Every value here is a literal so it can be read and checked, and every
 * pairing is checked: theme.test.ts measures each text colour on each ground
 * it sits on, for every theme and accent, at WCAG's 4.5:1, and the browser
 * smoke test measures the text actually drawn on screen in each look.
 *
 * How the values were made (scratch work, not shipped): the dark accent ramps
 * keep Nocturne's violet ramp's OKLCH lightness and chroma at each step and
 * turn only the hue; the light ramps use their own lightness scale, darkest at
 * 100, so a step does the same job on a light ground as on a dark one (100-300
 * for text on tints, 500 as base, 700-900 for tinted fills and borders).
 * Data colours stay Nocturne's on the dark themes; on Daylight they are darker
 * steps of the same hues, dark enough to read as text on white.
 *
 * Accents that would be confused with a data colour are not offered: lap A is
 * drawn in the accent, so it must stay apart from lap B, loss and gain for
 * colour-blind readers (dataviz validator, OKLab ΔE ≥ 8 under protan/deutan).
 * Rose failed against gain (ΔE 3.5-6.1, deutan); orange, red, green and
 * yellow are the data colours themselves. */

export type ThemeId = "nocturne" | "carbon" | "daylight";
export type AccentId = "violet" | "blue" | "magenta";
export type Scheme = "dark" | "light";

export interface Look {
  theme: ThemeId;
  accent: AccentId;
}

export const DEFAULT_LOOK: Look = { theme: "nocturne", accent: "violet" };

/** Where the look is kept in the browser. */
export const LOOK_KEY = "proctor.look";

type Nine = readonly [string, string, string, string, string, string, string, string, string];
export const STEPS = [100, 200, 300, 400, 500, 600, 700, 800, 900] as const;

export interface Theme {
  id: ThemeId;
  name: string;
  scheme: Scheme;
  bg: string;
  surface: string;
  text: string;
  /** neutral-100 … neutral-900 */
  neutral: Nine;
  data: { b: string; loss: string; gain: string; warn: string };
  /** A data colour as TEXT, where the line colour is too dark for 4.5:1 on a
   *  tinted row. Lines keep the data colour: lightening loss red for lines
   *  would bring it within reach of gain green for colour-blind readers
   *  (ΔE 8.1 to 4.5, deutan). A number in text carries its sign as well. */
  dataText: Partial<{ b: string; loss: string; gain: string; warn: string }>;
  /** every lap that is neither A nor B */
  context: string;
  /** text on an accent or lap A fill */
  onAccent: string;
  /** the least text strength (% of the text colour) that still reads at
   *  4.5:1 on this theme's lightest ground, plus a margin. See legibleAt. */
  floor: number;
  shadow: { sm: string; md: string; lg: string };
  /** the broadcast map's road */
  map: { asphalt: string; groove: string; kerbRed: string; kerbWhite: string };
  /** ends of the speed and tire ramps; the middle stops are the accent's */
  speed: { slow: string; fast: string };
  tire: { cold: string; hot: string };
}

export interface AccentSet {
  /** accent-100 … accent-900 */
  ramp: Nine;
  /** accent-2-100 … accent-2-900: the same hue, less chroma */
  ramp2: Nine;
  base: string;
  base2: string;
}

export interface Accent {
  id: AccentId;
  name: string;
  dark: AccentSet;
  light: AccentSet;
}

export const THEMES: Record<ThemeId, Theme> = {
  nocturne: {
    id: "nocturne",
    name: "Nocturne",
    scheme: "dark",
    bg: "#161826",
    surface: "#232532",
    text: "#e9e9ed",
    neutral: ["#f3f5fe", "#e4e7f5", "#cfd3e5", "#b2b6ca", "#9397ab", "#75798c", "#595d6c", "#3f424d", "#292b31"],
    data: { b: "#e0a86a", loss: "#e0685e", gain: "#6fbf8f", warn: "#e0b76a" },
    dataText: { loss: "#fb8276" },
    context: "#6b6f80",
    onAccent: "#161826",
    floor: 60,
    shadow: {
      sm: "0 0 0 1px #3f424d",
      md: "0 0 0 1px #595d6c, 0 6px 18px rgba(0, 0, 0, 0.55)",
      lg: "0 0 0 1px #9397ab, 0 16px 40px rgba(0, 0, 0, 0.65)",
    },
    map: { asphalt: "#373a47", groove: "rgba(14,15,22,.5)", kerbRed: "#b8433a", kerbWhite: "#d8d8de" },
    speed: { slow: "#3a3d52", fast: "#f4d6a8" },
    tire: { cold: "#464a6e", hot: "#e8966e" },
  },
  carbon: {
    id: "carbon",
    name: "Carbon",
    scheme: "dark",
    bg: "#0e0f11",
    surface: "#1a1b1e",
    text: "#ececee",
    neutral: ["#f4f5f8", "#e6e8ea", "#d3d4d7", "#b6b7ba", "#97989b", "#797a7c", "#5c5e60", "#414245", "#2a2b2d"],
    data: { b: "#e0a86a", loss: "#e0685e", gain: "#6fbf8f", warn: "#e0b76a" },
    dataText: { loss: "#fb8276" },
    context: "#696b72",
    onAccent: "#0e0f11",
    floor: 56,
    shadow: {
      sm: "0 0 0 1px #414245",
      md: "0 0 0 1px #5c5e60, 0 6px 18px rgba(0, 0, 0, 0.6)",
      lg: "0 0 0 1px #97989b, 0 16px 40px rgba(0, 0, 0, 0.7)",
    },
    map: { asphalt: "#2f3034", groove: "rgba(0,0,0,.45)", kerbRed: "#b8433a", kerbWhite: "#d8d8de" },
    speed: { slow: "#333438", fast: "#f4d6a8" },
    tire: { cold: "#40424c", hot: "#e8966e" },
  },
  daylight: {
    id: "daylight",
    name: "Daylight",
    scheme: "light",
    bg: "#f3f4f7",
    surface: "#ffffff",
    text: "#1c1e28",
    neutral: ["#2c2d34", "#404249", "#56585f", "#6c6e76", "#84868e", "#9fa1a9", "#bbbdc6", "#d6d9e1", "#eaecf5"],
    data: { b: "#a45803", loss: "#a21921", gain: "#0c7b60", warn: "#6f5c01" },
    // Darker for text: lap B and gain pass 4.5:1 on a hovered row. The lines
    // keep the lighter ones, which stay apart from loss and warn.
    dataText: { b: "#904c03", gain: "#036e55" },
    context: "#858896",
    onAccent: "#ffffff",
    floor: 66,
    shadow: {
      sm: "0 0 0 1px #d6d9e1",
      md: "0 0 0 1px #bbbdc6, 0 6px 18px rgba(20, 22, 40, 0.12)",
      lg: "0 0 0 1px #9fa1a9, 0 16px 40px rgba(20, 22, 40, 0.18)",
    },
    map: { asphalt: "#d3d6de", groove: "rgba(40,44,60,.10)", kerbRed: "#c0463c", kerbWhite: "#ffffff" },
    speed: { slow: "#d0d2dc", fast: "#8c4a06" },
    tire: { cold: "#c9ccdb", hot: "#b4532a" },
  },
};

export const ACCENTS: Record<AccentId, Accent> = {
  violet: {
    id: "violet",
    name: "Violet",
    dark: {
      ramp: ["#f5f4ff", "#e7e5fe", "#d2cefd", "#b5abfc", "#968ae0", "#796cbf", "#5d5294", "#423a6a", "#2b2741"],
      ramp2: ["#f5f4ff", "#e7e5fe", "#d2cefd", "#b5afe8", "#9690c9", "#7972a9", "#5c5783", "#423e5d", "#2b293a"],
      base: "#9184d9",
      base2: "#a7a1db",
    },
    light: {
      ramp: ["#352b60", "#453680", "#55439d", "#634fb2", "#7f6fce", "#9c93df", "#bfbaec", "#dedcf6", "#f3f2fd"],
      ramp2: ["#34304f", "#443e69", "#544d81", "#625a93", "#7e78b0", "#9d98c6", "#bfbddb", "#dfdeed", "#f3f3f9"],
      base: "#634fb2",
      base2: "#5a518a",
    },
  },
  blue: {
    id: "blue",
    name: "Blue",
    dark: {
      ramp: ["#f0f6fe", "#d9eaff", "#b6d8fe", "#80bcff", "#5b9ce3", "#3d7dc2", "#2c6096", "#1f446c", "#192d42"],
      ramp2: ["#f0f6fe", "#d9eaff", "#b6d8fe", "#92bbea", "#729ccb", "#557dab", "#406084", "#2e455e", "#202d3b"],
      base: "#5696dc",
      base2: "#83addd",
    },
    light: {
      ramp: ["#083662", "#014580", "#01569c", "#0364b4", "#3883d1", "#6aa2e1", "#a1c5ee", "#cfe2f7", "#ecf4fe"],
      ramp2: ["#203750", "#26476a", "#305782", "#3b6695", "#5a83b1", "#81a2c7", "#aec3dc", "#d6e1ee", "#eff4f9"],
      base: "#0364b4",
      base2: "#325d8c",
    },
  },
  magenta: {
    id: "magenta",
    name: "Magenta",
    dark: {
      ramp: ["#fef1fc", "#fbddf8", "#f7bff1", "#e989e1", "#cb64c4", "#aa45a4", "#83327e", "#5c2259", "#381935"],
      ramp2: ["#fdf1fb", "#f9dff5", "#f2c2ed", "#dba1d5", "#bb81b6", "#9c6497", "#784b74", "#563653", "#362534"],
      base: "#c76ac0",
      base2: "#cd92c7",
    },
    light: {
      ramp: ["#440c41", "#5d0a5a", "#751171", "#881d83", "#a5459f", "#cc7fc5", "#e1aedb", "#f0d6ed", "#fbeff9"],
      ramp2: ["#3a1c37", "#4f264c", "#643260", "#753d71", "#925c8d", "#ba8db5", "#d4b6d0", "#eadae7", "#f8f1f7"],
      base: "#881d83",
      base2: "#6d3369",
    },
  },
};

export const THEME_IDS = Object.keys(THEMES) as ThemeId[];
export const ACCENT_IDS = Object.keys(ACCENTS) as AccentId[];

/* ── Legible text ──────────────────────────────────────────────────────────
   Text is drawn as the text colour at some strength (dim(45) is 45% text, the
   rest the ground showing through). Below a strength that depends on the
   ground, small text falls under 4.5:1. legibleAt lifts every text strength
   to at least the theme's floor, keeping their order: strengths at or above
   TEXT_KEEP are left alone, those between TEXT_MIN and TEXT_KEEP are spread
   evenly from the floor up to TEXT_KEEP. Strengths under TEXT_MIN are fills
   and hairlines, not text, and are left alone. */
export const TEXT_MIN = 26;
export const TEXT_KEEP = 70;

export function legibleAt(pct: number, floor: number): number {
  if (!(pct >= TEXT_MIN) || pct >= TEXT_KEEP) return pct;
  const lifted = floor + ((pct - TEXT_MIN) * (TEXT_KEEP - floor)) / (TEXT_KEEP - TEXT_MIN);
  return Math.round(Math.max(pct, lifted) * 10) / 10;
}

/** Text strengths the stylesheet uses through var(--t-N). Each gets a value
 *  per theme (lookCss); theme.test.ts checks the stylesheet uses no other. */
export const TEXT_LEVELS = [34, 42, 45, 50, 52, 55, 60, 62, 66] as const;

/* ── Resolving a look ──────────────────────────────────────────────────── */

export function parseLook(raw: unknown): Look {
  const o = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const theme = THEME_IDS.includes(o.theme as ThemeId) ? (o.theme as ThemeId) : DEFAULT_LOOK.theme;
  const accent = ACCENT_IDS.includes(o.accent as AccentId) ? (o.accent as AccentId) : DEFAULT_LOOK.accent;
  return { theme, accent };
}

export const sameLook = (a: Look, b: Look) => a.theme === b.theme && a.accent === b.accent;

export interface Palette {
  look: Look;
  scheme: Scheme;
  theme: Theme;
  accent: AccentSet;
  ch: { a: string; b: string; loss: string; gain: string; warn: string };
  /** the same, as text (Theme.dataText) */
  text: { a: string; b: string; loss: string; gain: string; warn: string };
  floor: number;
}

export function palette(look: Look): Palette {
  const theme = THEMES[look.theme];
  const accent = ACCENTS[look.accent][theme.scheme];
  const ch = { a: accent.ramp[3], ...theme.data };
  return {
    look,
    scheme: theme.scheme,
    theme,
    accent,
    ch,
    text: { ...ch, ...theme.dataText },
    floor: theme.floor,
  };
}

/** The custom properties a theme sets (ground, greys, data, shadows, text). */
export function themeVars(t: Theme): Record<string, string> {
  const v: Record<string, string> = {
    "--scheme": t.scheme,
    "--color-bg": t.bg,
    "--color-surface": t.surface,
    "--color-text": t.text,
    "--color-divider": `color-mix(in srgb, ${t.text} 16%, transparent)`,
    "--color-on-accent": t.onAccent,
    "--ch-b": t.data.b,
    "--ch-loss": t.data.loss,
    "--ch-gain": t.data.gain,
    "--ch-warn": t.data.warn,
    "--ch-context": t.context,
    "--ch-loss-text": t.dataText.loss ?? t.data.loss,
    "--ch-gain-text": t.dataText.gain ?? t.data.gain,
    "--ramp-slow": t.speed.slow,
    "--ramp-fast": t.speed.fast,
    "--shadow-sm": t.shadow.sm,
    "--shadow-md": t.shadow.md,
    "--shadow-lg": t.shadow.lg,
  };
  STEPS.forEach((s, i) => (v[`--color-neutral-${s}`] = t.neutral[i]));
  for (const n of TEXT_LEVELS) v[`--t-${n}`] = `${legibleAt(n, t.floor)}%`;
  return v;
}

/** The custom properties an accent sets on a scheme. */
export function accentVars(a: AccentSet): Record<string, string> {
  const v: Record<string, string> = { "--color-accent": a.base, "--color-accent-2": a.base2 };
  STEPS.forEach((s, i) => {
    v[`--color-accent-${s}`] = a.ramp[i];
    v[`--color-accent-2-${s}`] = a.ramp2[i];
  });
  return v;
}

const block = (sel: string, vars: Record<string, string>, extra = "") =>
  `${sel}{${Object.entries(vars)
    .map(([k, val]) => `${k}:${val}`)
    .join(";")}${extra}}`;

/** Every look as CSS, keyed on <html data-theme data-scheme data-accent>. The
 *  root layout puts it in <head>; lookBootScript sets the attributes. */
export function lookCss(): string {
  const out: string[] = [];
  for (const t of Object.values(THEMES)) {
    out.push(block(`:root[data-theme="${t.id}"]`, themeVars(t), `;color-scheme:${t.scheme}`));
  }
  for (const a of Object.values(ACCENTS)) {
    for (const scheme of ["dark", "light"] as const) {
      out.push(block(`:root[data-scheme="${scheme}"][data-accent="${a.id}"]`, accentVars(a[scheme])));
    }
  }
  return out.join("\n");
}

/** Runs in <head> before the page paints: reads the kept look and sets the
 *  attributes lookCss keys on. A bad or missing value means the default. */
export function lookBootScript(): string {
  const schemes = Object.fromEntries(THEME_IDS.map((id) => [id, THEMES[id].scheme]));
  return (
    `(function(){try{var d=document.documentElement,l={};` +
    `try{l=JSON.parse(localStorage.getItem(${JSON.stringify(LOOK_KEY)})||"{}")||{}}catch(e){}` +
    `var S=${JSON.stringify(schemes)},A=${JSON.stringify(ACCENT_IDS)};` +
    `var t=S.hasOwnProperty(l.theme)?l.theme:${JSON.stringify(DEFAULT_LOOK.theme)};` +
    `var a=A.indexOf(l.accent)>=0?l.accent:${JSON.stringify(DEFAULT_LOOK.accent)};` +
    `d.setAttribute("data-theme",t);d.setAttribute("data-accent",a);d.setAttribute("data-scheme",S[t]);` +
    `}catch(e){}})();`
  );
}

/** The look the page was opened in, read back from <html>. */
export function lookFromDocument(doc: Document | undefined = typeof document === "undefined" ? undefined : document): Look {
  if (!doc) return DEFAULT_LOOK;
  const el = doc.documentElement;
  return parseLook({ theme: el.getAttribute("data-theme"), accent: el.getAttribute("data-accent") });
}
