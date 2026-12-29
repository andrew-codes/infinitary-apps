import { type PastCard, scriptChooser } from "./cards";
import { PUT_OFF_BY_REPLY_ACTION_ID, SETTLED_BY_REPLY_ACTION_ID } from "./endedCard.ts";
import {
  cardTextSaid,
  englishOf,
  type Said,
  type SaidPart,
  said,
  saidPart,
  saidPartSchema,
  wordSaid,
} from "./i18n/said.ts";

/**
 * A past card's ending with whoever chose named. `frame` is the channel a
 * body's own script used, never a chooser, so it is not one of these:
 * `pastCardEndingWords` names that script's author first.
 */
export type NamedEnding = Omit<PastCard["ending"], "by"> & {
  by?: Exclude<PastCard["ending"]["by"], "frame">;
};

/**
 * How a past card ended, as a fact (docs/i18n.md, "Saved facts"): the one
 * phrase the strip, the turn context, the record's Cards row and the tests
 * share (design skill, "Past card"). The captain's own choice reads "You
 * chose"; another author's reads in their name. `label` fills the chosen
 * button's blank: its words as the card saved them, or the fact they were
 * worded from, as the app's own Got it or Done is, which the card saved in
 * English (`chosenLabel`).
 */
export function pastEndingSaid(
  ending: NamedEnding,
  label: string | SaidPart = chosenLabel(ending),
): Said {
  switch (ending.how) {
    case "chose": {
      // Its author marked the captain's reply as settling it (#454): the
      // captain's words decided it, never a choice of the author's.
      if (ending.actionId === SETTLED_BY_REPLY_ACTION_ID) return said("pastEndingSettledByReply");
      // Its author put it off on the captain's thread words: their words chose the moment.
      if (ending.actionId === PUT_OFF_BY_REPLY_ACTION_ID) return said("pastEndingPutOffByReply");
      if (ending.by === "firstmate") return said("pastEndingFirstmateChose", { label });
      if (ending.by === "crewmate") return said("pastEndingCrewmateChose", { label });
      // The app's choice under a Decision cards setting (docs/fleet.md), never the captain's.
      if (ending.by === "host") return said("pastEndingChosenAutomatically", { label });
      return said("pastEndingYouChose", { label });
    }
    case "dismissed":
      return said("pastEndingDismissed");
    case "author-withdrawal":
      return said("pastEndingAuthorWithdrawal");
    case "host-withdrawal":
      if (ending.quietMerge) return said("pastEndingQuietMerge");
      return said("pastEndingHostWithdrawal");
    case "task-retired":
      return said("pastEndingTaskRetired");
    case "duplicate":
      return said("pastEndingDuplicate");
    case "unknown":
      return said("pastEndingUnknown");
  }
}

/** The chosen button's label as the ending saved it, the app's own button as the fact it was worded from. */
function chosenLabel(ending: NamedEnding): string | SaidPart {
  if (ending.label === undefined) return saidPart("pastEndingAnOption");
  return ending.labelSaid ?? ending.label;
}

/**
 * How a past card says it ended (`pastEndingSaid`), in the process's
 * language; served text words it with `inLanguage(SOURCE_LANGUAGE, ...)`
 * (docs/i18n.md, "What stays English").
 */
export function pastEndingWords(ending: NamedEnding): string {
  const fact = pastEndingSaid(ending);
  return (
    wordSaid(fact) ??
    englishOf(pastEndingSaid(ending, ending.label ?? saidPart("pastEndingAnOption")))
  );
}

/** A closed card's ending with a choice its body's own script made credited as its resolution did. */
function namedEnding(past: Pick<PastCard, "ending" | "author">): NamedEnding {
  const { by } = past.ending;
  return { ...past.ending, by: by === "frame" ? scriptChooser(past.author) : by };
}

/**
 * How a closed card says it ended (INF-500): a choice its body's own script
 * made reads in the name the resolution credited (`scriptChooser`), never
 * as the captain's. The saved ending keeps `frame`.
 */
export function pastCardEndingWords(past: Pick<PastCard, "ending" | "author">): string {
  return pastEndingWords(namedEnding(past));
}

/**
 * `pastCardEndingWords` as a fact, for a reader that words it in its own
 * language later (the record's Cards row): the chosen button's label fills
 * its blank with the fact the card's body saved it from (`cardTextSaid`), as
 * the past card's own line words it, when that fact fills its blanks only
 * with words, counts and times; otherwise with the label as saved.
 */
export function pastCardEndingSaid(past: Pick<PastCard, "ending" | "author" | "body">): Said {
  const ending = namedEnding(past);
  if (ending.labelSaid) return pastEndingSaid(ending);
  const fact = ending.label === undefined ? undefined : cardTextSaid(ending.label, past.body);
  const part = fact && saidPartSchema.safeParse(fact);
  return pastEndingSaid(ending, part?.success ? part.data : chosenLabel(ending));
}
