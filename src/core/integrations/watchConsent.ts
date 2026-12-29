import type { WatchConsent } from "./answerWatch";
import type { IntegrationActionSpec, IntegrationEventSpec } from "./binding";

/** What a watch's consent reads of its connection, as `IntegrationsService` holds it. */
export type WatchReach = {
  /** The connection's name, for the words of a refusal. */
  name: string;
  actions: readonly IntegrationActionSpec[];
  /** The actions the captain turned off. */
  off: readonly string[] | undefined;
  /** Words when the administrator's policy denies the action. */
  denied: (spec: IntegrationActionSpec) => string | undefined;
  /** Whether a first mate's call of the action with this input goes without asking. */
  goes: (spec: IntegrationActionSpec, input: unknown) => boolean;
};

/**
 * Whether a watch may make the read its filter names (docs/integrations.md,
 * "A watch"): `allowed` when the read goes without asking - Always
 * allowed, or a yes kept for its place - `asks` when the captain's Turn on
 * is the only yes, and `off`, with words, when the read is off, denied by
 * the administrator or no read at all.
 */
export function watchConsent(
  event: IntegrationEventSpec | undefined,
  filter: Record<string, string> | undefined,
  reach: WatchReach,
): WatchConsent {
  const read = event?.watches?.(filter);
  const { name } = reach;
  // i18n-exempt: served to the first mate in English
  if (!read) return { off: event?.checkFilter?.(filter) ?? `${name} has no such read.` };
  const spec = reach.actions.find((entry) => entry.name === read.action);
  // i18n-exempt: served to the first mate in English
  if (!spec) return { off: `${name} has no action ${read.action}.` };
  if (reach.off?.includes(spec.name))
    return {
      // i18n-exempt: served to the first mate in English
      off: `${name}'s action ${spec.name} is off. The captain turns it on in Settings → Integrations.`,
    };
  const denied = reach.denied(spec);
  if (denied) return { off: denied };
  const parsed = spec.input.safeParse(read.input);
  // i18n-exempt: served to the first mate in English
  if (!parsed.success) return { off: `That input does not fit ${name}'s ${spec.name}.` };
  return reach.goes(spec, parsed.data) ? "allowed" : "asks";
}
