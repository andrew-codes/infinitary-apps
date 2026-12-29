import type { CacheRetention } from "@earendil-works/pi-ai";
import type { CustomCompaction } from "@shared/customApi";

/**
 * The compaction each custom connection states for its models, by provider
 * and model id. The custom account owner is its one writer, as it registers
 * a connection's models; a rolling session reads it when it budgets
 * compaction, since Pi's model definition has no place for it.
 */
const stated = new Map<string, Map<string, CustomCompaction>>();

export function setCustomCompaction(
  provider: string,
  models: Iterable<[string, CustomCompaction]>,
): void {
  const kept = new Map([...models].filter(([, compaction]) => Object.keys(compaction).length));
  if (kept.size) stated.set(provider, kept);
  else stated.delete(provider);
}

export function customCompaction(provider: string, model: string): CustomCompaction | undefined {
  return stated.get(provider)?.get(model);
}

/**
 * The cache retention each custom connection sends for its models, by
 * provider and model id, with the same one writer; a session reads it to
 * measure a pause against the cache its requests asked for.
 */
const retentions = new Map<string, Map<string, CacheRetention>>();

export function setCustomCacheRetention(
  provider: string,
  models: Iterable<[string, CacheRetention]>,
): void {
  const kept = new Map(models);
  if (kept.size) retentions.set(provider, kept);
  else retentions.delete(provider);
}

export function customCacheRetention(provider: string, model: string): CacheRetention | undefined {
  return retentions.get(provider)?.get(model);
}

/**
 * The provider name the usage report gives each custom connection's models,
 * by provider and model id, with the same one writer: the name the person
 * stated, else the protocol's own (`reportedProviderName`). A session puts
 * it on each turn's usage, so it reaches the home with the turn.
 */
const reported = new Map<string, Map<string, string>>();

export function setCustomReportedProvider(
  provider: string,
  models: Iterable<[string, string]>,
): void {
  const kept = new Map(models);
  if (kept.size) reported.set(provider, kept);
  else reported.delete(provider);
}

export function customReportedProvider(provider: string, model: string): string | undefined {
  return reported.get(provider)?.get(model);
}
