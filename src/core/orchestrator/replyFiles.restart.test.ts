/**
 * A quit in the middle of the copies of files a card reply sent to a crewmate (docs/task-card-tabs.md,
 * "Typing"; docs/inbox.md, "A lane behind a hand-over of files"): the reply's row keeps the files
 * still crossing, so the next launch holds its lane and copies them again before the crewmate reads
 * the reply, and the crewmate gets every file named by its path, as a steer's pictures are. Each
 * case quits the real supervisor after a number of the copies arrived, builds the next launch over
 * the same database and runs its boot recovery.
 */
import { createHash } from "node:crypto";
import { copyFileSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { type Card, withAnythingElse } from "@shared/cards";
import type { FmEvent } from "@shared/events";
import { placedTaskFolders } from "@shared/work";
import { describe, expect, it, vi } from "vitest";
import {
  type FakeCrewmate,
  fakeCrewmate,
  fakeCrewTimersEachTest,
  setup,
  tick,
  workComputer,
} from "../../../tests/helpers/crewHarness";
import {
  copiesUntil,
  heard,
  nextLaunch,
  restartDuringCopies,
  waitingOnCards,
} from "../../../tests/helpers/crewRestart";
import { solidPng } from "../../../tests/helpers/images";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { stopPoints } from "../../../tests/helpers/stopPoints";
import { CLAUDE_CONTROL_PROFILE } from "../claude/claudeQueryCore";
import { initOverflowDir } from "../overflow";
import type { CrewSupervisorOptions } from "./crewSupervisorOptions";
import { CAPTAIN_FILES_MISSING } from "./wakes";

fakeCrewTimersEachTest();

const MINI = "mini-device";
const WORDS = "Use these for the settings page";
const LATER = "Then keep the header";

/** A small PDF, its title in its document information. */
function pdf(title: string): Buffer {
  return Buffer.from(
    [
      "%PDF-1.4",
      "1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj",
      "2 0 obj << /Type /Pages /Kids [] /Count 0 >> endobj",
      `3 0 obj << /Title (${title}) >> endobj`,
      "trailer << /Root 1 0 R /Info 3 0 R >>",
      "%%EOF",
      "",
    ].join("\n"),
  );
}

// Two files the captain attached to the reply: each crosses into the task's folder as a copy.
const PDFS = [
  { name: "settings-spec.pdf", bytes: pdf("Settings page spec") },
  { name: "brand-colors.pdf", bytes: pdf("Brand colors") },
];
const attached = PDFS.map((file) => ({ name: file.name, data: file.bytes.toString("base64") }));

// Nine different real PNGs: four ride with the words and five cross as copies, before the files.
const nine = Array.from({ length: 9 }, (_, n) => ({
  ...solidPng(20 * n, 250 - 20 * n, 90),
  name: `screen-${n + 1}.png`,
}));

// Two text files pasted on the reply: to a task on another computer, each crosses as a copy.
const NOTES = [
  {
    name: "settings-notes.md",
    text: [
      "# Settings page",
      "",
      ...Array.from(
        { length: 60 },
        (_, n) => `- Row ${n + 1}: keep its label short and its control on the right.`,
      ),
      "",
    ].join("\n"),
  },
  {
    name: "copy-review.md",
    text: [
      "# Copy review",
      "",
      ...Array.from(
        { length: 40 },
        (_, n) => `${n + 1}. Say what the switch does, never how it is built.`,
      ),
      "",
    ].join("\n"),
  },
];

const sha = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

type Sent = { decision: Card; note: Card; h: ReturnType<typeof setup> };

/**
 * Each way a card reply with attached files reaches a crewmate, sent and left running, and whether
 * five pictures cross before its files.
 */
const KINDS: [string, boolean, (sent: Sent) => void][] = [
  [
    "a card reply",
    false,
    ({ h, decision }) =>
      void h.supervisor.cardActions.replyToCard(
        decision.id,
        WORDS,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        attached,
      ),
  ],
  [
    "a note's press with words",
    false,
    ({ h, note }) =>
      h.supervisor.pressNote(note.id, undefined, {
        answers: withAnythingElse([], WORDS),
        attachedFiles: attached,
      }),
  ],
  [
    "a card reply with nine pictures",
    true,
    ({ h, decision }) =>
      void h.supervisor.cardActions.replyToCard(
        decision.id,
        WORDS,
        nine,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        attached,
      ),
  ],
];

/**
 * The crewmate's read of the reply: each attached file named by the path of a copy whose bytes
 * match, and, with `pictures`, four pictures riding and the other five named the same way.
 */
function expectEveryFile(crewmate: FakeCrewmate, pictures: boolean) {
  const read = heard(crewmate).find((request) => request.text.includes(WORDS));
  if (!read) throw new Error("The crewmate never read the reply.");
  expect(read.text).not.toContain(CAPTAIN_FILES_MISSING);
  for (const file of PDFS) {
    const path = new RegExp(
      `^Attached file ${escaped(file.name)} \\(.+\\): (/.+) \\(copy in your hand-over folder\\)\\.$`,
      "m",
    ).exec(read.text)?.[1];
    expect(path, file.name).toBeTruthy();
    expect(sha(readFileSync(path as string))).toBe(sha(file.bytes));
  }
  if (!pictures) return;
  expect(read.images?.map((image) => image.data)).toEqual(nine.slice(0, 4).map((p) => p.data));
  expect(read.text).not.toContain("did not reach your hand-over folder");
  for (const picture of nine.slice(4)) {
    const path = new RegExp(`^- ${escaped(picture.name)}: (/.+)$`, "m").exec(read.text)?.[1];
    expect(path, picture.name).toBeTruthy();
    expect(sha(readFileSync(path as string))).toBe(sha(Buffer.from(picture.data, "base64")));
  }
}

/** Each pasted text file named in `read` by the path of its whole copy in `folder`. */
function expectEveryNote(read: string, folder: string) {
  expect(read).not.toContain(CAPTAIN_FILES_MISSING);
  for (const note of NOTES) {
    const path = new RegExp(
      `\\[attached file: ${escaped(note.name)}\\][\\s\\S]*?full text: ([^\\]]+)\\]`,
    ).exec(read)?.[1];
    expect(path, note.name).toBeTruthy();
    expect((path as string).startsWith(folder)).toBe(true);
    expect(readFileSync(path as string, "utf8")).toBe(note.text);
  }
}

/** A computer that runs work, its hand-over folder `folder`, taking copies through `sourceFile`. */
function studio(
  folder: string,
  sourceFile: (machine: string, task: string, file: string, from: string) => Promise<string>,
  more: Record<string, unknown> = {},
) {
  return workComputer(MINI, "Studio Mac mini", {
    sourceFile,
    takesHandover: () => true,
    folders: (_machine: string, taskId: string) => placedTaskFolders(folder, taskId),
    ...more,
  });
}

/** Copies a file into `folder` as the computer that runs work would, answering its path there. */
const copyInto =
  (folder: string) => async (_machine: string, _task: string, file: string, from: string) => {
    copyFileSync(from, join(folder, file));
    return join(folder, file);
  };

/**
 * A task on the computer that runs work, its crewmate waiting on its cards, sent a card reply
 * with two pasted text files whose copies stop after `arrived`; then the app quits.
 */
async function quitWhileNotesCross(arrived: number) {
  initOverflowDir(scratchDir("infinitary-reply-notes-"));
  const mini = scratchDir("infinitary-mini-handover-");
  const first = copiesUntil(arrived, copyInto(mini));
  const crewmate = fakeCrewmate();
  const h = setup(crewmate, { machines: studio(mini, first.copy) });
  const { taskId, decision } = await waitingOnCards(h, crewmate);
  h.tasks.placement.setDevice(taskId, MINI);
  h.supervisor.cardActions.replyToCard(decision.id, WORDS, undefined, undefined, undefined, NOTES);
  await vi.waitFor(() => expect(first.started()).toBe(arrived + 1));
  await tick();
  await h.supervisor.disposeAll();
  return { h, taskId, decision, mini };
}

/** The next launch's crew, whose sessions on the computer that runs work open as `crewmate`. */
function relaunchOn(
  h: ReturnType<typeof setup>,
  crewmate: FakeCrewmate,
  machines: CrewSupervisorOptions["machines"],
  more: Partial<CrewSupervisorOptions> = {},
) {
  const factory = {
    backend: "claude" as const,
    controlProfile: CLAUDE_CONTROL_PROFILE,
    open: async () => crewmate,
  };
  const factories = () => ({ claude: factory, pi: { ...factory, backend: "pi" as const } });
  return nextLaunch(h, crewmate, {
    machines: { ...machines, factories } as CrewSupervisorOptions["machines"],
    ...more,
  });
}

describe("a quit while a card reply's files cross to a task on this computer", () => {
  // Bounded check: every reply kind, quit after each count of its copies that can arrive.
  const cases = KINDS.flatMap(([kind, pictures, send]) => {
    const files = pictures ? [...nine.slice(4), ...PDFS] : PDFS;
    return stopPoints(files).map(
      ({ index }) => [kind, index, files.length, pictures, send] as const,
    );
  });
  it.each(cases)(
    "%s cut off after %i of %i copies: the next launch copies them again before the crewmate reads it",
    async (_kind, arrived, copies, pictures, send) => {
      // Pictures and files finish separately. Once all pictures arrived, only the files are still owed.
      const owed = arrived >= copies - PDFS.length ? PDFS.length : copies;
      await restartDuringCopies(arrived, owed, WORDS, send, (next) =>
        expectEveryFile(next, pictures),
      );
    },
  );
});

describe("a quit while a card reply's text files cross to a task on another computer", () => {
  // Bounded check: quit after each count of the two copies that can arrive, with that computer in
  // reach or away at the next launch, and a later line sent once it is back.
  const cases = stopPoints(NOTES).flatMap(({ index }) =>
    [true, false].map((here) => [index, here] as const),
  );
  it.each(cases)(
    "cut off after %i of two copies, the computer in reach at the next launch %s: copies them again before the reply and the later line are read",
    async (arrived, here) => {
      const { h, taskId, mini } = await quitWhileNotesCross(arrived);

      let reachable = here;
      const second = copiesUntil(0, copyInto(mini));
      const next = fakeCrewmate();
      const { fresh, boot } = relaunchOn(
        h,
        next,
        studio(mini, second.copy, { ready: () => reachable }),
      );
      boot();
      await tick();
      if (!here) expect(second.started()).toBe(0);
      reachable = true;
      await fresh.steer.steerFromCrewmateTab(taskId, LATER);
      fresh.placedCaughtUp([taskId]);
      await vi.waitFor(() => expect(second.started()).toBeGreaterThan(0));
      await tick();
      // The lane is held while the copies cross again: neither message has been read.
      expect(heard(next)).toEqual([]);

      second.release();
      await vi.waitFor(() =>
        expect(heard(next).some((read) => read.text.includes(LATER))).toBe(true),
      );
      const all = heard(next)
        .map((read) => read.text)
        .join("\n");
      expect(all.indexOf(WORDS)).toBeGreaterThanOrEqual(0);
      expect(all.indexOf(WORDS)).toBeLessThan(all.indexOf(LATER));
      expectEveryNote(all, mini);
      await fresh.disposeAll();
    },
  );
});

describe("a quit while a card reply's text files cross, whose copies fail at the next launch", () => {
  it("lets the crewmate read the reply saying they did not arrive, and says so in the feed", async () => {
    const { h, mini } = await quitWhileNotesCross(0);

    const feed: string[] = [];
    const refused = vi.fn(async () => {
      throw new Error("The work computer went out of reach.");
    });
    const next = fakeCrewmate();
    const { fresh, boot } = relaunchOn(h, next, studio(mini, refused), {
      broadcastEvent: (event: FmEvent) => {
        if (event.type === "firstmate_note") feed.push(event.text);
      },
    });
    boot();
    await vi.waitFor(() =>
      expect(heard(next).some((read) => read.text.includes(WORDS))).toBe(true),
    );
    const read = heard(next).find((request) => request.text.includes(WORDS));
    expect(read?.text).toContain(CAPTAIN_FILES_MISSING);
    expect(refused).toHaveBeenCalled();
    expect(feed).toContain(
      'Could not deliver the reply on "Which layout should the settings page use": The work computer went out of reach.',
    );
    await fresh.disposeAll();
  });
});
