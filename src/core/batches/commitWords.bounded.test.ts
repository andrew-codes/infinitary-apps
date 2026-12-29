import { type BatchChange, repairTrialOf } from "@shared/batches";
import { describe, expect, it, vi } from "vitest";
import { failed, passed, REPO, running, setup } from "../../../tests/helpers/batchesHarness";

// Intent: the outside request #1080 and the captain's approved plan for it (INF-19800): a batch
// ran every check again when only a story's title changed, though no commit in it read
// differently (docs/forge.md, "Batches of your own"). The rules, one sentence each:
//
// 1. A story revised at the version its batch carries gives the batch a new version exactly when
//    that change's commit message, its subject or its body, would read differently.
// 2. Whether or not it does, the batch's pull request and its record show the newest title.
//
// Bounded check: every place a change can be carried, below, with every form its words can take
// before the revision (the commit's subject unset, the title's own, or another) and after it (the
// title old or new; the subject unset, the old title, the new title or another; the body old or
// new), run on the real `Batches` over its stand-in host (`batchesHarness.ts`).

const PLACES = [
  "a batch whose checks run",
  "a held batch",
  "a held batch with an early run",
  "the fix an early run carries",
  "a push that is cut",
  "the line behind an open batch",
] as const;
type Place = (typeof PLACES)[number];

const TITLE = "fix(parser): read dates with a time zone";
const NEW_TITLE = "Dates keep their time zone";
const OTHER_SUBJECT = "APP-42 Read zoned dates";
const BODY = "- Dates with a time zone are read as written.";
const NEW_BODY = "- Dates keep the offset they were written with.";

type Words = { title: string; squashSubject?: string; body: string };
const worded = (title: string, subject: string | undefined, body: string): Words => ({
  title,
  ...(subject === undefined ? {} : { squashSubject: subject }),
  body,
});
const BEFORE = [undefined, TITLE, OTHER_SUBJECT].map((subject) => worded(TITLE, subject, BODY));
const AFTER = [TITLE, NEW_TITLE].flatMap((title) =>
  [undefined, TITLE, NEW_TITLE, OTHER_SUBJECT].flatMap((subject) =>
    [BODY, NEW_BODY].map((body) => worded(title, subject, body)),
  ),
);
/** The message git keeps for a commit with these words, as its author reads it. */
const message = ({ title, squashSubject, body }: Words) => `${squashSubject ?? title}\n\n${body}`;

const CHANGE = {
  taskId: "t-parser",
  branch: "fm/task-parser",
  head: "5f0c2a9e41b7d3c8a6e2f9b0d4c1a7e3b8f6d2c0",
};
const EXPORT: BatchChange = {
  taskId: "t-export",
  branch: "fm/task-export",
  head: "a1b2c3d4e5f60718293a4b5c6d7e8f9012345678",
  title: "feat(export): add a CSV export",
  body: "- A report exports as CSV.",
  at: 2_000,
};
const FIX: BatchChange = {
  taskId: "t-fix",
  branch: "fm/task-fix",
  head: "3c2b1a0918f7e6d5c4b3a2918070f6e5d4c3b2a1",
  title: "fix(export): read dates through the parser's new form",
  body: "- The export reads dates as the parser now writes them.",
  at: 7_000,
};

type Home = ReturnType<typeof setup>;

async function startEarlyRun(home: Home, { at: _at, ...fix }: BatchChange) {
  home.builtOn.set(fix.head, home.open().head);
  await home.batches.declareFix(REPO, fix.taskId, fix.head);
  await home.batches.revise(REPO, fix);
  await home.pass();
  home.host.report([passed("build"), running("unit-tests")]);
}

/** The change carried at `place` under `words`, with the version whose checks it would restart. */
async function carried(place: Place, words: Words): Promise<Home> {
  const home = setup();
  const change: BatchChange = { ...CHANGE, ...words, at: 1_000 };
  if (place === "a push that is cut") {
    home.cutPushes("lost", "lost", "lost");
    await home.approve(change);
    await home.pass();
    return home;
  }
  // Both approvals are asked before the pass the first one starts, so one batch takes both.
  const approved = [EXPORT];
  if (place !== "the fix an early run carries" && place !== "the line behind an open batch")
    approved.push(change);
  await Promise.all(approved.map((each) => home.approve(each)));
  await home.pass();
  if (home.members().length !== approved.length) throw new Error(`no such batch for ${place}`);
  if (place === "the line behind an open batch") await home.approve(change);
  if (place === "a batch whose checks run" || place === "the line behind an open batch")
    return home;
  home.host.report([passed("build"), failed("unit-tests")]);
  await home.pass();
  if (place === "a held batch with an early run") await startEarlyRun(home, FIX);
  if (place === "the fix an early run carries") await startEarlyRun(home, change);
  return home;
}

/** The version whose checks run, or ran, for what the batch carries. */
function version(home: Home): string | undefined {
  const { open, pushing } = home.record();
  return repairTrialOf(home.record())?.head ?? open?.head ?? pushing?.head;
}

describe("a story revised where a batch carries its change (bounded check)", () => {
  it.each(PLACES)(
    "gives %s a new version exactly when the commit message changed, and shows the newest title",
    async (place) => {
      // Each cut push is logged, 48 times over.
      vi.spyOn(console, "warn").mockImplementation(() => {});
      const wrong: string[] = [];
      let kept = 0;
      let restarted = 0;
      for (const before of BEFORE)
        for (const after of AFTER) {
          const home = await carried(place, before);
          const was = version(home);
          if (!was) throw new Error(`nothing is carried for ${place}`);
          await home.batches.revise(REPO, { ...CHANGE, ...after });
          await home.pass();
          await home.pass();

          const inLine = place === "the line behind an open batch";
          const restarts = !inLine && message(before) !== message(after);
          if (restarts) restarted += 1;
          else kept += 1;
          const record = home.record();
          const entry = [
            ...(inLine ? record.line : []),
            ...(repairTrialOf(record)?.members ?? []),
            ...(record.open?.members ?? []),
          ].find(({ taskId }) => taskId === CHANGE.taskId);
          const pull = home.host.pulls.get(31);
          const faults = [
            (version(home) !== was) !== restarts && "its version",
            (!entry || message(entry) !== message(after)) && "its commit message",
            entry?.title !== after.title && "the title on record",
            !inLine &&
              !`${pull?.title}\n${pull?.body}`.includes(after.title) &&
              "the title on its pull request",
          ].filter(Boolean);
          if (faults.length)
            wrong.push(`${JSON.stringify({ before, after })}: ${faults.join(", ")}`);
        }
      expect(wrong).toEqual([]);
      expect(kept + restarted).toBe(48);
      expect(kept).toBeGreaterThan(0);
    },
  );
});
