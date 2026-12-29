import * as fs from "node:fs";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { PlacedEventRecord } from "@shared/work";
import { describe, expect, it } from "vitest";
import { type FakeSession, fakeSessionFactory } from "../../../tests/helpers/fakeSession";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { steppedOutbox } from "../../../tests/helpers/steppedOutbox";
import { PlacedTasks } from "./placedTasks";
import { SessionHost } from "./sessionHost";

/**
 * Formal verification, bounded check (INF-17334; docs/helper.md, "That
 * computer restarts": a turn a restart cut off ends as interrupted). The
 * work on a computer can be killed between any two of its writes, and the
 * run that starts next from what is on disk keeps two rules:
 *
 * 1. each turn whose start is on disk or known to the home ends exactly
 *    once: as it ended, when that end is on disk, and otherwise as
 *    interrupted, with the failure it met;
 * 2. a new prompt's turn takes a number no earlier turn had.
 *
 * Every order of up to `BOUND` steps runs on the real SessionHost,
 * PlacedTasks and outbox writer code. A step is something the crewmate's
 * turn does, or the writer's thread taking the next messages sent to it and
 * writing once, with the home answering what it is then sent. The kill comes
 * after each step and after each file operation inside a write. Bounded
 * rather than a spec check: the hard cases are where a write is cut, and
 * the shipped writer itself runs every one of them here. Five steps are the
 * fewest that reach a trim whose state is not saved yet. Not reached: a
 * power loss, which can bring back an older `state.json` than the last one
 * written, an order the home sends again, more than one task, and a second
 * kill.
 */
const BOUND = 5;
const TASK = "task-ends";
const FAILURE = "Claude Code could not complete the provider request.";

type Act = "prompt" | "finish" | "fail" | "job";
/** An act of the crewmate's turn, or a write once the thread took that many more messages. */
type Step = Act | number;

const settle = () => new Promise((resolve) => setImmediate(resolve));

const spec = {
  binding: { backend: "claude" },
  thinking: { level: "off" },
  tools: [],
  appCommandTool: true,
  instructions: "Fix the footer.",
};

/** The real file system without its syncs, which a killed process's writes outlive. */
const unsynced = { ...fs, fsyncSync: () => {} } as typeof fs;

/**
 * A run's task folders. The home sends no order again here, so none is
 * written: their log's sync is most of this check's time on a Mac.
 */
const foldersIn = (dir: string, writer: ReturnType<typeof steppedOutbox>) =>
  Object.assign(new PlacedTasks(dir, undefined, writer.factory), { applied: () => {} });

function hostOver(
  tasks: PlacedTasks,
  ask: ConstructorParameters<typeof SessionHost>[0]["ask"],
  killed?: true,
) {
  const factory = fakeSessionFactory("claude");
  const host = new SessionHost({
    tasks,
    ask,
    factories: { claude: factory },
    bind: async () => ({ backend: "claude", accountId: "test-account" }),
    log: () => {},
    ...(killed ? { lastRunEndedUnexpectedly: true } : {}),
  });
  return { host, factory };
}

/** The stepped writer, answering an order that waits for its events without a step of its own. */
function pumping(writer: ReturnType<typeof steppedOutbox>) {
  return async <T>(asked: Promise<T>): Promise<T> => {
    let done = false;
    const answered = asked.finally(() => {
      done = true;
    });
    answered.catch(() => {});
    while (!done) {
      writer.arrive();
      while (writer.waiting()) writer.write();
      writer.hearAll();
      await settle();
    }
    return answered;
  };
}

type Kill = { files: string; received: PlacedEventRecord[]; after: string };

/** Runs one order of steps; answers what could come next, and what each kill in its last step leaves. */
async function run(steps: readonly Step[]): Promise<{ next: Step[]; kills: Kill[] }> {
  const dir = scratchDir("infinitary-turn-ends-");
  const root = join(dir, "tasks", TASK);
  const received = new Map<number, PlacedEventRecord>();
  let kept = 0;
  let kills: Kill[] = [];
  let at = "";
  const kill = (after: string) => {
    const files: Record<string, string> = {};
    for (const name of ["state.json", "outbox.jsonl"])
      if (existsSync(join(root, name))) files[name] = readFileSync(join(root, name), "utf8");
    kills.push({ files: JSON.stringify(files), received: [...received.values()], after });
  };
  const io = {
    ...unsynced,
    writeFileSync: (...args: Parameters<typeof fs.writeFileSync>) => {
      fs.writeFileSync(...args);
      kill(`${at}, once its bytes are written`);
    },
    renameSync: (...args: Parameters<typeof fs.renameSync>) => {
      fs.renameSync(...args);
      kill(`${at}, once ${String(args[1]).split("/").at(-1)} is in place`);
    },
  } as typeof fs;
  const writer = steppedOutbox(io, { holdArrivals: true });
  const tasks = foldersIn(dir, writer);
  const { host, factory } = hostOver(tasks, async (channel, args) => {
    if (channel !== "inf:work:events") throw new Error(`${channel} is not asked here.`);
    const [{ events }] = args as [{ events: PlacedEventRecord[] }];
    for (const record of events) {
      if (received.has(record.seq)) continue;
      received.set(record.seq, record);
      if (record.event.type === "turn_ended") kept = record.seq;
    }
    return { through: Math.max(0, ...received.keys()), kept };
  });
  const pump = pumping(writer);
  await pump(host.answer("inf:session:open", [{ orderId: "open", task: TASK, spec }]));
  const session = factory.sessions[0] as FakeSession;
  let turns = 0;
  let jobs = 0;
  // The turn met its failure and has not ended with it yet.
  let failed = false;
  for (const [index, step] of steps.entries()) {
    if (index === steps.length - 1) kills = [];
    at = `after ${steps.slice(0, index).join(", ") || "opening"}, in ${step}`;
    if (step === "prompt") {
      turns += 1;
      // Its answer waits for the writer, which the later steps drive.
      host
        .answer("inf:session:prompt", [{ orderId: `rows:${turns}`, task: TASK, text: "Go." }])
        .catch(() => {});
    } else if (step === "finish") {
      if (failed) session.rejectPrompt(FAILURE);
      else session.settle();
      failed = false;
    } else if (step === "fail") {
      failed = true;
      session.emit({ type: "turn_failed", taskId: TASK, error: FAILURE });
    } else if (step === "job") {
      jobs += 1;
      session.emit({ type: "background_work_changed", count: jobs, tasks: [] });
    } else {
      writer.arrive(step);
      writer.write();
      writer.hearAll();
    }
    await settle();
    await settle();
    kill(`${at}, once it is done`);
  }
  const next: Step[] = [];
  if (session.isStreaming()) next.push("finish", ...(failed ? [] : (["fail"] as const)));
  else if (turns < 2 && session.prompts.length === turns) next.push("prompt");
  if (jobs < 1) next.push("job");
  for (let taken = writer.waiting() ? 0 : 1; taken <= writer.unarrived(); taken++) next.push(taken);
  // Never closed: a kill gives the run no stop, and its folder is read no more.
  return { next, kills };
}

/** The next run over what a kill left; answers the rule it broke, if one. */
async function restart(kill: Kill): Promise<string | undefined> {
  const dir = scratchDir("infinitary-turn-ends-next-");
  const root = join(dir, "tasks", TASK);
  mkdirSync(root, { recursive: true });
  const files = JSON.parse(kill.files) as Record<string, string>;
  for (const [name, text] of Object.entries(files)) writeFileSync(join(root, name), text);
  const known = new Map(kill.received.map((record) => [record.seq, record]));
  for (const line of (files["outbox.jsonl"] ?? "").split("\n")) {
    if (!line.endsWith("}")) continue;
    const record = JSON.parse(line) as Partial<PlacedEventRecord>;
    // The state a trim's rewrite carries is no event.
    if (record.seq !== undefined && !known.has(record.seq))
      known.set(record.seq, record as PlacedEventRecord);
  }
  const before = [...known.values()];
  const writer = steppedOutbox(unsynced);
  const tasks = foldersIn(dir, writer);
  const heard = new Map(kill.received.map((record) => [record.seq, record]));
  const { host } = hostOver(
    tasks,
    async (_channel, args) => {
      const [{ events }] = args as [{ events: PlacedEventRecord[] }];
      for (const record of events) if (!heard.has(record.seq)) heard.set(record.seq, record);
      return { through: Math.max(0, ...heard.keys()), kept: 0 };
    },
    true,
  );
  host.reached();
  const pump = pumping(writer);
  await pump(host.answer("inf:session:roster", []));
  const ends = (records: Iterable<PlacedEventRecord>, turn: number) =>
    [...records].flatMap(({ event }) =>
      event.type === "turn_ended" && event.turn === turn ? [event] : [],
    );
  const started = before.flatMap(({ seq, event }) =>
    event.type === "turn_started" ? [{ seq, turn: event.turn }] : [],
  );
  for (const { seq: from, turn } of started) {
    const was = ends(before, turn);
    const now = ends(heard.values(), turn);
    const said = now.map((end) => end.outcome).join(" then ") || "never";
    const want = was[0]?.outcome ?? "interrupted";
    if (said !== want) return `${kill.after}: turn ${turn} ends ${said}, not ${want}`;
    const next = started.find(({ seq }) => seq > from)?.seq ?? Number.POSITIVE_INFINITY;
    const failed = before.some(
      ({ seq, event }) => event.type === "turn_failed" && seq > from && seq < next,
    );
    if (failed && now[0]?.failure?.error !== FAILURE)
      return `${kill.after}: turn ${turn} ends without the failure it met`;
  }
  await pump(host.answer("inf:session:open", [{ orderId: "open:2", task: TASK, spec }]));
  const { turn } = (await pump(
    host.answer("inf:session:prompt", [{ orderId: "rows:next", task: TASK, text: "Go on." }]),
  )) as { turn: number };
  if (started.some((earlier) => earlier.turn === turn))
    return `${kill.after}: a new prompt is numbered ${turn}, as an earlier one`;
  return undefined;
}

describe("the run that starts after a kill between any two writes", () => {
  it(`ends each turn once and numbers the next anew, in every order up to ${BOUND} steps`, async () => {
    const broken: string[] = [];
    const checked = new Set<string>();
    const frontier: Step[][] = [[]];
    for (let steps = frontier.pop(); steps; steps = frontier.pop()) {
      const { next, kills } = await run(steps);
      for (const kill of kills) {
        const known = JSON.stringify([kill.files, kill.received]).replace(/"at":\d+/g, '"at":0');
        if (checked.has(known)) continue;
        checked.add(known);
        const broke = await restart(kill);
        if (broke) broken.push(broke);
      }
      if (steps.length < BOUND) for (const step of next) frontier.push([...steps, step]);
    }
    expect(broken.slice(0, 5)).toEqual([]);
    // The kills it reaches, so a run that stops short of them cannot pass.
    expect(checked.size).toBeGreaterThan(1_000);
  }, 120_000);
});
