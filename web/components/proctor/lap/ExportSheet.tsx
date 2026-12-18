"use client";

/* Export to send (2026-12-18). The lap pair as one printable page — the gap
 * and where it went, the report card's lines, every corner's numbers, the
 * session's sector times and the car setup — to save as a PDF from the
 * browser's print dialog, and the corners and sectors as CSV files.
 *
 * Every figure is one the screens already show (card.ts, sectors.ts,
 * setup.ts): this sheet arranges, it does not measure. It is printed on
 * white, whatever the app's theme, and nothing else on the page prints with
 * it (globals.css, @media print). */

import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { Download, Printer, X } from "lucide-react";

import { PILLAR_LABEL } from "@/components/proctor/lap/ReportCard";
import type { Card } from "@/lib/proctor/card";
import { data } from "@/lib/proctor/data-source";
import { cornerExport, cornersCsv, exportFileName, sectorsCsv } from "@/lib/proctor/export";
import { fmtDelta, fmtLap, trackLabel } from "@/lib/proctor/format";
import { sectorSplit, sectorTable, fmtSector } from "@/lib/proctor/sectors";
import { bySection, compareSetups, readSetup, type SetupBefore } from "@/lib/proctor/setup";
import { useProctor } from "@/lib/proctor/store";
import type { Trace } from "@/lib/proctor/types";

import { beforeLabel } from "./SetupSheet";

const m = (v: number | null) => (v == null || !Number.isFinite(v) ? "—" : v < 0 ? `${Math.round(-v)} before line` : `${Math.round(v)}`);
const k = (v: number) => (Number.isFinite(v) ? String(Math.round(v)) : "—");

function download(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: "text/csv;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export default function ExportSheet({
  card,
  a,
  b,
  nameA,
  nameB,
  onClose,
}: {
  card: Card;
  a: Trace;
  b: Trace;
  nameA: string;
  nameB: string;
  onClose: () => void;
}) {
  const { bundle } = useProctor();
  const [before, setBefore] = useState<SetupBefore | null | undefined>(undefined);
  const sessionId = bundle ? String(bundle.session.id) : null;
  const reference = bundle?.session.role === "reference";

  useEffect(() => {
    if (!sessionId || reference) return;
    let live = true;
    data.loadSetupBefore(sessionId).then(
      (r) => live && setBefore(r.before),
      () => live && setBefore(null),
    );
    return () => {
      live = false;
    };
  }, [sessionId, reference]);

  // Esc closes the sheet and nothing else: caught before the Lap screen's own
  // keys (which would let go of a focused corner) and marked as handled.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      onClose();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose]);

  const corners = useMemo(() => cornerExport(card), [card]);
  const sectors = useMemo(
    () => (bundle ? sectorTable(bundle.laps, bundle.traces, sectorSplit(bundle.metrics.sectors)) : null),
    [bundle],
  );
  const setup = useMemo(() => readSetup(bundle?.metrics.car_setup), [bundle]);
  const setupRows = useMemo(() => {
    if (!setup.available) return [];
    const then = before ? readSetup(before.payload) : null;
    return compareSetups(setup.items, then && then.available ? then.items : null);
  }, [setup, before]);

  if (!bundle || typeof document === "undefined") return null;
  const s = bundle.session;
  const compared = setupRows.some((r) => r.before != null);
  const changed = setupRows.filter((r) => r.changed);
  const costly = [...corners].sort((p, q) => q.total - p.total).slice(0, 3).filter((c) => c.total > 0.0005);
  const file = (what: string) =>
    exportFileName({ track: s.track_name, recordedAt: s.recorded_at, lapA: nameA, lapB: card.lapB, what, ext: "csv" });
  const split = card.split;

  return createPortal(
    <div className="export-print" role="dialog" aria-modal="true" aria-label="Export">
      <div className="export-bar">
        <strong style={{ fontWeight: 600 }}>Export</strong>
        <span className="export-hint">Save as PDF from the print dialog; the CSV files open in any spreadsheet.</span>
        <button type="button" className="pk export-btn" onClick={() => window.print()}>
          <Printer size={14} /> Save as PDF
        </button>
        <button type="button" className="pk export-btn" onClick={() => download(file("corners"), cornersCsv(corners))}>
          <Download size={14} /> Corners CSV
        </button>
        {sectors && (
          <button type="button" className="pk export-btn" onClick={() => download(file("sectors"), sectorsCsv(sectors))}>
            <Download size={14} /> Sectors CSV
          </button>
        )}
        <button type="button" className="pk export-btn" aria-label="Close" onClick={onClose}>
          <X size={14} />
        </button>
      </div>

      <article className="export-sheet">
        <header>
          <h1>{trackLabel(s)}</h1>
          <p className="ex-sub">
            {[s.car_name, s.session_type, s.recorded_at ? new Date(s.recorded_at).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : null]
              .filter(Boolean)
              .join(" · ")}
          </p>
          <p className="ex-lead">
            Lap {card.lapB} ({fmtLap(b.lap_time_s)}) against {nameA} ({fmtLap(a.lap_time_s)}):{" "}
            <strong>
              {Math.abs(card.lapDelta) < 0.0005
                ? "level"
                : `${Math.abs(card.lapDelta).toFixed(3)} s ${card.lapDelta > 0 ? "slower" : "quicker"}`}
            </strong>
            .
          </p>
          <p className="ex-small">
            Where the gap built: braking {fmtDelta(split.braking)} s · middle of the corners {fmtDelta(split.mid)} s ·
            exits {fmtDelta(split.exit)} s · straights {fmtDelta(split.straights)} s. Positive is lap {card.lapB} losing time
            to {nameA}.
          </p>
        </header>

        <section>
          <h2>Report card</h2>
          <table className="ex-table">
            <tbody>
              {card.lines.map((l) => (
                <tr key={l.pillar}>
                  <th scope="row">{PILLAR_LABEL[l.pillar]}</th>
                  <td className="ex-grade">{l.grade ?? ""}</td>
                  <td>{l.say ?? l.missing ?? "—"}</td>
                  <td className="ex-num">
                    {l.mark.value}
                    {l.mark.sub ? ` ${l.mark.sub}` : ""}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {card.gradesMissing ? <p className="ex-small">No grades: {card.gradesMissing}</p> : (
            <p className="ex-small">A grade ranks a lap among this session&apos;s clean laps: quickest fifth A … slowest fifth F.</p>
          )}
          {costly.length > 0 && (
            <p className="ex-small">
              Most time went at {costly.map((c) => `${c.corner} (${fmtDelta(c.total, 2)} s)`).join(", ")}.
            </p>
          )}
        </section>

        <section>
          <h2>Corner by corner</h2>
          <table className="ex-table ex-corners">
            <thead>
              <tr>
                <th rowSpan={2}>Corner</th>
                <th rowSpan={2} className="ex-num">B vs A, s</th>
                <th colSpan={2}>Brakes on, m</th>
                <th colSpan={2}>Slowest, km/h</th>
                <th colSpan={2}>Throttle on, m</th>
                <th colSpan={2}>Exit, km/h</th>
              </tr>
              <tr>
                {Array.from({ length: 4 }, (_, i) => (
                  <ExAB key={i} />
                ))}
              </tr>
            </thead>
            <tbody>
              {corners.map((c) => (
                <tr key={c.corner}>
                  <th scope="row">{c.corner}</th>
                  <td className="ex-num">{fmtDelta(c.total, 3)}</td>
                  <td className="ex-num">{c.brakeA != null || c.brakeB != null ? m(c.brakeA) : m(c.liftA)}</td>
                  <td className="ex-num">{c.brakeA != null || c.brakeB != null ? m(c.brakeB) : m(c.liftB)}</td>
                  <td className="ex-num">{k(c.slowA)}</td>
                  <td className="ex-num">{k(c.slowB)}</td>
                  <td className="ex-num">{m(c.pickupA)}</td>
                  <td className="ex-num">{m(c.pickupB)}</td>
                  <td className="ex-num">{k(c.exitA)}</td>
                  <td className="ex-num">{k(c.exitB)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="ex-small">
            A is {nameA}, B is {nameB}. Distances are metres from the start/finish line; a corner taken without braking
            shows where each lap lifted. The corners CSV has every reading, by phase.
          </p>
        </section>

        {sectors && (
          <section>
            <h2>Sectors</h2>
            <table className="ex-table">
              <thead>
                <tr>
                  <th>Lap</th>
                  {sectors.split.starts.map((_, i) => (
                    <th key={i} className="ex-num">
                      {sectors.split.source === "thirds" ? `Third ${i + 1}` : `S${i + 1}`}
                    </th>
                  ))}
                  <th className="ex-num">Lap time</th>
                </tr>
              </thead>
              <tbody>
                {sectors.rows
                  .filter((r) => r.sectors)
                  .map((r) => (
                    <tr key={r.lap} className={r.usable ? undefined : "ex-dim"}>
                      <th scope="row">
                        {r.lap}
                        {r.usable ? "" : " (flagged)"}
                      </th>
                      {r.sectors!.map((v, i) => (
                        <td key={i} className={r.usable && v === sectors.best[i] ? "ex-num ex-best" : "ex-num"}>
                          {fmtSector(v)}
                        </td>
                      ))}
                      <td className="ex-num">{fmtLap(r.lapTime)}</td>
                    </tr>
                  ))}
                <tr className="ex-foot">
                  <th scope="row">Best clean</th>
                  {sectors.best.map((v, i) => (
                    <td key={i} className="ex-num">
                      {v != null ? fmtSector(v) : "—"}
                    </td>
                  ))}
                  <td className="ex-num">{sectors.addedUp != null ? fmtLap(sectors.addedUp) : "—"}</td>
                </tr>
              </tbody>
            </table>
            <p className="ex-small">
              {sectors.split.source === "iracing"
                ? "iRacing's sectors for this track, each timed off the lap's own clock. "
                : "Thirds of the lap by distance, not iRacing's sectors: this session was read before Proctor kept them. "}
              The last row is the best clean time in each sector and those added up, a sum of your own times rather
              than a lap you drove.
            </p>
          </section>
        )}

        <section>
          <h2>Car setup</h2>
          {!setup.available ? (
            <p className="ex-small">{setup.reason}</p>
          ) : (
            <>
              <p className="ex-small">
                {setup.name ?? "Setup"}
                {setup.modified ? " (changed from the saved file)" : ""}.{" "}
                {compared && before
                  ? changed.length
                    ? `${changed.length} setting${changed.length === 1 ? "" : "s"} changed since your last session in this car (${beforeLabel(before, s.track_name)}); only those are listed.`
                    : `No setting changed since your last session in this car (${beforeLabel(before, s.track_name)}); the whole setup is listed.`
                  : "No earlier session in this car carries a setup; the whole setup is listed."}{" "}
                {setup.caveat}
              </p>
              <table className="ex-table">
                <thead>
                  <tr>
                    <th>Setting</th>
                    <th>This session</th>
                    {compared && <th>Last time</th>}
                  </tr>
                </thead>
                <tbody>
                  {bySection(changed.length ? changed : setupRows).flatMap((g) => [
                    <tr key={`s-${g.section}`} className="ex-section">
                      <th colSpan={compared ? 3 : 2}>{g.section || "Setup"}</th>
                    </tr>,
                    ...g.rows.map((r) => (
                      <tr key={r.path.join("/")}>
                        <th scope="row">{r.name}</th>
                        <td>{r.now ?? "not in this setup"}</td>
                        {compared && <td>{r.before ?? "not in that setup"}</td>}
                      </tr>
                    )),
                  ])}
                </tbody>
              </table>
            </>
          )}
        </section>

        <footer className="ex-small">
          Proctor · observations, not advice · made{" "}
          {new Date().toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })}
        </footer>
      </article>
    </div>,
    document.body,
  );
}

function ExAB() {
  return (
    <>
      <th className="ex-num">A</th>
      <th className="ex-num">B</th>
    </>
  );
}
