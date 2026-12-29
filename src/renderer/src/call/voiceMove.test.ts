import type { CardPlaces } from "@shared/cardPlace";
import type { Card } from "@shared/cards";
import { setCurrentLanguage } from "@shared/i18n/current";
import { VOICE_MOVE_REFUSALS } from "@shared/voiceMoves";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { centerView, shownEntry } from "../app/stack";
import { useShellStore } from "../app/store";
import { card, DECIDE, resetShell, settle } from "../app/storeTestKit";
import { runVoiceMove } from "./voiceMove";

/**
 * INF-15533's approved plan, part voice-card-moves, as INF-15559's approved
 * plan changed it: going to a card by voice "that is put aside, waiting or
 * inside another card runs bring forward instead of failing, and the voice
 * names the card's place when a move lands elsewhere"; INF-15566's goal says
 * bring forward on a card waiting on its author or a merge moves nothing, and a
 * move on a row moves its automation card. Putting aside and bringing back go
 * through the minus's own request (`cards.minimize`). SCR-2865's approved
 * plan, part voice-picks-card: the call names the card by its id, which the
 * window brings forward "through today's place rules"; the call takes a row to
 * its automation card first (`calls.test.ts`, "lists a row inside its
 * automation card", and `voiceGoTo.bounded.test.ts`).
 */

const state = () => useShellStore.getState();

const WELCOME = card({ id: "card-a", title: "Pick a welcome", status: "ready", actions: DECIDE });
const FIX = card({ id: "card-b", title: "Merge the footer fix", status: "ready", actions: DECIDE });
const RELEASE = card({ id: "card-c", title: "Release notes for 0.29", status: "ready" });

let minimize: ReturnType<typeof vi.fn>;
let show: ReturnType<typeof vi.fn>;
let stackThere: Card[];
let placesThere: CardPlaces;

beforeEach(() => {
  stackThere = [];
  placesThere = { places: [], rows: [] };
  minimize = vi.fn(async () => ({ ok: true }));
  show = vi.fn(async () => ({}));
  vi.stubGlobal("window", {
    infinitary: {
      cards: {
        minimize,
        show,
        list: vi.fn(async () => stackThere),
        places: vi.fn(async () => placesThere),
      },
    },
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  resetShell();
});

describe("going to a card by voice", () => {
  it("shows the card on the stack the call names by id, whatever its title", async () => {
    useShellStore.setState({ cards: [WELCOME, FIX, RELEASE], cardIndex: 0 });
    expect(await runVoiceMove("cards.go-to", { id: "card-b", title: "Release notes" })).toEqual({
      ran: true,
      target: "card-b",
    });
    expect(shownEntry(state())?.id).toBe("card-b");
    expect(minimize).not.toHaveBeenCalled();
  });

  it("brings a card put aside back through the minus's request, and says it was aside", async () => {
    useShellStore.setState({ cards: [WELCOME, { ...FIX, minimized: true }], cardIndex: 0 });
    stackThere = [WELCOME, FIX];
    expect(await runVoiceMove("cards.go-to", { id: "card-b", title: FIX.title })).toEqual({
      ran: true,
      target: "card-b",
      from: "aside",
    });
    await settle();
    expect(minimize).toHaveBeenCalledWith("card-b", false);
    expect(shownEntry(state())?.id).toBe("card-b");
  });

  // INF-15566's approved goal: bring forward on a card waiting for its author's answer
  // "moves nothing and says when it shows".
  it("moves nothing for a card waiting on its author, and says when it comes back", async () => {
    const waiting = { ...FIX, awaiting: "answer" as const };
    useShellStore.setState({ cards: [WELCOME, waiting], cardIndex: 0 });
    placesThere = {
      places: [{ id: "card-b", place: { place: "waiting", wait: { for: "answer" } } }],
      rows: [],
    };
    expect(await runVoiceMove("cards.go-to", { id: "card-b", title: FIX.title })).toEqual({
      ran: false,
      refusal: VOICE_MOVE_REFUSALS.waitsOnItsAuthor(FIX.title),
    });
    expect(shownEntry(state())?.id).toBe("card-a");
    expect(minimize).not.toHaveBeenCalled();
    expect(show).not.toHaveBeenCalled();
  });

  // INF-15566's goal: "a card waiting for a merge ... keeps its wait"; the voice hears where it is.
  it("moves nothing for a story note waiting for its change to merge, and says so", async () => {
    const waiting = { ...FIX, awaiting: "close-out" as const };
    useShellStore.setState({ cards: [WELCOME, waiting], cardIndex: 0 });
    placesThere = {
      places: [{ id: "card-b", place: { place: "waiting", wait: { for: "merge" } } }],
      rows: [],
    };
    expect(await runVoiceMove("cards.go-to", { id: "card-b", title: FIX.title })).toEqual({
      ran: false,
      refusal: VOICE_MOVE_REFUSALS.waitsForItsMerge(FIX.title),
    });
    expect(shownEntry(state())?.id).toBe("card-a");
    expect(show).not.toHaveBeenCalled();
  });

  // INF-15566's goal: bring forward shows a crewmate's card held for its close-out now.
  it("brings forward a crewmate's card held for its close-out through the show request", async () => {
    const held = { ...FIX, author: "crewmate" as const, awaiting: "close-out" as const };
    useShellStore.setState({ cards: [WELCOME, held], cardIndex: 0 });
    placesThere = {
      places: [
        {
          id: "card-b",
          place: {
            place: "waiting",
            wait: { for: "close-out", writer: { kind: "crewmate", taskId: "task-b" } },
          },
        },
      ],
      rows: [],
    };
    stackThere = [WELCOME, { ...FIX, author: "crewmate" }];
    expect(await runVoiceMove("cards.go-to", { id: "card-b", title: FIX.title })).toEqual({
      ran: true,
      target: "card-b",
    });
    expect(show).toHaveBeenCalledWith("card-b");
    expect(shownEntry(state())?.id).toBe("card-b");
  });

  // Review of INF-15566: a card the home still keeps waiting after the show request must be
  // refused, not answered as moved with another card in front.
  it("refuses a crewmate's held card the home still keeps waiting after the show request", async () => {
    const held = { ...FIX, author: "crewmate" as const, awaiting: "close-out" as const };
    useShellStore.setState({ cards: [WELCOME, held], cardIndex: 0 });
    placesThere = {
      places: [
        {
          id: "card-b",
          place: {
            place: "waiting",
            wait: { for: "close-out", writer: { kind: "crewmate", taskId: "task-b" } },
          },
        },
      ],
      rows: [],
    };
    stackThere = [WELCOME, held];
    expect(await runVoiceMove("cards.go-to", { id: "card-b", title: FIX.title })).toEqual({
      ran: false,
      refusal: VOICE_MOVE_REFUSALS.notBroughtForward(FIX.title),
    });
    expect(show).toHaveBeenCalledWith("card-b");
    expect(shownEntry(state())?.id).toBe("card-a");
  });

  // Review of INF-15566: bring forward releases only a crewmate's card early, so the voice
  // must not answer that a first mate's card held until its turn ends came forward.
  it("moves nothing for a first mate's card held until its turn ends, and says when it comes back", async () => {
    const held = { ...FIX, author: "firstmate" as const, awaiting: "close-out" as const };
    useShellStore.setState({ cards: [WELCOME, held], cardIndex: 0 });
    placesThere = {
      places: [
        {
          id: "card-b",
          place: { place: "waiting", wait: { for: "close-out", writer: { kind: "firstmate" } } },
        },
      ],
      rows: [],
    };
    expect(await runVoiceMove("cards.go-to", { id: "card-b", title: FIX.title })).toEqual({
      ran: false,
      refusal: VOICE_MOVE_REFUSALS.waitsForATurnEnd(FIX.title, "firstmate"),
    });
    expect(show).not.toHaveBeenCalled();
    expect(shownEntry(state())?.id).toBe("card-a");
  });

  it("lets through a card the project focus holds back, and says so", async () => {
    useShellStore.setState({ cards: [WELCOME, FIX], heldBackCardIds: ["card-b"], cardIndex: 0 });
    expect(await runVoiceMove("cards.go-to", { id: "card-b", title: FIX.title })).toEqual({
      ran: true,
      target: "card-b",
      from: "held-back",
    });
    expect(shownEntry(state())?.id).toBe("card-b");
  });

  it("refuses an id no open card on this screen has, even beside a card with its title, a closed card and a go-to naming nothing", async () => {
    useShellStore.setState({
      cards: [
        WELCOME,
        { ...FIX, ended: { by: "firstmate", at: 1, line: "Closed by the first mate." } },
        RELEASE,
      ],
      cardIndex: 0,
    });
    expect(await runVoiceMove("cards.go-to", { id: "card-b", title: FIX.title })).toEqual({
      ran: false,
      refusal: VOICE_MOVE_REFUSALS.notOnThisScreen(FIX.title),
    });
    // The id names the card; another open card with the title it came with is not it.
    expect(await runVoiceMove("cards.go-to", { id: "card-gone", title: RELEASE.title })).toEqual({
      ran: false,
      refusal: VOICE_MOVE_REFUSALS.notOnThisScreen(RELEASE.title),
    });
    expect(await runVoiceMove("cards.go-to", { title: "  " })).toEqual({
      ran: false,
      refusal: VOICE_MOVE_REFUSALS.sayWhichCard,
    });
    expect(shownEntry(state())?.id).toBe("card-a");
  });

  // The contract change call-voice-card-ids: an older home sends no id, so the window brings
  // forward only the card whose title is the words it sent.
  it("from a home that sends no id, brings forward only the card whose whole title it sent", async () => {
    useShellStore.setState({ cards: [WELCOME, FIX, RELEASE], cardIndex: 0 });
    expect(await runVoiceMove("cards.go-to", { title: "merge the footer fix" })).toEqual({
      ran: true,
      target: "card-b",
    });
    expect(await runVoiceMove("cards.go-to", { title: "footer fix" })).toEqual({
      ran: false,
      refusal: VOICE_MOVE_REFUSALS.notOnThisScreen("footer fix"),
    });
    expect(shownEntry(state())?.id).toBe("card-b");
  });
});

describe("moves the window's own keys run", () => {
  // The command's refusals read the window: one with no dialog, viewer or card page drawn.
  beforeEach(() => {
    vi.stubGlobal("document", {
      documentElement: { hasAttribute: () => false, style: { setProperty: vi.fn() } },
      activeElement: null,
      querySelector: () => null,
      querySelectorAll: () => [],
    });
    vi.stubGlobal("HTMLElement", class {});
    vi.stubGlobal("CSS", { escape: (text: string) => text });
  });

  // The approved voice switch uses the same three segments as the main screen.
  describe("switching the main view by voice", () => {
    const write = vi.fn(async (look: object) => look);
    beforeEach(() => {
      write.mockClear();
      vi.stubGlobal("window", { infinitary: { settings: { setAppearance: write } } });
      useShellStore.setState({ cards: [WELCOME, FIX, RELEASE], readyCardId: WELCOME.id });
    });

    it("shows the list from the stack, returns to it from the conversation and saves the stack again", async () => {
      for (const view of ["list", "conversation", "list", "stack"]) {
        expect(await runVoiceMove("cards.view", undefined, view)).toEqual({ ran: true, view });
        await settle();
        expect(centerView(state())).toBe(view);
      }
      expect(write.mock.calls.map(([look]) => look)).toEqual([
        expect.objectContaining({ cardView: "list" }),
        expect.objectContaining({ cardView: "stack" }),
      ]);
    });

    it("reports the stack when a single card stays open over the list", async () => {
      useShellStore.setState({ cards: [WELCOME] });
      expect(await runVoiceMove("cards.view", undefined, "list")).toEqual({
        ran: true,
        view: "stack",
      });
      await settle();
      expect(state().cardView).toBe("list");
    });

    it("focuses each column without saving a view", async () => {
      useShellStore.setState({ viewBand: 2 });
      for (const column of ["conversation", "list", "stack"]) {
        expect(await runVoiceMove("cards.view", undefined, column)).toEqual({
          ran: true,
          view: "stack",
          column,
        });
        expect(state().columnFocus.view).toBe(column);
      }
      await settle();
      expect(write).not.toHaveBeenCalled();
    });

    it("refuses missing and unknown views and never switches the floating window", async () => {
      for (const value of [undefined, "inbox"]) {
        expect(await runVoiceMove("cards.view", undefined, value)).toEqual({
          ran: false,
          refusal: "Name the view: list, stack or conversation",
        });
      }
      vi.stubGlobal("document", {
        documentElement: { hasAttribute: (name: string) => name === "data-card-overlay" },
      });
      expect(await runVoiceMove("cards.view", undefined, "list")).toEqual({
        ran: false,
        refusal: "This screen has no view switch",
      });
      expect(centerView(state())).toBe("stack");
      expect(write).not.toHaveBeenCalled();
    });
  });

  it("brings back the cards put aside through the minus's request", async () => {
    useShellStore.setState({ cards: [WELCOME, { ...FIX, minimized: true }], cardIndex: 0 });
    expect(await runVoiceMove("cards.minimize-all")).toEqual({
      ran: true,
      brings: ["card-b"],
    });
    await settle();
    expect(minimize).toHaveBeenCalledWith("card-b", false);
  });

  it("never puts every card aside, which the same key does on a full stage", async () => {
    useShellStore.setState({ cards: [WELCOME, FIX], cardIndex: 0 });
    expect(await runVoiceMove("cards.minimize-all")).toEqual({
      ran: false,
      refusal: VOICE_MOVE_REFUSALS.nothingPutAside,
    });
    expect(minimize).not.toHaveBeenCalled();
  });

  // Review of INF-15544: with Settings open every stack move was refused and no voice move
  // closed it, so the captain needed a hand to get back to the cards on a call.
  it("returns the window to its cards from Settings before the move runs", async () => {
    useShellStore.setState({
      cards: [WELCOME, FIX],
      cardIndex: 0,
      readyCardId: "card-a",
      view: "settings",
    });
    expect(await runVoiceMove("cards.next")).toEqual({ ran: true });
    expect(state().view).toBe("home");
  });

  // docs/i18n.md, "What stays English": refusals served to a model are English.
  it("answers the window's refusal in English whatever the app's language", async () => {
    useShellStore.setState({ cards: [WELCOME], cardIndex: 0, readyCardId: "card-a" });
    setCurrentLanguage("de");
    try {
      expect(await runVoiceMove("cards.show-timeline")).toEqual({
        ran: false,
        refusal: "This card is not about a task",
      });
    } finally {
      setCurrentLanguage("en");
    }
  });
});
