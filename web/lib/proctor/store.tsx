"use client";

/* One store for the whole analysis surface.
 *
 * Two deliberate omissions, both for the same reason — a state update at 60fps
 * re-renders the subtree, and a re-render that changes an element's `animation`
 * string restarts every entrance animation on screen:
 *
 *   - `liveIdx` is NOT here. The Live screen owns its own rAF loop and local
 *     state, so a playing sweep re-renders one screen instead of the app.
 *   - The KPI count-up writes to refs, not through here. See MapDelta.
 *
 * `cursor` IS here, because the shared cursor has to survive a tab change —
 * switching between Line and Braking must not lose your place. Everything
 * derived from it is cheap; the expensive path strings are memoised on
 * (lapA, lapB) so a pointer move never rebuilds a 900-point polyline.
 */

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  type ReactNode,
} from "react";

import { gridProblem, optionKey, whoForAgainst, whoForLap, type LapWho } from "@/lib/proctor/against";
import { data } from "@/lib/proctor/data-source";
import { IDEAL_LAP, IDEAL_SESSION, idealAgainstLap, joinIdealLap, type JoinedLap } from "@/lib/proctor/ideal";
import { isNavigation, readAddress, writeAddress, type Address, type AddressVs } from "@/lib/proctor/address";
import { buildLedger } from "@/lib/proctor/ledger";
import { limitsLap, MIN_LIMITS_LAPS, type LimitsLap } from "@/lib/proctor/limits";
import { coarserOf, positionResolution, type PositionResolution } from "@/lib/proctor/line";
import { openingLaps, type Opening } from "@/lib/proctor/opening";
import { deriveReadiness, type Readiness } from "@/lib/proctor/readiness";
import type { AgainstLap, AgainstOption, Corner, CornerLedger, SessionBundle, Trace } from "@/lib/proctor/types";
import { isUsable } from "@/lib/proctor/types";
import { loadedFor, type Loaded } from "@/lib/proctor/loaded";
import { SETUP_COOKIE, SETUP_DONE, SETUP_PARAM, type SetupStep } from "@/lib/setup";

import { isLapTab, type LapPage, type LapTab, type Screen, type ThrottleView } from "@/lib/proctor/screens";

export {
  LAP_PAGES,
  LAP_TABS,
  SCREENS,
  THROTTLE_VIEWS,
  type LapPage,
  type LapTab,
  type Screen,
  type ThrottleView,
} from "@/lib/proctor/screens";

export interface ProctorState {
  /** Which session the whole surface is reading. "latest" is resolved
   *  server-side to the newest ingested session — the shell has to open on
   *  something before the driver has picked anything, and the session they
   *  just drove is the one they came to look at. */
  sessionId: string;
  screen: Screen;
  /** The Lap screen's page: the overview, or one pillar's traces (2026-12-18). */
  page: LapPage;
  /** The Corner by corner panel's tab. Opening a pillar's page moves it to
   *  that pillar too, so the panel follows where the driver went looking. */
  tab: LapTab;
  /** Which of the Throttle tab's views is showing. Kept here, not in the tab,
   *  because the car picker opens it: the engine is RPM, the gearbox Gears. */
  throttleView: ThrottleView;
  lapA: number | null;
  lapB: number | null;
  /** 0..1 along the lap. */
  cursor: number;
  /** null falls back to the biggest loss rather than showing nothing. */
  selCorner: number | null;
  /** The corner every view is zoomed to (corner focus, 2026-12-18): the map,
   *  the traces, the pages and the card all look at it. null: the whole lap.
   *  Unlike the selection it survives a change of lap, because comparing lap
   *  after lap at one corner is what it is for; a new session clears it. */
  focus: number | null;
  /** The guided setup's current step, or null when it is not running. It
   *  happens ON the Rig screen, with a strip across the top that walks the
   *  driver through it, so there is one rig builder and not a second copy of
   *  it that only exists during setup. */
  setup: SetupStep | null;
  /** Which slot the Laps panel assigns to on the next click.
   *
   *  Lap A used to be pinned to the reference lap with no way to move it, so
   *  two thirds of the comparisons a driver might want could not be asked for:
   *  lap 7 against lap 12 was unreachable when neither was the fastest. Both
   *  slots are selectable now, and this is which one is being set. */
  pick: "A" | "B";
  /** Lap A from OUTSIDE the session (Phase 2): another driver's reference lap
   *  or the driver's own best from another session, same car and layout. null:
   *  lap A is `lapA`, one of this session's. Picking a lap for slot A from the
   *  rail clears it; so does opening another session. */
  against: { session: string; lap: number } | null;
  /** A stretch of the lap the driver highlighted on the Whole lap panel, as
   *  lap fractions (lib/proctor/stretch.ts). It stays put across a change of
   *  lap, so one stretch can be read against lap after lap; a new session
   *  clears it. */
  stretch: { from: number; to: number } | null;
}

type Action =
  | { t: "session"; id: string }
  | { t: "screen"; screen: Screen }
  /* A tab, and optionally the corner to look at in it: a report-card row
     opens its tab on the corner its sentence is about. */
  | { t: "tab"; tab: LapTab; corner?: number | null; view?: ThrottleView; at?: number }
  /* A page of the Lap screen, and optionally the corner to look at on it: a
     report-card row opens its pillar's page on the corner it is about. */
  | { t: "page"; page: LapPage; corner?: number | null; at?: number }
  | { t: "throttleView"; view: ThrottleView }
  | { t: "lapA"; lap: number }
  | { t: "lapB"; lap: number }
  | { t: "cursor"; cursor: number }
  /* `at` moves the cursor with the selection: picking a corner puts the
     cursor on its apex, so every view lands on the same place. */
  | { t: "corner"; id: number | null; at?: number }
  /* Focus a corner (null: back to the whole lap), the cursor to its apex. */
  | { t: "focus"; id: number | null; at?: number }
  | { t: "setup"; step: SetupStep | null }
  | { t: "pick"; which: "A" | "B" }
  | { t: "initLaps"; a: number; b: number | null }
  | { t: "against"; pick: { session: string; lap: number } | null }
  | { t: "stretch"; stretch: { from: number; to: number } | null }
  /* The browser's back or forward button: the screen, tab and session the
     address now names. The laps it names follow once the session's laps are
     in (the opening-laps effect in the provider). */
  | { t: "restore"; addr: Address };

/** Select a corner and put the cursor on its apex. */
export function pickCorner(corners: Corner[], id: number | null): Action {
  const c = id == null ? null : corners.find((k) => k.id === id);
  return { t: "corner", id, at: c?.apex_pct };
}

/** Focus a corner, or the whole lap with null, and put the cursor on its apex. */
export function focusCorner(corners: Corner[], id: number | null): Action {
  const c = id == null ? null : corners.find((k) => k.id === id);
  return { t: "focus", id: c ? c.id : null, at: c?.apex_pct };
}

function reducer(s: ProctorState, a: Action): ProctorState {
  switch (a.t) {
    case "session":
      // A different session shares nothing with the one before it: lap 4 of
      // yesterday's race is not lap 4 of this one, and carrying the selection
      // across would put a stale lap number against a new set of traces.
      if (a.id === s.sessionId) return { ...s, screen: "lap", setup: null };
      return {
        ...s,
        sessionId: a.id,
        screen: "lap",
        setup: null,
        lapA: null,
        lapB: null,
        selCorner: null,
        focus: null,
        against: null,
        stretch: null,
      };
    case "screen":
      /* Walking off to another screen in the middle of the rig step is an
         answer: not now. The setup ends there rather than following the driver
         round the app or dragging them back. */
      return {
        ...s,
        screen: a.screen,
        setup: s.setup === "rig" && a.screen !== "rig" ? null : s.setup,
      };
    case "tab":
      // The laps, cursor and corner persist across a tab change unless the
      // click named a corner. Switching how you look at the lap must not lose
      // your place.
      return {
        ...s,
        tab: a.tab,
        throttleView: a.view ?? s.throttleView,
        selCorner: a.corner !== undefined ? a.corner : s.selCorner,
        cursor: a.at ?? s.cursor,
      };
    case "page":
      // Like a tab: the laps, cursor and corner stay unless a corner was named.
      return {
        ...s,
        page: a.page,
        tab: isLapTab(a.page) ? a.page : s.tab,
        selCorner: a.corner !== undefined ? a.corner : s.selCorner,
        cursor: a.at ?? s.cursor,
      };
    case "throttleView":
      return { ...s, throttleView: a.view };
    /* Picking a lap that is already in the other slot SWAPS them rather than
       putting the same lap on both sides. A lap compared against itself is a
       flat delta trace and an empty ledger, which reads as a bug. */
    case "lapA":
      // A lap of this session for slot A replaces any lap from outside it.
      if (s.against) return { ...s, lapA: a.lap === s.lapB ? s.lapA : a.lap, against: null, selCorner: null };
      if (a.lap === s.lapB) return { ...s, lapA: a.lap, lapB: s.lapA, selCorner: null };
      return { ...s, lapA: a.lap, selCorner: null };
    case "lapB":
      // A new comparison lap invalidates the corner selection: the corner that
      // cost the most against the old lap is not the one that costs most now.
      if (a.lap === s.lapA) return { ...s, lapB: a.lap, lapA: s.lapB, selCorner: null };
      return { ...s, lapB: a.lap, selCorner: null };
    case "pick":
      return { ...s, pick: a.which };
    case "cursor":
      return { ...s, cursor: a.cursor };
    case "corner":
      return { ...s, selCorner: a.id, cursor: a.at ?? s.cursor };
    case "focus":
      return { ...s, focus: a.id, selCorner: a.id ?? s.selCorner, cursor: a.at ?? s.cursor };
    case "setup":
      // The rig step is the Rig screen, so entering it goes there.
      if (a.step === "rig") return { ...s, setup: "rig", screen: "rig" };
      return { ...s, setup: a.step };
    case "initLaps":
      return { ...s, lapA: a.a, lapB: a.b };
    case "against":
      return { ...s, against: a.pick, selCorner: null };
    case "stretch":
      return { ...s, stretch: a.stretch };
    case "restore": {
      const id = a.addr.session ?? "latest";
      // The laps are cleared even for the same session, so the opening-laps
      // effect runs again and puts back the ones the address names.
      const laps = { lapA: null, lapB: null, against: null, selCorner: null };
      const base = id === s.sessionId ? { ...s, ...laps } : { ...s, ...laps, sessionId: id, stretch: null, focus: null };
      return { ...base, screen: a.addr.screen, page: a.addr.page, tab: a.addr.tab, setup: null };
    }
    default:
      return s;
  }
}

const PLAIN_ADDRESS: Address = { screen: "lap", page: "overview", tab: "braking", session: null, a: null, b: null, vs: null };

const INITIAL: ProctorState = {
  sessionId: "latest",
  screen: "lap",
  page: "overview",
  tab: "braking",
  throttleView: "throttle",
  lapA: null,
  lapB: null,
  cursor: 0.34,
  selCorner: null,
  focus: null,
  setup: null,
  pick: "B",
  against: null,
  stretch: null,
};

interface Ctx {
  state: ProctorState;
  dispatch: (a: Action) => void;
  bundle: SessionBundle | null;
  /** Load error, surfaced as a finding rather than an empty screen. */
  error: string | null;
  /** The driver's own fastest clean lap. */
  referenceLap: number | null;
  cleanLaps: number[];
  /** The laps the session opened on, and on what basis (lib/proctor/opening.ts). */
  opening: Opening | null;
  traceA: Trace | null;
  traceB: Trace | null;
  ledger: CornerLedger | null;
  /** Whether a comparison view can draw, and if not, why not. */
  readiness: Readiness;
  /** The selected corner, falling back to the biggest single loss. */
  selectedCornerId: number | null;
  /** Name a corner on this layout; an empty name clears the driver's name.
   *  Resolves once saved; throws with a sentence when it could not be. */
  renameCorner: (corner: Corner, name: string) => Promise<void>;
  /** What lap A can be from outside the session. null while loading. */
  againstOptions: AgainstOption[] | null;
  /** Why the options or the picked lap could not be had. */
  againstError: string | null;
  /** The outside lap now in slot A, once loaded. The joined ideal lap counts
   *  as one: it is not any single lap of this session. */
  againstLap: AgainstLap | null;
  /** This session's ideal lap joined into one lap (lib/proctor/ideal.ts), for
   *  the picker to offer as lap A. null with fewer than two clean laps. */
  idealJoined: JoinedLap | null;
  /** "Your limits lap" (lib/proctor/limits.ts): a model built from the
   *  session's quickest clean laps. Never lap A, never graded. */
  limits: LimitsLap | null;
  /** Why there is no limits lap, when there is none. */
  limitsMissing: string | null;
  /** True while a picked outside lap is still on its way. */
  againstLoading: boolean;
  /** Ask again for the options, e.g. after a reference lap was added. */
  refreshAgainst: () => void;
  /** Lap A and lap B as every view names them (against.ts). */
  whoA: LapWho | null;
  whoB: LapWho | null;
  /** The driver's own best clean lap of this session: what grades measure
   *  against whatever lap A is. */
  traceOwn: Trace | null;
  /** The coarser of lap A's and lap B's position grids. */
  lineResolution: PositionResolution | null;
  /** Whether the guided rig setup has been through on this browser: finished,
   *  skipped or walked away from. Until it has, the Rig screen invites it. */
  setupDone: boolean;
}

const ProctorCtx = createContext<Ctx | null>(null);

export function ProctorProvider({
  address = PLAIN_ADDRESS,
  initialSetup = null,
  initialSetupDone = false,
  children,
}: {
  /** What the address asked to open on (lib/proctor/address.ts): screen, tab,
   *  and a session with its laps, read on the server for the first render. */
  address?: Address;
  /** The setup step this visit opens on, decided on the server from a cookie
   *  (lib/setup.ts). */
  initialSetup?: SetupStep | null;
  /** Whether the setup cookie says it has been through, read on the server. */
  initialSetupDone?: boolean;
  children: ReactNode;
}) {
  const [state, dispatch] = useReducer(reducer, {
    ...INITIAL,
    sessionId: address.session ?? "latest",
    screen: initialSetup === "rig" ? "rig" : address.screen,
    page: address.page,
    tab: address.tab,
    setup: initialSetup,
  });
  /* Laps the address named, waiting for their session's laps to load. Taken
     once, by the opening-laps effect below, and only for that session. */
  const wanted = useRef<Address | null>(address.session != null ? address : null);
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const bundle = loadedFor(loaded, state.sessionId);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    /* Drop the previous session's bundle before the next one lands. Holding it
       would show one session's laps under another session's header for as long
       as the fetch takes — the loading state has to be empty, not stale. */
    setLoaded(null);
    setError(null);
    data
      .loadSession(state.sessionId)
      .then((b) => {
        if (!live) return;
        setLoaded({ id: state.sessionId, bundle: b });
      })
      .catch((e) => live && setError(String(e?.message ?? e)));
    return () => {
      live = false;
    };
  }, [state.sessionId]);

  const cleanLaps = useMemo(
    () => (bundle ? bundle.laps.filter(isUsable).map((l) => l.lap_number) : []),
    [bundle],
  );

  const referenceLap = useMemo(() => {
    if (!bundle || cleanLaps.length === 0) return null;
    return cleanLaps.reduce((best, n) => {
      const t = bundle.laps.find((l) => l.lap_number === n)?.lap_time_s ?? Infinity;
      const bt = bundle.laps.find((l) => l.lap_number === best)?.lap_time_s ?? Infinity;
      return t < bt ? n : best;
    }, cleanLaps[0]);
  }, [bundle, cleanLaps]);

  /* The two laps the session opens on (lib/proctor/opening.ts): the quickest
     clean lap against the typical (middle) clean lap; or, short of two clean
     laps, the session's complete laps, which then say they are not clean. */
  const opening = useMemo<Opening | null>(
    () => (bundle ? openingLaps(bundle.laps, (n) => bundle.traces[n] != null) : null),
    [bundle],
  );
  useEffect(() => {
    if (!opening || !bundle || state.lapA != null) return;
    // Laps the address named, if they are this session's and have traces;
    // otherwise the laps the session opens on.
    const w = wanted.current?.session === String(bundle.session.id) ? wanted.current : null;
    if (w) wanted.current = null;
    const drawn = (n: number | null | undefined): n is number => n != null && bundle.traces[n] != null;
    const a = w && drawn(w.a) ? w.a : opening.a;
    if (a == null) return;
    const b = w && drawn(w.b) && w.b !== a ? w.b : opening.b !== a ? opening.b : null;
    dispatch({ t: "initLaps", a, b });
    if (w?.vs) {
      const pick = w.vs.kind === "ideal" ? { session: IDEAL_SESSION, lap: IDEAL_LAP } : { session: w.vs.session, lap: w.vs.lap };
      dispatch({ t: "against", pick });
    }
  }, [opening, bundle, state.lapA]);

  /* The address bar follows the screen, page, tab, session and laps
     (lib/proctor/address.ts). A new screen, page or session is a step the
     back button undoes; a new tab or lap replaces the entry. The laps, and the
     session they belong to, are written only once they are not the ones the
     session opens on: a plain visit keeps a plain address. */
  const openedId = bundle ? String(bundle.session.id) : null;
  const shown = useMemo<Address>(() => {
    const vs: AddressVs | null = state.against
      ? state.against.session === IDEAL_SESSION
        ? { kind: "ideal" }
        : { kind: "lap", session: state.against.session, lap: state.against.lap }
      : null;
    const moved =
      vs != null || (opening != null && state.lapA != null && (state.lapA !== opening.a || state.lapB !== opening.b));
    const session = state.sessionId !== "latest" ? state.sessionId : moved ? openedId : null;
    return {
      screen: state.screen,
      page: state.page,
      tab: state.tab,
      session,
      a: moved ? state.lapA : null,
      b: moved ? state.lapB : null,
      vs,
    };
  }, [state.screen, state.page, state.tab, state.sessionId, state.lapA, state.lapB, state.against, opening, openedId]);
  const written = useRef<Address>(address);
  useEffect(() => {
    // Laps still to be put back from the address for the session on its way
    // in: writing now would drop them. (Not once that session has failed to
    // load, or the driver has gone to another.)
    if (wanted.current && wanted.current.session === state.sessionId && error == null) return;
    const url = new URL(window.location.href);
    const keep = url.searchParams.has(SETUP_PARAM) ? ([[SETUP_PARAM, url.searchParams.get(SETUP_PARAM) ?? ""]] as [string, string][]) : [];
    const next = writeAddress(shown, keep);
    if (next === url.search) {
      written.current = shown;
      return;
    }
    // "latest" and the session it opened are the same place.
    const was = { ...written.current, session: written.current.session ?? openedId };
    const now = { ...shown, session: shown.session ?? openedId };
    const target = `${url.pathname}${next}${url.hash}`;
    if (isNavigation(was, now)) window.history.pushState(null, "", target);
    else window.history.replaceState(null, "", target);
    written.current = shown;
  }, [shown, openedId, state.sessionId, error]);
  useEffect(() => {
    const back = () => {
      const addr = readAddress(new URLSearchParams(window.location.search));
      wanted.current = addr.session != null ? addr : null;
      written.current = addr;
      dispatch({ t: "restore", addr });
    };
    window.addEventListener("popstate", back);
    return () => window.removeEventListener("popstate", back);
  }, []);

  /* Laps from outside the session. The options load with the session; the
     picked lap loads when picked. Until it lands, slot A keeps showing the
     session's own lap, named as such: every name below follows the lap that
     is actually drawn, never the one that was asked for. */
  /* The ideal lap as one lap: built from the same clean laps and the same
     best lap the card adds the ideal time up from, so the two always agree. */
  const idealJoined = useMemo<JoinedLap | null>(() => {
    if (!bundle || referenceLap == null) return null;
    const best = bundle.traces[referenceLap];
    if (!best) return null;
    const clean = cleanLaps.map((n) => bundle.traces[n]).filter((t): t is Trace => t != null);
    return joinIdealLap(bundle.corners, clean, bundle.events, best.lap_time_s);
  }, [bundle, cleanLaps, referenceLap]);
  /* The limits lap: a model from the same clean laps, built once per
     session. It depends on nothing the driver picks. */
  const [limits, limitsMissing] = useMemo<[LimitsLap | null, string | null]>(() => {
    if (!bundle) return [null, null];
    const clean = cleanLaps.map((n) => bundle.traces[n]).filter((t): t is Trace => t != null);
    if (clean.length < MIN_LIMITS_LAPS) {
      return [null, `The limits lap needs ${MIN_LIMITS_LAPS} clean laps. This session has ${clean.length}.`];
    }
    const model = limitsLap(bundle.corners, clean);
    return model ? [model, null] : [null, "The limits lap could not be built: these laps carry no path, or not on one grid."];
  }, [bundle, cleanLaps]);
  const idealA = useMemo(
    () => (idealJoined && bundle ? idealAgainstLap(idealJoined, bundle.metrics, bundle.slipsComplete !== false) : null),
    [idealJoined, bundle],
  );

  const [againstOptions, setAgainstOptions] = useState<AgainstOption[] | null>(null);
  const [againstLap, setAgainstLap] = useState<AgainstLap | null>(null);
  const [againstError, setAgainstError] = useState<string | null>(null);
  const [optionsTick, setOptionsTick] = useState(0);
  const refreshAgainst = useCallback(() => setOptionsTick((t) => t + 1), []);
  const openId = bundle?.session.id ?? null;

  useEffect(() => {
    setAgainstOptions(null);
    if (openId == null) return;
    let live = true;
    data
      .compareOptions(openId)
      .then((o) => live && setAgainstOptions(o))
      .catch((e) => {
        if (!live) return;
        setAgainstOptions([]);
        setAgainstError(String(e?.message ?? e));
      });
    return () => {
      live = false;
    };
  }, [openId, optionsTick]);

  const pickKey = state.against ? `${state.against.session}:${state.against.lap}` : null;
  useEffect(() => {
    if (!state.against || openId == null || !bundle) {
      setAgainstLap(null);
      return;
    }
    const want = state.against;
    // The ideal lap is built here, from this session's own laps: nothing to fetch.
    if (want.session === IDEAL_SESSION) {
      setAgainstLap(null);
      return;
    }
    let live = true;
    setAgainstError(null);
    data
      .loadAgainst(openId, want.session, want.lap)
      .then((lap) => {
        if (!live) return;
        const problem = gridProblem(lap.trace, bundle.gridSize);
        if (problem) {
          setAgainstError(problem);
          dispatch({ t: "against", pick: null });
          return;
        }
        setAgainstLap(lap);
      })
      .catch((e) => {
        if (!live) return;
        // Back to the session's own lap A, with the reason on screen.
        setAgainstError(String(e?.message ?? e));
        dispatch({ t: "against", pick: null });
      });
    return () => {
      live = false;
    };
    // bundle is read for its grid size only; the pick and the session decide.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pickKey, openId]);

  const pickedIdeal = state.against?.session === IDEAL_SESSION;
  // Picked but not buildable (it needs two clean laps): slot A stays the
  // session's own lap, and is named as that. Nothing is drawn under a name it
  // does not have.
  const activeAgainst = pickedIdeal
    ? idealA
    : againstLap && pickKey === optionKey(againstLap)
      ? againstLap
      : null;
  const againstLoading = state.against != null && !pickedIdeal && activeAgainst == null;

  const ownA = bundle && state.lapA != null ? bundle.traces[state.lapA] ?? null : null;
  const traceA = activeAgainst ? activeAgainst.trace : ownA;
  const traceB = bundle && state.lapB != null ? bundle.traces[state.lapB] ?? null : null;
  const traceOwn = bundle && referenceLap != null ? bundle.traces[referenceLap] ?? null : null;

  const whoA = useMemo<LapWho | null>(
    () => (activeAgainst ? whoForAgainst(activeAgainst) : state.lapA != null ? whoForLap(state.lapA, referenceLap) : null),
    [activeAgainst, state.lapA, referenceLap],
  );
  const whoB = useMemo<LapWho | null>(
    () => (state.lapB != null ? whoForLap(state.lapB, referenceLap) : null),
    [state.lapB, referenceLap],
  );
  const lineResolution = useMemo(
    () =>
      coarserOf(
        positionResolution(traceA, activeAgainst ? activeAgainst.position_metrics : bundle?.metrics ?? null),
        positionResolution(traceB, bundle?.metrics ?? null),
      ),
    [traceA, traceB, activeAgainst, bundle],
  );

  /* Memoised on the lap pair. A pointer move changes `cursor`, which re-renders
     consumers — but it must never land here and rebuild the ledger. */
  const ledger = useMemo(() => {
    if (!bundle || !traceA || !traceB) return null;
    return buildLedger(bundle.corners, traceA, traceB);
  }, [bundle, traceA, traceB]);

  /* One place decides whether a comparison view can draw, so every view gives
     the same answer and none of them can drift back into showing a spinner for
     a session that will never produce a ledger. The rule itself lives in
     lib/proctor/readiness.ts as a pure function, where it is unit-tested. */
  const readiness = useMemo<Readiness>(
    () =>
      deriveReadiness({
        error,
        lapCount: bundle ? bundle.laps.length : null,
        openLap: opening?.a ?? null,
        lapA: state.lapA,
        lapB: state.lapB,
        traceA,
        traceB,
      }),
    [error, bundle, opening, state.lapA, state.lapB, traceA, traceB],
  );

  const selectedCornerId = useMemo(() => {
    if (state.focus != null) return state.focus;
    if (state.selCorner != null) return state.selCorner;
    if (!ledger || ledger.corners.length === 0) return null;
    // Fall back to the biggest single loss rather than to nothing.
    return ledger.corners.reduce((w, c) => (c.delta > w.delta ? c : w)).corner.id;
  }, [state.focus, state.selCorner, ledger]);

  /* Once a setup that was running stops, remember that it has been through,
     however it ended: finished, skipped, or walked away from. A visit that
     never opened one writes nothing, so the Rig screen still invites it. */
  const [setupDone, setSetupDone] = useState(initialSetupDone);
  const inSetup = useRef(false);
  useEffect(() => {
    if (state.setup) {
      inSetup.current = true;
      return;
    }
    if (!inSetup.current) return;
    inSetup.current = false;
    document.cookie = `${SETUP_COOKIE}=${SETUP_DONE}; path=/; max-age=31536000; samesite=lax`;
    setSetupDone(true);
    // ?setup=1 asked for this run. Left in the address it would ask again on
    // every reload, and travel with the link if it were copied.
    const url = new URL(window.location.href);
    if (url.searchParams.has(SETUP_PARAM)) {
      url.searchParams.delete(SETUP_PARAM);
      window.history.replaceState(null, "", url);
    }
  }, [state.setup]);

  /* A rename answers with the session's corners as the server now names them.
     Only the naming is taken from it: the corners' geometry stays exactly as
     the bundle had it, so nothing the analysis drew from them can move. */
  const sessionKey = bundle?.session.id ?? null;
  const renameCorner = useCallback(
    async (corner: Corner, name: string) => {
      if (sessionKey == null) throw new Error("No session is open.");
      const named = await data.saveCornerName(sessionKey, corner, name);
      const byId = new Map(named.map((c) => [c.id, c]));
      setLoaded((l) =>
        l && l.bundle.session.id === sessionKey
          ? {
              ...l,
              bundle: {
                ...l.bundle,
                corners: l.bundle.corners.map((c) => {
                  const n = byId.get(c.id);
                  return n
                    ? {
                        ...c,
                        label: n.label,
                        name: n.name ?? null,
                        name_source: n.name_source ?? null,
                        name_base: n.name_base ?? null,
                      }
                    : c;
                }),
              },
            }
          : l,
      );
    },
    [sessionKey],
  );

  const value = useMemo<Ctx>(
    () => ({
      state,
      dispatch,
      bundle,
      error,
      referenceLap,
      cleanLaps,
      opening,
      traceA,
      traceB,
      ledger,
      readiness,
      selectedCornerId,
      renameCorner,
      againstOptions,
      againstError,
      againstLap: activeAgainst,
      idealJoined,
      limits,
      limitsMissing,
      againstLoading,
      refreshAgainst,
      whoA,
      whoB,
      traceOwn,
      lineResolution,
      setupDone,
    }),
    [
      state,
      bundle,
      error,
      referenceLap,
      cleanLaps,
      opening,
      traceA,
      traceB,
      ledger,
      readiness,
      selectedCornerId,
      renameCorner,
      againstOptions,
      againstError,
      activeAgainst,
      idealJoined,
      limits,
      limitsMissing,
      againstLoading,
      refreshAgainst,
      whoA,
      whoB,
      traceOwn,
      lineResolution,
      setupDone,
    ],
  );

  return <ProctorCtx.Provider value={value}>{children}</ProctorCtx.Provider>;
}

export function useProctor(): Ctx {
  const ctx = useContext(ProctorCtx);
  if (!ctx) throw new Error("useProctor must be used inside <ProctorProvider>");
  return ctx;
}
