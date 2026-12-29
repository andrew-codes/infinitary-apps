import type { Authority, AuthorityChange, Rule } from "./authority";
import type { VaultEntry } from "./vault";

export type DecisionEntries = readonly Pick<VaultEntry, "ref" | "discoverable">[];

/** Always allowed outranks Ask, but never overrides Never or revives hidden sign-ins. */
export function allowingKeys(
  current: Authority,
  refs: readonly string[],
  entries: DecisionEntries,
): AuthorityChange {
  return {
    rules: withoutKept(
      current.rules.filter((rule) => rule.effect !== "ask" || !refs.includes(rule.secret)),
      entries,
    ),
    devices: current.devices,
    alwaysAllowed: allowedKept([...(current.alwaysAllowed ?? []), ...refs], entries),
  };
}

/**
 * The saved decisions without those naming a hidden entry (docs/secrets.md,
 * "App sign-ins", "Programs that keep running"): signing in, or giving a key
 * with a program, is its consent, so such a decision no longer applies, is
 * not shown, and the next confirmed save leaves it out.
 */
export function withoutKept(rules: readonly Rule[], entries: DecisionEntries): Rule[] {
  const kept = new Set(entries.filter((entry) => !entry.discoverable).map((entry) => entry.ref));
  return rules.filter((rule) => !kept.has(rule.secret));
}

/**
 * The secrets set to Always allowed that still apply (docs/secrets.md, "Always
 * allowed"): each one a crew-visible entry kept now. A forgotten secret's
 * setting goes with it, and its reference is never given to a new one
 * (`namedSecrets`); a hidden entry's consent was its giving.
 */
export function allowedKept(allowed: readonly string[], entries: DecisionEntries): string[] {
  const visible = new Set(entries.filter((entry) => entry.discoverable).map((entry) => entry.ref));
  return [...new Set(allowed)].filter((ref) => visible.has(ref));
}
