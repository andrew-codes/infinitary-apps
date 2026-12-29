import type { RefObject } from "react";
import { crewHit } from "./hover";
import { stageMarks } from "./marks";
import type { OrbitFrame } from "./orbit";
import { boundCamera, type Camera, type CameraFrame } from "./sceneCamera";
import { followSceneBrowsing, followSceneCamera } from "./sceneCameraInput";

// The pointer over the crew (./CrewOrbit.tsx): which crewmate or program mark
// it rests on, the press that opens one, and the camera's drags and keys. The
// crew canvases ignore the pointer, so pointing is a hit test (./hover.ts)
// against the painted frames, run on pointer movement only: a crewmate
// drifting under a still pointer triggers nothing. A click on the crewmate
// being read opens its task.

/** The class a crewmate's name button takes while it stands in for its glyph. */
export const GLYPH_TARGET_CLASS = "fm-computer-crew-target";
const targetId = (target: Element | null) =>
  target?.getAttribute("data-crew-model-name") ?? target?.getAttribute("data-crew-mark") ?? null;

/** The painted stage a pointer is read against, and what its rest and its press change. */
export type CrewPointer = {
  /** Whether the pointer is over the stage rather than over something in front of it. */
  onStage: (target: EventTarget | null) => target is Element;
  wrapRef: RefObject<HTMLDivElement | null>;
  /** The open summary, which counts as the stage but not as the bare stage. */
  layerRef: RefObject<HTMLDivElement | null>;
  interactiveRef: RefObject<boolean>;
  /** The last painted frame and its fit, for the hit tests. */
  viewRef: RefObject<{ frame: OrbitFrame; scale: number } | null>;
  cameraFrame: RefObject<CameraFrame | null>;
  camera: RefObject<Camera | null>;
  paintedCenter: RefObject<{ x: number; y: number } | null>;
  chooseCamera: (next: Camera | null, frame?: CameraFrame | null) => void;
  /** The pointer, in px from the formation's centre, while it is on the stage. */
  pointerRef: RefObject<{ x: number; y: number; movedAt: number } | null>;
  /** A crewmate dismissed with Esc stays closed until the pointer leaves it. */
  dismissedRef: RefObject<string | null>;
  hoveredRef: RefObject<string | null>;
  setHovered: (id: string | null) => void;
  nameRefs: RefObject<Map<string, HTMLButtonElement>>;
  markRefs: RefObject<Map<string, HTMLDivElement>>;
  onOpenRef: RefObject<((taskId: string) => void) | undefined>;
};

/** Follows the pointer, and the keyboard's browsing, over the painted crew until the returned stop runs. */
export function followCrewPointer({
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
}: CrewPointer): () => void {
  // The formation's box is re-measured on layout changes and at most every
  // quarter second of movement, so a sweep never forces a layout per event;
  // while the scene glides it is measured on every move.
  let rect: DOMRect | null = null;
  let measuredAt = 0;
  let gliding = false;
  const invalidate = () => {
    rect = null;
  };
  const leave = () => {
    pointerRef.current = null;
    dismissedRef.current = null;
    setHovered(null);
  };
  const onBareStage = (target: EventTarget | null): target is Element =>
    onStage(target) &&
    !layerRef.current?.contains(target) &&
    !target.closest(".fm-row-summary-layer, .fm-crew-summary-layer");
  const stopCamera = followSceneCamera({
    stage: onBareStage,
    frame: () => cameraFrame.current,
    current: (frame) => camera.current ?? frame.rest,
    change: (next) => {
      chooseCamera(next);
      invalidate();
      leave();
    },
    invalidate,
  });
  const focusTarget = (target: HTMLElement) => {
    const frame = cameraFrame.current;
    if (!frame) return;
    const box = target.getBoundingClientRect();
    const room = frame.room;
    const dx =
      box.left < room.left
        ? room.left - box.left
        : box.right > room.right
          ? room.right - box.right
          : 0;
    const dy =
      box.top < room.top
        ? room.top - box.top
        : box.bottom > room.bottom
          ? room.bottom - box.bottom
          : 0;
    if (dx || dy) {
      const current = camera.current ?? frame.rest;
      chooseCamera(boundCamera(frame, { ...current, x: current.x + dx, y: current.y + dy }), frame);
      invalidate();
    }
  };
  const stopBrowsing = followSceneBrowsing({
    interactive: () => interactiveRef.current,
    wrap: () => wrapRef.current,
    reveal: focusTarget,
  });
  const onMove = (e: PointerEvent) => {
    const wrap = wrapRef.current;
    if (!wrap || !onStage(e.target)) {
      leave();
      return;
    }
    const real = performance.now();
    if (!rect || gliding || real - measuredAt > 250) {
      rect = wrap.getBoundingClientRect();
      measuredAt = real;
    }
    const center = camera.current ? paintedCenter.current : null;
    const x = e.clientX - (center?.x ?? rect.left + rect.width / 2);
    const y = e.clientY - (center?.y ?? rect.top + rect.height / 2);
    pointerRef.current = { x, y, movedAt: real };
    const view = viewRef.current;
    // A name is part of its crewmate: pointing at it points at the crewmate.
    // A glyph target is only the keyboard's way to a crewmate: it keeps at
    // least 24 px where a crowded galaxy draws crew closer than that, so
    // the pointer takes the nearest painted crewmate under it instead.
    const named = e.target.closest("[data-crew-model-name], [data-crew-mark]");
    const glyphTarget = named?.classList.contains(GLYPH_TARGET_CLASS) ?? false;
    const own = targetId(named);
    let id =
      (named && !glyphTarget) || !view
        ? own
        : (crewHit(stageMarks(view.frame), x, y, view.scale, hoveredRef.current) ?? own);
    if (dismissedRef.current) {
      if (id === dismissedRef.current) id = null;
      else dismissedRef.current = null;
    }
    setHovered(id);
  };
  // Entering anything that is not the stage lets go, even where no further
  // movement would say so (a panel's own frame swallows it).
  const onOver = (e: PointerEvent) => {
    if (!onStage(e.target)) leave();
  };
  const onVisibility = () => {
    if (document.hidden) leave();
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key !== "Escape" || !hoveredRef.current) return;
    dismissedRef.current = hoveredRef.current;
    setHovered(null);
  };
  // A press on the crewmate being read is for the crewmate, not a tap on
  // the character it happens to be passing in front of.
  let landed: string | null = null;
  const onDown = (e: PointerEvent) => {
    if (e.button !== 0 || !e.isPrimary) return;
    landed = null;
    const wrap = wrapRef.current;
    const view = viewRef.current;
    if (!wrap || !view || !onBareStage(e.target)) return;
    const named = e.target.closest("[data-crew-model-name], [data-crew-mark]");
    if (named && !named.classList.contains(GLYPH_TARGET_CLASS)) return;
    const box = wrap.getBoundingClientRect();
    // Measured from where the stage is painted, as a pointer's move is.
    const center = camera.current ? paintedCenter.current : null;
    landed =
      crewHit(
        stageMarks(view.frame),
        e.clientX - (center?.x ?? box.left + box.width / 2),
        e.clientY - (center?.y ?? box.top + box.height / 2),
        view.scale,
        null,
      ) ?? targetId(named);
    if (landed) e.stopPropagation();
  };
  // Preserve native button focus unless a different button covers the painted crew or program mark.
  const onPress = (e: MouseEvent) => {
    if (e.button !== 0 || !landed || !(e.target instanceof Element)) return;
    const target = e.target.closest(`.${GLYPH_TARGET_CLASS}`);
    if (!target || targetId(target) === landed) return;
    const button =
      nameRefs.current.get(landed) ?? markRefs.current.get(landed)?.querySelector("button");
    if (!button) return;
    e.preventDefault();
    button.focus({ preventScroll: true });
  };
  // A press on a glyph target opens the crewmate it landed on, which is the
  // target's own unless a neighbour's target covers that crewmate.
  const onClick = (e: MouseEvent) => {
    if (e.detail === 0) return;
    const id = landed;
    landed = null;
    if (!id || !onBareStage(e.target)) return;
    if (e.target.closest(`.${GLYPH_TARGET_CLASS}`)) e.stopPropagation();
    onOpenRef.current?.(id);
  };
  window.addEventListener("pointermove", onMove, { passive: true });
  window.addEventListener("pointerover", onOver, { passive: true });
  window.addEventListener("pointerdown", onDown, true);
  window.addEventListener("click", onClick, true);
  window.addEventListener("mousedown", onPress, true);
  window.addEventListener("keydown", onKey);
  document.addEventListener("pointerleave", leave);
  window.addEventListener("blur", leave);
  document.addEventListener("visibilitychange", onVisibility);
  window.addEventListener("resize", invalidate);
  const scene = wrapRef.current;
  const glideStarts = (e: TransitionEvent) => {
    if (e.target !== scene) return;
    gliding = true;
    rect = null;
  };
  const glideEnds = (e: TransitionEvent) => {
    if (e.target !== scene) return;
    gliding = false;
    rect = null;
  };
  scene?.addEventListener("transitionrun", glideStarts);
  scene?.addEventListener("transitionend", glideEnds);
  scene?.addEventListener("transitioncancel", glideEnds);
  return () => {
    stopCamera();
    stopBrowsing();
    scene?.removeEventListener("transitionrun", glideStarts);
    scene?.removeEventListener("transitionend", glideEnds);
    scene?.removeEventListener("transitioncancel", glideEnds);
    window.removeEventListener("pointermove", onMove);
    window.removeEventListener("pointerover", onOver);
    window.removeEventListener("pointerdown", onDown, true);
    window.removeEventListener("click", onClick, true);
    window.removeEventListener("mousedown", onPress, true);
    window.removeEventListener("keydown", onKey);
    document.removeEventListener("pointerleave", leave);
    window.removeEventListener("blur", leave);
    document.removeEventListener("visibilitychange", onVisibility);
    window.removeEventListener("resize", invalidate);
  };
}
