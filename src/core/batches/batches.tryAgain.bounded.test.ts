import { type BatchChange, mergeWait } from "@shared/batches";
import { afterEach, describe, expect, it, vi } from "vitest";
import { passed, REPO, setup } from "../../../tests/helpers/batchesHarness";
import { freshDatabase } from "../../../tests/helpers/database";

// Intent: the defect INF-17296 found on main. Try again on a paused project whose merge still
// runs combines only its own batch's changes and leaves the rest of the line waiting
// (docs/forge.md, "A project's record has one writer at a time"). With that line out of the saved
// record meanwhile, a story confirmed for one of its changes is skipped as one the record names
// nowhere, and the words, or the version, the story replaced stay in line. The rules, one
// sentence each:
//
// 1. Once every turn has ended, the batch carries a change exactly as its events in the order
//    they were asked say: at the version approved last, in the words confirmed last for that
//    version, and not at all once a newer version was confirmed or its approval ended after that.
// 2. A story confirmed for a change with no approval asked or ended yet is answered while Try
//    again is still running.
// 3. A change waiting in line when Try again began reads as waiting for as long as it runs.
//
// Bounded check: every sequence of `BOUND` events below from each start, run on the real
// `Batches` over its stand-in host (`batchesHarness.ts`), whose slow answers keep Try again
// running until the sequence lets one through. `batches.offers.bounded.test.ts` owns the same
// events behind a pass.

// Running each migration again took nearly all of a case's time, so each case's own connection
// opens from one migrated image.
const opened: ReturnType<typeof freshDatabase>[] = [];
afterEach(() => {
  vi.restoreAllMocks();
  for (const db of opened.splice(0)) db.close();
});

const PARSER: BatchChange = {
  taskId: "t-parser",
  branch: "inf/parser-dates",
  head: "5f0c2a9e41b7d3c8a6e2f9b0d4c1a7e3b8f6d2c0",
  title: "fix(parser): read dates with a time zone",
  body: "- Dates with a time zone are read as written.",
  at: 1_000,
};
/** The change whose story its crewmate confirms, as first confirmed. */
const LEGEND: BatchChange = {
  taskId: "t-legend",
  branch: "inf/chart-legend",
  head: "0f9e8d7c6b5a49382716f5e4d3c2b1a009182736",
  title: "fix(chart): keep the legend inside the chart",
  body: "- The legend no longer overlaps the bars.",
  at: 3_000,
};
const NEXT_HEADS = [
  "3c2b1a0918f7e6d5c4b3a2918070f6e5d4c3b2a1",
  "b8e1f04a7c2d9e5b3f6a0c8d1e4b7a2f5c9d0e3b",
  "d4a7c0e3f6b9128574a1d8c5e2f0b3967a4c1d8e",
];

const EVENTS = [
  "the captain approves it",
  "its story is reworded",
  "its next version's story is confirmed",
  "its approval ends",
  "a pass is asked for",
  "the host answers",
] as const;
type Event = (typeof EVENTS)[number];
const BOUND = 3;

const STARTS = ["waiting in line", "never approved"] as const;
type Start = (typeof STARTS)[number];

/** Lets every turn and read already able to go on reach its next wait. */
const settle = () => new Promise<void>((resolve) => setImmediate(resolve));

/** A host whose pull request reads and openings each wait for `answer`, once `slow` is called. */
function slowHost(home: ReturnType<typeof setup>) {
  let holding = false;
  const waiting: (() => void)[] = [];
  const held = <Args extends unknown[], Answer>(call: (...args: Args) => Promise<Answer>) => {
    return async (...args: Args): Promise<Answer> => {
      if (holding) await new Promise<void>((resolve) => waiting.push(resolve));
      return call(...args);
    };
  };
  const { pull, openChange } = home.forge;
  if (!pull) throw new Error("the stand-in host reads pull requests");
  home.forge.pull = held(pull.bind(home.forge));
  home.forge.openChange = held(openChange.bind(home.forge));
  return {
    slow: () => {
      holding = true;
    },
    waits: () => waiting.length > 0,
    answer: () => waiting.shift()?.(),
    async answerAll() {
      holding = false;
      while (waiting.length) {
        waiting.shift()?.();
        await settle();
      }
    },
  };
}

/** Try again on a paused project, running: the host is slow to open its new pull request. */
async function begin(start: Start) {
  const db = freshDatabase();
  opened.push(db);
  const home = setup(undefined, { db });
  const host = slowHost(home);
  home.host.noVersion = true;
  void home.approve(PARSER);
  await home.pass();
  home.host.report([passed("build")]);
  home.host.ready("clean");
  home.host.unconfirmNext = { task: "31/merge-1" };
  await home.pass();
  await home.pass();
  if (!mergeWait(home.open())) throw new Error("the merge does not wait");
  if (start === "waiting in line") await home.approve(LEGEND);
  await home.batches.control(REPO, { control: "pause" });
  const { head } = home.open();
  const { openChange } = home.forge;
  home.forge.openChange = async (input) => {
    host.slow();
    home.forge.openChange = openChange;
    return openChange(input);
  };
  let trying = true;
  const asked: Promise<unknown>[] = [
    home.batches.answer(REPO, { action: "try-again", head }).then(() => {
      trying = false;
    }),
  ];
  for (let hop = 0; hop < 5 && !host.waits(); hop++) await settle();
  if (!host.waits()) throw new Error(`${start}: Try again is not running`);
  return { home, host, asked, trying: () => trying };
}

async function play(start: Start, sequence: readonly Event[]): Promise<string[]> {
  const broken: string[] = [];
  const { home, host, asked, trying } = await begin(start);
  let story = LEGEND;
  let revisions = 0;
  let untouched = start === "never approved";
  /** What the batch carries of the change once every event asked so far has had its turn. */
  let carried: Pick<BatchChange, "head" | "body"> | undefined = untouched ? undefined : LEGEND;

  const confirm = async (next: Partial<BatchChange>) => {
    revisions += 1;
    story = { ...story, ...next, body: `- The legend stays inside the chart, told ${revisions}.` };
    const { taskId, branch, head, title, body } = story;
    let answered = false;
    asked.push(
      home.batches.revise(REPO, { taskId, branch, head, title, body }).then(() => {
        answered = true;
      }),
    );
    await settle();
    if (untouched && !answered) broken.push(`rule 2: ${sequence.join(" / ")}`);
  };

  const listed = (when: string) => {
    if (start !== "waiting in line" || !trying()) return;
    if (home.batches.status(REPO, LEGEND.taskId, LEGEND.head)?.kind !== "waiting")
      broken.push(`rule 3: ${sequence.join(" / ")}: ${when}`);
  };

  listed("at the start");
  for (const event of sequence) {
    if (event === "the captain approves it") {
      asked.push(home.approve({ ...story, at: LEGEND.at + revisions }));
      untouched = false;
      carried = story;
    }
    if (event === "its story is reworded") {
      await confirm({});
      if (carried) carried = story;
    }
    if (event === "its next version's story is confirmed") {
      await confirm({ head: NEXT_HEADS[revisions] as string });
      carried = undefined;
    }
    if (event === "its approval ends") {
      home.approvals.delete(LEGEND.taskId);
      asked.push(home.batches.withdraw(REPO, LEGEND.taskId));
      untouched = false;
      carried = undefined;
    }
    if (event === "a pass is asked for") asked.push(home.pass());
    if (event === "the host answers") host.answer();
    await settle();
    listed(`after ${event}`);
  }

  await host.answerAll();
  await Promise.all(asked);
  await home.pass();
  const record = home.record();
  const holds = [...record.line, ...(record.open?.members ?? [])]
    .filter((entry) => entry.taskId === LEGEND.taskId)
    .map(({ head, body }) => ({ head, body }));
  const expected = carried ? [{ head: carried.head, body: carried.body }] : [];
  if (JSON.stringify(holds) !== JSON.stringify(expected))
    broken.push(`rule 1: ${sequence.join(" / ")}`);
  return broken;
}

function* sequences(length: number): Generator<Event[]> {
  if (length === 0) {
    yield [];
    return;
  }
  for (const rest of sequences(length - 1)) for (const event of EVENTS) yield [...rest, event];
}

describe("a story confirmed while Try again runs on a paused project (bounded check)", () => {
  it.each(STARTS)(
    "keeps the batch as its events were asked, and waits only for a cause: a change %s",
    async (start) => {
      vi.spyOn(console, "warn").mockImplementation(() => {});
      const broken: string[] = [];
      let cases = 0;
      for (const sequence of sequences(BOUND)) {
        cases++;
        broken.push(...(await play(start, sequence)));
      }
      expect(cases).toBe(216);
      expect(broken).toEqual([]);
    },
    60_000,
  );
});
