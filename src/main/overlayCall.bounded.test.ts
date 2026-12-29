import type { CallAsk, SharedCall } from "@shared/callShare";
import type { SavedCardOverlay } from "@shared/cardOverlay";
import { overlayAccelerator } from "@shared/cardOverlay";
import { callStartedSchema } from "@shared/liveVoice";
import { describe, expect, it } from "vitest";
import { CallChipController } from "./callChip";
import { CallShare } from "./callShare";
import { CallsOverLink } from "./callsHere";
import { CardOverlayController, type OverlayPanel } from "./cardOverlay";
import { onPageLeft, pageLeft } from "./pageLeft";

// Intent: INF-15581's approved plan, item 9, as INF-15591 builds it with the
// captain's added words "make sure whenever the overlay hides we would end
// the call". A bounded check: every order of up to DEPTH steps, drawn from
// a call started in the window or the overlay, the overlay opened, every way
// it goes (its key, its page letting go on Escape or the hide button, a
// click on another app, a lock or Command+W through `leave`, the switch
// turned off, its page dying, quitting), the window in front or behind, Mute
// from the window, the panel and the mute key, End from the window and the
// panel, a voice move on the cards and a browser hand-off the voice pressed - run on the real
// CardOverlayController, CallShare, CallsOverLink, CallChipController and pageLeft. The pages and the first mate are stand-ins
// that do what the renderer and the core do with a call; the stand-in pages
// never end their own call as the overlay hides, so the main process's path
// alone must keep the rule.
//
// Rules, each after every step. That at most one page captures the
// microphone is not one: here only the stand-ins refuse a second call. The
// first mate's own refusal of a second call is checked in
// ../core/call/calls.test.ts instead.
// 1. A call started in the overlay has been ended at the first mate by the
//    time its panel goes out of sight, or by the end of the step its page died in.
// 2. A mute from any place reaches the page holding the call.
// 3. Once the holder goes, no page draws a call.
// 4. While the overlay is switched on and the microphone is open, the
//    call's row or its chip is on screen.
// 5. A voice move runs on the cards whose front the voice was told, and
//    nowhere else (review finding overlay-voice-moves-target, on INF-15533's
//    ask "Put aside this current card and show me the next one"). A browser
//    hand-off the voice pressed opens there too, and nowhere else (INF-15618's
//    handoff: "Send both to the page naming its card, as voice moves do").

const DEPTH = 4;
const ON: SavedCardOverlay = { on: true, key: { key: "o", ctrl: true, shift: true } };
const MUTE_KEY = overlayAccelerator({ key: "m", ctrl: true, shift: true });

type Page = {
  kind: "window" | "panel";
  alive: boolean;
  /** The call this page holds, by the first mate's name for it. */
  holds: string | null;
  muted: boolean;
  /** The calls this page started, as the first mate named them. */
  started: string[];
  /** What the viewer's "gone" reaches (../ipc/index.ts `viewerOf`). */
  goneListeners: (() => void)[];
  /** The card in front on this page's own stack. */
  front: string;
  /** As the renderer's `namedElsewhere`: the card another page named to this holder. */
  named: string | null;
  /** The voice moves this page ran on its own cards, and the hand-offs it opened. */
  ran: string[];
};

type Step =
  | "window-call"
  | "overlay-open"
  | "overlay-call"
  | "overlay-key-leave"
  | "page-lets-go"
  | "click-elsewhere"
  | "lock"
  | "switch-off"
  | "page-dies"
  | "leave-limit"
  | "quit"
  | "window-front"
  | "window-behind"
  | "mute-window"
  | "mute-panel"
  | "mute-key"
  | "end-window"
  | "end-panel"
  | "voice-move"
  | "voice-hand-off";

const STEPS: readonly Step[] = [
  "window-call",
  "overlay-open",
  "overlay-call",
  "overlay-key-leave",
  "page-lets-go",
  "click-elsewhere",
  "lock",
  "switch-off",
  "page-dies",
  "leave-limit",
  "quit",
  "window-front",
  "window-behind",
  "mute-window",
  "mute-panel",
  "mute-key",
  "end-window",
  "end-panel",
  "voice-move",
  "voice-hand-off",
];

class Broken extends Error {}

function world() {
  const problems: string[] = [];
  const fail = (rule: string) => problems.push(rule);
  const firstMate = { on: null as string | null, ended: new Set<string>(), named: 0 };
  const pages: Page[] = [];
  const newPage = (kind: Page["kind"]): Page => {
    const page: Page = {
      kind,
      alive: true,
      holds: null,
      muted: false,
      started: [],
      goneListeners: [],
      front: `${kind}-${pages.length}-front`,
      named: null,
      ran: [],
    };
    pages.push(page);
    // As ../callsShared.ts's `followCallPage` and ../ipc/index.ts's `viewerOf` hear a page go.
    onPageLeft(page, () => goes(page));
    return page;
  };
  const goes = (page: Page) => {
    share.gone(page);
    const heard = page.goneListeners;
    page.goneListeners = [];
    for (const listener of heard) listener();
  };
  const dies = (page: Page) => {
    if (!page.alive) return;
    page.alive = false;
    goes(page);
  };

  const sharedOf = (page: Page): SharedCall => ({
    callId: page.holds,
    state: "live",
    liveSince: 0,
    muted: page.muted,
    heldOpen: false,
    working: 0,
    turns: [],
    armed: null,
  });
  const idOf = (ask: Extract<CallAsk, { kind: "move" | "browser" }>) =>
    ask.kind === "move" ? ask.moveId : ask.browser.session;
  // As the renderer's `asked`: a page runs a move on its own cards, or opens a hand-off, while it draws the call.
  const runs = (page: Page, ask: Extract<CallAsk, { kind: "move" | "browser" }>) => {
    if (!page.alive) return;
    const draws = page.holds ?? share.shownTo(page)?.callId ?? null;
    if (draws === ask.callId) page.ran.push(idOf(ask));
  };
  // As ../renderer/src/overlay/overlayCall.ts's `nameCardToHolder`: a panel shown a call names its card.
  const names = (page: Page) => {
    if (page.kind === "panel" && page.alive && share.shownTo(page) !== null)
      share.ask(page, { kind: "card", cardId: page.front });
  };
  const share = new CallShare<Page>({
    pages: () => pages.filter((page) => page.alive),
    show: (page, call) => {
      if (call !== null) names(page);
    },
    ask: (page, ask: CallAsk) => {
      if (ask.kind === "move" || ask.kind === "browser") return runs(page, ask);
      const holder = page;
      if (!holder.alive || holder.holds === null) return;
      if (ask.kind === "card") holder.named = ask.cardId;
      else if (ask.kind === "card-back") holder.named = null;
      else if (ask.kind === "mute") {
        holder.muted = !holder.muted;
        share.tell(holder, sharedOf(holder));
      } else if (ask.kind === "end") endHere(holder);
    },
  });
  // The first mate's end of a call reaches the page holding it, which lets the call go.
  const ended = (callId: string) => {
    firstMate.ended.add(callId);
    if (firstMate.on === callId) firstMate.on = null;
    for (const page of pages)
      if (page.holds === callId) {
        page.holds = null;
        page.named = null;
        if (page.alive) share.tell(page, null);
      }
  };
  const links = new CallsOverLink(
    () => {},
    async (callId) => ended(callId),
  );
  const endHere = (page: Page) => {
    const callId = page.holds;
    if (callId !== null) ended(callId);
  };
  // As the renderer's `startCall`: refused while any page draws a call; the first mate holds one at a time.
  const startCall = async (page: Page) => {
    if (!page.alive || page.holds !== null || share.on) return;
    const answer = await links.start(
      async () => {
        if (firstMate.on !== null) return { started: false, reason: "busy" };
        const callId = `call-${++firstMate.named}`;
        firstMate.on = callId;
        return { started: true, callId };
      },
      { onGone: (listener) => page.goneListeners.push(listener) },
    );
    const started = callStartedSchema.parse(answer);
    if (!started.started) return;
    page.started.push(started.callId);
    if (!page.alive || firstMate.ended.has(started.callId)) return;
    page.holds = started.callId;
    page.muted = false;
    share.tell(page, sharedOf(page));
  };

  // Rule 1's check, made as the panel goes out of sight.
  const outOfSight = (page: Page) => {
    for (const callId of page.started)
      if (!firstMate.ended.has(callId)) fail("1: an overlay call is on as its panel hides");
  };

  const timers = new Map<number, () => void>();
  let nextTimer = 1;
  const registered = new Map<string, () => void>();
  let panel: { page: Page; it: OverlayPanel; visible: boolean; closed: () => void } | null = null;
  let saved: SavedCardOverlay = ON;
  const controller = new CardOverlayController(
    {
      absent: null,
      register: (accelerator, run) => {
        if (registered.has(accelerator)) return false;
        registered.set(accelerator, run);
        return true;
      },
      unregister: (accelerator) => void registered.delete(accelerator),
      systemShortcut: () => false,
      openPanel: (closed) => {
        const page = newPage("panel");
        const made = {
          page,
          visible: false,
          closed,
          it: {
            page,
            summoned: () => {},
            showWithKeys: () => {
              made.visible = true;
              chip.update();
            },
            showWithoutKeys: () => {
              made.visible = true;
            },
            hide: () => {
              if (made.visible) outOfSight(page);
              made.visible = false;
              chip.update();
            },
            destroy: () => {
              if (made.visible) outOfSight(page);
              made.visible = false;
              dies(page);
              if (panel === made) panel = null;
              chip.update();
            },
            askToLeave: () => {},
          } satisfies OverlayPanel,
        };
        panel = made;
        return made.it;
      },
      later: (run) => {
        const id = nextTimer++;
        timers.set(id, run);
        return id;
      },
      cancel: (id) => void timers.delete(id as number),
      now: () => 0,
      left: pageLeft,
      mute: () => share.ask(null, { kind: "mute" }),
    },
    {
      read: () => saved,
      write: (value) => {
        saved = value;
      },
    },
  );

  let windowFront = true;
  const chip = new CallChipController({
    overlayOn: () => controller.current().on,
    appInFront: () => windowFront || panel?.visible === true,
    open: () => ({ show: () => {}, hide: () => {}, moveToPointer: () => {}, destroy: () => {} }),
    hush: () => {},
    every: () => 0,
    stop: () => {},
  });
  share.onChange((on) => {
    controller.calling(on);
    chip.calling(on);
  });
  controller.subscribe(() => chip.update());

  const windowPage = newPage("window");
  let moves = 0;
  const holder = () => pages.find((page) => page.alive && page.holds !== null) ?? null;

  const step = async (s: Step) => {
    const before = holder();
    const mutedBefore = before?.muted;
    let muteAsked = false;
    switch (s) {
      case "window-call":
        await startCall(windowPage);
        break;
      case "overlay-open":
        if (panel !== null) break;
        registered.get(overlayAccelerator(ON.key))?.();
        if (panel) {
          controller.ready((panel as { it: OverlayPanel }).it, true);
          names((panel as { page: Page }).page);
        }
        break;
      case "overlay-call":
        if (panel?.visible) await startCall(panel.page);
        break;
      case "overlay-key-leave":
        if (panel) registered.get(overlayAccelerator(ON.key))?.();
        break;
      case "page-lets-go":
        if (panel) controller.hideAsked(panel.it);
        break;
      case "click-elsewhere":
        if (panel) controller.blurred(panel.it);
        windowFront = false;
        chip.update();
        break;
      case "lock":
        // As ../cardOverlayWindow.ts and ../callChipWindow.ts hear `lock-screen`, and Command+W or Alt+F4.
        controller.leave();
        chip.lock(true);
        chip.lock(false);
        break;
      case "switch-off":
        controller.set({ ...saved, on: false });
        controller.set({ ...saved, on: true });
        break;
      case "page-dies":
        if (panel) {
          const dying = panel;
          dies(dying.page);
          dying.it.destroy();
          dying.closed();
        }
        break;
      case "leave-limit":
        for (const [id, run] of [...timers]) {
          timers.delete(id);
          run();
        }
        break;
      case "quit":
        controller.dispose();
        chip.dispose();
        for (const page of pages) dies(page);
        throw new Broken();
      case "window-front":
        windowFront = true;
        chip.update();
        break;
      case "window-behind":
        windowFront = false;
        chip.update();
        break;
      case "mute-window":
        muteAsked = before !== null && windowPage.alive;
        if (windowPage === before) {
          windowPage.muted = !windowPage.muted;
          share.tell(windowPage, sharedOf(windowPage));
        } else share.ask(windowPage, { kind: "mute" });
        break;
      case "mute-panel":
        if (!panel?.visible) break;
        muteAsked = before !== null;
        if (panel.page === before) {
          panel.page.muted = !panel.page.muted;
          share.tell(panel.page, sharedOf(panel.page));
        } else share.ask(panel.page, { kind: "mute" });
        break;
      case "mute-key":
        muteAsked = before !== null && registered.has(MUTE_KEY);
        registered.get(MUTE_KEY)?.();
        break;
      case "end-window":
        if (windowPage === before) endHere(windowPage);
        else share.ask(windowPage, { kind: "end" });
        break;
      case "end-panel":
        if (!panel?.visible) break;
        if (panel.page === before) endHere(panel.page);
        else share.ask(panel.page, { kind: "end" });
        break;
      case "voice-move":
      case "voice-hand-off": {
        // As the renderer's `heard` and `cardInFront`: the voice was told the card another page
        // named to the holder, or else the holder's own; the holder passes either on while named.
        if (before === null || before.holds === null) break;
        const told = before.named ?? before.front;
        const id = `voice-${++moves}`;
        const callId = before.holds;
        const ask: Extract<CallAsk, { kind: "move" | "browser" }> =
          s === "voice-move"
            ? { kind: "move", callId, moveId: id, move: "cards.minimize" }
            : {
                kind: "browser",
                callId,
                browser: { taskId: "task-1", cardId: told, session: id, generation: 1 },
              };
        if (before.named !== null) share.ask(before, ask);
        else runs(before, ask);
        // Rule 5.
        const ranOn = pages.filter((page) => page.ran.includes(id));
        if (ranOn.length !== 1 || ranOn[0]?.front !== told)
          fail(`5: a ${s} ran on cards other than the ones the voice was told`);
        break;
      }
    }
    // Rule 2.
    if (muteAsked && before && before === holder() && before.muted === mutedBefore)
      fail("2: a mute did not reach the holder");
  };

  const check = () => {
    // Rule 1, for a panel whose page died: by the end of that step.
    for (const page of pages)
      if (page.kind === "panel" && !page.alive)
        for (const callId of page.started)
          if (!firstMate.ended.has(callId)) fail("1: an overlay call outlived its page");
    // Rule 3.
    if (holder() === null && share.on) fail("3: a call is drawn with no holder");
    for (const page of pages)
      if (page.alive && page.holds === null && share.shownTo(page) !== null && holder() === null)
        fail("3: a page draws a call no page holds");
    // Rule 4.
    const open = holder();
    if (open && !open.muted && controller.current().on) {
      const row = (windowFront && windowPage.alive) || panel?.visible === true;
      if (!row && !chip.onScreen) fail("4: an open microphone with nothing on screen");
    }
  };

  return { step, check, problems };
}

/** Every order of `depth` steps, depth first. */
function* orders(depth: number, prefix: Step[] = []): Generator<Step[]> {
  if (prefix.length === depth) {
    yield prefix;
    return;
  }
  for (const s of STEPS) yield* orders(depth, [...prefix, s]);
}

async function run(order: readonly Step[]): Promise<string[]> {
  const w = world();
  try {
    for (const s of order) {
      await w.step(s);
      w.check();
    }
  } catch (error) {
    if (!(error instanceof Broken)) throw error;
    w.check();
  }
  return w.problems;
}

describe("a call in the card overlay, over every order of up to four steps", () => {
  it("keeps every rule", async () => {
    const failures = new Map<string, string>();
    let cases = 0;
    for (let depth = 1; depth <= DEPTH; depth++)
      for (const order of orders(depth)) {
        cases++;
        for (const problem of await run(order))
          if (!failures.has(problem)) failures.set(problem, order.join(" > "));
      }
    // Every order of 1 to DEPTH steps over the 20 steps.
    expect(cases).toBe(20 + 20 ** 2 + 20 ** 3 + 20 ** 4);
    expect(Object.fromEntries(failures)).toEqual({});
  }, 120_000);

  it("ends an overlay call as the panel hides by its key, its page letting go, a lock, the switch, its page dying and quitting", async () => {
    for (const way of [
      "overlay-key-leave",
      "page-lets-go",
      "click-elsewhere",
      "lock",
      "switch-off",
      "page-dies",
      "quit",
    ] as const)
      expect({
        way,
        problems: await run(["window-behind", "overlay-open", "overlay-call", way]),
      }).toEqual({
        way,
        problems: [],
      });
  });

  it("leaves a window's call on when the overlay goes", async () => {
    const w = world();
    await w.step("window-call");
    await w.step("overlay-open");
    await w.step("overlay-key-leave");
    await w.step("leave-limit");
    await w.step("mute-window");
    w.check();
    expect(w.problems).toEqual([]);
  });
});
