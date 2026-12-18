"use client";

/* The Car setup panel (2026-12-18). The setup this session's file recorded,
 * setting by setting in the garage's own order and words, beside the setup of
 * the driver's most recent earlier session in the same car (the same layout
 * first). Settings that differ are marked, and by default only they are
 * listed.
 *
 * A change is listed, never judged: the panel does not say a change helped or
 * cost time. The values are the garage's text, compared as text. The setup
 * is the one each file LAST recorded, so a change made in the pits during a
 * session shows only as its final state; the (i) says so. */

import { useEffect, useMemo, useState } from "react";

import Fine from "@/components/proctor/lap/Fine";
import { dim } from "@/lib/proctor/channels";
import { data } from "@/lib/proctor/data-source";
import { fmtDay, trackLabel } from "@/lib/proctor/format";
import { bySection, compareSetups, readSetup, type SetupBefore } from "@/lib/proctor/setup";
import { useProctor } from "@/lib/proctor/store";

type Load = { id: string; before: SetupBefore | null } | { id: string; error: string };

/** Where the earlier setup came from, in a few words. */
export function beforeLabel(b: SetupBefore, sameTrack: string | null): string {
  const where = b.same_layout ? null : trackLabel(b, "another track");
  return [b.session_type, fmtDay(b.recorded_at), where && where !== sameTrack ? where : null].filter(Boolean).join(" · ");
}

export default function SetupSheet() {
  const { bundle } = useProctor();
  const sessionId = bundle ? String(bundle.session.id) : null;
  const reference = bundle?.session.role === "reference";
  const [load, setLoad] = useState<Load | null>(null);
  const [all, setAll] = useState(false);

  useEffect(() => {
    if (!sessionId || reference) return;
    let live = true;
    data.loadSetupBefore(sessionId).then(
      (r) => live && setLoad({ id: sessionId, before: r.before }),
      (e: unknown) => live && setLoad({ id: sessionId, error: e instanceof Error ? e.message : String(e) }),
    );
    return () => {
      live = false;
    };
  }, [sessionId, reference]);

  const now = useMemo(() => readSetup(bundle?.metrics.car_setup), [bundle]);
  const got = load && load.id === sessionId ? load : null;
  const before = got && "before" in got ? got.before : null;
  const beforeSetup = useMemo(() => (before ? readSetup(before.payload) : null), [before]);
  const rows = useMemo(
    () =>
      now.available
        ? compareSetups(now.items, beforeSetup && beforeSetup.available ? beforeSetup.items : null)
        : [],
    [now, beforeSetup],
  );
  const changed = rows.filter((r) => r.changed);
  const compared = beforeSetup?.available === true;

  if (!bundle) return null;

  if (!now.available) {
    return (
      <section aria-label="Car setup" className="setup-sheet">
        <p className="setup-lead">{now.reason}</p>
      </section>
    );
  }

  const showAll = all || !compared || changed.length === 0;
  const shown = showAll ? rows : changed;
  const reading = !reference && !got;

  return (
    <section aria-label="Car setup" className="setup-sheet">
      <div className="setup-head">
        <div style={{ minWidth: 0 }}>
          <div className="setup-name">
            {now.name ?? "Setup"}
            {now.modified ? <span className="setup-tag">changed from the saved file</span> : null}
          </div>
          <div className="setup-lead">
            {reference
              ? "A reference lap's setup, as its file recorded it."
              : reading
                ? "Reading your earlier setups…"
                : got && "error" in got
                  ? `Your earlier setups could not be read: ${got.error}`
                  : compared && before
                    ? changed.length === 0
                      ? `The same as your last session in this car (${beforeLabel(before, bundle.session.track_name)}): no setting changed.`
                      : `${changed.length} setting${changed.length === 1 ? "" : "s"} changed since your last session in this car (${beforeLabel(before, bundle.session.track_name)}).`
                    : "No earlier session in this car carries a setup to compare with."}
          </div>
        </div>
        {compared && changed.length > 0 && (
          <div className="seg" role="group" aria-label="Show">
            {([false, true] as const).map((v) => (
              <button
                key={String(v)}
                type="button"
                className="seg-opt"
                data-active={all === v}
                aria-pressed={all === v}
                onClick={() => setAll(v)}
                style={{ fontSize: 10.5, padding: "2px 8px", letterSpacing: 0, textTransform: "none" }}
              >
                {v ? "Whole setup" : "Changes"}
              </button>
            ))}
          </div>
        )}
      </div>

      <div className="scrollpane" style={{ flex: 1, minHeight: 0 }}>
        <div role="table" className={compared ? "setup-table setup-two" : "setup-table"}>
          <div role="row" className="st-head">
            <span role="columnheader">setting</span>
            <span role="columnheader">this session</span>
            {compared && <span role="columnheader">last time</span>}
          </div>
          {bySection(shown).map((g) => (
            <div role="rowgroup" key={g.section} style={{ display: "contents" }}>
              <div role="row" className="st-section">
                <span role="rowheader">{g.section || "Setup"}</span>
              </div>
              {g.rows.map((r) => (
                <div role="row" key={r.path.join("/")} data-changed={r.changed || undefined}>
                  <span role="rowheader">{r.name}</span>
                  <span role="cell">{r.now ?? "not in this setup"}</span>
                  {compared && <span role="cell">{r.before ?? "not in that setup"}</span>}
                </div>
              ))}
            </div>
          ))}
        </div>
      </div>

      <Fine label="About the setup">
        The garage settings as this session&apos;s file last recorded them, in the garage&apos;s own words and units.{" "}
        {now.caveat} Set beside your most recent earlier session in the same car, on this layout when there is one; a
        setting is marked when its text differs. Readings the sim adds after running (last hot pressures and
        temperatures, tread left) are left out: they change every session without the setup changing. A change is
        listed, never called better or worse.
      </Fine>
    </section>
  );
}
