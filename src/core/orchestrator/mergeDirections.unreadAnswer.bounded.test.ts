/**
 * INF-20976's report: after an update asked the merge question again, approvals
 * the captain had not taken back ended for good, because the decision model
 * could not read one direction's words in its first votes, or because the
 * question had a new version. The rules, from that report's ask:
 *
 * 1. An approval the app took, whose answer an earlier version of the questions
 *    gave, is asked again before it ends, up to three times while only a
 *    direction's words that could not be read stop the answer. Then what was
 *    read decides: it stands on an answer and words that let it merge, and a
 *    clear ask, a ban, words that permit nothing and words kept as unsure end it.
 * 2. An answer such an unread direction stopped is never used again: the same
 *    card offered later asks again.
 * 3. Everything else that ends an approval still ends it, asking nothing.
 *
 * A bounded check of the real supervisor, kept merge, merge directions and
 * decision ledger, with a stand-in decision model.
 */
import type { DecisionAnswer } from "@shared/decisions";
import { expect, it } from "vitest";
import { fakeCrewmate, setup } from "../../../tests/helpers/crewHarness";
import { readingsNone, wordsRead } from "../../../tests/helpers/mergeReadings";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { standingApproval } from "../../../tests/helpers/settleHarness";
import { seedDelivery } from "../../../tests/helpers/taskDelivery";
import type { ComputerCopiesSide } from "../computers/copies";
import { nativeServing } from "../decisions/decisionModel";
import type { MergeDirection } from "../decisions/mergeQuestion";
import type { MergeWords } from "../decisions/mergeWords";
import { DecisionStore } from "../storage/decisionStore";
import { seedTask } from "../tasks/seedTask";
import { seedProject } from "../workspace/seedProject";

const HEAD = "99bc74afcc3dfa0f17f910c8a899325e5438d253";
const KINDS: MergeDirection = {
  id: "d-meter-kinds",
  text: "In meter, a pull request that is only one of these merges on its own once all its checks pass: 1. Tests added or repaired, never weakened. 2. A repo rule change. Everything else stays ask-first.",
  revision: 11,
  origin: "captain-turn",
  heard: { from: "turn" },
  scope: "meter",
};
const CARD = { title: "Read a held record without waiting", body: "<p>One repaired test.</p>" };
/** The answer's version before the update: the merge question's served bytes, then the reading's. */
const EARLIER = "merge14-10239f34028e+reading11";

type Read = MergeWords | "abstained" | "failed";
type Answer = Pick<DecisionAnswer, "value" | "outcome">;
const MERGE: Answer = { value: `merge:d:${KINDS.id}`, outcome: "answered" };
const ABSTAINED: Answer = { value: "unsure", outcome: "abstained" };

/** One supervisor over a project that asks first, with one direction whose words read as `rounds` says, three votes a round. */
function meter() {
  const at = {
    direction: KINDS,
    rounds: [] as Read[],
    answer: MERGE,
    votes: 0,
    merges: 0,
  };
  let ledger: DecisionStore | undefined;
  const h = setup(fakeCrewmate(), {
    mergeDecision: (db) => {
      ledger = new DecisionStore(db);
      return {
        ledger,
        words: () => "Repair the hanging test.",
        directions: () => [at.direction],
        everyDirection: () => [at.direction],
        models: {
          allowsUse: () => true,
          switchMark: () => 0,
          decide: async (_caller, _state, questions) => {
            if (Object.hasOwn(questions, "merge")) {
              at.merges++;
              const { versions } = nativeServing(questions, "meter-decision-model");
              return { merge: { ...at.answer, version: versions.merge ?? "" } };
            }
            if (Object.hasOwn(questions, "words")) {
              const round = Math.floor(at.votes++ / 3);
              const read = wordsRead(questions, at.rounds[Math.min(round, at.rounds.length - 1)]);
              if (read) return read;
            }
            return readingsNone(questions) ?? {};
          },
        },
      };
    },
    copiesOf: () =>
      ({
        fileStats: async () => [{ path: "src/meter.test.ts", status: "M", added: 9, deleted: 4 }],
      }) as unknown as ComputerCopiesSide,
  });
  const owner = h.supervisor.mergeDirections;
  if (!ledger || !owner) throw new Error("No merge directions");
  const store = ledger;
  const project = seedProject(h.db, {
    id: "meter",
    name: "meter",
    path: scratchDir("infinitary-meter-"),
    origin: "https://github.com/octo/meter.git",
    delivery: "queue-pr",
  });
  let count = 0;
  const task = (startSet: boolean) => {
    const id = `freeze-${count++}`;
    seedTask(h.tasks, {
      id,
      title: "A held record's test hangs",
      status: "idle",
      repoId: project.id,
      branch: `inf/${id}`,
    });
    if (startSet)
      h.tasks.updateFields(
        id,
        {
          policies: {
            autonomy: true,
            autonomyDirection: { id: KINDS.id, revision: KINDS.revision, item: "1" },
          },
        },
        "firstmate",
      );
    h.tasks.delivery.recordChangeEvidence(id, { headSha: HEAD });
    return () => {
      const record = h.tasks.get(id);
      if (!record) throw new Error(`No task ${id}`);
      return record;
    };
  };
  /** A task whose approval stands on the answer the version before the update gave. */
  const approvedBefore = (issuer: "direction" | "autonomy") => {
    const record = task(issuer === "autonomy");
    const { id } = record();
    const direction = { id: KINDS.id, revision: KINDS.revision, words: at.direction.text };
    const target = owner.ledgerTarget(record());
    if (!target) throw new Error(`No target for ${id}`);
    const { row } = store.recordMerge(id, target, 1, {
      head: HEAD,
      version: EARLIER,
      stateSha: "before",
      contextSha: "before",
      choice: `merge:d:${KINDS.id}`,
      outcome: "answered",
      answer: { value: `merge:d:${KINDS.id}`, outcome: "answered", detail: "p=0.67" },
      card: { title: CARD.title, text: "One repaired test." },
      direction,
      ...(issuer === "autonomy"
        ? { start: { id: KINDS.id, revision: KINDS.revision, item: "1" } }
        : {}),
    });
    seedDelivery(h.tasks, id, {
      headSha: HEAD,
      mergeAuthorization: standingApproval({
        issuer,
        approvedHead: HEAD,
        target: {
          ...standingApproval().target,
          repoId: project.id,
          owner: "octo",
          branch: `inf/${id}`,
          prNumber: undefined,
        },
        ...(issuer === "direction"
          ? { direction: { ...direction, head: HEAD, row, cardId: "card-done" } }
          : { questionHead: HEAD }),
      }),
    });
    return record;
  };
  const settle = async (id: string) => {
    await h.supervisor.settling.kept.runMergeAuthorization(id);
    // An answer that keeps the approval runs it again under every gate, once this run ended.
    for (let i = 0; i < 20; i++) await Promise.resolve();
  };
  const status = (id: string) => h.tasks.get(id)?.delivery?.mergeAuthorization?.status;
  return { h, at, owner, task, approvedBefore, settle, status };
}

const WORDS: MergeWords[] = [
  "permits",
  "permits-bans-some",
  "asks",
  "bans-some",
  "bans-all",
  "nothing",
  "unsure",
];
const ANSWERS: Record<string, Answer> = {
  merge: MERGE,
  ask: { value: `ask:d:${KINDS.id}`, outcome: "answered" },
  none: { value: "none", outcome: "answered" },
  abstained: ABSTAINED,
};

it("asks an approval an update left behind again until the direction is read, up to three times, and ends it only on what was read", async () => {
  const { at, approvedBefore, settle, status } = meter();
  const wrong: string[] = [];
  let cases = 0;
  let stood = 0;
  for (const issuer of ["direction", "autonomy"] as const)
    for (const unread of ["abstained", "failed"] as const)
      for (const rounds of [0, 1, 2, 3])
        for (const words of WORDS)
          for (const [name, answer] of Object.entries(ANSWERS)) {
            const label = JSON.stringify({ issuer, unread, rounds, words, answer: name });
            at.direction = { ...KINDS, text: `${KINDS.text} ${label}` };
            at.rounds = [...Array.from({ length: rounds }, () => unread), words];
            at.answer = answer;
            at.votes = 0;
            at.merges = 0;
            const record = approvedBefore(issuer);
            await settle(record().id);
            const permits = words === "permits" || words === "permits-bans-some";
            const stands =
              rounds < 3 &&
              permits &&
              (issuer === "direction"
                ? name === "merge"
                : name === "merge" ||
                  name === "none" ||
                  // A direction banning some merges holds one set at start that the answer left unsure.
                  (name === "abstained" && words === "permits"));
            const now = status(record().id);
            if ((now === "standing") !== stands) wrong.push(`${label} is ${now}`);
            if (at.merges > 3) wrong.push(`${label} asked ${at.merges} times`);
            if (stands) stood++;
            cases++;
          }
  expect(wrong.slice(0, 5)).toEqual([]);
  expect(cases).toBe(2 * 2 * 4 * 7 * 4);
  // By hand from the rules: over two ways of not reading and up to two such rounds, a direction's
  // approval stands under two readings, and one set at start under three answers and two.
  expect(stood).toBe(2 * 3 * (2 + 3 + 2));
});

it.each([
  ["a direction's", false, MERGE],
  ["a start's", true, ABSTAINED],
] as const)(
  "asks again for the same card where an unread direction stopped %s answer, and never uses that answer",
  async (_name, startSet, answer) => {
    const { at, owner, task } = meter();
    at.rounds = ["abstained", "permits"];
    at.answer = answer;
    const record = task(startSet);
    const lets = (receipt: Awaited<ReturnType<typeof owner.offer>>) =>
      receipt?.start ? receipt.start.hold === undefined : receipt?.choice === MERGE.value;
    expect(lets(await owner.offer(record(), undefined, CARD))).toBe(false);
    // Another task's offer reads the words and keeps them.
    expect(lets(await owner.offer(task(startSet)(), undefined, CARD))).toBe(true);
    const asked = at.merges;
    const again = await owner.offer(record(), undefined, CARD);
    expect(lets(again)).toBe(true);
    expect(at.merges).toBe(asked + 1);
    // An answer every direction was read for is used again.
    expect((await owner.offer(record(), undefined, CARD))?.row).toBe(again?.row);
    expect(at.merges).toBe(asked + 1);
  },
);

// "Everything else stays ask-first" read as a ban on some merges ended this one before the update's question was asked.
it("asks an earlier version's approval set at start again over words already read as banning some merges, and once only", async () => {
  const { at, owner, approvedBefore, settle, status } = meter();
  at.rounds = ["permits-bans-some"];
  await owner.readAhead();
  const { id } = approvedBefore("autonomy")();
  await settle(id);
  expect(status(id)).toBe("standing");
  expect(at.merges).toBe(1);
  await settle(id);
  expect(status(id)).toBe("standing");
  expect(at.merges).toBe(1);
});

it.each([
  ["merging on its own is turned off", { policies: { autonomy: false } }, "invalidated"],
  ["its direction was revised", { revised: true }, "revoked"],
] as const)(
  "ends an earlier version's approval set at start, asking nothing, once %s",
  async (_name, change, ended) => {
    const { h, at, owner, approvedBefore, settle, status } = meter();
    at.rounds = ["permits-bans-some"];
    const { id } = approvedBefore("autonomy")();
    if ("revised" in change) {
      at.direction = { ...KINDS, revision: 12, text: `${KINDS.text} Ask me about tests too.` };
      at.rounds = ["asks"];
    } else h.tasks.updateFields(id, change, "captain");
    await owner.readAhead();
    await settle(id);
    expect(status(id)).toBe(ended);
    expect(at.merges).toBe(0);
  },
);
