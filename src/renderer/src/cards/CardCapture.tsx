import { formatNumber } from "@shared/i18n/format";
import * as m from "@shared/i18n/messages.generated";
import type React from "react";
import { useEffect, useRef } from "react";
import { useCommandKeys } from "../app/keyHints";
import type { CaptureView } from "../capture/captureDesk";
import { captureDesk, useCapture, useCaptureRowSeen } from "../capture/windowCapture";
import {
  CaptureAskRow,
  CaptureChip,
  CaptureOnRow,
  CaptureShutRow,
  type DevicePick,
} from "../design/voice/CaptureControls";

type On = NonNullable<CaptureView["on"]>;

const level = () => captureDesk().level;

/** The devices that are open now: a microphone a call or dictation took is not. */
const openNow = (on: On) => ({
  camera: on.camera,
  microphone: on.microphone && on.microphoneState === "on",
});

function askWords(kinds: { camera: boolean; microphone: boolean }): string {
  if (kinds.camera && kinds.microphone) return m.captureAsksBoth();
  return kinds.camera ? m.captureAsksCamera() : m.captureAsksMicrophone();
}

function onWords(on: On): string {
  if (on.opening) return m.captureOpening();
  if (!on.microphone) return m.captureOnCamera();
  switch (on.microphoneState) {
    case "on":
      return on.camera ? m.captureOnBoth() : m.captureOnMicrophone();
    case "call":
      return on.camera ? m.captureCallBoth() : m.captureCallMicrophone();
    case "dictation":
      return on.camera ? m.captureDictationBoth() : m.captureDictationMicrophone();
    case "offered":
      return on.camera ? m.captureFreeBoth() : m.captureFreeMicrophone();
  }
}

/** A picker for each open kind the computer has more than one of. */
function picksOf(on: On): DevicePick[] {
  const open = openNow(on);
  return (["camera", "microphone"] as const).flatMap((kind) =>
    open[kind] && on.choices[kind].length > 1
      ? [
          {
            label: kind === "camera" ? m.capturePickCamera() : m.capturePickMicrophone(),
            choices: on.choices[kind].map(({ id, label }, i) => ({
              id,
              label: label || m.captureUnnamedDevice({ number: formatNumber(i + 1) }),
            })),
            picked: on.picked[kind],
            onPick: (id: string) => void captureDesk().pick(kind, id),
          },
        ]
      : [],
  );
}

/** How much of the row must show for its Stop to be one the person can find and press. */
const HALF = 0.5;

/** Focus goes back to the card, never onto a control that would undo the press just made. */
const toCard = (row: HTMLElement) =>
  row.closest<HTMLElement>('[data-window-region="card"]') ?? undefined;

/** The row above a card's body for its camera and microphone; nothing while the card asks and holds none. */
export function CardCapture({ cardId }: { cardId: string }) {
  const { asking, on, shut } = useCapture();
  const allowKeys = useCommandKeys("cards.capture-allow");
  const notNowKeys = useCommandKeys("cards.capture-not-now");
  const stopKeys = useCommandKeys("cards.capture-stop");
  const mine = on?.cardId === cardId ? on : null;
  const row = useRef<HTMLDivElement>(null);
  const holds = mine !== null;
  // The top bar's chip stands in while this row is scrolled or folded out of sight.
  useEffect(() => {
    const element = row.current;
    if (!holds || !element) return;
    const observer = new IntersectionObserver(
      (entries) => {
        useCaptureRowSeen.setState({ seen: (entries.at(-1)?.intersectionRatio ?? 0) >= HALF });
      },
      { threshold: HALF },
    );
    observer.observe(element);
    return () => {
      observer.disconnect();
      useCaptureRowSeen.setState({ seen: false });
    };
  }, [holds]);
  const asks = asking?.cardId === cardId;
  // A card too short for its title and its body starts scrolled past this row.
  useEffect(() => {
    if (asks) row.current?.scrollIntoView({ block: "nearest" });
  }, [asks]);
  return (
    <div ref={row} style={{ display: "grid", gap: "var(--space-2)" }}>
      {mine && (
        <CaptureOnRow
          words={onWords(mine)}
          kinds={openNow(mine)}
          since={mine.since}
          level={level}
          picks={picksOf(mine)}
          onStop={() => captureDesk().end()}
          onMicrophone={
            mine.microphoneState === "offered"
              ? () => void captureDesk().resumeMicrophone()
              : undefined
          }
          stopKeys={stopKeys}
          allowKeys={allowKeys}
          leavesFocusTo={toCard}
        />
      )}
      {asks && (
        <CaptureAskRow
          words={askWords(asking)}
          kinds={asking}
          onAllow={() => void captureDesk().allow()}
          onNotNow={() => captureDesk().notNow()}
          allowKeys={allowKeys}
          notNowKeys={notNowKeys}
          leavesFocusTo={toCard}
        />
      )}
      {shut?.cardId === cardId && shut.why !== "locked" && (
        <CaptureShutRow
          words={shut.why === "managed" ? m.captureShutManaged() : m.captureShutOff()}
          onClose={() => captureDesk().notNow()}
          leavesFocusTo={toCard}
        />
      )}
    </div>
  );
}

/** Whether `CardCapture` draws anything for this card. */
export function useCardCaptureShown(cardId: string): boolean {
  return useCapture(
    ({ asking, on, shut }) =>
      asking?.cardId === cardId ||
      on?.cardId === cardId ||
      (shut?.cardId === cardId && shut.why !== "locked"),
  );
}

/** The capture's chip in the top bar, while its card's row is out of sight. */
export function CoveredCapture({
  style,
  leavesFocusTo,
}: {
  style: React.CSSProperties;
  leavesFocusTo: (chip: HTMLElement) => HTMLElement | undefined;
}) {
  const on = useCapture((s) => s.on);
  const seen = useCaptureRowSeen((s) => s.seen);
  const stopKeys = useCommandKeys("cards.capture-stop");
  if (!on || seen) return null;
  return (
    <CaptureChip
      words={onWords(on)}
      kinds={openNow(on)}
      since={on.since}
      level={level}
      onStop={() => captureDesk().end()}
      stopKeys={stopKeys}
      style={style}
      leavesFocusTo={leavesFocusTo}
    />
  );
}
