import { type Said, said, saidPart } from "@shared/i18n/said";
import type { IntegrationAllowance } from "@shared/writeAsk";
import { type IntegrationYeses, scopeOf } from "../yeses/integrationYeses";
import type { IntegrationAskStore } from "./askStore";
import type { IntegrationActionSpec, IntegrationAnswer } from "./binding";
import {
  INSIDE_JOB_USE,
  type InsideJobInput,
  type InsideJobModels,
  jobYeses,
  screenedRequest,
  screenInsideJob,
} from "./insideJob";

/**
 * The integrations service's side of a request inside a job (INF-7339 piece
 * 6, docs/integrations.md "Inside a job you allowed"): which crewmate calls
 * are screened, whether the yes a call was placed under still holds when the
 * answer comes, and the timeline line naming how it ended. The service
 * itself checks the connection and action again before it sends.
 */

/** What screening reads of the service. */
export type ScreenHost = {
  models: () => InsideJobModels;
  asks: IntegrationAskStore | undefined;
  yeses: IntegrationYeses;
};

/** A call a model placed: the yes it was placed under and the request it makes. */
export type PlacedCall = { yes: IntegrationAllowance; request: InsideJobInput["request"] };

/**
 * Screen a crewmate's uncovered call: asked only with the use on, for a call
 * `keepAsk` would accept (it refuses one with no reason), an ordinary add or
 * change inside a project, on a connection and action the captain has not
 * turned down on this task. The answer counts only while the switch is on
 * and untouched since the screening began.
 */
export async function screenCall(
  host: ScreenHost,
  taskId: string,
  ref: string,
  name: string,
  spec: IntegrationActionSpec,
  input: unknown,
  reason: string | undefined,
): Promise<PlacedCall | undefined> {
  const models = host.models();
  if (!host.asks || !models.allowsUse(INSIDE_JOB_USE)) return undefined;
  if (typeof reason !== "string" || !reason.trim()) return undefined;
  if (declined(host.asks, taskId, ref, spec.name)) return undefined;
  const request = screenedRequest(scopeOf(spec, input));
  if (!request) return undefined;
  const yeses = jobYeses(host.yeses.taskYeses(taskId, ref, spec));
  if (yeses.length === 0) return undefined;
  const mark = models.switchMark();
  const yes = await screenInsideJob(models, taskId, name, spec.name, request, yeses);
  const now = host.models();
  if (!yes || !now.allowsUse(INSIDE_JOB_USE) || now.switchMark() !== mark) return undefined;
  return { yes, request };
}

/**
 * Whether the very yes a call was placed under is still held by the open
 * task under the action's current rule, with no Not now since: read again
 * once the model answered, as the captain's click reads its own ask.
 */
export function stillHeld(
  host: ScreenHost,
  taskId: string,
  ref: string,
  spec: IntegrationActionSpec,
  yes: IntegrationAllowance,
): boolean {
  if (declined(host.asks, taskId, ref, spec.name)) return false;
  return host.yeses
    .taskYeses(taskId, ref, spec)
    .some((kept) => kept.card === yes.card && kept.at === yes.at && kept.scope === yes.scope);
}

/** The captain said Not now to, or left unticked, an ask of this connection and action on the task. */
function declined(
  asks: IntegrationAskStore | undefined,
  taskId: string,
  ref: string,
  action: string,
): boolean {
  return (asks?.declines?.(taskId) ?? []).some(
    (decline) => decline.connection === ref && decline.action === action,
  );
}

/** The task's timeline line for a placed call: the request, the yes's card and lines, and how it ended. */
export function placedLine(
  placed: PlacedCall & { spec: { name: string }; view: { name: string } },
  answer: IntegrationAnswer,
  unknown: true | undefined,
): Said {
  const { request, yes } = placed;
  const name = placed.view.name;
  const ended = unknown
    ? saidPart("recordNoteHostJobCallUnknown")
    : answer.confirm
      ? saidPart("recordNoteHostJobCallAsks", { connection: name })
      : answer.refused
        ? saidPart("recordNoteHostJobCallRefused")
        : saidPart("recordNoteHostJobCallRan");
  return said("recordNoteHostJobCallPlaced", {
    action: placed.spec.name,
    connection: name,
    method: request.method,
    project: request.project,
    path: request.path,
    card: yes.card,
    words: yes.words,
    ended,
  });
}
