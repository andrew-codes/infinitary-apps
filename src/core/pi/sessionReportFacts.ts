import type { AssistantMessage } from "@earendil-works/pi-ai";
import type { AgentSession } from "@earendil-works/pi-coding-agent";
import type { FmUsage } from "@shared/events";
import type { SessionEvent } from "../session/session";
import { customReportedProvider } from "./customCompaction";
import { type WireEffort, wireEffort } from "./piCardWriter";

/** Hands on each request's sent level as the agent's payload hook passes the final payload to its adapter. */
export function keepSentEffort(
  agent: NonNullable<AgentSession["agent"]>,
  keep: (sent: WireEffort) => void,
): void {
  const payload = agent.onPayload;
  agent.onPayload = async (body, model) => {
    const changed = await payload?.call(agent, body, model);
    keep({ provider: model.provider, model: model.id, level: wireEffort(changed ?? body) });
    return changed;
  };
}

/**
 * Usage with what the usage report names: the level a reply's request ran at,
 * and the provider name of the custom connection model the usage is booked
 * under. Every usage is booked under the session's model (`modelRef`), a
 * compaction's and a retried attempt's included, so its name comes from there.
 */
export function withReportFacts(
  event: SessionEvent,
  raw: unknown,
  effortOf: (reply: AssistantMessage) => FmUsage["effort"],
  model: { provider: string; id: string } | undefined,
): SessionEvent {
  if (event.type !== "turn_end" && event.type !== "tool_end") return event;
  if (!event.usage && !event.observed) return event;
  const ended = raw as { type?: unknown; message?: { role?: unknown } } | null;
  const reply =
    event.type === "turn_end" && ended?.type === "turn_end" && ended.message?.role === "assistant"
      ? (ended.message as AssistantMessage)
      : undefined;
  const effort = reply ? effortOf(reply) : undefined;
  const providerName = model ? customReportedProvider(model.provider, model.id) : undefined;
  const facts = { ...(effort ? { effort } : {}), ...(providerName ? { providerName } : {}) };
  return {
    ...event,
    ...(event.usage ? { usage: { ...event.usage, ...facts } } : {}),
    ...(event.observed ? { observed: { ...event.observed, ...facts } } : {}),
  };
}
