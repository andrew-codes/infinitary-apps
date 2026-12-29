import type { BatchChange } from "@shared/batches";
import { describe, expect, it } from "vitest";
import { failed, passed, REPO, setup } from "../../../tests/helpers/batchesHarness";

// Intent: outside request #978, a bug being fixed: a held batch's fix was refused, and told to
// rebuild, because a held change could not be carried. As one rule: a combine of a batch with
// its declared fix refuses the fix only when it left out no held change, and refuses every held
// change it left out, except that a batch whose fix joined goes on without one while the fix fits.
//
// Bounded check: every set of changes left out of a batch of two and its fix, on each of the
// three ways the batch combines with that fix, run on the real Batches over its stand-in host.

const HELD: BatchChange[] = [
  {
    taskId: "t-parser",
    branch: "fm/task-parser",
    head: "5f0c2a9e41b7d3c8a6e2f9b0d4c1a7e3b8f6d2c0",
    title: "fix(parser): read dates with a time zone",
    body: "- Dates with a time zone are read as written.",
    at: 1_000,
  },
  {
    taskId: "t-export",
    branch: "fm/task-export",
    head: "a1b2c3d4e5f60718293a4b5c6d7e8f9012345678",
    title: "feat(export): add a CSV export",
    body: "- A report exports as CSV.",
    at: 2_000,
  },
];
const FIX: BatchChange = {
  taskId: "t-fix",
  branch: "fm/task-fix",
  head: "3c2b1a0918f7e6d5c4b3a2918070f6e5d4c3b2a1",
  title: "fix(export): read dates through the parser's new form",
  body: "- The export reads dates as the parser now writes them.",
  at: 7_000,
};
const LEFT_OUT = [
  [],
  ["t-parser"],
  ["t-export"],
  ["t-parser", "t-export"],
  ["t-fix"],
  ["t-parser", "t-fix"],
  ["t-export", "t-fix"],
  ["t-parser", "t-export", "t-fix"],
];

/** Two changes held on a failed check, with a declared fix built on the held version. */
async function heldWithFix() {
  const home = setup();
  for (const change of HELD) home.approve(change);
  await home.pass();
  home.host.report([passed("build"), failed("unit-tests")]);
  await home.pass();
  home.builtOn.set(FIX.head, home.open().head);
  expect(await home.batches.declareFix(REPO, FIX.taskId, FIX.head)).toBeUndefined();
  await home.pass();
  return home;
}

type Home = Awaited<ReturnType<typeof heldWithFix>>;
const leave = (home: Home, out: readonly string[]) => {
  for (const taskId of out) home.conflicting.add(taskId);
};

const WAYS: Record<string, (home: Home, out: readonly string[]) => Promise<void>> = {
  "its early run": async (home, out) => {
    leave(home, out);
    const { taskId, branch, head, title, body } = FIX;
    await home.batches.revise(REPO, { taskId, branch, head, title, body });
    await home.pass();
  },
  "its approved fix joining": async (home, out) => {
    leave(home, out);
    await home.approve(FIX);
    await home.pass();
  },
  "a moved default branch once the fix joined": async (home, out) => {
    await home.approve(FIX);
    await home.pass();
    expect(home.members()).toEqual(["t-parser", "t-export", "t-fix"]);
    leave(home, out);
    home.host.report([passed("build"), passed("unit-tests")]);
    home.host.ready("behind");
    await home.pass();
  },
};

describe("which change a held batch refuses", () => {
  it.each(
    Object.keys(WAYS).flatMap((way) => LEFT_OUT.map((out) => ({ way, out, left: out.join(", ") }))),
  )("on $way, with [$left] left out", async ({ way, out }) => {
    const home = await heldWithFix();
    await WAYS[way]?.(home, out);

    const held = out.filter((taskId) => taskId !== "t-fix");
    const goesOn = way === "a moved default branch once the fix joined" && !out.includes("t-fix");
    const refused = goesOn ? [] : held.length ? held : out;
    expect(home.heard.repairRefused.map(({ taskId }) => taskId)).toEqual(refused);
    const { members = [], fixes = [] } = home.record().repairSet ?? {};
    expect([...members, ...fixes].filter((c) => c.refusal).map((c) => c.taskId)).toEqual(refused);
  });
});
