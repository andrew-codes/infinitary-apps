import type { PersistentAsk, PersistentSelection, SessionSpec } from "../session/session";
import { type CrewTurn, crewFacade } from "./crewFacade";
import type { ModelRuntime } from "./types";

/**
 * OpenAI's request value for Persistent. The model list names the level
 * `persistent`, but Codex refuses that value and takes `disabled` in its
 * place, in `reasoning.effort` and in `configuration_update` items alike
 * (INF-16722's live check).
 */
export const PERSISTENT_EFFORT = "disabled";
/** The only provider whose lists name Persistent. */
const PERSISTENT_PROVIDER = "openai-codex";

/** What the session last sent, which its reasoning reads (`PiRollingSession.reasoning`). */
export type PersistentState = { sent?: PersistentSelection["sent"] };

/**
 * A per-session facade that sends a crew conversation's Max requests as
 * Persistent while the task asks for it (docs/model-lists.md, "Persistent").
 * Pi opens and records the conversation at Max, and this rewrites each
 * request's Max effort as it leaves, so Pi's own transcript never holds a
 * value it does not know. Summaries (`cacheRetention` none) keep Max.
 */
export function persistentRuntime(
  runtime: ModelRuntime,
  spec: SessionSpec,
  state: PersistentState,
  /** Whether the account's own list on this computer names Persistent for the model now. */
  offered: (accountId: string | undefined, modelId: string) => boolean | Promise<boolean>,
  now: () => number = Date.now,
): ModelRuntime {
  const policy = spec.persistent;
  if (!policy) return runtime;
  let lastDecision = "";
  /** A request sent at Persistent produced output, so the conversation's cached start holds it. */
  let served = false;
  /** OpenAI refused Persistent before any output: this conversation stays at Max. */
  let refused: string | undefined;
  /** Where the return to Max sits in the input, fixed so later requests keep the cached start. */
  let returnAt: number | undefined;
  return crewFacade(runtime, (model, options) => {
    if (
      model.provider !== PERSISTENT_PROVIDER ||
      options?.cacheRetention === "none" ||
      options?.reasoning !== "max"
    )
      return undefined;
    return (async (): Promise<CrewTurn> => {
      const ref = { provider: model.provider, id: model.id };
      /** The home's ask, or why this computer runs Max instead. */
      let ask: PersistentAsk | { instead: string };
      try {
        ask = await policy.ask(ref);
      } catch {
        // i18n-exempt: a reason in a task record note, which is English
        ask = { instead: "the Persistent choice could not be read" };
      }
      if (ask && "until" in ask) {
        let named = false;
        try {
          named = await offered(spec.binding.accountId, model.id);
        } catch {
          /* An unreadable list is no offer, never a request failure. */
        }
        if (!named)
          // i18n-exempt: a reason in a task record note, which is English
          ask = {
            instead: "this account's model list does not name Persistent for this model now",
          };
      }
      const maxEffort = model.thinkingLevelMap?.max ?? "max";
      const wasPersistent = (state.sent ?? (policy.opens ? "persistent" : "max")) === "persistent";
      let selection: PersistentSelection | undefined;
      // A conversation the task no longer asks Persistent of records its return to Max.
      if (!ask) selection = wasPersistent ? { sent: "max" } : undefined;
      else if ("instead" in ask) selection = { sent: "max", reason: ask.instead };
      else if (refused) selection = { sent: "max", until: ask.until, reason: refused };
      else if (now() < ask.until) selection = { sent: "persistent", until: ask.until };
      else
        selection = {
          sent: "max",
          until: ask.until,
          // i18n-exempt: a reason in a task record note, which is English
          reason: "the Persistent time budget ended",
        };
      const record = () => {
        if (!selection) return;
        state.sent = selection.sent;
        const decision = JSON.stringify([
          model.id,
          selection.sent,
          selection.until,
          selection.reason,
        ]);
        if (decision === lastDecision) return;
        lastDecision = decision;
        policy.record({ ...ref, name: model.name }, selection);
      };
      record();
      /** This attempt's body names Persistent's effort, as a Persistent or a returned body does. */
      let sentPersistent = false;
      return {
        rewrite: (body) => {
          sentPersistent = true;
          if (selection?.sent === "persistent") return persistentBody(body, maxEffort);
          // Once Persistent ends, for its deadline or because the task stopped
          // asking, every later request of a conversation that ran at it keeps
          // its cached start and returns to Max with one update where it ended.
          if (served && !refused) {
            const input = Array.isArray(body.input) ? body.input : [];
            returnAt ??= input.length;
            return returnedBody(body, maxEffort, returnAt);
          }
          sentPersistent = false;
          return body;
        },
        observe: (data, attempt) => {
          if (streamRefuses(data)) attempt.refusal = true;
        },
        refused: (error, attempt) =>
          sentPersistent &&
          (attempt.refusal || refusesPersistent(attempt.status, error.errorMessage)),
        ended: (result) => {
          if (selection?.sent === "persistent" && result.stopReason !== "error") served = true;
        },
        fallBack: () => {
          // i18n-exempt: a reason in a task record note, which is English
          refused = "OpenAI refused Persistent before any output";
          // A refused returned body already went at Max on the record; only its body changes.
          if (selection?.sent !== "persistent") return;
          selection = { ...selection, sent: "max", reason: refused };
          record();
        },
      };
    })();
  });
}

/**
 * Only a refusal of the request itself, before any output, permits sending
 * it again: a sign-in, permission, time-out or rate answer is not about the
 * effort, and an unknown failure never replays work.
 */
function refusesPersistent(status: number | undefined, message: string | undefined): boolean {
  if (status === undefined || status < 400 || status >= 500) return false;
  if ([401, 403, 408, 429].includes(status)) return false;
  return /reasoning|effort|disabled/i.test(message ?? "");
}

/**
 * Codex refuses an effort it does not take inside the stream, after the
 * reply opened: an `error` event whose status is 400 and whose message
 * names `reasoning.effort` (INF-16722's live check).
 */
function streamRefuses(data: unknown): boolean {
  const event = asRecord(data);
  if (event?.type !== "error" && event?.type !== "response.failed") return false;
  const error = asRecord(asRecord(event.response)?.error) ?? asRecord(event.error);
  const code = typeof event.status === "number" ? event.status : undefined;
  if (code !== undefined && !refusesPersistent(code, "reasoning")) return false;
  if (code === undefined && error?.type !== "invalid_request_error") return false;
  return /reasoning/i.test(String(error?.message ?? ""));
}

/** Every Max effort in the request, its baseline and its updates, sent as Persistent. */
export function persistentBody(
  body: Record<string, unknown>,
  maxEffort: string,
): Record<string, unknown> {
  const reasoning = asRecord(body.reasoning);
  return {
    ...body,
    ...(reasoning?.effort === maxEffort
      ? { reasoning: { ...reasoning, effort: PERSISTENT_EFFORT } }
      : {}),
    ...(Array.isArray(body.input)
      ? { input: body.input.map((item) => updatedItem(item, maxEffort, PERSISTENT_EFFORT)) }
      : {}),
  };
}

/**
 * A request past the time budget, built as the one before it was: the
 * input up to `at` as it was sent at Persistent, then one update to Max.
 */
export function returnedBody(
  body: Record<string, unknown>,
  maxEffort: string,
  at: number,
): Record<string, unknown> {
  const sent = persistentBody(body, maxEffort);
  const input = Array.isArray(body.input) ? body.input : [];
  const kept = Array.isArray(sent.input) ? sent.input : [];
  const split = Math.min(at, input.length);
  return {
    ...sent,
    input: [
      ...kept.slice(0, split),
      { type: "configuration_update", reasoning: { effort: maxEffort } },
      ...input.slice(split),
    ],
  };
}

function updatedItem(item: unknown, from: string, to: string): unknown {
  const record = asRecord(item);
  if (record?.type !== "configuration_update") return item;
  const reasoning = asRecord(record.reasoning);
  return reasoning?.effort === from ? { ...record, reasoning: { ...reasoning, effort: to } } : item;
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}
