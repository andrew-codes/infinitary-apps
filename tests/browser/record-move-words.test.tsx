import type { InvokeResponse } from "@shared/ipc";
import type { TaskDetail } from "@shared/tasks";
import type { ThisMac } from "@shared/thisMac";
import { beforeAll, beforeEach, expect, test } from "vitest";
import { userEvent } from "vitest/browser";
import { type FakeBridge, fakeBridge } from "./bridge";
import { seededHome, subscribed } from "./freshHome";
import { openSize, openWindow } from "./window";

/**
 * A task's Move to a computer, in a German window (INF-17464): "The record's
 * Move to a computer, Move to, Move, Cancel, Cancel move and Move without it
 * buttons, and the lines beside them (out of reach, how long ago, what stays
 * behind), read in the person's language from the catalog". Its picker opens
 * on a press, so it is read here; the row of a move that waits is read by
 * `RecordPaneChrome.test.tsx`.
 */

const TASK = "chart-harbour";
/** The record under test: one opened earlier stays in the page behind it. */
let opened = TASK;
const inRecord = <T extends HTMLElement>(selector: string) =>
  document.querySelector<T>(`[data-task-record="${opened}"] ${selector}`);
/** A button's visible words; a pending button keeps its pending words hidden beside them. */
const label = (button: Element) => {
  const shown = button.cloneNode(true) as Element;
  for (const hidden of shown.querySelectorAll('[aria-hidden="true"]')) hidden.remove();
  return shown.textContent?.trim();
};
const slot = (name: string) =>
  [...(inRecord(`[data-record-slot="${name}"]`)?.querySelectorAll("button") ?? [])].map(label);
const picker = () => ({
  asks: inRecord('[role="radiogroup"] > span')?.textContent,
  computers: [...(inRecord('[role="radiogroup"]')?.querySelectorAll('[role="radio"]') ?? [])].map(
    label,
  ),
  leftBehind: inRecord("[data-record-move-left-behind]")?.textContent,
  cancel: slot("end"),
  move: slot("next"),
});

/** What `ComputerMoves.moveOptions` answers for a task whose computer, the Mac mini, went out of reach. */
const OPTIONS: InvokeResponse<"inf:task:move-options"> = {
  ok: true,
  from: "Mac mini",
  destinations: [
    { id: "this-mac", name: "this computer" },
    {
      id: "air",
      name: "MacBook Air",
      unavailable: "MacBook Air is out of reach.",
      unavailableSaid: { m: "recordMoveOutOfReach", a: { computer: "MacBook Air" } },
    },
  ],
  leftBehind: "It continues from commit 9f3c2ab.",
  leftBehindSaid: {
    m: "recordMoveLeavesBehindSince",
    a: {
      commit: "9f3c2ab",
      computer: "Mac mini",
      home: { m: "placeThisComputer" },
      ago: { m: "recordMoveMinutesAgo", a: { count: 1 } },
    },
  },
};

const STAYS =
  "Was nur Mac mini hat, bleibt dort: spätere Commits, nicht committete Änderungen, Dateien, die git nicht verfolgt, und die Dateien in ihren Aufgabenordnern dort.";

const CONTROLLING: ThisMac = {
  role: "view",
  name: "Studio",
  address: "192.168.1.20",
  joinedAt: Date.now() - 3_600_000,
  contact: "in-reach",
  readOnly: null,
  heardAt: Date.now(),
  caughtUp: 0,
};

let bridge: FakeBridge;
/** What each record under test says of its move. */
const moves: Record<string, Partial<TaskDetail>> = {};
let ownComputer: InvokeResponse<"inf:devices:this-mac">;

// A browser file draws one window, so its tests share it, each on a record of its own.
beforeAll(async () => {
  const home = subscribed(await seededHome());
  const prefs = home["inf:shell:preferences"] as InvokeResponse<"inf:shell:preferences">;
  ownComputer = home["inf:devices:this-mac"] as InvokeResponse<"inf:devices:this-mac">;
  bridge = fakeBridge({
    ...home,
    "inf:shell:preferences": {
      ...prefs,
      appearance: { ...prefs.appearance, language: "de" },
    },
  });
  const detailOf = home["inf:tasks:detail"];
  if (typeof detailOf !== "function") throw new Error("the seeded home answers its task's record");
  bridge.answer("inf:tasks:detail", async (id) => ({
    ...(await detailOf(TASK)),
    id,
    ...moves[id],
  }));
  await openSize();
  await openWindow(bridge);
});

// A test that turned the window to another computer leaves it there.
beforeEach(() => bridge.push("inf:devices:this-mac", ownComputer));

async function openRecord(id: string, move: Partial<TaskDetail>): Promise<void> {
  opened = id;
  moves[id] = move;
  const { useShellStore } = await import("../../src/renderer/src/app/store");
  useShellStore.getState().openRecord(id);
}

test("Move to a computer and its picker read in the window's language", async () => {
  bridge.answer("inf:task:move-options", OPTIONS);
  await openRecord(TASK, { movable: true });

  await expect
    .poll(() => inRecord("[data-record-move-open]")?.textContent)
    .toContain("Auf Computer verschieben");
  await userEvent.click(inRecord("[data-record-move-open]") as HTMLElement);
  await expect.poll(picker).toEqual({
    asks: "Verschieben auf",
    computers: ["diesen Computer", "MacBook Air"],
    leftBehind: `Sie macht mit dem Commit 9f3c2ab weiter, der vor 1 Minute von diesem Computer geholt wurde. ${STAYS}`,
    cancel: ["Abbrechen"],
    move: ["Ohne das verschieben"],
  });
  expect(inRecord('[data-record-move-to="air"]')?.getAttribute("aria-description")).toBe(
    "MacBook Air ist außer Reichweite.",
  );

  // docs/view.md, "The first mate's own words": a window that controls the
  // first mate from another computer names its computer, never this one.
  bridge.push("inf:devices:this-mac", CONTROLLING);
  await expect.poll(() => picker().computers).toEqual(["Studio", "MacBook Air"]);
  expect(picker().leftBehind).toBe(
    `Sie macht mit dem Commit 9f3c2ab weiter, der vor 1 Minute von Studio geholt wurde. ${STAYS}`,
  );
});

/**
 * INF-17558: "In every language, the reasons a computer in a task's Move to a
 * computer picker cannot take the task, a refused move's message and what a
 * failed try ran into read in that language". The answers are what
 * `ComputerMoves` sends for them, each fact beside its English.
 */
test("a refused move, its reasons and its last try read in the window's language", async () => {
  bridge.answer("inf:task:move-options", {
    ok: true,
    from: "Mac mini",
    destinations: [
      {
        id: "this-mac",
        name: "this computer",
        unavailable: "this computer does not have docker, which this task needs.",
        unavailableSaid: { m: "crewmateMoveMissingProgramsHere", a: { programs: "docker" } },
      },
      {
        id: "pro",
        name: "MacBook Pro",
        unavailable: "MacBook Pro has no signed-in account that serves GPT-6 Sol.",
        unavailableSaid: {
          m: "crewmateMoveNoAccountThere",
          a: { computer: "MacBook Pro", model: "GPT-6 Sol" },
        },
      },
      // A home from before the facts sends its English alone.
      { id: "old", name: "iMac", unavailable: "iMac runs Linux." },
      { id: "air", name: "MacBook Air" },
    ],
  });
  const asked: unknown[][] = [];
  bridge.answer("inf:task:move", (...request) => {
    asked.push(request);
    return {
      ok: false,
      text: 'H-1 "Chart the harbour" cannot move: MacBook Air is out of reach.',
      said: {
        m: "crewmateMoveCannot",
        a: {
          task: 'H-1 "Chart the harbour"',
          reason: { m: "recordMoveOutOfReach", a: { computer: "MacBook Air" } },
        },
      },
    };
  });
  await openRecord("chart-refused", { movable: true });

  await expect
    .poll(() => inRecord("[data-record-move-open]")?.textContent)
    .toContain("Auf Computer verschieben");
  await userEvent.click(inRecord("[data-record-move-open]") as HTMLElement);
  const reason = (id: string) =>
    inRecord(`[data-record-move-to="${id}"]`)?.getAttribute("aria-description");
  await expect
    .poll(() => reason("this-mac"))
    .toBe("Auf diesem Computer fehlt, was diese Aufgabe braucht: docker.");
  expect(reason("pro")).toBe(
    "MacBook Pro hat kein angemeldetes Konto, das GPT-6 Sol bereitstellt.",
  );
  expect(reason("old")).toBe("iMac runs Linux.");

  await userEvent.click(inRecord('[data-record-move-to="air"]') as HTMLElement);
  await userEvent.click(inRecord("[data-record-move-confirm]") as HTMLElement);
  const refused = () => inRecord('[role="alert"]')?.textContent;
  await expect
    .poll(refused)
    .toBe('H-1 "Chart the harbour" kann nicht umziehen: MacBook Air ist außer Reichweite.');

  // A window that controls the first mate names its computer in a reason about it.
  bridge.push("inf:devices:this-mac", CONTROLLING);
  await expect
    .poll(() => reason("this-mac"))
    .toBe("Auf Studio fehlt, was diese Aufgabe braucht: docker.");
  expect(asked).toEqual([["chart-refused", "air"]]);
});

test("a waiting move's last try and a refused cancel read in the window's language", async () => {
  bridge.answer("inf:task:move", {
    ok: false,
    text: 'H-1 "Chart the harbour" is already moving to MacBook Air, so the move can no longer be cancelled.',
    said: {
      m: "crewmateMoveTooLateToCancel",
      a: {
        task: 'H-1 "Chart the harbour"',
        to: { m: "recordMoveNamedComputer", a: { computer: "MacBook Air" } },
      },
    },
  });
  await openRecord("chart-waiting", {
    computerMove: {
      from: "this computer",
      to: "MacBook Air",
      state: "waiting",
      waitingFor: [],
      problem: "its work could not be packed: no space left on device",
      problemSaid: { m: "crewmateMoveNotPacked", a: { error: "no space left on device" } },
      messages: "reach",
    },
  });

  await expect
    .poll(() => inRecord("[data-record-move]")?.textContent)
    .toContain("ihre Arbeit ließ sich nicht packen: no space left on device");
  expect(inRecord("[data-record-move]")?.textContent).not.toContain("could not be packed");
  await userEvent.click(inRecord("[data-record-move-cancel]") as HTMLElement);
  await expect
    .poll(() => inRecord('[role="alert"]')?.textContent)
    .toBe(
      'H-1 "Chart the harbour" zieht bereits zu MacBook Air um, deshalb lässt sich der Umzug nicht mehr abbrechen.',
    );
});
