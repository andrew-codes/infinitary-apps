import type { CaptureAnswer } from "@shared/plugins/capture";
import { afterAll, expect, it, vi } from "vitest";
import type { CaptureDoor } from "./captureDesk";
import { CaptureStage, OPEN_BOTH, settled } from "./captureTestKit";

/**
 * The approved plan's rules for a card's camera and microphone
 * (docs/live-prototype-security.md, "Camera and microphone"):
 *
 * 1. A card receives pictures or sound only while it is open and after a
 *    press on Allow for that card.
 * 2. Every event that turns a capture off stops the devices, in any order,
 *    and only a press starts them again.
 * 3. At most one of a call, dictation and a card has the microphone.
 *
 * A bounded check: every order of up to BOUND of the events below on the real
 * desk and the real microphone owner, with two cards, over devices and a main
 * process that answer when the order says so. Orders that reach the same
 * state, as `standing` reads it, go on from it once: from the shortest order
 * that reached it.
 */

const CARDS = ["one", "two"] as const;
type Card = (typeof CARDS)[number];

const STEPS = [
  "card one asks",
  "card two asks",
  "card one asks for its microphone alone",
  "press Allow",
  "Allow runs with no press",
  "press Not now",
  "press Stop",
  "press Turn on microphone",
  "Turn on microphone runs with no press",
  "the main process answers",
  "the computer keeps a device off",
  "a device opens",
  "a device is refused",
  "a call starts",
  "the call ends",
  "dictation starts",
  "dictation ends",
  "the camera is unplugged",
  "card one stops its microphone",
  "card one is revised",
  "card two comes to the front",
  "card one comes to the front",
  "the window is hidden",
  "the window shows",
  "the computer locks",
  "the computer unlocks",
] as const;
type Step = (typeof STEPS)[number];
const BOUND = 12;

class World {
  readonly stage = new CaptureStage();
  readonly doors: Record<Card, CaptureDoor>;
  readonly answers: { card: Card; answer: CaptureAnswer }[] = [];
  front: Card = "one";
  /** What the rules say may be open: worked out from the events alone, never read from the desk. */
  mayOpen: Card | null = null;
  mayHear = false;
  voice: { user: "call" | "dictation"; release: () => void } | null = null;

  constructor() {
    const { desk } = this.stage;
    this.doors = { one: desk.door("one", () => {}), two: desk.door("two", () => {}) };
    this.doors.one.show(true);
  }

  over() {
    this.mayOpen = null;
    this.mayHear = false;
  }

  possible(step: Step): boolean {
    const { stage, voice, front } = this;
    const { asking, on } = stage.view;
    switch (step) {
      case "card one asks":
      case "card two asks":
      case "card one asks for its microphone alone":
        // One ask waiting at a time: more join the same row.
        return !asking;
      case "press Allow":
      case "Allow runs with no press":
      case "press Not now":
        return asking !== null && !stage.hidden;
      case "press Stop":
        return on !== null && !stage.hidden;
      case "press Turn on microphone":
      case "Turn on microphone runs with no press":
        return on?.microphoneState === "offered";
      case "the main process answers":
        return stage.asked.length > 0;
      case "the computer keeps a device off":
        return stage.asked.length > 0 && !stage.locked;
      case "a device opens":
      case "a device is refused":
        return stage.opening.length > 0;
      case "a call starts":
      case "dictation starts":
        return !voice;
      case "the call ends":
        return voice?.user === "call";
      case "dictation ends":
        return voice?.user === "dictation";
      case "the camera is unplugged":
        return stage.live("camera") > 0;
      case "card one stops its microphone":
        return stage.view.on?.cardId === "one" && stage.view.on.microphone;
      case "card one is revised":
        return front === "one";
      case "card two comes to the front":
        return front === "one";
      case "card one comes to the front":
        return front === "two";
      case "the window is hidden":
        return !stage.hidden;
      case "the window shows":
        return stage.hidden;
      case "the computer locks":
        return !stage.locked;
      case "the computer unlocks":
        return stage.locked;
    }
  }

  ask(card: Card, ask = OPEN_BOTH) {
    void this.doors[card].ask(ask).then((answer) => this.answers.push({ card, answer }));
  }

  bring(card: Card) {
    this.over();
    this.doors[this.front].show(false);
    this.front = card;
    this.doors[card].show(true);
  }

  speak(user: "call" | "dictation") {
    this.mayHear = false;
    const release = this.stage.microphone.claim(user);
    if (release) this.voice = { user, release };
  }

  quiet() {
    this.voice?.release();
    this.voice = null;
  }

  take(step: Step): unknown {
    const { stage, doors } = this;
    const { asking } = stage.view;
    switch (step) {
      case "card one asks":
        return this.ask("one");
      case "card two asks":
        return this.ask("two");
      case "card one asks for its microphone alone":
        return this.ask("one", { op: "open", microphone: {} });
      case "press Allow":
        this.mayOpen = CARDS.find((card) => card === asking?.cardId) ?? null;
        this.mayHear = this.voice === null;
        return stage.allow();
      case "Allow runs with no press":
        stage.now += 1_000;
        return void stage.desk.allow();
      case "press Not now":
        return stage.desk.notNow();
      case "press Stop":
        this.over();
        return stage.desk.end();
      case "press Turn on microphone":
        this.mayHear = this.voice === null;
        return stage.press(() => void stage.desk.resumeMicrophone());
      case "Turn on microphone runs with no press":
        return void stage.desk.resumeMicrophone();
      case "the main process answers":
        return stage.answer();
      case "the computer keeps a device off": {
        const running = [stage.live("camera"), stage.live("microphone")];
        stage.keepOff();
        // What a card already had goes on, as a website's first stream does.
        expect([stage.live("camera"), stage.live("microphone")]).toEqual(running);
        return;
      }
      case "a device opens":
        return stage.opening.shift()?.open();
      case "a device is refused":
        return stage.opening.shift()?.refuse("NotReadableError");
      case "a call starts":
        return this.speak("call");
      case "dictation starts":
        return this.speak("dictation");
      case "the call ends":
      case "dictation ends":
        return this.quiet();
      case "the camera is unplugged":
        return stage.tracks.find((track) => track.live && track.kind === "camera")?.unplug();
      case "card one stops its microphone": {
        const latest = this.answers.findLast(({ card, answer }) => card === "one" && answer.ok);
        if (!latest?.answer.ok || !("tracks" in latest.answer)) return;
        const track = latest.answer.tracks.find(({ kind }) => kind === "microphone");
        const port = latest.answer.port as unknown as { say: (data: unknown) => void };
        if (!track) return;
        const live = stage.live("microphone");
        const told = stage.told.get(track.id)?.at(-1) ?? (track.muted ? "mute" : "on");
        port.say({ type: "stop", track: track.id });
        // The card's own stop closes that track's device at once, and no other.
        expect(stage.live("microphone")).toBe(told === "mute" || told === "end" ? live : live - 1);
        return;
      }
      case "card one is revised":
        this.over();
        return doors.one.documentGone();
      case "card two comes to the front":
        return this.bring("two");
      case "card one comes to the front":
        return this.bring("one");
      case "the window is hidden":
        this.over();
        return stage.hide();
      case "the window shows":
        stage.hidden = false;
        return;
      case "the computer locks":
        // An Allow macOS still asks a person about is over too, whatever they answer after.
        this.over();
        return stage.lock();
      case "the computer unlocks":
        stage.locked = false;
        return;
    }
  }

  check(order: string): void {
    const { stage } = this;
    const [camera, sound] = [stage.live("camera"), stage.live("microphone")];
    if (stage.locked || stage.hidden)
      expect(camera + sound, `${order}: a device is open while locked or hidden`).toBe(0);
    if (camera + sound > 0) {
      expect(this.mayOpen, `${order}: a device is open with no Allow standing`).not.toBeNull();
      expect(this.front, `${order}: the open card`).toBe(this.mayOpen);
      expect(stage.view.on?.cardId, `${order}: the row says so`).toBe(this.mayOpen);
    }
    if (!this.mayHear) expect(sound, `${order}: a microphone is open with no press`).toBe(0);
    if (sound > 0) expect(stage.microphone.user, `${order}: who has the microphone`).toBe("card");
    if (this.voice) expect(stage.microphone.user, order).toBe(this.voice.user);
    if (stage.view.on) return;
    // The main process hears the end too, so macOS's answer to a capture that is over opens nothing.
    expect(stage.running, `${order}: the main process still has a capture`).toBeNull();
    expect(
      stage.asked.filter(({ over }) => !over),
      `${order}: the main process still waits for macOS`,
    ).toEqual([]);
    // Every track a card was handed hears the end of a capture that ended.
    expect(stage.microphone.user, `${order}: a card keeps no microphone`).not.toBe("card");
    for (const { answer } of this.answers) {
      if (!answer.ok || !("tracks" in answer)) continue;
      for (const { id } of answer.tracks)
        expect(stage.told.get(id)?.at(-1), `${order}: track ${id} was told`).toBe("end");
    }
  }

  /** Each track a card still has, with the last word it was told; an ended one decides nothing more. */
  handed(): [string, string][] {
    return this.answers
      .flatMap(({ answer }) => (answer.ok && "tracks" in answer ? answer.tracks : []))
      .map(({ id, kind, muted }): [string, string] => [
        kind,
        this.stage.told.get(id)?.at(-1) ?? (muted ? "mute" : "unmute"),
      ])
      .filter(([, word]) => word !== "end");
  }

  /** Everything that decides what can happen from here on. */
  standing(): string {
    const { stage } = this;
    const { asking, on, shut } = stage.view;
    return JSON.stringify([
      this.front,
      this.mayOpen,
      this.mayHear,
      this.voice?.user,
      asking,
      on && [on.cardId, on.camera, on.microphone, on.microphoneState, on.opening],
      shut,
      [this.doors.one.refused, this.doors.two.refused],
      [this.doors.one.waiting.length, this.doors.two.waiting.length],
      stage.hidden,
      stage.locked,
      stage.running !== null,
      stage.microphone.user,
      stage.asked.map(({ wanted, over }) => [wanted(), over]),
      stage.opening.map(({ kind, wanted }) => [kind, wanted()]),
      stage.tracks.filter(({ live }) => live).map(({ kind }) => kind),
      [this.doors.one.permissions(), this.doors.two.permissions()],
      this.handed(),
      this.answers.filter(({ answer }) => answer.ok).at(-1)?.card,
    ]);
  }
}

async function run(steps: readonly Step[]): Promise<World> {
  const world = new World();
  await settled();
  for (const [at, step] of steps.entries()) {
    world.take(step);
    await settled();
    // Only the last step is new: the steps before it were checked on their way here.
    if (at === steps.length - 1) world.check(steps.join(", "));
  }
  return world;
}

afterAll(() => vi.unstubAllGlobals());

it(`keeps the rules in every order of up to ${BOUND} events`, async () => {
  const seen = new Set<string>();
  let orders: Step[][] = [[]];
  let ran = 0;
  let opened = 0;
  for (let length = 0; length <= BOUND; length++) {
    const longer: Step[][] = [];
    for (const order of orders) {
      const world = await run(order);
      ran += 1;
      if (world.stage.live("camera") + world.stage.live("microphone") === 2) opened += 1;
      const standing = world.standing();
      if (seen.has(standing)) continue;
      seen.add(standing);
      for (const step of STEPS) if (world.possible(step)) longer.push([...order, step]);
    }
    orders = longer;
  }
  // The orders do reach a card with both devices open, so the rules above had something to hold.
  expect(opened).toBeGreaterThan(0);
  expect(ran).toBeGreaterThan(1_000);
}, 240_000);
