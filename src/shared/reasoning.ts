import { z } from "zod";
import { inLanguage } from "./i18n/current.ts";
import { SOURCE_LANGUAGE } from "./i18n/languages.ts";
import * as m from "./i18n/messages.generated.ts";
import { type SaidPart, saidPart } from "./i18n/said.ts";

/**
 * The reasoning a crewmate's session opened at (FI3-439), as its backend
 * served it: the level after the model's offered levels capped it and Quick
 * care stepped it down, `off` for a model that does not reason, and
 * `default` where the app sets none and the model keeps its own (the Claude
 * client offers no effort on Haiku). `lower` says why it sits below the
 * level the routing table asked for (`docs/routing.md`, "Reasoning effort").
 */
export const reasoningSchema = z.object({
  level: z.enum(["off", "minimal", "low", "medium", "high", "xhigh", "max", "default"]),
  lower: z.enum(["quick", "capped"]).optional(),
  /**
   * The session runs OpenAI's Persistent level: opened at Max, its crew
   * requests sent as Persistent (docs/model-lists.md, "Persistent"). Only
   * with `level` max, so a reader that knows no Persistent names Max.
   */
  persistent: z.literal(true).optional(),
});
export type Reasoning = z.infer<typeof reasoningSchema>;

/**
 * How long a task runs at Persistent from its first Persistent turn, the
 * captain's pick on INF-16722's live check; past it the conversation
 * returns to Max (docs/model-lists.md, "Persistent").
 */
export const PERSISTENT_BUDGET_MS = 24 * 60 * 60 * 1000;

/** What one crew request went at under Persistent, for the task record. */
export const persistentSelectionSchema = z.object({
  sent: z.enum(["persistent", "max"]),
  /** The time budget's end (epoch ms). */
  until: z.number().int().nonnegative().optional(),
  /** Why the request went at Max. */
  reason: z.string().max(500).optional(),
});
export type PersistentSelection = z.infer<typeof persistentSelectionSchema>;
/**
 * What the home's task asks of Persistent for one request: null for
 * nothing, or Persistent until `until` (epoch ms), past which the
 * conversation returns to Max.
 */
export const persistentAskSchema = z.object({ until: z.number().int().nonnegative() }).nullable();

const LEVEL_WORD: Record<Reasoning["level"], () => string> = {
  off: m.settingsReasoningNone,
  minimal: m.settingsReasoningMinimal,
  low: m.settingsReasoningLow,
  medium: m.settingsReasoningMedium,
  high: m.settingsReasoningHigh,
  xhigh: m.settingsReasoningExtraHigh,
  max: m.settingsReasoningMax,
  default: m.settingsReasoningModelsOwn,
};

const LEVEL_MESSAGE = {
  off: "settingsReasoningNone",
  minimal: "settingsReasoningMinimal",
  low: "settingsReasoningLow",
  medium: "settingsReasoningMedium",
  high: "settingsReasoningHigh",
  xhigh: "settingsReasoningExtraHigh",
  max: "settingsReasoningMax",
  default: "settingsReasoningModelsOwn",
} as const satisfies Record<Reasoning["level"], string>;

/** A reasoning level's word as a saved fact's blank, worded in the reader's language (docs/i18n.md, "Saved facts"). */
export function reasoningWordPart(level: Reasoning["level"]): SaidPart {
  return saidPart(LEVEL_MESSAGE[level]);
}

/** The summary's word for a reasoning level ("Extra high"), in the app's language. */
export function reasoningWord(reasoning: Reasoning): string {
  if (reasoning.persistent && reasoning.level === "max") return m.settingsReasoningPersistent();
  return LEVEL_WORD[reasoning.level]();
}

/** The word for a reasoning level inside an English sentence, such as a feed line or a tool's answer. */
export function reasoningWordInEnglish(reasoning: Reasoning): string {
  return inLanguage(SOURCE_LANGUAGE, () => reasoningWord(reasoning));
}

/** Why the reasoning sits below what its level asks, as one sentence; null when it does not. */
export function reasoningNote(reasoning: Reasoning): string | null {
  if (reasoning.lower === "quick") return "Reasoning one step lower for Quick rigor.";
  if (reasoning.lower === "capped") return "Reasoning at the most this model offers.";
  return null;
}
