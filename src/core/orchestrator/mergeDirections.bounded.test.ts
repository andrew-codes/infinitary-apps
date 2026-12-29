import { expect, it } from "vitest";
import { fakeCrewTimersEachTest } from "../../../tests/helpers/crewHarness";
import { approved } from "../../../tests/helpers/crewHarnessGit";
import { type MergeDirection, mergeChoice } from "../decisions/mergeQuestion";
import { mergeGate } from "./settleRefusals";

fakeCrewTimersEachTest();

/** The merge-offer ruling: only a heard captain direction for this head adds permission; an ask and every existing merge hold still win. */
it("checks both project modes across answer, provenance, exact version, card ask and withdrawal", async () => {
  const h = await approved();
  const task = h.tasks.get(h.taskId)!;
  const delivery = task.delivery;
  if (!delivery?.headSha) throw new Error("The fixture has no checked version");
  const head = delivery.headSha;
  h.forge.states = ["pending"];
  await h.declare({});
  h.supervisor.cardActions.act(h.card.id, "merge");
  const approval = h.authorization();
  if (!approval) throw new Error("The fixture click approved no version");
  const held = {
    ...task,
    delivery: {
      ...delivery,
      mergeAuthorization: {
        ...approval,
        status: "revoked" as const,
        holds: true as const,
        reason: "The person withdrew the approval",
      },
    },
  };
  const bool = [false, true];
  for (const [project, checking] of bool.flatMap((project) =>
    bool.map((checking) => [project, checking] as const),
  ))
    for (const heard of bool)
      for (const captain of bool)
        for (const same of bool)
          for (const asks of bool)
            for (const pin of ["offered", "different", "policy"])
              for (const withdrawn of bool)
                for (const answer of [
                  "merge:d:d-meter",
                  "ask:d:d-meter",
                  "merge:d:d-other",
                  "none",
                  "unsure",
                ]) {
                  const d: MergeDirection = {
                    id: "d-meter",
                    text: "Merge meter fixes",
                    scope: "everywhere",
                    revision: 1,
                    origin: captain ? "captain-turn" : "agent",
                    ...(heard ? { heard: { from: "turn" as const } } : {}),
                  };
                  const choice = mergeChoice(
                    { value: answer, outcome: "answered", version: "merge1" },
                    [d],
                    undefined,
                    { [d.id]: "none" },
                    { [d.id]: "permits" },
                  );
                  const row = {
                    row: 1,
                    version: "merge1",
                    stateSha: "",
                    contextSha: "",
                    head: same ? head : "previous",
                    choice,
                    ...(choice.startsWith("merge:") || choice.startsWith("ask:")
                      ? { direction: { id: d.id, revision: 1, words: d.text } }
                      : {}),
                  };
                  const host = {
                    tasks: h.tasks,
                    repos: h.repos,
                    cards: h.supervisor.cards,
                    taskDelivery: () => "direct-pr" as const,
                    taskAutonomy: () => project,
                    mergeDecision: () => (checking ? ("checking" as const) : row),
                  };
                  const record = withdrawn ? held : task;
                  const passes = !mergeGate(
                    host,
                    record,
                    "merge-pr",
                    "app",
                    asks ? "The captain decides" : undefined,
                    {
                      head,
                      decision:
                        pin === "policy" ? undefined : pin === "offered" ? row.row : row.row + 1,
                    },
                  );
                  const expected =
                    !checking &&
                    !withdrawn &&
                    !asks &&
                    !(same && answer === "ask:d:d-meter") &&
                    (pin === "policy"
                      ? project
                      : pin === "offered" &&
                        same &&
                        captain &&
                        heard &&
                        answer === "merge:d:d-meter");
                  expect(
                    passes,
                    JSON.stringify({
                      checking,
                      project,
                      heard,
                      captain,
                      same,
                      asks,
                      withdrawn,
                      answer,
                      pin,
                    }),
                  ).toBe(expected);
                }
});
