import { seedProject } from "@core/workspace/seedProject";
import { onStage } from "@shared/cards";
import { isReviewAdvice, REVIEW_ADVICE_ACTION } from "@shared/reviewAdvice";
import { expect, vi } from "vitest";
import {
  endTurn,
  fakeCrewmate,
  intentOf,
  reportTurn,
  reviewTurn,
  type SetupExtras,
  setup,
  tick,
} from "./crewHarness";
import { scratchDir } from "./scratchDirs";

/** The version the review and its findings read. */
export const FINDING_HEAD = "0123456789abcdef0123456789abcdef01234567";

/** The model routing gives every crewmate here; a line names a model without a display name by its id. */
export const BENCH_MODEL = "mock-1";

/** A reviewer's Review finding card as reviewers write one: one question with its options. */
export const FINDING_CARD = {
  id: "evening-tide",
  title: "The tide board skips the evening tide",
  body: [
    "<p>On days with three tides the board posts only the first two.</p>",
    "<fieldset><legend>What should the board do?</legend>",
    '<label><input type="radio" name="tide" value="fix" required data-inf-recommended> Post every tide</label>',
    '<label><input type="radio" name="tide" value="as-built" data-inf-current> Leave the first two</label>',
    '<label><input type="radio" name="tide" value="other" data-inf-write-in> Something else</label>',
    "</fieldset>",
  ].join(""),
  actions: [
    { id: "send", label: "Send my choice", default: true },
    { id: "later", label: "Decide later" },
  ],
};

/** Advice that disagrees with the card: it would leave the board, and offers a smaller fix. */
export const ADVISED = {
  verdict: "advised",
  questions: [
    {
      question: "tide",
      correct: "partly",
      evidence: "src/board.ts:40 drops the third tide only in winter.",
      pick: "winter-only",
      new_options: [{ id: "winter-only", label: "Post the third tide in winter", size: "small" }],
      why: "It fixes the days the board is wrong and changes nothing else.",
    },
  ],
  blocked_reason: "",
};

export const ADVICE_BLOCKED = {
  verdict: "blocked",
  questions: [],
  blocked_reason: "the card file was empty",
};

/**
 * A builder with committed work, its independent review with one finding for
 * the captain, and that reviewer's card up on the stack, all on the real
 * supervisor with stand-in conversations.
 */
export async function reviewedFinding(
  over: {
    card?: Record<string, unknown>;
    advisors?: ReturnType<typeof fakeCrewmate>[];
    extras?: SetupExtras;
  } = {},
) {
  const builder = fakeCrewmate();
  const reviewer = fakeCrewmate();
  const advisors = over.advisors ?? [fakeCrewmate(), fakeCrewmate(), fakeCrewmate()];
  const h = setup(builder, {
    crewmates: [reviewer, ...advisors],
    routedModel: { provider: "fm-mock", id: BENCH_MODEL },
    ...over.extras,
  });
  seedProject(h.db, {
    id: "harbor",
    name: "harbor",
    path: scratchDir("infinitary-harbor-"),
    origin: "https://github.com/harbor-co/harbor.git",
    delivery: "direct-pr",
  });
  const { taskId: builderId } = await h.supervisor.intake.commission({
    title: "Post the tide board",
    intent: intentOf("post every tide on the harbor board each morning"),
    repoId: "harbor",
    shape: { rigor_ask: "reviewed" },
  });
  await tick();
  await reportTurn(builder, builderId, "The board posts the morning's tides.");
  vi.mocked(h.workspace.branchHead).mockResolvedValue(FINDING_HEAD);
  const { taskId: reviewId } = await h.supervisor.intake.commission({
    title: "Review the tide board",
    intent: intentOf("post every tide on the harbor board each morning"),
    repoId: "harbor",
    shape: { review_of: builderId },
  });
  await tick();
  await reviewTurn(h, reviewer, 1, reviewId, "One finding for the captain.", {
    code: "findings",
    findings: [
      {
        id: "F1",
        severity: "warning",
        file: "src/board.ts",
        line: 40,
        text: "the board drops a day's third tide",
        action: "ask-user",
      },
    ],
    risk: { level: "medium", why: "one production line moves." },
  });
  const emit = async (card: Record<string, unknown>) => {
    await h.specs[1]?.onCard?.(card as never);
  };
  await emit({ ...FINDING_CARD, ...over.card });
  await endTurn(reviewer, reviewId, "The card is up.");
  await tick();
  // The snapshot is what every window and phone reads.
  const shown = () => h.supervisor.cards.snapshot().find((card) => card.reviewTaskId === reviewId);
  const cardId = shown()?.id ?? "";
  const advices = () =>
    h.tasks.graph.children(reviewId).filter((child) => isReviewAdvice(child.shape));
  const stacked = () => {
    const card = shown();
    return card !== undefined && onStage(card);
  };
  const press = (words?: string, value?: Record<string, unknown>) =>
    h.supervisor.cardActions.act(cardId, REVIEW_ADVICE_ACTION, "chrome", {
      answers: words ? [{ name: "anything_else", values: [], changed: true, written: words }] : [],
      ...value,
    });
  const conversationOf = (adviceId: string) => {
    const spec = h.specs.findIndex((entry) => entry.taskId === adviceId);
    const advisor = advisors[spec - 2];
    return spec > 1 && advisor ? { spec, advisor } : undefined;
  };
  /**
   * Until the newest advisor hears its brief. Its start reads the card's file
   * from disk, which the fake clock alone does not finish, so the wait is
   * bounded by the real clock (`hrtime`, which the fake timers leave alone)
   * while the fake clock moves at most 40 ticks.
   */
  const briefed = async (): Promise<string> => {
    const brief = () => {
      const id = advices().at(-1)?.id;
      return id ? conversationOf(id)?.advisor.promptCalls[0] : undefined;
    };
    const deadline = process.hrtime.bigint() + 20_000_000_000n;
    for (let round = 0, ticks = 0; brief() === undefined; round += 1) {
      if (process.hrtime.bigint() > deadline) break;
      await new Promise((resolve) => setImmediate(resolve));
      if (round % 50 === 0 && ticks < 40) {
        ticks += 1;
        await tick();
      }
    }
    expect(brief(), "the advisor never heard its brief").toBeDefined();
    return brief() ?? "";
  };
  /** The running advice reports this verdict. */
  const verdict = async (result: Record<string, unknown> = ADVISED) => {
    const advice = advices().find((child) => h.tasks.get(child.id)?.status === "active");
    const open = advice && conversationOf(advice.id);
    if (!advice || !open) throw new Error("no advice runs");
    await h.specs[open.spec]?.onReport?.("Advised on the finding.", undefined, { result });
    await reportTurn(open.advisor, advice.id, "Advised on the finding.");
    await tick();
  };
  const closeReview = async () => {
    await h.supervisor.settling.closing.closeTask(reviewId, {
      status: "done",
      reason: "finished",
      actor: "host",
    });
    await tick();
  };
  const run = () =>
    h.tasks.get(builderId)?.delivery?.reviewAdvice?.find((entry) => entry.cardId === cardId)?.run;
  return {
    ...h,
    builder,
    reviewer,
    builderId,
    reviewId,
    cardId,
    emit,
    shown,
    stacked,
    advices,
    press,
    briefed,
    verdict,
    closeReview,
    run,
  };
}
