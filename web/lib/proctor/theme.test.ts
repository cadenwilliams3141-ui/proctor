/* Every look on offer, checked: text contrast on each ground it sits on, the
 * data colours kept apart for colour-blind readers, the stylesheet's default
 * equal to theme.ts's, and no colour frozen into a module-level constant. */

import fs from "node:fs";
import path from "node:path";

import { describe, expect, test } from "vitest";

import {
  ACCENT_IDS,
  ACCENTS,
  DEFAULT_LOOK,
  LOOK_KEY,
  TEXT_KEEP,
  TEXT_LEVELS,
  TEXT_MIN,
  THEME_IDS,
  THEMES,
  accentVars,
  legibleAt,
  lookBootScript,
  lookCss,
  palette,
  parseLook,
  themeVars,
  type Look,
} from "./theme";
import { setPalette, textInk } from "./channels";

// ── colour maths (WCAG 2 contrast; OKLab ΔE×100 under Machado 2009, as the
//    dataviz palette validator computes it) ─────────────────────────────────
const rgb = (h: string) => {
  const s = h.replace("#", "");
  return [0, 2, 4].map((i) => parseInt(s.slice(i, i + 2), 16) / 255);
};
const lin = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const lum = (h: string) => {
  const [r, g, b] = rgb(h).map(lin);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a: string, b: string) => {
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};
/** `top` at `t` (0..1) over `under`, as hex. */
const over = (top: string, under: string, t: number) => {
  const a = rgb(top);
  const b = rgb(under);
  return "#" + a.map((v, i) => Math.round((v * t + b[i] * (1 - t)) * 255).toString(16).padStart(2, "0")).join("");
};
const MACHADO = {
  protan: [
    [0.152286, 1.052583, -0.204868],
    [0.114503, 0.786281, 0.099216],
    [-0.003882, -0.048116, 1.051998],
  ],
  deutan: [
    [0.367322, 0.860646, -0.227968],
    [0.280085, 0.672501, 0.047413],
    [-0.01182, 0.04294, 0.968881],
  ],
};
const oklab = ([r, g, b]: number[]) => {
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
};
const sim = (h: string, kind?: keyof typeof MACHADO) => {
  const v = rgb(h).map(lin);
  if (!kind) return v;
  const M = MACHADO[kind];
  return M.map((row) => Math.max(0, Math.min(1, row[0] * v[0] + row[1] * v[1] + row[2] * v[2])));
};
const dE = (a: string, b: string, kind?: keyof typeof MACHADO) => {
  const [x, y] = [oklab(sim(a, kind)), oklab(sim(b, kind))];
  return 100 * Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]);
};
const cvd = (a: string, b: string) => Math.min(dE(a, b, "protan"), dE(a, b, "deutan"));

const LOOKS: Look[] = THEME_IDS.flatMap((theme) => ACCENT_IDS.map((accent) => ({ theme, accent })));
const name = (l: Look) => `${l.theme} + ${l.accent}`;

describe("text is legible in every look", () => {
  test.each(LOOKS.map((l) => [name(l), l] as const))("%s", (_, look) => {
    const p = palette(look);
    const t = p.theme;
    const a = p.accent;
    const fails: string[] = [];
    const need = (what: string, fg: string, bg: string, min = 4.5) => {
      const r = contrast(fg, bg);
      if (r < min) fails.push(`${what}: ${r.toFixed(2)} < ${min}`);
    };
    // Grounds text sits on: the page, a panel, and a hovered or chosen row
    // (up to 8% text over either).
    const grounds: Record<string, string> = {
      bg: t.bg,
      surface: t.surface,
      "raised surface": over(t.text, t.surface, 0.08),
      "raised bg": over(t.text, t.bg, 0.08),
    };
    for (const [g, ground] of Object.entries(grounds)) {
      need(`text on ${g}`, t.text, ground, 7);
      // The quietest text strength, after the floor lifts it.
      need(`quietest text on ${g}`, over(t.text, ground, legibleAt(TEXT_MIN, t.floor) / 100), ground);
      for (const [k, c] of Object.entries(p.text)) need(`${k} as text on ${g}`, c, ground);
      need(`link (accent-300) on ${g}`, a.ramp[2], ground);
      need(`accent-400 text on ${g}`, a.ramp[3], ground);
    }
    need("link hover (accent-200) on surface", a.ramp[1], t.surface);
    need("accent base on bg", a.base, t.bg);
    need("accent base on surface", a.base, t.surface);
    need("tag-accent: accent-100 on accent-800", a.ramp[0], a.ramp[7]);
    need("tag-neutral: neutral-100 on neutral-800", t.neutral[0], t.neutral[7]);
    need("ana-chip on: accent-300 on 18% accent over bg", a.ramp[2], over(a.base, t.bg, 0.18));
    need("look option on: text on 14% accent over surface", t.text, over(a.base, t.surface, 0.14), 7);
    need("on-accent text on lap A fill", t.onAccent, p.ch.a);
    need("on-accent text on the accent", t.onAccent, a.base);
    need("loss as text on lap B's row tint", p.text.loss, over(p.ch.b, t.surface, 0.11));
    expect(fails).toEqual([]);
  });

  test("SVG text is never fainter than the floor, whatever alpha it asks for", () => {
    try {
      for (const look of LOOKS) {
        const p = palette(look);
        setPalette(p);
        const t = p.theme;
        for (const alpha of [0, 0.1, 0.24, 0.3, 0.5, 0.72]) {
          const m = textInk(alpha).match(/rgba\((\d+), (\d+), (\d+), ([\d.]+)\)/)!;
          const hex = "#" + [m[1], m[2], m[3]].map((v) => Number(v).toString(16).padStart(2, "0")).join("");
          for (const ground of [t.bg, t.surface, over(t.text, t.surface, 0.08)]) {
            expect(contrast(over(hex, ground, Number(m[4])), ground), `${name(look)} textInk(${alpha})`).toBeGreaterThanOrEqual(4.5);
          }
        }
      }
    } finally {
      setPalette(palette(DEFAULT_LOOK));
    }
  });

  test("the floor lifts every text strength and keeps their order", () => {
    for (const id of THEME_IDS) {
      const f = THEMES[id].floor;
      let last = -1;
      for (let pct = 0; pct <= 100; pct++) {
        const v = legibleAt(pct, f);
        expect(v).toBeGreaterThanOrEqual(last);
        last = v;
        if (pct < TEXT_MIN || pct >= TEXT_KEEP) expect(v).toBe(pct);
        else expect(v).toBeGreaterThanOrEqual(f);
      }
    }
  });
});

describe("lines and marks stay apart in every look", () => {
  test.each(LOOKS.map((l) => [name(l), l] as const))("%s", (_, look) => {
    const p = palette(look);
    const t = p.theme;
    const fails: string[] = [];
    // Graphics need 3:1 against the ground they are drawn on (WCAG 1.4.11).
    for (const ground of [t.bg, t.surface]) {
      for (const [k, c] of Object.entries(p.ch)) if (contrast(c, ground) < 3) fails.push(`${k} on ${ground}`);
      if (contrast(t.context, ground) < 3) fails.push(`context on ${ground}`);
    }
    // The pairs drawn together, apart for protan and deutan readers
    // (target ΔE 8) and for everyone (15).
    const pairs: [string, string, string][] = [
      ["lap A", p.ch.a, p.ch.b],
      ["lap A vs others", p.ch.a, t.context],
      ["lap B vs others", p.ch.b, t.context],
      ["loss vs gain", p.ch.loss, p.ch.gain],
      ["lap A vs loss", p.ch.a, p.ch.loss],
      ["lap A vs gain", p.ch.a, p.ch.gain],
    ];
    for (const [what, x, y] of pairs) {
      if (cvd(x, y) < 8) fails.push(`${what}: colour-blind ΔE ${cvd(x, y).toFixed(1)}`);
      if (dE(x, y) < 15) fails.push(`${what}: ΔE ${dE(x, y).toFixed(1)}`);
    }
    expect(fails).toEqual([]);
  });

  test("the default look's lap B and warn amber are as close as they were (a known pair)", () => {
    // Recorded, not endorsed: B and warn rarely share a chart. If this moves,
    // the decision log's entry on looks says what to do.
    const t = THEMES.nocturne;
    expect(cvd(t.data.b, t.data.warn)).toBeCloseTo(3.0, 0);
  });
});

describe("the stylesheet and theme.ts agree", () => {
  const css = fs.readFileSync(path.join(__dirname, "../../app/globals.css"), "utf8");
  const root = css.slice(css.indexOf(":root {"), css.indexOf("\n}\n", css.indexOf(":root {")));
  const rootVar = (k: string) => {
    const m = root.match(new RegExp(`\\n\\s*${k.replace(/[-]/g, "\\-")}:\\s*([^;]+);`));
    return m ? m[1].trim() : null;
  };

  test("the default (:root) is Nocturne with violet, value for value", () => {
    const want = { ...themeVars(THEMES.nocturne), ...accentVars(ACCENTS.violet.dark) };
    const wrong: string[] = [];
    for (const [k, v] of Object.entries(want)) {
      const got = rootVar(k);
      if (got == null || got.toLowerCase().replace(/\s+/g, " ") !== v.toLowerCase().replace(/\s+/g, " ")) wrong.push(`${k}: ${got} ≠ ${v}`);
    }
    expect(wrong).toEqual([]);
  });

  test("muted text in the stylesheet goes through a --t-N level", () => {
    const used = [...css.matchAll(/var\(--t-(\d+)\)/g)].map((m) => Number(m[1]));
    for (const n of used) expect(TEXT_LEVELS as readonly number[]).toContain(n);
    // A literal text strength between the fill range and TEXT_KEEP is text
    // that would skip the floor.
    const raw = [...css.matchAll(/(?<![-\w])color: color-mix\(in srgb, var\(--color-text\) (\d+)%/g)]
      .map((m) => Number(m[1]))
      .filter((n) => n >= TEXT_MIN && n < TEXT_KEEP);
    expect(raw).toEqual([]);
  });

  test("lookCss has a block for every theme and every accent on both schemes", () => {
    const out = lookCss();
    for (const id of THEME_IDS) expect(out).toContain(`:root[data-theme="${id}"]{`);
    for (const id of ACCENT_IDS) {
      expect(out).toContain(`:root[data-scheme="dark"][data-accent="${id}"]{`);
      expect(out).toContain(`:root[data-scheme="light"][data-accent="${id}"]{`);
    }
    expect(out).not.toMatch(/undefined|NaN/);
  });
});

describe("picking and keeping a look", () => {
  const boot = (stored: string | null) => {
    const attrs: Record<string, string> = {};
    const doc = { documentElement: { setAttribute: (k: string, v: string) => (attrs[k] = v) } };
    const store = { getItem: (k: string) => (k === LOOK_KEY ? stored : null) };
    new Function("document", "localStorage", lookBootScript())(doc, store);
    return attrs;
  };

  test("the head script applies the kept look", () => {
    expect(boot(JSON.stringify({ theme: "daylight", accent: "magenta" }))).toEqual({
      "data-theme": "daylight",
      "data-accent": "magenta",
      "data-scheme": "light",
    });
  });

  test("nothing kept, a bad value or broken JSON means the default", () => {
    const def = { "data-theme": "nocturne", "data-accent": "violet", "data-scheme": "dark" };
    expect(boot(null)).toEqual(def);
    expect(boot(JSON.stringify({ theme: "neon", accent: "rose" }))).toEqual(def);
    expect(boot("{not json")).toEqual(def);
    expect(boot(JSON.stringify({ theme: "carbon" }))).toEqual({ ...def, "data-theme": "carbon" });
  });

  test("parseLook keeps known values and replaces the rest", () => {
    expect(parseLook(null)).toEqual(DEFAULT_LOOK);
    expect(parseLook({ theme: "daylight", accent: "blue" })).toEqual({ theme: "daylight", accent: "blue" });
    expect(parseLook({ theme: "__proto__", accent: 3 })).toEqual(DEFAULT_LOOK);
  });
});

describe("no colour is frozen at module level", () => {
  /* CH, INK and TEXT are refilled when the look changes; a module-level
     constant built from them keeps the colour the page opened in. dim() of
     26-69% depends on the look's floor too. Functions and getters are fine. */
  const roots = ["components", "lib"].map((d) => path.join(__dirname, "../..", d));
  const files: string[] = [];
  const walk = (d: string) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (/\.(ts|tsx)$/.test(e.name) && !/\.test\./.test(e.name)) files.push(p);
    }
  };
  roots.forEach(walk);

  test("module-level constants do not read the look's colours", () => {
    const found: string[] = [];
    for (const f of files) {
      if (/channels\.ts$|theme\.ts$/.test(f)) continue;
      const s = fs.readFileSync(f, "utf8");
      for (const m of s.matchAll(/^(?:export )?const ([A-Za-z_$][\w$]*)[^=\n]*=\s*/gm)) {
        // the initializer, to the statement's end
        let i = m.index! + m[0].length;
        let depth = 0;
        const start = i;
        for (; i < s.length; i++) {
          const c = s[i];
          if ("([{".includes(c)) depth++;
          else if (")]}".includes(c)) depth--;
          else if (c === ";" && depth === 0) break;
          else if (c === "\n" && depth === 0 && !/[=,(&|?:+]\s*$/.test(s.slice(start, i))) break;
        }
        let init = s.slice(start, i);
        if (/^(async\s*)?(\([^)]*\)|[A-Za-z_$][\w$]*)\s*(:\s*[^=]+)?=>/.test(init) || /^function\b/.test(init)) continue;
        init = init.replace(/\bget \w+\(\)\s*\{[^}]*\}/g, "");
        const live = /(?<![\w.])(CH|INK|TEXT|RAMP)\.\w|\b(inkA|textInk|tint)\(/.test(init);
        const dims = [...init.matchAll(/\bdim\((\d+)\)/g)].some((d) => +d[1] >= TEXT_MIN && +d[1] < TEXT_KEEP);
        if (live || dims) found.push(`${path.relative(process.cwd(), f)}: ${m[1]}`);
      }
    }
    expect(found).toEqual([]);
  });
});
