import {
  type AssistantMessage,
  createAssistantMessageEventStream,
  type SimpleStreamOptions,
  type StreamFunction,
} from "@earendil-works/pi-ai";
import { type ReplyRefused, replyRefusedOf } from "@shared/customReplyRules";
import { CustomApiError } from "./customApiPolicy";
import { type CustomGeneration, generateCustomApi } from "./customApiProtocol";
import { CustomReplyRefusedError } from "./customApiReplyRefused";
import type { CustomApiTransport } from "./customApiTransport";

/** Only checked capabilities and the requested level enter the guarded Pi path. */
export function customApiStream(
  acquire: (
    modelId: string,
    signal?: AbortSignal,
  ) => Promise<{
    transport: CustomApiTransport;
    release: () => void;
    generation: Omit<CustomGeneration, "context">;
  }>,
  /**
   * Every failed turn the caller did not cancel, with its translated error;
   * local failures arrive too, so the owner picks the classes it acts on.
   */
  refused?: (error: CustomApiError) => void,
): StreamFunction<string, SimpleStreamOptions> {
  return (model, context, options) => {
    const stream = createAssistantMessageEventStream();
    const run = async () => {
      let release: (() => void) | undefined;
      try {
        const acquired = await acquire(model.id, options?.signal);
        release = acquired.release;
        await generateCustomApi(
          acquired.transport,
          {
            ...acquired.generation,
            // A summary asks more than its session model's per-reply cap (`guardSummaries`);
            // the connection's own limit still bounds what is sent.
            maxOutput: options?.maxTokens ?? model.maxTokens,
            context,
            provider: model.provider,
            cost: model.cost,
            reasoning: options?.reasoning,
            sessionId: options?.sessionId,
          },
          options?.signal,
          (event) => stream.push(event),
        );
      } catch (error) {
        const safe = error instanceof CustomApiError ? error : new CustomApiError("malformed");
        if (!options?.signal?.aborted) refused?.(safe);
        const unknown = Number.NaN;
        const message: AssistantMessage = {
          role: "assistant",
          api: model.api,
          provider: model.provider,
          model: model.id,
          content: [],
          timestamp: Date.now(),
          stopReason: options?.signal?.aborted ? "aborted" : "error",
          errorMessage: turnWords(safe),
          ...turnFacts(safe),
          usage: {
            input: unknown,
            output: unknown,
            cacheRead: unknown,
            cacheWrite: unknown,
            totalTokens: unknown,
            cost: {
              input: unknown,
              output: unknown,
              cacheRead: unknown,
              cacheWrite: unknown,
              total: unknown,
            },
          },
        };
        stream.push({
          type: "error",
          reason: message.stopReason as "error" | "aborted",
          error: message,
        });
      } finally {
        release?.();
        stream.end();
      }
    };
    void run();
    return stream;
  };
}

/**
 * The diagnostic a refused turn's message carries the server's own reason
 * in, as the transport kept it: one cleaned line, cut, and dropped whole
 * when it echoed a secret. It rides beside the turn's words, never in them,
 * so the crew reads it as a typed fact (`turn_failed`'s `serverReason`).
 */
const CUSTOM_REFUSAL_DIAGNOSTIC = "custom_api_refusal";

/** The server's reason a custom connection's refused turn carries, if it gave one. */
export function customRefusalReason(
  message: Pick<AssistantMessage, "diagnostics">,
): string | undefined {
  for (const diagnostic of message.diagnostics ?? []) {
    const reason = diagnostic.details?.reason;
    if (diagnostic.type === CUSTOM_REFUSAL_DIAGNOSTIC && typeof reason === "string" && reason)
      return reason;
  }
}

/** The diagnostic a turn's message carries the app's own refusal of its reply in, beside the words. */
const CUSTOM_REPLY_DIAGNOSTIC = "custom_api_reply_refused";

/** The rule by which the app refused a custom connection's reply, if that ended the turn. */
export function customReplyRefusal(
  message: Pick<AssistantMessage, "diagnostics">,
): ReplyRefused | undefined {
  for (const { type, details } of message.diagnostics ?? [])
    if (type === CUSTOM_REPLY_DIAGNOSTIC) return replyRefusedOf(details);
}

/** The typed fact a failed turn's message carries beside its words, if there is one. */
function turnFacts(error: CustomApiError): Pick<AssistantMessage, "diagnostics"> {
  const carried = (type: string, details: Record<string, string | boolean>) => ({
    diagnostics: [{ type, timestamp: Date.now(), details }],
  });
  if (error instanceof CustomReplyRefusedError)
    return carried(CUSTOM_REPLY_DIAGNOSTIC, {
      rule: error.rule,
      ...(error.conversation ? { conversation: true } : {}),
    });
  return refusedRequest(error) && error.reason
    ? carried(CUSTOM_REFUSAL_DIAGNOSTIC, { reason: error.reason })
    : {};
}

/** A request the server refused with a 4xx no other category names. */
function refusedRequest({ category, status }: CustomApiError): boolean {
  return category === "server" && status !== undefined && status >= 400 && status < 500;
}

/**
 * The words a failed turn records. A request the server refused with a 4xx
 * no other category names carries its status, as Pi's own clients' words do,
 * so the crew reads it as a refusal: three alike hold the task as stuck at
 * its provider instead of retrying the same history forever (outside issue
 * #1393). The server's reason rides beside them (`customRefusalReason`),
 * never in them (docs/custom-api.md, "P1: guarded transport").
 */
function turnWords(error: CustomApiError): string {
  return refusedRequest(error)
    ? // i18n-exempt: a provider failure's raw words, as Pi's own clients record them; the crew reads the status and its feed line comes from the catalog
      `The server refused the request (${error.status}).`
    : error.message;
}
