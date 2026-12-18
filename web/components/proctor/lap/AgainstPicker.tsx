"use client";

/* "Against …": what lap A is, and the one place it is changed (Phase 2,
 * docs/coaching/delta-teardown.md). Every view follows the pick: the card,
 * the delta, the map, the line distance and the traces all read lap A from
 * the store, and name it through lib/proctor/against.
 *
 * Three kinds of lap can sit in slot A:
 *   - one of this session's laps (the default is the driver's best);
 *   - the driver's own best from another session in the same car on the same
 *     layout;
 *   - another driver's lap, added here, named by what the driver typed;
 *   - the driver's ideal lap of this session, joined from their own quickest
 *     corners (lib/proctor/ideal.ts).
 *
 * Nothing picked here is graded. Grades stay a rank among the driver's own
 * clean laps of this session, whatever lap A is (lib/proctor/card.ts). */

import { useEffect, useId, useRef, useState } from "react";
import { ChevronDown, Loader2, Plus, X } from "lucide-react";

import Floating from "@/components/proctor/ui/Floating";
import { CH, TEXT, dim } from "@/lib/proctor/channels";
import {
  LABEL_MAX,
  labelProblem,
  optionKey,
  optionWhere,
  pickAfterUpload,
  pickedOffList,
  whoForAgainst,
} from "@/lib/proctor/against";
import { fmtLap } from "@/lib/proctor/format";
import { IDEAL_LAP, IDEAL_SESSION, lapsWords } from "@/lib/proctor/ideal";
import { useProctor } from "@/lib/proctor/store";
import type { AgainstOption } from "@/lib/proctor/types";
import { ingestCaps, ingestUrl, postFile, waitForIngest } from "@/lib/proctor/upload";

function signed(v: number): string {
  return `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v).toFixed(2)} s`;
}

export default function AgainstPicker() {
  const {
    bundle,
    state,
    dispatch,
    referenceLap,
    againstOptions,
    againstLap,
    againstLoading,
    againstError,
    whoA,
    idealJoined,
  } = useProctor();
  const [open, setOpen] = useState(false);
  const [adding, setAdding] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const anchor = useRef<HTMLButtonElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  const id = useId();

  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => {
      const t = e.target as Node;
      if (box.current?.contains(t) || pop.current?.contains(t)) return;
      setOpen(false);
    };
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", away);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("mousedown", away);
      document.removeEventListener("keydown", esc);
    };
  }, [open]);

  if (!bundle || !whoA) return null;
  const best = referenceLap != null ? bundle.laps.find((l) => l.lap_number === referenceLap) ?? null : null;
  const bestTime = best?.lap_time_s ?? null;
  const own = (againstOptions ?? []).filter((o) => o.kind === "own");
  const refs = (againstOptions ?? []).filter((o) => o.kind === "reference");
  // A lap in slot A that the list does not offer (the corner history can pick
  // any of the driver's other sessions): shown, selected, where it belongs.
  const offList = pickedOffList(againstLap, againstOptions);
  const offOwn = offList?.kind === "own" ? offList : null;
  const offRef = offList?.kind === "reference" ? offList : null;
  const pickedKey = state.against ? optionKey({ session_id: state.against.session, lap_number: state.against.lap }) : null;
  const sessionLapA = !againstLap && !state.against ? state.lapA : null;
  const otherSessionLap = sessionLapA != null && sessionLapA !== referenceLap ? sessionLapA : null;

  const pick = (o: AgainstOption) => {
    dispatch({ t: "against", pick: { session: o.session_id, lap: o.lap_number } });
    setOpen(false);
  };
  const pickIdeal = () => {
    dispatch({ t: "against", pick: { session: IDEAL_SESSION, lap: IDEAL_LAP } });
    setOpen(false);
  };
  const pickOwnLap = (lap: number) => {
    dispatch({ t: "lapA", lap });
    setOpen(false);
  };

  // What the button says: the lap that is DRAWN, and where it came from.
  const timeA = againstLap?.lap_time_s ?? bundle.laps.find((l) => l.lap_number === state.lapA)?.lap_time_s ?? null;
  const detail = againstLap
    ? [
        timeA != null ? fmtLap(timeA) : null,
        (againstLap.kind === "ideal"
          ? null
          : againstLap.kind === "own"
            ? againstLap.session_type
            : optionWhere(againstLap)) || null,
      ]
        .filter(Boolean)
        .join(" · ")
    : // The time first: "your best lap 1:19.600 · lap 22", where the lap
      // number first read "your best lap lap 22".
      [timeA != null ? fmtLap(timeA) : null, state.lapA != null && whoA.kind === "best" ? `lap ${state.lapA}` : null]
        .filter(Boolean)
        .join(" · ");

  return (
    <div ref={box} style={{ position: "relative", marginTop: 2 }}>
      <button
        ref={anchor}
        type="button"
        className="pk"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen((v) => !v)}
        style={{
          display: "inline-flex",
          alignItems: "center",
          gap: 6,
          padding: "3px 7px 3px 8px",
          margin: "0 0 0 -8px",
          border: 0,
          borderRadius: "var(--radius-sm)",
          background: open ? dim(7) : "transparent",
          boxShadow: `inset 0 0 0 1px ${dim(open ? 18 : 10)}`,
          color: dim(70),
          fontSize: 12,
          maxWidth: "100%",
        }}
      >
        <span style={{ color: dim(50) }}>against</span>
        <span style={{ color: "var(--color-text)", fontWeight: 500, whiteSpace: "nowrap" }}>{whoA.mid}</span>
        {detail && (
          <span className="num" style={{ color: dim(50), whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
            {detail}
          </span>
        )}
        {againstLoading ? (
          <Loader2 size={12} className="spin" color={dim(50)} aria-label="Loading that lap" />
        ) : (
          <ChevronDown size={12} strokeWidth={2} color={dim(50)} />
        )}
      </button>
      {whoA.kind === "ideal" && idealJoined && (
        <span style={{ marginLeft: 8, fontSize: 10.5, color: dim(50) }}>
          joined from {lapsWords(idealJoined.laps)} · not graded
        </span>
      )}
      {whoA.kind === "reference" && (
        <span style={{ marginLeft: 8, fontSize: 10.5, letterSpacing: ".04em", color: CH.warn }}>reference · not graded</span>
      )}
      {againstLoading && state.against && (
        <div style={{ fontSize: 11, color: dim(50), marginTop: 3 }}>
          Loading{" "}
          {(() => {
            const o = againstOptions?.find((x) => optionKey(x) === pickedKey);
            return o ? whoForAgainst(o).mid : "that lap";
          })()}
          … until it lands, {whoA.mid} stays on screen.
        </div>
      )}
      {againstError && !againstLoading && (
        <div role="alert" style={{ fontSize: 11, color: CH.warn, marginTop: 3, maxWidth: 420, lineHeight: 1.45 }}>
          {againstError}
        </div>
      )}

      {open && (
        <Floating
          ref={pop}
          anchor={anchor}
          id={id}
          role="dialog"
          aria-label="Compare against"
          style={{
            zIndex: 60,
            width: 360,
            maxHeight: "min(640px, calc(100vh - 180px))",
            overflowY: "auto",
            padding: "8px 6px",
            borderRadius: "var(--radius-md)",
            background: "var(--color-surface)",
            boxShadow: "var(--shadow-md)",
            fontSize: 12,
          }}
        >
          <Group title="This session">
            {best && (
              <Option
                selected={sessionLapA === referenceLap}
                onClick={() => pickOwnLap(best.lap_number)}
                name="Your best lap"
                right={best.lap_time_s != null ? fmtLap(best.lap_time_s) : null}
                sub={`lap ${best.lap_number}`}
              />
            )}
            {idealJoined && (
              <Option
                selected={state.against?.session === IDEAL_SESSION}
                onClick={pickIdeal}
                name="Your ideal lap"
                right={fmtLap(idealJoined.trace.lap_time_s)}
                delta={bestTime != null ? idealJoined.trace.lap_time_s - bestTime : null}
                sub={`your quickest stretch of each corner, joined from ${lapsWords(idealJoined.laps)}`}
              />
            )}
            {otherSessionLap != null && (
              <Option
                selected
                onClick={() => setOpen(false)}
                name={`Lap ${otherSessionLap}`}
                right={timeA != null ? fmtLap(timeA) : null}
                sub="picked from the laps on the left"
              />
            )}
          </Group>

          <Group title="Your other sessions" note="same car, same layout">
            {againstOptions == null ? (
              <Empty>Looking…</Empty>
            ) : own.length === 0 && !offOwn ? (
              <Empty>No other session of yours in this car on this layout yet.</Empty>
            ) : (
              <>
                {own.map((o) => (
                  <Option
                    key={optionKey(o)}
                    selected={pickedKey === optionKey(o)}
                    onClick={() => pick(o)}
                    name={whoForAgainst(o).sentence}
                    right={fmtLap(o.lap_time_s)}
                    delta={bestTime != null ? o.lap_time_s - bestTime : null}
                    sub={[`lap ${o.lap_number}`, o.session_type].filter(Boolean).join(" · ")}
                  />
                ))}
                {offOwn && (
                  <Option
                    selected
                    onClick={() => setOpen(false)}
                    name={whoForAgainst(offOwn).sentence}
                    right={fmtLap(offOwn.lap_time_s)}
                    delta={bestTime != null ? offOwn.lap_time_s - bestTime : null}
                    sub={[`lap ${offOwn.lap_number}`, offOwn.session_type, "picked in Corner history"].filter(Boolean).join(" · ")}
                  />
                )}
              </>
            )}
          </Group>

          <Group title="Other drivers" note="never graded">
            {againstOptions == null ? (
              <Empty>Looking…</Empty>
            ) : refs.length === 0 && !offRef && !adding ? (
              <Empty>None added for this car and layout yet.</Empty>
            ) : (
              [...refs, ...(offRef ? [offRef] : [])].map((o) => (
                <Option
                  key={optionKey(o)}
                  selected={pickedKey === optionKey(o)}
                  onClick={() => pick(o)}
                  name={whoForAgainst(o).sentence}
                  right={fmtLap(o.lap_time_s)}
                  delta={bestTime != null ? o.lap_time_s - bestTime : null}
                  sub={optionWhere(o) || `lap ${o.lap_number}`}
                />
              ))
            )}
            {adding ? (
              <AddReference onClose={() => setAdding(false)} onPicked={() => setOpen(false)} />
            ) : (
              <button
                type="button"
                className="pk"
                onClick={() => setAdding(true)}
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 6,
                  width: "100%",
                  padding: "7px 8px",
                  border: 0,
                  borderRadius: "var(--radius-sm)",
                  background: "transparent",
                  color: CH.a,
                  fontSize: 12,
                  textAlign: "left",
                }}
              >
                <Plus size={13} strokeWidth={2} /> Add someone&apos;s lap…
              </button>
            )}
          </Group>

          {bestTime != null && (own.length > 0 || refs.length > 0 || offList || idealJoined) && (
            <div style={{ fontSize: 10.5, color: dim(42), padding: "6px 8px 2px", lineHeight: 1.5 }}>
              The ± beside each time is against your best lap of this session.
            </div>
          )}
        </Floating>
      )}
    </div>
  );
}

function Group({ title, note, children }: { title: string; note?: string; children: React.ReactNode }) {
  return (
    <div style={{ padding: "4px 0 6px" }}>
      <div style={{ display: "flex", gap: 8, alignItems: "baseline", padding: "2px 8px 4px" }}>
        <span style={{ fontSize: 10.5, letterSpacing: ".08em", textTransform: "uppercase", color: dim(45) }}>{title}</span>
        {note && <span style={{ fontSize: 10.5, color: dim(38) }}>{note}</span>}
      </div>
      {children}
    </div>
  );
}

function Empty({ children }: { children: React.ReactNode }) {
  return <div style={{ padding: "4px 8px 6px", color: dim(42), fontSize: 11.5 }}>{children}</div>;
}

function Option({
  name,
  sub,
  right,
  delta,
  selected,
  onClick,
}: {
  name: string;
  sub?: string;
  right: string | null;
  delta?: number | null;
  selected: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      className="pk"
      aria-pressed={selected}
      onClick={onClick}
      style={{
        display: "grid",
        gridTemplateColumns: "10px 1fr auto",
        alignItems: "center",
        gap: 8,
        width: "100%",
        padding: "6px 8px",
        border: 0,
        borderRadius: "var(--radius-sm)",
        background: selected ? dim(6) : "transparent",
        color: "var(--color-text)",
        textAlign: "left",
        fontSize: 12,
      }}
    >
      <span
        aria-hidden
        style={{ width: 6, height: 6, borderRadius: 3, background: selected ? CH.a : "transparent", boxShadow: selected ? "none" : `inset 0 0 0 1px ${dim(22)}` }}
      />
      <span style={{ minWidth: 0 }}>
        <span style={{ display: "block", fontWeight: selected ? 500 : 400 }}>{name}</span>
        {sub && <span style={{ display: "block", fontSize: 10.5, color: dim(45) }}>{sub}</span>}
      </span>
      <span style={{ textAlign: "right" }}>
        {right && (
          <span className="num" style={{ display: "block" }}>
            {right}
          </span>
        )}
        {delta != null && (
          <span className="num" style={{ display: "block", fontSize: 10.5, color: delta < 0 ? TEXT.gain : delta > 0 ? TEXT.loss : dim(45) }}>
            {signed(delta)}
          </span>
        )}
      </span>
    </button>
  );
}

type Phase =
  | { k: "idle" }
  | { k: "checking" }
  | { k: "sending"; progress: number }
  | { k: "reading" }
  | { k: "finding"; ingestId: number }
  | { k: "said"; text: string; tone: "warn" | "plain" };

/* Adding another driver's lap. The file goes straight to the ingest service,
 * like every upload, marked as a reference with the name typed here. The
 * service keeps it only if it is the same car on the same layout as one of
 * the driver's own sessions, and says why when it is not. */
function AddReference({ onClose, onPicked }: { onClose: () => void; onPicked: () => void }) {
  const { bundle, againstOptions, refreshAgainst, dispatch } = useProctor();
  const [name, setName] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [phase, setPhase] = useState<Phase>({ k: "idle" });
  const [dragging, setDragging] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const before = useRef<typeof againstOptions>(null);
  const alive = useRef(true);
  // Set on every mount: React's development double-mount runs the cleanup
  // once, and a flag only ever cleared would silence every later update.
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  // Keep the form, and whatever it is saying, inside the list's scroll.
  // (A block body: newer browsers return a promise from scrollIntoView, and an
  // effect may return nothing but a cleanup.)
  useEffect(() => {
    root.current?.scrollIntoView({ block: "nearest" });
  }, [phase.k]);

  /* Once the options have reloaded after the upload (a NEW list, not the one
     that was on screen when it finished), put its quickest lap in slot A. */
  useEffect(() => {
    if (phase.k !== "finding" || againstOptions == null || againstOptions === before.current) return;
    const o = pickAfterUpload(againstOptions, phase.ingestId);
    if (o) {
      dispatch({ t: "against", pick: { session: o.session_id, lap: o.lap_number } });
      onPicked();
      onClose();
    } else {
      setPhase({
        k: "said",
        tone: "warn",
        text: "Added, but it has no clean lap with a trace to compare: every lap in it was an out lap, invalid, or cut short.",
      });
    }
  }, [phase, againstOptions, dispatch, onPicked, onClose]);

  if (!bundle) return null;
  const problem = labelProblem(name);
  const busy = phase.k === "checking" || phase.k === "sending" || phase.k === "reading" || phase.k === "finding";
  const clean = name.replace(/\s+/g, " ").trim();
  const where = [bundle.session.car_name, [bundle.session.track_name, bundle.session.track_config].filter(Boolean).join(", ")]
    .filter(Boolean)
    .join(" at ");

  const send = async () => {
    if (!file || problem || busy) return;
    try {
      setPhase({ k: "checking" });
      const url = await ingestUrl();
      const caps = await ingestCaps(url);
      if (caps.reference_laps !== true) {
        if (!alive.current) return;
        setPhase({
          k: "said",
          tone: "warn",
          text: "Nothing was sent: the ingest service is asleep, unreachable, or not yet updated to keep someone else's lap apart from yours. Try again in a few minutes.",
        });
        return;
      }
      setPhase({ k: "sending", progress: 0 });
      const body = await postFile(url, file, (p) => alive.current && setPhase({ k: "sending", progress: p }), {
        role: "reference",
        label: clean,
      }, { gzip: caps.gzip === true });
      if (!alive.current) return;
      if (body.duplicate && body.role === "own") {
        setPhase({
          k: "said",
          tone: "warn",
          text: "That file is already in Proctor as one of your own sessions, so it stays yours and is not added as anyone else's.",
        });
        return;
      }
      const ingestId = body.ingest_file_id;
      if (ingestId == null) throw new Error("The ingest service did not say which upload this was.");
      setPhase({ k: "reading" });
      const s = await waitForIngest(url, ingestId);
      if (!alive.current) return;
      if (s.status === "failed") {
        setPhase({ k: "said", tone: "warn", text: s.error_detail ?? "The file could not be read." });
        return;
      }
      if (s.status !== "done") {
        setPhase({ k: "said", tone: "plain", text: "Still being read. It will be in the list once it is done — open this again in a minute." });
        return;
      }
      before.current = againstOptions;
      setPhase({ k: "finding", ingestId });
      refreshAgainst();
    } catch (e) {
      if (alive.current) setPhase({ k: "said", tone: "warn", text: String((e as Error)?.message ?? e) });
    }
  };

  return (
    <div
      ref={root}
      style={{
        margin: "4px 4px 2px",
        padding: "10px 10px 10px",
        borderRadius: "var(--radius-sm)",
        boxShadow: `inset 0 0 0 1px ${dim(12)}`,
        display: "flex",
        flexDirection: "column",
        gap: 8,
      }}
    >
      <div style={{ display: "flex", alignItems: "center" }}>
        <span style={{ font: "500 12px var(--font-heading)" }}>Add someone&apos;s lap</span>
        <span style={{ flex: 1 }} />
        <button type="button" className="pk" aria-label="Close" onClick={onClose} disabled={busy} style={{ border: 0, background: "transparent", padding: 2, color: dim(50) }}>
          <X size={13} />
        </button>
      </div>
      <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 11, color: dim(55) }}>
        Whose lap is it?
        <input
          type="text"
          value={name}
          maxLength={LABEL_MAX}
          placeholder="e.g. Alex"
          disabled={busy}
          onChange={(e) => setName(e.target.value)}
          style={{
            font: "inherit",
            fontSize: 12.5,
            color: "var(--color-text)",
            background: "var(--color-bg)",
            border: 0,
            borderRadius: "var(--radius-sm)",
            boxShadow: `inset 0 0 0 1px ${dim(16)}`,
            padding: "6px 8px",
          }}
        />
      </label>
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          const f = e.dataTransfer.files?.[0];
          if (f && !busy) setFile(f);
        }}
        onClick={() => !busy && input.current?.click()}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && !busy && (e.preventDefault(), input.current?.click())}
        style={{
          padding: "10px 8px",
          borderRadius: "var(--radius-sm)",
          border: `1px dashed ${dragging ? CH.a : dim(22)}`,
          color: file ? "var(--color-text)" : dim(50),
          fontSize: 11.5,
          textAlign: "center",
          cursor: busy ? "default" : "pointer",
          overflowWrap: "anywhere",
        }}
      >
        {file ? file.name : "Drop their .ibt here, or click to choose it"}
        <input
          ref={input}
          type="file"
          accept=".ibt"
          hidden
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) setFile(f);
            e.target.value = "";
          }}
        />
      </div>
      <div style={{ fontSize: 10.5, color: dim(45), lineHeight: 1.5 }}>
        Only a lap in the same car on the same layout is kept{where ? ` (${where})` : ""}; anything else is turned away with the reason. It is
        named by what you type here, not by the name in the file, and it is never graded.
      </div>
      {phase.k === "checking" && <Progress label="Reaching the ingest service… (it can take a minute to wake)" value={null} />}
      {phase.k === "sending" && (
        <Progress label={`Sending… ${Math.round(phase.progress * 100)}%`} value={phase.progress} />
      )}
      {(phase.k === "reading" || phase.k === "finding") && <Progress label="Reading the file…" value={null} />}
      {phase.k === "said" && (
        <div role="status" style={{ fontSize: 11.5, lineHeight: 1.45, color: phase.tone === "warn" ? CH.warn : dim(65) }}>
          {phase.text}
        </div>
      )}
      <button
        type="button"
        className="pk"
        onClick={send}
        disabled={!file || problem != null || busy}
        title={!file ? "Choose a file first" : problem ?? undefined}
        style={{
          alignSelf: "flex-start",
          padding: "6px 11px",
          border: 0,
          borderRadius: "var(--radius-sm)",
          background: !file || problem || busy ? dim(10) : CH.a,
          color: !file || problem || busy ? dim(45) : "var(--color-bg)",
          font: "500 12px var(--font-heading)",
        }}
      >
        {clean && !problem ? `Add ${clean}'s lap` : "Add the lap"}
      </button>
      {file && problem && <div style={{ fontSize: 11, color: dim(50) }}>{problem}</div>}
    </div>
  );
}

function Progress({ label, value }: { label: string; value: number | null }) {
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
      <span style={{ fontSize: 11, color: dim(60) }}>{label}</span>
      <span style={{ height: 3, borderRadius: 2, background: dim(10), overflow: "hidden" }}>
        <span
          style={{
            display: "block",
            height: "100%",
            width: value == null ? "35%" : `${Math.round(value * 100)}%`,
            background: CH.a,
            transformOrigin: "left",
            animation: value == null ? "wipeX 1.2s ease-in-out infinite alternate" : undefined,
          }}
        />
      </span>
    </div>
  );
}
