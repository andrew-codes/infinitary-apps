import * as m from "@shared/i18n/messages.generated";
import type React from "react";
import { useEffect, useRef, useState } from "react";
import { useAnimationLoop } from "../../character/motion";
import { prefersReducedMotion } from "../../character/reducedMotion";
import { readCallLevels } from "../../voice/callLevels";
import { IconButton } from "../core/IconButton";
import { useOverflowTitle } from "../core/overflowTitle";
import { type LeavesFocusTo, useLeavesFocusTo } from "../focus";

/**
 * The call's controls (design skill `components/voice/VoiceInput.prompt.md`,
 * "On a call"): the Call button at the end of the message box, the row the
 * box grows by during a call, and the chip the top bar shows while another
 * view covers the box. The host wires the presses and the keys.
 */

export function Glyph({ d, size = 16 }: { d: string; size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.5}
      strokeLinecap="round"
      strokeLinejoin="round"
      // The smaller buttons keep the browser's own padding, which would squeeze it.
      style={{ flex: "none" }}
      aria-hidden="true"
    >
      <path d={d} />
    </svg>
  );
}

// Lucide phone, phone-off, mic, mic-off and audio-lines.
const PHONE =
  "M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z";
const PHONE_OFF =
  "M10.68 13.31a16 16 0 0 0 3.41 2.6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7 2 2 0 0 1 1.72 2v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.42 19.42 0 0 1-3.33-2.67m-2.67-3.34a19.79 19.79 0 0 1-3.07-8.63A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91M22 2 2 22";
export const MIC =
  "M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3ZM19 10v2a7 7 0 0 1-14 0v-2M12 19v3";
const MIC_OFF =
  "m2 2 20 20M18.89 13.23A7.12 7.12 0 0 0 19 12v-2M5 10v2a7 7 0 0 0 12 5M15 9.34V5a3 3 0 0 0-5.68-1.33M9 9v3a3 3 0 0 0 5.12 2.12M12 19v3";
const AUDIO_LINES = "M2 10v3M6 6v11M10 3v18M14 8v7M18 5v13M22 10v3";

/** A control's key: its drawn label on rest and its name for assistive technology. */
export type ControlKeys = {
  keys?: string | undefined;
  "aria-keyshortcuts"?: string | undefined;
};

/** A call as its controls draw it. */
export type CallFace = {
  state: "connecting" | "live";
  /** When it came on, on `performance.now()`'s clock; the timer counts from here. */
  liveAt: number | null;
  muted: boolean;
  /** The dictation key is held while muted, so the microphone is open. */
  heldOpen: boolean;
  /** The first mate works on something the captain asked. */
  working: boolean;
  onEnd: () => void;
  onMute: () => void;
  endKeys?: ControlKeys;
  muteKeys?: ControlKeys;
};

const CALL_BUTTON = 26;
const CHIP_BUTTON = 22;

/**
 * The voice mark before words the captain said on a call. `hearing`, before
 * the first word arrives, its bars follow the microphone; under reduced
 * motion, and in a page that holds no microphone, they rest.
 */
export function SpokenMark({ hearing = false }: { hearing?: boolean }) {
  return (
    <span
      className="spoken-mark"
      role="img"
      aria-label={m.uiCallSpoken()}
      data-hearing={hearing ? "" : undefined}
    >
      {hearing ? <HearingBars /> : <Glyph d={AUDIO_LINES} size={11} />}
    </span>
  );
}

/** The mark's six bars, each a stroke of its own, as tall as the captain is loud. */
function HearingBars() {
  const ref = useRef<SVGSVGElement>(null);
  const level = useRef(0);
  useAnimationLoop(() => {
    const bars = ref.current?.children;
    if (!bars || prefersReducedMotion()) return;
    level.current = ease(level.current, readCallLevels().captain);
    const now = performance.now();
    for (const [i, bar] of [...bars].entries()) {
      const swing = Math.sin(now / 140 + i * 1.7) * 0.5 + 0.5;
      const tall = 0.3 + 0.7 * Math.min(1, level.current * 1.6) * (0.4 + 0.6 * swing);
      (bar as SVGPathElement).style.transform = `scaleY(${tall})`;
    }
  }, null);
  return (
    <svg
      ref={ref}
      width={11}
      height={11}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.5}
      strokeLinecap="round"
      style={{ flex: "none" }}
      aria-hidden="true"
    >
      {AUDIO_LINES.split("M")
        .slice(1)
        .map((bar) => (
          <path key={bar} d={`M${bar}`} />
        ))}
    </svg>
  );
}

/** Calls the first mate, from the end of the message box. */
export function CallButton({
  onCall,
  keys,
  leavesFocusTo,
}: {
  onCall: () => void;
  keys?: ControlKeys;
  leavesFocusTo?: LeavesFocusTo;
}) {
  const ref = useRef<HTMLSpanElement>(null);
  useLeavesFocusTo(ref, leavesFocusTo);
  return (
    <span className="call-start" ref={ref}>
      <IconButton label={m.uiCallStart()} data-call-start="" {...keys} onClick={onCall}>
        <Glyph d={PHONE} />
      </IconButton>
    </span>
  );
}

function EndButton({ call, size }: { call: CallFace; size: number }) {
  return (
    <IconButton
      label={m.uiCallEnd()}
      tone="danger"
      size={size}
      data-call-end=""
      {...call.endKeys}
      onClick={call.onEnd}
    >
      <Glyph d={PHONE_OFF} size={14} />
    </IconButton>
  );
}

/** Pressed while muted, so its name stays Mute and its state says the rest. */
function MuteButton({ call, size }: { call: CallFace; size: number }) {
  const { muted } = call;
  return (
    <IconButton
      label={m.uiCallMute()}
      restWords={muted ? m.uiCallUnmute() : undefined}
      size={size}
      data-call-mute=""
      aria-pressed={muted}
      {...call.muteKeys}
      onClick={call.onMute}
      style={
        muted
          ? {
              color: "var(--fg-1)",
              background: "var(--bg-3)",
              boxShadow: "inset 0 0 0 1px var(--line-2)",
            }
          : {}
      }
    >
      <Glyph d={muted ? MIC_OFF : MIC} size={14} />
    </IconButton>
  );
}

/** A call's length as a phone writes it: 0:07, 12:40, 1:02:09. */
export function callLength(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  const pad = (n: number) => String(n).padStart(2, "0");
  const minutes = Math.floor(seconds / 60);
  return minutes < 60
    ? `${minutes}:${pad(seconds % 60)}`
    : `${Math.floor(minutes / 60)}:${pad(minutes % 60)}:${pad(seconds % 60)}`;
}

/** Time since a moment on `performance.now()`'s clock, a second at a time; nothing before there is one. */
export function Elapsed({
  since,
  ...marks
}: { since: number | null } & { [mark: `data-${string}`]: string }) {
  const [now, setNow] = useState(() => performance.now());
  useEffect(() => {
    if (since === null) return;
    let timer = 0;
    // Each tick is set for the next whole second, so none is skipped or shown late.
    const tick = () => {
      const at = performance.now();
      setNow(at);
      timer = window.setTimeout(tick, 1000 - ((at - since) % 1000) + 5);
    };
    tick();
    return () => window.clearTimeout(timer);
  }, [since]);
  if (since === null) return null;
  return (
    <span className="call-timer" role="timer" {...marks}>
      {callLength(now - since)}
    </span>
  );
}

const WAVE_HEIGHT = 24;
/** Quieter than this, a voice counts as silent: the room's own sound, never words. */
const HEARD = 0.05;
/** How far a drawn level moves toward what is heard each frame: up fast, down slowly. */
const RISE = 0.35;
const FALL = 0.1;

const ease = (from: number, to: number) => from + (to - from) * (to > from ? RISE : FALL);

type Ink = { accent: string; hot: string };

/** The captain's voice, as dictation draws it: bars that taper at both ends. */
function drawBars(ctx: CanvasRenderingContext2D, w: number, now: number, level: number, ink: Ink) {
  ctx.fillStyle = ink.accent;
  const n = Math.floor(w / 5);
  for (let i = 0; i < n; i++) {
    const taper = Math.exp(-(((i - n / 2) / (n / 2.6)) ** 2));
    const swing = Math.sin(now / 180 + i * 0.9) * 0.5 + 0.5;
    const h = Math.max(2, swing * (0.1 + 0.9 * level) * WAVE_HEIGHT * taper);
    ctx.globalAlpha = 0.4 + 0.6 * taper;
    ctx.fillRect(i * 5, (WAVE_HEIGHT - h) / 2, 2.5, h);
  }
}

/** The first mate's voice: one smooth line. */
function drawVoice(ctx: CanvasRenderingContext2D, w: number, now: number, level: number, ink: Ink) {
  ctx.globalAlpha = 1;
  ctx.strokeStyle = ink.accent;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  for (let i = 0; i <= w; i += 2) {
    const y =
      WAVE_HEIGHT / 2 +
      Math.sin(i / 9 + now / 130) *
        Math.sin(i / 23 - now / 310) *
        Math.sin((Math.PI * i) / w) *
        (3 + 7 * level);
    if (i === 0) ctx.moveTo(i, y);
    else ctx.lineTo(i, y);
  }
  ctx.stroke();
}

/** Work under way: a flat ember line with one dot crossing it, which reduced motion rests at its middle. */
function drawWork(ctx: CanvasRenderingContext2D, w: number, now: number, ink: Ink, still: boolean) {
  const mid = WAVE_HEIGHT / 2;
  ctx.strokeStyle = ink.hot;
  ctx.fillStyle = ink.hot;
  ctx.globalAlpha = 0.45;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(0, mid);
  ctx.lineTo(w, mid);
  ctx.stroke();
  ctx.globalAlpha = 1;
  ctx.beginPath();
  ctx.arc(w * (still ? 0.5 : (now / 2600) % 1), mid, 2.5, 0, 2 * Math.PI);
  ctx.fill();
}

/** Who speaks now: the first mate's line, the captain's bars, or the line of work under way. */
function CallWave({ working }: { working: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const size = useRef(0);
  const ink = useRef<Ink & { readAt: number }>({ accent: "", hot: "", readAt: 0 });
  const captain = useRef(0);
  const firstMate = useRef(0);
  useAnimationLoop((now) => {
    const canvas = ref.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    if (ink.current.readAt === 0 || now - ink.current.readAt > 400) {
      const style = getComputedStyle(canvas);
      ink.current = {
        accent: style.getPropertyValue("--accent").trim(),
        hot: style.getPropertyValue("--hot").trim(),
        readAt: now,
      };
    }
    const dpr = window.devicePixelRatio || 1;
    const w = canvas.clientWidth;
    if (w !== size.current) {
      size.current = w;
      canvas.width = w * dpr;
      canvas.height = WAVE_HEIGHT * dpr;
    }
    const heard = readCallLevels();
    captain.current = ease(captain.current, heard.captain);
    firstMate.current = ease(firstMate.current, heard.firstMate);
    const still = prefersReducedMotion();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, WAVE_HEIGHT);
    if (heard.speaking && !still) drawVoice(ctx, w, now, firstMate.current, ink.current);
    else if (working && (still || captain.current < HEARD))
      drawWork(ctx, w, now, ink.current, still);
    else drawBars(ctx, w, still ? 0 : now, still ? 0 : captain.current, ink.current);
  }, working);
  return (
    <canvas
      ref={ref}
      role="img"
      aria-label={m.uiVoiceLevel()}
      data-call-wave={working ? "working" : "talking"}
      style={{ width: "100%", height: WAVE_HEIGHT, display: "block" }}
    />
  );
}

/** The words that stand in the voice level's place: connecting, or muted and how to speak again. */
function RowWords({ words }: { words: string }) {
  const fit = useOverflowTitle(words);
  return (
    <span className="call-words" data-call-words="" ref={fit.ref} title={fit.title}>
      {words}
    </span>
  );
}

/**
 * The row the message box grows by during a call: End, the voice level, the
 * time and Mute. `mutedWords` names the key that opens the microphone.
 */
export function CallRow({
  call,
  mutedWords,
  leavesFocusTo,
}: {
  call: CallFace;
  mutedWords: string;
  leavesFocusTo?: LeavesFocusTo;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useLeavesFocusTo(ref, leavesFocusTo);
  const closed = call.muted && !call.heldOpen;
  return (
    // biome-ignore lint/a11y/useSemanticElements: the call's controls in the message box, not a form's fields
    <div
      ref={ref}
      className="call-row"
      role="group"
      aria-label={m.uiCallControls()}
      data-call-row={call.state}
    >
      <EndButton call={call} size={CALL_BUTTON} />
      <div className="call-level">
        {call.state === "connecting" ? (
          <RowWords words={m.uiCallConnecting()} />
        ) : closed ? (
          <RowWords words={mutedWords} />
        ) : (
          <CallWave working={call.working} />
        )}
      </div>
      <Elapsed since={call.liveAt} data-call-timer="" />
      <MuteButton call={call} size={CALL_BUTTON} />
    </div>
  );
}

/** Four bars that follow a sound level. */
const BARS = [0.55, 1, 0.8, 0.45];

export function LevelBars({ read }: { read: () => number }) {
  const ref = useRef<HTMLSpanElement>(null);
  const level = useRef(0);
  useAnimationLoop(() => {
    const bars = ref.current?.children;
    if (!bars) return;
    level.current = ease(level.current, read());
    const still = prefersReducedMotion();
    for (const [i, weight] of BARS.entries()) {
      const bar = bars[i] as HTMLElement | undefined;
      if (bar)
        bar.style.height = `${still ? 3 : 3 + 10 * Math.min(1, level.current * weight * 1.6)}px`;
    }
  }, null);
  return (
    <span className="call-bars" aria-hidden="true" ref={ref}>
      {BARS.map((weight) => (
        <i key={weight} />
      ))}
    </span>
  );
}

function whoeverSpeaks(): number {
  const heard = readCallLevels();
  return Math.max(heard.captain, heard.firstMate);
}

/**
 * The call in the top bar, shown while a view covers the message box's row:
 * a dot, the time, who speaks or the state in a word, Mute and End. Drawn
 * for display alone (`display`), as over other apps (docs/live-voice/chip-over-other-apps.md), it
 * has no buttons and no voice bars, since the voice levels live in the page holding the call.
 */
export function CallChip({
  call,
  style,
  leavesFocusTo,
  display = false,
}: {
  call: CallFace;
  style?: React.CSSProperties;
  leavesFocusTo?: LeavesFocusTo;
  display?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useLeavesFocusTo(ref, leavesFocusTo);
  const closed = call.muted && !call.heldOpen;
  const word =
    call.state === "connecting"
      ? m.uiCallConnecting()
      : call.working
        ? m.shellLastTurnWorking()
        : closed
          ? m.uiCallMuted()
          : null;
  const kind = call.state === "connecting" ? "connecting" : call.working ? "working" : "live";
  if (display)
    return (
      <div
        className="call-chip"
        role="status"
        aria-label={m.uiCallControls()}
        data-call-chip={kind}
        data-call-chip-display=""
        data-call-chip-muted={closed ? "" : undefined}
        style={style}
      >
        <span className="call-dot" aria-hidden="true" />
        <Elapsed since={call.liveAt} data-call-timer="" />
        {word !== null && <span className="call-words">{word}</span>}
      </div>
    );
  return (
    // biome-ignore lint/a11y/useSemanticElements: the call's controls in the top bar, not a form's fields
    <div
      ref={ref}
      className="call-chip"
      role="group"
      aria-label={m.uiCallControls()}
      data-call-chip={kind}
      style={style}
    >
      <span className="call-dot" aria-hidden="true" />
      <Elapsed since={call.liveAt} data-call-timer="" />
      {word === null ? (
        <LevelBars read={whoeverSpeaks} />
      ) : (
        <span className="call-words">{word}</span>
      )}
      <span className="call-chip-buttons">
        <MuteButton call={call} size={CHIP_BUTTON} />
        <EndButton call={call} size={CHIP_BUTTON} />
      </span>
    </div>
  );
}
