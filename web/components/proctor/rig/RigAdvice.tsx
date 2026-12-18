"use client";

/* Worked out from your rig. Figures about the equipment and its setup, never
 * about the driving (lib/proctor/rigAdvice.ts holds the arithmetic and says
 * where each figure comes from).
 *
 * Two kinds of row, labelled apart:
 *   - geometry: field of view, side-screen angle, pixels per frame. Static
 *     figures from the screen's size and the distance the driver sits from it,
 *     like a calculator's. The distance starts at the drawing's and the row says
 *     so until the driver enters their own.
 *   - the file against the hardware: the max-force setting against the base's
 *     rated torque, the frame rate against the screen's refresh rate, the brake's
 *     own maximum against the kind of sensor the pedal has.
 *
 * A row that lacks what it needs says what that is (pick a screen, open a
 * session) rather than inventing a default product. */

import { useEffect, useState } from "react";

import Fine from "@/components/proctor/lap/Fine";
import Row from "@/components/proctor/rig/ReadingRow";
import Caveat from "@/components/proctor/ui/Caveat";
import Panel from "@/components/proctor/ui/Panel";
import { dim } from "@/lib/proctor/channels";
import {
  VIEW_BEZEL_MM,
  VIEW_DISTANCE_CM,
  type RigLayout,
  type RigPrefs,
  type RigScreens,
} from "@/lib/proctor/rig";
import {
  brakeNote,
  ffbAdvice,
  fieldOfView,
  pixelsPerFrame,
  quickReleaseNote,
  refreshAdvice,
} from "@/lib/proctor/rigAdvice";
import { productName, type RigProduct } from "@/lib/proctor/rigCatalog";
import { useProctor } from "@/lib/proctor/store";

export interface RigPicks {
  base: RigProduct | null;
  wheel: RigProduct | null;
  pedals: RigProduct | null;
  monitors: RigProduct | null;
}

const NO_SESSION = "Open a session to compare it with the file.";

/** A few words on what the brake measures and how much of it was used. */
function brakeSay(sensor: string | null, ceilingPct: number | null): string {
  if (sensor === "potentiometer" || sensor === "hall") return "measures travel, not force";
  if (!sensor) return "";
  return ceilingPct != null ? `measures force · hardest press ${ceilingPct}% of its range` : "measures force";
}
const READ_BEFORE = "Read before this was measured. Upload the file again to see it.";

/** A number box that keeps what is being typed and reports a value only when
 *  it is in range, or null when emptied. */
function NumberField({
  label,
  unit,
  value,
  placeholder,
  range,
  onChange,
}: {
  label: string;
  unit: string;
  value: number | null;
  placeholder: number;
  range: { min: number; max: number };
  onChange: (v: number | null) => void;
}) {
  const [text, setText] = useState(value == null ? "" : String(value));
  useEffect(() => setText(value == null ? "" : String(value)), [value]);
  const n = Number(text);
  const bad = text !== "" && !(Number.isFinite(n) && n >= range.min && n <= range.max);
  return (
    <label className="ra-field">
      <span style={{ color: dim(62) }}>{label}</span>
      <input
        className="input num"
        inputMode="decimal"
        value={text}
        placeholder={String(placeholder)}
        aria-invalid={bad}
        aria-label={`${label} in ${unit}`}
        onChange={(e) => {
          const t = e.target.value.trim();
          setText(t);
          if (t === "") return onChange(null);
          const v = Number(t);
          if (Number.isFinite(v) && v >= range.min && v <= range.max) onChange(Math.round(v * 10) / 10);
        }}
      />
      <span style={{ color: dim(50) }}>{unit}</span>
      {bad && (
        <span className="ra-bad" style={{ color: "var(--ch-warn)" }}>
          {range.min}–{range.max}
        </span>
      )}
    </label>
  );
}

export default function RigAdvice({
  prefs,
  layout,
  screens,
  picks,
  onView,
}: {
  prefs: RigPrefs;
  layout: RigLayout;
  screens: RigScreens;
  picks: RigPicks;
  onView: (view: RigPrefs["view"]) => void;
}) {
  const { bundle } = useProctor();
  const hw = bundle?.hardware ?? null;

  const ownCm = prefs.view.distanceCm[layout.key];
  const distanceM = ownCm != null ? ownCm / 100 : layout.eyeToScreenM;
  const bezelM = (prefs.view.bezelMm ?? 0) / 1000;
  const mon = picks.monitors?.monitor ?? null;
  const fov = mon ? fieldOfView(mon, screens, distanceM, screens === "triple" ? bezelM : 0) : null;
  const px = mon ? pixelsPerFrame(mon, screens) : null;
  const noScreen = picks.monitors ? "The catalogue has no size for this screen." : "Pick a screen to work this out.";
  const whereFrom = ownCm != null ? `at your ${ownCm} cm` : `at the drawing's ${Math.round(layout.eyeToScreenM * 100)} cm`;

  const base = picks.base?.base ?? null;
  const ffb = hw ? ffbAdvice(hw.ffbSetting, base) : null;
  const ffbMissing = !bundle
    ? NO_SESSION
    : !hw
      ? "No hardware readings for this session."
      : !hw.ffbSetting
        ? READ_BEFORE
        : hw.ffbSetting.reason ?? "The max-force setting could not be read.";

  const refresh = hw ? refreshAdvice(hw.frame, mon) : null;
  const refreshMissing = !mon
    ? "Pick a screen to compare its refresh rate."
    : mon.refreshHz == null
      ? "The catalogue has no refresh rate for this screen."
      : !bundle
        ? NO_SESSION
        : !hw?.frame
          ? READ_BEFORE
          : hw.frame.reason ?? `No figure for ${mon.refreshHz} Hz.`;

  const pedals = picks.pedals?.pedals ?? null;
  const brake = pedals ? brakeNote(pedals, hw?.brake_ceiling_pct ?? null) : null;
  const qr = quickReleaseNote(picks.wheel, picks.base);

  const alternatives = hw?.ffbSetting?.alternatives.filter((a) => a.at_full_pct > 0) ?? [];

  return (
    <Panel
      title="Worked out from your rig"
      sub="setup figures, not driving advice"
      foot={
        <Caveat>
          Field of view and pixels are geometry from the screen&rsquo;s size and your distance, not telemetry.
          Product figures come from the catalogue&rsquo;s sources; makers rate torque and force in different
          ways, so check the maker&rsquo;s own sheet before buying anything on them.
        </Caveat>
      }
    >
      <div className="rh-health">
        {!picks.monitors && !picks.base && !picks.pedals && (
          <p className="ra-empty">
            Pick a screen, a wheel base and pedals to see your field of view, the force at your hands and
            what your brake measures.
          </p>
        )}
        {picks.monitors && (
          <>
            <Row
              name="Field of view"
              value={fov ? `${fov.hFovDeg.toFixed(0)}°` : null}
              say={fov ? `across ${screens === "triple" ? "all three" : "the screen"} ${whereFrom} · ${fov.vFovDeg.toFixed(0)}° high` : ""}
              missing={noScreen}
              fine={
                fov
                  ? `The angle the screen${screens === "triple" ? "s" : ""} cover from your eye, worked out from ${productName(picks.monitors!)} (${mon!.diagonalIn}″ ${mon!.aspect.join(":")}${
                      mon!.curveR ? `, ${mon!.curveR}R curve` : ", flat"
                    }). A game set to the same angle draws the world at its real size. iRacing's own slider may count it differently (for one screen, or across all three); check what it measures before copying the number across.${
                      ownCm == null ? " The distance is the drawing's: measure from your eyes to the middle of the screen and enter it below." : ""
                    }`
                  : undefined
              }
            >
              <div className="ra-fields">
                <NumberField
                  label="Eye to screen"
                  unit="cm"
                  value={ownCm}
                  placeholder={Math.round(layout.eyeToScreenM * 100)}
                  range={VIEW_DISTANCE_CM}
                  onChange={(v) => onView({ ...prefs.view, distanceCm: { ...prefs.view.distanceCm, [layout.key]: v } })}
                />
                {screens === "triple" && (
                  <NumberField
                    label="Bezel"
                    unit="mm"
                    value={prefs.view.bezelMm}
                    placeholder={0}
                    range={VIEW_BEZEL_MM}
                    onChange={(v) => onView({ ...prefs.view, bezelMm: v })}
                  />
                )}
              </div>
            </Row>
            {screens === "triple" && (
              <Row
                name="Side screens"
                value={fov?.sideAngleDeg != null ? `${fov.sideAngleDeg.toFixed(0)}°` : null}
                say="each turned in from the centre one"
                missing={noScreen}
                fine="The angle that leaves each side screen facing your eye at the same distance as the centre one, meeting it edge to edge with the bezel you entered."
              />
        )}
        <Row
          name="Pixels per frame"
          value={px != null ? `${(px / 1e6).toFixed(1)} M` : null}
          say={mon?.res ? `${mon.res[0]}×${mon.res[1]}${screens === "triple" ? " × 3" : ""}` : ""}
          missing={picks.monitors ? "The catalogue has no resolution for this screen." : "Pick a screen to work this out."}
          fine="What the graphics card draws for every frame. Three screens are three times the work of one at the same frame rate."
        />
        <Row
          name="Frame rate vs refresh"
          value={refresh ? `${refresh.belowPct.toFixed(1)}%` : null}
          say={
            refresh
              ? `of the driving under the screen's ${refresh.refreshHz} Hz${refresh.medianFps != null ? ` · median ${refresh.medianFps.toFixed(0)} fps` : ""}`
              : ""
          }
          missing={refreshMissing}
          fine={
            refresh
              ? "How much of the moving time the game drew fewer frames than the screen can show. Under the refresh rate, some frames are shown twice and motion looks less smooth."
              : undefined
          }
        />
          </>
        )}
        {picks.base && (
          <Row
            name="Force at your hands"
            value={ffb?.handShare != null ? `${ffb.handShare.toFixed(2)}×` : null}
            say={
              ffb?.handShare != null
                ? `the column's torque, from a ${ffb.baseNm} Nm base at max force ${ffb.maxForceNm?.toFixed(1)} Nm`
                : ""
            }
            missing={
              ffb && ffb.baseNm == null
                ? picks.base
                  ? "The catalogue has no torque figure for this base."
                  : "Pick a wheel base to compare."
                : ffbMissing
            }
            fine={
              ffb?.handShare != null
                ? `The base's rated torque over the max-force setting this file shows: each newton-metre on the car's steering column reaches the rim as about ${ffb.handShare.toFixed(2)}, with the base's own strength at 100%. A lower strength in the base's software scales it down. Rated torque is the maker's figure and not like-for-like across makers.`
                : undefined
            }
          >
            {alternatives.length > 0 && (
              <span>
                Setting for full force:{" "}
                {alternatives
                  .slice()
                  .sort((a, b) => b.at_full_pct - a.at_full_pct)
                  .map((a) => `${a.at_full_pct}% of the time → ${a.max_force_nm.toFixed(1)} Nm`)
                  .join(" · ")}
                <span style={{ marginLeft: 6 }}>
                  <Fine label="What this table is">
                    The max-force setting at which the wheel would have been at full force for that share of
                    this session&rsquo;s moving time, from its own column torque. A different car or track
                    puts different torque through the column.
                  </Fine>
                </span>
              </span>
            )}
          </Row>
        )}
        {picks.pedals && (
          <Row
            name="Brake sensor"
            value={pedals?.brake ?? null}
            say={brakeSay(pedals?.brake ?? null, hw?.brake_ceiling_pct ?? null)}
            missing={picks.pedals ? "The catalogue does not say what this brake measures." : "Pick your pedals."}
            fine={`${brake ?? ""} From the catalogue's figures for the pedal set; the hardest press is your own moving maximum in the open session.`}
          />
        )}
        {qr && (
          <Row
            name="Quick release"
            value="check"
            say={qr}
            fine="A general rule about makers and their quick releases, not a check of these two products."
          />
        )}
      </div>
    </Panel>
  );
}
