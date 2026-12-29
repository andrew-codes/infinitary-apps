import { inLanguage, setCurrentLanguage } from "@shared/i18n/current";
import * as m from "@shared/i18n/messages.generated";
import {
  APP_PANEL_COMMANDS_BEFORE,
  COMMAND_IDS,
  DEFAULT_BINDINGS,
  KEYBOARD_COMMANDS,
  keyHint,
  panelCommandId,
} from "@shared/keyboard";
import { DEFAULT_SAVED_KEYMAP, resolveBindings } from "@shared/keymap";
import { describe, expect, it } from "vitest";
import {
  commandMatches,
  commandRows,
  SEARCHED_COMMANDS,
  selectedSearchIndex,
  stepSelection,
} from "./commandRows";

describe("command search's list", () => {
  it("lists every window command but search itself, in the catalog's order", () => {
    expect(SEARCHED_COMMANDS).toEqual(
      COMMAND_IDS.filter(
        (id) => KEYBOARD_COMMANDS[id].scope === "window" && id !== "commands.search",
      ),
    );
  });

  // INF-6955's approved plan: the crew's page commands say projects while
  // the crew animation is grouped by project.
  it("shows and finds a command by the label the window gives it", () => {
    const labels = { "computers.next": m.crewNextProjects() };
    const rows = commandRows("next projects", () => null, DEFAULT_BINDINGS, {}, [], "mac", labels);
    expect(rows.map((row) => [row.id, row.label])).toEqual([["computers.next", "Next projects"]]);
  });

  it("finds the thread's command by the words a person might use for it", () => {
    expect(commandRows("collapse", () => null, DEFAULT_BINDINGS).map((row) => row.id)).toEqual([
      "cards.thread",
    ]);
    // INF-6337: the conversation is the place for a person who thinks in a chat thread.
    expect(commandRows("chat", () => null, DEFAULT_BINDINGS).map((row) => row.id)).toEqual([
      "cards.thread",
      "firstmate.reply",
    ]);
    // "thread" also names the thread's jump down (INF-3124), after the thread itself.
    expect(commandRows("thread", () => null, DEFAULT_BINDINGS).map((row) => row.id)).toEqual([
      "cards.thread",
      "cards.thread-new",
    ]);
  });

  // The captain, on the desktop call: "let's gate this to alpha builds for now".
  it("lists the call's commands only where this build offers calls", () => {
    const ids = (calls: boolean) =>
      commandRows("call", () => null, DEFAULT_BINDINGS, { calls })
        .map((row) => row.id)
        .filter((id) => id.startsWith("call."));
    expect(ids(true)).toEqual(["call.toggle", "call.mute"]);
    expect(ids(false)).toEqual([]);
  });

  // INF-15602's plan, the captain's pick "A Secrets tab holding only Signed-in sites": Open
  // Secrets follows the tab, which a computer without protected storage offers for its sites.
  it("lists Open Secrets only where this window offers the Secrets tab", () => {
    const ids = (sections: { secrets: boolean; secretsTab: boolean }) =>
      commandRows("open secrets", () => null, DEFAULT_BINDINGS, sections).map((row) => row.id);
    expect(ids({ secrets: true, secretsTab: true })).toEqual(["settings.secrets"]);
    expect(ids({ secrets: false, secretsTab: true })).toEqual(["settings.secrets"]);
    expect(ids({ secrets: false, secretsTab: false })).toEqual([]);
  });

  it("lists a command that acts in Devices only where this build offers Devices", () => {
    const ids = (devices: boolean) =>
      commandRows("reach your macs", () => null, DEFAULT_BINDINGS, { devices }).map(
        (row) => row.id,
      );
    expect(ids(true)).toEqual(["devices.try-again"]);
    expect(ids(false)).toEqual([]);
    // A person who still says Mac finds it too.
    expect(
      commandRows("reach your computers", () => null, DEFAULT_BINDINGS, { devices: true }).map(
        (row) => row.id,
      ),
    ).toEqual(["devices.try-again"]);
    expect(commandRows("", () => null, DEFAULT_BINDINGS).map((row) => row.id)).not.toContain(
      "devices.try-again",
    );
  });

  // INF-7877 part 3: the new alias cannot move an existing command out of first place.
  it("keeps Next new card first for jump while finding Go to a card", () => {
    const ids = commandRows("jump", () => null, DEFAULT_BINDINGS).map((row) => row.id);
    expect(ids[0]).toBe("cards.next-new");
    expect(ids).toContain("cards.go-to");
  });

  it("keeps a command whose words hold every typed word, in any order and case", () => {
    expect(commandMatches("Show the next card", "CARD next")).toBe(true);
    expect(commandMatches("Show the next card", "  ")).toBe(true);
    expect(commandMatches("Show the next card", "previous")).toBe(false);
  });

  it("finds a command by the other words it names, as well as its label's", () => {
    const words = ["release", "notes"];
    expect(commandMatches("Show what's new", "release notes", words)).toBe(true);
    expect(commandMatches("Show what's new", "new notes", words)).toBe(true);
    expect(commandMatches("Show what's new", "release card", words)).toBe(false);
    expect(commandRows("release notes", () => null, DEFAULT_BINDINGS)).toEqual([
      { id: "whats-new.show", label: "Show what's new", keys: undefined, refusal: null },
    ]);
    for (const typed of ["new", "changes", "version"])
      expect(commandRows(typed, () => null, DEFAULT_BINDINGS).map((row) => row.id)).toContain(
        "whats-new.show",
      );
  });

  // INF-3674's approved plan: command search also matches a command's English words.
  it("finds a command by its English words in another language, and lists it in that language", () => {
    setCurrentLanguage("en-XA");
    try {
      const rows = commandRows("release notes", () => null, DEFAULT_BINDINGS);
      expect(rows.map((row) => row.id)).toEqual(["whats-new.show"]);
      expect(rows[0]?.label).toBe(m.commandWhatsNewShow());
      expect(rows[0]?.label).not.toBe("Show what's new");
      expect(
        commandRows("show what's new", () => null, DEFAULT_BINDINGS).map((row) => row.id),
      ).toEqual(["whats-new.show"]);
    } finally {
      setCurrentLanguage("en");
    }
  });

  it("gives each row its key and its reason, read as the rows are drawn", () => {
    const rows = commandRows(
      "card",
      (id) => (id === "cards.previous" ? "This is the only card" : null),
      DEFAULT_BINDINGS,
    );
    expect(rows).toEqual([
      { id: "focus.card-reply", label: "Go to the card's reply", keys: "⇧⌘L", refusal: null },
      { id: "focus.card-body", label: "Go to the card's body", keys: undefined, refusal: null },
      {
        id: "focus.card-actions",
        label: "Go to the card's buttons",
        keys: undefined,
        refusal: null,
      },
      { id: "cards.choice-1", label: "Press the recommended choice", keys: "⌘1", refusal: null },
      { id: "cards.choice-2", label: "Press the second choice", keys: "⌘2", refusal: null },
      { id: "cards.choice-3", label: "Press the third choice", keys: "⌘3", refusal: null },
      { id: "cards.choice-4", label: "Press the fourth choice", keys: "⌘4", refusal: null },
      {
        id: "cards.review-model",
        label: "Choose a model for this card's review",
        keys: "⌥⌘2",
        refusal: null,
      },
      {
        id: "cards.previous",
        label: "Show the previous card",
        keys: "⇧⌘[",
        refusal: "This is the only card",
      },
      { id: "cards.next", label: "Show the next card", keys: "⇧⌘]", refusal: null },
      { id: "cards.next-new", label: "Show the next new card", keys: "⌥⇧⌘]", refusal: null },
      // INF-8704's approved plan: one command switches the card stack to its list and back.
      {
        id: "cards.view",
        label: "Switch between the card stack and the card list",
        keys: "⇧⌘U",
        refusal: null,
      },
      { id: "cards.minimize", label: "Put card aside", keys: "⇧⌘M", refusal: null },
      // INF-4002: put every card aside, or bring them back, with ⌥ beside ⇧⌘M.
      {
        id: "cards.minimize-all",
        label: "Put every card aside or bring them back",
        keys: "⌥⇧⌘M",
        refusal: null,
      },
      {
        id: "cards.done",
        label: "Press the note's Done or Got it",
        keys: undefined,
        refusal: null,
      },
      {
        id: "cards.decline",
        label: "End the card with none of its choices",
        keys: undefined,
        refusal: null,
      },
      { id: "cards.maximize", label: "Maximize or restore card", keys: undefined, refusal: null },
      // INF-14427's plan: the card menu's Share is a command too; INF-15064 gives it ⇧⌘S.
      { id: "cards.share", label: "Share card as a link", keys: "⇧⌘S", refusal: null },
      { id: "cards.find", label: "Find in this card", keys: "⌘F", refusal: null },
      // INF-8998's plan: Vim's / is a command of its own, with no key in Legacy.
      {
        id: "cards.find-or-task",
        label: "Find in this card or a task",
        keys: undefined,
        refusal: null,
      },
      // INF-9440's plan: moving a cursor in the card, with no key in Legacy.
      {
        id: "cards.cursor",
        label: "Move a cursor in the card",
        keys: undefined,
        refusal: null,
      },
      // INF-9001's plan: picking words by keys, with no key in Legacy.
      {
        id: "cards.select-words",
        label: "Select words in the card",
        keys: undefined,
        refusal: null,
      },
      // The approved desktop annotation plan makes Point at a searchable keyboard command.
      {
        id: "cards.point-at",
        label: KEYBOARD_COMMANDS["cards.point-at"].label,
        keys: keyHint("cards.point-at", DEFAULT_BINDINGS),
        refusal: null,
      },
      {
        id: "cards.thread",
        label: "Show or hide the card's thread",
        keys: "⌘\\",
        refusal: null,
      },
      // INF-4543: the card's sound strip has its command, so a clip plays from the keyboard.
      {
        id: "cards.sound",
        label: "Play or pause the card's sound",
        keys: undefined,
        refusal: null,
      },
      // INF-17658's plan: a card's camera and microphone are allowed, refused and stopped by key.
      {
        id: "cards.capture-allow",
        label: "Allow the card's camera and microphone",
        keys: undefined,
        refusal: null,
      },
      {
        id: "cards.capture-not-now",
        label: "Refuse the card's camera and microphone",
        keys: undefined,
        refusal: null,
      },
      {
        id: "cards.capture-stop",
        label: "Stop the card's camera and microphone",
        keys: undefined,
        refusal: null,
      },
      // INF-2261: a task card's Cards tab is a command too ("tab_order: Info, Cards, ...").
      { id: "cards.show-cards", label: "Show Cards", keys: undefined, refusal: null },
      // INF-4578's direction A: a card docked beside its browser page goes back to the card.
      { id: "browser.card", label: "Back to the card", keys: undefined, refusal: null },
      // INF-6337: the conversation is where a person finds their recent cards.
      { id: "firstmate.reply", label: "Open the conversation", keys: undefined, refusal: null },
      { id: "cards.go-to", label: "Go to a card", keys: undefined, refusal: null },
      // The approved section plan: Go to a section is found by the card's name too.
      {
        id: "cards.show-section",
        label: "Go to a section in this card",
        keys: undefined,
        refusal: null,
      },
    ]);
  });

  it("shows the keys the window has installed, a changed one and a removed one", () => {
    const bindings = resolveBindings({
      ...DEFAULT_SAVED_KEYMAP,
      keys: { "cards.next": [{ key: "j", meta: true }], "focus.card-reply": [] },
    });
    expect(commandRows("card", () => null, bindings).map((row) => [row.id, row.keys])).toEqual([
      ["focus.card-reply", undefined],
      ["focus.card-body", undefined],
      ["focus.card-actions", undefined],
      ["cards.choice-1", "⌘1"],
      ["cards.choice-2", "⌘2"],
      ["cards.choice-3", "⌘3"],
      ["cards.choice-4", "⌘4"],
      ["cards.review-model", "⌥⌘2"],
      ["cards.previous", "⇧⌘["],
      ["cards.next", "⌘J"],
      ["cards.next-new", "⌥⇧⌘]"],
      ["cards.view", "⇧⌘U"],
      ["cards.minimize", "⇧⌘M"],
      ["cards.minimize-all", "⌥⇧⌘M"],
      ["cards.done", undefined],
      ["cards.decline", undefined],
      ["cards.maximize", undefined],
      ["cards.share", "⇧⌘S"],
      ["cards.find", "⌘F"],
      ["cards.find-or-task", undefined],
      ["cards.cursor", undefined],
      ["cards.select-words", undefined],
      ["cards.point-at", keyHint("cards.point-at", bindings)],
      ["cards.thread", "⌘\\"],
      ["cards.sound", undefined],
      ["cards.capture-allow", undefined],
      ["cards.capture-not-now", undefined],
      ["cards.capture-stop", undefined],
      ["cards.show-cards", undefined],
      ["browser.card", undefined],
      ["firstmate.reply", undefined],
      ["cards.go-to", undefined],
      ["cards.show-section", undefined],
    ]);
    expect(commandRows("keyboard", () => null, bindings).map((row) => row.label)).toEqual([
      "Open Keyboard settings",
    ]);
  });

  it("moves the chosen row with the arrows, wrapping at either end", () => {
    expect(stepSelection(3, 0, 1)).toBe(1);
    expect(stepSelection(3, 2, 1)).toBe(0);
    expect(stepSelection(3, 0, -1)).toBe(2);
    expect(stepSelection(0, 0, 1)).toBe(-1);
    expect(stepSelection(3, -1, -1)).toBe(2);
  });
});

describe("a panel's commands in command search (docs/keyboard.md, \"A panel's commands\")", () => {
  const open = {
    id: panelCommandId("reading", "open"),
    label: "Open reading",
    panel: "Reading list",
    keys: [{ key: "e", meta: true }],
  } as const;
  const find = {
    id: panelCommandId("reading", "find"),
    label: "Find a piece",
    panel: "Reading list",
    keys: [],
  };

  it("follows the catalog's, under its panel's title, found by its words or its panel's", () => {
    const bindings = resolveBindings({ ...DEFAULT_SAVED_KEYMAP, keys: {} }, [open, find]);
    const refused = (id: string) => (id === find.id ? "Reading list has nothing to show" : null);
    const rows = commandRows("", refused, bindings, { devices: false }, [open, find]);
    expect(rows.slice(-2)).toEqual([
      { id: open.id, label: "Open reading", panel: "Reading list", keys: "⌘E", refusal: null },
      {
        id: find.id,
        label: "Find a piece",
        panel: "Reading list",
        keys: undefined,
        refusal: "Reading list has nothing to show",
      },
    ]);
    expect(
      commandRows("reading list", refused, bindings, { devices: false }, [open, find]).map(
        (row) => row.id,
      ),
    ).toEqual([open.id, find.id]);
    expect(
      commandRows("piece", refused, bindings, { devices: false }, [open, find]).map(
        (row) => row.id,
      ),
    ).toEqual([find.id]);
  });

  it("finds a panel's command by the other words its manifest names", () => {
    const board = {
      id: panelCommandId("now", "board"),
      label: "Open task board",
      panel: "Tasks",
      keys: [],
      words: ["kanban", "columns"],
    };
    const bindings = resolveBindings({ ...DEFAULT_SAVED_KEYMAP, keys: {} }, [board]);
    const ids = (query: string) =>
      commandRows(query, () => null, bindings, { devices: false }, [board]).map((row) => row.id);
    expect(ids("kanban")).toEqual([board.id]);
    expect(ids("tasks board")).toEqual([board.id]);
    expect(ids("spreadsheet")).toEqual([]);
  });

  it("lists the app's own panels' commands as the window's own: among the catalog's, under no title", () => {
    const board = {
      id: panelCommandId("now", "board"),
      label: "Open task board",
      panel: "Tasks",
      keys: [{ key: "b", meta: true }],
      own: true as const,
    };
    const bindings = resolveBindings({ ...DEFAULT_SAVED_KEYMAP, keys: {} }, [open, board]);
    const rows = commandRows("", () => null, bindings, { devices: false }, [open, board]);
    const ids: string[] = rows.map((row) => row.id);
    // After the stage's commands, before Settings; other panels' still follow the catalog's.
    expect(ids.indexOf(board.id)).toBe(ids.indexOf(APP_PANEL_COMMANDS_BEFORE) - 1);
    expect(ids.at(-1)).toBe(open.id);
    expect(rows.find((row) => row.id === board.id)).toEqual({
      id: board.id,
      label: "Open task board",
      keys: "⌘B",
      refusal: null,
    });
    // "board" finds it before Open Keyboard settings, and its panel's title does not.
    const found = (query: string) =>
      commandRows(query, () => null, bindings, { devices: false }, [open, board]).map(
        (row) => row.id,
      );
    expect(found("board").slice(0, 2)).toEqual([board.id, "settings.keyboard"]);
    expect(found("tasks")).not.toContain(board.id);
  });

  // INF-5299, the captain's "Translate the names in both the app and docs".
  it("lists the app's own panels' commands in the window's language, found by their English too", () => {
    const board = {
      id: panelCommandId("now", "board"),
      label: "Open task board",
      panel: "Tasks",
      keys: [{ key: "b", meta: true }],
      words: ["kanban", "columns"],
      own: true as const,
    };
    const { own: _, ...copy } = board;
    const bindings = resolveBindings({ ...DEFAULT_SAVED_KEYMAP, keys: {} }, [board]);
    const english = inLanguage("en", () => ({
      label: m.commandPanelNowBoard(),
      word: m.commandPanelNowBoardWords().split(",")[0] ?? "",
    }));
    setCurrentLanguage("ar");
    try {
      const rows = (query: string, panels: (typeof board | typeof copy)[]) =>
        commandRows(query, () => null, bindings, { devices: false }, panels);
      const own = rows("", [board]).find((row) => row.id === board.id);
      expect(own?.label).toBe(m.commandPanelNowBoard());
      expect(own?.label).not.toBe(english.label);
      for (const query of [m.commandPanelNowBoard(), english.label, english.word])
        expect(rows(query, [board]).map((row) => row.id)).toContain(board.id);
      // A copy of the folder added from elsewhere reads as its manifest names it.
      expect(rows("", [copy]).find((row) => row.id === copy.id)?.label).toBe(board.label);
    } finally {
      setCurrentLanguage("en");
    }
  });
});

// INF-7877 part 3: Enter acts on the selected row across live result updates.
it("looks up the same selected row ID or no row after list changes", () => {
  let seed = 7877;
  const draw = (size: number) => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return Math.floor((seed / 2 ** 32) * size);
  };
  for (let i = 0; i < 10_000; i++) {
    const ids = [
      "command:cards.next-new",
      "card:offline-results",
      "card:pricing-review",
      "card:release-checklist",
    ];
    const selected = ids.splice(draw(ids.length), 1)[0];
    if (selected === undefined) throw new Error("Draw must select one of the fixture rows");
    const rows = ids.filter(() => draw(2) === 0);
    if (draw(2) === 0) rows.push("card:installer-smoke");
    const expected = draw(2) === 0 ? -1 : draw(rows.length + 1);
    if (expected !== -1) rows.splice(expected, 0, selected);
    expect(selectedSearchIndex(rows, selected)).toBe(expected);
  }
});

// INF-9684 part decline-words: command search finds Decline under dismiss, close, settled and no longer needed.
it("finds cards.decline under dismiss, close, settled and no longer needed", () => {
  for (const query of ["dismiss", "close", "settled", "no longer needed"]) {
    const matched = commandRows(query, () => null, DEFAULT_BINDINGS).map((row) => row.id);
    expect(matched, `query "${query}" should match cards.decline`).toContain("cards.decline");
  }
});
