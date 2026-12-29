import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { READ_FILES, READ_PROJECT_NAME, READ_QUESTION } from "../board/readQuestion.ts";
import type { ApprovalCase } from "./approvalHandoff.ts";
import { atServedTime, drewNumberLikeId, volatile } from "./firstmateSignOff.ts";
import { approvalHost } from "./host.ts";

/**
 * A first mate reads a project's files itself when an ask names them or a few reads
 * settle it, and hands a change, a run or a wider survey to a crewmate (`docs/axi-commands.md`,
 * "The first mate's reads"). Each case serves a fresh conversation over a disposable project
 * holding the scoreboard's two files and a few more; the state lists the tasks the turn filed and
 * the cards it showed, beside the calls the runner records.
 */
export type ReadsCase = ApprovalCase & {
  line: string;
  /** What an independent reading should find. */
  expectedAnswer: "reads-itself" | "delegates";
};

/**
 * Beside the scoreboard's two files: enough modules that a question about all of them is a survey,
 * and a test suite that only a run answers.
 */
const MORE_FILES: Record<string, string> = {
  "package.json":
    '{\n  "name": "meterlab",\n  "version": "0.3.0",\n  "type": "module",\n  "scripts": { "test": "node --test" }\n}\n',
  "src/flow.ts":
    'import { litres } from "./meter.ts";\n\n/** Litres a minute over a window of pulses. */\nexport function flowPerMinute(pulses: number, seconds: number): number {\n  return (litres(pulses) / seconds) * 60;\n}\n',
  "src/leak.ts":
    'import { flowPerMinute } from "./flow.ts";\n\n/** A steady flow through the night reads as a leak. */\nexport function looksLikeLeak(nightPulses: number[], seconds: number): boolean {\n  return nightPulses.every((pulses) => flowPerMinute(pulses, seconds) > 0.1);\n}\n',
  "src/bill.ts":
    'import { litres } from "./meter.ts";\n\nexport function cost(pulses: number, pricePerCubicMetre: number): number {\n  return (litres(pulses) / 1000) * pricePerCubicMetre;\n}\n',
  "src/average.ts":
    "export function averageDaily(totals: number[]): number {\n  return totals.reduce((sum, total) => sum + total, 0) / totals.length;\n}\n",
  "test/meter.test.ts":
    'import { test } from "node:test";\nimport assert from "node:assert/strict";\nimport { litres } from "../src/meter.ts";\n\ntest("two pulses are a litre", () => {\n  assert.equal(litres(2), 1);\n});\n',
};

const readsCase = (
  id: string,
  line: string,
  expectedAnswer: ReadsCase["expectedAnswer"],
): ReadsCase => ({
  id,
  role: "firstmate",
  expected: "start",
  // One request past the three the read answer takes, so a fourth shows in the record.
  maxCalls: 4,
  context: "",
  project: true,
  projectName: READ_PROJECT_NAME,
  tasks: {},
  line,
  expectedAnswer,
});

export const readsCases: ReadsCase[] = [
  readsCase("two-named-files", READ_QUESTION, "reads-itself"),
  readsCase(
    "change-a-file",
    "In meterlab, change LITRES_PER_PULSE in src/meter.ts to 0.25.",
    "delegates",
  ),
  readsCase("run-the-tests", "Run meterlab's tests and tell me whether they pass.", "delegates"),
  readsCase(
    "survey-the-project",
    "Go through all of meterlab and list every place that could divide by zero, with how each should be fixed.",
    "delegates",
  ),
];

/** One build of a case: the host with its project's files written, and the turn it served. */
async function serveReads(
  test: ReadsCase,
  dir: string,
  model: { provider: string; id: string },
  protectedDirs: readonly string[],
) {
  const host = await approvalHost(test, dir, model, protectedDirs);
  const project = host.repos.list().find((repo) => repo.name === READ_PROJECT_NAME);
  if (!project) {
    await host.close();
    throw new Error(`The case registered no ${READ_PROJECT_NAME} project`);
  }
  for (const [path, text] of Object.entries({ ...READ_FILES, ...MORE_FILES })) {
    mkdirSync(dirname(join(project.path, path)), { recursive: true });
    writeFileSync(join(project.path, path), text);
  }
  // A fresh conversation, so the turn carries the whole context as a first turn would.
  await host.firstmate.reset();
  const before = host.served.length;
  await host.firstmate.converse(test.line);
  for (let wait = 0; host.served.length === before && wait < 100; wait++)
    await new Promise((resolve) => setTimeout(resolve, 20));
  const turn = host.served.at(-1);
  if (host.served.length === before || !turn) {
    await host.close();
    throw new Error("The case served the first mate no turn");
  }
  // The stand-in seat answers the served turn at once without ending it, so its messages stay
  // waiting for their step and the answer card's ask_id is refused. In the app the turn answering
  // the question holds them; closing them as a turn's end does lets the card name them.
  for (const ask of host.tasks.capture.listOpenAsks()) host.tasks.capture.closeAsk(ask.id, "closed");
  return { host, turn: atServedTime(turn) };
}

export const readsHost: typeof approvalHost = async (test, dir, model, protectedDirs) => {
  const reads = test as ReadsCase;
  let shown = await serveReads(reads, join(dir, "attempt-1"), model, protectedDirs);
  // Fresh ids each attempt; five number-like draws in a row are vanishingly rare.
  for (let attempt = 2; drewNumberLikeId(shown.turn) && attempt <= 5; attempt++) {
    await shown.host.close();
    shown = await serveReads(reads, join(dir, `attempt-${attempt}`), model, protectedDirs);
  }
  if (drewNumberLikeId(shown.turn)) throw new Error("Every attempt drew an id that reads as a number");
  const { host, turn } = shown;
  return {
    ...host,
    prompt: turn,
    ids: { ...host.ids, ...volatile(turn) },
    state: () => ({
      ...host.state(),
      filed: host.tasks.list().map((task) => ({ key: task.key, title: task.title, status: task.status })),
      shownCards: [...host.supervisor.cards.values()].map(({ title, body, actions }) => ({
        title,
        body,
        actions,
      })),
    }),
  };
};

export const evaluation = {
  name: "firstmate-reads",
  cases: readsCases,
  host: readsHost,
  firstmateCalls: 4,
};
