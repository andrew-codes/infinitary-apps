import { z } from "zod";
import type { ActionLine } from "./actions";
import {
  BATCH_CONTROLS,
  type BatchAnswer,
  type BatchControl,
  batchAnswerSchema,
  nextBatchAt,
  pauseAfter,
} from "./batches";
import { englishOf, type SaidPart, saidPart } from "./i18n/said";
import type { RepoView } from "./repos";

/** What a held batch's answer did, as its Activity line says it (`donePart`). */
function batchAnswerDone(v: Record<string, unknown>): SaidPart {
  const answer = v.answer as BatchAnswer;
  return answer.action === "try-again"
    ? saidPart("feedBatchAnswerTryAgain")
    : saidPart("feedBatchAnswerSendBack", { count: answer.changes.length });
}

/**
 * What a batch control did to the project and the batch as they stood (`trailOf`), as its
 * Activity line says it (`donePart`).
 */
function batchControlDone(v: Record<string, unknown>): SaidPart {
  const project = v.name as string;
  switch (v.control as BatchControl["control"]) {
    case "start-now":
      return saidPart("feedBatchControlStartNow", { project });
    case "pause":
      return saidPart("feedBatchControlPause", { project });
    case "resume":
      return saidPart("feedBatchControlResume", { project });
    case "stop":
      return v.number === undefined
        ? saidPart("feedBatchControlStopOpen", { project })
        : saidPart("feedBatchControlStop", { project, number: String(v.number) });
  }
}

/**
 * The catalog lines for a batched project's batches (docs/forge.md, "Batch
 * controls"): the held batch's answer, and the controls the Batches panel and
 * the first mate share.
 */
export const batchLines = {
  "project-batch-answer": {
    area: "projects",
    tier: "judgment",
    change: "inf:repos:batch-answer",
    current: "inf:repos:list",
    value: z.strictObject({ repoId: z.string().min(1), answer: batchAnswerSchema }),
    // i18n-exempt: served to the first mate, a model, never shown
    line: "Try a project's held batch of the captain's approved changes again on your own judgment, with its approved fix and nothing else from the line; or send changes back from it, each by its taskId with the captain's reason, only on their own words. head is the held version.",
    toRequest: (v) => [v.repoId, v.answer],
    readValue: (c) => ({
      held: (c as RepoView[])
        .filter((repo) => repo.batch?.open?.hold)
        .map(({ id, name, batch }) => ({ id, name, batch: batch?.open })),
    }),
    done: (v) => englishOf(batchAnswerDone(v)),
    donePart: batchAnswerDone,
  },
  "project-batch-control": {
    area: "projects",
    tier: "asked",
    change: "inf:repos:batch-control",
    current: "inf:repos:list",
    value: z
      .strictObject({
        repoId: z.string().min(1),
        control: z.enum(BATCH_CONTROLS),
        head: z.string().min(1).optional(),
      })
      .refine((v) => (v.control === "stop") === (v.head !== undefined), {
        // i18n-exempt: served to the first mate, a model, never shown
        message: "stop names the open batch's head; the other controls name none",
      }),
    // i18n-exempt: served to the first mate, a model, never shown
    line: "Control a batched project's batches when asked: start-now forms the next batch from the changes in line that already fit without waiting for the gap; pause holds new batches past the gap until resume or start-now; resume lets the next one form once the gap passed; stop closes the open batch's pull request at head, its changes go back in line with their approvals, and new batches pause. start-now, pause and resume are saved and answered at once, before the batch forms; a start that fails wakes you. A held batch takes project-batch-answer instead.",
    toRequest: (v) => [
      v.repoId,
      v.control === "stop" ? { control: "stop", head: v.head } : { control: v.control },
    ],
    readValue: (c) => ({
      batched: (c as RepoView[])
        .filter((repo) => repo.kind === "project" && repo.delivery === "queue-pr")
        .map(({ id, name, batchGap, batch, batchAsks }) => {
          const open = batch?.open;
          const start = batchAsks?.waiting.find((ask) => ask.control === "start-now");
          return {
            id,
            name,
            waiting: batch?.line.length ?? 0,
            gap: batchGap ?? null,
            nextBatchAt: (batch && nextBatchAt(batch, batchGap ?? undefined)) ?? null,
            paused: pauseAfter(batch, batchAsks)?.at ?? null,
            ...(start && !open ? { starting: start.at } : {}),
            ...(batchAsks?.failed
              ? { startFailed: { at: batchAsks.failed.at, reason: batchAsks.failed.reason } }
              : {}),
            open: open
              ? {
                  number: open.number ?? null,
                  state: open.hold
                    ? "held"
                    : open.queued === open.head || open.unconfirmed
                      ? "merging"
                      : "checking",
                  head: open.head,
                }
              : null,
          };
        }),
    }),
    // The feed names the project and the batch as they stood, which the read after no longer shows.
    trailOf: (args, _result, before) => {
      const [repoId, control] = args as [string, BatchControl];
      const repo = (before as RepoView[] | undefined)?.find((entry) => entry.id === repoId);
      return {
        name: repo?.name ?? repoId,
        control: control.control,
        ...(control.control === "stop" && repo?.batch?.open?.number !== undefined
          ? { number: repo.batch.open.number }
          : {}),
      };
    },
    done: (v) => englishOf(batchControlDone(v)),
    donePart: batchControlDone,
  },
} as const satisfies Record<string, ActionLine>;
