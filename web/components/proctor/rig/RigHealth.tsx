"use client";

/* Rig health: what the open session's file says about the hardware, as
 * opposed to the driving. Moved onto the Rig screen from the old Physics screen
 * in the 2026-12 redesign. Each row is one reading and a few words; what the
 * reading means is behind its (i). A reading the session could not give shows
 * its reason, never a zero.
 *
 * The second group (2026-12-18) is the rig and the PC: frame rate, one-tick
 * sensor jumps, the throttle's range, the max-force setting, gaps in the
 * record, network latency and PC load (parser analysis/rig_health.py). Each is
 * null for a session read before these were measured, and the row then says
 * to upload the file again rather than showing nothing. */

import { TriangleAlert } from "lucide-react";

import Fine from "@/components/proctor/lap/Fine";
import Row from "@/components/proctor/rig/ReadingRow";
import { CH, dim } from "@/lib/proctor/channels";
import { rigPcUnread } from "@/lib/proctor/rigAdvice";
import { useProctor } from "@/lib/proctor/store";
import type { HardwareData, RigGlitch } from "@/lib/proctor/types";

/** The reason on every rig row of a session read before 18 December 2026. */
const READ_BEFORE = "Read before this was measured. Upload the file again to see it.";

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
      className="rh-health"
      style={{
        background: "var(--color-surface)",
        borderRadius: "var(--radius-lg)",
        boxShadow: "var(--shadow-sm)",
        padding: "16px 18px",
      }}
    >
      <div style={{ display: "flex", alignItems: "baseline", gap: 10, marginBottom: 8 }}>
        <h2 style={{ fontSize: 13, margin: 0 }}>Rig health</h2>
        <span style={{ fontSize: 11.5, color: dim(48) }}>{bundle.session.track_name ?? "this session"}</span>
      </div>

      <Row
        name="Brake ceiling"
        value={hw.brake_ceiling_pct != null ? `${hw.brake_ceiling_pct.toFixed(1)}%` : null}
        say="your own moving maximum"
        missing={hw.brake_reason}
        fine={`The furthest you pressed the brake while moving. Your own maximum, not the pedal's.${
          hw.stationary_ticks_excluded != null
            ? ` Moments below walking pace are left out (${hw.stationary_ticks_excluded.toLocaleString()} of them): the sim holds the brake full when the car is stopped.`
            : ""
        }`}
      />
      <Row
        name="Pedal noise floor"
        value={noise.spike_ticks != null ? `${noise.spike_ticks}` : null}
        say={
          noise.qualifying_ticks != null
            ? `brake blips at full throttle, of ${noise.qualifying_ticks.toLocaleString()}`
            : "brake blips at full throttle"
        }
        missing={noise.reason}
        fine={`Brake readings while you were flat on the throttle${
          noise.qualifying_ticks != null ? `, out of ${noise.qualifying_ticks.toLocaleString()} moments flat on it` : ""
        }. A resting pedal reads zero.${noise.max_spike != null ? ` The biggest of them read ${noise.max_spike}.` : ""}`}
      />
      <Row
        name="Clipping, maxed force feedback"
        value={hw.ffb.clipping_pct != null ? `${hw.ffb.clipping_pct.toFixed(1)}%` : null}
        say="of moving time at full force"
        missing={hw.ffb.reason}
        fine="The share of moving time the wheel was at full force. While it is, changes in force do not reach your hands."
      />
      <Row
        name="Brake bias"
        value={bias.available && bias.values?.length ? bias.values.map((v) => v.toFixed(1)).join(" → ") : null}
        say={bias.changed ? "changed during the session" : "unchanged all session"}
        missing={bias.reason}
      />

      <h3 className="rh-sub">Rig and PC</h3>
      <RigAndPc hw={hw} />

      <div style={{ marginTop: 14 }}>
        <div style={{ font: "500 12px var(--font-heading)", marginBottom: 6 }}>Watch list</div>
        {hw.concerns.length === 0 ? (
          <div style={{ fontSize: 12, color: dim(55) }}>{hw.concerns_finding ?? "Nothing to keep an eye on."}</div>
        ) : (
          hw.concerns.map((c) => (
            <div key={c.area} style={{ display: "flex", gap: 9, alignItems: "flex-start", marginBottom: 8 }}>
              <TriangleAlert size={13} strokeWidth={1.9} color={CH.warn} style={{ flex: "none", marginTop: 2 }} />
              <div style={{ fontSize: 12, lineHeight: 1.5, flex: 1 }}>
                <span style={{ fontWeight: 500 }}>{c.area}: </span>
                <span style={{ color: dim(66) }}>{c.observation}</span>
              </div>
              {c.watch && <Fine label="What to watch">{c.watch}</Fine>}
            </div>
          ))
        )}
      </div>
    </section>
  );
}

const pct = (v: number | null | undefined, d = 1) => (v == null ? "—" : `${v.toFixed(d)}%`);
const where = (g: RigGlitch) =>
  g.where.length ? ` First at ${g.where.map((w) => `lap ${w.lap}, ${w.at_pct.toFixed(0)}% round`).join("; ")}.` : "";

function jumpsSay(label: string, g: RigGlitch): string {
  if (!g.checked) return `${label} not checked`;
  return `${label} ${g.jumps ?? "—"}`;
}

function jumpsFine(label: string, g: RigGlitch, unit: "pct" | "deg"): string {
  if (!g.checked) return `${label}: ${g.reason ?? "not checked"}.`;
  if (!g.jumps) return `${label}: none.`;
  const big = unit === "deg" ? (g.largest_deg != null ? `${g.largest_deg.toFixed(1)}°` : null) : g.largest_pct != null ? `${g.largest_pct.toFixed(0)}%` : null;
  return `${label}: ${g.jumps}${big ? `, the biggest ${big}` : ""}.${where(g)}`;
}

/** The readings about the rig and the PC rather than the pedal work. */
function RigAndPc({ hw }: { hw: HardwareData }) {
  if (rigPcUnread(hw)) {
    return (
      <p className="ra-empty" data-rig-pc="unread">
        Frame rate, sensor jumps, throttle range, max force, gaps, network and PC load came after this
        session was read. Send its file again to see them: reingest.bat in the uploader folder sends them all.
      </p>
    );
  }
  const fr = hw.frame;
  const gl = hw.glitches;
  const thr = hw.pedalRange?.throttle ?? null;
  const fs = hw.ffbSetting;
  const rg = hw.recordGaps;
  const nw = hw.network;
  const ld = hw.load;

  // Nothing checked is not "no jumps": the row stays empty and says why.
  const jumpsChecked = gl != null && [gl.brake, gl.throttle, gl.steering].some((g) => g.checked);
  const jumpsTotal = jumpsChecked
    ? [gl.brake, gl.throttle, gl.steering].reduce((n, g) => n + (g.checked ? g.jumps ?? 0 : 0), 0)
    : null;

  return (
    <>
      <Row
        name="Frame rate"
        value={fr?.available && fr.median_fps != null ? `${fr.median_fps.toFixed(0)} fps` : null}
        say={
          fr?.available
            ? fr.dips
              ? `median · 1% low ${fr.low_1pct_fps?.toFixed(0) ?? "—"} · ${fr.dips} dip${fr.dips === 1 ? "" : "s"}, ${fr.dip_seconds?.toFixed(1) ?? "—"} s`
              : `median · 1% low ${fr.low_1pct_fps?.toFixed(0) ?? "—"} · no dips`
            : ""
        }
        missing={fr ? fr.reason : READ_BEFORE}
        fine={
          fr?.available
            ? `The frame rate while moving. A dip is a drop below ${fr.dip_threshold_fps?.toFixed(0) ?? "—"} fps, measured against this session's own median.${
                fr.longest_dip_s ? ` The longest lasted ${fr.longest_dip_s.toFixed(1)} s.` : ""
              }${fr.min_fps != null ? ` Lowest ${fr.min_fps.toFixed(0)} fps.` : ""} ${fr.note ? `${fr.note.charAt(0).toUpperCase()}${fr.note.slice(1)}.` : ""}`
            : undefined
        }
      >
        {fr?.available && fr.repeat_places.length > 0 && (
          <span>
            Dips at the same place on several laps:{" "}
            {fr.repeat_places
              .map((p) => `${lapPlace(p.at_pct)} (${p.laps} laps, down to ${p.low_fps.toFixed(0)} fps)`)
              .join("; ")}
            . A dip that comes back at one spot on the track points at the PC, not the driving.
          </span>
        )}
      </Row>
      <Row
        name="Sensor jumps"
        value={jumpsTotal != null ? `${jumpsTotal}` : null}
        say={
          gl && jumpsChecked
            ? `one-tick spikes · ${jumpsSay("brake", gl.brake)}, ${jumpsSay("throttle", gl.throttle)}, ${jumpsSay("steering", gl.steering)}`
            : ""
        }
        missing={gl ? `${gl.reason ?? "Not checked in this file"}.`.replace(/^./, (c) => c.toUpperCase()) : READ_BEFORE}
        fine={
          gl && jumpsChecked
            ? `A reading that leaps for one tick and comes straight back, with the ticks either side agreeing. No foot or hand moves that fast, so it points at a sensor, a cable or a connector. ${jumpsFine("Brake", gl.brake, "pct")} ${jumpsFine("Throttle", gl.throttle, "pct")} ${jumpsFine("Steering", gl.steering, "deg")}${
                gl.lag_note ? ` Not measured: ${gl.lag_note}.` : ""
              }`
            : undefined
        }
      />
      <Row
        name="Throttle range"
        value={thr && thr.floor_pct != null && thr.ceiling_pct != null ? `${thr.floor_pct.toFixed(1)}–${thr.ceiling_pct.toFixed(1)}%` : null}
        say={
          thr
            ? !thr.reaches_full
              ? "never read full"
              : !thr.returns_to_zero
                ? "never read zero"
                : "zero to full"
            : ""
        }
        missing={hw.pedalRange ? "No throttle reading while moving." : READ_BEFORE}
        fine={
          thr
            ? `The least and most the throttle read while moving (${thr.source}). A pedal that never reads full, or never reads zero at rest, has a calibration or dead-zone to look at in the pedal's software.${
                thr.note ? ` This is ${thr.note}.` : ""
              }`
            : undefined
        }
      />
      <Row
        name="Max force setting"
        value={fs?.available && fs.max_force_nm != null ? `${fs.max_force_nm.toFixed(1)} Nm` : null}
        say={fs?.source === "SteeringWheelMaxForceNm" ? "read from the file" : "worked out from the file"}
        missing={fs ? fs.reason : READ_BEFORE}
        fine={
          fs?.available
            ? `iRacing's force-feedback strength: the column torque that drives the wheel to full force.${
                fs.source === "SteeringWheelMaxForceNm"
                  ? " The file records it."
                  : " Worked out from how the force-feedback share followed the column torque."
              }${fs.at_full_pct != null ? ` At this setting the wheel was at full force ${fs.at_full_pct.toFixed(1)}% of moving time.` : ""}`
            : undefined
        }
      />
      <Row
        name="Gaps in the record"
        value={rg?.available ? `${rg.gaps ?? 0}` : null}
        say={
          rg?.available
            ? rg.gaps
              ? `${rg.missing_ticks ?? "—"} ticks missing · longest ${rg.longest_gap_ms?.toFixed(0) ?? "—"} ms`
              : "every tick recorded"
            : ""
        }
        missing={rg ? rg.reason : READ_BEFORE}
        fine={
          rg?.available
            ? "Moments the session clock jumped further than one tick while driving. A gap is a stretch iRacing did not write to the file, most often while the PC was busy."
            : undefined
        }
      />
      <Row
        name="Network latency"
        value={nw?.available && nw.median_ms != null ? `${nw.median_ms.toFixed(0)} ms` : null}
        say={
          nw?.available
            ? `median · 99% under ${nw.p99_ms?.toFixed(0) ?? "—"} ms · ${nw.spikes ? `${nw.spikes} spike${nw.spikes === 1 ? "" : "s"}` : "no spikes"}`
            : ""
        }
        missing={nw ? nw.reason : READ_BEFORE}
        fine={
          nw?.available
            ? `The delay to iRacing's server.${nw.spike_threshold_ms != null ? ` A spike is above ${nw.spike_threshold_ms.toFixed(0)} ms.` : ""}${
                nw.max_ms != null ? ` Worst ${nw.max_ms.toFixed(0)} ms.` : ""
              }${nw.quality_median_pct != null ? ` Link quality ${nw.quality_median_pct.toFixed(0)}% (median).` : ""} It affects other cars on track, not how your own inputs reach your car.`
            : undefined
        }
      />
      {ld?.available && ld.channels.length > 0 ? (
        [...ld.channels].sort((a, b) => loadOrder(a.name) - loadOrder(b.name)).map((c) => (
          <Row
            key={c.name}
            name={LOAD_LABEL[c.name] ?? c.channel}
            value={pct(c.median_pct, 0)}
            say={
              c.in_dips_pct != null && c.elsewhere_pct != null && Math.abs(c.in_dips_pct - c.elsewhere_pct) >= 5
                ? `median · ${pct(c.in_dips_pct, 0)} in frame dips, ${pct(c.elsewhere_pct, 0)} elsewhere`
                : `median · busiest 5% ${pct(c.p95_pct, 0)}`
            }
            fine={`${c.channel} while moving. Busiest 5% of moments: ${pct(c.p95_pct, 0)}.${
              c.in_dips_pct != null && c.elsewhere_pct != null
                ? ` In the frame dips ${pct(c.in_dips_pct, 0)}, elsewhere ${pct(c.elsewhere_pct, 0)}: higher in the dips means that part of the PC was working hardest when the frame rate fell.`
                : ""
            }`}
          />
        ))
      ) : (
        <Row name="PC load" value={null} say="" missing={ld ? ld.reason : READ_BEFORE} />
      )}
    </>
  );
}

const LOAD_ORDER = ["cpu_main_thread", "cpu_background", "gpu"];
const loadOrder = (name: string) => (LOAD_ORDER.indexOf(name) + 1 || 99);

/** Where round the lap a place is, in words. */
const lapPlace = (pct: number) =>
  pct < 1.5 || pct > 98.5 ? "at the line" : `${pct.toFixed(0)}% round the lap`;

const LOAD_LABEL: Record<string, string> = {
  cpu_main_thread: "CPU, game thread",
  cpu_background: "CPU, background",
  gpu: "GPU load",
};
