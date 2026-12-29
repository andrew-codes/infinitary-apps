import type { DecisionAnswer, DecisionQuestion, DecisionState } from "@shared/decisions";
import { setCurrentLanguage } from "@shared/i18n/current";
import { afterEach, expect, it, vi } from "vitest";
import { fakeCrewmate, setup } from "../../../tests/helpers/crewHarness";
import { readingsNone, wordsRead } from "../../../tests/helpers/mergeReadings";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import type { ComputerCopiesSide } from "../computers/copies";
import { nativeServing } from "../decisions/decisionModel";
import { MERGE_DECISION_DEADLINE_MS, type MergeDirection } from "../decisions/mergeQuestion";
import { READING_VOTES } from "../decisions/mergeReadings";
import type { MergeWords } from "../decisions/mergeWords";
import { DecisionStore } from "../storage/decisionStore";
import { seedTask } from "../tasks/seedTask";
import { seedProject } from "../workspace/seedProject";
import { MergeDirections } from "./mergeDirections";

afterEach(() => {
  setCurrentLanguage("en");
  vi.useRealTimers();
});

const HEAD = "5d41402abc4b2a76b9719d911017c592ae0b7d21";

const lowMerges: MergeDirection = {
  id: "d-meter-low",
  text: "In meter, a change rated low on every risk dimension merges on its own once all checks pass.",
  revision: 1,
  origin: "captain-turn",
  heard: { from: "turn" },
  scope: "meter",
};
const undoAsks: MergeDirection = {
  id: "d-meter-undo",
  text: "In meter, a change rated high on Undo asks me before it merges.",
  revision: 1,
  origin: "captain-turn",
  heard: { from: "turn" },
  scope: "meter",
};
const sweep: MergeDirection = {
  id: "d-meter-sweep",
  text: 'In meter, a fix started by the daily 2 AM backlog fix sweep merges on its own once all checks pass, "unless any risk assessment dimension is high".',
  revision: 1,
  origin: "captain-turn",
  heard: { from: "turn" },
  scope: "meter",
};

const banned: MergeDirection = {
  ...lowMerges,
  id: "d-meter-ban",
  text: "In meter, never merge anything yourself.",
};

/** Answers a reading by hand; undefined leaves it to the stand-in. */
type Reads = (
  questions: Record<string, DecisionQuestion>,
  signal: AbortSignal,
) => Promise<Record<string, DecisionAnswer>> | undefined;

/**
 * A merge-directions owner whose model answers every reading merge-all-low and
 * records what it was asked; `reads`, where given, answers the readings it holds.
 */
function owner(directions: MergeDirection[], on = { use: true }, reads?: Reads, autonomy = false) {
  const h = setup(fakeCrewmate());
  const project = seedProject(h.db, {
    id: "meter",
    name: "meter",
    path: scratchDir("infinitary-meter-"),
    origin: "https://github.com/octo/meter.git",
    delivery: "queue-pr",
    autonomy,
  });
  const asked: { questions: Record<string, DecisionQuestion>; state: DecisionState }[] = [];
  const ledger = new DecisionStore(h.db);
  const merge = new MergeDirections(
    {
      ...h,
      copiesOf: () =>
        ({
          fileStats: async () => [
            { path: "src/export/format.ts", status: "M", added: 4, deleted: 1 },
          ],
        }) as unknown as ComputerCopiesSide,
    },
    {
      ledger,
      words: () => "Fix the meter export's date format.",
      directions: () => directions,
      everyDirection: () => directions,
      rule: (ruleId) =>
        ruleId === "7c1e94ab"
          ? {
              name: "Backlog fix sweep",
              spec: { kind: "daily", hour: 2, minute: 0, timeZone: "America/Los_Angeles" },
            }
          : undefined,
      models: {
        allowsUse: () => on.use,
        switchMark: () => 0,
        decide: async (
          _caller,
          state,
          questions,
          signal,
        ): Promise<Record<string, DecisionAnswer>> => {
          asked.push({ questions, state });
          const held = questions.merge ? undefined : reads?.(questions, signal);
          if (held) return held;
          const said = wordsRead(questions);
          if (said) return said;
          const serving = nativeServing(questions, "meter-decision-model");
          if (questions.merge)
            return {
              merge: {
                value: "unsure",
                outcome: "answered",
                version: serving.versions.merge ?? "",
              },
            };
          return {
            reading: {
              value: "merge-all-low",
              outcome: "answered",
              version: serving.versions.reading ?? "",
            },
          };
        },
      },
    },
  );
  return { h, project, merge, asked, ledger };
}

/** What was read of a direction's words, in order: which question, and of which direction. */
const readsOf = (asked: { questions: Record<string, DecisionQuestion>; state: DecisionState }[]) =>
  asked
    .filter((a) => !a.questions.merge)
    .map((a) => `${Object.keys(a.questions)} ${JSON.parse(String(a.state.facts.direction)).id}`);
const votes = (read: string) => Array<string>(READING_VOTES).fill(read);

// The captain chose "Read each direction once, when its words are added or
// change, and keep the reading" (INF-14691): a read ahead reads each direction
// with no kept reading, so the merge offer that follows asks only its own question.
it("reads ahead each direction without a kept reading, and skips one already kept", async () => {
  const { merge, asked } = owner([lowMerges]);
  await merge.readAhead();
  expect(readsOf(asked)).toEqual([
    ...votes("words d:d-meter-low"),
    ...votes("reading d:d-meter-low"),
  ]);

  const directions = [lowMerges, undoAsks];
  const both = owner(directions);
  await both.merge.readAhead();
  both.asked.length = 0;
  directions.push(sweep);
  await both.merge.readAhead();
  expect(readsOf(both.asked)).toEqual([
    ...votes("words d:d-meter-sweep"),
    ...votes("reading d:d-meter-sweep"),
  ]);
});

it("reads nothing ahead while the merge use is off", async () => {
  const on = { use: false };
  const { merge, asked } = owner([lowMerges, undoAsks], on);
  await merge.readAhead();
  expect(asked).toEqual([]);
});

it("asks only the merge question at an offer once every reading was read ahead", async () => {
  const { h, project, merge, asked } = owner([lowMerges, undoAsks]);
  await merge.readAhead();
  asked.length = 0;
  const task = seedTask(h.tasks, {
    id: "export-format",
    title: "Fix the meter export's date format",
    status: "running",
    repoId: project.id,
    branch: "inf/export-format",
  });
  h.tasks.delivery.recordChangeEvidence(task.id, { headSha: HEAD });
  const record = h.tasks.get(task.id);
  if (!record) throw new Error("No task export-format");
  await merge.offer(record, undefined, {
    title: "The meter export writes dates as the utility reads them",
    body: "<p>The export's dates now follow the utility's format.</p>",
  });
  expect(asked.map((a) => Object.keys(a.questions))).toEqual([["merge"]]);
});

// A direction naming an automation, such as the captain's backlog sweep
// direction, is matched by the run's rule name and schedule, served in
// English whatever the app's language, since the run's id alone is random.
it("serves an automation run's rule name and schedule in English to the merge question", async () => {
  setCurrentLanguage("fr");
  const { h, project, merge, asked } = owner([sweep]);
  const task = seedTask(h.tasks, {
    id: "sweep-fix",
    title: "Fix the meter export's date format",
    status: "running",
    repoId: project.id,
    branch: "inf/sweep-fix",
  });
  h.tasks.capture.saveOrigin(task.id, {
    kind: "automation",
    ruleId: "7c1e94ab",
    name: "Backlog fix sweep",
    run: 12,
  });
  h.tasks.delivery.recordChangeEvidence(task.id, { headSha: HEAD });
  const record = h.tasks.get(task.id);
  if (!record) throw new Error("No task sweep-fix");
  await merge.offer(record, undefined, {
    title: "The meter export writes dates as the utility reads them",
    body: "<p>The export's dates now follow the utility's format.</p>",
  });
  const served = asked.find((a) => a.questions.merge)?.state.facts.automation_run;
  expect(JSON.parse(String(served))).toEqual({
    ruleId: "7c1e94ab",
    run: 12,
    name: "Backlog fix sweep",
    schedule: "Every day at 2:00 AM",
  });
});

// INF-15759: a backlog task the 2 AM sweep starts was filed by something
// else, so the merge question was served no sweep run and the sweep
// direction never applied. The run that started the work is served.
it("serves the run that started a backlog task, not only the one that filed it", async () => {
  const { h, project, merge, asked } = owner([sweep]);
  const reporter = seedTask(h.tasks, {
    id: "export-audit",
    title: "Audit the meter export",
    status: "completed",
    repoId: project.id,
  });
  const task = seedTask(h.tasks, {
    id: "backlog-fix",
    title: "Fix the meter export's date format",
    status: "running",
    repoId: project.id,
    branch: "inf/backlog-fix",
  });
  h.tasks.capture.saveOrigin(task.id, { kind: "report", taskId: reporter.id });
  h.tasks.capture.saveStartedRun(task.id, {
    kind: "automation",
    ruleId: "7c1e94ab",
    name: "Backlog fix sweep",
    run: 31,
  });
  h.tasks.delivery.recordChangeEvidence(task.id, { headSha: HEAD });
  const record = h.tasks.get(task.id);
  if (!record) throw new Error("No task backlog-fix");
  await merge.offer(record, undefined, {
    title: "The meter export writes dates as the utility reads them",
    body: "<p>The export's dates now follow the utility's format.</p>",
  });
  const served = asked.find((a) => a.questions.merge)?.state.facts.automation_run;
  expect(JSON.parse(String(served))).toEqual({
    ruleId: "7c1e94ab",
    run: 31,
    name: "Backlog fix sweep",
    schedule: "Every day at 2:00 AM",
  });
});

const holdTheClock = () => vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });

/** Lets every promise already settled run what waits on it, with the clock held. */
const settled = () => vi.advanceTimersByTimeAsync(0);

/** A reading out to the model: what it asks, and how it ends. */
type Out = {
  questions: Record<string, DecisionQuestion>;
  resolve: (answers: Record<string, DecisionAnswer>) => void;
  reject: (cause: Error) => void;
};

/** Ends every reading out: words read as `reading`, or no answer; a risk reading names none. */
function answer(out: Out[], reading: MergeWords | undefined) {
  for (const { questions, resolve, reject } of out.splice(0))
    if (reading) resolve(readingsNone(questions, reading) ?? {});
    else reject(new Error("The model answered nothing."));
}

/**
 * A finished change in a project that merges by itself, under one ban nobody
 * read yet. What it says about merging, and with `holdsRisk` its risk rule,
 * stays out until `answer`, or until the caller that asked for it stops waiting.
 */
function selfMerging(holdsRisk = false) {
  const out: Out[] = [];
  const { h, project, merge } = owner(
    [banned],
    { use: true },
    (questions, signal) => {
      if (!questions.words && !holdsRisk) return undefined;
      return new Promise((resolve, reject) => {
        const held = { questions, resolve, reject };
        out.push(held);
        signal.addEventListener("abort", () => {
          if (out.includes(held)) out.splice(out.indexOf(held), 1);
          reject(new Error("The caller stopped waiting."));
        });
      });
    },
    true,
  );
  const { id } = seedTask(h.tasks, {
    id: "export-format",
    title: "Fix the meter export's date format",
    status: "running",
    repoId: project.id,
    branch: "inf/export-format",
  });
  h.tasks.delivery.recordChangeEvidence(id, { headSha: HEAD });
  const record = () => {
    const found = h.tasks.get(id);
    if (!found) throw new Error(`No task ${id}`);
    return found;
  };
  return { merge, record, out, now: () => merge.current(record(), undefined, HEAD) };
}

// INF-18256's report: a merge the project makes by itself went ahead although
// a direction forbade it. A ban just recorded, or any after an update, is not
// read yet, so the merge waits for that read; where the read fails, the
// project's own choice to merge stands (INF-15048).
it.each([
  ["reads a ban on every merge", "bans-all", { choice: "ask:d:d-meter-ban" }],
  ["reads words that say nothing about merging", "nothing", undefined],
  ["fails", undefined, undefined],
] as const)(
  "holds a merge the project makes by itself while a direction is first read, until that read %s",
  async (_name, reading, after) => {
    const { merge, now, out } = selfMerging();
    expect(now()).toBeUndefined();
    const read = merge.readAhead();
    expect(now()).toBe("checking");
    expect(out).toHaveLength(READING_VOTES);
    answer(out, reading);
    expect(await read).toBe(true);
    if (after) expect(now()).toMatchObject(after);
    else expect(now()).toBeUndefined();
  },
);

// The review of INF-19882: an offer that ran out of time while a new ban was
// first read recorded a failed answer, which the project's own setting merged
// on, and the read ahead it shared that reading with ended with it.
it.each([
  ["a ban on every merge", "bans-all", { choice: "ask:d:d-meter-ban" }],
  ["words that say nothing about merging", "nothing", { choice: "unsure", outcome: "failed" }],
] as const)(
  "holds that merge past an offer that ran out of time, until the read ahead finds %s",
  async (_name, reading, after) => {
    holdTheClock();
    const { merge, record, now, out } = selfMerging();
    const offer = merge.offer(record(), undefined, {
      title: "The meter export writes dates as the utility reads them",
      body: "<p>The export's dates now follow the utility's format.</p>",
    });
    await settled();
    expect(out).toHaveLength(READING_VOTES);
    const read = merge.readAhead();
    await vi.advanceTimersByTimeAsync(MERGE_DECISION_DEADLINE_MS);
    expect(await offer).toMatchObject({ choice: "unsure", outcome: "failed" });
    expect(now()).toBe("checking");

    expect(out).toHaveLength(READING_VOTES);
    answer(out, reading);
    expect(await read).toBe(true);
    expect(now()).toMatchObject(after);
  },
);

// Two read-aheads overlap when a direction changes while a start still reads:
// the first to end cleared the ban the second was reading again.
it("holds that merge while a second read ahead still reads the ban the first could not", async () => {
  holdTheClock();
  const { merge, now, out } = selfMerging(true);
  const first = merge.readAhead();
  answer(out, undefined);
  await settled();
  expect(out).toHaveLength(READING_VOTES);
  expect(now()).toBeUndefined();

  const second = merge.readAhead();
  const [risk, words] = [out.splice(0, READING_VOTES), out];
  expect(words).toHaveLength(READING_VOTES);
  answer(risk, "nothing");
  await first;
  expect(now()).toBe("checking");
  answer(words, "bans-all");
  await second;
  expect(now()).toMatchObject({ choice: "ask:d:d-meter-ban" });
});
