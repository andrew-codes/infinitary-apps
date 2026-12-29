import {
  type AssistantMessage,
  type AssistantMessageEvent,
  getCurrentTools,
  type ImageContent,
  type Message,
  type Model,
  type SimpleStreamOptions,
  type ToolCall,
  type TranscriptContext,
} from "@earendil-works/pi-ai";
import { type CustomRequestFields, customDefaultCacheRetention } from "@shared/customApi";
import type { CustomReplyRule } from "@shared/customReplyRules";
import { type CustomCapabilities, customCacheRetentions } from "./customApiModels";
import { readCustomApiWithPi } from "./customApiPi";
import { CustomApiError } from "./customApiPolicy";
import { CustomReplyRefusedError } from "./customApiReplyRefused";
import type { CustomApiTransport } from "./customApiTransport";

export type CustomApiProtocol = "openai-completions" | "openai-responses" | "anthropic-messages";
export type CustomResponsesPolicy =
  | { kind: "no-store" }
  | { kind: "server-default"; consentRevision: string };
/** Lossless Pi request, transcript and reply profiles need fresh proof. */
export function customApiProfile(protocol: CustomApiProtocol) {
  if (protocol === "anthropic-messages") return "pi-capabilities-messages-v1";
  return protocol === "openai-completions" ? "pi-capabilities-v4" : "pi-capabilities-v3";
}
export type CustomModelLimits = { context: number; output: number };
export type CustomGeneration = {
  protocol: CustomApiProtocol;
  model: string;
  limits: CustomModelLimits;
  storage: CustomResponsesPolicy;
  context: TranscriptContext;
  maxOutput?: number;
  readsPictures?: boolean;
  capabilities?: CustomCapabilities;
  requestFields?: CustomRequestFields;
  cacheRetention?: SimpleStreamOptions["cacheRetention"];
  reasoning?: SimpleStreamOptions["reasoning"];
  sessionId?: string;
  provider?: string;
  cost?: Model<CustomApiProtocol>["cost"];
};

export function assertCustomModelLimits(limits: CustomModelLimits): void {
  if (
    !Number.isSafeInteger(limits.context) ||
    !Number.isSafeInteger(limits.output) ||
    limits.context <= 0 ||
    limits.output <= 0 ||
    limits.output >= limits.context
  )
    throw new CustomApiError("limits");
}

/** Admission and output protection are Firstmate's; Pi owns model mechanics. */
export async function generateCustomApi(
  transport: CustomApiTransport,
  input: CustomGeneration,
  signal?: AbortSignal,
  onEvent?: (event: AssistantMessageEvent) => void,
  onSent?: (sent: { reasoning: boolean }) => void,
): Promise<AssistantMessage> {
  try {
    assertCustomGeneration(input);
    if (signal?.aborted) throw new CustomApiError("cancelled");
    return await readCustomApiWithPi(transport, input, signal, onEvent, onSent);
  } catch (error) {
    throw error instanceof CustomApiError ? error : new CustomApiError("malformed");
  }
}

function assertCustomGeneration(input: CustomGeneration): void {
  assertCustomModelLimits(input.limits);
  if (
    !["openai-completions", "openai-responses", "anthropic-messages"].includes(input.protocol) ||
    !input.model ||
    input.model.length > 256 ||
    (input.storage.kind !== "no-store" &&
      (input.storage.kind !== "server-default" || !input.storage.consentRevision.trim()))
  )
    throw new CustomApiError("incompatible");
  if (
    input.maxOutput !== undefined &&
    (!Number.isSafeInteger(input.maxOutput) || input.maxOutput <= 0)
  )
    throw new CustomApiError("limits");
  const retention = input.cacheRetention ?? customDefaultCacheRetention(input.protocol);
  if (!customCacheRetentions(input.protocol, input.capabilities).includes(retention))
    throw new CustomApiError("incompatible");
  // Pi sizes the request and compacts. A documented window is not a reason to
  // refuse before anything is sent (INF-202, captain: rely on Pi).
  const broken = conversationRule(input.context.messages);
  if (broken) throw new CustomReplyRefusedError(broken, true);
  const tools = getCurrentTools(input.context.messages);
  if (
    new Set(tools.map((tool) => tool.name)).size !== tools.length ||
    tools.some((tool) => !customToolName.test(tool.name))
  )
    throw new CustomApiError("incompatible");
}

export const CUSTOM_TOOL_NAME_MAX = 64;
export const customToolName = /^[A-Za-z_][A-Za-z0-9_-]{0,63}$/;
/**
 * The most characters a call id may hold. A LiteLLM proxy in front of Vertex
 * AI writes a Gemini thought signature into the id, which grows with the
 * reasoning and passed 65,536 characters on one long turn (#1781). A request
 * carries an id twice, on its call and on its result, and two at this size
 * fill the 1 MiB every request may use (`customApiRequestBytes`).
 */
export const CUSTOM_CALL_ID_MAX = 524_288;
/**
 * A call id is the server's own text, or on Responses Pi's `call|item` join of
 * two: any printable ASCII, never shortened or rewritten, because the server
 * reads its id back (#665).
 */
export function isCustomCallId(id: string): boolean {
  return id.length <= CUSTOM_CALL_ID_MAX && /^[\x20-\x7e]+$/.test(id);
}

/**
 * The first rule a call breaks on its own, in a reply and in the conversation
 * alike: a reply that passed one check and not the other would join the
 * conversation and block it for good.
 */
export function callRule({ id, name }: Pick<ToolCall, "id" | "name">): CustomReplyRule | undefined {
  // Pi passes on what the server sent, so a field typed as text can be null,
  // missing or a number here, and a pattern reads null as the word "null".
  if (!id) return "call-id-empty";
  if (id.length > CUSTOM_CALL_ID_MAX) return "call-id-long";
  if (typeof id !== "string" || !isCustomCallId(id)) return "call-id-characters";
  if (!name) return "tool-name-empty";
  if (name.length > CUSTOM_TOOL_NAME_MAX) return "tool-name-long";
  if (typeof name !== "string" || !customToolName.test(name)) return "tool-name-characters";
  return undefined;
}

/** Pi removes failed attempts from requests, so their calls were never sent and need no result. */
function neverSent(message: Message): boolean {
  return message.role === "assistant" && ["error", "aborted"].includes(message.stopReason);
}

/** Every call id the conversation's requests carry, none of which a new reply may use again. */
export function usedCallIds(messages: readonly Message[]): Set<string> {
  return new Set(
    messages.flatMap((message) =>
      message.role !== "assistant" || neverSent(message)
        ? []
        : message.content.flatMap((part) => (part.type === "toolCall" ? [part.id] : [])),
    ),
  );
}

/** The rule the conversation itself breaks, which every later request in it would break too. */
function conversationRule(messages: readonly Message[]): CustomReplyRule | undefined {
  const used = new Set<string>();
  const pending = new Map<string, string>();
  for (const message of messages) {
    if (neverSent(message)) continue;
    if (message.role === "toolResult") {
      if (
        pending.get(message.toolCallId) !== message.toolName ||
        !pending.delete(message.toolCallId)
      )
        return "tool-results";
      continue;
    }
    if (pending.size > 0) return "tool-results";
    if (message.role !== "assistant") continue;
    for (const call of message.content) {
      if (call.type !== "toolCall") continue;
      const broken = callRule(call);
      if (broken) return broken;
      if (used.has(call.id)) return "call-id-reused";
      used.add(call.id);
      pending.set(call.id, call.name);
    }
  }
  return pending.size > 0 ? "tool-results" : undefined;
}

export function customPictures(
  input: Pick<CustomGeneration, "context" | "readsPictures">,
): ImageContent[] {
  if (!input.readsPictures) return [];
  return input.context.messages.flatMap((message) =>
    typeof message.content === "string"
      ? []
      : message.content.filter((part): part is ImageContent => part.type === "image"),
  );
}
