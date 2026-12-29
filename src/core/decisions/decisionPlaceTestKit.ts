import { DECISION_MODEL_CATALOG } from "@shared/decisions";
import type { SettingsStore } from "../storage/settingsStore";
import { type CreateNative, decisionKeys } from "./decisionKeys";
import { DecisionModels, failedAnswer } from "./decisionModel";
import { JevDecisionModel } from "./jev/jevClient";
import { DecisionKeyStore } from "./jev/jevKeyStore";

/**
 * Jev as a place a kept secret can go, reached at `url`, for the give's own
 * tests: only `src/core/decisions/` may build its client or read its key. The
 * model that answers is the service's own choice, as the app joins them.
 */
export function decisionPlace({
  secrets,
  settings,
  root,
  url,
}: Pick<Parameters<typeof decisionKeys>[0], "secrets"> & {
  settings: SettingsStore;
  root: string;
  url: string;
}) {
  const [jev] = DECISION_MODEL_CATALOG;
  const create: CreateNative = (row, key) =>
    new JevDecisionModel({ row: row as typeof jev, key: () => key, endpoint: url });
  const decisions: DecisionModels = new DecisionModels({
    settings,
    keys: decisionKeys({
      secrets,
      files: new DecisionKeyStore(root),
      settings,
      endpoint: () => url,
      gives: {
        create,
        on: (id) => decisions.approved(id),
        turnedOn: (id) => decisions.turnedOn(id),
        replaced: (id) => decisions.keyReplaced(id),
      },
    }),
    createNative: create,
    // The person's own models, which answer until Jev is picked, reach no network here.
    adapted: {
      id: "adapted",
      native: false,
      decide: async (_caller, _state, questions) => ({
        answers: Object.fromEntries(
          Object.entries(questions).map(([name, question]) => [
            name,
            // i18n-exempt: a test answer, never shown to a person
            failedAnswer(question, "No model here", question.version),
          ]),
        ),
        usage: [],
      }),
    },
  });
  return {
    decisions,
    /** One question, answered by whichever model the settings pick. */
    ask: () =>
      decisions.decide(
        { purpose: "test", use: "kind" },
        { facts: { place: "hall" } },
        {
          door: {
            type: "choice",
            // i18n-exempt: a test question for the stand-in model, never shown to a person
            instructions: "Which way?",
            // i18n-exempt: a test question for the stand-in model, never shown to a person
            criteria: { left: "to the door", right: "away" },
            abstain: "unclear",
            version: "door1",
          },
        },
        new AbortController().signal,
      ),
  };
}
