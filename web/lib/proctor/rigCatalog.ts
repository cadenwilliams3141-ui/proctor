/* The rig catalogue: wheel bases, rims, pedals, monitors and the rest, with the
 * figures the Rig page draws and works with.
 *
 * WHERE THE FIGURES COME FROM. Published buying guides and spec tables, named
 * in RIG_SOURCES and on every product (`src`). A figure the sources did not
 * give is null, and the page says so; it is never filled in to look complete.
 * Where a figure was added from general knowledge rather than one of the named
 * sources, the product carries `unchecked: true` and the page marks it.
 *
 * WHAT THE FIGURES ARE NOT.
 *   - Not like-for-like. A wheel base's torque is the maker's own rating; some
 *     quote a peak, some a figure the motor holds, so 15 Nm from one maker is
 *     not 15 Nm from another. A pedal's brake force is sometimes the load
 *     cell's rating and sometimes the force at the pedal plate, which on the
 *     same pedal can differ by half (Heusinkveld Sprint: 120 kg cell, about 65
 *     kg at the plate); `brakeKgAt` says which.
 *   - Not measured. Nothing here comes from a .ibt, and nothing in a .ibt says
 *     which product made a channel. Picking a product changes the drawing and
 *     the setup figures worked out from it (field of view, force feedback), and
 *     no reading from telemetry.
 *   - Not complete. A product missing from here has not been added.
 *
 * IDS ARE FOREVER. A driver's saved rig points at these ids (RigPrefs in
 * rig.ts). Change a name, never an id; retire an id only by mapping it on.
 */

import { RIG_NONE, RIG_SLOTS, type RigLayoutKey, type RigSlotKey } from "@/lib/proctor/rig";

export const RIG_SOURCES = {
  bmr: "buildmyrig.gg direct-drive spec table (specs dated 29 October 2026)",
  cd: "Coach Dave Academy wheel base guide (updated 4 December 2026)",
  src: "simracingcockpit.gg buying guides (read 18 December 2026)",
  srs: "simracingsetup.com buying guides (read 18 December 2026)",
  rrg: "racingrigguide.com buying guides (read 18 December 2026)",
  srw: "simracingwheels.com wheel finder (read 18 December 2026)",
} as const;
export type RigSource = keyof typeof RIG_SOURCES;

export type BaseDrive = "direct" | "belt" | "gear" | "hybrid";
export interface BaseSpec {
  drive: BaseDrive;
  /** The maker's rating as the source lists it. Not like-for-like across makers. */
  torqueNm: number | null;
  torqueNote?: string;
}

export type RimShape = "round" | "flat" | "gt" | "formula";
export interface RimSpec {
  /** round; flat = round with a flat bottom (D-shape); gt = rectangular GT
   *  wheel with side grips; formula = small open-wheel wheel, two grips. */
  shape: RimShape | null;
  /** Diameter, or width for a GT or formula wheel, in mm. */
  diameterMm: number | null;
  display: boolean | null;
}

export type BrakeSensor = "load cell" | "hydraulic" | "potentiometer" | "hall" | "active";
export interface PedalSpec {
  count: 2 | 3 | null;
  countNote?: string;
  brake: BrakeSensor | null;
  brakeKg: number | null;
  /** Whether brakeKg is the sensor's rating or the force at the pedal plate. */
  brakeKgAt: "sensor" | "pedal" | null;
  note?: string;
}

export interface MonitorSpec {
  diagonalIn: number;
  aspect: readonly [number, number];
  res: readonly [number, number] | null;
  refreshHz: number | null;
  /** Curve radius in mm (1800 for "1800R"); null for a flat panel. */
  curveR: number | null;
  panel: string | null;
}

export interface RigProduct {
  /** What a saved rig stores. Unique across the whole catalogue. */
  id: string;
  slot: RigSlotKey;
  /** Empty for an entry that is not a product, such as a driver's own desk. */
  make: string;
  model: string;
  /** One line on what kind of thing it is, written from the figures below. */
  kind: string;
  /** The layouts this belongs to. Absent means it suits any of them. Only the
   *  frame differs by layout: a cockpit is not a wheel stand. */
  layouts?: readonly RigLayoutKey[];
  base?: BaseSpec;
  rim?: RimSpec;
  pedals?: PedalSpec;
  monitor?: MonitorSpec;
  src?: readonly RigSource[];
  /** Some figure here came from general knowledge, not a named source. */
  unchecked?: boolean;
  /** A size rather than a model, for a driver whose product is not listed. */
  generic?: boolean;
}

type Entry = Omit<RigProduct, "kind"> & { kind?: string };

/* ── The one-line description, from the figures ──────────────────────────── */

const DRIVE: Record<BaseDrive, string> = {
  direct: "direct drive",
  belt: "belt drive",
  gear: "gear drive",
  hybrid: "belt and gear drive",
};
const SHAPE: Record<RimShape, string> = { round: "round", flat: "flat-bottomed", gt: "GT", formula: "formula" };

export function specLine(p: Entry): string {
  const bits: string[] = [];
  if (p.base) {
    bits.push(DRIVE[p.base.drive]);
    if (p.base.torqueNm != null) bits.push(`${p.base.torqueNm} Nm`);
  }
  if (p.rim) {
    if (p.rim.shape) bits.push(SHAPE[p.rim.shape]);
    if (p.rim.diameterMm != null) bits.push(`${p.rim.diameterMm} mm`);
    if (p.rim.display) bits.push("display");
  }
  if (p.pedals) {
    if (p.pedals.count != null) bits.push(`${p.pedals.count} pedals`);
    else if (p.pedals.countNote) bits.push(p.pedals.countNote);
    if (p.pedals.brake) bits.push(`${p.pedals.brake} brake`);
    if (p.pedals.brakeKg != null) {
      bits.push(`${p.pedals.brakeKg} kg${p.pedals.brakeKgAt === "pedal" ? " at the pedal" : p.pedals.brakeKgAt === "sensor" ? " sensor" : ""}`);
    }
  }
  if (p.monitor) {
    const m = p.monitor;
    bits.push(`${m.diagonalIn}″ ${m.aspect[0]}:${m.aspect[1]}`);
    if (m.res) bits.push(`${m.res[0]}×${m.res[1]}`);
    if (m.refreshHz != null) bits.push(`${m.refreshHz} Hz`);
    bits.push(m.curveR ? `${m.curveR}R` : "flat");
    if (m.panel) bits.push(m.panel);
  }
  if (bits.length) return bits.join(" · ");
  if (p.kind) return p.kind;
  return p.base || p.rim || p.pedals || p.monitor ? "figures not in our sources" : "";
}

/* ── Shorthands for the tables below ─────────────────────────────────────── */

const dd = (id: string, make: string, model: string, torqueNm: number | null, src: RigSource[], extra: Partial<Entry> = {}): Entry => ({
  id, slot: "wheelbase", make, model, base: { drive: "direct", torqueNm }, src, ...extra,
});
const rim = (
  id: string, make: string, model: string, shape: RimShape | null, diameterMm: number | null,
  display: boolean | null, src: RigSource[], extra: Partial<Entry> = {},
): Entry => ({ id, slot: "rim", make, model, rim: { shape, diameterMm, display }, src, ...extra });
const ped = (id: string, make: string, model: string, pedals: PedalSpec, src: RigSource[], extra: Partial<Entry> = {}): Entry => ({
  id, slot: "pedals", make, model, pedals, src, ...extra,
});
const mon = (
  id: string, make: string, model: string, diagonalIn: number, aspect: [number, number],
  res: [number, number] | null, refreshHz: number | null, curveR: number | null, panel: string | null,
  src: RigSource[], extra: Partial<Entry> = {},
): Entry => ({ id, slot: "monitors", make, model, monitor: { diagonalIn, aspect, res, refreshHz, curveR, panel }, src, ...extra });
const P = (count: 2 | 3 | null, brake: BrakeSensor | null, brakeKg: number | null, brakeKgAt: "sensor" | "pedal" | null, more: Partial<PedalSpec> = {}): PedalSpec => ({
  count, brake, brakeKg, brakeKgAt, ...more,
});

const ENTRIES: Entry[] = [
  /* ── Monitors ─────────────────────────────────────────────────────────── */
  // Sizes first, for a screen not listed by name: the field of view and the
  // drawing only need the size, the shape and the curve.
  mon("generic-24-169", "", "24″ 16:9 flat screen", 24, [16, 9], null, null, null, null, [], { generic: true }),
  mon("generic-27-169", "", "27″ 16:9 flat screen", 27, [16, 9], null, null, null, null, [], { generic: true }),
  mon("generic-32-169", "", "32″ 16:9 flat screen", 32, [16, 9], null, null, null, null, [], { generic: true }),
  mon("generic-34-219", "", "34″ 21:9 ultrawide, 1800R", 34, [21, 9], null, null, 1800, null, [], { generic: true }),
  mon("generic-49-329", "", "49″ 32:9 super-ultrawide, 1000R", 49, [32, 9], null, null, 1000, null, [], { generic: true }),
  mon("generic-tv-43", "", "43″ television", 43, [16, 9], null, null, null, null, [], { generic: true }),
  mon("generic-tv-55", "", "55″ television", 55, [16, 9], null, null, null, null, [], { generic: true }),
  mon("generic-tv-65", "", "65″ television", 65, [16, 9], null, null, null, null, [], { generic: true }),
  // Kept from the first list; their figures are general knowledge.
  mon("lg-27gp850", "LG", "27GP850-B", 27, [16, 9], [2560, 1440], 165, null, "Nano IPS", [], { unchecked: true }),
  mon("aoc-cu34g2x", "AOC", "CU34G2X", 34, [21, 9], [3440, 1440], 144, 1500, "VA", ["srs"], { unchecked: true }),
  mon("dell-aw3423dw", "Alienware", "AW3423DW", 34, [21, 9], [3440, 1440], 175, 1800, "QD-OLED", [], { unchecked: true }),
  mon("samsung-g9", "Samsung", "Odyssey G9 (2020)", 49, [32, 9], [5120, 1440], 240, 1000, "VA", ["src"], { unchecked: true }),
  // From the guides.
  mon("samsung-oled-g9-g91sd", "Samsung", "Odyssey OLED G9 (G91SD)", 49, [32, 9], [5120, 1440], 144, 1800, "QD-OLED", ["src"]),
  mon("samsung-oled-g9-g95sd", "Samsung", "Odyssey OLED G9 (G95SD)", 49, [32, 9], [5120, 1440], 240, 1800, "QD-OLED", ["src", "srs"]),
  mon("samsung-g5-34", "Samsung", "Odyssey G5 34″", 34, [21, 9], [3440, 1440], 165, 1000, "VA", ["srs"]),
  mon("samsung-g75t", "Samsung", "Odyssey G75T", 32, [16, 9], [2560, 1440], 240, null, null, ["srs"]),
  mon("asus-pg32ucdm", "ASUS", "ROG Swift PG32UCDM", 32, [16, 9], [3840, 2160], 240, null, "QD-OLED", ["src"]),
  mon("asus-vg27aql5a", "ASUS", "TUF Gaming VG27AQL5A", 27, [16, 9], [2560, 1440], 210, null, "IPS", ["src"]),
  mon("asus-xg349c", "ASUS", "ROG Strix XG349C", 34, [21, 9], [3440, 1440], 180, null, "IPS", ["srs"]),
  mon("asus-xg49vq", "ASUS", "ROG Strix XG49VQ", 49, [32, 9], [3840, 1080], 144, null, null, ["srs"]),
  mon("gigabyte-mo27q28g", "Gigabyte", "MO27Q28G", 27, [16, 9], [2560, 1440], 280, null, "WOLED", ["src"]),
  mon("alienware-aw2726dm", "Alienware", "AW2726DM", 26.5, [16, 9], [2560, 1440], 240, null, "QD-OLED", ["src"]),
  mon("alienware-aw3426dw", "Alienware", "AW3426DW", 34, [21, 9], [3440, 1440], 280, 1800, "QD-OLED", ["src"]),
  mon("alienware-aw3926qw", "Alienware", "AW3926QW", 39, [21, 9], [5120, 2160], 165, 1500, "OLED", ["src"]),
  mon("alienware-aw2724hf", "Alienware", "AW2724HF", 27, [16, 9], [1920, 1080], 360, null, null, ["srs"]),
  mon("ktc-m27t6s", "KTC", "M27T6S", 27, [16, 9], [2560, 1440], 200, null, "Mini-LED IPS", ["src"]),
  mon("aoc-q27g40xmn", "AOC", "Q27G40XMN", 27, [16, 9], [2560, 1440], 180, null, "Mini-LED VA", ["src"]),
  mon("aoc-q27g41ze", "AOC", "Q27G41ZE", 27, [16, 9], [2560, 1440], 240, null, "IPS", ["src"]),
  mon("aoc-27g4xed", "AOC", "27G4XED", 27, [16, 9], [1920, 1080], 180, null, "IPS", ["srs"]),
  mon("lg-45gx950a", "LG", "UltraGear 45GX950A", 45, [21, 9], [5120, 2160], 165, 800, "WOLED", ["src"]),
  mon("lg-27gr95qe", "LG", "UltraGear 27GR95QE", 27, [16, 9], [2560, 1440], 240, null, "OLED", ["srs"]),
  mon("lg-27gq50f", "LG", "UltraGear 27GQ50F-B", 27, [16, 9], [1920, 1080], 165, null, null, ["srs"]),
  mon("lg-32gp850", "LG", "UltraGear 32GP850-B", 32, [16, 9], [2560, 1440], null, null, "IPS", ["src"]),
  mon("trak-racer-tr-m32a", "Trak Racer", "TR-M32A", 32, [16, 9], [2560, 1440], 180, null, "IPS", ["src"]),

  /* ── Wheel bases ──────────────────────────────────────────────────────── */
  // Gear and belt wheels sold with their own rim and pedals. Torque figures
  // for these come from general knowledge where present.
  { id: "logitech-g923", slot: "wheelbase", make: "Logitech", model: "G923", base: { drive: "gear", torqueNm: 2.2 }, src: [], unchecked: true },
  { id: "logitech-g920", slot: "wheelbase", make: "Logitech", model: "G920", base: { drive: "gear", torqueNm: 2.2 }, src: [], unchecked: true },
  { id: "thrustmaster-t300", slot: "wheelbase", make: "Thrustmaster", model: "T300 RS", base: { drive: "belt", torqueNm: 3.9 }, src: [], unchecked: true },
  { id: "thrustmaster-t248", slot: "wheelbase", make: "Thrustmaster", model: "T248", base: { drive: "hybrid", torqueNm: null }, src: [], unchecked: true },
  // Direct drive.
  dd("fanatec-csl-dd", "Fanatec", "CSL DD", 8, ["bmr", "cd"], { base: { drive: "direct", torqueNm: 8, torqueNote: "5 Nm as sold; 8 Nm with the Boost Kit" } }),
  dd("fanatec-gt-dd-pro", "Fanatec", "Gran Turismo DD Pro", 8, ["bmr", "cd"], { base: { drive: "direct", torqueNm: 8, torqueNote: "5 Nm as sold; 8 Nm with the Boost Kit" } }),
  dd("fanatec-cs-dd", "Fanatec", "ClubSport DD", 15, ["bmr", "cd"]),
  dd("fanatec-cs-dd-plus", "Fanatec", "ClubSport DD+", 18, ["bmr", "cd"]),
  dd("fanatec-podium-dd", "Fanatec", "Podium DD", 25, ["bmr"]),
  dd("moza-r3", "Moza", "R3", 3.9, [], { unchecked: true }),
  dd("moza-r5", "Moza", "R5", 5.5, ["bmr", "cd"]),
  dd("moza-r9", "Moza", "R9 V3", 9, ["bmr"]),
  dd("moza-r12", "Moza", "R12 V2", 12, ["bmr", "cd"]),
  dd("moza-r16", "Moza", "R16 V2", 16, ["bmr"]),
  dd("moza-r21", "Moza", "R21 V2", 21, ["bmr"]),
  dd("moza-r16-ultra", "Moza", "R16 Ultra", 16, ["bmr"]),
  dd("moza-r21-ultra", "Moza", "R21 Ultra", 21, ["bmr"]),
  dd("moza-r25-ultra", "Moza", "R25 Ultra", 25, ["bmr"]),
  dd("simagic-alpha-mini", "Simagic", "Alpha Mini", 10, ["bmr", "cd"]),
  dd("simagic-alpha", "Simagic", "Alpha", 15, ["bmr"]),
  dd("simagic-alpha-ultimate", "Simagic", "Alpha Ultimate", 23, ["bmr"]),
  dd("simagic-evo-sport", "Simagic", "Alpha EVO Sport", 9, ["bmr", "cd"]),
  dd("simagic-evo", "Simagic", "Alpha EVO", 12, ["bmr", "cd"]),
  dd("simagic-evo-pro", "Simagic", "Alpha EVO Pro", 18, ["bmr", "cd"], { base: { drive: "direct", torqueNm: 18, torqueNote: "one source lists 21 Nm" } }),
  dd("simagic-evo-ultra", "Simagic", "Alpha EVO Ultra", 28, ["bmr"]),
  dd("simucube-2-pro", "Simucube", "2 Pro", 25, ["bmr", "cd"]),
  dd("simucube-3-sport", "Simucube", "3 Sport", 15, ["bmr", "cd"]),
  dd("simucube-3-pro", "Simucube", "3 Pro", 25, ["bmr", "cd"]),
  dd("simucube-3-ultimate", "Simucube", "3 Ultimate", 35, ["bmr", "cd"]),
  dd("asetek-initium", "Asetek", "Initium", 5.5, ["bmr"]),
  dd("asetek-la-prima", "Asetek", "La Prima", 12, ["bmr", "cd"]),
  dd("asetek-forte-base", "Asetek", "Forte", 18, ["bmr", "cd"]),
  dd("asetek-invicta", "Asetek", "Invicta", 27, ["bmr", "cd"]),
  dd("logitech-g-pro", "Logitech", "G PRO", 11, ["bmr", "cd"]),
  dd("logitech-rs50", "Logitech", "RS50", 8, ["bmr", "cd"]),
  dd("thrustmaster-t818", "Thrustmaster", "T818", 10, ["bmr", "cd"]),
  dd("thrustmaster-t598", "Thrustmaster", "T598", null, ["bmr"]),
  dd("vrs-dfp", "VRS", "DirectForce Pro", 20, ["bmr"]),
  dd("conspit-ares-12", "Conspit", "Ares 12", 12, ["bmr"]),
  dd("conspit-ares-platinum-20", "Conspit", "Ares Platinum", 20, ["bmr"]),
  dd("cammus-lp8", "Cammus", "LP8", 8, ["bmr"]),
  dd("cammus-wb15", "Cammus", "WB15", 15, ["bmr"]),
  dd("vnm-premier", "VNM", "Premier", 13, ["bmr"]),
  dd("vnm-elite", "VNM", "Elite", 18, ["bmr"]),
  dd("vnm-supreme", "VNM", "Supreme", 25, ["bmr"]),
  dd("vnm-xtreme", "VNM", "Xtreme", 32, ["bmr"]),
  dd("pxn-vd6", "PXN", "VD6", 6, ["bmr"]),
  dd("pxn-vd10", "PXN", "VD10", 10, ["bmr"]),
  dd("leo-bodnar-simsteering2", "Leo Bodnar", "SimSteering2", 52, ["bmr"]),

  /* ── Rims ─────────────────────────────────────────────────────────────── */
  { id: "rim-with-wheelbase", slot: "rim", make: "", model: "The one that came with the wheelbase", kind: "for a wheel sold as one piece", src: [] },
  // Kept from the first list. Sizes the sources did not give are left empty.
  rim("moza-es", "Moza", "ES", "round", null, null, [], { unchecked: true }),
  rim("simagic-gt-neo", "Simagic", "GT Neo", "gt", 300, false, ["srw", "rrg"]),
  rim("fanatec-bmw-m4-gt3", "Fanatec", "Podium BMW M4 GT3", "gt", 308, null, ["srw"]),
  rim("cube-formula-pro", "Cube Controls", "Formula Pro", "formula", null, null, [], { unchecked: true }),
  rim("ascher-f28-sc", "Ascher Racing", "F28-SC", "formula", null, null, [], { unchecked: true }),
  // Fanatec.
  rim("fanatec-csl-gt3", "Fanatec", "CSL Steering Wheel GT3", "gt", 300, true, ["srw", "rrg"]),
  rim("fanatec-csl-r300-v2", "Fanatec", "CSL Steering Wheel R300 V2", "round", 300, null, ["srw"]),
  rim("fanatec-csl-r330-v2", "Fanatec", "CSL Steering Wheel R330 V2", "round", 330, null, ["srw"]),
  rim("fanatec-csl-round1-v2", "Fanatec", "CSL Steering Wheel Round 1 V2", "round", 270, null, ["srw"]),
  rim("fanatec-csl-flat1-v2", "Fanatec", "CSL Steering Wheel Flat 1 V2", "flat", 300, null, ["srw"]),
  rim("fanatec-csl-flat2-v2", "Fanatec", "CSL Steering Wheel Flat 2 V2", "flat", 275, null, ["srw"]),
  rim("fanatec-csl-320-v2", "Fanatec", "CSL Steering Wheel 320 V2", null, 320, null, ["srw"]),
  rim("fanatec-csl-gt-v2", "Fanatec", "CSL Steering Wheel GT V2", null, 330, null, ["srw"]),
  rim("fanatec-csl-sparco-gt", "Fanatec", "CSL Steering Wheel SPARCO GT", null, 310, null, ["srw"]),
  rim("fanatec-cs-gt3", "Fanatec", "ClubSport Steering Wheel GT3", "gt", 318, null, ["srw"]),
  rim("fanatec-cs-320", "Fanatec", "ClubSport Steering Wheel 320 Alcantara", null, 320, null, ["srw"]),
  rim("fanatec-cs-flat1-v2", "Fanatec", "ClubSport Steering Wheel Flat 1 V2", "flat", 275, null, ["srw"]),
  rim("fanatec-cs-round1-v2", "Fanatec", "ClubSport Steering Wheel Round 1 V2", "round", 270, null, ["srw"]),
  rim("fanatec-cs-classic2-v2", "Fanatec", "ClubSport Steering Wheel Classic 2 V2", "round", 350, null, ["srw"]),
  rim("fanatec-podium-r300", "Fanatec", "Podium Steering Wheel R300", "round", 300, null, ["srw"]),
  rim("fanatec-podium-bentley-gt3", "Fanatec", "Podium Steering Wheel Bentley GT3", "gt", 310, null, ["srw"]),
  rim("fanatec-cs-formula-v25", "Fanatec", "ClubSport Formula V2.5", "formula", 270, null, ["srw"]),
  rim("fanatec-cs-formula-v25x", "Fanatec", "ClubSport Formula V2.5 X", "formula", 270, true, ["rrg"]),
  rim("fanatec-cs-formula-v3", "Fanatec", "ClubSport Formula V3", "formula", 290, true, ["rrg"]),
  // Moza.
  rim("moza-ks", "Moza", "KS", "gt", 300, false, ["srw", "rrg"]),
  rim("moza-cs-v2p", "Moza", "CS V2P", "round", 330, null, ["srw", "rrg"]),
  rim("moza-cs-pro", "Moza", "CS Pro", "round", 325, null, ["srw"]),
  rim("moza-rs-v2", "Moza", "RS V2", null, 330, null, ["srw"]),
  rim("moza-gs-v2p", "Moza", "GS V2P", "gt", null, null, ["srw"]),
  rim("moza-vision-gs", "Moza", "Vision GS", "gt", 310, null, ["srw"]),
  rim("moza-fsr2", "Moza", "FSR2", "formula", 280, true, ["srw", "rrg"]),
  // Simagic.
  rim("simagic-zeus", "Simagic", "Zeus Formula", "formula", 280, false, ["rrg"]),
  rim("simagic-fx-pro", "Simagic", "FX Pro", "formula", 290, null, ["srw"]),
  rim("simagic-fx", "Simagic", "FX", "formula", null, null, ["srw"]),
  rim("simagic-gts", "Simagic", "GTS", "gt", null, null, ["srw"]),
  rim("simagic-p330r", "Simagic", "GT Pro hub + P-330R", "round", 330, null, ["rrg"]),
  // Cube Controls.
  rim("cube-gt-x2", "Cube Controls", "GT-X2", "gt", 300, true, ["srw", "rrg"]),
  rim("cube-gt-pro-v2", "Cube Controls", "GT Pro V2", "gt", null, null, ["srw"]),
  rim("cube-f-core-evo", "Cube Controls", "F-CORE EVO", "formula", 290, false, ["rrg"]),
  rim("cube-f-pro", "Cube Controls", "F-Pro", "formula", null, null, ["srw"]),
  rim("cube-csx-3", "Cube Controls", "CSX-3", "formula", 282, null, ["srw"]),
  // Others.
  rim("ascher-f64-sc-v3", "Ascher Racing", "F64-SC V3", "formula", 285, null, ["srw"]),
  rim("ascher-artura-pro", "Ascher Racing", "McLaren Artura Pro", "formula", null, null, ["srw"]),
  rim("simucube-tahko-gt21", "Simucube", "Tahko GT-21", "gt", null, null, ["srw"]),
  rim("grid-mpx-v2", "Grid Engineering", "MPX v2", null, null, null, ["srw"]),
  rim("pse-es-pro", "Precision Sim Engineering", "ES-Pro", null, 285, null, ["srw"]),
  rim("thrustmaster-sf1000", "Thrustmaster", "SF1000", "formula", 280, true, ["rrg"]),
  rim("thrustmaster-open-wheel", "Thrustmaster", "TM Open Wheel", "formula", 280, null, ["rrg"]),
  rim("simlab-mercedes-f1", "Sim-Lab", "Mercedes-AMG PETRONAS F1 wheel", "formula", 280, true, ["rrg"]),
  rim("vrs-r295-g2", "VRS", "R295 G2", null, 295, false, ["rrg"]),
  rim("vrs-lite-formula", "VRS", "Lite Formula", "formula", 287, null, ["rrg"]),
  rim("gsi-x29", "GSI", "X-29", "formula", 290, null, ["rrg"]),
  rim("gsi-formula-pro-elite-v2", "GSI", "Formula Pro Elite V2", "formula", 300, false, ["rrg"]),
  rim("conspit-280-fr", "Conspit", "280 FR", "formula", 280, false, ["rrg"]),
  rim("asetek-forte-formula", "Asetek", "Forte Formula", "formula", null, false, ["rrg"]),
  rim("omp-wrc-350", "OMP", "WRC suede wheel", "round", 350, false, ["rrg"]),

  /* ── Pedals ───────────────────────────────────────────────────────────── */
  ped("logitech-g923-pedals", "Logitech", "G923 pedals", P(3, "potentiometer", null, null, { note: "sources differ on the brake sensor" }), ["src", "srs"]),
  ped("logitech-pro-pedals", "Logitech", "G PRO Racing Pedals", P(3, "load cell", 100, "sensor"), ["src", "srs"]),
  ped("logitech-rs-pedals", "Logitech", "RS Pedals", P(2, "load cell", 75, "sensor", { note: "clutch sold separately" }), ["src", "rrg"]),
  ped("thrustmaster-t-lcm", "Thrustmaster", "T-LCM", P(3, "load cell", 100, "sensor"), ["src", "rrg", "srs"]),
  ped("fanatec-csl-pedals", "Fanatec", "CSL Pedals", P(2, null, null, null, { note: "sources differ on the brake sensor; the Load Cell Kit adds one" }), ["src", "rrg", "srs"]),
  ped("fanatec-csl-pedals-lc", "Fanatec", "CSL Pedals with Load Cell Kit", P(3, "load cell", null, null), ["src", "rrg", "srs"]),
  ped("fanatec-csl-elite-v2", "Fanatec", "CSL Elite Pedals V2", P(3, "load cell", 90, "pedal"), ["src"]),
  ped("fanatec-cs-v3", "Fanatec", "ClubSport V3", P(3, "load cell", 90, "sensor"), ["src", "rrg", "srs"]),
  ped("fanatec-podium-sport", "Fanatec", "Podium Pedals Sport", P(2, "load cell", 150, "pedal"), ["src"]),
  ped("fanatec-podium-gt", "Fanatec", "Podium Pedals GT", P(3, "load cell", 150, "pedal"), ["src"]),
  ped("moza-crp", "Moza", "CRP", P(null, "load cell", 100, "sensor"), ["srs"]),
  ped("moza-crp2", "Moza", "CRP2", P(null, "load cell", null, null, { note: "sources give 100 kg and 200 kg" }), ["src", "srs"]),
  ped("moza-srp2", "Moza", "SRP2", P(2, "load cell", 100, "sensor", { note: "clutch optional" }), ["src", "rrg"]),
  ped("moza-sr-p", "Moza", "SR-P", P(null, "load cell", null, null, { countNote: "2 or 3 pedals", note: "sources give 75 kg and 100 kg" }), ["rrg", "srs"]),
  ped("moza-sr-p-lite", "Moza", "SR-P Lite", P(2, "hall", null, null), ["src", "rrg"]),
  ped("heusinkveld-sprint", "Heusinkveld", "Sprint", P(null, "load cell", 65, "pedal", { countNote: "2 or 3 pedals", note: "120 kg load cell" }), ["src", "rrg", "srs"]),
  ped("heusinkveld-ultimate-plus", "Heusinkveld", "Ultimate+", P(null, "load cell", 140, "pedal", { countNote: "2 or 3 pedals", note: "200 kg load cell" }), ["src", "rrg", "srs"]),
  ped("simagic-p500", "Simagic", "P500", P(2, "load cell", 100, "sensor", { note: "clutch add-on" }), ["src"]),
  ped("simagic-p700", "Simagic", "P700", P(null, "load cell", 150, "sensor", { countNote: "2 or 3 pedals" }), ["src"]),
  ped("simagic-p1000", "Simagic", "P1000", P(3, "load cell", 100, "sensor"), ["src", "rrg"]),
  ped("simagic-p2000", "Simagic", "P2000", P(null, "hydraulic", null, null, { note: "load cell measured; 100 or 200 kg versions" }), ["src", "srs"]),
  ped("asetek-forte", "Asetek", "Forte", P(2, "load cell", 180, "pedal", { note: "clutch optional" }), ["rrg", "srs"]),
  ped("asetek-invicta-pedals", "Asetek", "Invicta", P(2, "hydraulic", 180, "pedal", { note: "clutch optional" }), ["rrg", "srs"]),
  ped("simucube-activepedal", "Simucube", "ActivePedal", P(null, "active", 110, "pedal", { note: "Pro 110 kg, Ultimate 170 kg" }), ["src", "srs"]),
  ped("simlab-xp1", "Sim-Lab", "XP-1", P(null, "load cell", 100, "pedal", { note: "200 kg load cell" }), ["src", "srs"]),
  ped("simtrecs-propedal-gt", "Simtrecs", "ProPedal GT", P(null, "load cell", 200, "sensor"), ["src", "srs"]),
  ped("meca-ev01", "Meca", "EV01", P(2, "hydraulic", 136, "sensor"), ["srs"]),
  ped("simcraft-pro", "SimCraft", "Pro Pedals", P(3, "hydraulic", 100, null), ["srs"]),
  ped("simtag-iris", "Simtag", "Iris", P(2, "hydraulic", null, null), ["srs"]),
  ped("conspit-cpp-evo-v2", "Conspit", "CPP EVO V2", P(null, "hydraulic", null, null, { countNote: "2 or 3 pedals" }), ["src"]),
  ped("conspit-cpp-lite", "Conspit", "CPP Lite", P(3, "hydraulic", null, null), ["src"]),
  ped("simjack-ut", "SimJack", "UT Pedals", P(null, "load cell", null, null, { countNote: "2 or 3 pedals" }), ["src"]),

  /* ── Shifters, handbrakes and frames (names only) ─────────────────────── */
  { id: "logitech-df-shifter", slot: "shifter", make: "Logitech", model: "Driving Force Shifter", kind: "H-pattern" },
  { id: "thrustmaster-th8a", slot: "shifter", make: "Thrustmaster", model: "TH8A", kind: "H-pattern and sequential" },
  { id: "fanatec-sq-v15", slot: "shifter", make: "Fanatec", model: "ClubSport SQ V1.5", kind: "H-pattern and sequential" },
  { id: "simagic-ds-8x", slot: "shifter", make: "Simagic", model: "DS-8X", kind: "H-pattern and sequential" },
  { id: "heusinkveld-sequential", slot: "shifter", make: "Heusinkveld", model: "Sequential", kind: "sequential" },

  { id: "thrustmaster-tss", slot: "handbrake", make: "Thrustmaster", model: "TSS Handbrake Sparco Mod+", kind: "handbrake and sequential shifter" },
  { id: "fanatec-cs-handbrake", slot: "handbrake", make: "Fanatec", model: "ClubSport Handbrake V1.5", kind: "handbrake" },
  { id: "moza-hbp", slot: "handbrake", make: "Moza", model: "HBP", kind: "handbrake" },
  { id: "heusinkveld-handbrake", slot: "handbrake", make: "Heusinkveld", model: "Handbrake", kind: "handbrake" },

  { id: "own-desk", slot: "frame", make: "", model: "My own desk and chair", kind: "nothing to pick: the desk is the frame", layouts: ["desk"] },
  { id: "nlr-wheel-stand-2", slot: "frame", make: "Next Level Racing", model: "Wheel Stand 2.0", kind: "folding stand", layouts: ["stand"] },
  { id: "gt-omega-apex", slot: "frame", make: "GT Omega", model: "APEX", kind: "folding stand", layouts: ["stand"] },
  { id: "trak-racer-fs3", slot: "frame", make: "Trak Racer", model: "FS3", kind: "folding stand", layouts: ["stand"] },
  { id: "playseat-trophy", slot: "frame", make: "Playseat", model: "Trophy", kind: "tubular frame with a fabric seat", layouts: ["cockpit"] },
  { id: "nlr-gttrack", slot: "frame", make: "Next Level Racing", model: "GTTrack", kind: "tubular steel", layouts: ["cockpit"] },
  { id: "trak-racer-tr160", slot: "frame", make: "Trak Racer", model: "TR160", kind: "aluminium profile", layouts: ["cockpit"] },
  { id: "sim-lab-p1x", slot: "frame", make: "Sim-Lab", model: "P1X", kind: "aluminium profile", layouts: ["cockpit"] },
];

export const RIG_CATALOG: readonly RigProduct[] = ENTRIES.map((e) => ({ ...e, kind: specLine(e) }));

/** What can go in a slot on a rig of this layout, in catalogue order. */
export function productsFor(slot: RigSlotKey, layout: RigLayoutKey): RigProduct[] {
  return RIG_CATALOG.filter((p) => p.slot === slot && (!p.layouts || p.layouts.includes(layout)));
}

/** The products whose make or model holds every word of the query. */
export function searchProducts(list: readonly RigProduct[], query: string): RigProduct[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [...list];
  return list.filter((p) => {
    const hay = `${p.make} ${p.model} ${p.kind}`.toLowerCase();
    return words.every((w) => hay.includes(w));
  });
}

/** A product's name as one line. */
export function productName(p: RigProduct): string {
  return p.make ? `${p.make} ${p.model}` : p.model;
}

/** Where a product's figures come from, as words. */
export function sourcesOf(p: RigProduct): string[] {
  return (p.src ?? []).map((s) => RIG_SOURCES[s]);
}

/** What the driver has said about a slot, once the saved id has been checked
 *  against the catalogue. */
export type RigChoice =
  | { state: "unset" }
  | { state: "none" }
  | { state: "product"; product: RigProduct };

/* An id is only as good as the catalogue it was saved against. One that is
   unknown here, belongs to a different slot, or is a frame for a different
   layout reads as "has not said" rather than as a product the driver did not
   pick. The saved id is left alone, so switching the layout back brings a
   frame choice back with it. */
export function rigChoice(slot: RigSlotKey, layout: RigLayoutKey, id: string | null): RigChoice {
  if (id == null) return { state: "unset" };
  if (id === RIG_NONE) {
    return RIG_SLOTS.some((s) => s.key === slot && s.optional) ? { state: "none" } : { state: "unset" };
  }
  const product = productsFor(slot, layout).find((p) => p.id === id);
  return product ? { state: "product", product } : { state: "unset" };
}

/** The product picked for a slot, or null. */
export function picked(choice: RigChoice): RigProduct | null {
  return choice.state === "product" ? choice.product : null;
}
