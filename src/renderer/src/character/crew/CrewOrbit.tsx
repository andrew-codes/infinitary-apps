import { awayWord } from "@shared/devices";
import type { CrewWord } from "@shared/firstRun";
import { formatNumber } from "@shared/i18n/format";
import * as m from "@shared/i18n/messages.generated";
import type { Theme } from "@shared/preferences";
import type React from "react";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { createPortal } from "react-dom";
import { useThemeColorsDrawn } from "../../app/colorTheme";
import { motionToken } from "../../design/motion";
import { litTask, useLitTaskId } from "../../plugins/point/litTask";
import { requestCharacterReceive, requestCharacterSendoff } from "../emoteSignal";
import {
  figuresGiveBack,
  figuresSeen,
  onFiguresSeenChange,
  releaseCanvas,
  useAnimationLoop,
} from "../motion";
import { onPixelRatioChange } from "../pixelRatio";
import { prefersReducedMotion } from "../reducedMotion";
import { stageClock, stageRateTarget } from "../stageClock";
import { catchUp } from "./catchUp";
import { ComputerOrbits, HOME_COMPUTER } from "./computers";
import "./computers.css";
import "./scene.css";
import { ComputerPages } from "./ComputerPages";
import { CrewSummary } from "./CrewSummary";
import { type CanvasBox, layerOf, paintFrame, readCrewColors, sceneBox } from "./crewCanvas";
import type { CrewColors } from "./crewmate";
import { followCrewPointer, GLYPH_TARGET_CLASS } from "./crewPointer";
import { type FocusLightInput, type FocusLightState, lightFrame, restedLight } from "./focusLight";
import { type Box, CREW_HOVER, inCrewZone, placeCrewSummary, type SummaryRoom } from "./hover";
import { markOf, programMarks, stageMarks } from "./marks";
import { crewMeteors } from "./meteors";
import { CREW_MODEL_LABEL, crewModelLabelPlacement, crewModelLabelsVisible } from "./modelLabels";
import type { CrewOrbit as CrewOrbitModel, OrbitFrame } from "./orbit";
import { crewRush } from "./rush";
import { type Camera, type CameraFrame, keepCameraPoint, sameRoom } from "./sceneCamera";
import {
  CREW_FIT,
  FRAME_SCENE_OFFSET_CSS,
  frameScene,
  frameSceneScaleCss,
  roomKeyOf,
  sceneGlide,
  sceneHeightFit,
  sceneHeightFitCss,
  sceneReach,
} from "./sceneFrame";
import { publishFormation, publishStagePlay } from "./stageReadings";
import {
  CREW_STATE_WORD,
  crewStateWordPlacement,
  NO_STATE_WORD,
  type StateWordView,
  stepStateWord,
} from "./stateWords";
import {
  moveSummary,
  openSummary,
  poseOf,
  useSummaryFade,
  useSummaryPresence,
} from "./summaryMotion";
import { crewSupernova } from "./supernova";
import type { CrewFacts } from "./useCrewBoard";
import { crewWarp } from "./warp";
import "./modelLabels.css";
import "./stateWords.css";

// The crew in orbit around the Firstmate: two canvases with the character
// between them, so a crewmate on the far leg of the ring passes BEHIND the
// Firstmate's wires and one on the near leg passes in front - the
// occlusion is what sells the ring as a ring. One loop drives both (the
// character's own loop stays its own), pausing when hidden and collapsing
// to one settled frame under reduced motion, like every character loop; a
// new pixel ratio paints that settled frame again at the new sharpness.
//
// The model (./orbit.ts) owns every position; this component only paints
// what it hands back (./crewCanvas.ts), says what it painted
// (./stageReadings.ts) and forwards the Firstmate-side cues it raises to the
// character's side channel (../emoteSignal.ts), the way fleet moments reach
// the emotes - never through React state. Model names are a separate DOM
// layer following these exact frames.
//
// With more than one work computer (./computers.ts) the crew canvases grow
// to the window - they already lie under the rails, their panels, the cards
// and the input, and nothing in the app moves for them - and the whole
// scene, Firstmate included, shrinks only when the window is narrower or
// shorter than it. The single-computer stage is the 560 px square it was.
//
// Both loops read the one stage clock (../stageClock.ts), and this component
// is what watches the pointer for it (FI3-398): over an occupied orbit
// the stage eases to a tenth of its speed, and on a crewmate it pauses and
// that crewmate's summary opens beside it. ./crewPointer.ts says which
// crewmate the pointer is on.

export type CrewOrbitProps = {
  model: CrewOrbitModel;
  /** Square canvas size around the character's center, px. */
  extent?: number;
  /** The Firstmate, painted between the far and near layers. */
  children?: React.ReactNode;
  /** Display labels only; identity and routing remain on the task board. */
  names?: Readonly<Record<string, string>>;
  /** The labels are task keys, which sit in the code font as keys do everywhere. */
  labelsInMono?: boolean;
  /** What each crewmate's summary says, by task id. */
  facts?: Readonly<Record<string, CrewFacts>>;
  /** A click on the crewmate being read. */
  onOpen?: (taskId: string) => void;
  /** Where a summary may sit, in window coordinates; anywhere in the window when absent. */
  summaryRoom?: () => SummaryRoom;
  /** Room changes need placement even when neither the summary nor window resizes. */
  observeSummaryRoom?: (changed: () => void) => () => void;
  /** Background crew under a card do not take focus or the pointer. */
  interactive?: boolean;
  theme?: Theme;
  /**
   * Naming the colors for someone new (./stateWords.ts): the words not yet
   * taught on this profile, and where a completed showing is written.
   * Absent once both are taught.
   */
  teach?: {
    taught: Readonly<Record<CrewWord, boolean>>;
    onTaught: (word: CrewWord) => void;
  } | null;
  /**
   * The project in light (./focusLight.ts, docs/project-focus.md): crewmates
   * of other projects dim, their names with them. Absent lights everyone.
   */
  focus?: FocusLightInput;
};

const NO_FOCUS: FocusLightInput = { project: null, projectOf: () => undefined };

/** Clear air between a summary and the edge of where it may sit, px. */
const SUMMARY_MARGIN_PX = 8;

function writeStyle(element: HTMLElement, property: string, value: string): void {
  if (element.style.getPropertyValue(property) !== value)
    element.style.setProperty(property, value);
}

/** A cluster's name under its seat, counter-scaled like every label. */
function clusterNameTransform(cluster: { x: number; labelY: number }, extent: number): string {
  const px = (value: number) => `${Math.round(value * 10) / 10}px`;
  return `translate(${px(extent / 2 + cluster.x)}, ${px(extent / 2 + cluster.labelY)}) translateX(-50%) scale(calc(1 / var(--crew-fit-scale)))`;
}

export function CrewOrbit({
  model,
  extent = CREW_FIT.extentPx,
  children,
  names,
  labelsInMono = false,
  facts,
  onOpen,
  summaryRoom,
  observeSummaryRoom,
  interactive = true,
  theme,
  teach = null,
  focus,
}: CrewOrbitProps) {
  // A command bumps the version: the loop restarts on it, so a reduced-motion
  // still repaints the new roster.
  const version = useSyncExternalStore(model.subscribe, () => model.version);
  const computers = model instanceof ComputerOrbits && model.multiple ? model : null;
  const clusters = computers?.labeled() ?? [];
  const wrapRef = useRef<HTMLDivElement>(null);
  const cameraFrame = useRef<CameraFrame | null>(null);
  const camera = useRef<Camera | null>(null);
  const cameraIntent = useRef<{ camera: Camera; room: CameraFrame["room"] } | null>(null);
  const paintedCenter = useRef<{ x: number; y: number } | null>(null);
  const applyCamera = useCallback((next: Camera | null) => {
    camera.current = next;
    const wrap = wrapRef.current;
    const frame = cameraFrame.current;
    if (!wrap || !frame) return;
    const center = next ?? frame.rest;
    paintedCenter.current = center;
    if (viewRef.current) viewRef.current.scale = center.scale;
    const parent = wrap.parentElement;
    if (next) {
      writeStyle(wrap, "--crew-camera-scale", String(next.scale));
      writeStyle(wrap, "--crew-camera-x", `${next.x - innerWidth / 2}px`);
      if (parent) {
        writeStyle(parent, "--stage-lift-duration", "0s");
        writeStyle(parent, "--crew-camera-top", `${next.y}px`);
      }
    } else if (wrap.style.getPropertyValue("--crew-camera-scale")) {
      wrap.style.removeProperty("--crew-camera-scale");
      wrap.style.removeProperty("--crew-camera-x");
      parent?.style.removeProperty("--crew-camera-top");
      parent?.style.removeProperty("--stage-lift-duration");
    }
  }, []);
  const chooseCamera = useCallback(
    (next: Camera | null, frame = cameraFrame.current) => {
      cameraIntent.current = next && frame ? { camera: next, room: frame.room } : null;
      applyCamera(next);
    },
    [applyCamera],
  );
  const rootRef = useRef<HTMLDivElement>(null);
  const farRef = useRef<HTMLCanvasElement>(null);
  const nearRef = useRef<HTMLCanvasElement>(null);
  const nameRefs = useRef(new Map<string, HTMLButtonElement>());
  // A program's root and its finished or unstarted parts, each a button of
  // its own for the keyboard, placed on its painted mark (./marks.ts).
  const markRefs = useRef(new Map<string, HTMLDivElement>());
  const markKeyRef = useRef("");
  const [markIds, setMarkIds] = useState<readonly string[]>([]);
  const clusterRefs = useRef(new Map<string, HTMLDivElement>());
  const singleOrbitRef = useRef(false);
  const [singleOrbit, setSingleOrbit] = useState(false);
  // The clusters whose crew show their model names, each by the home rule:
  // one orbit shows them, a second hides them (./modelLabels.ts).
  const namedRef = useRef("");
  const [named, setNamed] = useState("");
  // The crewmate the pointer is on, and the one whose name has the keyboard.
  const [hovered, setHoveredState] = useState<string | null>(null);
  const hoveredRef = useRef<string | null>(null);
  const setHovered = useCallback((id: string | null) => {
    if (hoveredRef.current === id) return;
    hoveredRef.current = id;
    setHoveredState(id);
  }, []);
  const [focused, setFocused] = useState<string | null>(null);
  useEffect(() => {
    if (!singleOrbit && !computers) setFocused(null);
  }, [singleOrbit, computers]);
  const inspecting = interactive ? (focused ?? hovered) : null;
  const inspectingRef = useRef(inspecting);
  inspectingRef.current = inspecting;
  // The crewmate inspected is the task lit everywhere (INF-237); its rest ends it.
  useEffect(() => {
    if (inspecting) litTask.set(inspecting, "stage");
    else litTask.release("stage");
    return () => litTask.release("stage");
  }, [inspecting]);
  // A rest elsewhere - a Tasks row, a key - lights its crewmate with the
  // brackets alone: no summary, no hairline, and the stage neither slows nor pauses.
  const litId = useLitTaskId();
  const litCrewId = interactive && litId !== null && litId !== inspecting ? litId : null;
  const litCrewRef = useRef(litCrewId);
  litCrewRef.current = litCrewId;
  const litTargetRef = useRef<HTMLDivElement>(null);
  // The stage pauses the moment a crewmate is acquired; its summary opens a
  // beat later, moves to the next crewmate at once, and fades as it goes
  // (./summaryMotion).
  const { shown, leaving } = useSummaryPresence(inspecting);
  const summary = shown !== null ? (facts?.[shown] ?? null) : null;
  const layerRef = useRef<HTMLDivElement>(null);
  const summaryStageRef = useRef<HTMLDivElement>(null);
  // React keeps one portal target, so moving its owned container never
  // remounts CrewSummary or drops its record, project or relationship facts.
  const [summaryHost] = useState(() => {
    if (typeof document === "undefined") return null;
    const host = document.createElement("div");
    host.style.display = "contents";
    return host;
  });
  useLayoutEffect(() => () => summaryHost?.remove(), [summaryHost]);
  const [aboveRails, setAboveRails] = useState(false);
  const aboveRailsRef = useRef(false);
  const targetRef = useRef<HTMLDivElement>(null);
  const lineRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  /** The hairline's angle as last placed: the way the summary slides in. */
  const angleRef = useRef(0);
  /** The panel last placed and the crewmate it was placed for, so a new one moves it. */
  const placedFor = useRef<{ panel: HTMLElement; target: string } | null>(null);
  const shownRef = useRef<string | null>(null);
  shownRef.current = summary ? shown : null;
  /**
   * The last painted frame, its stage time, its fit and its canvas box: for
   * hit tests between frames, and to paint the reduced-motion still again.
   */
  const viewRef = useRef<{
    frame: OrbitFrame;
    now: number;
    scale: number;
    box: CanvasBox;
  } | null>(null);
  /** The pointer, in px from the formation's centre, while it is on the stage. */
  const pointerRef = useRef<{ x: number; y: number; movedAt: number } | null>(null);
  /** A crewmate dismissed with Esc stays closed until the pointer leaves it. */
  const dismissedRef = useRef<string | null>(null);
  const interactiveRef = useRef(interactive);
  interactiveRef.current = interactive;
  // The state word (./stateWords.ts) rides a clock of its own: the painted
  // frames are read at 5 Hz, so it works while a reduced-motion stage is one
  // still frame, and its 6 s are real seconds, whatever the stage rate. The
  // clock runs only while the crew can be seen, like the stage's own loop:
  // one read as the crew goes unseen cuts a showing, and a stretch unseen
  // longer than the rule's stall restarts every hold.
  const teachRef = useRef(teach);
  teachRef.current = teach;
  const [word, setWord] = useState<StateWordView | null>(null);
  const wordRef = useRef<StateWordView | null>(null);
  const wordStateRef = useRef(NO_STATE_WORD);
  const wordElementRef = useRef<HTMLDivElement>(null);
  const placeWord = useCallback(() => {
    const view = viewRef.current;
    const anchor = wordElementRef.current?.parentElement;
    const cm = view?.frame.crew.find((c) => c.id === wordRef.current?.id);
    if (!anchor || !cm) return;
    const at = crewStateWordPlacement(cm, extent);
    const transform = `translate(${at.x}px, ${at.y}px)`;
    if (anchor.style.transform !== transform) anchor.style.setProperty("transform", transform);
  }, [extent]);
  const wordLive = teach !== null || word !== null;
  useEffect(() => {
    if (!wordLive) {
      wordStateRef.current = NO_STATE_WORD;
      return;
    }
    const read = () => {
      const t = teachRef.current;
      const step = stepStateWord(wordStateRef.current, {
        now: performance.now(),
        crew: viewRef.current?.frame.crew ?? [],
        taught: t?.taught ?? { working: true, idle: true },
        visible: interactiveRef.current && figuresSeen(true),
        summaryOf: shownRef.current,
        reducedMotion: prefersReducedMotion(),
      });
      wordStateRef.current = step.state;
      const same = (a: StateWordView | null, b: StateWordView | null) =>
        a === b ||
        (a !== null && b !== null && a.id === b.id && a.word === b.word && a.on === b.on);
      if (!same(wordRef.current, step.view)) {
        wordRef.current = step.view;
        setWord(step.view);
      }
      if (step.taught) t?.onTaught(step.taught);
    };
    let clock = 0;
    const follow = () => {
      window.clearInterval(clock);
      clock = 0;
      read();
      if (figuresSeen(true)) clock = window.setInterval(read, 200);
    };
    const unbindSeen = onFiguresSeenChange(true, follow);
    follow();
    return () => {
      window.clearInterval(clock);
      unbindSeen();
    };
  }, [wordLive]);
  useLayoutEffect(() => {
    if (word) placeWord();
  }, [word, placeWord]);
  const onOpenRef = useRef(onOpen);
  onOpenRef.current = onOpen;
  const roomRef = useRef(summaryRoom);
  roomRef.current = summaryRoom;
  const [viewportHeight, setViewportHeight] = useState(window.innerHeight);
  const [viewportWidth, setViewportWidth] = useState(window.innerWidth);
  useEffect(() => {
    const resize = () => {
      setViewportHeight(window.innerHeight);
      setViewportWidth(window.innerWidth);
    };
    window.addEventListener("resize", resize);
    return () => window.removeEventListener("resize", resize);
  }, []);
  // A panel opening or folding moves the scene through the stylesheet; the
  // loop starts again so a still frame under reduced motion re-reads the
  // scale its hit tests, brackets and names use.
  const [roomKey, setRoomKey] = useState("");
  useEffect(() => {
    const read = () => setRoomKey(roomKeyOf(wrapRef.current));
    read();
    return observeSummaryRoom?.(read);
  }, [observeSummaryRoom]);
  const nameKey = JSON.stringify(names);
  // A reroute names another model on the same button. Its fade
  // (./modelLabels.css) replays there, so the keyboard focus stays on it.
  const namesShown = useRef(names);
  useLayoutEffect(() => {
    const before = namesShown.current;
    namesShown.current = names;
    for (const [id, name] of Object.entries(names ?? {})) {
      const element = nameRefs.current.get(id);
      if (!element || before?.[id] === undefined || before[id] === name) continue;
      element.style.animation = "none";
      void element.offsetWidth;
      element.style.removeProperty("animation");
    }
  }, [names]);
  const colorsRef = useRef<CrewColors>({
    accent: [127, 220, 255],
    hot: [255, 162, 87],
    boost: 1,
  });
  const lastRead = useRef(0);
  // The base and the color theme over it: either one changes what the ring reads.
  const colorsDrawn = useThemeColorsDrawn();
  const shownColors = `${theme ?? ""}:${colorsDrawn}`;
  const paintedTheme = useRef<string | undefined>(undefined);
  const ariaRef = useRef("");
  /** Whether the last frame painted anything, so an empty ring skips the clears. */
  const paintedRef = useRef(true);
  /** The stage time the model last stepped to, so a loop shown again knows how long it stood. */
  const steppedRef = useRef<number | null>(null);
  /** Whether the layers hold a frame, so a ring that mounted or was given back while unseen draws once. */
  const pictureRef = useRef(false);

  // The summary, its brackets and its hairline follow the painted crewmate.
  // Every write compares first, so unchanged geometry touches no DOM.
  const placeSummary = useCallback(() => {
    const view = viewRef.current;
    const wrap = wrapRef.current;
    const layer = layerRef.current;
    const target = targetRef.current;
    const line = lineRef.current;
    const panel = panelRef.current;
    const cm = view && markOf(stageMarks(view.frame), shownRef.current, pointerRef.current);
    if (!view || !cm || !wrap || !layer || !target || !line || !panel) return;
    const rect = wrap.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    // Window coordinates to the layer's own, with clear air round each edge.
    const local = (box: Box, grow: number): Box => ({
      left: box.left - cx - grow,
      top: box.top - cy - grow,
      right: box.right - cx + grow,
      bottom: box.bottom - cy + grow,
    });
    const room = roomRef.current?.() ?? {
      within: { left: 0, top: 0, right: window.innerWidth, bottom: window.innerHeight },
      avoid: [],
    };
    const reach = (cm.size * view.scale) / 2 + CREW_HOVER.bracketPadPx;
    const anchor = { x: cm.x * view.scale, y: cm.y * view.scale };
    // The summary covers neither the brackets nor the crewmate's own name.
    const clear: Box = {
      left: anchor.x - reach,
      top: anchor.y - reach,
      right: anchor.x + reach,
      bottom: anchor.y + reach,
    };
    const name = nameRefs.current.get(cm.id);
    if (name && name.getClientRects().length > 0) {
      const label = local(name.getBoundingClientRect(), 0);
      clear.left = Math.min(clear.left, label.left);
      clear.top = Math.min(clear.top, label.top);
      clear.right = Math.max(clear.right, label.right);
      clear.bottom = Math.max(clear.bottom, label.bottom);
    }
    const size = { width: panel.offsetWidth, height: panel.offsetHeight };
    const localRoom = {
      within: local(room.within, -SUMMARY_MARGIN_PX),
      avoid: room.avoid.map((box) => local(box, SUMMARY_MARGIN_PX)),
    };
    const clearPlace = placeCrewSummary(anchor, reach, clear, size, localRoom);
    const over = clearPlace === null;
    // Only the no-clear-place case moves to the window-wide summary layer.
    // Hide the old holder until the container moves, never painting one frame
    // at window coordinates inside the formation (or the reverse).
    if (over !== aboveRailsRef.current) {
      layer.removeAttribute("data-placed");
      setAboveRails(over);
      return;
    }
    const at =
      clearPlace ??
      placeCrewSummary(anchor, reach, clear, size, {
        ...localRoom,
        avoid: [],
      });
    if (!at) return;
    const origin = over ? { x: cx, y: cy } : { x: 0, y: 0 };
    const px = (value: number) => `${Math.round(value * 10) / 10}px`;
    writeStyle(target, "width", px(reach * 2));
    writeStyle(target, "height", px(reach * 2));
    writeStyle(
      target,
      "transform",
      `translate(${px(anchor.x - reach + origin.x)}, ${px(anchor.y - reach + origin.y)})`,
    );
    writeStyle(
      panel,
      "transform",
      `translate(${Math.round(at.x + origin.x)}px, ${Math.round(at.y + origin.y)}px)`,
    );
    writeStyle(line, "width", px(at.line.length));
    writeStyle(
      line,
      "transform",
      `translate(${px(at.line.x + origin.x)}, ${px(at.line.y + origin.y)}) rotate(${Math.round(at.line.angle * 1000) / 1000}rad)`,
    );
    angleRef.current = at.line.angle;
    if (!layer.hasAttribute("data-placed")) layer.setAttribute("data-placed", "");
  }, []);
  // The lit crewmate's brackets follow the painted crewmate as the summary's
  // do; every write compares first, so a paused stage touches no DOM. A lit
  // task that is no crewmate here draws nothing.
  const placeLit = useCallback(() => {
    const view = viewRef.current;
    const root = rootRef.current;
    const target = litTargetRef.current;
    const cm =
      view &&
      markOf(
        stageMarks(view.frame).filter((c) => c.phase !== "leaving"),
        litCrewRef.current,
        pointerRef.current,
      );
    const present = Boolean(view && cm);
    if (root) {
      if (present && root.getAttribute("data-crew-lit") !== litCrewRef.current)
        root.setAttribute("data-crew-lit", litCrewRef.current ?? "");
      else if (!present && root.hasAttribute("data-crew-lit"))
        root.removeAttribute("data-crew-lit");
    }
    if (!target) return;
    writeStyle(target, "display", present ? "" : "none");
    if (!view || !cm) return;
    const reach = (cm.size * view.scale) / 2 + CREW_HOVER.bracketPadPx;
    const px = (value: number) => `${Math.round(value * 10) / 10}px`;
    writeStyle(target, "width", px(reach * 2));
    writeStyle(target, "height", px(reach * 2));
    writeStyle(
      target,
      "transform",
      `translate(${px(cm.x * view.scale - reach)}, ${px(cm.y * view.scale - reach)})`,
    );
  }, []);
  // Under reduced motion no frame would place it.
  // biome-ignore lint/correctness/useExhaustiveDependencies: litCrewId is the thing to place for
  useLayoutEffect(() => {
    placeLit();
  }, [litCrewId, placeLit]);

  // Placed before its first paint, and again whenever its text changes its
  // size or the window changes; under reduced motion no frame would do it.
  // A first placement slides it in; a new crewmate moves it from where it stood.
  useLayoutEffect(() => {
    const parent = aboveRails
      ? document.querySelector("[data-summary-overlay-root]")
      : summaryStageRef.current;
    if (summaryHost && parent && summaryHost.parentNode !== parent) parent.appendChild(summaryHost);
    aboveRailsRef.current = aboveRails;
    const panel = panelRef.current;
    const line = lineRef.current;
    if (!summary || !panel || !line || !shown) return;
    const from = poseOf(panel, line);
    placeSummary();
    const before = placedFor.current?.panel === panel ? placedFor.current.target : null;
    if (before === null) openSummary(panel, line, angleRef.current);
    else if (before !== shown) moveSummary(panel, line, from, true);
    placedFor.current = { panel, target: shown };
    const observer = new ResizeObserver(placeSummary);
    observer.observe(panel);
    const stopObservingRoom = observeSummaryRoom?.(placeSummary);
    window.addEventListener("resize", placeSummary);
    return () => {
      observer.disconnect();
      stopObservingRoom?.();
      window.removeEventListener("resize", placeSummary);
    };
  }, [summary, shown, placeSummary, aboveRails, summaryHost, observeSummaryRoom]);
  useSummaryFade(layerRef, leaving);

  useEffect(() => {
    // The pointer counts only on the formation itself or on the bare stage
    // behind it: a rail, the input or a card over the zone is someone else's.
    const onStage = (target: EventTarget | null): target is Element => {
      const wrap = wrapRef.current;
      return (
        interactiveRef.current &&
        wrap !== null &&
        target instanceof Element &&
        !target.closest(
          "[data-rail], [data-topbar], [data-prompt-dock], [data-stage-entry], [role=dialog]",
        ) &&
        (wrap.contains(target) || layerRef.current?.contains(target) || target.contains(wrap))
      );
    };
    const stop = followCrewPointer({
      onStage,
      wrapRef,
      layerRef,
      interactiveRef,
      viewRef,
      cameraFrame,
      camera,
      paintedCenter,
      chooseCamera,
      pointerRef,
      dismissedRef,
      hoveredRef,
      setHovered,
      nameRefs,
      markRefs,
      onOpenRef,
    });
    return () => {
      stop();
      // Nobody is watching the pointer any more: the stage runs at full speed.
      stageClock.target = 1;
    };
  }, [chooseCamera, setHovered]);
  useEffect(() => {
    if (interactive) return;
    delete document.documentElement.dataset.crewBrowsing;
    pointerRef.current = null;
    dismissedRef.current = null;
    setHovered(null);
    setFocused(null);
  }, [interactive, setHovered]);

  // The project focus's light per crewmate, eased in real time over the
  // surface move, whatever the stage's own rate. An open summary lights its
  // crewmate's project in place of the window's light; it follows the
  // summary, not the pointer, so a sweep across the crew waits its beat.
  const byProject = computers?.byProject === true;
  const lit = useMemo(
    () =>
      restedLight(
        focus ?? NO_FOCUS,
        shown !== null && !leaving ? shown : null,
        byProject ? (id) => (model as ComputerOrbits).computerOf(id) : undefined,
      ),
    [focus, shown, leaving, byProject, model],
  );
  const focusRef = useRef(lit);
  focusRef.current = lit;
  const lightRef = useRef<{ state: FocusLightState; at: number; duration: number | null }>({
    state: new Map(),
    at: 0,
    duration: null,
  });

  const step = useAnimationLoop(
    (real, paint, resumed) => {
      const reducedMotion = prefersReducedMotion();
      // Everything painted below reads stage time; only the theme re-read and
      // the pointer's rest are real time.
      const now = stageClock.advance(real);
      // Shown again after its loop stood, the model first catches up, so the
      // first frame shown does not jump (./catchUp.ts). A slow frame on a
      // shown window takes its one clamped step, which keeps its cues.
      const stood = steppedRef.current;
      if (resumed && !reducedMotion && stood !== null)
        catchUp(model, stood, now, (t) => crewRush.level(t));
      steppedRef.current = now;
      const light = lightRef.current;
      light.duration ??= motionToken(document.documentElement, "--dur-med");
      const warp = reducedMotion ? null : crewWarp.frame(now);
      const supernova = reducedMotion ? null : crewSupernova.frame(now);
      const meteors = reducedMotion ? null : crewMeteors.frame(now);
      const frame = lightFrame(
        model.update(now, reducedMotion, crewRush.level(now), warp, supernova, meteors),
        focusRef.current,
        light.state,
        light.at === 0 ? 0 : real - light.at,
        reducedMotion ? 0 : light.duration,
      );
      light.at = real;
      // Stopped while nothing can be seen, a step keeps the model, its cues
      // to the character and the label current, and draws nothing: it gives
      // back both layers' pixels, or, while nobody is present with the page
      // still drawn, keeps the frame they hold.
      if (!paint && (pictureRef.current || figuresGiveBack(true))) {
        stageClock.target = stageRateTarget(null);
        for (const cue of model.takeCues()) {
          if (cue.kind === "sendoff") requestCharacterSendoff(cue.dx, cue.dy, cue.strength);
          else requestCharacterReceive();
        }
        const label = m.crewOrbitLabel({
          working: formatNumber(frame.working),
          idle: formatNumber(frame.idle),
        });
        if (label !== ariaRef.current) {
          ariaRef.current = label;
          nearRef.current?.setAttribute("aria-label", label);
        }
        if (figuresGiveBack(true)) {
          for (const canvas of [nearRef.current, farRef.current]) if (canvas) releaseCanvas(canvas);
          pictureRef.current = false;
        }
        return;
      }
      const viewport = { width: viewportWidth, height: viewportHeight };
      const box = sceneBox(frame.scene, viewport, extent);
      for (const canvas of [nearRef.current, farRef.current]) {
        if (!canvas) continue;
        writeStyle(canvas, "width", `${box.width}px`);
        writeStyle(canvas, "height", `${box.height}px`);
        writeStyle(canvas, "left", `${(extent - box.width) / 2}px`);
        writeStyle(canvas, "top", `${(extent - box.height) / 2}px`);
      }
      const near = layerOf(nearRef.current, box);
      const far = layerOf(farRef.current, box);
      if (!near || !far) return;
      pictureRef.current = true;
      const labelsVisible = crewModelLabelsVisible(
        computers ? frame.crew.filter((c) => c.computerId === HOME_COMPUTER) : frame.crew,
      );
      if (singleOrbitRef.current !== labelsVisible) {
        singleOrbitRef.current = labelsVisible;
        setSingleOrbit(labelsVisible);
      }
      // Each cluster decides its names for itself, by the same rule as home.
      const namedClusters = new Set<string>();
      if (computers) {
        if (labelsVisible) namedClusters.add(HOME_COMPUTER);
        for (const cluster of computers.clusters()) {
          if (cluster.id === HOME_COMPUTER) continue;
          if (crewModelLabelsVisible(frame.crew.filter((c) => c.computerId === cluster.id)))
            namedClusters.add(cluster.id);
        }
      }
      const namedKey = [...namedClusters].sort().join(",");
      if (namedRef.current !== namedKey) {
        namedRef.current = namedKey;
        setNamed(namedKey);
      }
      // The scene fits the room the open panels leave and slides into it
      // (./sceneFrame.ts). The stylesheet glides the room and the reach and
      // holds the same rule over them, so the scale here is read from the
      // glide as it stands. A warp draws the orbits in for a few seconds;
      // the reach keeps its last value meanwhile, so the scene does not zoom.
      // A scene that mounts mid-warp still takes a first reach to open at.
      const wrapNow = wrapRef.current;
      if (wrapNow) {
        if (!warp || !wrapNow.hasAttribute("data-crew-reach-glides")) {
          const reach = sceneReach(frame);
          writeStyle(wrapNow, "--crew-reach-left", `${reach.left}px`);
          writeStyle(wrapNow, "--crew-reach-right", `${reach.right}px`);
        }
        writeStyle(
          wrapNow,
          "--crew-rest-scale",
          frameSceneScaleCss(sceneHeightFitCss(frame.scene, extent)),
        );
      }
      const glide = sceneGlide(wrapNow);
      // The first reach lands before the glide is switched on (./scene.css).
      if (wrapNow && !wrapNow.hasAttribute("data-crew-reach-glides"))
        wrapNow.setAttribute("data-crew-reach-glides", "");
      const { scale: fit, offset } = frameScene({
        width: viewportWidth,
        rails: glide.rails,
        reach: glide.reach,
        heightFit: sceneHeightFit(frame, viewportHeight, extent),
      });
      if (wrapNow) {
        const parent = wrapNow.parentElement?.getBoundingClientRect();
        const intent = cameraIntent.current;
        const halfHeight = Math.max(extent / 2, frame.scene?.halfHeight ?? 0);
        const roomHeight = Math.max(0, viewportHeight - CREW_FIT.reservePx);
        // The moved room keeps its vertical origin; only the viewport changes its height.
        const top = intent
          ? intent.room.top
          : (parent ? parent.top + parent.height / 2 : viewportHeight / 2) - roomHeight / 2;
        const y = top + roomHeight / 2;
        const next: CameraFrame = {
          rest: { x: viewportWidth / 2 + offset, y, scale: fit },
          room: {
            left: glide.rails.left,
            right: viewportWidth - glide.rails.right,
            top,
            bottom: top + roomHeight,
          },
          scene: {
            left: -Math.max(150, glide.reach.left),
            right: Math.max(150, glide.reach.right),
            top: -halfHeight,
            bottom: halfHeight,
          },
        };
        const previous = cameraFrame.current;
        cameraFrame.current = next;
        const current = camera.current;
        // Rebounding during a resize or panel glide must not discard the chosen scene point.
        if (intent && previous && !sameRoom(previous.room, next.room)) {
          applyCamera(keepCameraPoint(next, intent.camera, intent.room));
        } else if (current) applyCamera(current);
        const root = document.documentElement;
        writeStyle(root, "--crew-outline-left", `${next.room.left}px`);
        writeStyle(root, "--crew-outline-right", `${viewportWidth - next.room.right}px`);
        writeStyle(root, "--crew-outline-top", `${next.room.top}px`);
        writeStyle(root, "--crew-outline-bottom", `${viewportHeight - next.room.bottom}px`);
      }
      const scale = camera.current?.scale ?? fit;
      viewRef.current = { frame, now, scale, box };
      // A crewmate that is gone, or going, lets its summary and its pause go.
      const inspected = inspectingRef.current;
      const marks = stageMarks(frame);
      const there =
        inspected !== null && marks.some((c) => c.id === inspected && c.phase !== "leaving");
      if (inspected !== null && !there) {
        setHovered(null);
        setFocused(null);
      }
      // What the stage eases toward from the next frame on. Reduced motion has
      // no rate: its one settled frame is already still.
      const pointer = pointerRef.current;
      if (reducedMotion) stageClock.settle();
      else
        stageClock.target = stageRateTarget(
          interactiveRef.current
            ? {
                crew: frame.orbits.length > 0,
                inZone:
                  pointer !== null &&
                  inCrewZone({ orbits: frame.orbits, crew: marks }, pointer.x, pointer.y, scale),
                onCrewmate: there,
                restedMs: pointer ? real - pointer.movedAt : Number.POSITIVE_INFINITY,
              }
            : null,
        );
      publishStagePlay(near.canvas, stageClock.rate, frame.travel, warp, supernova, meteors);
      if (shownRef.current) placeSummary();
      placeLit();
      const present = new Set<string>();
      for (const cm of frame.crew) {
        const element = nameRefs.current.get(cm.id);
        if (!element) continue;
        if (element.parentElement && !element.parentElement.hasAttribute("data-painted"))
          element.parentElement.setAttribute("data-painted", "");
        present.add(cm.id);
        const placement = crewModelLabelPlacement(cm, extent, scale, box.width / 2);
        const transform = `translate(${placement.x}px, ${placement.y}px)`;
        if (element.parentElement?.style.transform !== transform)
          element.parentElement?.style.setProperty("transform", transform);
        const glyphTarget = Boolean(
          computers && (!namedClusters.has(cm.computerId ?? HOME_COMPUTER) || !names?.[cm.id]),
        );
        const width = `${glyphTarget ? Math.max(24, cm.size) : placement.width}px`;
        if (element.style.width !== width) element.style.width = width;
        const height = glyphTarget ? `${Math.max(24, cm.size)}px` : "";
        if (element.style.height !== height) element.style.height = height;
        if (element.classList.contains(GLYPH_TARGET_CLASS) !== glyphTarget)
          element.classList.toggle(GLYPH_TARGET_CLASS, glyphTarget);
        if (cm.computerId && element.dataset.crewComputer !== cm.computerId)
          element.dataset.crewComputer = cm.computerId;
        else if (!cm.computerId && element.dataset.crewComputer)
          delete element.dataset.crewComputer;
        const hidden = cm.unfold <= 0.01;
        if (element.hidden !== hidden) element.hidden = hidden;
        const opacity = String(cm.alpha * cm.unfold);
        if (element.parentElement?.style.opacity !== opacity)
          element.parentElement?.style.setProperty("opacity", opacity);
      }
      for (const [id, element] of nameRefs.current) if (!present.has(id)) element.hidden = true;
      const others = programMarks(frame).filter((mark) => mark.phase !== "leaving");
      const markKey = others.map((mark) => mark.id).join(" ");
      if (markKeyRef.current !== markKey) {
        markKeyRef.current = markKey;
        setMarkIds(others.map((mark) => mark.id));
      }
      for (const mark of others) {
        const anchor = markRefs.current.get(mark.id);
        if (anchor)
          writeStyle(
            anchor,
            "transform",
            `translate(${extent / 2 + mark.x}px, ${extent / 2 + mark.y}px)`,
          );
      }
      // A cluster's name follows its seat, which glides as the scene changes.
      if (computers) {
        for (const cluster of computers.clusters()) {
          const element = clusterRefs.current.get(cluster.id);
          if (element) writeStyle(element, "transform", clusterNameTransform(cluster, extent));
        }
      }
      if (wordRef.current) placeWord();
      publishFormation(near.canvas, frame);
      const blend = String(frame.planeBlend);
      if (wrapRef.current?.style.getPropertyValue("--crew-plane-blend") !== blend) {
        wrapRef.current?.style.setProperty("--crew-plane-blend", blend);
      }
      for (const cue of model.takeCues()) {
        if (cue.kind === "sendoff") requestCharacterSendoff(cue.dx, cue.dy, cue.strength);
        else requestCharacterReceive();
      }
      const label = m.crewOrbitLabel({
        working: formatNumber(frame.working),
        idle: formatNumber(frame.idle),
      });
      if (label !== ariaRef.current) {
        ariaRef.current = label;
        nearRef.current?.setAttribute("aria-label", label);
      }
      // With nobody out, a warp still paints its wormhole: the first mate travels alone.
      const empty =
        frame.crew.length === 0 &&
        frame.packets.length === 0 &&
        frame.programs.length === 0 &&
        !warp;
      if (empty && !paintedRef.current) return;
      paintedRef.current = !empty;
      if (
        !empty &&
        (lastRead.current === 0 ||
          paintedTheme.current !== shownColors ||
          real - lastRead.current > 400)
      ) {
        paintedTheme.current = shownColors;
        colorsRef.current = readCrewColors(near.canvas, colorsRef.current);
        lastRead.current = real;
      }
      paintFrame(
        near,
        far,
        box,
        frame,
        colorsRef.current,
        now,
        inspectingRef.current,
        warp,
        supernova,
        meteors,
      );
    },
    `${extent}:${version}:${viewportWidth}:${viewportHeight}:${roomKey}:${nameKey}:${shownColors}:${lit.project ?? ""}`,
    { followsCards: true },
  );
  // While the loop is stopped, each change to the crew steps it once, so the
  // label and the character's cues stay current.
  useEffect(() => model.subscribe(step), [model, step]);

  // A move to another display, or the size control's zoom, changes the pixel
  // ratio. The moving loop refits on its next frame; the reduced-motion still
  // has no next frame, so its last frame is painted again from its own inputs
  // at the new sharpness. Restarting the loop instead would let the ring's
  // slow turn jump to where it stands now.
  useEffect(() => {
    let raf = 0;
    const unwatch = onPixelRatioChange(() => {
      if (!prefersReducedMotion()) return;
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        const view = viewRef.current;
        // Given-back layers hold no picture; their first frame seen draws the still.
        if (!view || figuresGiveBack(true)) return;
        const near = layerOf(nearRef.current, view.box);
        const far = layerOf(farRef.current, view.box);
        if (!near || !far) return;
        paintFrame(
          near,
          far,
          view.box,
          view.frame,
          colorsRef.current,
          view.now,
          inspectingRef.current,
          null,
          null,
          null,
        );
      });
    });
    return () => {
      unwatch();
      cancelAnimationFrame(raf);
    };
  }, []);

  // The loop sizes and places the canvases (sceneBox); the formation's
  // square until its first frame.
  const layerStyle: React.CSSProperties = {
    position: "absolute",
    left: 0,
    top: 0,
    width: extent,
    height: extent,
    display: "block",
    pointerEvents: "none",
  };
  const namedClusters = new Set(named.split(",").filter(Boolean));
  // One mounted summary, brackets and hairline move with their container.
  // Only a no-clear-placement summary uses the root beside PeekSummary.
  const summaryLayer =
    summary && shown ? (
      <div
        ref={layerRef}
        className={aboveRails ? "fm-row-summary-layer" : "fm-crew-summary-layer"}
        aria-hidden={leaving || undefined}
        inert={!interactive || leaving}
        style={{ "--crew-summary-max": `${CREW_HOVER.maxWidthPx}px` } as React.CSSProperties}
      >
        <div ref={targetRef} className="fm-crew-target" data-crew-target={shown} aria-hidden="true">
          <i />
          <i />
          <i />
          <i />
        </div>
        <div ref={lineRef} className="fm-crew-summary-line" aria-hidden="true" />
        <div ref={panelRef}>
          <CrewSummary taskId={shown} facts={summary} />
        </div>
      </div>
    ) : null;
  return (
    <div
      ref={wrapRef}
      data-crew-scene=""
      tabIndex={-1}
      style={
        {
          position: "relative",
          width: extent,
          height: extent,
          pointerEvents: "none",
          // The room the open panels leave, gliding as a rail opens or folds
          // (./scene.css), and the fit and slide that read it; the loop
          // writes the scene's reach and, with several computers, its fit.
          "--crew-room-left": "var(--crew-stage-rail-left)",
          "--crew-room-right": "var(--crew-stage-rail-right)",
          "--crew-reach-left": "0px",
          "--crew-reach-right": "0px",
          "--crew-rest-scale": frameSceneScaleCss(sceneHeightFitCss(undefined, extent)),
          "--crew-fit-scale": "var(--crew-camera-scale, var(--crew-rest-scale))",
          translate: `var(--crew-camera-x, ${FRAME_SCENE_OFFSET_CSS})`,
        } as React.CSSProperties
      }
    >
      <div
        ref={rootRef}
        data-crew-formation
        data-crew-inspecting={inspecting ?? undefined}
        style={
          {
            position: "relative",
            width: extent,
            height: extent,
            pointerEvents: "none",
            // The scene's fit is declared on the wrap above, so the slide
            // and every counter-scaled label read the same one.
            "--crew-name-gap": `${CREW_MODEL_LABEL.gapPx}px`,
            transform: "scale(var(--crew-fit-scale))",
          } as React.CSSProperties
        }
      >
        <canvas ref={farRef} data-crew-layer="far" style={layerStyle} />
        <div
          style={{
            position: "absolute",
            left: "50%",
            top: "50%",
            transform: "translate(-50%,-50%)",
            pointerEvents: "auto",
          }}
        >
          {children}
        </div>
        <canvas
          ref={nearRef}
          data-crew-layer="near"
          role="img"
          aria-label={m.crewOrbitLabel({ working: formatNumber(0), idle: formatNumber(0) })}
          style={layerStyle}
        />
        <fieldset
          className="fm-crew-model-names"
          aria-label={m.crewLabels()}
          data-crew-labels-mono={labelsInMono ? "" : undefined}
          hidden={!singleOrbit && !computers}
        >
          {Object.entries(
            computers
              ? Object.fromEntries(
                  model.present().map((id) => [id, names?.[id] ?? facts?.[id]?.task.title ?? id]),
                )
              : (names ?? {}),
          ).map(([id, name]) => (
            <div className="fm-crew-model-anchor" data-crew-model-anchor={id} key={id}>
              <button
                ref={(node) => {
                  if (node) nameRefs.current.set(id, node);
                  else nameRefs.current.delete(id);
                }}
                type="button"
                className="fm-crew-model-name"
                data-crew-model-name={id}
                aria-label={name}
                aria-expanded={inspecting === id}
                tabIndex={interactive ? 0 : -1}
                style={{ pointerEvents: interactive ? "auto" : "none" }}
                onFocus={() => setFocused(id)}
                onBlur={() => setFocused(null)}
                onClick={() => onOpen?.(id)}
                onKeyDown={(event) => {
                  if (event.key === "Escape") event.currentTarget.blur();
                }}
              >
                {computers && (!namedClusters.has(computers.groupOf(id)) || !names?.[id]) ? (
                  <span className="fm-computer-crew-accessible">{name}</span>
                ) : (
                  name
                )}
              </button>
            </div>
          ))}
        </fieldset>
        {markIds.length > 0 && (
          <fieldset className="fm-crew-model-names" aria-label={m.crewProgramsAndParts()}>
            {markIds.map((id) => {
              const name = facts?.[id]?.task.title ?? facts?.[id]?.task.key ?? m.crewAPart();
              return (
                <div
                  className="fm-crew-model-anchor"
                  data-painted=""
                  key={id}
                  ref={(node) => {
                    if (node) markRefs.current.set(id, node);
                    else markRefs.current.delete(id);
                  }}
                >
                  <button
                    type="button"
                    className="fm-crew-model-name fm-computer-crew-target"
                    data-crew-mark={id}
                    aria-label={name}
                    aria-expanded={inspecting === id}
                    tabIndex={interactive ? 0 : -1}
                    style={{ pointerEvents: interactive ? "auto" : "none", width: 24, height: 24 }}
                    onFocus={() => setFocused(id)}
                    onBlur={() => setFocused(null)}
                    onClick={() => onOpen?.(id)}
                    onKeyDown={(event) => {
                      if (event.key === "Escape") event.currentTarget.blur();
                    }}
                  >
                    <span className="fm-computer-crew-accessible">{name}</span>
                  </button>
                </div>
              );
            })}
          </fieldset>
        )}
        {clusters.map((cluster) => (
          <div
            key={cluster.id}
            ref={(node) => {
              if (node) clusterRefs.current.set(cluster.id, node);
              else clusterRefs.current.delete(cluster.id);
            }}
            className="fm-computer-name"
            data-computer-cluster={cluster.id}
            data-computer-reachable={cluster.reachable}
            style={{ left: 0, top: 0, transform: clusterNameTransform(cluster, extent) }}
          >
            <span>{cluster.name}</span>
            {!cluster.reachable &&
              (cluster.away ? (
                <span className="fm-computer-away">
                  {awayWord(cluster.away === "connecting", cluster.away === "updating")}
                </span>
              ) : (
                <span className="fm-computer-unreachable">{m.crewOutOfReach()}</span>
              ))}
          </div>
        ))}
        <div className="fm-crew-state-words" aria-live="off">
          <div className="fm-crew-state-word-anchor">
            {word && (
              <div
                ref={wordElementRef}
                className="fm-crew-state-word"
                data-crew-state-word={word.word}
                data-crew-state-word-for={word.id}
                data-on={word.on ? "true" : "false"}
                style={
                  {
                    "--crew-state-word-gap": `${CREW_STATE_WORD.gapPx}px`,
                    "--crew-state-word-fade-in": `${CREW_STATE_WORD.fadeInMs}ms`,
                    "--crew-state-word-fade-out": `${CREW_STATE_WORD.fadeOutMs}ms`,
                  } as React.CSSProperties
                }
              >
                {CREW_STATE_WORD.words[word.word]}
              </div>
            )}
          </div>
        </div>
      </div>
      {computers && computers.pages > 1 && (
        <ComputerPages
          computers={computers}
          byProject={byProject}
          interactive={interactive}
          extent={extent}
          viewportHeight={viewportHeight}
        />
      )}
      {/* The lit crewmate's brackets (INF-237): the summary's brackets alone. */}
      {litCrewId && (
        <div className="fm-crew-summary-layer" data-placed="" aria-hidden="true">
          <div
            ref={litTargetRef}
            className="fm-crew-target"
            data-crew-lit-target={litCrewId}
            style={{ display: "none" }}
          >
            <i />
            <i />
            <i />
            <i />
          </div>
        </div>
      )}
      {/* A permanent last slot keeps the summary above later-mounted stage
          controls, outside the fitted formation so its type is never scaled. */}
      <div ref={summaryStageRef} style={{ display: "contents" }} />
      {summaryLayer && summaryHost ? createPortal(summaryLayer, summaryHost) : null}
    </div>
  );
}
