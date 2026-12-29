import { type BatchChange, repairTrialOf } from "@shared/batches";
import { describe, expect, it, vi } from "vitest";
import { failed, passed, REPO, running, setup } from "../../../tests/helpers/batchesHarness";
import { freshDatabase } from "../../../tests/helpers/database";
import { ForgeError } from "../forge";
import { BATCH_WORDS } from "./batches";

// Intent: a bug being fixed: a repair confirmed its fix's story, a long pass kept its declaration
// out of the record until later, and the batch then ran nothing with the fix and said nothing
// (docs/forge.md, "A held batch"). The rule, in one sentence:
//
// Whichever comes last, the confirmed story of a held batch's fix or its declaration, the batch
// runs its own checks with that fix exactly once, or the fix's crewmate hears why it does not.
//
// Bounded check: every order of the two and of up to two of the events named below, each step
// awaited with a pass after it or all of them asked at once, for each kind of fix, run on the real
// Batches over its stand-in host (`batchesHarness.ts`).

const PARSER: BatchChange = {
  taskId: "t-parser",
  branch: "fm/task-parser",
  head: "5f0c2a9e41b7d3c8a6e2f9b0d4c1a7e3b8f6d2c0",
  title: "fix(parser): read dates with a time zone",
  body: "- Dates with a time zone are read as written.",
  at: 1_000,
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

const CONFIRMED = "the fix's story is confirmed";
const DECLARED = "the fix is declared";
const BESIDE = [
  "the app restarts",
  "the checks run again and fail again",
  "the next push is cut and never lands",
] as const;
type Event = typeof CONFIRMED | typeof DECLARED | (typeof BESIDE)[number];

const FIXES = [
  "built on the held version",
  "built on the default branch",
  "clashing with a held change",
] as const;
const ASKED = ["a pass after each", "all at once"] as const;

const orders = <T>(items: readonly T[]): T[][] =>
  items.length === 0
    ? [[]]
    : items.flatMap((item, at) =>
        orders([...items.slice(0, at), ...items.slice(at + 1)]).map((rest) => [item, ...rest]),
      );

/** Every order of the two facts with none, one or two of the events beside them. */
const SEQUENCES: Event[][] = [
  [],
  ...BESIDE.map((one) => [one]),
  ...BESIDE.flatMap((one, at) => BESIDE.slice(at + 1).map((two) => [one, two])),
].flatMap((beside) => orders<Event>([CONFIRMED, DECLARED, ...beside]));

type Home = ReturnType<typeof setup>;

/** A crewmate whose request ended with the app that took it sends it once more. */
function sent<T>(ask: () => Promise<T>): Promise<T> {
  return ask().catch((caught: unknown) => {
    if (!(caught instanceof ForgeError)) throw caught;
    return ask();
  });
}

const declare = (home: Home) => sent(() => home.batches.declareFix(REPO, FIX.taskId, FIX.head));

/** One event, answering the refusal a declaration heard, as one does while no batch is held. */
async function step(home: Home, event: Event): Promise<string | undefined> {
  if (event === CONFIRMED) await sent(() => home.confirm(FIX));
  if (event === DECLARED) return declare(home);
  if (event === "the app restarts") await home.restart();
  if (event === "the next push is cut and never lands") home.cutPushes("lost");
  if (event === "the checks run again and fail again") {
    home.host.report([passed("build"), running("unit-tests")]);
    await home.pass();
    home.host.report([passed("build"), failed("unit-tests")]);
    await home.pass();
  }
  return undefined;
}

describe("a held batch's early run, whichever of its fix's two facts comes last (bounded check)", () => {
  it.each(FIXES)(
    "runs once with the fix, or tells its crewmate why, for every order of events and a fix %s",
    async (kind) => {
      vi.spyOn(console, "warn").mockImplementation(() => {});
      const db = freshDatabase();
      const broken: string[] = [];
      let cases = 0;
      for (const asked of ASKED)
        for (const events of SEQUENCES) {
          cases++;
          const at = `${asked}: ${events.join(", then ")}`;
          db.exec("DELETE FROM repos");
          const home = setup(undefined, { db });
          home.approve(PARSER);
          home.approve(EXPORT);
          await home.pass();
          home.host.report([passed("build"), failed("unit-tests")]);
          await home.pass();
          const held = home.open().head;
          if (kind !== "built on the default branch") home.builtOn.set(FIX.head, held);
          if (kind === "clashing with a held change") home.conflicting.add(FIX.taskId);
          const before = home.heard.pushes.length;
          const tried = home.heard.pushTries.length;

          const asks: Promise<string | undefined>[] = [];
          for (const event of events) {
            asks.push(step(home, event));
            if (asked === "all at once") continue;
            await asks.at(-1);
            await home.pass();
          }
          const refused = (await Promise.all(asks)).some(Boolean);
          await home.pass();
          // Told that no batch was held, the crewmate declares its fix again once one is.
          if (refused) await declare(home);
          await home.pass();

          const pushes = home.heard.pushes.slice(before);
          const trial = repairTrialOf(home.record());
          const why = home.heard.trialNotStarted;
          if (home.open().head !== held || !home.open().hold)
            broken.push(`${at}: no longer held at its version`);
          if (kind === "built on the held version") {
            if (trial?.version !== FIX.head) broken.push(`${at}: no run with the fix stands`);
            if (pushes.length !== 1 || pushes[0]?.head !== trial?.head)
              broken.push(`${at}: pushed ${pushes.length} times`);
            // A start that failed is told once, whether or not the next pass then starts the run.
            const lost = home.heard.pushTries.length - tried - pushes.length;
            if (why.length !== lost || why.some((told) => !told.retry))
              broken.push(`${at}: ${lost} starts failed, told ${why.length} times`);
            continue;
          }
          if (trial || pushes.length) broken.push(`${at}: ran a fix it cannot carry`);
          if (kind === "clashing with a held change") {
            const refusals = home.heard.repairRefused.filter((told) => told.taskId === FIX.taskId);
            if (refusals.length !== 1) broken.push(`${at}: refused ${refusals.length} times`);
            continue;
          }
          const reason = BATCH_WORDS.trialOffHeld(held);
          // Kept in memory alone, so the app that opens again tells it once more.
          const most = events.includes("the app restarts") ? 2 : 1;
          if (why.length < 1 || why.length > most || why.some((told) => told.reason !== reason))
            broken.push(`${at}: told ${why.map((told) => told.reason).join(" / ") || "nothing"}`);
        }
      vi.restoreAllMocks();
      expect(cases).toBe(184);
      expect(broken).toEqual([]);
    },
    120_000,
  );
});
