/* Corner names seeded from public track guides, for the circuits driven so far.
 *
 * A seed is a NAME, not a measurement: where each named corner sits was found
 * by matching the published turn list (order and direction) against the
 * curvature of the driver's own laps, and a seed is only ever applied to a
 * session whose detected corners sit where the seed says and turn the same way
 * (cornerNames.ts). A wrong name would be worse than none, so a circuit is here
 * only where the published list and the laps agreed corner for corner, and a
 * corner is left out wherever they did not.
 *
 *   Mugello       all 15 named corners. Order and names: Sky Sport Italia and
 *                 RaceFans lap guides; 9 right-handers and 6 left-handers, as
 *                 Wikipedia gives, and as the laps show.
 *   Road America  official numbers from the circuit's own track notes, with
 *                 the Carousel, the Kink and Canada Corner by name.
 *   Road Atlanta  the turns the laps place without doubt. Not 11: the laps do
 *                 not show it where the guides describe it. The right-hander
 *                 the laps show between 6 and 7 is left unnamed.
 *   VIR           four famous corners by name only: the published turn counts
 *                 disagree (17 or 18), so no numbers are seeded.
 *
 * Every other circuit starts unnamed. Any name here can be changed in the app,
 * and the driver's own name always wins. */

export interface SeedCorner {
  /** Lap fraction of the corner's apex, from the start/finish line. */
  pct: number;
  /** Or, for a long corner with more than one apex, the stretch it covers. */
  span?: [number, number];
  dir: "left" | "right" | null;
  /** Official turn number, e.g. "7" or "10a". Drawn as T7 / T10a. */
  num?: string;
  /** Name for sentences. Absent with a number, it reads "Turn 7". */
  name?: string;
}

export interface SeedTrack {
  /** Lower-case track names as iRacing writes them (sessions.track_name). */
  names: string[];
  /** Lap length in metres, measured off the laps the seed was built from. A
   *  session whose lap is more than 3% longer or shorter is another layout. */
  lengthM: number;
  corners: SeedCorner[];
  sources: string[];
}

export const SEEDS: SeedTrack[] = [
  {
    names: ["autodromo del mugello", "mugello", "mugello circuit"],
    lengthM: 5200,
    corners: [
      { pct: 0.142, dir: "right", num: "1", name: "San Donato" },
      { pct: 0.182, dir: "left", num: "2", name: "Luco" },
      { pct: 0.207, dir: "right", num: "3", name: "Poggio Secco" },
      { pct: 0.286, dir: "left", num: "4", name: "Materassi" },
      { pct: 0.304, dir: "right", num: "5", name: "Borgo San Lorenzo" },
      { pct: 0.373, dir: "right", num: "6", name: "Casanova" },
      { pct: 0.406, dir: "left", num: "7", name: "Savelli" },
      { pct: 0.462, dir: "right", num: "8", name: "Arrabbiata 1" },
      { pct: 0.512, dir: "right", num: "9", name: "Arrabbiata 2" },
      { pct: 0.584, dir: "right", num: "10", name: "Scarperia" },
      { pct: 0.604, dir: "left", num: "11", name: "Palagio" },
      { pct: 0.694, dir: "right", num: "12", name: "Correntaio" },
      { pct: 0.74, dir: "left", num: "13", name: "Biondetti 1" },
      { pct: 0.76, dir: "right", num: "14", name: "Biondetti 2" },
      { pct: 0.861, dir: "left", num: "15", name: "Bucine" },
    ],
    sources: [
      "https://sport.sky.it/motogp/gp-mugello-curve-nomi",
      "https://www.racefans.net/?p=430721",
      "https://en.wikipedia.org/wiki/Mugello_Circuit",
    ],
  },
  {
    names: ["road america"],
    lengthM: 6437,
    corners: [
      { pct: 0.098, dir: "right", num: "1" },
      { pct: 0.172, dir: "right", num: "3" },
      { pct: 0.359, dir: "left", num: "5" },
      { pct: 0.405, dir: "left", num: "6" },
      { pct: 0.438, dir: "right", num: "7" },
      { pct: 0.505, dir: "left", num: "8" },
      { pct: 0.562, span: [0.53, 0.67], dir: "right", num: "9", name: "Carousel" },
      { pct: 0.75, span: [0.712, 0.768], dir: "left", num: "11", name: "Kink" },
      { pct: 0.792, dir: "right", num: "12", name: "Canada Corner" },
      { pct: 0.839, dir: "left", num: "13" },
      { pct: 0.892, dir: "right", num: "14" },
    ],
    sources: [
      "https://www.roadamerica.com/sites/main/files/file-attachments/road_america_track_notes_2025.pdf",
      "https://www.nascar.com/news-media/2021/07/01/road-america-turn-by-turn-analysis/",
    ],
  },
  {
    names: ["road atlanta"],
    lengthM: 4064,
    corners: [
      // The slowest point of T1 moves with the lap: 0.1045 on session 32's
      // best, 0.1085 on session 43's (2026-12-15), so the span opens at 0.095.
      { pct: 0.122, span: [0.095, 0.14], dir: "right", num: "1" },
      { pct: 0.181, dir: "left", num: "2" },
      { pct: 0.205, dir: "right", num: "3" },
      { pct: 0.224, dir: "left", num: "4" },
      { pct: 0.285, dir: "right", num: "5" },
      { pct: 0.344, dir: "left", num: "6" },
      { pct: 0.524, dir: "right", num: "7" },
      { pct: 0.86, dir: "left", num: "10a" },
      { pct: 0.875, dir: "right", num: "10b" },
      { pct: 0.965, span: [0.94, 0.999], dir: "right", num: "12" },
    ],
    sources: [
      "https://en.wikipedia.org/wiki/Road_Atlanta",
      "https://www.iracing.com/?p=8876",
      "https://blayze.io/blog/car-racing/the-top-3-mistakes-at-road-atlanta",
    ],
  },
  {
    names: ["virginia international raceway", "virginia international raceway full course"],
    lengthM: 5241,
    corners: [
      { pct: 0.385, span: [0.345, 0.425], dir: null, name: "Climbing Esses" },
      { pct: 0.457, dir: "left", name: "South Bend" },
      { pct: 0.534, dir: "right", name: "Oak Tree" },
      { pct: 0.863, dir: "right", name: "Hog Pen" },
    ],
    sources: [
      "https://en.wikipedia.org/wiki/Virginia_International_Raceway",
      "https://blayze.io/blog/car-racing/vir-mazda-mx5-track-guide",
    ],
  },
];
