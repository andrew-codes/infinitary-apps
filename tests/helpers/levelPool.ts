import type { QuotaService } from "@core/quota/quotaService";
import type { ModelSlots } from "@core/routing/modelSlots";
import { Router } from "@core/routing/router";
import type { AppDatabase } from "@core/storage/db";
import { DecisionStore } from "@core/storage/decisionStore";
import { SettingsStore } from "@core/storage/settingsStore";
import { offeringKey, type Slot } from "@shared/modelSlots";
import { COPILOT_PROVIDER_ID } from "@shared/providers";

/**
 * Three providers' models at Hard and one at Normal, as a person signed in
 * to Grok, Codex and Copilot places them: the pool #657 met, where Grok's
 * weekly allowance ran out while Codex and Copilot had room at the same
 * level (INF-17071's lab).
 */
export const grok = { provider: "xai", id: "grok-4.7" };
export const sol = { provider: "openai-codex", id: "gpt-6.1-sol" };
export const sonnet = { provider: COPILOT_PROVIDER_ID, id: "claude-sonnet-5.6" };
export const mini = { provider: "openai-codex", id: "gpt-6.1-mini" };
export const HARD_MODELS = [grok, sol, sonnet] as const;
export const POOL_MODELS = [grok, sol, sonnet, mini] as const;

const PLACED: Record<string, Slot[]> = {
  [offeringKey(grok)]: ["high"],
  [offeringKey(sol)]: ["high"],
  [offeringKey(sonnet)]: ["high"],
  [offeringKey(mini)]: ["medium"],
};

export function slotsOf(model: { provider: string; id: string }): Slot[] {
  return PLACED[offeringKey(model)] ?? [];
}

/**
 * The real router over that pool, reading each model's allowance left (in
 * percent, 50 unless `left` names it) from `left` at every routing, so a
 * test can spend one between moves. The quota reading and the Models board
 * are stand-ins for the sign-ins' own readings and Settings placements.
 */
export function levelPoolRouter(db: AppDatabase, left: Map<string, number>): Router {
  return new Router({
    settings: new SettingsStore(db),
    decisions: new DecisionStore(db),
    quota: {
      latestModels: () => ({
        generatedAt: "now",
        models: POOL_MODELS.map((model) => ({
          ...model,
          label: model.id,
          effectivePercentRemaining: left.get(offeringKey(model)) ?? 50,
        })),
      }),
      latest: () => undefined,
    } as unknown as QuotaService,
    availableModels: () => [...POOL_MODELS],
    slots: {
      routable: (available: { provider: string; id: string }[]) => ({
        models: available.flatMap((model) => slotsOf(model).map((slot) => ({ ...model, slot }))),
        note: "",
      }),
      slotsOf,
      placements: () => POOL_MODELS.map((ref) => ({ ref, slots: slotsOf(ref) })),
      listedAmong: (served: { provider: string; id: string }[]) => new Set(served.map(offeringKey)),
      namedOfferings: (named: string) =>
        POOL_MODELS.filter((model) => offeringKey(model) === named).map(offeringKey),
      namedSlots: (named: string) => PLACED[named] ?? [],
      reasoningChoice: () => undefined,
      persistentChoice: () => false,
      nameOf: () => undefined,
    } as unknown as ModelSlots,
  });
}

/** A task's routing row as a start or a move records it: `model` served at `slot`. */
export function routedAt(
  db: AppDatabase,
  taskId: string,
  model: { provider: string; id: string },
  slot: Slot,
): void {
  new DecisionStore(db).recordRouting({
    taskId,
    provider: model.provider,
    model: model.id,
    bucket: slot,
    rule: "R1",
    served: slot,
    reasons: [],
  });
}
