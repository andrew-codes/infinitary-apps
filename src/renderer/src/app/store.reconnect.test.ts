import type { Card, CardMessage } from "@shared/cards";
import type { ThisMac } from "@shared/devices";
import type { ReleaseNotesView } from "@shared/releaseTracking";
import type { TaskBoard, TaskView } from "@shared/tasks";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { catchUpOf, changesOffWords } from "../devices/viewWords";
import { onResync } from "../plugins/reads/resync";
import { cardSearchRows } from "./cardSearchRows";
import { useShellStore } from "./store";
import { card, DECIDE, resetShell, settle } from "./storeTestKit";

/**
 * A window that controls the first mate on another computer (docs/view.md):
 * what it takes down when changes come back on, and what it reads again when
 * that computer could not replay what it missed. Guardrails for INF-2625's
 * renderer piece, which moves this code out of store.ts: they hold what a
 * person sees before and after the move.
 */

const state = () => useShellStore.getState();

/** This window, controlling the computer named Studio, in `contact` and caught up `caughtUp` times. */
function view(contact: "in-reach" | "lost", caughtUp = 0): Extract<ThisMac, { role: "view" }> {
  return {
    role: "view",
    name: "Studio",
    address: "studio.local",
    joinedAt: 1_000,
    contact,
    readOnly: null,
    heardAt: contact === "in-reach" ? 2_000 : 1_500,
    caughtUp,
  };
}

const NOTES: ReleaseNotesView = {
  version: "0.8.2-alpha.628",
  name: "alpha 0.8.2-alpha.628",
  notes: [],
};

/** What the window asks once and follows by push, each answering as the core does. */
function onceReads() {
  return {
    releaseNotes: { list: vi.fn(async () => NOTES) },
    devices: { shown: vi.fn(async () => ({ shown: true })) },
    secrets: { shown: vi.fn(async () => ({ shown: true })) },
    voice: { callShown: vi.fn(async () => ({ shown: true })) },
    tasks: { board: vi.fn(async () => board([task("t-idle", "idle")])) },
  };
}

function line(cardId: string, text: string): CardMessage {
  return { id: 7, cardId, who: "firstmate", text, at: 3_000 };
}

function task(id: string, activity: TaskView["activity"]): TaskView {
  return {
    id,
    key: `INF-${id}`,
    projectId: "infinitary",
    parentId: null,
    kind: "work",
    title: "Fix the reply row",
    goal: null,
    priority: 2,
    status: "active",
    activity,
    closedReason: null,
    startPolicy: "when-ready",
    flags: { blocked: false, held: false, needsYou: false, ready: false },
    blockedBy: [],
    blocks: [],
    children: { total: 0, closed: 0 },
    assignee: "crewmate 1",
    model: null,
    tier: null,
    repo: null,
    delivery: null,
    outcomeSummary: null,
    waitingCardId: null,
    createdAt: 1_000,
    updatedAt: 2_000,
    startedAt: 1_000,
    closedAt: null,
  };
}

const board = (tasks: TaskView[]): TaskBoard => ({
  seq: 4,
  at: 3_000,
  projects: [],
  tasks,
  links: [],
});

describe("changes coming back on for a window controlling another computer (docs/view.md)", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    resetShell();
  });

  it("takes down every line that said changes were off and keeps the words typed", () => {
    const lost = view("lost");
    const list = vi.fn(async () => []);
    vi.stubGlobal("window", { infinitary: { cards: { list }, ...onceReads() } });
    useShellStore.setState({
      thisMac: lost,
      inputText: "ship it",
      replyDrafts: { "card-a": "yes, go" },
      composerNotice: "away",
      replyNotices: { "card-a": "away", "card-b": "files-preparing" },
      cardActionErrors: { "card-a": changesOffWords(lost), "card-b": "The card is gone." },
    });

    state().applyThisMac(view("in-reach"));

    expect(state()).toMatchObject({
      thisMac: view("in-reach"),
      inputText: "ship it",
      replyDrafts: { "card-a": "yes, go" },
      composerNotice: null,
      replyNotices: { "card-b": "files-preparing" },
      cardActionErrors: { "card-b": "The card is gone." },
    });
    // Back in reach on the same catch-up: the loaded stack needs no reload.
    expect(list).not.toHaveBeenCalled();
  });

  // docs/view.md: a welcome counts once even when a quick drop never changed the reach words.
  it.each(["home", "quick", "lost"])(
    "refreshes the window once per %s return, without a reload",
    async (route) => {
      const reads = onceReads();
      vi.stubGlobal("window", { infinitary: reads });
      const mac = (linkBack: number): ThisMac =>
        route === "home"
          ? { role: "home", left: null, linkBack }
          : { ...view("in-reach"), linkBack };
      useShellStore.setState({
        thisMac: route === "lost" ? view("lost") : mac(0),
        releaseNotes: null,
        devicesShown: false,
        secretsShown: false,
        callsShown: false,
      });
      const reload = vi.fn();
      const stop = onResync(reload);
      try {
        if (route === "lost") state().applyThisMac({ ...view("lost"), heardAt: 1800 });
        expect(reads.devices.shown).not.toHaveBeenCalled();
        for (const welcome of [1, 2]) {
          state().applyThisMac(mac(welcome));
          state().applyThisMac(mac(welcome));
          await settle();
          for (const ask of [
            reads.devices.shown,
            reads.secrets.shown,
            reads.releaseNotes.list,
            reads.voice.callShown,
            reads.tasks.board,
          ])
            expect(ask).toHaveBeenCalledTimes(welcome);
          expect(state()).toMatchObject({
            releaseNotes: NOTES,
            devicesShown: true,
            secretsShown: true,
            callsShown: true,
          });
        }
        expect(reload).not.toHaveBeenCalled();
      } finally {
        stop();
      }
    },
  );

  it("leaves the lines in place while changes stay off", () => {
    const lost = view("lost");
    useShellStore.setState({
      thisMac: lost,
      composerNotice: "away",
      replyNotices: { "card-a": "away" },
      cardActionErrors: { "card-a": changesOffWords(lost) },
    });

    state().applyThisMac({ ...lost, heardAt: 1_800 });

    expect(state()).toMatchObject({
      composerNotice: "away",
      replyNotices: { "card-a": "away" },
      cardActionErrors: { "card-a": changesOffWords(lost) },
    });
  });
});

describe("reading everything again after a gap (docs/view.md)", () => {
  let infinitary: {
    cards: { list: ReturnType<typeof vi.fn>; thread: ReturnType<typeof vi.fn> };
    releaseNotes: { list: ReturnType<typeof vi.fn> };
    tasks: { board: ReturnType<typeof vi.fn> };
    app: { firstRun: ReturnType<typeof vi.fn> };
    conversation: { lastTurn: ReturnType<typeof vi.fn> };
  };
  let stackThere: Card[];
  let resynced: number;
  let stopListening: () => void;

  beforeEach(() => {
    stackThere = [
      card({ id: "card-b", title: "Merge the reply fix", status: "ready", actions: DECIDE }),
    ];
    infinitary = {
      cards: {
        list: vi.fn(async () => stackThere),
        thread: vi.fn(async (cardId: string) => ({
          cardId,
          messages: [line(cardId, "Read again after the gap.")],
        })),
      },
      releaseNotes: { list: vi.fn(async () => null) },
      tasks: {
        board: vi.fn(async () => board([task("t-busy", "running"), task("t-idle", "idle")])),
      },
      app: { firstRun: vi.fn(async () => Promise.reject(new Error("unreadable"))) },
      conversation: { lastTurn: vi.fn(async () => null) },
    };
    vi.stubGlobal("window", { infinitary });
    resynced = 0;
    stopListening = onResync(() => {
      resynced += 1;
    });
    useShellStore.setState({
      thisMac: view("in-reach", 2),
      cards: [card({ id: "card-a", title: "Pick a welcome", status: "ready", actions: DECIDE })],
      cardsSnapshotLoaded: true,
      threads: { "card-a": [] },
      firstmateBusy: true,
    });
  });

  afterEach(() => {
    stopListening();
    vi.unstubAllGlobals();
    resetShell();
  });

  it("reads the stack, every thread it read, the board and every panel's reads again, and the turn that ended away stops showing", async () => {
    useShellStore.setState({ cardsReadFailed: true });
    state().applyThisMac({ ...view("in-reach", 3), linkBack: 1 });
    expect(infinitary.cards.list).toHaveBeenCalledTimes(1);
    expect(infinitary.tasks.board).toHaveBeenCalledTimes(1);

    expect(state()).toMatchObject({ firstmateBusy: false, cardsSnapshotLoaded: false });
    expect(resynced).toBe(1);
    await settle();

    expect(state().cards.map((c) => c.id)).toEqual(["card-b"]);
    expect(state().cardsSnapshotLoaded).toBe(true);
    expect(infinitary.cards.thread).toHaveBeenCalledWith("card-a");
    expect(state().threads["card-a"]?.map((m) => m.text)).toEqual(["Read again after the gap."]);
    expect(state().crewActivity).toEqual({ "t-busy": "running", "t-idle": "idle" });
    expect(infinitary.releaseNotes.list).toHaveBeenCalledTimes(1);
    expect(infinitary.app.firstRun).toHaveBeenCalledTimes(1);
    expect(infinitary.conversation.lastTurn).toHaveBeenCalledTimes(1);
    // An unreadable first-run answer still settles the input.
    expect(state().firstRunSettled).toBe(true);
  });

  // INF-17886, the captain's "why you stayed idle after my last message?": a
  // window back from a gap asks whether the first mate works, in place of
  // assuming rest.
  it("goes on showing the first mate working when the home says its turn still runs", async () => {
    const state = vi.fn(async () => ({ busy: true }));
    vi.stubGlobal("window", {
      infinitary: { ...infinitary, conversation: { ...infinitary.conversation, state } },
    });
    const seen: boolean[] = [];
    const stop = useShellStore.subscribe((s) => seen.push(s.firstmateBusy));

    useShellStore.getState().applyThisMac(view("in-reach", 3));
    await settle();
    stop();

    expect(state).toHaveBeenCalledTimes(1);
    expect(seen).not.toContain(false);
    expect(useShellStore.getState().firstmateBusy).toBe(true);
  });

  it("stops showing a turn the home says ended while the window was away, and shows one that began", async () => {
    const state = vi.fn(async () => ({ busy: false }));
    vi.stubGlobal("window", {
      infinitary: { ...infinitary, conversation: { ...infinitary.conversation, state } },
    });
    useShellStore.getState().applyThisMac(view("in-reach", 3));
    await settle();
    expect(useShellStore.getState().firstmateBusy).toBe(false);

    state.mockResolvedValue({ busy: true });
    useShellStore.getState().applyThisMac(view("in-reach", 4));
    await settle();
    expect(useShellStore.getState().firstmateBusy).toBe(true);
  });

  it("keeps what a push said while the home's answer was on its way", async () => {
    let answer: (read: { busy: boolean }) => void = () => {};
    const state = vi.fn(
      () =>
        new Promise<{ busy: boolean }>((resolve) => {
          answer = resolve;
        }),
    );
    vi.stubGlobal("window", {
      infinitary: { ...infinitary, conversation: { ...infinitary.conversation, state } },
    });
    useShellStore.getState().applyThisMac(view("in-reach", 3));
    useShellStore.getState().applyEvent({ type: "firstmate_state", busy: false });
    answer({ busy: true });
    await settle();
    expect(useShellStore.getState().firstmateBusy).toBe(false);
  });

  // Intent: outside request #341 and docs/view.md, "A computer that cannot
  // control": a window whose control is turned off stops showing the first
  // mate at once, its command search and Settings included, and needs no new
  // link once control is back on.
  it("forgets the first mate's cards and leaves Settings while its control is off, and reads the cards again once it is back", async () => {
    vi.stubGlobal("window", { infinitary: { ...onceReads(), ...infinitary } });
    useShellStore.setState({ view: "settings" });

    state().applyThisMac({ ...view("lost", 2), controlOff: true });

    expect(state().view).toBe("home");
    expect(state().cards).toEqual([]);
    expect(cardSearchRows(state(), "welcome", () => ({}))).toEqual([]);
    expect(infinitary.cards.list).not.toHaveBeenCalled();

    state().applyThisMac(view("in-reach", 2));
    await settle();

    expect(state().cards.map((c) => c.id)).toEqual(["card-b"]);
  });

  // INF-4207 piece 2: live waits until what was missed is applied.
  it("says it reads everything again until the reads answer, and only then live", async () => {
    useShellStore.setState({ rereadThrough: 2 });
    let answer: (cards: Card[]) => void = () => {};
    infinitary.cards.list.mockImplementation(
      () =>
        new Promise<Card[]>((resolve) => {
          answer = resolve;
        }),
    );
    const catchUp = () => {
      const mac = state().thisMac;
      return mac?.role === "view" ? catchUpOf(mac, state().rereadThrough) : "not a view";
    };

    state().applyThisMac(view("in-reach", 3));
    await settle();
    expect(catchUp()).toBe("reload");
    answer(stackThere);
    await settle();
    expect(catchUp()).toBe(null);
  });

  it("keeps a stack that changed while its read was out", async () => {
    let answer: (cards: Card[]) => void = () => {};
    infinitary.cards.list.mockImplementation(
      () =>
        new Promise<Card[]>((resolve) => {
          answer = resolve;
        }),
    );

    state().applyThisMac(view("in-reach", 3));
    state().applyCards([
      card({ id: "card-c", title: "A newer card", status: "ready", actions: DECIDE }),
    ]);
    answer(stackThere);
    await settle();

    expect(state().cards.map((c) => c.id)).toEqual(["card-c"]);
    expect(state().cardsSnapshotLoaded).toBe(true);
  });

  // The window on the first mate's own computer missed pushes the local door
  // could not replay, or lost the door (docs/view.md, "The window on the first
  // mate's own computer"): it reads everything again as a view does.
  it("reads everything again on the first mate's own computer when its window caught up again", async () => {
    useShellStore.setState({ thisMac: { role: "home", left: null } });

    state().applyThisMac({ role: "home", left: null, caughtUp: 1 });

    expect(resynced).toBe(1);
    await settle();
    expect(state().cards.map((c) => c.id)).toEqual(["card-b"]);
    state().applyThisMac({ role: "home", left: null, caughtUp: 1 });
    expect(resynced).toBe(1);
  });

  // INF-13019: a re-read that failed after a Mac woke left the stack unloaded,
  // so the window reported no sighting until the next reload catch-up.
  it("reads the cards again when the link comes back after a failed read, within grace too", async () => {
    vi.stubGlobal("window", { infinitary: { ...onceReads(), ...infinitary } });
    infinitary.cards.list.mockImplementationOnce(async () => {
      throw new Error("the link dropped");
    });
    state().applyThisMac(view("in-reach", 3));
    await settle();
    expect(state()).toMatchObject({ cardsSnapshotLoaded: false, cardsReadFailed: true });

    // A return within the link's grace: contact never left in-reach.
    state().applyThisMac({ ...view("in-reach", 3), linkBack: 1 });
    await settle();

    expect(infinitary.cards.list).toHaveBeenCalledTimes(2);
    expect(state().cards.map((c) => c.id)).toEqual(["card-b"]);
    expect(state()).toMatchObject({ cardsSnapshotLoaded: true, cardsReadFailed: false });
    // Read, it asks nothing more on the next return.
    state().applyThisMac({ ...view("in-reach", 3), linkBack: 2 });
    await settle();
    expect(infinitary.cards.list).toHaveBeenCalledTimes(2);
  });

  it("reads the cards again once the other computer is back in reach after a failed read", async () => {
    vi.stubGlobal("window", { infinitary: { ...onceReads(), ...infinitary } });
    infinitary.cards.list.mockImplementationOnce(async () => {
      throw new Error("out of reach");
    });
    state().applyThisMac(view("in-reach", 3));
    await settle();
    state().applyThisMac(view("lost", 3));
    expect(infinitary.cards.list).toHaveBeenCalledTimes(1);

    state().applyThisMac(view("in-reach", 3));
    await settle();

    expect(infinitary.cards.list).toHaveBeenCalledTimes(2);
    expect(state().cardsSnapshotLoaded).toBe(true);
  });

  it("reads nothing again when the other computer has not caught up since", () => {
    state().applyThisMac({ ...view("in-reach", 2), heardAt: 2_500 });

    expect(infinitary.cards.list).not.toHaveBeenCalled();
    expect(resynced).toBe(0);
    expect(state().firstmateBusy).toBe(true);
  });
});
