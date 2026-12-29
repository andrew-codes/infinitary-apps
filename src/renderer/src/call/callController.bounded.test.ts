import { CALL_AUDIO_IN_RATE } from "@shared/liveVoice";
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { SPEAKERS_POLL_MS, SPEAKERS_WAIT_MS } from "./callAudio";
import {
  endCall,
  followSharedCall,
  holdMicrophoneOpen,
  startCall,
  toggleMute,
  useCallStore,
} from "./callController";
import {
  clearCallStage,
  openMicrophone,
  playSpeakers,
  settled,
  speakers,
  stage,
  stubCallStage,
} from "./callTestKit";

/**
 * The call's microphone and speakers rule (docs/live-voice.md, "Audio" and
 * "Mute"; the asks: "the microphone's release at hang-up", the approved
 * look's "Mute stops the window sending your voice", and INF-17105's "Make
 * sure the audio can actually be heard before saying the call has started"):
 *
 * 1. Whenever the window shows no call, every microphone it opened is
 *    released, and no call is left on at the first mate's computer.
 * 2. Nothing the captain says is sent unless the window shows a call that is
 *    on and not muted, or the dictation key holds its microphone open.
 * 3. The window shows a call on only while its speakers play.
 * 4. While a game holds exclusive full screen on Windows, nothing the captain
 *    says is sent, whatever Mute says (the approved plan of calls in the card
 *    overlay, INF-15581: "the microphone mutes; when the game lets go the mute
 *    goes back to how the person left it").
 *
 * A bounded check: every order of up to 9 of the events below on the real
 * controller, capture and playback, over a first mate's computer that holds
 * one call at a time, a microphone that opens when the order says so, and
 * speakers that reach the sound device when the order says so. Rule 4 is
 * tried in orders of their own, over the events that open the microphone.
 */

type Step =
  | "press call"
  | "the computer takes the call"
  | "the voice answers"
  | "the microphone opens"
  | "the microphone is refused"
  | "the speakers play"
  | "the speakers stay silent past the wait"
  | "press end"
  | "press mute"
  | "hold the key"
  | "release the key"
  | "the provider closes"
  | "a game takes the screen"
  | "the game lets the screen go"
  | "speak";

const STEPS: Step[] = [
  "press call",
  "the computer takes the call",
  "the voice answers",
  "the microphone opens",
  "the microphone is refused",
  "the speakers play",
  "the speakers stay silent past the wait",
  "press end",
  "press mute",
  "hold the key",
  "release the key",
  "the provider closes",
  "speak",
];
const GAME_STEPS: Step[] = [
  "press call",
  "the computer takes the call",
  "the voice answers",
  "the microphone opens",
  "the speakers play",
  "press mute",
  "a game takes the screen",
  "the game lets the screen go",
  "speak",
];
const BOUND = 9;

/** Whether a game holds the screen, as the main process last told the page during this call. */
let gameOn = false;

/** 100 ms of a loud voice: one whole piece, so whatever leaves leaves at once. */
const SPEECH = new Float32Array(CALL_AUDIO_IN_RATE / 10).fill(0.5);
const SILENCE = /^A*=*$/;

beforeAll(stubCallStage);
afterAll(() => vi.unstubAllGlobals());
beforeEach(() => vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] }));
afterEach(() => vi.useRealTimers());

/** Speakers the window opened that are still on. */
const open = () => {
  const ctx = speakers();
  return ctx && !ctx.closed ? ctx : undefined;
};

/** Whether the step can happen now: a person cannot press End with no call on screen. */
function possible(step: Step): boolean {
  const { state, muted, heldOpen } = useCallStore.getState();
  if (step === "press call") return state === "idle";
  if (step === "press end" || step === "press mute") return state !== "idle";
  if (step === "hold the key") return muted && !heldOpen;
  if (step === "release the key") return heldOpen;
  if (step === "the computer takes the call") return stage.computer.asked.length > 0;
  if (step === "the voice answers") return Boolean(stage.computer.call?.opening);
  if (step === "the provider closes") return stage.computer.call !== null;
  if (step === "a game takes the screen") return state !== "idle" && !gameOn;
  if (step === "the game lets the screen go") return gameOn;
  if (step === "speak") return stage.heard.length > 0;
  if (step === "the speakers play") return open()?.playing === false;
  if (step === "the speakers stay silent past the wait")
    return open()?.playing === false && state === "connecting";
  return stage.waiting.length > 0;
}

function tellGame(on: boolean): void {
  gameOn = on;
  for (const listen of stage.computer.askedListeners) listen({ kind: "hush", on });
}

function take(step: Step): void {
  if (step === "press call") void startCall();
  else if (step === "press end") endCall();
  else if (step === "press mute") toggleMute();
  else if (step === "hold the key") holdMicrophoneOpen(true);
  else if (step === "release the key") holdMicrophoneOpen(false);
  else if (step === "the computer takes the call") stage.computer.take();
  else if (step === "the voice answers") stage.computer.answer();
  else if (step === "the provider closes")
    stage.computer.end(stage.computer.call?.id ?? "", "provider-closed");
  else if (step === "a game takes the screen") tellGame(true);
  else if (step === "the game lets the screen go") tellGame(false);
  else if (step === "speak") for (const listen of stage.heard) listen(SPEECH);
  else if (step === "the microphone is refused")
    stage.waiting.shift()?.reject(new Error("refused"));
  else if (step === "the speakers play") {
    playSpeakers();
    vi.advanceTimersByTime(SPEAKERS_POLL_MS);
  } else if (step === "the speakers stay silent past the wait")
    vi.advanceTimersByTime(SPEAKERS_WAIT_MS);
  else openMicrophone();
}

/** Takes the steps in order, checking the rule after each; answers what can happen next. */
async function run(steps: readonly Step[], events: readonly Step[]): Promise<Step[]> {
  clearCallStage();
  followSharedCall();
  gameOn = false;
  for (const [at, step] of steps.entries()) {
    const context = steps.slice(0, at + 1).join(", ");
    const before = useCallStore.getState();
    const sent = stage.computer.spoken.length;
    take(step);
    await settled();
    const words = stage.computer.spoken.slice(sent).filter((pcm) => !SILENCE.test(pcm));
    const mayHear =
      step === "speak" && before.state === "live" && !gameOn && (!before.muted || before.heldOpen);
    expect(words.length, `${context}: words sent`).toBe(mayHear ? 1 : 0);
    const now = useCallStore.getState();
    if (now.state === "live") expect(open()?.playing, `${context}: speakers playing`).toBe(true);
    if (now.state !== "idle") continue;
    gameOn = false;
    expect(stage.tracks.filter((track) => track.live).length, `${context}: open microphones`).toBe(
      0,
    );
    expect(stage.computer.call, `${context}: a call left on`).toBeNull();
    expect(now.problem, context).not.toBe("busy");
  }
  return events.filter(possible);
}

/** Ends whatever the order left on, so the next starts from no call. */
async function clear(): Promise<void> {
  endCall();
  stage.computer.take();
  stage.computer.answer();
  for (const asked of stage.waiting.splice(0)) asked.reject(new Error("over"));
  await settled();
  // A wait the order left looking at closed speakers gives up.
  vi.advanceTimersByTime(SPEAKERS_WAIT_MS);
  await settled();
}

/** Tries every order of the events, from a press of Call; answers how many it tried. */
async function everyOrder(events: readonly Step[]): Promise<number> {
  let orders = 0;
  let grown: Step[][] = [["press call"]];
  while (grown.length > 0) {
    const longer: Step[][] = [];
    for (const steps of grown) {
      const next = await run(steps, events);
      await clear();
      orders++;
      if (steps.length < BOUND) for (const step of next) longer.push([...steps, step]);
    }
    grown = longer;
  }
  return orders;
}

it(`releases the microphone with the call, sends only what an open one hears and shows a call on only while its speakers play, in every order of up to ${BOUND} events`, async () => {
  // Counted, so a change that stops most orders from being tried fails here.
  expect(await everyOrder(STEPS)).toBeGreaterThan(19_000);
  // Trying every order took up to 16 seconds on a busy machine, past the default 5.
}, 60_000);

it(`sends nothing while a game holds the screen, and only an open microphone's words once it lets go, in every order of up to ${BOUND} events`, async () => {
  expect(await everyOrder(GAME_STEPS)).toBeGreaterThan(12_000);
}, 60_000);
