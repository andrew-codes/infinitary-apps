import * as m from "@shared/i18n/messages.generated";
import type React from "react";
import { useRef } from "react";
import { Button } from "../core/Button";
import { IconButton } from "../core/IconButton";
import { type LeavesFocusTo, useLeavesFocusTo } from "../focus";
import { type ControlKeys, Elapsed, Glyph, LevelBars, MIC } from "./CallControls";

/**
 * A card's camera and microphone (design skill
 * `components/voice/VoiceInput.prompt.md`, "A card's camera and microphone"):
 * the row above the card's body where the person allows and stops them, and
 * the chip the top bar shows while the row is out of sight.
 */

// Lucide video, square and x.
const VIDEO =
  "m16 13 5.223 3.482a.5.5 0 0 0 .777-.416V7.87a.5.5 0 0 0-.752-.432L16 10.5M4 6h10a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2z";
const STOP = "M7 7h10v10H7z";
const CLOSE = "M18 6 6 18M6 6l12 12";

const CHIP_BUTTON = 22;

type Kinds = { camera: boolean; microphone: boolean };

/** One kind of device's choices, drawn once there is more than one. */
export type DevicePick = {
  label: string;
  choices: readonly { id: string; label: string }[];
  picked: string;
  onPick: (id: string) => void;
};

function Marks({ camera, microphone }: Kinds) {
  return (
    <span className="capture-marks" aria-hidden="true">
      {camera && <Glyph d={VIDEO} size={14} />}
      {microphone && <Glyph d={MIC} size={14} />}
    </span>
  );
}

function Row({
  state,
  leavesFocusTo,
  children,
}: {
  state: "asking" | "on" | "shut";
  leavesFocusTo?: LeavesFocusTo | undefined;
  children: React.ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useLeavesFocusTo(ref, leavesFocusTo);
  return (
    // biome-ignore lint/a11y/useSemanticElements: controls in the card's chrome, not a form's fields
    <div
      ref={ref}
      className="capture-row"
      role="group"
      aria-label={m.captureControls()}
      data-card-capture={state}
    >
      {children}
    </div>
  );
}

/** The card's code asked, and waits for the person. */
export function CaptureAskRow({
  words,
  kinds,
  onAllow,
  onNotNow,
  allowKeys,
  notNowKeys,
  leavesFocusTo,
}: {
  words: string;
  kinds: Kinds;
  onAllow: () => void;
  onNotNow: () => void;
  allowKeys?: ControlKeys;
  notNowKeys?: ControlKeys;
  leavesFocusTo?: LeavesFocusTo;
}) {
  return (
    <Row state="asking" leavesFocusTo={leavesFocusTo}>
      <Marks {...kinds} />
      <span className="capture-words" role="status">
        {words}
      </span>
      <span className="capture-buttons">
        <Button
          variant="ghost"
          size="sm"
          data-capture-not-now=""
          {...notNowKeys}
          onClick={onNotNow}
        >
          {m.captureNotNow()}
        </Button>
        <Button variant="primary" size="sm" data-capture-allow="" {...allowKeys} onClick={onAllow}>
          {m.captureAllow()}
        </Button>
      </span>
    </Row>
  );
}

/** The card has a device open, or waits for its microphone back. */
export function CaptureOnRow({
  words,
  kinds,
  since,
  level,
  picks,
  onStop,
  onMicrophone,
  stopKeys,
  allowKeys,
  leavesFocusTo,
}: {
  words: string;
  /** The devices that are open now. */
  kinds: Kinds;
  /** When it came on, on `performance.now()`'s clock; null while it opens. */
  since: number | null;
  level: () => number;
  picks: readonly DevicePick[];
  onStop: () => void;
  /** Turns the microphone back on, once a call or dictation let it go. */
  onMicrophone?: (() => void) | undefined;
  stopKeys?: ControlKeys;
  allowKeys?: ControlKeys;
  leavesFocusTo?: LeavesFocusTo;
}) {
  return (
    <Row state="on" leavesFocusTo={leavesFocusTo}>
      <span className="call-dot" aria-hidden="true" />
      <span className="capture-words" role="status">
        {words}
      </span>
      {kinds.microphone && <LevelBars read={level} />}
      <Elapsed since={since} data-capture-timer="" />
      {picks.map((pick) => (
        <select
          key={pick.label}
          className="capture-pick"
          aria-label={pick.label}
          title={pick.choices.find((choice) => choice.id === pick.picked)?.label}
          value={pick.picked}
          onChange={(event) => pick.onPick(event.target.value)}
        >
          {pick.choices.map((choice) => (
            <option key={choice.id} value={choice.id}>
              {choice.label}
            </option>
          ))}
        </select>
      ))}
      <span className="capture-buttons">
        {onMicrophone && (
          <Button
            variant="secondary"
            size="sm"
            data-capture-allow=""
            {...allowKeys}
            onClick={onMicrophone}
          >
            {m.captureTurnOnMicrophone()}
          </Button>
        )}
        <Button variant="secondary" size="sm" data-capture-stop="" {...stopKeys} onClick={onStop}>
          {m.captureStop()}
        </Button>
      </span>
    </Row>
  );
}

/** The person allowed it, and the computer keeps the device shut. */
export function CaptureShutRow({
  words,
  onClose,
  leavesFocusTo,
}: {
  words: string;
  onClose: () => void;
  leavesFocusTo?: LeavesFocusTo;
}) {
  return (
    <Row state="shut" leavesFocusTo={leavesFocusTo}>
      <span className="capture-words" data-wraps="" role="status">
        {words}
      </span>
      <IconButton label={m.captureClose()} size={CHIP_BUTTON} onClick={onClose}>
        <Glyph d={CLOSE} size={14} />
      </IconButton>
    </Row>
  );
}

/** A card's capture in the top bar, while its row is out of sight. */
export function CaptureChip({
  words,
  kinds,
  since,
  level,
  onStop,
  stopKeys,
  style,
  leavesFocusTo,
}: {
  words: string;
  kinds: Kinds;
  since: number | null;
  level: () => number;
  onStop: () => void;
  stopKeys?: ControlKeys;
  style?: React.CSSProperties;
  leavesFocusTo?: LeavesFocusTo;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useLeavesFocusTo(ref, leavesFocusTo);
  return (
    // biome-ignore lint/a11y/useSemanticElements: controls in the top bar, not a form's fields
    <div
      ref={ref}
      className="call-chip"
      role="group"
      aria-label={words}
      title={words}
      data-capture-chip=""
      style={style}
    >
      <span className="call-dot" aria-hidden="true" />
      <Marks {...kinds} />
      <Elapsed since={since} data-capture-timer="" />
      {kinds.microphone && <LevelBars read={level} />}
      <span className="call-chip-buttons">
        <IconButton
          label={m.captureStopCard()}
          tone="danger"
          size={CHIP_BUTTON}
          data-capture-stop=""
          {...stopKeys}
          onClick={onStop}
        >
          <Glyph d={STOP} size={14} />
        </IconButton>
      </span>
    </div>
  );
}
