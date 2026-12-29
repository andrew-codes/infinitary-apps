import { useLayoutEffect, useMemo } from "react";
import { create } from "zustand";
import { keyPressesNow } from "../app/pressInput";
import { holdsPress, takePress, windowGesture } from "../plugins/frames/frameActivation";
import type { FrameController, FrameMountSpec } from "../plugins/frames/frameController";
import { whenFrameHeld } from "../plugins/frames/frameFocus";
import { microphone } from "../voice/microphone";
import { CaptureDesk, type CaptureView, NOTHING_CAPTURED } from "./captureDesk";
import { startFeed } from "./captureFeed";
import { wasSent } from "./captureGate";

/**
 * This window's camera and microphone for its cards: the one desk
 * (./captureDesk), joined to the window's devices, the main process and what
 * the row and the chip draw.
 */
export const useCapture = create<CaptureView>(() => NOTHING_CAPTURED);

/** Whether the row of the card that captures is in sight; the top bar's chip stands in while it is not. */
export const useCaptureRowSeen = create<{ seen: boolean }>(() => ({ seen: false }));

// A viewer over the card hides its row and the top bar's chip with it.
let covered = false;

let desk: CaptureDesk | null = null;

export function captureDesk(): CaptureDesk {
  if (desk) return desk;
  const { mediaDevices } = navigator;
  const { capture } = window.infinitary;
  const made = new CaptureDesk({
    media: mediaDevices,
    main: {
      begin: (kinds) => capture.begin(kinds),
      end: () => void capture.end().catch(() => {}),
    },
    microphone,
    feed: startFeed,
    now: () => performance.now(),
    shown: () => !document.hidden && !covered,
    takePress: () => {
      // A press that brings focus back from a frame is spent before its click lands.
      const pressed = windowGesture() || keyPressesNow();
      takePress();
      return pressed;
    },
    changed: (view) => useCapture.setState(view),
  });
  capture.onEnded(({ id }) => made.endedByMain(id));
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) made.end();
  });
  mediaDevices.addEventListener("devicechange", () => made.devicesChanged());
  desk = made;
  return made;
}

/** A viewer opened over the card in front, or closed: a capture under it ends, and none starts. */
export function coverCapture(over: boolean): void {
  covered = over;
  if (over) desk?.end();
}

/** What a card's body carries for the camera and microphone. */
export type BodyCapture = {
  cardId: string;
  /** Its code may ask; a copy of a card's part only has its sends held. */
  asks: boolean;
};

/**
 * Joins one card frame to the desk: what its code asks, whether it is in
 * front, and what it may send once the card has used a device.
 */
export function useBodyCapture(
  given: BodyCapture | undefined,
  active: boolean,
  controller: () => FrameController | null,
): FrameMountSpec["capture"] {
  const cardId = given?.asks ? given.cardId : undefined;
  // biome-ignore lint/correctness/useExhaustiveDependencies: the controller is read when the card is told
  const door = useMemo(
    () =>
      cardId === undefined
        ? undefined
        : captureDesk().door(cardId, (permissions) => controller()?.tellCapture({ permissions })),
    [cardId],
  );
  useLayoutEffect(() => {
    door?.show(active);
  }, [door, active]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: the controller is read when a device comes or goes
  useLayoutEffect(() => {
    if (!door) return;
    const changed = () => controller()?.tellCapture({ devicesChanged: true });
    navigator.mediaDevices.addEventListener("devicechange", changed);
    return () => {
      navigator.mediaDevices.removeEventListener("devicechange", changed);
      door.show(false);
    };
  }, [door]);
  return useMemo(
    () => door && { ask: (ask) => door.ask(ask), documentGone: () => door.documentGone() },
    [door],
  );
}

/** Holds a card's sends for the person's press once the card has used a device (./captureGate). */
export function holdCardSends(
  given: BodyCapture | undefined,
  body: string,
  frame: () => HTMLIFrameElement | null,
  onRefusedLink: ((href: string) => void) | undefined,
): NonNullable<FrameMountSpec["holdSends"]> {
  return (needs, href) => {
    if (!given || !desk?.hasCaptured(given.cardId)) return null;
    return new Promise((resolve) =>
      whenFrameHeld(
        frame,
        () => {
          if (needs === "held") return resolve(holdsPress());
          if (!takePress()) return resolve(false);
          const known = needs !== "address" || (href !== undefined && wasSent(body, href));
          if (!known && href !== undefined) onRefusedLink?.(href);
          resolve(known);
        },
        () => resolve(false),
      ),
    );
  };
}
