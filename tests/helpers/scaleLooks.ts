import { quietLookOnce } from "@core/orchestrator/quietLook";
import type { InboxStore } from "@core/storage/inboxStore";
import type { UsageStore } from "@core/storage/usageStore";
import { seedTask } from "@core/tasks/seedTask";
import type { TaskService } from "@core/tasks/taskService";
import { emptyValidation, liveValidationSchema } from "@shared/liveValidation";
import { CLAUDE_PROVIDER_ID } from "@shared/providers";
import { seedDelivery } from "./taskDelivery";

/**
 * The quiet looks' population for the scale check (`quietLook.ts`): Claude
 * crewmates waiting on a timed hold and reviewers waiting on their builders,
 * each with a conversation's worth of usage ledger rows, so the minute pass
 * that sends looks reads the ledger as it does on a record with open work.
 * No look is sent: every waiting task ends its decision on a different
 * branch, and the reviewer whose look is due already had it for that request.
 */

const MINUTE = 60_000;
/** Ledger rows of one open conversation: more than the look reads (`LOOK_READINGS`). */
export const CONVERSATION_ROWS = 60;
/** Ledger rows a closed task left behind, which no look reads. */
export const CLOSED_ROWS = 5;
const CLAUDE = { provider: CLAUDE_PROVIDER_ID, id: "claude-opus-5-5" };
const CODEX = { provider: "openai-codex", id: "gpt-5.5" };
const HEAD = "a".repeat(40);

type Last = {
  /** Minutes before `now` that the conversation's last request began. */
  ago: number;
  lifetime?: "1h" | "5m";
  model?: { provider: string; id: string };
  /** The conversation's newest rows are this many quiet looks in a row. */
  looks?: number;
};

/**
 * One conversation's rows, oldest first, two minutes apart up to its last
 * request. A look's row reads the turn before it from the cache.
 */
export function seedConversation(usage: UsageStore, taskId: string, now: number, last: Last) {
  const newest = now - last.ago * MINUTE;
  const looks = last.looks ?? 0;
  // Row 0 is the newest; the looks before it came about 55 minutes apart.
  const before = (row: number) =>
    row < looks ? row * 55 : Math.max(0, looks - 1) * 55 + (row - Math.max(0, looks - 1)) * 2;
  for (let row = CONVERSATION_ROWS - 1; row >= 0; row -= 1) {
    const look = row < looks ? looks - row : undefined;
    const started = newest - before(row) * MINUTE;
    usage.record({
      taskId,
      accountId: "claude-account",
      model: last.model ?? CLAUDE,
      usage: {
        input: 6,
        output: look ? 30 : 900,
        cacheRead: 41_200 + row,
        cacheWrite: look ? 200 : 1_800,
        cacheLifetime: row === 0 ? (last.lifetime ?? "1h") : "1h",
      },
      requestStartedAt: started,
      ...(look ? { quietLook: look } : {}),
      at: started + 20_000,
    });
  }
  return newest;
}

/** A closed task's few rows, from before the look's window. */
export function seedClosedReadings(usage: UsageStore, taskId: string, at: number) {
  for (let row = 0; row < CLOSED_ROWS; row += 1)
    usage.record({
      taskId,
      accountId: "claude-account",
      model: CLAUDE,
      usage: { input: 6, output: 900, cacheRead: 41_200, cacheWrite: 1_800, cacheLifetime: "1h" },
      requestStartedAt: at + row * 2 * MINUTE,
      at: at + row * 2 * MINUTE + 20_000,
    });
}

/**
 * The waiting crewmates, each held by the first mate until later than its
 * cache's hour, in turn: a last request too recent for a look, a run of
 * looks that rests, a last cache write of five minutes, and a conversation
 * on another provider. Each reads its ledger rows to decide.
 */
export function seedWaitingCrew(
  tasks: TaskService,
  usage: UsageStore,
  ids: readonly string[],
  now: number,
) {
  const states: [Last, ...Last[]] = [
    { ago: 10 },
    { ago: 52, looks: 4 },
    { ago: 52, lifetime: "5m" },
    { ago: 52, model: CODEX },
  ];
  ids.forEach((id, index) => {
    seedTask(tasks, { id, title: `Waiting work ${index}`, status: "idle" });
    // A start clears a seeded gate, so the hold goes on after it, as the first mate's does.
    tasks.placement.setGate(id, {
      kind: "at-time",
      until: now + 3 * 60 * MINUTE,
      reason: "The nightly build",
    });
    seedConversation(usage, id, now, states[index % states.length] ?? states[0]);
  });
}

/**
 * Builders and their reviewers, each reviewer waiting for its builder's
 * answer: in turn, to findings whose look is due and already went for its
 * last request, and to a block whose last request is too recent for one.
 */
export function seedWaitingReviews(
  tasks: TaskService,
  usage: UsageStore,
  inbox: Pick<InboxStore, "recordOnce">,
  pairs: number,
  now: number,
): { ids: string[]; due: number } {
  const ids: string[] = [];
  let due = 0;
  for (let pair = 0; pair < pairs; pair += 1) {
    const builder = `builder-${pair}`;
    const review = `review-${pair}`;
    const findings = pair % 2 === 0;
    seedTask(tasks, { id: builder, title: `Reviewed work ${pair}`, status: "idle" });
    seedTask(tasks, {
      id: review,
      title: `Review of reviewed work ${pair}`,
      status: "idle",
      parentId: builder,
      shape: { kind: "review" },
    });
    const at = now - (findings ? 52 : 20) * MINUTE;
    seedDelivery(tasks, builder, {
      headSha: HEAD,
      reviewVerdict: findings ? "findings" : "blocked",
      reviewedAt: at,
      liveValidation: liveValidationSchema.parse({
        ...emptyValidation(),
        reviews: [
          {
            kind: "review",
            head: HEAD,
            revision: 0,
            code: findings ? "findings" : "blocked",
            ...(findings
              ? {
                  findings: [
                    {
                      id: "F1",
                      severity: "warning",
                      text: "The meter reads before the flush.",
                      action: "auto-fix",
                    },
                  ],
                }
              : {}),
            coverage: "complete",
            coverageReason: "The change has no running surface.",
            effects: [],
            omitted: [],
            verdict: "inconclusive",
            reason: "The code is not clear yet.",
            reviewer: review,
            at,
            scenarioRevision: 0,
          },
        ],
      }),
    });
    seedDelivery(tasks, review, { headSha: HEAD });
    seedConversation(usage, builder, now, { ago: 5 });
    const started = seedConversation(usage, review, now, { ago: findings ? 52 : 20 });
    if (findings) {
      inbox.recordOnce(review, quietLookOnce(started));
      due += 1;
    }
    ids.push(builder, review);
  }
  return { ids, due };
}
