import type { KeptOutsideData } from "@shared/savedOutsideData";
import type { LegacyCalls } from "../storage/outsideDataScrub";
import type { IntegrationBinding } from "./binding";
import type { IntegrationSettingsStore } from "./store";

/**
 * Each fenced kind kept for a while, and for how long: a binding's own
 * label (`IntegrationBinding.kept`) and the labels its connections keep
 * (`IntegrationBinding.keptLabels`), the latter only those in `fenced`
 * when it is given.
 */
export function keptOutsideKinds(
  bindings: readonly IntegrationBinding[],
  fenced?: ReadonlySet<string>,
): KeptOutsideData[] {
  return bindings.flatMap(({ fence, kept, keptLabels }) => [
    ...(fence && kept ? [{ label: fence, days: kept.days, what: kept.what }] : []),
    ...(keptLabels ?? [])
      .filter((entry) => !fenced || fenced.has(entry.label))
      .map((entry) => ({ label: entry.label, days: entry.days, what: entry.what })),
  ]);
}

/**
 * The names a call reached each kept kind by, for words saved with no marks
 * (`LegacyCalls`): its identity, its connections' ids and their names now.
 * Google's answers were saved so before they were fenced, and X's refusals
 * too, whose row alone says its label (`IntegrationConnection.kept`).
 */
export function legacyOutsideCalls(
  bindings: readonly IntegrationBinding[],
  store: IntegrationSettingsStore,
): LegacyCalls[] {
  const settings = store.read();
  return bindings.flatMap((binding) => {
    const { identity, fence, kept } = binding;
    const connections = binding.connections();
    const calls = (label: string, ids: readonly string[], names: readonly string[]) => ({
      label,
      names: [...new Set([...ids, ...names, ...ids.flatMap((id) => settings[id]?.name ?? [])])],
    });
    if (fence && kept)
      return [
        calls(
          fence,
          [...(identity ? [identity.id] : []), ...connections.map(({ id }) => id)],
          identity ? [identity.name] : [],
        ),
      ];
    return connections.flatMap((connection) =>
      connection.fence && connection.kept
        ? [calls(connection.fence, [connection.id], connection.name ? [connection.name] : [])]
        : [],
    );
  });
}
