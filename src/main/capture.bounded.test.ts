import type { CaptureKinds, CaptureStarted } from "@shared/capture";
import type { MicAccess } from "@shared/voice";
import { expect, it, vi } from "vitest";

vi.mock("electron", () => ({ app: {}, powerMonitor: {}, systemPreferences: {} }));

import { type Captor, Captures } from "./capture";

/**
 * The approved plan for a card's camera on a Mac (INF-17658, "Infinitary
 * itself"): "have macOS ask at the first Allow, never before", beside its
 * rule that only a press on Allow opens a device and every ending closes it.
 *
 * 1. macOS asks a person only when Allow is pressed for a camera nobody has
 *    answered about yet.
 * 2. A device may open only for the newest Allow, once macOS's answer is yes,
 *    and an ending that comes while macOS asks holds whatever the answer is.
 * 3. A capture that runs goes on while macOS asks for another device, and
 *    after a no.
 *
 * A bounded check: every order of up to BOUND of the events below on the real
 * owner, with two windows. What may be open is worked out from the events.
 */

const STEPS = [
  "one allows its camera",
  "one allows its microphone",
  "one allows both",
  "two allows its camera",
  "the person tells macOS yes",
  "the person tells macOS no",
  "one stops",
  "two stops",
  "one loads again",
  "the computer locks",
  "the computer unlocks",
  "the computer sleeps",
  "the computer wakes",
] as const;
type Step = (typeof STEPS)[number];
const BOUND = 5;

type Name = "one" | "two";
type Capture = { window: Name; kinds: CaptureKinds };

const ALLOWS: Partial<Record<Step, Capture>> = {
  "one allows its camera": { window: "one", kinds: { camera: true, microphone: false } },
  "one allows its microphone": { window: "one", kinds: { camera: false, microphone: true } },
  "one allows both": { window: "one", kinds: { camera: true, microphone: true } },
  "two allows its camera": { window: "two", kinds: { camera: true, microphone: false } },
};

class Window implements Captor {
  readonly listeners = new Set<() => void>();
  ended = () => {};
  onGone = (listener: () => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };
}

const settled = async () => {
  for (let i = 0; i < 6; i++) await Promise.resolve();
};

class World {
  camera: MicAccess = "not-determined";
  readonly questions: ((allowed: boolean) => void)[] = [];
  asked = 0;
  readonly answers: CaptureStarted[] = [];
  readonly windows = { one: new Window(), two: new Window() };
  readonly captures = new Captures({
    access: (kind) => (kind === "camera" ? this.camera : "granted"),
    askForCamera: () => {
      this.asked += 1;
      return new Promise((answer) => this.questions.push(answer));
    },
    locked: () => false,
  });

  // What the rules say, from the events alone.
  open: Capture | null = null;
  waits: Capture | null = null;
  mayAsk = 0;
  allowed = 0;
  locked = false;
  asleep = false;

  possible(step: Step): boolean {
    switch (step) {
      case "the person tells macOS yes":
      case "the person tells macOS no":
        return this.questions.length > 0;
      case "the computer locks":
        return !this.locked;
      case "the computer unlocks":
        return this.locked;
      case "the computer sleeps":
        return !this.asleep;
      case "the computer wakes":
        return this.asleep;
      default:
        return true;
    }
  }

  over(window?: Name) {
    if (!window || this.open?.window === window) this.open = null;
    if (!window || this.waits?.window === window) this.waits = null;
  }

  take(step: Step): unknown {
    const { captures, windows } = this;
    const allow = ALLOWS[step];
    if (allow) {
      this.allowed += 1;
      this.waits = null;
      const away = this.locked || this.asleep;
      if (!away && allow.kinds.camera && this.camera === "not-determined") {
        this.mayAsk += 1;
        this.waits = allow;
      } else if (!away && !(allow.kinds.camera && this.camera === "denied")) this.open = allow;
      const window = windows[allow.window];
      void captures.begin(window, window, allow.kinds).then((said) => this.answers.push(said));
      return undefined;
    }
    switch (step) {
      case "the person tells macOS yes":
        this.camera = "granted";
        this.open = this.waits ?? this.open;
        this.waits = null;
        for (const answer of this.questions.splice(0)) answer(true);
        return undefined;
      case "the person tells macOS no":
        this.camera = "denied";
        this.waits = null;
        for (const answer of this.questions.splice(0)) answer(false);
        return undefined;
      case "one stops":
        this.over("one");
        return captures.end(windows.one);
      case "two stops":
        this.over("two");
        return captures.end(windows.two);
      case "one loads again":
        this.over("one");
        for (const gone of [...windows.one.listeners]) gone();
        return undefined;
      case "the computer locks":
        this.locked = true;
        this.over();
        return captures.setAway("locked", true);
      case "the computer unlocks":
        this.locked = false;
        return captures.setAway("locked", false);
      case "the computer sleeps":
        this.asleep = true;
        this.over();
        return captures.setAway("asleep", true);
      case "the computer wakes":
        this.asleep = false;
        return captures.setAway("asleep", false);
    }
  }

  check(order: readonly Step[]): void {
    const { captures, open, waits } = this;
    const why = order.join(", ");
    expect(captures.allows("camera"), `${why}: camera`).toBe(open?.kinds.camera ?? false);
    expect(captures.allows("microphone"), `${why}: microphone`).toBe(
      open?.kinds.microphone ?? false,
    );
    expect(this.asked, `${why}: questions macOS asked`).toBe(this.mayAsk);
    // Every Allow is answered but the one a person still has to answer, so no row stays at "Turning on".
    expect(this.answers.length, `${why}: answers`).toBe(this.allowed - (waits ? 1 : 0));
    const heard = this.windows.one.listeners.size + this.windows.two.listeners.size;
    expect(heard, `${why}: windows still listened to`).toBe((open ? 1 : 0) + (waits ? 1 : 0));
  }
}

it(`asks and opens only as the rules say in every order of up to ${BOUND} events`, async () => {
  // The lock is asked on a timer while a capture runs, which no order here waits for.
  vi.useFakeTimers();
  try {
    let orders: Step[][] = [[]];
    let openedByAnswer = 0;
    for (let length = 1; length <= BOUND; length++) {
      const longer: Step[][] = [];
      for (const order of orders)
        for (const step of STEPS) {
          const world = new World();
          for (const before of order) {
            world.take(before);
            await settled();
          }
          if (!world.possible(step)) continue;
          world.take(step);
          await settled();
          const next = [...order, step];
          world.check(next);
          if (step === "the person tells macOS yes" && world.captures.allows("camera"))
            openedByAnswer += 1;
          if (length < BOUND) longer.push(next);
          vi.clearAllTimers();
        }
      orders = longer;
    }
    expect(openedByAnswer).toBeGreaterThan(0);
  } finally {
    vi.useRealTimers();
  }
}, 120_000);
