import { type Card, type CardMessage, cardAnswerer } from "@shared/cards";
import type { FmEvent } from "@shared/events";
import { readCatalog } from "@shared/reads";
import { nowOf } from "@shared/taskFacts";
import type { TaskDetail } from "@shared/tasks";
import { useEffect, useState } from "react";
import { firstmateReadApi } from "../plugins/reads/appExecutor";
import { type ReadApi, ReadExecutor } from "../plugins/reads/executor";

/**
 * What the crewmate is doing on the captain's reply, from its task record:
 * its Now line (`nowOf`, docs/task-record.md "The Now line") when that
 * doing came at or after the captain's newest line on the thread, else
 * nothing - a doing from before the reply is not work on it (INF-990
 * friction 3).
 */
export function replyDoing(
  detail: Pick<TaskDetail, "activityLog" | "said"> | undefined,
  messages: readonly CardMessage[],
): string | undefined {
  const asked = messages.findLast((message) => message.who === "captain");
  if (!detail || !asked) return undefined;
  const now = nowOf(detail.activityLog, detail.said ?? null);
  return now && now.at >= asked.at ? now.text : undefined;
}

/** The crewmate's own events that can move its Now line: a call, a model response, a record line. */
const OWN_DOINGS: ReadonlySet<FmEvent["type"]> = new Set([
  "tool_start",
  "tool_end",
  "turn_end",
  "task_event",
  "task_changed",
]);

/**
 * `tasks.detail` as the working row reads it: re-read on its own
 * crewmate's events alone. The catalog's entry also re-reads on board
 * moves that touch its rows, on a push that changed one of its own cards
 * and on a model response of a task under it, which the record needs for
 * its Cards row and its family's spend. A long-running crewmate's whole
 * record can be 4 MB and take 50 to 100 ms of the home's processor time to
 * build and answer, and a busy computer pushes about once a second, so each
 * such re-read would cost that again for as long as the crewmate works.
 */
export const replyDoingReads = {
  "tasks.detail": {
    ...readCatalog["tasks.detail"],
    invalidate: {
      events: (event: FmEvent, args: { id: string }) =>
        OWN_DOINGS.has(event.type) && "taskId" in event && event.taskId === args.id,
    },
  },
};

/**
 * Claude can report a call before its transcript holds it
 * (`RecordCopy.growing`), and the Now line reads that transcript, so a read
 * on the call's start alone can miss the call for as long as it runs. A
 * call still open this long after it started is read once more.
 */
export const CALL_LANDS_MS = 1_000;

/** `api` with each call's start heard again `CALL_LANDS_MS` later, unless that call ended first. */
export function replyDoingApi(api: ReadApi): ReadApi {
  return {
    ...api,
    onEvent: (listener) => {
      const open = new Map<string, ReturnType<typeof setTimeout>>();
      const detach = api.onEvent((event) => {
        listener(event);
        if (event.type !== "tool_start" && event.type !== "tool_end") return;
        clearTimeout(open.get(event.callId));
        open.delete(event.callId);
        if (event.type === "tool_end") return;
        open.set(
          event.callId,
          setTimeout(() => {
            open.delete(event.callId);
            listener(event);
          }, CALL_LANDS_MS),
        );
      });
      return () => {
        detach();
        for (const timer of open.values()) clearTimeout(timer);
      };
    },
  };
}

let executor: ReadExecutor | undefined;

function replyDoingExecutor(): ReadExecutor {
  executor ??= new ReadExecutor(
    replyDoingApi(firstmateReadApi()),
    replyDoingReads as unknown as ConstructorParameters<typeof ReadExecutor>[1],
  );
  return executor;
}

/**
 * The task whose record the working row reads: a crewmate's card the
 * captain replied under, while its crewmate works. Anywhere else
 * `replyDoing` names nothing, so nothing is read.
 */
export function replyDoingTask(
  card: Pick<Card, "author" | "taskId" | "replies" | "answeredBy">,
  messages: readonly CardMessage[],
  working: boolean,
): string | undefined {
  if (!working || cardAnswerer(card) !== "crewmate") return undefined;
  return messages.some((message) => message.who === "captain") ? card.taskId : undefined;
}

/** A task's record, read live through `replyDoingExecutor` while `taskId` names one. */
function useDoingDetail(taskId: string | undefined): TaskDetail | undefined {
  const [read, setRead] = useState<{ id: string; detail: TaskDetail }>();
  useEffect(() => {
    if (!taskId) return;
    return replyDoingExecutor().subscribe(
      "tasks.detail",
      { id: taskId },
      {
        onValue: (value) => setRead({ id: taskId, detail: value as TaskDetail }),
        onError: () => {},
      },
    );
  }, [taskId]);
  return taskId && read?.id === taskId ? read.detail : undefined;
}

/**
 * The working row's doing for a crewmate's card while its turn runs, read
 * live off the task record (`replyDoingReads` through `replyDoingApi`,
 * which re-read on each of the crewmate's calls).
 */
export function useReplyDoing(
  card: Pick<Card, "author" | "taskId" | "replies" | "answeredBy">,
  messages: readonly CardMessage[],
  working: boolean,
): string | undefined {
  const detail = useDoingDetail(replyDoingTask(card, messages, working));
  return detail ? replyDoing(detail, messages) : undefined;
}

/**
 * When the crewmate's running turn began: the start of the record's newest
 * working span (`crew-turn`) while that span still reaches the read's end,
 * else nothing.
 */
export function runningTurnStart(time: TaskDetail["time"]): number | undefined {
  const span = time?.lanes.find((lane) => lane.lane === "working")?.spans.at(-1);
  return time && span && span.to >= time.to ? span.from : undefined;
}

/**
 * What the crewmate is doing in its running turn, for the working row on a
 * card with no thread yet (docs/card-threads.md, "Working before a
 * thread"): its Now line once it is no older than the turn's start, else
 * nothing - a doing from an earlier turn is not this one's.
 */
export function turnDoing(
  detail: Pick<TaskDetail, "activityLog" | "said" | "time"> | undefined,
): string | undefined {
  const start = runningTurnStart(detail?.time);
  if (!detail || start === undefined) return undefined;
  const now = nowOf(detail.activityLog, detail.said ?? null);
  return now && now.at >= start ? now.text : undefined;
}

/** `turnDoing` for `taskId`'s crewmate, read live while it works. */
export function useTurnDoing(taskId: string | undefined): string | undefined {
  return turnDoing(useDoingDetail(taskId));
}
