/* Math channels (2026-12-18): the driver's own formulas over the channels
 * every lap already carries, MoTeC-style.
 *
 * A formula is read by a small parser here, never by eval: what it can name
 * is the list in VARIABLES and FUNCTIONS, and nothing else. It is worked out
 * at each of the lap's grid points (the 1,000-step distance grid the traces
 * are drawn on), in the units the pages show: km/h, %, degrees, g.
 *
 *   coasting   throttle < 5 and brake < 5          (1 where true, 0 where not)
 *   overlap    min(throttle, pedal)
 *   trail      if(pedal > 5, abs(lat_g), 0)
 *
 * Honesty: a value missing at a point (no ABS on this car, a gap in the
 * lap) stays missing (NaN) through every operation; it is never read as 0. A
 * channel is the driver's own arithmetic and is labelled as theirs. */

import { pedal } from "@/lib/proctor/card";
import type { Trace } from "@/lib/proctor/types";

const G = 9.80665;

/** What a formula can read, per grid point, in the units the pages show. */
export const VARIABLES: Record<string, { unit: string; about: string; of: (t: Trace) => number[] | null }> = {
  speed: { unit: "km/h", about: "speed", of: (t) => t.speed.map((v) => v * 3.6) },
  throttle: { unit: "%", about: "throttle pedal", of: (t) => t.throttle.map((v) => v * 100) },
  pedal: { unit: "%", about: "brake pedal, before the ABS", of: (t) => pedal(t).map((v) => v * 100) },
  brake: { unit: "%", about: "brake pressure that reached the brakes", of: (t) => t.brake.map((v) => v * 100) },
  steer: { unit: "°", about: "steering wheel angle, left above zero", of: (t) => t.steer.map((r) => (r * 180) / Math.PI) },
  gear: { unit: "", about: "gear", of: (t) => t.gear.slice() },
  rpm: { unit: "rpm", about: "engine revs", of: (t) => t.rpm.slice() },
  lat_g: { unit: "g", about: "cornering g, left above zero", of: (t) => t.lat_accel.map((v) => v / G) },
  long_g: { unit: "g", about: "accelerating above zero, braking below", of: (t) => t.long_accel.map((v) => v / G) },
  abs: { unit: "", about: "1 where the ABS was working", of: (t) => (t.abs_active ? t.abs_active.map((v) => (v > 0.5 ? 1 : 0)) : null) },
  dist: { unit: "%", about: "how far round the lap", of: (t) => t.grid_pct.map((v) => v * 100) },
  slip_front: { unit: "%", about: "front wheels against the car's speed, below zero slower", of: (t) => gapped(t.slip_front, 100) },
  slip_rear: { unit: "%", about: "rear wheels against the car's speed, below zero slower", of: (t) => gapped(t.slip_rear, 100) },
  ride_front: { unit: "mm", about: "front ride height, the lowest at each point", of: (t) => gapped(t.ride_front, 1000) },
  ride_rear: { unit: "mm", about: "rear ride height, the lowest at each point", of: (t) => gapped(t.ride_rear, 1000) },
};

/** A channel a lap may not carry, scaled; a missing point is NaN, never 0. */
function gapped(v: (number | null)[] | undefined, scale: number): number[] | null {
  return v ? v.map((x) => (x == null ? NaN : x * scale)) : null;
}

type Fn = { args: [number, number]; run: (...xs: number[]) => number };
export const FUNCTIONS: Record<string, Fn> = {
  abs: { args: [1, 1], run: (x) => Math.abs(x) },
  sqrt: { args: [1, 1], run: (x) => (x < 0 ? NaN : Math.sqrt(x)) },
  round: { args: [1, 1], run: (x) => Math.round(x) },
  min: { args: [2, 8], run: (...xs) => (xs.some(Number.isNaN) ? NaN : Math.min(...xs)) },
  max: { args: [2, 8], run: (...xs) => (xs.some(Number.isNaN) ? NaN : Math.max(...xs)) },
  clamp: { args: [3, 3], run: (x, lo, hi) => Math.min(Math.max(x, lo), hi) },
  if: { args: [3, 3], run: (c, a, b) => (Number.isNaN(c) ? NaN : c !== 0 ? a : b) },
};

export type Node =
  | { k: "num"; v: number }
  | { k: "var"; name: string }
  | { k: "un"; op: "-" | "not"; x: Node }
  | { k: "bin"; op: string; l: Node; r: Node }
  | { k: "call"; fn: string; args: Node[] };

export class FormulaError extends Error {
  constructor(message: string, readonly at: number) {
    super(message);
  }
}

type Tok = { t: "num" | "name" | "op" | "(" | ")" | "," | "end"; v: string; at: number };

function tokens(src: string): Tok[] {
  const out: Tok[] = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (/\s/.test(c)) {
      i++;
      continue;
    }
    const num = /^(\d+\.?\d*|\.\d+)/.exec(src.slice(i));
    if (num) {
      out.push({ t: "num", v: num[0], at: i });
      i += num[0].length;
      continue;
    }
    const name = /^[A-Za-z_][A-Za-z0-9_]*/.exec(src.slice(i));
    if (name) {
      out.push({ t: "name", v: name[0], at: i });
      i += name[0].length;
      continue;
    }
    const two = src.slice(i, i + 2);
    if (["<=", ">=", "==", "!=", "&&", "||"].includes(two)) {
      out.push({ t: "op", v: two, at: i });
      i += 2;
      continue;
    }
    if ("+-*/^<>!".includes(c)) {
      out.push({ t: "op", v: c, at: i });
      i++;
      continue;
    }
    if (c === "(" || c === ")" || c === ",") {
      out.push({ t: c, v: c, at: i });
      i++;
      continue;
    }
    throw new FormulaError(`"${c}" is not part of a formula`, i);
  }
  out.push({ t: "end", v: "", at: src.length });
  return out;
}

const WORD_OPS: Record<string, string> = { and: "&&", or: "||", not: "!" };

/** Read a formula into a tree. Throws FormulaError with where it went wrong. */
export function parseFormula(src: string): Node {
  if (src.length > 400) throw new FormulaError("keep a formula under 400 characters", 400);
  const ts = tokens(src).map((t) => (t.t === "name" && Object.hasOwn(WORD_OPS, t.v) ? { ...t, t: "op" as const, v: WORD_OPS[t.v] } : t));
  let p = 0;
  const peek = () => ts[p];
  const take = () => ts[p++];
  const expect = (t: Tok["t"], what: string) => {
    const k = take();
    if (k.t !== t) throw new FormulaError(`expected ${what}`, k.at);
    return k;
  };
  // Lowest to highest: or, and, comparison, + -, * /, unary, ^, atoms.
  const LEVELS: string[][] = [["||"], ["&&"], ["<", "<=", ">", ">=", "==", "!="], ["+", "-"], ["*", "/"]];
  let depth = 0;
  function level(n: number): Node {
    if (n === LEVELS.length) return unary();
    let left = level(n + 1);
    while (peek().t === "op" && LEVELS[n].includes(peek().v)) {
      const op = take().v;
      left = { k: "bin", op, l: left, r: level(n + 1) };
    }
    return left;
  }
  function unary(): Node {
    const k = peek();
    if (k.t === "op" && (k.v === "-" || k.v === "!")) {
      take();
      return { k: "un", op: k.v === "-" ? "-" : "not", x: unary() };
    }
    if (k.t === "op" && k.v === "+") {
      take();
      return unary();
    }
    return power();
  }
  function power(): Node {
    const base = atom();
    if (peek().t === "op" && peek().v === "^") {
      take();
      return { k: "bin", op: "^", l: base, r: unary() };
    }
    return base;
  }
  function atom(): Node {
    const k = take();
    if (k.t === "num") return { k: "num", v: Number(k.v) };
    if (k.t === "(") {
      if (++depth > 40) throw new FormulaError("too many brackets inside each other", k.at);
      const inner = level(0);
      expect(")", "a closing bracket");
      depth--;
      return inner;
    }
    if (k.t === "name") {
      if (peek().t === "(") {
        // Own names only: "toString" or "constructor" are on every object.
        const fn = Object.hasOwn(FUNCTIONS, k.v) ? FUNCTIONS[k.v] : null;
        if (!fn) throw new FormulaError(`no function called ${k.v}`, k.at);
        take();
        const args: Node[] = [];
        if (peek().t !== ")") {
          args.push(level(0));
          while (peek().t === ",") {
            take();
            args.push(level(0));
          }
        }
        expect(")", "a closing bracket");
        if (args.length < fn.args[0] || args.length > fn.args[1]) {
          const n = fn.args[0] === fn.args[1] ? `${fn.args[0]}` : `${fn.args[0]} to ${fn.args[1]}`;
          throw new FormulaError(`${k.v} takes ${n} value${fn.args[1] === 1 ? "" : "s"}`, k.at);
        }
        return { k: "call", fn: k.v, args };
      }
      if (!Object.hasOwn(VARIABLES, k.v)) throw new FormulaError(`no channel called ${k.v}`, k.at);
      return { k: "var", name: k.v };
    }
    throw new FormulaError(k.t === "end" ? "the formula ends too soon" : `"${k.v}" cannot go here`, k.at);
  }
  const tree = level(0);
  if (peek().t !== "end") throw new FormulaError(`"${peek().v}" cannot go here`, peek().at);
  return tree;
}

/** Every channel a formula reads. */
export function variablesIn(n: Node, out = new Set<string>()): Set<string> {
  if (n.k === "var") out.add(n.name);
  else if (n.k === "un") variablesIn(n.x, out);
  else if (n.k === "bin") (variablesIn(n.l, out), variablesIn(n.r, out));
  else if (n.k === "call") n.args.forEach((a) => variablesIn(a, out));
  return out;
}

const truth = (x: number) => (Number.isNaN(x) ? NaN : x !== 0 ? 1 : 0);

function at(n: Node, env: Record<string, number[]>, i: number): number {
  switch (n.k) {
    case "num":
      return n.v;
    case "var": {
      const v = env[n.name]?.[i];
      return v == null || !Number.isFinite(v) ? NaN : v;
    }
    case "un": {
      const x = at(n.x, env, i);
      return n.op === "-" ? -x : Number.isNaN(x) ? NaN : x === 0 ? 1 : 0;
    }
    case "call":
      return FUNCTIONS[n.fn].run(...n.args.map((a) => at(a, env, i)));
    case "bin": {
      const l = at(n.l, env, i);
      const r = at(n.r, env, i);
      if (Number.isNaN(l) || Number.isNaN(r)) return NaN;
      switch (n.op) {
        case "+": return l + r;
        case "-": return l - r;
        case "*": return l * r;
        case "/": return r === 0 ? NaN : l / r;
        case "^": { const v = l ** r; return Number.isFinite(v) ? v : NaN; }
        case "<": return l < r ? 1 : 0;
        case "<=": return l <= r ? 1 : 0;
        case ">": return l > r ? 1 : 0;
        case ">=": return l >= r ? 1 : 0;
        case "==": return l === r ? 1 : 0;
        case "!=": return l !== r ? 1 : 0;
        case "&&": return truth(l) && truth(r) ? 1 : 0;
        case "||": return truth(l) || truth(r) ? 1 : 0;
      }
    }
  }
  return NaN;
}

/** A formula worked out over one lap: one value per grid point, NaN where any
 *  channel it reads is missing there. `missing` names a channel this lap does
 *  not record at all (the whole result is then NaN). */
export function evaluate(tree: Node, t: Trace): { values: number[]; missing: string[] } {
  const env: Record<string, number[]> = {};
  const missing: string[] = [];
  for (const name of variablesIn(tree)) {
    const v = VARIABLES[name].of(t);
    if (v == null) missing.push(name);
    else env[name] = v;
  }
  const n = t.grid_pct.length;
  const values = new Array<number>(n);
  for (let i = 0; i < n; i++) values[i] = missing.length ? NaN : at(tree, env, i);
  return { values, missing };
}

/** A formula that only answers yes or no (comparisons, and/or/not): drawn
 *  as a flag, not a line. */
export function isYesNo(n: Node): boolean {
  if (n.k === "bin") return ["<", "<=", ">", ">=", "==", "!=", "&&", "||"].includes(n.op);
  if (n.k === "un") return n.op === "not";
  return false;
}

export interface MathChannel {
  id: string;
  name: string;
  formula: string;
  unit: string;
}

export const MATH_KEY = "proctor.math-channels-v1";
export const MAX_CHANNELS = 12;

/** Starting points the driver can add with one click. */
export const EXAMPLES: Omit<MathChannel, "id">[] = [
  { name: "Coasting", formula: "throttle < 5 and pedal < 5", unit: "" },
  { name: "Pedal overlap", formula: "min(throttle, pedal)", unit: "%" },
  { name: "Trail braking", formula: "if(pedal > 5, abs(lat_g), 0)", unit: "g" },
];

/** What was stored, kept only where it still reads: a bad entry is dropped,
 *  not trusted. */
export function readStoredChannels(raw: unknown): MathChannel[] {
  if (!Array.isArray(raw)) return [];
  const out: MathChannel[] = [];
  for (const c of raw) {
    if (!c || typeof c !== "object") continue;
    const { id, name, formula, unit } = c as Record<string, unknown>;
    if (typeof id !== "string" || typeof name !== "string" || typeof formula !== "string") continue;
    try {
      parseFormula(formula);
    } catch {
      continue;
    }
    out.push({ id, name: name.slice(0, 40), formula, unit: typeof unit === "string" ? unit.slice(0, 8) : "" });
    if (out.length >= MAX_CHANNELS) break;
  }
  return out;
}
