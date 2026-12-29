import { z } from "zod";
import * as m from "./i18n/messages.generated.ts";

/**
 * Who answers a crewmate's decision card in a repository (docs/fleet.md,
 * "Decision cards"): `ask`, the captain, as every card has always waited;
 * `recommend`, the card still waits for the captain, its recommended answers
 * already picked so one press of its default accepts them; `choose`, the app
 * takes the card's default action and every recommended answer at once and
 * shows a note saying so. A card that carries a consent or an effect waits
 * for the captain, unpicked, in every setting (`automaticChoice`,
 * `src/core/orchestrator/automaticChoice.ts`).
 */
export const DECISION_CARDS = ["ask", "recommend", "choose"] as const;
export const decisionCardsSchema = z.enum(DECISION_CARDS);

/** What an automatic choice's `action` observation records: the value, whose it was and the repository. */
export const automaticChoiceRecordSchema = z.strictObject({
  setting: z.literal("choose"),
  source: z.enum(["task", "project"]),
  repoId: z.string(),
});
export type DecisionCards = z.infer<typeof decisionCardsSchema>;

/**
 * A saved value as a setting: an unknown or missing one reads `ask`, so a
 * newer home's value never chooses for an older reader (docs/saved-data-compatibility.md).
 */
export function decisionCardsOf(value: unknown): DecisionCards {
  // Compared, not parsed: every project read asks, and a missing value's refused parse builds an error each time.
  return DECISION_CARDS.find((known) => known === value) ?? "ask";
}

/**
 * The setting a task's cards follow, in the captain's order (their words on
 * the approved plan: "make sure this can be overriden at task level"): the
 * task's own setting, present in its live edits, else its repository's. A
 * task with no repository, or in the personal workspace, always asks.
 */
export function decisionCardsFor(input: {
  /** The task's own setting; null or absent follows the repository. */
  task?: DecisionCards | null | undefined;
  /** The repository's; undefined when the task has none. */
  repo?: { kind?: string; decisionCards?: DecisionCards | undefined } | undefined;
}): { value: DecisionCards; source: "task" | "project" } {
  if (!input.repo || input.repo.kind === "personal") return { value: "ask", source: "project" };
  if (input.task != null) return { value: decisionCardsOf(input.task), source: "task" };
  return { value: decisionCardsOf(input.repo.decisionCards), source: "project" };
}

/** A task record's own setting, from its live policy edits (`TaskPolicyEdits.decisionCards`). */
export function taskDecisionCards(record: {
  shape?: { policies?: { decisionCards?: DecisionCards | null } } | null;
}): DecisionCards | undefined {
  const own = record.shape?.policies?.decisionCards;
  return own == null ? undefined : decisionCardsOf(own);
}

/** The English a model reads for each value, in a tool's answer or a wake. */
// i18n-exempt: served to a model, which reads English; a person reads DECISION_CARDS_WORDS
export const DECISION_CARDS_ENGLISH: Record<DecisionCards, string> = {
  ask: "Ask me",
  recommend: "Recommend defaults",
  choose: "Decide automatically",
};

/** The words a person reads for the setting, in the process's language. */
export const DECISION_CARDS_WORDS = {
  get title() {
    return m.settingsProjectsDecisionCards();
  },
  label(value: DecisionCards): string {
    if (value === "choose") return m.settingsProjectsDecisionCardsChoose();
    if (value === "recommend") return m.settingsProjectsDecisionCardsRecommend();
    return m.settingsProjectsDecisionCardsAsk();
  },
  /** What the row says under its name, by its value. */
  description(value: DecisionCards): string {
    if (value === "choose") return m.settingsProjectsDecisionCardsChooseDescription();
    if (value === "recommend") return m.settingsProjectsDecisionCardsRecommendDescription();
    return m.settingsProjectsDecisionCardsAskDescription();
  },
  /** The fixed line under every value: what always waits. */
  get consents() {
    return m.settingsProjectsDecisionCardsConsents();
  },
};
