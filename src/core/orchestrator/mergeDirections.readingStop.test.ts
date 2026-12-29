import type { DecisionAnswer } from "@shared/decisions";
import { englishOf } from "@shared/i18n/said";
import { expect, it } from "vitest";
import { fakeCrewmate, setup } from "../../../tests/helpers/crewHarness";
import { wordsRead } from "../../../tests/helpers/mergeReadings";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import type { ComputerCopiesSide } from "../computers/copies";
import { nativeServing } from "../decisions/decisionModel";
import type { MergeDirection } from "../decisions/mergeQuestion";
import type { MergeWords } from "../decisions/mergeWords";
import { DecisionStore } from "../storage/decisionStore";
import { seedTask } from "../tasks/seedTask";
import { seedProject } from "../workspace/seedProject";
import { MergeDirections, unreadableDirectionLine } from "./mergeDirections";

const HEAD = "5d41402abc4b2a76b9719d911017c592ae0b7d21";

// INF-15759: a direction whose words were kept as unsure stopped every merge
// under it with no word to the person, and the ledger kept no model answer,
// so an abstention could not be told from a merge the reading stopped.
const testsOnly: MergeDirection = {
  id: "d-meter-tests",
  text: "In meter, a pull request that only adds or repairs tests merges on its own once all checks pass.",
  revision: 1,
  origin: "captain-turn",
  heard: { from: "turn" },
  scope: "meter",
};

const docsOnly: MergeDirection = {
  id: "d-meter-docs",
  text: "In meter, a pull request that only edits docs merges on its own once all checks pass.",
  revision: 1,
  origin: "captain-turn",
  heard: { from: "turn" },
  scope: "meter",
};

function offering(
  directions: MergeDirection[],
  reading: (direction: string) => Pick<DecisionAnswer, "value" | "outcome">,
  mergeValue: string,
  words: (direction: string) => MergeWords | "failed" | "abstained" = () => "permits",
) {
  const h = setup(fakeCrewmate());
  const project = seedProject(h.db, {
    id: "meter",
    name: "meter",
    path: scratchDir("infinitary-meter-"),
    origin: "https://github.com/octo/meter.git",
    delivery: "queue-pr",
  });
  const ledger = new DecisionStore(h.db);
  const unreadable: string[] = [];
  const merge = new MergeDirections(
    {
      ...h,
      copiesOf: () =>
        ({
          fileStats: async () => [
            { path: "src/export/format.test.ts", status: "M", added: 18, deleted: 0 },
          ],
        }) as unknown as ComputerCopiesSide,
    },
    {
      ledger,
      words: () => "Add a test for the meter export's date format.",
      directions: () => directions,
      onUnreadable: (d) => unreadable.push(d.id),
      models: {
        allowsUse: () => true,
        switchMark: () => 0,
        decide: async (_caller, state, questions): Promise<Record<string, DecisionAnswer>> => {
          const serving = nativeServing(questions, "meter-decision-model");
          if (questions.merge)
            return {
              merge: {
                value: mergeValue,
                outcome: "answered",
                source: "meter/v1",
                version: serving.versions.merge ?? "",
                detail: "p=0.91",
              },
            };
          const id = (JSON.parse(String(state.facts.direction)) as { id: string }).id.slice(2);
          const said = wordsRead(questions, words(id));
          if (said) return said;
          return { reading: { ...reading(id), version: serving.versions.reading ?? "" } };
        },
      },
    },
  );
  const offer = async (id: string) => {
    const task = seedTask(h.tasks, {
      id,
      title: "Test the meter export's date format",
      status: "running",
      repoId: project.id,
      branch: `inf/${id}`,
    });
    h.tasks.delivery.recordChangeEvidence(task.id, { headSha: HEAD });
    const record = h.tasks.get(task.id);
    if (!record) throw new Error(`No task ${id}`);
    const receipt = await merge.offer(record, undefined, {
      title: "A test covers the meter export's date format",
      body: "<p>One new test for the export's dates.</p>",
    });
    const notes = h.tasks
      .timeline(task.id)
      .filter((event) => event.data?.mergeDecision !== undefined)
      .map((event) => event.text);
    return { receipt, notes };
  };
  return { h, offer, unreadable };
}

it("names the direction whose unclear reading stopped a merge answer, tells the person once and keeps the model's answer", async () => {
  const { h, offer, unreadable } = offering(
    [testsOnly],
    () => ({ value: "unsure", outcome: "answered" }),
    "merge:d:d-meter-tests",
  );

  const first = await offer("export-test");
  expect(first.receipt).toMatchObject({
    choice: "unsure",
    stoppedBy: "d-meter-tests",
    answer: {
      value: "merge:d:d-meter-tests",
      outcome: "answered",
      source: "meter/v1",
      detail: "p=0.91",
    },
  });
  const kept = h.db
    .prepare("SELECT facts_json FROM decisions WHERE kind='merge' AND task_id=?")
    .get("export-test") as { facts_json: string };
  expect(JSON.parse(kept.facts_json)).toMatchObject({
    stoppedBy: "d-meter-tests",
    answer: { value: "merge:d:d-meter-tests", outcome: "answered", detail: "p=0.91" },
  });
  expect(first.notes).toEqual([
    "Version 5d41402abc4b: Your direction d:d-meter-tests would cover this merge, but the decision model could not read clearly what it says about merging, so this merge asks you.",
  ]);

  await offer("export-test-again");
  expect(unreadable).toEqual(["d-meter-tests"]);
});

// INF-15890's review, the captain's choice: a direction the decision model
// abstained on reads as unsure for that offer only, so a merge under a
// direction it reads stands.
it("merges under a readable direction while another direction cannot be read", async () => {
  const { offer, unreadable } = offering(
    [testsOnly, docsOnly],
    (id) =>
      id === "d-meter-docs"
        ? { value: "unsure", outcome: "abstained" }
        : { value: "none", outcome: "answered" },
    "merge:d:d-meter-tests",
  );

  const { receipt } = await offer("export-test");

  expect(receipt).toMatchObject({ choice: "merge:d:d-meter-tests" });
  expect(unreadable).toEqual(["d-meter-docs"]);
});

// INF-15890's review: a direction the answer did not name was said to cover
// the merge when only its missing reading stopped it.
it("names a direction with no reading the answer did not name without saying it covers the merge", async () => {
  const { offer } = offering(
    [testsOnly, docsOnly],
    (id) =>
      id === "d-meter-docs"
        ? { value: "unsure", outcome: "failed" }
        : { value: "none", outcome: "answered" },
    "merge:d:d-meter-tests",
  );

  const { receipt, notes } = await offer("export-test");

  expect(receipt).toMatchObject({ choice: "unsure", stoppedBy: "d-meter-docs" });
  expect(notes).toEqual([
    "Version 5d41402abc4b: The decision model could not read clearly what your direction d:d-meter-docs says about merging, so this merge asks you.",
  ]);
});

// The words reading fails as the risk reading does: a merge under a direction
// stands only on words that were read, and the person hears which were not.
it.each([
  ["unclear", "unsure", ["d-meter-tests"]],
  ["abstained on", "abstained", ["d-meter-tests"]],
  ["not read", "failed", []],
] as const)(
  "names the direction whose words about merging were %s, and merges nothing under it",
  async (_name, words, told) => {
    const { offer, unreadable } = offering(
      [testsOnly],
      () => ({ value: "none", outcome: "answered" }),
      "merge:d:d-meter-tests",
      () => words,
    );

    const { receipt, notes } = await offer("export-test");

    expect(receipt).toMatchObject({ choice: "unsure", stoppedBy: "d-meter-tests" });
    expect(notes).toEqual([
      "Version 5d41402abc4b: Your direction d:d-meter-tests would cover this merge, but the decision model could not read clearly what it says about merging, so this merge asks you.",
    ]);
    expect(unreadable).toEqual(told);
  },
);

it("tells the person which direction cannot be read, by its id and opening words", () => {
  expect(englishOf(unreadableDirectionLine(testsOnly))).toBe(
    "The decision model could not read clearly what your direction d:d-meter-tests (“In meter, a pull request that only adds or repairs tests merges on its own once all checks pass.”) says about merging. Every merge under it asks you first.",
  );
  const long = {
    id: "d-long",
    text: `${"Each listed kind of change merges on its own. ".repeat(4)}`,
  };
  expect(englishOf(unreadableDirectionLine(long))).toContain(
    "(“Each listed kind of change merges on its own. Each listed kind of change merges on its own. Each listed kind of change…”)",
  );
});
