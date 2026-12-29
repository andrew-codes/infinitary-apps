import type { Card } from "@shared/cards";
import { describe, expect, it } from "vitest";
import type { TaskRecord } from "../storage/taskRecords";
import { type PutOffCaller, putOffRefusal } from "./cardPutOff";

/**
 * Who may put a card off without the captain's click (INF-13176's plan,
 * part put-off-by-reply, from #1318): a bounded check over every
 * combination of the typed facts the host reads before a reply's puts_off.
 *
 * The rule, written from the plan before the code: a reply puts a card off
 * only when its writer authored the card (the first mate its own cards, a
 * crewmate its own cards while its work task is open), the line names the
 * captain's message the card waits on, the line is final and carries no
 * other ending, and the card is neither the app's own step nor a merge the
 * app is already making on the captain's approval.
 */

const TASK = "t1";
const OTHER = "t2";

type CardKind = "firstmate" | "own" | "other-task" | "host" | "host-effect" | "none";
const CARD_KINDS: CardKind[] = ["firstmate", "own", "other-task", "host", "host-effect", "none"];
const CALLERS: PutOffCaller[] = [
  { actor: "firstmate" },
  { actor: "crewmate", taskId: TASK },
  { actor: "crewmate", taskId: OTHER },
];
type RecordKind = "open-work" | "closed" | "open-answer-plan";
const RECORDS: RecordKind[] = ["open-work", "closed", "open-answer-plan"];
const BOOLS = [false, true];
const MESSAGES = [undefined, 5, 6];

function cardOf(kind: CardKind, merge: boolean): Card | undefined {
  if (kind === "none") return undefined;
  const id = {
    firstmate: "card-fm-1",
    own: `card-${TASK}-ask`,
    "other-task": `card-${OTHER}-ask`,
    host: `card-stall-${TASK}`,
    "host-effect": `card-${TASK}-step`,
  }[kind];
  const actions: Card["actions"] = [
    merge
      ? { id: "merge", label: "Merge", default: true, effect: { kind: "merge", after: "close" } }
      : { id: "run", label: "Run it", default: true },
    ...(kind === "host-effect"
      ? [{ id: "open", label: "Open browser", effect: { kind: "host", action: "open-browser" } }]
      : []),
  ] as Card["actions"];
  return {
    id,
    taskId: kind === "other-task" ? OTHER : TASK,
    author: kind === "host" ? "host" : kind === "firstmate" ? "firstmate" : "crewmate",
    title: "Run the Windows check on your runner?",
    body: "<p>The check runs on your Windows runner.</p>",
    actions,
  } as Card;
}

/** The record of the card's own task, which is what the host reads beside a card. */
function recordOf(
  kind: RecordKind,
  captainAction: boolean,
  standing: boolean,
  taskId: string,
): TaskRecord {
  return {
    id: taskId,
    key: "INF-2",
    status: kind === "closed" ? "done" : "active",
    kind: kind === "open-answer-plan" ? "plan" : "work",
    delivery: {
      ...(captainAction ? { captainAction: { requirements: [] } } : {}),
      ...(standing ? { mergeAuthorization: { status: "standing" } } : {}),
    },
  } as unknown as TaskRecord;
}

/** The rule above, worked out from its sentence alone. */
function allowed(facts: {
  caller: PutOffCaller;
  card: CardKind;
  record: RecordKind;
  captainAction: boolean;
  merge: boolean;
  standing: boolean;
  answersMessage: number | undefined;
  waitingOn: number | undefined;
  interim: boolean;
  settles: boolean;
  signsOff: boolean;
}): boolean {
  const authored =
    facts.caller.actor === "firstmate"
      ? facts.card === "firstmate"
      : (facts.card === "own" || facts.card === "other-task") &&
        facts.caller.taskId === (facts.card === "other-task" ? OTHER : TASK) &&
        facts.record === "open-work";
  const appsOwnStep = facts.card === "host" || facts.card === "host-effect" || facts.captainAction;
  return (
    authored &&
    facts.answersMessage !== undefined &&
    facts.answersMessage === facts.waitingOn &&
    !facts.interim &&
    !facts.settles &&
    !facts.signsOff &&
    !appsOwnStep &&
    !(facts.merge && facts.standing)
  );
}

describe("who may put a card off by a reply", () => {
  it("allows exactly the cases the rule allows, over every combination of the facts it reads", () => {
    let cases = 0;
    let allowedCases = 0;
    const wrong: string[] = [];
    for (const caller of CALLERS)
      for (const card of CARD_KINDS)
        for (const record of RECORDS)
          for (const captainAction of BOOLS)
            for (const merge of BOOLS)
              for (const standing of BOOLS)
                for (const answersMessage of MESSAGES)
                  for (const waitingOn of [undefined, 5])
                    for (const interim of BOOLS)
                      for (const settles of BOOLS)
                        for (const signsOff of BOOLS) {
                          const facts = {
                            caller,
                            card,
                            record,
                            captainAction,
                            merge,
                            standing,
                            answersMessage,
                            waitingOn,
                            interim,
                            settles,
                            signsOff,
                          };
                          const refusal = putOffRefusal({
                            caller,
                            card: cardOf(card, merge),
                            record: recordOf(
                              record,
                              captainAction,
                              standing,
                              card === "other-task" ? OTHER : TASK,
                            ),
                            answersMessage,
                            waitingOn,
                            interim,
                            settles,
                            signsOff,
                          });
                          cases += 1;
                          const want = allowed(facts);
                          if (want) allowedCases += 1;
                          if ((refusal === undefined) !== want)
                            wrong.push(`${JSON.stringify(facts)} -> ${refusal ?? "allowed"}`);
                        }
    expect(wrong.slice(0, 5)).toEqual([]);
    // 3 callers, 6 cards, 3 records, 3 messages, 2 waits and six yes-or-no facts.
    expect(cases).toBe(3 * 6 * 3 * 3 * 2 * 2 ** 6);
    expect(allowedCases).toBeGreaterThan(0);
  });
});
