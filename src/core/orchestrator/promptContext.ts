import { CONNECTION_MAX_FRAME_BYTES } from "@shared/connection";
import { FIRST_REQUEST_ID, orderFrameBytes, shortestChannel } from "../connection/orderFrame";
import { renderDirections } from "../knowledge/directions";
import { capWithOverflow } from "../overflow";
import {
  CREWMATE_NO_OTHER_COMPUTERS,
  crewmateComputersNote,
  crewmateTimeBudgetNote,
  crewmateTimeZoneNote,
} from "../pi/piResources";
import { promptOrderArgs } from "../placed/placedSession";
import { crewmateFoldersNote } from "../prompts/crewGuides";
import { formatServedLocalTime } from "../prompts/timeZone";
import { SESSION_COMPACTION, summaryCompaction } from "../session/compaction";
import { LOCAL_MACHINE_ID, type SessionCompaction } from "../session/session";
import { INBOX_ATTEMPT_MAX } from "../storage/inboxStore";
import type { CrewCore } from "./crewCore";
import { servesDirections } from "./crewDirections";
import type { TaskRuntime } from "./crewRuntime";
import { persistentAskFor } from "./persistentAsk";
import { PENDING_RESPONSES_END, PENDING_RESPONSES_OPENING } from "./reportWakes";
import {
  type GuidanceUnfit,
  guidanceOf,
  keptReportNote,
  laneTurnText,
  remarkGuidance,
  rowAttachments,
} from "./wakes";

/**
 * What a started task in the backlog hears with words sent to it (INF-2062):
 * it answers them and stays there, since only a Start picks it up again.
 */
// i18n-exempt: served to the crewmate's model
export const BACKLOG_STEER_LINE =
  "This task waits in the backlog: answer what follows, then stop and wait. Do not carry on with the work until it is started again.";

/** What a crewmate prompt carries around the lane's lines (`CrewTurns.runTurn`). */
export type PromptParts = {
  /** The task's key, or its id, naming it in the pending-requests block. */
  label: string;
  /** A renewed conversation's reason, then a report the last turn kept, ahead of the lines. */
  leading?: string;
  kept?: string;
  /** The line telling a fold since the last input (`crewFolds.ts`), ahead of the lines. */
  fold?: string;
  lane: string;
  /** The rows whose lines `lane` holds, and every row the prompt carries. */
  laneIds: readonly number[];
  ids: readonly number[];
  directions?: string;
  /** The captain's computers, whole, when the conversation does not hold the current list. */
  computers?: string;
  /** The captain's time zone, when the conversation does not hold its current offset. */
  timeZone?: string;
  /** The task's own folders, when the conversation does not hold them (`foldersNoteFor`). */
  folders?: string;
  /** A Persistent turn's time budget, on every such turn (`timeBudgetNoteFor`). */
  timeBudget?: string;
  assignment?: string;
  /**
   * Whether the conversation already holds this pending-requests snapshot, named by its requests'
   * own lines: it is then left out, as a held set of directions is (`crewDirections.ts`).
   */
  holdsPending?: (snapshot: string) => boolean;
};

/**
 * The prompt's whole text and where its lines end. One writer for a prompt sent and for one
 * weighed again after its computer's link refused it (`candidateFrameBytes`), so both measure the
 * same words; `measure` writes no overflow file.
 */
export function composePrompt(
  core: CrewCore,
  taskId: string,
  parts: PromptParts,
  measure = false,
): { served: string; lane: number; pending?: string } {
  let served = [parts.leading, parts.kept, parts.fold, parts.lane]
    .filter((part) => part !== undefined)
    .join("\n\n");
  const lane = served.length;
  // A captain question someone else answered while this steer waited is
  // told now, so its answerer does not answer it twice ("Shared cards").
  for (const answered of answeredWhileQueued(core, parts.laneIds)) served += `\n\n${answered}`;
  if (parts.directions) served += `\n\n${parts.directions}`;
  if (parts.folders) served += `\n\n${parts.folders}`;
  if (parts.computers) served += `\n\n${parts.computers}`;
  if (parts.timeZone) served += `\n\n${parts.timeZone}`;
  if (parts.timeBudget) served += `\n\n${parts.timeBudget}`;
  // A request already in this prompt's guidance is served there once.
  // Only other pending requests need the recovery-context snapshot.
  const requests = core.facts
    .pendingRequestsBeside(taskId, parts.ids)
    .map((request) => `${request.id}: ${request.body}`)
    .join("\n\n");
  // Named by the requests' lines, not the served block: a long one's overflow file is new each time.
  const pending = requests && !parts.holdsPending?.(requests) ? requests : undefined;
  // i18n-exempt: the recovery-context snapshot is served to the crewmate's model
  if (pending)
    served += `${PENDING_RESPONSES_OPENING}${parts.label} after context loss):\n${capWithOverflow(pending, "pending-responses", { measure })}${PENDING_RESPONSES_END}`;
  // i18n-exempt: the review assignment is served to the crewmate's model
  if (parts.assignment)
    served += `\n\nCurrent review assignment (supersedes earlier heads):\n${parts.assignment}`;
  return { served, lane, ...(pending ? { pending } : {}) };
}

/** The mark a row would go back under, with its approval scope (`KeptApproval.resendStranded`). */
export type Remark = { mark: number; scope?: string };

/**
 * The frame bytes on its computer's link of the order that would carry lane row `id` alone now, as
 * it goes back on the lane (`InboxStore.putBack`): its line under `remark` when given, with no
 * replay note for a cut turn, framed as its computer's link would frame it now, its next request id
 * and spelling of the channel included, whether or not a conversation is open there
 * (`CrewMachines.frameRoom`), or in the shortest envelope any link gives while none reaches it.
 * Other orders can grow the id before this one goes, so one it lets through can still be refused
 * there unsent. A running turn that takes steers takes the row as a native steer, its line alone
 * (`CrewWatch.sweepTaskLane`); otherwise the next prompt carries it, with a started task in the
 * backlog's lead, a renewed conversation's reason, a report the last turn kept, a fold still to
 * tell, the directions, its folders, the captain's computers, the other pending requests, the review
 * assignment and the home's summary rule. Read without claiming, telling or writing anything. A task with no
 * open conversation is weighed as its reopen serves it: the directions and the computers again, and
 * the fold its record still holds untold (`CrewSessions.foldToTellOnOpen`); a review assignment
 * counts as last served. `bare` weighs the shortest order any route makes of the line on any link:
 * a steer under the shortest id in the shortest spelling (`shortestChannel`).
 */
export function candidateFrameBytes(
  core: CrewCore,
  taskId: string,
  id: number,
  { remark, bare = false }: { remark?: Remark; bare?: boolean } = {},
): number {
  const row = core.options.inbox.get(id);
  if (!row) return 0;
  const facts =
    remark && row.facts ? remarkGuidance(row.facts, remark.mark, remark.scope) : row.facts;
  const lines = laneTurnText(core.sessions.withStandingNow(taskId, [{ ...row, facts, cuts: 0 }]));
  const refs = rowAttachments([row]);
  // Base64 data is written into JSON as it is, so each picture adds its encoded length to an
  // order whose own pictures carry no data.
  const pictures = refs.reduce((sum, ref) => sum + Math.ceil(ref.bytes / 3) * 4, 0);
  const images = refs.map((ref) => ({ mimeType: ref.mimeType, data: "" }));
  const frame = (
    channel: "inf:session:prompt" | "inf:session:steer",
    text: string,
    order: readonly number[],
    rule: SessionCompaction | undefined,
  ) =>
    orderFrameBytes(
      shortestChannel(channel),
      promptOrderArgs(
        // The order's name as `laneOrder` writes it, its random part as long.
        `rows:${order.join(",")}:00000000`,
        taskId,
        text,
        images,
        rule,
      ),
      FIRST_REQUEST_ID,
    ) +
    pictures +
    (bare ? 0 : (core.options.machines?.frameRoom?.(core.facts.machineOf(taskId), channel) ?? 0));
  if (bare || steersNow(core, taskId)) return frame("inf:session:steer", lines, [id], undefined);
  const task = core.tasks.get(taskId);
  const leading = core.sessions.withStandingNow(
    taskId,
    core.options.inbox
      .pending(taskId, core.now(), { maxAttempts: INBOX_ATTEMPT_MAX })
      .filter((other) => other.facts?.kind === "conversation-restart" && other.id !== id),
  );
  const report = core.options.tasks.turns.keptReport(taskId);
  const lane = core.facts.inBacklog(taskId) ? `${BACKLOG_STEER_LINE}\n\n${lines}` : lines;
  const ids = [...leading.map((other) => other.id), id];
  const fold = task?.session
    ? core.sessions.foldToTell(task)
    : core.sessions.foldToTellOnOpen(taskId);
  const { served } = composePrompt(
    core,
    taskId,
    {
      label: task?.key || core.options.tasks.get(taskId)?.key || taskId,
      ...(leading.length > 0 ? { leading: laneTurnText(leading) } : {}),
      ...(report && task?.keptReportTold !== report.eventId
        ? { kept: keptReportNote(report.summary) }
        : {}),
      ...(fold !== undefined ? { fold } : {}),
      lane,
      laneIds: [id],
      ids,
      directions: directionsFor(core, taskId, task),
      computers: computersNoteFor(core, taskId, task),
      timeZone: timeZoneNoteFor(core, taskId, task),
      folders: foldersNoteFor(core, taskId, task),
      timeBudget: timeBudgetNoteFor(core, taskId, task),
      assignment: task?.servedAssignment,
    },
    true,
  );
  return frame("inf:session:prompt", served, ids, summaryRule(core));
}

/**
 * Whether a row put back on the lane now goes into the running turn as a native steer, as
 * `CrewSteer.steerInternal` and `CrewWatch.sweepTaskLane` route the first mate's message and the
 * rows it puts back: a turn running there that takes steers, its lane neither held nor waiting in
 * the backlog.
 */
function steersNow(core: CrewCore, taskId: string): boolean {
  const task = core.tasks.get(taskId);
  if (!task?.session || task.turn.closing || !task.turn.busy || !task.turn.running) return false;
  if (core.facts.inBacklog(taskId) || core.facts.laneHeld(taskId)) return false;
  if (core.facts.outOfReach(taskId) || core.updates.heldForUpdate(taskId)) return false;
  return core.watch.takesSteersMidTurn(task);
}

/** The summary rule a crewmate's prompt carries now, as its session's spec reads it (`CrewSessions`). */
function summaryRule(core: CrewCore): SessionCompaction {
  const point = core.options.summaryPoint;
  return point ? summaryCompaction(point()) : SESSION_COMPACTION;
}

/**
 * What a link's refusal of lane row `id` says for good (`refused`): `bare` when its line alone, in
 * the shortest order any route makes of it, cannot pass its link (`overFrame`), `context` when it
 * could not only with what its order carried beside it, undefined when no link refused it since
 * it last went on the lane.
 */
export function refusedKind(core: CrewCore, taskId: string, id: number): GuidanceUnfit | undefined {
  const refused = guidanceOf(core.options.inbox.get(id)?.facts)?.refused;
  // Put back on a weight its link has not refused since, the row was not refused again.
  if (refused === undefined || refused.tried) return undefined;
  return overFrame(candidateFrameBytes(core, taskId, id, { bare: true })) ? "bare" : "context";
}

/** Whether an order of `bytes`, as `candidateFrameBytes` weighs it, is longer than one frame. */
export function overFrame(bytes: number): boolean {
  return bytes > CONNECTION_MAX_FRAME_BYTES;
}

/** What another writer already answered of the thread replies these rows carry. */
function answeredWhileQueued(core: CrewCore, inboxIds: readonly number[]): string[] {
  return inboxIds.flatMap((id) => {
    const facts = core.options.inbox.get(id)?.facts;
    if (facts?.kind !== "thread-reply" || facts.card.messageId === undefined) return [];
    const line = core.cards.answeredByContributor(facts.card.id, facts.card.messageId);
    if (!line?.contributor) return [];
    return [
      // i18n-exempt: a line of a crewmate's prompt, served to its model
      `On card "${facts.card.title}" (${facts.card.id}), ${line.contributor.label} already answered the captain's message ${facts.card.messageId} (message ${line.id}): "${line.text}" Do not answer it again; write on its thread only with something new, as a comment.`,
    ];
  });
}

/**
 * The everywhere and project directions a turn carries, or undefined when its
 * conversation already holds the current set. A task with no project still
 * carries the everywhere ones (the captain's pick on INF-10609's review).
 * A conversation on a computer that cannot say it folded is served them
 * on every turn (`CrewMachines.reportsFolds`).
 */
export function directionsFor(
  core: CrewCore,
  taskId: string,
  task: TaskRuntime | undefined,
): string | undefined {
  const repoId = core.options.tasks.get(taskId)?.repoId ?? "";
  if (!core.options.knowledge) return undefined;
  const block = renderDirections(
    core.options.knowledge.directions.standing({ kind: "crewmate", taskId, repoId }),
  );
  if (!block) return undefined;
  return servesDirections(
    task?.directions,
    task?.session?.sessionId,
    block,
    core.facts.foldsHeard(taskId),
  )
    ? block
    : undefined;
}

/** Whether an open on `machine` now would give its crewmate the files command (`CrewToolHooks`). */
function offersFiles(core: CrewCore, machine: string): boolean {
  return (
    core.options.files !== undefined &&
    (machine === LOCAL_MACHINE_ID || core.options.machines?.takesFiles?.(machine) === true)
  );
}

/**
 * The paragraph naming the captain's computers (`crewmateComputersNote`), as
 * a turn of `task` carries it: whole, and only when its conversation does
 * not hold the current list - its first turn, a new conversation, a fold, a
 * copy it never read, or a computer added, removed or renamed. The list
 * stays out of the stamped system prompt, so a change to it reaches a
 * running conversation as this message instead of starting it over, on
 * every model alike. A conversation told of other computers hears when none
 * is listed any more. The paragraph names the files command as the task's
 * newest open found it; a task not opened since the app started is weighed
 * as its computer offers the command now.
 */
export function computersNoteFor(
  core: CrewCore,
  taskId: string,
  task: TaskRuntime | undefined,
): string | undefined {
  const machine = core.facts.machineOf(taskId);
  const { computers } = core.placement.computersFor(machine);
  const conversation = task?.session?.sessionId;
  const held = task?.heldComputers;
  const block =
    computers && computers.workers.length > 0
      ? crewmateComputersNote({
          ...computers,
          ...((task?.copiesFiles ?? offersFiles(core, machine)) ? { files: true } : {}),
        })
      : held?.read === true && held.conversation === conversation
        ? CREWMATE_NO_OTHER_COMPUTERS
        : undefined;
  if (!block) return undefined;
  return servesDirections(held, conversation, block, core.facts.foldsHeard(taskId))
    ? block
    : undefined;
}

/**
 * The captain's time zone with the offset in force now (`crewmateTimeZoneNote`),
 * as a turn of `task` carries it: only when its conversation does not hold
 * this very line - its first turn, a new conversation, a fold, a copy it
 * never read, or a zone or offset that changed, as at a daylight saving
 * shift. The zone is the one the home passes (`captainTimeZone`), its own,
 * whichever computer runs the task.
 */
export function timeZoneNoteFor(
  core: CrewCore,
  taskId: string,
  task: TaskRuntime | undefined,
): string | undefined {
  const zone = core.options.captainTimeZone?.(core.now());
  if (zone === undefined) return undefined;
  const block = crewmateTimeZoneNote(zone);
  return servesDirections(
    task?.heldTimeZone,
    task?.session?.sessionId,
    block,
    core.facts.foldsHeard(taskId),
  )
    ? block
    : undefined;
}

/**
 * The task's evidence, temporary and card body folders on the computer it
 * runs on (`crewmateFoldersNote`). An unsafe data reader writes no file, so it
 * is told of none. They are the ones its tools were bound to, so a card's file
 * check and the words name the same folders.
 */
export function foldersBlock(
  core: CrewCore,
  taskId: string,
  task: TaskRuntime | undefined,
): string | undefined {
  if (core.options.tasks.get(taskId)?.shape?.unsafe_data_reader === true) return undefined;
  return crewmateFoldersNote(task?.folders ?? core.toolHooks.taskFolders(taskId));
}

/**
 * The task's folders (`foldersBlock`) as a turn of `task` carries them: only
 * when its conversation does not hold them - its first turn, a new
 * conversation, a fold, or a task that moved.
 */
export function foldersNoteFor(
  core: CrewCore,
  taskId: string,
  task: TaskRuntime | undefined,
): string | undefined {
  const block = foldersBlock(core, taskId, task);
  if (!block) return undefined;
  return servesDirections(
    task?.heldFolders,
    task?.session?.sessionId,
    block,
    core.facts.foldsHeard(taskId),
  )
    ? block
    : undefined;
}

/**
 * The time budget a turn of `task` carries while its conversation runs at
 * Persistent (`crewmateTimeBudgetNote`), on every such turn, since it says
 * the time now: none once the deadline passed, or once the conversation's
 * newest request went at Max instead.
 */
export function timeBudgetNoteFor(
  core: CrewCore,
  taskId: string,
  task: TaskRuntime | undefined,
): string | undefined {
  const session = task?.session;
  const model = session?.modelRef();
  if (!session || !model || model.provider !== "openai-codex" || task.persistentSent === "max")
    return undefined;
  const level = session.reasoning()?.level;
  if (level !== undefined && level !== "max") return undefined;
  // A computer that runs work reads its own account's list as it sends, so
  // only a task that runs here is weighed against the home's list now.
  if (
    core.facts.machineOf(taskId) === LOCAL_MACHINE_ID &&
    (!task.accountId || core.options.persistentOffered?.(task.accountId, model) !== true)
  )
    return undefined;
  const ask = persistentAskFor(core, taskId, model);
  const now = core.now();
  if (!ask || !("until" in ask) || now >= ask.until) return undefined;
  return crewmateTimeBudgetNote(formatServedLocalTime(ask.until), formatServedLocalTime(now));
}
