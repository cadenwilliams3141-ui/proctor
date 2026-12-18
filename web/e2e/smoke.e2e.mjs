/* The browser smoke test: every screen, every Lap panel, every session shape,
 * in a real browser on the production build, reading real routes.
 *
 * WHY. Unit tests check the arithmetic and the build checks the types; neither
 * opens a page. Twice a screen has shipped green and broken (a hardcoded
 * measurement, a spinner that never resolved), found only by looking at the
 * pixels. This looks, on every push, and fails on:
 *   - an uncaught page error or a console error;
 *   - an API route answering 5xx;
 *   - a "Reading…" that never resolves once the page has settled;
 *   - a Lap panel with nothing in it, or one whose content scrolls sideways;
 *   - an address that does not follow the screen and laps (a third test);
 * and, on two phones and a tablet:
 *   - the page scrolling sideways, a panel past the right edge, or anything
 *     past it with no sideways-scrolling box to bring it back;
 *   - a panel that cannot be scrolled to;
 *   - text printed over other text;
 *   - layout buttons cut off, or a top-bar line holding the watch button alone.
 *
 * HOW. `next start` serves the built app. The browser's /api/* requests are
 * answered here, in-process, by the app's own route handlers reading a Postgres
 * that render-service/tools/make_fixture_session.py filled through the real
 * ingest path (five sessions: healthy, thin, none complete, every complete lap
 * flagged, and a newer healthy one with a session before it). So the bundles are the ones the app would
 * serve; only the database driver differs (e2e/pg-shim.mjs). The ingest
 * service is stubbed: the rig has sent nothing.
 *
 * Env: SMOKE_DATABASE_URL (required), SMOKE_BASE (default http://127.0.0.1:3210),
 *      SMOKE_SHOTS (a folder: a screenshot per step, for looking at failures). */

import fs from "node:fs";
import path from "node:path";

import { chromium, devices } from "playwright";
import { afterAll, beforeAll, expect, test } from "vitest";

import * as against from "@/app/api/session/[id]/against/route";
import * as cornerNames from "@/app/api/corner-names/route";
import * as data from "@/app/api/session/[id]/data/route";
import * as history from "@/app/api/session/[id]/history/route";
import * as progress from "@/app/api/session/[id]/progress/route";
import * as setup from "@/app/api/session/[id]/setup/route";
import * as ingest from "@/app/api/ingest/route";
import * as ingestUrl from "@/app/api/ingest-url/route";
import * as references from "@/app/api/references/route";
import * as sessions from "@/app/api/sessions/route";
import * as traces from "@/app/api/session/[id]/traces/route";
import { LAP_TABS } from "@/lib/proctor/screens";
import { ACCENT_IDS, ACCENTS, THEME_IDS, THEMES } from "@/lib/proctor/theme";
import { PANEL_IDS, PANELS, PRESETS } from "@/lib/proctor/workspace";

import { scanContrast } from "./contrast.mjs";
import { end, sql } from "./pg-shim.mjs";

/** The pages after the overview: the five pillars, then Analysis. */
const LAP_PAGES_SEEN = [...LAP_TABS, "analysis"];

const BASE = process.env.SMOKE_BASE ?? "http://127.0.0.1:3210";
const INGEST = "http://ingest.smoke.invalid";
const SHOTS = process.env.SMOKE_SHOTS ?? null;
// Read per request by the ingest-url route: the stint watcher then asks the stub.
process.env.PROCTOR_INGEST_URL = `${INGEST}/ingest`;

const ROUTES = [
  [/^\/api\/sessions$/, sessions],
  [/^\/api\/ingest$/, ingest],
  [/^\/api\/ingest-url$/, ingestUrl],
  [/^\/api\/corner-names$/, cornerNames],
  [/^\/api\/references$/, references],
  [/^\/api\/session\/([^/]+)\/data$/, data],
  [/^\/api\/session\/([^/]+)\/traces$/, traces],
  [/^\/api\/session\/([^/]+)\/against$/, against],
  [/^\/api\/session\/([^/]+)\/history$/, history],
  [/^\/api\/session\/([^/]+)\/progress$/, progress],
  [/^\/api\/session\/([^/]+)\/setup$/, setup],
];

/** Everything wrong, each with the step it happened in. */
const problems = [];
let step = "start";
let browser;
let page;
let shot = 0;

async function answer(route) {
  const req = route.request();
  const url = new URL(req.url());
  for (const [re, mod] of ROUTES) {
    const m = url.pathname.match(re);
    if (!m) continue;
    const handler = mod[req.method()];
    if (!handler) return route.fulfill({ status: 405, body: "" });
    const body = ["GET", "HEAD"].includes(req.method()) ? undefined : req.postDataBuffer();
    const res = await handler(new Request(url, { method: req.method(), headers: req.headers(), body }), {
      params: Promise.resolve(m[1] ? { id: decodeURIComponent(m[1]) } : {}),
    });
    const bytes = Buffer.from(await res.arrayBuffer());
    if (res.status >= 500) {
      problems.push(`[${step}] ${req.method()} ${url.pathname}${url.search} answered ${res.status}: ${bytes.toString().slice(0, 300)}`);
    }
    return route.fulfill({ status: res.status, headers: Object.fromEntries(res.headers), body: bytes });
  }
  problems.push(`[${step}] no route handles ${req.method()} ${url.pathname}`);
  return route.fulfill({ status: 404, contentType: "application/json", body: "{}" });
}

/** The ingest service, asleep to nothing: no rig, no files. */
function ingestStub(route) {
  const { pathname } = new URL(route.request().url());
  const body = pathname === "/activity" ? { rig_seen_s_ago: null, ingests: [] } : {};
  return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
}

/** Wait for the network to go quiet and every "Reading…" to resolve. */
async function settle() {
  await page.waitForLoadState("networkidle").catch(() => {});
  const deadline = Date.now() + 15_000;
  for (;;) {
    await page.waitForTimeout(400);
    const stuck = await readingLines();
    if (stuck.length === 0) return;
    if (Date.now() > deadline) {
      problems.push(`[${step}] still reading after 15 s: ${stuck.join(" | ")}`);
      return;
    }
  }
}

async function readingLines() {
  const text = await page.evaluate(() => document.body.innerText);
  return text.split("\n").filter((l) => /Reading[^\n]{0,80}…/.test(l));
}

/** Settle, then look: every Lap panel on screen has something in it. */
async function check(label) {
  step = label;
  await settle();
  const empty = await page.$$eval(".ws-panel", (panels) =>
    panels
      .filter((p) => {
        const body = p.querySelector(".ws-body");
        // A panel shut to its header on a phone draws nothing, by design.
        if (!body) return p.getAttribute("data-open") !== "false";
        return body.innerText.trim().length === 0 && !body.querySelector("svg, canvas");
      })
      .map((p) => p.getAttribute("data-panel")),
  );
  for (const id of empty) problems.push(`[${label}] panel "${id}" is empty`);
  // A panel's content scrolling sideways hides what is past its edge: nobody
  // scrolls a chart's key sideways to find the second lap's colour
  // (2026-12-17, the Line tab's key at 906 px). Boxes built to scroll sideways
  // (.scrollpane-x, the wide tables) are left out.
  // Screens without panels (Sessions, Rig, Anatomy) are looked at whole.
  const sideways = await page.evaluate(() => {
    const panels = [...document.querySelectorAll(".ws-panel")];
    const roots = panels.length ? panels : [...document.querySelectorAll("main")];
    return roots.flatMap((p) =>
      [p, ...p.querySelectorAll("*")]
        .filter((a) => {
          if (a.closest(".scrollpane-x")) return false;
          const ox = getComputedStyle(a).overflowX;
          return /(auto|scroll)/.test(ox) && a.clientWidth > 0 && a.scrollWidth > a.clientWidth + 2;
        })
        .map((a) => {
          const where = p.getAttribute("data-panel") ? `panel "${p.getAttribute("data-panel")}"` : "the screen";
          const cls = typeof a.className === "string" && a.className ? ` (.${a.className.split(" ")[0]})` : "";
          return `${where} scrolls sideways${cls} (${a.scrollWidth} px in ${a.clientWidth})`;
        }),
    );
  });
  for (const s of sideways) problems.push(`[${label}] ${s}`);
  // Every piece of text on screen at WCAG contrast or better, in whichever
  // look is on (2026-12-18): a label too faint to read is a label not there.
  await legible(label);
  if (SHOTS) {
    shot += 1;
    const name = `${String(shot).padStart(2, "0")}-${label.replace(/[^a-z0-9]+/gi, "-").toLowerCase()}.png`;
    await page.screenshot({ path: path.join(SHOTS, name) });
  }
}

/** Text on screen under WCAG contrast (e2e/contrast.mjs), each once. */
async function legible(label) {
  // Let fade-ins finish first: text halfway through one is faint on purpose.
  await page.evaluate(() =>
    Promise.race([
      Promise.all(
        document
          .getAnimations()
          .filter((a) => a.effect?.getComputedTiming().iterations !== Infinity)
          .map((a) => a.finished.catch(() => {})),
      ),
      new Promise((r) => setTimeout(r, 3000)),
    ]),
  );
  const { bad } = await page.evaluate(scanContrast);
  const seen = new Set();
  for (const b of bad) {
    const k = `${b.text}|${b.fg}|${b.bg}`;
    if (seen.has(k)) continue;
    seen.add(k);
    problems.push(`[${label}] "${b.text}" is ${b.ratio}:1, under ${b.need}:1 (${b.fg} on ${b.bg}, ${b.px}px, ${b.where})`);
  }
}

/** Open every panel a phone has shut to its header. */
async function unfold() {
  const shut = page.locator('.ws-fold[aria-expanded="false"]');
  for (let k = 0; k < 12 && (await shut.count()); k++) await shut.first().click();
}

const rail = (label) => page.getByRole("navigation", { name: "Screens" }).getByRole("button", { name: label, exact: true });
/** The Lap screen's page bar (2026-12-18): Overview, then a page per pillar. */
const pageTab = (name) => page.getByRole("tablist", { name: "Pages" }).getByRole("tab", { name: new RegExp(name, "i") });

/** A pillar's page shows its traces: an SVG with lines in it, not a blank. */
async function tracesDrawn(label) {
  const lines = await page.locator('svg[aria-label="Traces against distance"] path').count();
  if (lines === 0) problems.push(`[${label}] the page drew no traces`);
}

/** The Analysis page draws its map: the road and coloured runs over it, and
 *  the channel against distance under it. */
async function analysisDrawn(label, { flag = false } = {}) {
  // A yes/no channel that is never yes leaves the bare road and empty lanes,
  // and the legend says "not once"; a scale always colours the road.
  const paths = await page.locator("svg.an-map path").count();
  if (paths < (flag ? 1 : 2)) problems.push(`[${label}] the analysis map drew ${paths} paths`);
  const strip = page.locator("svg.an-strip");
  if ((await strip.count()) === 0) problems.push(`[${label}] no analysis strip`);
  else if (!flag && (await strip.locator("path").count()) === 0) problems.push(`[${label}] the analysis strip drew nothing`);
  if (flag && paths < 2 && !/not once/.test(await page.locator(".an-legend").innerText()))
    problems.push(`[${label}] a flag drew nothing and the legend did not say so`);
}

beforeAll(async () => {
  if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
  const [{ n }] = await sql`SELECT count(*)::int AS n FROM sessions`;
  if (n < 5) throw new Error(`the smoke database has ${n} sessions; run render-service/tools/make_fixture_session.py first`);
  browser = await chromium.launch();
});

/** A fresh browser context at `options` (a viewport or a device), with the
 *  routes answered and every problem recorded; `page` is its page. `firstVisit`
 *  leaves out the cookie that says the rig setup has been through. */
async function openPage(options, { firstVisit = false } = {}) {
  const context = await browser.newContext(options);
  if (!firstVisit) await context.addCookies([{ name: "proctor-setup", value: "done", url: BASE }]);
  await context.route(`${BASE}/api/**`, answer);
  await context.route(`${INGEST}/**`, ingestStub);
  page = await context.newPage();
  page.on("pageerror", (e) => problems.push(`[${step}] page error: ${e.message}`));
  page.on("console", (m) => m.type() === "error" && problems.push(`[${step}] console error: ${m.text()}`));
  page.on("request", (r) => {
    const host = new URL(r.url()).host;
    if (host !== new URL(BASE).host && host !== new URL(INGEST).host && !r.url().startsWith("data:")) {
      problems.push(`[${step}] asked another host: ${r.url()}`);
    }
  });
  await page.goto(`${BASE}/`, { waitUntil: "networkidle" });
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: "networkidle" });
}

afterAll(async () => {
  await browser?.close();
  await end();
});

async function run(fn) {
  problems.length = 0;
  let failure = null;
  try {
    await fn();
  } catch (e) {
    failure = e;
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, "failure.png") }).catch(() => {});
    // A page left open after a failure keeps its 3D views drawing, and every
    // page shares the one software GPU: on 2026-12-18 one stuck page timed out
    // the three tests after it. Close it so a failure stays one failure.
    await page?.context().close().catch(() => {});
  }
  // A step that could not run (a button that never appeared) usually has its
  // cause among the problems seen before it: report both.
  const seen = problems.length ? problems.join("\n") : "none";
  if (failure) throw new Error(`stopped at "${step}": ${failure.message}\n\nProblems seen before it:\n${seen}`);
  expect(problems, seen).toEqual([]);
}

test("every screen, panel and session shape renders without errors", () => run(walk));

test("at a phone's width and a tablet's, everything fits and can be reached", () => run(narrow));

test("the address follows the screen and laps: back undoes a screen, a link opens its laps", () => run(address));

test("every theme and accent keeps text legible, and the choice is kept", () => run(looks));

/** The walk: the newest session through every layout, panel and tab, then each
 *  session from the list, then the other screens. */
async function walk() {
  step = "open";
  await openPage({ viewport: { width: 1440, height: 1000 } });
  await check("lap, newest session");

  // Each preset, then every panel at once.
  const presets = page.getByRole("group", { name: "Layout" });
  for (const { label } of Object.values(PRESETS)) {
    step = `choosing ${label}`;
    await presets.getByRole("button", { name: label, exact: true }).click();
    await check(`preset ${label}`);
  }
  step = "opening every panel";
  await page.getByRole("button", { name: "Panels" }).first().click();
  const menu = page.getByRole("dialog", { name: "Panels" });
  // The menu lists PANEL_IDS in order, one checkbox each.
  const boxes = menu.locator('input[type="checkbox"]');
  expect(await boxes.count()).toBe(PANEL_IDS.length);
  for (const [k, id] of PANEL_IDS.entries()) {
    const box = boxes.nth(k);
    expect(await box.locator("xpath=..").innerText()).toContain(PANELS[id].title);
    if (!(await box.isChecked())) await box.check();
  }
  await page.keyboard.press("Escape");
  await check("every panel open");
  const open = await page.$$eval(".ws-panel", (ps) => ps.map((p) => p.getAttribute("data-panel")));
  expect(open.sort()).toEqual([...PANEL_IDS].sort());

  // The Car setup panel (2026-12-18): the newest session's setup beside the
  // one before it in the same car, the two settings the fixture changed marked.
  step = "car setup: what changed";
  const setupPanel = page.locator('section[aria-label="Car setup"]');
  try {
    await setupPanel.getByText(/2 settings changed since your last session in this car/).waitFor({ timeout: 8000 });
    const marked = await setupPanel.locator("[data-changed]").count();
    if (marked !== 2) problems.push(`[${step}] ${marked} settings marked changed, not 2`);
  } catch {
    problems.push(`[${step}] the panel did not say what changed: ${(await setupPanel.innerText()).slice(0, 200)}`);
  }

  // Sectors in the Laps panel (2026-12-18): iRacing's three, read from the
  // file, the best clean time in each marked.
  step = "laps: sectors";
  const lapsPanel = page.locator('section[aria-label="Laps"]');
  await lapsPanel.getByRole("button", { name: "Sectors", exact: true }).click();
  await check("laps, sectors");
  const heads = (await lapsPanel.locator(".sec-head span").allInnerTexts()).filter(Boolean);
  if (heads.join(" ") !== "S1 S2 S3 Lap") problems.push(`[${step}] sector heads read "${heads.join(" ")}"`);
  const bests = await lapsPanel.locator(".sec-cell[data-best]").count();
  if (bests !== 3) problems.push(`[${step}] ${bests} best sectors marked, not 3`);
  await lapsPanel.getByRole("button", { name: "Lap", exact: true }).click();

  // Export to send (2026-12-18): the printable sheet, every section in it,
  // the setup changes, and the corners CSV.
  step = "export";
  await page.getByRole("button", { name: "Export", exact: true }).click();
  const sheet = page.getByRole("dialog", { name: "Export" });
  await sheet.waitFor();
  await check("export sheet");
  for (const h of ["Report card", "Corner by corner", "Sectors", "Car setup"]) {
    if ((await sheet.getByRole("heading", { name: h, exact: true }).count()) === 0) problems.push(`[${step}] no "${h}" section`);
  }
  try {
    await sheet.getByText(/2 settings changed since your last session in this car/).waitFor({ timeout: 8000 });
  } catch {
    problems.push(`[${step}] the sheet did not list the setup changes`);
  }
  const [csv] = await Promise.all([page.waitForEvent("download"), sheet.getByRole("button", { name: "Corners CSV" }).click()]);
  const text = fs.readFileSync(await csv.path(), "utf8");
  const lines = text.trim().split(/\r\n/);
  if (!lines[0].startsWith("Corner,Time B vs A (s),")) problems.push(`[${step}] CSV header reads "${lines[0].slice(0, 60)}"`);
  if (lines.length < 2) problems.push(`[${step}] CSV has no corners`);
  if (!/^proctor_.*_corners\.csv$/.test(csv.suggestedFilename())) problems.push(`[${step}] CSV named "${csv.suggestedFilename()}"`);
  await page.keyboard.press("Escape");
  if ((await sheet.count()) !== 0) problems.push(`[${step}] Esc did not close the sheet`);

  // The Corner by corner panel's five tabs.
  const pillars = page.locator('section[aria-label="Pillars"]');
  for (const tab of LAP_TABS) {
    step = `choosing tab ${tab}`;
    await pillars.getByRole("tab", { name: new RegExp(tab, "i") }).click();
    await check(`tab ${tab}`);
  }

  // Corner focus (2026-12-18): a corner picked on the card frames every panel
  // on it and the focus bar names it; ] steps to the next corner; Esc goes
  // back to the whole lap.
  const costly = page.getByRole("group", { name: "Corners that cost the most" }).getByRole("button");
  const focusSel = page.getByRole("combobox", { name: "Corner" });
  if ((await costly.count()) > 0) {
    step = "focusing the costliest corner";
    await costly.first().click();
    await check("a corner focused");
    const first = await focusSel.inputValue();
    if (first === "") problems.push(`[${step}] the focus bar did not follow the card`);
    step = "stepping to the next corner";
    await page.keyboard.press("]");
    await check("the next corner focused");
    const next = await focusSel.inputValue();
    if (next === "" || next === first) problems.push(`[${step}] ] did not move the focus (${first} -> ${next})`);
    step = "back to the whole lap";
    await page.keyboard.press("Escape");
    await settle();
    if ((await focusSel.inputValue()) !== "") problems.push(`[${step}] Esc did not go back to the whole lap`);
  }

  // Each pillar's page (2026-12-18).
  for (const tab of LAP_TABS) {
    step = `opening the ${tab} page`;
    await pageTab(tab).click();
    await check(`page ${tab}`);
    await tracesDrawn(`page ${tab}`);
  }
  // On one page: zoom to a corner, add every channel there is, drag across
  // the traces to zoom, and read the stretch on screen.
  step = "braking page: a corner";
  await pageTab("braking").click();
  const corner = page.getByRole("group", { name: "Corners" }).getByRole("button");
  if ((await corner.count()) > 0) await corner.first().click();
  await check("braking page, zoomed to a corner");
  // Every clean lap through that corner (2026-12-18): drawn under A and B,
  // with the quickest third read against the slowest.
  if ((await focusSel.inputValue()) !== "") {
    step = "braking page: every clean lap";
    const every = page.getByRole("button", { name: /^Every clean lap/ });
    if ((await every.count()) === 0) problems.push(`[${step}] no "Every clean lap" with a corner focused`);
    else {
      await every.click();
      await check("braking page, every clean lap");
      await tracesDrawn("braking page, every clean lap");
      const say = (await page.locator(".every-say").innerText().catch(() => "")).trim();
      if (!/^(Your quickest|No one reading|Thirds need)/.test(say)) problems.push(`[${step}] the reading says "${say.slice(0, 80)}"`);
      await every.click();
    }
  }
  step = "braking page: every channel";
  await page.getByRole("button", { name: /^Channels/ }).click();
  const chans = page.getByRole("dialog", { name: "Channels" }).locator('input[type="checkbox"]');
  for (let k = 0; k < (await chans.count()); k++) {
    const box = chans.nth(k);
    if ((await box.isEnabled()) && !(await box.isChecked())) await box.check();
  }
  await page.keyboard.press("Escape");
  await check("braking page, every channel");
  await tracesDrawn("braking page, every channel");
  step = "braking page: drag to zoom, then read the stretch";
  const whole = page.getByRole("button", { name: "Whole lap", exact: true });
  if ((await whole.count()) > 0) await whole.click();
  const box = await page.locator('svg[aria-label="Traces against distance"]').boundingBox();
  await page.mouse.move(box.x + box.width * 0.3, box.y + 60);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.45, box.y + 60, { steps: 5 });
  await page.mouse.up();
  await page.getByRole("button", { name: "Read this stretch" }).click();
  await check("braking page, a stretch read");
  // The Analysis page (2026-12-18): the map coloured by a channel, and the
  // driver's own math channels colouring it.
  step = "analysis page";
  await pageTab("analysis").click();
  await check("analysis page");
  await analysisDrawn("analysis page");
  const colourBy = page.getByRole("group", { name: "Colour the map by" }).getByRole("button");
  for (const label of ["Gear", "Brake pedal", "ABS", "Front slip", "Rear ride height"]) {
    step = `analysis page: coloured by ${label}`;
    await colourBy.filter({ hasText: new RegExp(`^${label}$`) }).click();
    await check(`analysis page, ${label}`);
  }
  // The newest fixture session carries the suspension channels: four damper
  // histograms and a ride-height row per clean lap.
  step = "analysis page: dampers and ride height";
  const dampers = await page.locator('section[aria-label="Suspension"] figure svg').count();
  if (dampers !== 4) problems.push(`[${step}] ${dampers} damper histograms, not 4`);
  if ((await page.getByRole("table", { name: "Ride height per lap" }).locator("tbody tr").count()) === 0)
    problems.push(`[${step}] no ride-height rows`);
  step = "analysis page: lap B on the map";
  await page.getByRole("group", { name: "Lap on the map" }).getByRole("button").nth(1).click();
  await check("analysis page, lap B");
  step = "analysis page: a formula that cannot be read";
  const side = page.getByRole("complementary", { name: "Your channels" });
  await side.getByLabel("Formula").fill("throttle <");
  await side.getByRole("button", { name: "Add" }).click();
  if ((await side.getByRole("alert").count()) === 0) problems.push(`[${step}] no message for a formula that cannot be read`);
  step = "analysis page: an example channel";
  await side.getByRole("button", { name: "+ Coasting" }).click();
  if ((await colourBy.filter({ hasText: /^Coasting$/ }).getAttribute("aria-pressed")) !== "true")
    problems.push(`[${step}] adding Coasting did not colour the map by it`);
  await check("analysis page, coloured by Coasting");
  await analysisDrawn("analysis page, Coasting", { flag: true });
  step = "analysis page: the channel is kept";
  await page.reload();
  await settle();
  if ((await page.getByRole("group", { name: "Colour the map by" }).getByRole("button", { name: "Coasting" }).count()) === 0)
    problems.push(`[${step}] Coasting was gone after a reload`);
  await check("analysis page, after a reload");
  step = "back to the overview";
  await pageTab("overview").click();
  await check("overview again");

  // Another lap as B: the first selectable row that is not already A or B.
  const rows = page.locator('section[aria-label="Laps"] button.lrow');
  if ((await rows.count()) > 2) {
    step = "choosing another lap as B";
    await rows.nth(2).click();
    await check("another lap as B");
  }

  // Every session, from the list: healthy, thin, none complete, all flagged, newest.
  const ids = (await sql`SELECT id FROM sessions ORDER BY recorded_at, id`).map((r) => String(r.id));
  for (const [k] of ids.entries()) {
    step = "going to Sessions";
    await rail("Sessions").click();
    await check("sessions");
    step = `opening session row ${k + 1}`;
    await page.locator("table.table tbody tr").nth(k).click();
    await check(`lap, session row ${k + 1} of ${ids.length}`);
    // The two pages with a view beside their traces, on every shape of
    // session that has pages at all (one with no complete lap has none).
    if ((await page.getByRole("tablist", { name: "Pages" }).count()) > 0) {
      for (const tab of ["line", "grip"]) {
        step = `session row ${k + 1}: the ${tab} page`;
        await pageTab(tab).click();
        await check(`${tab} page, session row ${k + 1}`);
      }
      await pageTab("overview").click();
    }
  }

  for (const s of ["Rig", "Anatomy"]) {
    step = `going to ${s}`;
    await rail(s).click();
    await check(s.toLowerCase());
  }

  // A rig described in full (2026-12-18): triples, a direct-drive base, a GT
  // rim with a display and three load-cell pedals. The 3D view draws them, and
  // the suggestions work out figures from them and from the open session.
  step = "a described rig on the Rig screen";
  await page.evaluate(() =>
    localStorage.setItem(
      "proctor-rig-layout",
      JSON.stringify({
        layout: "cockpit",
        screens: { desk: "single", stand: "single", cockpit: "triple" },
        parts: {
          monitors: "gigabyte-mo27q28g", wheelbase: "fanatec-cs-dd", rim: "fanatec-csl-gt3",
          pedals: "fanatec-podium-gt", shifter: null, handbrake: null, frame: null,
        },
      }),
    ),
  );
  // Straight to the Rig screen by its address: a reload lands on the screen
  // before it (Anatomy), and clicking away while its car is still loading
  // once stalled CI's software GPU past the click's 30 s.
  await page.goto(`${BASE}/?screen=rig`, { waitUntil: "networkidle" });
  await page.getByText("Worked out from your rig").waitFor({ timeout: 30_000 });
  for (const row of ["Field of view", "Side screens", "Pixels per frame", "Frame rate vs refresh"]) {
    const value = await page.locator(".rh-row", { hasText: row }).first().locator(".rh-value").innerText();
    if (!/\d/.test(value)) problems.push(`[${step}] "${row}" shows no figure (${value})`);
  }
  await check("rig, described");
  await page.context().close();
}

/** Two phones and a tablet: the newest session's Lap screen with its default
 *  panels and then every panel, and the other three screens, each checked
 *  for fit (fits) as well as for errors (check). */
async function narrow() {
  for (const [name, options] of [
    ["phone", devices["iPhone 13"]],
    ["small phone", devices["iPhone SE"]],
    ["tablet", { viewport: { width: 768, height: 1024 } }],
  ]) {
    step = `${name}: open`;
    await openPage(options);
    await check(`${name}: lap`);
    await fits(`${name}: lap`);

    // A phone opens on the first panel alone, the rest shut to their headers
    // (the quick look, 2026-12-18), and a header opens its panel.
    if (await page.locator(".ws-fold").count()) {
      step = `${name}: the quick look`;
      const open = await page.locator(".ws-fold").evaluateAll((bs) => bs.map((b) => b.getAttribute("aria-expanded")));
      if (open[0] !== "true" || open.slice(1).some((o) => o !== "false"))
        problems.push(`[${step}] did not open on the first panel alone (${open.join(", ")})`);
      await unfold();
      await check(`${name}: lap, every panel opened`);
      await fits(`${name}: lap, every panel opened`);
    }

    step = `${name}: opening every panel`;
    await page.getByRole("button", { name: "Panels" }).first().click();
    const menu = page.getByRole("dialog", { name: "Panels" });
    // A menu taller than the screen must scroll inside itself, or its last
    // items cannot be reached.
    const off = await menu.evaluate((m) => {
      const r = m.getBoundingClientRect();
      return r.top < -1 || r.bottom > window.innerHeight + 1 ? `${Math.round(r.top)}..${Math.round(r.bottom)}` : null;
    });
    if (off) problems.push(`[${step}] the Panels menu runs off the screen (${off} in ${options.viewport.height})`);
    const boxes = menu.locator('input[type="checkbox"]');
    for (let k = 0; k < (await boxes.count()); k++) {
      if (!(await boxes.nth(k).isChecked())) await boxes.nth(k).check();
    }
    await page.keyboard.press("Escape");
    await unfold();
    await check(`${name}: every panel`);
    await fits(`${name}: every panel`);

    // Each pillar tab at this width: a tab's two blocks side by side can
    // crush one to a word a line (the Grip tab's slip table, 2026-12-17).
    const pillars = page.locator('section[aria-label="Pillars"]');
    for (const tab of LAP_TABS) {
      step = `${name}: choosing tab ${tab}`;
      await pillars.getByRole("tab", { name: new RegExp(tab, "i") }).click();
      await check(`${name}: tab ${tab}`);
      await fits(`${name}: tab ${tab}`);
    }

    // Each pillar's page at this width: the Line and Grip pages put their
    // side view on top of the traces.
    for (const tab of LAP_TABS) {
      step = `${name}: the ${tab} page`;
      await pageTab(tab).click();
      await check(`${name}: page ${tab}`);
      await fits(`${name}: page ${tab}`);
      await tracesDrawn(`${name}: page ${tab}`);
    }
    step = `${name}: the analysis page`;
    await pageTab("analysis").click();
    await check(`${name}: page analysis`);
    await fits(`${name}: page analysis`);
    await analysisDrawn(`${name}: page analysis`);
    await pageTab("overview").click();

    for (const s of ["Sessions", "Rig", "Anatomy"]) {
      step = `${name}: going to ${s}`;
      await rail(s).click();
      await check(`${name}: ${s.toLowerCase()}`);
      await fits(`${name}: ${s.toLowerCase()}`);
    }
    await page.context().close();
  }
}

/** What a reader at this width cannot get at: a page that scrolls sideways, a
 *  panel past the right edge or out of scrolling reach, or text printed over
 *  other text. Each Lap panel is scrolled into view and looked at there,
 *  since what is clipped out of view cannot be seen to overlap. */
async function fits(label) {
  const found = await page.evaluate(() => {
    const out = [];
    const W = window.innerWidth;
    const H = window.innerHeight;
    const doc = document.documentElement.scrollWidth;
    if (doc > W + 1) out.push(`the page scrolls sideways (${doc} px wide in ${W})`);

    // Anything past the right edge that no sideways-scrolling box can bring
    // back. (A row in a box that scrolls sideways is reachable; one in a box
    // that clips is simply gone.) A chart counts as one box: what it clips
    // inside itself, a zoomed map say, is its own business.
    const reachable = (el) => {
      for (let a = el.parentElement; a && a !== document.body; a = a.parentElement) {
        const cs = getComputedStyle(a);
        if (/(auto|scroll)/.test(cs.overflowX) && a.scrollWidth > a.clientWidth + 1) return true;
        if (cs.overflowX === "hidden" || cs.overflowX === "clip") return false;
      }
      return false;
    };
    // Hidden or faded out (a 3D view's labels keep their place while out of
    // sight): not seen, so not cut off either.
    const shown = (el) => {
      if (getComputedStyle(el).visibility === "hidden") return false;
      for (let a = el; a && a !== document.body; a = a.parentElement) {
        if (Number(getComputedStyle(a).opacity) < 0.01) return false;
      }
      return true;
    };
    const past = [];
    for (const el of document.body.querySelectorAll("*")) {
      if (el.parentElement?.closest("svg")) continue;
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.height > 0 && r.right > W + 1.5 && !reachable(el) && shown(el)) {
        const cls = typeof el.className === "string" ? el.className : "";
        past.push(`<${el.tagName.toLowerCase()}${cls ? ` class="${cls.slice(0, 30)}"` : ""}> "${(el.textContent || "").trim().slice(0, 24)}" ends at ${Math.round(r.right)}`);
      }
    }
    if (past.length) out.push(`${past.length} element(s) past the right edge (${W} px) with no way to scroll to them: ${past.slice(0, 4).join("; ")}`);

    /** A text box cut down to what its element and that element's ancestors
     *  leave visible (an ellipsis clips at the element itself). */
    const visible = (el, r) => {
      let { left, top, right, bottom } = r;
      for (let a = el; a && a !== document.documentElement; a = a.parentElement) {
        const cs = getComputedStyle(a);
        if (cs.overflowX === "visible" && cs.overflowY === "visible") continue;
        const ar = a.getBoundingClientRect();
        left = Math.max(left, ar.left);
        top = Math.max(top, ar.top);
        right = Math.min(right, ar.right);
        bottom = Math.min(bottom, ar.bottom);
      }
      return { left, top, right, bottom, w: right - left, h: bottom - top };
    };

    /** Lines of HTML text under `root` printed over each other: two lines
     *  sharing more than a third of the smaller one. (SVG labels are a chart's
     *  business and are left out.) */
    const overlaps = (root, where) => {
      const lines = [];
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        const text = n.textContent.trim();
        const el = n.parentElement;
        if (!text || !el || el.closest("svg")) continue;
        const cs = getComputedStyle(el);
        if (cs.visibility === "hidden" || Number(cs.opacity) === 0) continue;
        const range = document.createRange();
        range.selectNodeContents(n);
        for (const r of range.getClientRects()) {
          const v = visible(el, r);
          if (v.w > 2 && v.h > 2) lines.push({ n, text: text.slice(0, 32), ...v });
        }
      }
      for (let i = 0; i < lines.length; i++) {
        for (let j = i + 1; j < lines.length; j++) {
          const a = lines[i];
          const b = lines[j];
          if (a.n === b.n) continue;
          const w = Math.min(a.right, b.right) - Math.max(a.left, b.left);
          const h = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
          if (w <= 0 || h <= 0) continue;
          if (w * h > Math.min(a.w * a.h, b.w * b.h) / 3) out.push(`${where}: "${a.text}" is printed over "${b.text}"`);
        }
      }
    };

    const bar = document.querySelector(".topbar");
    if (bar) {
      overlaps(bar, "top bar");
      // The layout buttons fit whole: a phone that has to scroll them
      // sideways to find the third one has lost it (2026-12-17).
      const seg = bar.querySelector('[role="group"][aria-label="Layout"]');
      if (seg && seg.scrollWidth > seg.clientWidth + 1) {
        out.push(`the layout buttons are cut off (${seg.scrollWidth} px of buttons in ${seg.clientWidth})`);
      }
      // A screen with nothing but the watch button to put beside its title
      // keeps it on the title's line, not on a line of its own.
      const title = bar.querySelector(".tb-title");
      const watch = bar.querySelector(".tb-watch");
      if (!seg && title && watch && watch.getBoundingClientRect().top >= title.getBoundingClientRect().bottom - 1) {
        out.push("the top bar spends a line on the watch button alone");
      }
    }
    const panels = [...document.querySelectorAll(".ws-panel")];
    for (const p of panels) {
      p.scrollIntoView({ behavior: "instant", block: "start" });
      const r = p.getBoundingClientRect();
      const id = p.getAttribute("data-panel");
      if (r.top >= H - 40 || r.bottom <= 0) out.push(`panel "${id}" cannot be scrolled into view`);
      if (r.right > W + 1) out.push(`panel "${id}" runs ${Math.round(r.right - W)} px past the right edge`);
      overlaps(p, `panel "${id}"`);
    }
    if (panels.length === 0) {
      const main = document.querySelector("main");
      if (main) overlaps(main, "screen");
    }
    return [...new Set(out)];
  });
  for (const f of found) problems.push(`[${label}] ${f}`);
}

/** The address bar (lib/proctor/address.ts): a plain visit keeps a plain
 *  address, the back button returns from another screen or page instead of
 *  leaving the app, and a link naming a session, two laps and a page opens
 *  there, through a reload too. */
async function address() {
  // A first visit opens on the laps (lib/setup.ts, 2026-12-18), and the Rig
  // screen invites the driver to describe their rig instead.
  step = "first visit: opens on the laps";
  await openPage({ viewport: { width: 1440, height: 1000 } }, { firstVisit: true });
  await settle();
  // The panels can mount a moment after the network goes quiet on a slow
  // runner (CI, 2026-12-18), so wait for one before deciding; a miss says
  // where the visit did land and leaves a picture.
  const opened = await page
    .locator(".ws-panel")
    .first()
    .waitFor({ timeout: 20_000 })
    .then(() => true, () => false);
  if (!opened) {
    const where = await page.evaluate(() => (document.querySelector("main")?.innerText ?? "").slice(0, 160).replace(/\s+/g, " "));
    problems.push(`[${step}] a first visit did not open on the Lap screen (${page.url()}: "${where}")`);
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, "first-visit.png") });
  }
  if (await page.getByRole("region", { name: "Setup" }).count()) problems.push(`[${step}] a first visit opened on the rig setup`);
  step = "first visit: the Rig screen invites the setup";
  await rail("Rig").click();
  await page.waitForURL(/screen=rig/);
  if ((await page.getByRole("region", { name: "Describe your rig" }).count()) === 0)
    problems.push(`[${step}] no invitation to describe the rig`);

  // A .ibt dropped on any screen is sent (to the stub), and Sessions opens so
  // the upload is in view (components/proctor/sessions/Uploads.tsx).
  step = "drop anywhere: a .ibt dropped on the Rig screen";
  await page.evaluate(() => {
    const dt = new DataTransfer();
    dt.items.add(new File([new Uint8Array(64)], "smoke drop 2026-12-18.ibt"));
    for (const type of ["dragenter", "dragover", "drop"])
      document.body.dispatchEvent(new DragEvent(type, { dataTransfer: dt, bubbles: true, cancelable: true }));
  });
  await page.waitForURL(/screen=sessions/, { timeout: 10_000 }).catch(() => problems.push(`[${step}] Sessions did not open`));
  const bar = page.getByRole("region", { name: "Add a session" });
  await bar.getByText("Sent.", { exact: false }).waitFor({ timeout: 10_000 }).catch(() => problems.push(`[${step}] the file was not sent`));
  if ((await bar.getByText("smoke drop 2026-12-18.ibt").count()) === 0) problems.push(`[${step}] the upload is not listed at the top`);
  await page.context().close();

  step = "address: open";
  await openPage({ viewport: { width: 1440, height: 1000 } });
  await settle();
  if (new URL(page.url()).search !== "") problems.push(`[${step}] a plain visit wrote "${new URL(page.url()).search}"`);

  step = "address: to Sessions and back";
  await rail("Sessions").click();
  await page.waitForURL(/screen=sessions/);
  await page.goBack();
  await page.waitForURL((u) => !u.search.includes("screen="));
  await check("address: back on the Lap screen");
  if ((await page.locator(".ws-panel").count()) === 0) problems.push(`[${step}] back did not return to the Lap screen`);

  // Two laps of a session with traces, other than the pair it opens on where
  // there are enough of them: the second and the last.
  const [s] = await sql`
    SELECT l.session_id::text AS id, array_agg(l.lap_number ORDER BY l.lap_number) AS laps
    FROM laps l WHERE EXISTS (SELECT 1 FROM lap_traces t WHERE t.lap_id = l.id)
    GROUP BY 1 HAVING count(*) >= 4 ORDER BY count(*) DESC, 1 LIMIT 1`;
  const a = s.laps[1];
  const b = s.laps[s.laps.length - 1];
  const slots = async () =>
    page.$$eval('section[aria-label="Laps"] button[data-slot]', (rows) =>
      Object.fromEntries(rows.map((r) => [r.getAttribute("data-slot"), Number(r.getAttribute("data-lap"))])),
    );
  for (const how of ["a link", "a reload"]) {
    step = `address: a page from ${how}`;
    if (how === "a link") await page.goto(`${BASE}/?session=${s.id}&a=${a}&b=${b}&page=grip`, { waitUntil: "networkidle" });
    else await page.reload({ waitUntil: "networkidle" });
    await check(`address: the Grip page from ${how}`);
    if ((await pageTab("grip").getAttribute("aria-selected")) !== "true")
      problems.push(`[${step}] asked for the Grip page, it is not the one open`);
  }
  step = "address: the 2 key opens the second page, and back returns from it";
  await page.keyboard.press("2");
  await page.waitForURL(/[?&]page=steering(&|$)/);
  await page.goBack();
  await page.waitForURL(/[?&]page=grip(&|$)/);
  step = "address: 0 is the overview, on the laps the link named";
  await page.keyboard.press("0");
  await page.waitForURL((u) => !u.search.includes("page="));
  await check("address: the overview");
  const got = await slots();
  if (got.A !== a || got.B !== b) problems.push(`[${step}] asked for laps ${a} and ${b}, opened on ${got.A} and ${got.B}`);
  step = "address: picking a lap writes it";
  const c = s.laps[2];
  await page.locator(`section[aria-label="Laps"] button[data-lap="${c}"]`).click();
  await page.waitForURL(new RegExp(`[?&][ab]=${c}(&|$)`));
  await page.context().close();
}

/** The Look button (2026-12-18): each theme with each accent, chosen from the
 *  top bar, every panel open, a page, and the picker itself: no text under
 *  WCAG contrast in any of them. Then a reload keeps the choice. */
async function looks() {
  step = "looks: open";
  await openPage({ viewport: { width: 1440, height: 1000 } });
  await page.getByRole("button", { name: "Panels" }).first().click();
  const boxes = page.getByRole("dialog", { name: "Panels" }).locator('input[type="checkbox"]');
  for (let k = 0; k < (await boxes.count()); k++) if (!(await boxes.nth(k).isChecked())) await boxes.nth(k).check();
  await page.keyboard.press("Escape");

  const open = page.getByRole("button", { name: "Look", exact: true });
  const picker = page.getByRole("dialog", { name: "Look" });
  let n = 0;
  for (const theme of THEME_IDS) {
    for (const accent of ACCENT_IDS) {
      const name = `${THEMES[theme].name} + ${ACCENTS[accent].name}`;
      step = `looks: choosing ${name}`;
      await open.click();
      await picker.getByRole("button", { name: THEMES[theme].name, exact: true }).click();
      await picker.getByRole("button", { name: ACCENTS[accent].name, exact: true }).click();
      const on = await page.evaluate(() => [document.documentElement.dataset.theme, document.documentElement.dataset.accent]);
      if (on.join("+") !== `${theme}+${accent}`) problems.push(`[${step}] the page says ${on.join("+")}`);
      await legible(`looks: the picker in ${name}`);
      await page.keyboard.press("Escape");
      await check(`looks: ${name}, every panel`);
      // One page per look, so the six pages are each seen in some look.
      const tab = LAP_PAGES_SEEN[n++ % LAP_PAGES_SEEN.length];
      await pageTab(tab).click();
      await check(`looks: ${name}, the ${tab} page`);
      await pageTab("overview").click();
    }
    // The screens without panels, once per theme.
    for (const s of ["Sessions", "Rig"]) {
      step = `looks: ${THEMES[theme].name}, ${s}`;
      await rail(s).click();
      await check(`looks: ${THEMES[theme].name}, ${s.toLowerCase()}`);
    }
    await rail("Lap").click();
  }

  step = "looks: kept after a reload";
  await page.reload({ waitUntil: "networkidle" });
  const kept = await page.evaluate(() => [document.documentElement.dataset.theme, document.documentElement.dataset.accent, localStorage.getItem("proctor.look")]);
  const last = `${THEME_IDS.at(-1)}+${ACCENT_IDS.at(-1)}`;
  if (`${kept[0]}+${kept[1]}` !== last) problems.push(`[${step}] reloaded as ${kept[0]}+${kept[1]}, not ${last} (stored ${kept[2]})`);
  await check("looks: after a reload");
  await page.context().close();
}
