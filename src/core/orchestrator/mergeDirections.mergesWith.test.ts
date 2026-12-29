import type { DecisionAnswer, DecisionQuestion, DecisionState } from "@shared/decisions";
import type { RepoDelivery } from "@shared/repos";
import { expect, it } from "vitest";
import { fakeCrewmate, setup } from "../../../tests/helpers/crewHarness";
import { readingsNone } from "../../../tests/helpers/mergeReadings";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import type { ComputerCopiesSide } from "../computers/copies";
import { nativeServing } from "../decisions/decisionModel";
import type { MergeDirection } from "../decisions/mergeQuestion";
import { DecisionStore } from "../storage/decisionStore";
import { seedTask } from "../tasks/seedTask";
import { seedProject } from "../workspace/seedProject";
import { MergeDirections } from "./mergeDirections";

/**
 * Intent: INF-19882 - tell the merge question which account and sign-in would
 * merge, truthfully, since the app's sign-in may be the person's own. A
 * direction such as "never merge through the app's own GitHub sign-in" was
 * served no fact it could be judged on (INF-18256).
 */

const HEAD = "5d41402abc4b2a76b9719d911017c592ae0b7d21";
const notMine: MergeDirection = {
  id: "d-not-mine",
  text: "Don't merge with my GitHub account.",
  revision: 1,
  origin: "captain-turn",
  heard: { from: "turn" },
  scope: "meter",
};

/** What the merge question was told of how the app would merge a finished task's change. */
async function toldFor(
  delivery: RepoDelivery,
  login?: string,
  origin = "https://github.com/octo/meter.git",
): Promise<string> {
  const h = setup(fakeCrewmate());
  const project = seedProject(h.db, {
    id: "meter",
    name: "meter",
    path: scratchDir("infinitary-meter-"),
    ...(delivery === "local-only" ? {} : { origin }),
    delivery,
  });
  const states: DecisionState[] = [];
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
      ledger: new DecisionStore(h.db),
      words: () => "Fix the meter export's date format.",
      directions: () => [notMine],
      mergingLogin: () => login,
      models: {
        allowsUse: () => true,
        switchMark: () => 0,
        decide: async (
          _caller,
          state,
          questions: Record<string, DecisionQuestion>,
        ): Promise<Record<string, DecisionAnswer>> => {
          const read = readingsNone(questions);
          if (read) return read;
          states.push(state);
          const version = nativeServing(questions, "meter-decision-model").versions.merge ?? "";
          return { merge: { value: "unsure", outcome: "answered", version } };
        },
      },
    },
  );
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
  expect(states).toHaveLength(1);
  return String(states[0]?.facts.merge_made_with);
}

it("names the host and the account the merge would show, and leaves open whose account it is", async () => {
  const told = await toldFor("direct-pr", "mlopez-dev");
  expect(told).toContain(
    'merges on github.com through its own sign-in there, the one the person gave it, for the account "mlopez-dev"',
  );
  expect(told).toContain("may be the person's own account or one they keep for the app");
});

it("says the account cannot be named rather than leaving it out", async () => {
  expect(await toldFor("direct-pr")).toContain("for an account it cannot name now");
});

it("names no account where the app merges in the project's own copy", async () => {
  const told = await toldFor("local-only", "mlopez-dev");
  expect(told).toContain("through no account or sign-in on a code host");
  expect(told).not.toContain("mlopez-dev");
});

// docs/forge.md: one change takes a squash first (`changeMergeWay`); a batch keeps each change's commit (`mergeWayFor`).
it("says how the change would go in, on its own and with the project's other approved changes", async () => {
  expect(await toldFor("direct-pr", "mlopez-dev")).toContain("It makes a squash merge.");
  const batched = await toldFor("queue-pr", "mlopez-dev");
  expect(batched).toContain("each as one commit of its own, by a rebase merge or a merge commit");
  expect(batched).toContain("never a squash");
  expect(batched).not.toContain("It makes a squash merge");
});

// docs/forge.md: a plain Git host has no change requests, so the app holds no
// sign-in there and only pushes the checked commits (`PlainGitForge.putIn`).
// The review of INF-19882 found it told as the app's own squash merge.
it.each([
  [
    "https://git.example.org/octo/meter.git",
    "to git.example.org",
    "may be the person's own account",
  ],
  ["/Volumes/work/meter.git", "kept at a folder path", "through no account or sign-in"],
])(
  "tells a merge into %s as a push with git, through no sign-in of the app's",
  async (origin, where, account) => {
    const told = await toldFor("direct-pr", "mlopez-dev", origin);
    expect(told).toContain("by pushing the change with git");
    expect(told).toContain(where);
    expect(told).toContain(account);
    expect(told).toContain("no squash, rebase or merge commit");
    expect(told).not.toMatch(/its own sign-in there|mlopez-dev|It makes a squash merge/);
  },
);
