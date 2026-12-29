import * as fs from "node:fs";
import { join } from "node:path";
import { GOOGLE_DATA_KEPT } from "@shared/integrations";
import { fencedAnswer, GOOGLE_DATA_FENCE } from "@shared/outsideData";
import { outsideDataDeletedNote } from "@shared/savedOutsideData";
import type { PlacedEventRecord } from "@shared/work";
import { expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { steppedOutbox } from "../../../tests/helpers/steppedOutbox";
import { dueRule } from "../integrations";
import { scrubValue } from "../storage/outsideDataScrub";
import { PlacedTasks } from "./placedTasks";

/**
 * Formal verification, bounded check (INF-17915: "a writer on its own thread
 * appends and trims it ... Go through that owner, or events could be lost").
 * While words from outside are replaced in a task's outbox, whatever else is
 * asked of it and whichever write fails:
 *
 * 1. no event is lost, repeated, moved or brought back, and nothing in it
 *    changes but the due words;
 * 2. once a replacement answers that it finished, no event kept before it was
 *    asked holds a due word on disk;
 * 3. one whose write failed is written once the disk takes writes again, so
 *    no event on disk when it was asked holds a due word then.
 *
 * Every order of `BOUND` steps runs on the real PlacedTasks and writer code
 * over real files. A step keeps an event, lets go of what the home kept,
 * asks for a replacement, or lets the thread write once: whole, or failing at
 * one of its file operations. Not reached: a power loss, a thread that stops
 * on its own, and more than one task.
 */
const BOUND = 5;
const TASK = "task-words";
const READ = Date.UTC(2026, 9, 28, 17, 30);
const NOTE = outsideDataDeletedNote(GOOGLE_DATA_KEPT.what);
const RULE = dueRule([{ label: GOOGLE_DATA_FENCE, until: READ, note: NOTE }]);

type Step = "keep" | "let go" | "replace" | "write" | (typeof FAULTS)[number];
/** The file operations a write fails at: an event's bytes or their sync, and a rewrite's bytes or its rename. */
const FAULTS = ["fail append", "fail append sync", "fail rewrite", "fail rename"] as const;

/** What a steer no turn read leaves, with a field only a newer build knows. */
const steer = (seq: number, words: string) =>
  ({
    seq,
    at: READ,
    event: {
      type: "turn_ended",
      turn: seq,
      outcome: "completed",
      undelivered: [`Mail ${seq}:\n${words}\nAnswer it.`],
      laterField: seq,
    },
  }) as unknown as PlacedEventRecord;
const MAIL = fencedAnswer('{"subject":"Invoice 2214"}', {
  label: GOOGLE_DATA_FENCE,
  value: "8c70499a67b71008",
  at: READ,
});

const settle = () => new Promise((resolve) => setImmediate(resolve));

/** Runs one order of steps and what is left to write after it; false when its last step had nothing to do. */
async function run(steps: readonly Step[]): Promise<boolean> {
  const dir = scratchDir("infinitary-outbox-words-");
  const file = join(dir, "tasks", TASK, "outbox.jsonl");
  let fault: Step | undefined;
  const failAt = (step: Step) => {
    if (fault !== step) return;
    fault = undefined;
    throw Object.assign(new Error("ENOSPC: no space left on device"), { code: "ENOSPC" });
  };
  const rewriting = new Set<number>();
  const io = {
    ...fs,
    openSync: (...args: Parameters<typeof fs.openSync>) => {
      const fd = fs.openSync(...args);
      if (args[1] === "w") rewriting.add(fd);
      else rewriting.delete(fd);
      return fd;
    },
    writeFileSync: (...args: Parameters<typeof fs.writeFileSync>) => {
      fs.writeFileSync(...args);
      failAt(rewriting.has(args[0] as number) ? "fail rewrite" : "fail append");
    },
    fsyncSync: (fd: number) => {
      if (!rewriting.has(fd)) failAt("fail append sync");
    },
    renameSync: (...args: Parameters<typeof fs.renameSync>) => {
      failAt("fail rename");
      fs.renameSync(...args);
    },
  } as typeof fs;
  const writer = steppedOutbox(io);
  const tasks = new PlacedTasks(dir, undefined, writer.factory);
  let synced = 0;
  tasks.listenToOutboxes({
    synced: (_task, through) => {
      synced = through;
    },
    failed: () => {},
  });

  let newest = 0;
  let kept = 0;
  /** The newest event number asked for before a replacement that finished. */
  let clean = 0;
  /** The newest event number on disk when a replacement was asked, finished or not. */
  let owed = 0;
  const onDisk = () =>
    (fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "")
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line) as PlacedEventRecord);
  const check = (ended: boolean) => {
    const events = onDisk();
    const seqs = events.map(({ seq }) => seq);
    expect(seqs).toEqual([...new Set(seqs)].sort((a, b) => a - b));
    for (let seq = kept + 1; seq <= synced; seq++) expect(seqs).toContain(seq);
    for (const event of events)
      expect([
        steer(event.seq, NOTE),
        ...(event.seq > (ended ? Math.max(clean, owed) : clean) ? [steer(event.seq, MAIL)] : []),
      ]).toContainEqual(event);
    if (!ended) return;
    // The newest event stays even once the home has it, until a later one is let go of, so its number is never given again.
    expect(seqs.filter((seq) => seq !== kept)).toEqual(
      Array.from({ length: newest - kept }, (_, index) => kept + index + 1),
    );
    if (newest > 0) expect(seqs).toContain(newest);
  };
  const replace = async () => {
    const before = newest;
    owed = Math.max(owed, ...onDisk().map(({ seq }) => seq));
    const { finished } = await tasks.replaceInEvents(TASK, (value, at) =>
      scrubValue(value, RULE, at),
    );
    if (finished) clean = Math.max(clean, before);
  };
  const replacing: Promise<void>[] = [];
  const write = async () => {
    writer.write();
    writer.hearAll();
    await settle();
  };
  for (const step of steps) {
    if (step === "keep") {
      newest += 1;
      tasks.keepEvents(TASK, [steer(newest, MAIL)]);
    } else if (step === "let go") {
      kept = synced;
      tasks.trim(TASK, kept);
    } else if (step === "replace") replacing.push(replace());
    else {
      if (!writer.waiting()) return false;
      fault = step === "write" ? undefined : step;
      await write();
      // This write did no such file operation, so it is the whole write again.
      if (fault) return false;
    }
    await settle();
    check(false);
  }
  // Everything asked is written, a replacement's own order included, which it asks once it has read the file.
  const finish = async (asked: Promise<unknown>) => {
    let done = false;
    void asked.finally(() => {
      done = true;
    });
    while (!done || writer.waiting()) await write();
  };
  await finish(Promise.all(replacing));
  check(true);
  await finish(replace());
  expect(clean).toBe(newest);
  check(true);
  return true;
}

const count = (steps: readonly Step[], step: Step) => steps.filter((each) => each === step).length;

/** What may come after these steps: at most three events, two let go and two replacements. */
const after = (steps: readonly Step[]): Step[] => [
  ...(count(steps, "keep") < 3 ? (["keep"] as const) : []),
  ...(count(steps, "let go") < 2 ? (["let go"] as const) : []),
  ...(count(steps, "replace") < 2 ? (["replace"] as const) : []),
  "write",
  ...FAULTS,
];

it(`keeps every event once and in order while its due words are replaced, over every order of ${BOUND} steps`, async () => {
  let orders: Step[][] = [["keep"]];
  for (let length = 1; length <= BOUND; length++) {
    const longer: Step[][] = [];
    for (const steps of orders) {
      const did = await run(steps).catch((error: unknown) => {
        throw new Error(`after ${steps.join(", ")}`, { cause: error });
      });
      if (!did) continue;
      longer.push(...after(steps).map((step) => [...steps, step]));
    }
    orders = longer;
  }
}, 120_000);
