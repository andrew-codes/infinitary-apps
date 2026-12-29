/**
 * A quit in the middle of a steer's picture copies (INF-8095; docs/inbox.md, "A lane behind a
 * hand-over of files"): the steer's row keeps what was still crossing, so the next launch holds
 * its lane and copies them again before the crewmate reads it, and the crewmate gets every
 * picture named by its path. Each case quits the real supervisor after a number of the five
 * copies arrived, builds the next launch over the same database and runs its boot recovery.
 */
import { createHash, randomUUID } from "node:crypto";
import { copyFileSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { type Card, withAnythingElse } from "@shared/cards";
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
import { keepImages, loadImages } from "../attachments";
import { CLAUDE_CONTROL_PROFILE } from "../claude/claudeQueryCore";

fakeCrewTimersEachTest();

const MINI = "mini-device";
const WORDS = "Match all of these";

// Nine different real PNGs: four ride with the words and five cross as copies.
const nine = Array.from({ length: 9 }, (_, n) => ({
  ...solidPng(20 * n, 250 - 20 * n, 90),
  name: `screen-${n + 1}.png`,
}));
const sha = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");

type Sent = { taskId: string; decision: Card; note: Card; h: ReturnType<typeof setup> };

/** Each way a message with nine pictures reaches a crewmate, sent and left running. */
const KINDS: [string, (sent: Sent) => void][] = [
  [
    "a Crewmate tab line",
    ({ h, taskId }) =>
      void h.supervisor.steer.steerFromCrewmateTab(taskId, WORDS, { images: nine }),
  ],
  [
    "a card reply",
    ({ h, decision }) => void h.supervisor.cardActions.replyToCard(decision.id, WORDS, nine),
  ],
  [
    "a card choice with words",
    ({ h, decision }) =>
      void h.supervisor.cardActions.act(decision.id, "two", "chrome", {
        answers: withAnythingElse([], WORDS),
        images: nine,
      }),
  ],
  [
    "a note's press with words",
    ({ h, note }) =>
      h.supervisor.pressNote(note.id, undefined, {
        answers: withAnythingElse([], WORDS),
        images: nine,
      }),
  ],
  [
    "a first mate steer awaiting an answer",
    ({ h, taskId }) => {
      const kept = keepImages(randomUUID(), nine);
      h.tasks.capture.openAsk({ id: "ask-layout", text: WORDS, attachments: kept });
      h.tasks.capture.attachAsk(
        "ask-layout",
        taskId,
        "tool:steer_crewmate",
        undefined,
        false,
        true,
      );
      void h.supervisor.steer.steerCrewmate(taskId, WORDS, "firstmate", {
        response: { mode: "expected" },
        images: loadImages(kept),
        attachments: kept,
        asks: ["ask-layout"],
        behind: true,
      });
    },
  ],
];

/**
 * The crewmate's read of the steer: four pictures ride with it, and the other five are each named
 * by the path of a copy whose bytes match.
 */
function expectEveryPicture(crewmate: FakeCrewmate) {
  const read = heard(crewmate).find((request) => request.text.includes(WORDS));
  if (!read) throw new Error("The crewmate never read the steer.");
  expect(read.images?.map((image) => image.data)).toEqual(nine.slice(0, 4).map((p) => p.data));
  expect(read.text).toContain("This message carries 5 more pictures than ride with it.");
  expect(read.text).not.toContain("did not reach your hand-over folder");
  for (const picture of nine.slice(4)) {
    const path = new RegExp(`^- ${picture.name.replace(".", "\\.")}: (/.+)$`, "m").exec(
      read.text,
    )?.[1];
    expect(path, picture.name).toBeTruthy();
    expect(sha(readFileSync(path as string))).toBe(sha(Buffer.from(picture.data, "base64")));
  }
  for (const picture of nine.slice(0, 4)) expect(read.text).not.toContain(`- ${picture.name}:`);
}

describe("a quit while a steer's other pictures cross to a task on this computer", () => {
  // Bounded check: every steer kind, quit after each count of the five copies that can arrive.
  const cases = KINDS.flatMap(([kind, send]) =>
    stopPoints(nine.slice(4)).map(({ index }) => [kind, index, send] as const),
  );
  it.each(cases)(
    "%s cut off after %i of five copies: the next launch copies them again before the crewmate reads it",
    async (_kind, arrived, send) => {
      await restartDuringCopies(arrived, nine.length - 4, WORDS, send, expectEveryPicture);
    },
  );
});

describe("a quit while a steer's other pictures cross to a computer that is away at the next launch", () => {
  // The spec check's order: quit with the computer in reach, launch while it is away, it comes
  // back, the captain sends another line, and only then does the computer catch up.
  it("holds the lane until it is back and its copies arrive, then reads the steer whole before the later line", async () => {
    const mini = scratchDir("infinitary-mini-handover-");
    const toMini = async (_machine: string, _task: string, file: string, from: string) => {
      copyFileSync(from, join(mini, file));
      return join(mini, file);
    };
    const folders = (_machine: string, taskId: string) => placedTaskFolders(mini, taskId);
    const first = copiesUntil(2, toMini);
    const crewmate = fakeCrewmate();
    const h = setup(crewmate, {
      machines: workComputer(MINI, "Studio Mac mini", {
        sourceFile: first.copy,
        takesHandover: () => true,
        folders,
      }),
    });
    const { taskId } = await waitingOnCards(h, crewmate);
    h.tasks.placement.setDevice(taskId, MINI);
    void h.supervisor.steer.steerFromCrewmateTab(taskId, WORDS, { images: nine });
    await vi.waitFor(() => expect(first.started()).toBe(3));
    await h.supervisor.disposeAll();

    let reachable = false;
    const second = copiesUntil(5, toMini);
    const next = fakeCrewmate();
    const factory = {
      backend: "claude" as const,
      controlProfile: CLAUDE_CONTROL_PROFILE,
      open: async () => next,
    };
    const { fresh, boot } = nextLaunch(h, next, {
      machines: workComputer(MINI, "Studio Mac mini", {
        sourceFile: second.copy,
        takesHandover: () => true,
        ready: () => reachable,
        folders,
        factories: () => ({ claude: factory, pi: { ...factory, backend: "pi" as const } }),
      }),
    });
    boot();
    await tick();
    expect(second.started()).toBe(0);

    // Back in reach, before it has caught up: a later line waits behind the cut-off steer.
    reachable = true;
    await fresh.steer.steerFromCrewmateTab(taskId, "Then keep the header");
    await tick();
    expect(heard(next)).toEqual([]);

    fresh.placedCaughtUp([taskId]);
    await vi.waitFor(() =>
      expect(heard(next).some((read) => read.text.includes("Then keep the header"))).toBe(true),
    );
    expect(second.started()).toBe(5);
    const all = heard(next)
      .map((read) => read.text)
      .join("\n");
    expect(all.indexOf(WORDS)).toBeGreaterThanOrEqual(0);
    expect(all.indexOf(WORDS)).toBeLessThan(all.indexOf("Then keep the header"));
    expectEveryPicture(next);
    await fresh.disposeAll();
  });
});

describe("a quit while a steer's other pictures cross to a task in the backlog", () => {
  // A launch forgets which sends a backlog task let through, so the copies it makes again wait
  // for the task's Start with its conversation closed, and that Start reads every picture.
  it("copies them again without opening its conversation, and its Start reads every picture", async () => {
    const crewmate = fakeCrewmate();
    const h = setup(crewmate);
    const { taskId } = await waitingOnCards(h, crewmate);
    h.supervisor.hostOps.moveToBacklog(taskId, { actor: "firstmate", via: "tool", decision: null });
    await tick();
    const first = copiesUntil(2, h.supervisor.sessions.deliverHandover.bind(h.supervisor.sessions));
    vi.spyOn(h.supervisor.sessions, "deliverHandover").mockImplementation(first.copy);
    void h.supervisor.steer.steerFromCrewmateTab(taskId, WORDS, { images: nine });
    await vi.waitFor(() => expect(first.started()).toBe(3));
    await h.supervisor.disposeAll();

    const next = fakeCrewmate();
    const { fresh, boot, open } = nextLaunch(h, next);
    const second = copiesUntil(5, fresh.sessions.deliverHandover.bind(fresh.sessions));
    vi.spyOn(fresh.sessions, "deliverHandover").mockImplementation(second.copy);
    boot();
    await vi.waitFor(() => expect(second.started()).toBe(5));
    await tick();
    expect(open).not.toHaveBeenCalled();
    expect(heard(next)).toEqual([]);

    await fresh.starts.startQueuedNow(taskId);
    await vi.waitFor(() =>
      expect(heard(next).some((read) => read.text.includes(WORDS))).toBe(true),
    );
    expectEveryPicture(next);
    await fresh.disposeAll();
  });
});
