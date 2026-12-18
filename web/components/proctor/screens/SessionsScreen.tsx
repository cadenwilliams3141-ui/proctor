"use client";

/* Sessions: the open session at a glance, every session, and a way to add one.
 *
 * Since the 2026-12 redesign this is where the old Report and Upload screens
 * went: the lap chart, best lap, spread and fuel sit at the top for the session
 * that is open, and adding a file by hand is a section at the foot rather than
 * a screen of its own. */

import { useEffect, useMemo, useState } from "react";
import { ArrowRight } from "lucide-react";

import Fine from "@/components/proctor/lap/Fine";
import AddSession from "@/components/proctor/sessions/AddSession";
import { AddBar } from "@/components/proctor/sessions/Uploads";
import LapChart from "@/components/proctor/sessions/LapChart";
import { CH, INK, dim } from "@/lib/proctor/channels";
import { data } from "@/lib/proctor/data-source";
import { fmtAgo, fmtDay, fmtLap, trackLabel } from "@/lib/proctor/format";
import { useProctor } from "@/lib/proctor/store";
import { isUsable, type IngestRow, type SessionRow } from "@/lib/proctor/types";

export default function SessionsScreen() {
  const { dispatch, bundle } = useProctor();
  const [sessions, setSessions] = useState<SessionRow[] | null>(null);
  const [ingest, setIngest] = useState<IngestRow[] | null>(null);

  useEffect(() => {
    data.listSessions().then(setSessions).catch(() => setSessions([]));
    data.listIngest().then(setIngest).catch(() => setIngest([]));
  }, []);

  // Which row the Lap screen is currently reading. The shell opens on
  // "latest", so this is only known once that session has actually loaded.
  const openId = bundle ? String(bundle.session.id) : null;

  /* What the watcher panel is allowed to say.
   *
   * It used to say "Rig watcher connected", under a green dot, above
   * "last seen 2 min ago · 41 files this month" — and every one of those was a
   * literal in this file. They described nothing, would have described the
   * wrong thing forever, and never looked wrong.
   *
   * Nothing here can see the watcher. It is a process on a machine this app
   * has no channel to; the only evidence of it is files ARRIVING. So that is
   * what gets reported: when one last did, and how many this month, both
   * counted off the ingest rows already loaded above. */
  const watcher = (() => {
    if (ingest == null) return null;
    const times = ingest
      .map((f) => Date.parse(f.uploaded_at))
      .filter((t) => Number.isFinite(t));
    if (times.length === 0) {
      return { lastAgo: null, thisMonth: 0, latest: null as string | null };
    }
    const latest = Math.max(...times);
    const now = new Date();
    const monthStart = new Date(now.getFullYear(), now.getMonth(), 1).getTime();
    return {
      lastAgo: fmtAgo(new Date(latest).toISOString()),
      thisMonth: times.filter((t) => t >= monthStart).length,
      latest: new Date(latest).toISOString(),
    };
  })();

  return (
    <div className="scrollpane" style={{ flex: 1, minHeight: 0, padding: "var(--space-6)" }}>
      <div style={{ maxWidth: 1240, margin: "0 auto" }}>
        <AddBar />
        <ThisSession />

      <section className="sess-list" style={{ marginTop: "var(--space-8)" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: "var(--space-2)" }}>
          <h2 style={{ fontSize: 13, margin: 0 }}>All sessions</h2>
          <Fine align="left">
            Each pace line is on its own scale: two tracks are not comparable,
            and a shared axis would say they were. The dot is the best lap.
          </Fine>
        </div>
        <table className="table">
          <thead>
            <tr>
              <th>track</th>
              <th className="sess-wide" style={{ width: 130 }}>car</th>
              <th className="sess-wide" style={{ width: 80 }}>type</th>
              <th style={{ width: 70 }}>laps</th>
              <th style={{ width: 90 }}>best valid</th>
              <th className="sess-wide" style={{ width: 130 }}>pace</th>
              <th style={{ width: 80 }}>when</th>
            </tr>
          </thead>
          <tbody>
            {sessions?.map((s) => (
              <tr
                key={String(s.id)}
                data-clickable="true"
                title="Open this session"
                onClick={() => dispatch({ t: "session", id: String(s.id) })}
              >
                <td>
                  <span style={{ font: "500 12.5px var(--font-heading)" }}>{trackLabel(s, "")}</span>
                  {openId === String(s.id) && (
                    <span className="tag" style={{ marginLeft: 7, fontSize: 10, color: CH.a }}>
                      open
                    </span>
                  )}
                  {/* On a phone the car and type columns fold in under the track. */}
                  <div className="sess-narrow" style={{ fontSize: 11, color: dim(50), marginTop: 2 }}>
                    {[s.car_name, s.session_type].filter(Boolean).join(" · ")}
                  </div>
                </td>
                <td className="sess-wide" style={{ color: dim(62) }}>{s.car_name}</td>
                <td className="sess-wide" style={{ color: dim(62) }}>{s.session_type}</td>
                <td className="num" style={{ color: dim(62) }}>
                  {s.valid_laps} of {s.lap_count}
                </td>
                <td className="num" style={{ color: CH.a }}>
                  {fmtLap(s.best_lap_s)}
                </td>
                <td className="sess-wide">
                  <PaceSpark times={s.pace} />
                </td>
                <td className="num" style={{ color: dim(45) }}>
                  {fmtDay(s.recorded_at)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {sessions != null && sessions.length === 0 && (
          <div style={{ fontSize: 12, color: dim(50), padding: "10px 0" }}>No sessions yet. Add one at the top of this screen.</div>
        )}
        </section>

        <section style={{ marginTop: "var(--space-8)" }}>
          <div style={{ display: "flex", alignItems: "baseline", gap: 10, marginBottom: "var(--space-3)" }}>
            <h2 style={{ fontSize: 13, margin: 0 }}>Uploads</h2>
            <span style={{ fontSize: 11.5, color: dim(50) }}>
              {watcher == null
                ? "Reading the upload history\u2026"
                : watcher.lastAgo == null
                  ? "No file has arrived from the rig yet."
                  : `The rig last sent a file ${watcher.lastAgo}; ${watcher.thisMonth} this month.`}
            </span>
            <Fine align="left">
              The rig watcher sends each file once it has finished writing (size
              steady for five seconds), so you rarely need to add one by hand.
              This line counts files arriving; nothing here can see whether the
              watcher is running right now.
            </Fine>
          </div>
          <AddSession />
        </section>
      </div>
    </div>
  );
}

/** The open session: what it was, its best lap, how consistent, the fuel, and
 *  every lap as a bar against the best. */
function ThisSession() {
  const { bundle, dispatch } = useProctor();

  const stats = useMemo(() => {
    if (!bundle) return null;
    const clean = bundle.laps.filter(isUsable);
    const times = clean.map((l) => l.lap_time_s as number);
    if (times.length === 0) return { clean, best: null as number | null, sd: 0 };
    const mean = times.reduce((s, v) => s + v, 0) / times.length;
    const sd = Math.sqrt(times.reduce((s, v) => s + (v - mean) ** 2, 0) / times.length);
    return { clean, best: Math.min(...times), sd };
  }, [bundle]);

  if (!bundle || !stats) {
    return <div style={{ color: dim(45), fontSize: 12.5 }}>Reading the open session…</div>;
  }

  const { session } = bundle;
  const fuel = bundle.stint?.fuel;

  return (
    <section
      style={{
        background: "var(--color-surface)",
        borderRadius: "var(--radius-lg)",
        boxShadow: "var(--shadow-sm)",
        padding: "18px 20px",
      }}
    >
      <header style={{ display: "flex", alignItems: "flex-end", gap: 24, flexWrap: "wrap", rowGap: 12 }}>
        <div style={{ minWidth: "min(240px, 100%)" }}>
          <div style={{ fontSize: 11, letterSpacing: ".08em", textTransform: "uppercase", color: dim(45) }}>
            Open session
          </div>
          <h1 style={{ fontSize: 24, margin: "4px 0 3px" }}>{trackLabel(session)}</h1>
          <div style={{ fontSize: 12, color: dim(50) }}>
            {[session.car_name, session.session_type, fmtDay(session.recorded_at)].filter(Boolean).join(" · ")}
            {session.wear_masked && <span style={{ color: CH.warn }}> · tire wear frozen</span>}
          </div>
        </div>
        <span style={{ flex: 1 }} />
        <Figure label="best lap" value={fmtLap(stats.best)} color={CH.a} />
        <Figure label="clean laps" value={`${stats.clean.length} of ${bundle.laps.length}`} />
        <Figure
          label="lap-to-lap spread"
          value={stats.clean.length > 1 ? `${stats.sd.toFixed(2)} s` : "—"}
          fine="How much your clean laps varied: the standard deviation of their times. Smaller is more consistent."
        />
        <Figure
          label="fuel used"
          value={fuel?.measured && fuel.total_used_l != null ? `${fuel.total_used_l.toFixed(1)} L` : "—"}
          fine={
            fuel?.measured
              ? `${fuel.mean_per_lap_l != null ? `${fuel.mean_per_lap_l.toFixed(2)} L a lap on average. ` : ""}${fuel.refuel_note ?? ""}`
              : fuel?.reason ?? "This session has no fuel reading."
          }
        />
        <button
          type="button"
          className="btn btn-primary"
          onClick={() => dispatch({ t: "screen", screen: "lap" })}
          style={{ display: "inline-flex", alignItems: "center", gap: 6 }}
        >
          Report card <ArrowRight size={14} />
        </button>
      </header>

      <div style={{ marginTop: 18 }}>
        <LapChart best={stats.best} sd={stats.sd} />
      </div>

      {/* Missing is not zero: what the file cannot carry is said once, here,
          rather than left for the reader to notice is absent. */}
      {bundle.absences.some((a) => a.permanent) && (
        <div style={{ marginTop: 12, fontSize: 11, color: dim(42), lineHeight: 1.5 }}>
          Not in this file:{" "}
          {bundle.absences
            .filter((a) => a.permanent)
            .map((a) => a.title.toLowerCase())
            .join(" · ")}
          .
        </div>
      )}
    </section>
  );
}

function Figure({ label, value, color, fine }: { label: string; value: string; color?: string; fine?: string }) {
  return (
    <div style={{ textAlign: "right" }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "flex-end", gap: 5, fontSize: 11, color: dim(48) }}>
        {label}
        {fine && <Fine>{fine}</Fine>}
      </div>
      <div className="num" style={{ font: "500 22px var(--font-heading)", color, marginTop: 2 }}>
        {value}
      </div>
    </div>
  );
}

function PaceSpark({ times }: { times: number[] }) {
  if (!times || times.length < 2) return <span style={{ color: dim(30) }}>—</span>;
  const lo = Math.min(...times);
  const hi = Math.max(...times);
  const pts = times.map((t, i) => ({
    x: (i / (times.length - 1)) * 110,
    y: 19 - ((hi - t) / Math.max(hi - lo, 1e-6)) * 16,
  }));
  const best = times.indexOf(lo);

  return (
    <svg viewBox="0 0 110 22" preserveAspectRatio="none" style={{ width: 110, height: 22, display: "block" }}>
      <polyline
        points={pts.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ")}
        fill="none"
        stroke={CH.a}
        strokeWidth={1.4}
      />
      <circle cx={pts[best].x} cy={pts[best].y} r={2.4} fill={INK.text} />
    </svg>
  );
}
