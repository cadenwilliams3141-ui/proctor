"use client";

/* Rig. The layout the driver sits in, and what they have said is in each slot.
 *
 * WHERE THE NAMES COME FROM. Proctor cannot detect hardware: nothing in a .ibt
 * names the product behind a channel. So the only thing this screen can show
 * about a rig is what the driver tells it, and that is what the builder is for.
 * They pick a layout, a screen count, and a product for each of the seven
 * slots, and the screen plays it back to them. It is their word, not a reading,
 * and every caveat on the screen says which.
 *
 * THE CATALOGUE. lib/proctor/rigCatalog.ts: some two hundred wheel bases, rims,
 * pedal sets and screens, each with the figures its named sources give (torque,
 * rim size, brake sensor, screen size and refresh rate). A figure no source gave
 * is marked unchecked, and the list says so beside the product. Makers rate
 * torque and force their own ways, which the screen says wherever it uses them.
 *
 * WHERE IT IS KEPT. In this browser's storage and nowhere else. Proctor has no
 * table for a rig yet, so nothing here follows the driver to another device,
 * and nothing downstream reads it.
 *
 * WHAT THE DRAWING DOES WITH IT. The layout, one screen or three, and a slot the
 * driver says is empty, which is left out. Since 2026-12-18 it also follows the
 * product where the catalogue gives a size: the rim's shape and diameter, the
 * screen's diagonal, aspect and curve, the number of pedals. A wheel base is
 * drawn by its torque class, not its exact housing.
 *
 * WORKED OUT FROM YOUR RIG. components/proctor/rig/RigAdvice.tsx: the field of
 * view from the screen and the driver's distance (geometry, labelled as such),
 * and the open session's file against the hardware (max force against the
 * base's torque, frame rate against the refresh rate, the brake's range against
 * its sensor). Hardware setup figures, never driving advice.
 *
 * THE GUIDED SETUP. Started from the one-line invitation at the top of this
 * screen, which stays until it has been through once, or from ?setup=1 (see
 * lib/setup.ts). A first visit no longer opens on it. It is this same
 * screen with a strip across the top and a Back / Next under the picker, not a
 * second builder: what is built during setup is exactly what is edited later.
 *
 * Still left out on purpose, because each would be a figure with nothing
 * behind it:
 *
 *   - no install dates, session counts or wear       nothing records them
 *   - no "add a product by hand"                      nowhere to keep one yet
 *
 * RIG HEALTH. Under the builder, how this session's file says the hardware
 * behaved: brake ceiling, pedal noise, force-feedback clipping, brake bias,
 * then the rig and PC (frame rate, sensor jumps, throttle range, max force,
 * gaps in the record, network latency, PC load), and the watch list. It moved here from the Physics screen in the 2026-12
 * redesign, because it is about the rig, not the driving.
 *
 * The 3D view pulls in three.js, which is most of a megabyte. It is loaded only
 * when this screen opens, so a driver who never comes here never downloads it. */

import { Check, Search } from "lucide-react";
import dynamic from "next/dynamic";
import { createContext, useContext, useEffect, useState } from "react";

import Caveat, { Eyebrow } from "@/components/proctor/ui/Caveat";
import Panel from "@/components/proctor/ui/Panel";
import { dim } from "@/lib/proctor/channels";
import {
  RIG_LAYOUTS,
  RIG_NONE,
  RIG_PREFS_KEY,
  RIG_SLOTS,
  emptySlots,
  parseRigPrefs,
  rigLayout,
  type RigLayoutKey,
  type RigPrefs,
  type RigScreens,
  type RigSlotKey,
} from "@/lib/proctor/rig";
import RigAdvice, { type RigPicks } from "@/components/proctor/rig/RigAdvice";
import RigHealth from "@/components/proctor/rig/RigHealth";
import {
  RIG_SOURCES,
  picked as pickedProduct,
  productName,
  productsFor,
  rigChoice,
  searchProducts,
  type RigChoice,
} from "@/lib/proctor/rigCatalog";
import { useProctor } from "@/lib/proctor/store";
import { stepOf } from "@/lib/setup";

const SCREEN_CHOICES: readonly { key: RigScreens; label: string }[] = [
  { key: "single", label: "One screen" },
  { key: "triple", label: "Triples" },
];

/** What the builder is asking about: the layout, or one of the slots. */
type Step = "layout" | RigSlotKey;
const STEPS: readonly Step[] = ["layout", ...RIG_SLOTS.map((s) => s.key)];

const SOURCES_NOTE =
  "Product figures come from the buying guides listed under Your rig's (i). Makers rate torque and force their own ways, so they are not like-for-like; check the maker's sheet before buying on them. Unchecked means no source gave the figure.";

/* Which layout's poster stands in while three.js is on its way. next/dynamic
   hands its loading component no props, so the layout reaches it this way.
   Null is the moment before the saved choice has been read. */
const PosterLayout = createContext<RigLayoutKey | null>(null);

/* The same box the scene will occupy, already showing the model, so the panel
   does not jump when the 3D view arrives. */
function StagePlaceholder() {
  const layout = useContext(PosterLayout);
  return (
    <div className="rig-stage" data-state="loading">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      {layout && <img className="rig-poster" alt="" src={rigLayout(layout).poster} />}
      <span className="rig-note">loading the 3D view</span>
    </div>
  );
}

const RigScene = dynamic(() => import("@/components/proctor/views/RigScene"), {
  ssr: false,
  loading: StagePlaceholder,
});

/* One line of the rig as the driver has described it. */
function RigRow({
  label,
  value,
  said,
  active,
  onClick,
}: {
  label: string;
  value: string;
  /** False while the driver has not answered: the value is then a placeholder. */
  said: boolean;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button type="button" className="rig-row" data-active={active} aria-pressed={active} onClick={onClick}>
      <span className="rig-row-label">{label}</span>
      <span className="rig-row-value" data-said={said}>
        {value}
      </span>
    </button>
  );
}

/* One thing that can be picked for the step in hand. */
function Option({
  title,
  make,
  note,
  unchecked,
  active,
  onClick,
}: {
  title: string;
  make?: string;
  note?: string;
  /** Some figure on this line came from no named source. */
  unchecked?: boolean;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button type="button" className="rig-opt" data-active={active} aria-pressed={active} onClick={onClick}>
      <span className="rig-opt-main">
        {make && <span className="rig-opt-make">{make}</span>}
        <span className="rig-opt-name">
          {title}
          {unchecked && (
            <span className="rig-opt-unchecked" title="No named source gave this figure; check the maker's sheet.">
              unchecked
            </span>
          )}
        </span>
      </span>
      {note && <span className="rig-opt-note">{note}</span>}
      <Check className="rig-opt-check" size={14} strokeWidth={2} aria-hidden />
    </button>
  );
}

function choiceText(choice: RigChoice): string {
  if (choice.state === "product") return productName(choice.product);
  return choice.state === "none" ? "none fitted" : "not chosen";
}

export default function HardwareScreen() {
  const { state, dispatch, setupDone } = useProctor();
  const guided = state.setup === "rig";

  const [step, setStep] = useState<Step | null>(guided ? "layout" : null);
  /* What the driver has typed to narrow the list. A new slot starts unfiltered. */
  const [query, setQuery] = useState("");
  useEffect(() => setQuery(""), [step]);
  // A setup started from this screen begins at the top of the walk as well.
  useEffect(() => {
    if (guided) setStep("layout");
  }, [guided]);

  /* Null until the saved rig has been read, which can only happen in the
     browser. Starting on a default and correcting it a moment later would draw
     the wrong rig first, and would not match what the server rendered. */
  const [prefs, setPrefs] = useState<RigPrefs | null>(null);
  useEffect(() => {
    let raw: string | null = null;
    try {
      raw = localStorage.getItem(RIG_PREFS_KEY);
    } catch {
      /* storage is switched off: the defaults stand */
    }
    setPrefs(parseRigPrefs(raw));
  }, []);

  function save(next: RigPrefs) {
    setPrefs(next);
    try {
      localStorage.setItem(RIG_PREFS_KEY, JSON.stringify(next));
    } catch {
      /* the rig lasts until the page is closed, which is all it can do */
    }
  }

  /* In the guided setup an answer moves on to the next question. Outside it,
     the driver is editing one thing and stays where they are. */
  function answered(from: Step) {
    if (!guided) return;
    const next = STEPS[STEPS.indexOf(from) + 1];
    if (next) setStep(next);
  }

  /* The setup ends where it ran: on this screen, with the rig just built in
     front of the driver. It used to go on to the Lap screen, when a first
     visit opened on the setup and the laps were what was being waited for. */
  function finish() {
    dispatch({ t: "setup", step: null });
  }

  const layout = prefs ? rigLayout(prefs.layout) : null;
  const screens = prefs && layout ? prefs.screens[layout.key] : null;
  const slot = RIG_SLOTS.find((s) => s.key === step) ?? null;
  const choiceFor = (key: RigSlotKey): RigChoice =>
    prefs && layout ? rigChoice(key, layout.key, prefs.parts[key]) : { state: "unset" };
  const saidCount = RIG_SLOTS.filter((s) => choiceFor(s.key).state !== "unset").length;

  const stepIndex = step ? STEPS.indexOf(step) : -1;
  const stepAnswered = step === "layout" || (slot != null && choiceFor(slot.key).state !== "unset");
  const allOptions = slot && layout ? productsFor(slot.key, layout.key) : [];
  const options = searchProducts(allOptions, query);
  const picked = slot ? choiceFor(slot.key) : null;
  const picks: RigPicks = {
    base: pickedProduct(choiceFor("wheelbase")),
    wheel: pickedProduct(choiceFor("rim")),
    pedals: pickedProduct(choiceFor("pedals")),
    monitors: pickedProduct(choiceFor("monitors")),
  };

  const setPart = (key: RigSlotKey, id: string | null) => {
    if (!prefs) return;
    save({ ...prefs, parts: { ...prefs.parts, [key]: id } });
    if (id != null) answered(key);
  };

  return (
    <div
      className="scrollpane screen-pad"
      style={{ flex: 1, minHeight: 0, padding: "var(--space-6)" }}
    >
      {!guided && !setupDone && (
        <section className="rig-guide rig-invite" aria-label="Describe your rig">
          <span className="rig-guide-text">Your rig is not described yet.</span>
          <button type="button" className="btn btn-primary" onClick={() => dispatch({ t: "setup", step: "rig" })}>
            Build your rig
          </button>
        </section>
      )}

      {guided && (
        <section className="rig-guide" aria-label="Setup">
          <div className="rig-guide-text">
            <Eyebrow color="var(--ch-a)">Setup · {stepOf("rig")}</Eyebrow>
            <div className="rig-guide-title">Build your rig</div>
            <p>
              Pick the layout you drive from, then say what is in each slot. Skip any you are not
              sure of: all of it can be changed later, on this screen.
            </p>
          </div>
          <span className="rig-guide-count">
            <span className="num">{saidCount}</span> of <span className="num">{RIG_SLOTS.length}</span>{" "}
            slots answered
          </span>
          <button type="button" className="btn btn-primary" onClick={finish}>
            {saidCount === 0 ? "Skip for now" : "Finish"}
          </button>
        </section>
      )}

      <div className="rig-split">
        <Panel
          title="Rig layout"
          sub={`${RIG_SLOTS.length} mounting slots`}
          right={<Eyebrow>{slot ? slot.label : "click a part"}</Eyebrow>}
          foot={
            <Caveat>
              Drawn to realistic proportions. The rim, pedals and screens follow the catalogue&rsquo;s
              sizes where it has them; a wheel base is drawn by its torque class. The road on the
              screens is decoration, not a replay of a session.
            </Caveat>
          }
        >
          <div className="rig-tools">
            <div className="seg" role="group" aria-label="Layout">
              {RIG_LAYOUTS.map((l) => (
                <button
                  key={l.key}
                  type="button"
                  className="seg-opt"
                  title={l.blurb}
                  data-active={layout?.key === l.key}
                  aria-pressed={layout?.key === l.key}
                  disabled={!prefs}
                  onClick={() => prefs && save({ ...prefs, layout: l.key })}
                >
                  {l.label}
                </button>
              ))}
            </div>
            <div className="seg" role="group" aria-label="Screens">
              {SCREEN_CHOICES.map((c) => (
                <button
                  key={c.key}
                  type="button"
                  className="seg-opt"
                  data-active={screens === c.key}
                  aria-pressed={screens === c.key}
                  disabled={!prefs}
                  onClick={() =>
                    prefs && layout && save({ ...prefs, screens: { ...prefs.screens, [layout.key]: c.key } })
                  }
                >
                  {c.label}
                </button>
              ))}
            </div>
          </div>

          <PosterLayout.Provider value={layout?.key ?? null}>
            {prefs && layout && screens ? (
              <RigScene
                layout={layout.key}
                screens={screens}
                absent={emptySlots(prefs.parts)}
                hardware={{
                  rim: picks.wheel?.rim ?? null,
                  base: picks.base?.base ?? null,
                  pedals: picks.pedals?.pedals ?? null,
                  monitor: picks.monitors?.monitor ?? null,
                }}
                selected={slot?.key ?? null}
                onSelect={setStep}
              />
            ) : (
              <StagePlaceholder />
            )}
          </PosterLayout.Provider>
        </Panel>

        <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-4)", minWidth: 0 }}>
          <Panel
            title="Your rig"
            sub="as you described it"
            foot={
              <Caveat>
                This is what you have told this browser, not something Proctor detected, and it is
                kept here only. &ldquo;Not chosen&rdquo; means you have not said. It does not mean
                nothing is mounted there, and it does not mean a reading is zero.
                <span style={{ display: "block", marginTop: 8 }}>{SOURCES_NOTE}</span>
                {Object.values(RIG_SOURCES).map((src) => (
                  <span key={src} style={{ display: "block" }}>
                    · {src}
                  </span>
                ))}
              </Caveat>
            }
          >
            <div style={{ display: "flex", flexDirection: "column", gap: 1 }}>
              <RigRow
                label="Layout"
                value={layout ? layout.label : "…"}
                said={layout != null}
                active={step === "layout"}
                onClick={() => setStep("layout")}
              />
              {RIG_SLOTS.map((s) => {
                const choice = choiceFor(s.key);
                return (
                  <RigRow
                    key={s.key}
                    label={s.label}
                    value={choiceText(choice)}
                    said={choice.state !== "unset"}
                    active={step === s.key}
                    onClick={() => setStep(s.key)}
                  />
                );
              })}
            </div>
            {!guided && setupDone && (
              <div className="rig-again">
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => dispatch({ t: "setup", step: "rig" })}
                >
                  Run the guided setup again
                </button>
              </div>
            )}
          </Panel>

          <Panel
            title={step === "layout" ? "Layout" : slot ? slot.label : "Nothing selected"}
            sub={
              step === "layout"
                ? "what the rig is built on"
                : slot && picked
                  ? choiceText(picked)
                  : undefined
            }
          >
            {step == null && (
              <p style={{ margin: 0, fontSize: 12, lineHeight: 1.6, color: dim(58), textWrap: "pretty" }}>
                Click a part to say what you have.
              </p>
            )}

            {step === "layout" && (
              <div className="rig-opts">
                {RIG_LAYOUTS.map((l) => (
                  <Option
                    key={l.key}
                    title={l.label}
                    note={l.blurb}
                    active={layout?.key === l.key}
                    onClick={() => {
                      if (!prefs) return;
                      save({ ...prefs, layout: l.key });
                      answered("layout");
                    }}
                  />
                ))}
              </div>
            )}

            {slot && (
              <>
                {slot.key === "monitors" && (
                  <div className="rig-count">
                    <span>How many</span>
                    <div className="seg" role="group" aria-label="How many screens">
                      {SCREEN_CHOICES.map((c) => (
                        <button
                          key={c.key}
                          type="button"
                          className="seg-opt"
                          data-active={screens === c.key}
                          aria-pressed={screens === c.key}
                          disabled={!prefs}
                          onClick={() =>
                            prefs &&
                            layout &&
                            save({ ...prefs, screens: { ...prefs.screens, [layout.key]: c.key } })
                          }
                        >
                          {c.label}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {allOptions.length > 8 && (
                  <label className="rig-search">
                    <Search size={13} strokeWidth={2} aria-hidden />
                    <input
                      className="input"
                      type="search"
                      value={query}
                      placeholder={`Search ${allOptions.length} ${slot.label.toLowerCase()}`}
                      aria-label={`Search ${slot.label.toLowerCase()}`}
                      onChange={(e) => setQuery(e.target.value)}
                    />
                  </label>
                )}

                <div className="rig-opts scrollpane">
                  {options.map((p) => (
                    <Option
                      key={p.id}
                      title={p.model}
                      make={p.make}
                      note={p.kind}
                      unchecked={p.unchecked}
                      active={picked?.state === "product" && picked.product.id === p.id}
                      onClick={() => setPart(slot.key, p.id)}
                    />
                  ))}
                  {options.length === 0 && (
                    <p className="rig-none">Nothing matches &ldquo;{query}&rdquo;.</p>
                  )}
                  {slot.optional && (
                    <Option
                      title="None fitted"
                      note="leaves it out of the drawing"
                      active={picked?.state === "none"}
                      onClick={() => setPart(slot.key, RIG_NONE)}
                    />
                  )}
                </div>

                {picked && picked.state !== "unset" && (
                  <button type="button" className="rig-clear" onClick={() => setPart(slot.key, null)}>
                    Clear this answer
                  </button>
                )}

                <Caveat>
                  Picking one records what you said: nothing in a .ibt names the product behind a
                  channel. {SOURCES_NOTE}
                </Caveat>
              </>
            )}

            {guided && step && (
              <div className="rig-nav">
                <span>
                  <span className="num">{stepIndex + 1}</span> of <span className="num">{STEPS.length}</span>
                </span>
                <span style={{ flex: 1 }} />
                <button
                  type="button"
                  className="btn btn-secondary"
                  disabled={stepIndex <= 0}
                  onClick={() => setStep(STEPS[stepIndex - 1])}
                >
                  Back
                </button>
                {stepIndex < STEPS.length - 1 ? (
                  <button type="button" className="btn btn-primary" onClick={() => setStep(STEPS[stepIndex + 1])}>
                    {stepAnswered ? "Next" : "Skip this one"}
                  </button>
                ) : (
                  <button type="button" className="btn btn-primary" onClick={finish}>
                    Finish
                  </button>
                )}
              </div>
            )}
          </Panel>
        </div>
      </div>

      {!guided && prefs && layout && screens && (
        <div className="rig-below">
          <RigAdvice
            prefs={prefs}
            layout={layout}
            screens={screens}
            picks={picks}
            onView={(view) => save({ ...prefs, view })}
          />
          <RigHealth />
        </div>
      )}
    </div>
  );
}
