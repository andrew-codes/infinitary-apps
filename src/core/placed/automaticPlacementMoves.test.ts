import type { DecisionAnswer } from "@shared/decisions";
import { describe, expect, it } from "vitest";
import { macMini, pickWorld } from "../../../tests/helpers/automaticPlacementWorld";
import { seedTask } from "../tasks/seedTask";
import { computerChooser } from "./computerChoice";

/**
 * INF-16603's plan, part 3: waiting work moves only "to a computer that may
 * take it". The standing directions say which computer may, and the captain's
 * words on that plan are that "either Jev or chat models can make decisions",
 * so a move asks the question a start asks, of whichever model answers, and
 * an unsure or failed answer moves nothing while a direction applies.
 */
const CODE = "Coding work runs on this MacBook, never on the Mac mini.";
const answered = (value: string): DecisionAnswer => ({
  outcome: "answered",
  value,
  version: "cc-x",
});
const UNSURE: DecisionAnswer = { outcome: "abstained", value: "unsure", version: "cc-x" };

/** A started task here whose run waits, the Mac mini the one computer with room. */
async function target(
  native: boolean,
  answer: (question: string, about: string) => DecisionAnswer | undefined,
  { allowed = true, directions = [CODE] }: { allowed?: boolean; directions?: string[] } = {},
) {
  let asks = 0;
  const w = pickWorld(
    computerChooser(
      {
        allowsUse: () => allowed,
        active: () => ({ native }),
        decide: async (_caller, _state, questions) => {
          asks += 1;
          return Object.fromEntries(
            Object.entries(questions).flatMap(([id, question]) => {
              const given = answer(id, JSON.stringify(question));
              return given ? [[id, given]] : [];
            }),
          );
        },
      },
      { applying: () => directions.map((text) => ({ text })) } as unknown as Parameters<
        typeof computerChooser
      >[1],
    ),
  );
  try {
    const record = seedTask(w.tasks, {
      id: "ledger-footer",
      title: "Fix the ledger footer",
      repoId: "repo-ledger",
      status: "running",
      branch: "inf/ledger-footer",
      sessionFile: "/sessions/ledger-footer.jsonl",
    });
    const to = [{ computerId: macMini.id, roomFor: 2 }];
    const first = await w.placement.moveTarget(record, to);
    const again = await w.placement.moveTarget(record, to);
    expect(again).toEqual(first);
    return { to: typeof first === "string" ? first : first.computerId, asks };
  } finally {
    w.dispose();
  }
}

describe("where a waiting task may move, by a native decision model such as Jev", () => {
  it("goes to the computer with room when no direction decides, asking once", async () => {
    expect(await target(true, () => answered("usual"))).toEqual({ to: macMini.id, asks: 1 });
  });

  it("stays when the directions keep such work on its computer though that is busy", async () => {
    // The two-question version names a computer by its option, then says to wait for it.
    const answer = (question: string, about: string) =>
      question === "computer"
        ? answered(/"(on[a-z]*)":"This task belongs on Kun's MacBook Pro/.exec(about)?.[1] ?? "")
        : answered("wait");
    expect((await target(true, answer)).to).toBe("stays");
  });

  it("stays on an unsure or failed answer", async () => {
    expect((await target(true, () => UNSURE)).to).toBe("unsure");
    expect((await target(true, () => undefined)).to).toBe("unsure");
  });
});

describe("where a waiting task may move, by a chat model", () => {
  const signals = (mini: DecisionAnswer) => (question: string, about: string) =>
    question.startsWith("can")
      ? answered("yes")
      : question.startsWith("dir")
        ? about.includes("Mac mini now")
          ? mini
          : answered("none")
        : answered(question === "because" ? "directiona" : "neither");

  it("goes there when the directions allow it", async () => {
    expect(await target(false, signals(answered("none")))).toEqual({ to: macMini.id, asks: 1 });
  });

  it.each([
    ["never allow it there", answered("avoid"), "stays"],
    ["do not allow it there now", answered("notnow"), "stays"],
    ["are unclear about it", UNSURE, "unsure"],
  ])("does not move when the directions %s", async (_what, mini, to) => {
    expect((await target(false, signals(mini))).to).toBe(to);
  });
});

it("asks nothing with the computer use off, and the ordinary rules send it where there is room", async () => {
  expect(await target(true, () => undefined, { allowed: false })).toEqual({
    to: macMini.id,
    asks: 0,
  });
});

it("goes by the ordinary rules on a failed answer when no direction applies to its project", async () => {
  expect((await target(true, () => undefined, { directions: [] })).to).toBe(macMini.id);
});
