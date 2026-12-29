import * as m from "./i18n/messages.generated";
import { type Said, said } from "./i18n/said";

/**
 * Where a kept rule applies, as the Keep card names it: a project by its
 * name, every project, or the first mate alone (docs/knowledge.md, "Scope").
 */
export type KeepReach =
  | { kind: "project"; name: string }
  | { kind: "everywhere" }
  | { kind: "first-mate" };

/**
 * The Keep card's own words, shared by the independent correction offer and
 * its product journeys; worded in the captain's language each time the core
 * draws the card.
 */
export const CORRECTION_OFFER_WORDS = {
  get title() {
    return m.correctionOfferTitle();
  },
  /** The Keep button that saves at one reach, named by it. */
  keep: (reach: KeepReach) =>
    reach.kind === "project"
      ? m.correctionOfferKeepFor({ project: reach.name })
      : reach.kind === "everywhere"
        ? m.correctionOfferKeepEverywhere()
        : m.correctionOfferKeepFirstMate(),
  /** A replacement's keep: it saves new wording for a kept direction, whatever its reach. */
  get keepWording() {
    return m.correctionOfferKeepWording();
  },
  get decline() {
    return m.correctionOfferDecline();
  },
  /** The card's question names the proposed reach; a project's name is the slot the card draws bold. */
  question: (reach: KeepReach) =>
    reach.kind === "project"
      ? m.correctionOfferQuestion({ project: reach.name })
      : reach.kind === "everywhere"
        ? m.correctionOfferQuestionEverywhere()
        : m.correctionOfferQuestionFirstMate(),
  fromTask: (task: string) => m.correctionOfferFromTask({ task }),
  get fromConversation() {
    return m.correctionOfferFromConversation();
  },
  /**
   * Where the app keeps the rule and who follows it (INF-19236's plan, part 1):
   * one line for a lone Keep. With a second Keep, `lines` says who follows each
   * button's rule, unless a project's Keep stands beside Keep everywhere, whose
   * one sentence covers both.
   */
  place: (reach: KeepReach, second?: KeepReach): { lead: string; lines: string[] } => {
    if (!second)
      return {
        lead:
          reach.kind === "project"
            ? m.correctionOfferPlace()
            : reach.kind === "everywhere"
              ? m.correctionOfferPlaceEverywhere()
              : m.correctionOfferPlaceFirstMate(),
        lines: [],
      };
    const both = [reach, second];
    const project = both.find((one) => one.kind === "project");
    const everywhere = both.find((one) => one.kind === "everywhere");
    if (project && everywhere)
      return {
        lead: m.correctionOfferPlaceBoth({
          keep: CORRECTION_OFFER_WORDS.keep(project),
          everywhere: CORRECTION_OFFER_WORDS.keep(everywhere),
        }),
        lines: [],
      };
    return {
      lead: m.correctionOfferPlaceEach(),
      lines: both.map((one) => {
        const keep = CORRECTION_OFFER_WORDS.keep(one);
        return one.kind === "project"
          ? m.correctionOfferFollowProject({ keep })
          : one.kind === "everywhere"
            ? m.correctionOfferFollowEverywhere({ keep })
            : m.correctionOfferFollowFirstMate({ keep });
      }),
    };
  },
  /** The open task writing the same rule into the project's documents, and what its merge does. */
  fileStays: (task: string) => m.correctionOfferFileStays({ task }),
  fileRetires: (task: string) => m.correctionOfferFileRetires({ task }),
  untilMerges: (task: string) => m.correctionOfferUntilMerges({ task }),
  untilDone: (task: string, title: string) => m.correctionOfferUntilDone({ task, title }),
  get reword() {
    return m.correctionOfferReword();
  },
  get rewordOrFile() {
    return m.correctionOfferRewordOrFile();
  },
  alreadyHas: (task: string) => m.correctionOfferAlreadyHas({ task }),
  get yourCorrection() {
    return m.correctionOfferYourCorrection();
  },
  /** Why the card ended without a keep, shown on the ended card. */
  get endedNotSaved() {
    return m.correctionEndedNotSaved();
  },
  get endedNotNeeded() {
    return m.correctionEndedNotNeeded();
  },
  get endedNoProject() {
    return m.correctionEndedNoProject();
  },
};

/** The kept confirmation; a project the app no longer knows reads as this project. */
export function keptProjectDirection(project: string | undefined, text: string): string {
  return project ? m.correctionKept({ project, text }) : m.correctionKeptHere({ text });
}

/**
 * `keptDirection` as a fact, for its line on a task's record, which the
 * record words in the reader's language (docs/i18n.md, "Saved facts").
 */
export function keptDirectionSaid(reach: KeepReach | undefined, text: string): Said {
  if (reach?.kind === "everywhere") return said("correctionKeptEverywhere", { text });
  if (reach?.kind === "first-mate") return said("correctionKeptFirstMate", { text });
  return reach?.name
    ? said("correctionKept", { project: reach.name, text })
    : said("correctionKeptHere", { text });
}

/** The kept confirmation at the reach the captain's Keep saved. */
export function keptDirection(reach: KeepReach | undefined, text: string): string {
  return reach?.kind === "everywhere"
    ? m.correctionKeptEverywhere({ text })
    : reach?.kind === "first-mate"
      ? m.correctionKeptFirstMate({ text })
      : keptProjectDirection(reach?.name, text);
}
