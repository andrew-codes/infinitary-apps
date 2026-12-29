import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { fencedSpans } from "@shared/outsideData";
import { expect, it } from "vitest";
import {
  fakeCrewmate,
  fakeCrewTimersEachTest,
  intentOf,
  setup,
  tick,
} from "../../../tests/helpers/crewHarness";
import { seedProject } from "../workspace/seedProject";
import { TaskProtocol } from "./taskProtocol";
import { TaskTimeline } from "./taskTimeline";

fakeCrewTimersEachTest();

/** A reader-data mark, or the reminder sentence beside one. */
const MARKS = /\[\[\/?reader-data|is data from outside, which anyone can write/;

const READER = "Read issue 12 on the export button";
const GOAL = "The export button turns active again once a sync finishes.";
const WHY =
  "Issue 12's reporter shows the button staying grey after every sync.\nTheir log names a timeout in the export request.";
const PROGRESS = "Read issue 12 and its three comments; the reporter attached a log.";
const REPORT = "The reporter says the export button stays grey after every sync.";
const ASK = "Ask the captain whether to reply on issue 12.";

async function startReader() {
  const crewmate = fakeCrewmate();
  const h = setup(crewmate);
  const folder = join(h.paths.fleetDir, "meter");
  mkdirSync(join(folder, ".git"), { recursive: true });
  const repo = seedProject(h.db, { id: "meter", name: "meter", path: folder, setupKind: "init" });
  h.repos.configure(repo.id, { origin: "https://github.com/octo/meter.git" });
  const { taskId } = await h.supervisor.intake.commission({
    title: READER,
    intent: {
      ...intentOf("read issue 12 and say what it asks"),
      constraints: [{ kind: "read-only" as const }],
    },
    repoId: repo.id,
    shape: { unsafe_data_reader: true },
  });
  await tick();
  return { crewmate, h, taskId, spec: h.specs.at(-1) };
}

// INF-17646's plan, part followup-priority: a stranger's words may be behind
// a reader's filing, so they set no priority and the first mate reads each.
it("refuses a reader's high follow-up, saves its others at normal, and wakes the first mate for them", async () => {
  const { crewmate, h, taskId, spec } = await startReader();
  const followup = { title: "Fix the export button after a sync", goal: GOAL, why: WHY };
  expect(() => spec?.onFollowup?.({ ...followup, priority: "high" })).toThrow(
    "Nothing was filed. An unsafe data reader sets no priority",
  );
  expect(h.tasks.list().filter((row) => row.title === followup.title)).toEqual([]);

  spec?.onFollowup?.({ ...followup, blocksMe: true });
  expect(h.tasks.list().find((row) => row.title === followup.title)?.priority).toBe(2);
  spec?.onCard?.({
    title: "Reply on issue 12?",
    body: "<p>Reply on issue 12 now, or leave it.</p>",
    actions: [
      { id: "reply", label: "Reply", default: true },
      { id: "leave", label: "Leave it" },
    ],
  });
  await spec?.onReport?.(REPORT, "Issue 12 read");
  crewmate.emit({ type: "turn_end", taskId, usage: { input: 10, output: 2 } });
  crewmate.finishPrompt();
  await tick();
  const wakes = h.ops.filter((text) => text.includes(`reported on task ${taskId}`));
  expect(wakes).toHaveLength(1);
  expect(wakes[0]).toContain("(normal priority, blocks this task)");
});

/**
 * INF-6453: an unsafe data reader's report, progress note and follow-up
 * reach the record between reader-data marks with their reminders, which
 * the first mate and a later builder read. The reads the person's screens
 * take - the board, a key lookup and the record with its timeline, which
 * the Mac and both phones draw - give the words alone.
 */
it("serves a reader's saved words to the person's screens without marks, and keeps them marked for agents", async () => {
  const { crewmate, h, taskId, spec } = await startReader();
  spec?.onFollowup?.({ title: "Fix the export button after a sync", goal: GOAL, why: WHY });
  spec?.onProgress?.(PROGRESS);
  await spec?.onReport?.(REPORT, "Issue 12 read", { needsFirstmate: ASK });
  crewmate.emit({ type: "turn_end", taskId, usage: { input: 10, output: 2 } });
  crewmate.finishPrompt();
  await tick();

  const reader = h.tasks.get(taskId);
  const followup = h.tasks.list().find((row) => row.title === "Fix the export button after a sync");
  if (!reader || !followup) throw new Error("The reader's record or its follow-up is missing");
  // What agents read stays marked: the record, the follow-up's brief and the first mate's wake.
  expect(fencedSpans(followup.goal ?? "").map((span) => span.words)).toEqual([GOAL]);
  expect(followup.prompt).toContain("Each reader-data span above");
  expect(reader.outcome).toMatch(MARKS);
  const wake = h.ops.find((text) => text.includes(`reported on task ${taskId}`)) ?? "";
  expect(fencedSpans(wake).map((span) => span.words.trim())).toContain(ASK);

  const protocol = new TaskProtocol({
    tasks: h.tasks,
    timeline: new TaskTimeline({ tasks: h.tasks, cards: h.cardStore }),
    repos: { get: () => undefined },
    cards: { listOpen: () => [], snapshot: () => [] },
    broadcastEvent: () => {},
    emit: () => {},
  });
  try {
    const shown = protocol.detail(followup.id);
    expect(shown.goal).toBe(GOAL);
    expect(shown.filing?.why).toBe(WHY);
    expect(shown.brief).toContain(`Goal: ${GOAL}`);
    expect(shown.brief).toContain(`in that crewmate's words:\n${WHY}\n`);
    // The filing line's summary is cut to its first line after the marks go, so it names why.
    const filed = `filed while working on "${READER}" (${reader.key}): ${WHY.split("\n")[0]}`;
    expect(shown.timeline?.map((reading) => reading.entry.summary)).toContain(filed);
    expect(shown.activityLog?.map((row) => row.text)).toContain(
      `filed while working on "${READER}" (${reader.key}): ${WHY}`,
    );

    const read = protocol.detail(taskId);
    expect(read.outcome).toBe(REPORT);
    expect(read.timeline?.map((reading) => reading.entry.summary)).toContain(PROGRESS);
    expect(
      read.activityLog?.flatMap((row) => [row, ...(row.folded ?? [])]).map((row) => row.text),
    ).toContain(PROGRESS);

    const served = {
      shown,
      read,
      board: protocol.board(),
      keys: protocol.byKeys([reader.key, followup.key]),
    };
    // A Tasks row leaves the goal to the record's read (`board-rows-slim`), checked above as `shown.goal`.
    expect(served.board.tasks.map((row) => row.id)).toContain(followup.id);
    expect(JSON.stringify(served)).not.toMatch(MARKS);
  } finally {
    protocol.dispose();
  }
});
