"use client";

/* Rig health: what the open session's file says about the hardware, as
 * opposed to the driving. Moved onto the Rig screen from the old Physics screen
 * in the 2026-12 redesign. Each row is one reading and one short sentence; a
 * reading the session could not give shows its reason, never a zero. */

import { TriangleAlert } from "lucide-react";

import Fine from "@/components/proctor/lap/Fine";
import { CH, dim } from "@/lib/proctor/channels";
import { useProctor } from "@/lib/proctor/store";

export default function RigHealth() {
  const { bundle } = useProctor();
  if (!bundle) {
    return (
      <div style={{ fontSize: 12, color: dim(45) }}>Open a session to see how the rig read in it.</div>
    );
  }
  const hw = bundle.hardware;
  if (!hw) {
    return (
      <div style={{ fontSize: 12, color: dim(55) }}>
        {bundle.absences.find((a) => a.key === "hardware")?.reason ??
          "The hardware readings were not computed for this session."}
      </div>
    );
  }

  const noise = hw.pedal_noise;
  const bias = hw.brake_bias;

  return (
    <section
      style={{
        background: "var(--color-surface)",
        borderRadius: "var(--radius-lg)",
        boxShadow: "var(--shadow-sm)",
        padding: "16px 18px",
      }}
    >
      <div style={{ display: "flex", alignItems: "baseline", gap: 10, marginBottom: 8 }}>
        <h2 style={{ fontSize: 13, margin: 0 }}>Rig health</h2>
        <span style={{ fontSize: 11.5, color: dim(48) }}>
          {bundle.session.track_name ?? "this session"} · how the hardware read
        </span>
      </div>

      <Row
        name="Brake ceiling"
        value={hw.brake_ceiling_pct != null ? `${hw.brake_ceiling_pct.toFixed(1)}%` : null}
        say="The furthest you pressed the brake while moving. Your own maximum, not the pedal's."
        missing={hw.brake_reason}
        fine={
          hw.stationary_ticks_excluded != null
            ? `Moments below walking pace are left out (${hw.stationary_ticks_excluded.toLocaleString()} of them): the sim holds the brake full when the car is stopped.`
            : undefined
        }
      />
      <Row
        name="Pedal noise floor"
        value={noise.spike_ticks != null ? `${noise.spike_ticks}` : null}
        say={
          noise.qualifying_ticks != null
            ? `brake readings while you were flat on the throttle, out of ${noise.qualifying_ticks.toLocaleString()}. A resting pedal reads zero.`
            : "brake readings while you were flat on the throttle. A resting pedal reads zero."
        }
        missing={noise.reason}
        fine={noise.max_spike != null ? `The biggest of them read ${noise.max_spike}.` : undefined}
      />
      <Row
        name="Clipping, maxed force feedback"
        value={hw.ffb.clipping_pct != null ? `${hw.ffb.clipping_pct.toFixed(1)}%` : null}
        say="of moving time the wheel was at full force, so changes in force did not reach your hands."
        missing={hw.ffb.reason}
      />
      <Row
        name="Brake bias"
        value={bias.available && bias.values?.length ? bias.values.map((v) => v.toFixed(1)).join(" → ") : null}
        say={bias.changed ? "the brake bias setting; you changed it during the session." : "the brake bias setting, unchanged all session."}
        missing={bias.reason}
      />

      <div style={{ marginTop: 14 }}>
        <div style={{ font: "500 12px var(--font-heading)", marginBottom: 6 }}>Watch list</div>
        {hw.concerns.length === 0 ? (
          <div style={{ fontSize: 12, color: dim(55) }}>{hw.concerns_finding ?? "Nothing to keep an eye on."}</div>
        ) : (
          hw.concerns.map((c) => (
            <div key={c.area} style={{ display: "flex", gap: 9, alignItems: "flex-start", marginBottom: 8 }}>
              <TriangleAlert size={13} strokeWidth={1.9} color={CH.warn} style={{ flex: "none", marginTop: 2 }} />
              <div style={{ fontSize: 12, lineHeight: 1.5 }}>
                <span style={{ fontWeight: 500 }}>{c.area}: </span>
                <span style={{ color: dim(66) }}>{c.observation}</span>
                <div style={{ fontSize: 11, color: dim(42) }}>{c.watch}</div>
              </div>
            </div>
          ))
        )}
      </div>
    </section>
  );
}

function Row({
  name,
  value,
  say,
  missing,
  fine,
}: {
  name: string;
  value: string | null;
  say: string;
  missing?: string;
  fine?: string;
}) {
  const absent = value == null;
  return (
    <div
      style={{
        display: "grid",
        gridTemplateColumns: "210px 120px 1fr 17px",
        gap: 12,
        alignItems: "baseline",
        padding: "8px 0",
        boxShadow: `inset 0 -1px 0 ${dim(6)}`,
        fontSize: 12.5,
      }}
    >
      <span style={{ color: dim(72) }}>{name}</span>
      <span className="num" style={{ color: absent ? dim(40) : "var(--color-text)" }}>{absent ? "—" : value}</span>
      <span style={{ color: dim(absent ? 45 : 62), lineHeight: 1.5 }}>
        {absent ? missing ?? "Not measured this session." : say}
      </span>
      {fine ? <Fine>{fine}</Fine> : <span />}
    </div>
  );
}
