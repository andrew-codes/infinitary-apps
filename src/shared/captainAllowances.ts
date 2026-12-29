import { z } from "zod";
import type { CardAnswer } from "./cardAnswers";
import { type HoldOverride, reviewerOverrideWords, standingOverrideWords } from "./holds";

/** A check as the captain's approval card showed it: its id, what it does, what it uses and the cost of one run. */
export type ListedCheck = { id: string; action: string; resources: string; cost: string };

/**
 * A yes the captain gave on a crewmate's own card (INF-3170 piece 2,
 * `docs/delivery-rigor.md` "What the captain already allowed"): their own
 * click on the action the crewmate marked with what a yes covers
 * (`emit_card.allows`), or, INF-4446, on the approval of a check's own card
 * (`emit_card.validation_request`). The app keeps the words and never reads
 * them: the agent that reads the record judges whether a later ask falls
 * inside it.
 */
export type CaptainAllowance = {
  /**
   * The captain's click as words (`choiceWords`): the button, its card, their
   * answer to each question the mark named, a no included (`yesSaid`), and
   * anything they wrote beside it.
   */
  words: string;
  /** What the yes covers, as its card said it: the crewmate's words, or a check's declared resources and cost (`checkYesCovers`). */
  covers: string;
  card: string;
  at: number;
  /**
   * The action key of a call the action gate stopped, when the card's yes
   * named one (`allows.gate`, docs/action-gate.md, "The captain's yes"):
   * that exact call may run once.
   */
  gate?: string;
  /** When that call ran on this yes; a used yes lets no later call run. */
  gateUsed?: number;
  /**
   * INF-18616: the checks an approval card listed and the captain ticked.
   * The yes covers these and no other check (`yesListsCheck`). Absent on a
   * yes in words, and on a check's yes kept before the app listed them,
   * where the crewmate judges what falls inside it.
   */
  checks?: readonly ListedCheck[];
};

/**
 * An answer that makes a marked button a yes (`allows.when`): one of these
 * values, picked for this question. A button that sends answers says yes or
 * no only through them, so the card names which, as a plan part's `when` does.
 * Unbounded here: the emit refusal owns what a mark may name and says what
 * passes, which a shape error on the way from a worker computer cannot.
 */
export const yesAnswerSchema = z.object({
  question: z.string(),
  values: z.array(z.string()),
});
export type YesAnswer = z.infer<typeof yesAnswerSchema>;

/** A crewmate's marked yes as its card declares it (`emit_card.allows`). */
export type AllowsMark = { action: string; covers: string; gate?: string; when?: YesAnswer[] };

/** A crewmate's card whose action records a yes covering `covers` once the captain clicks it, and with `when`, only if they picked one of its answers. */
export type AllowanceOffer = {
  card: string;
  /** The card's offer the yes was declared on; a click on another offer records nothing. */
  offer: string;
  action: string;
  covers: string;
  /** The stopped call's action key the yes lets run once. */
  gate?: string;
  /**
   * The answers that say yes, any one of them enough. Absent when the click
   * itself is the yes: the card asks no question with options, or its offer
   * was saved before a mark had to name them.
   */
  when?: YesAnswer[];
};

/**
 * What the host keeps of a card's marked yes shown on `offer`, when there
 * are both: a `gate` key ties it to the one stopped call it lets run
 * (docs/action-gate.md, "The captain's yes").
 */
export function allowanceOfferOf(
  allows: AllowsMark | undefined,
  offer: string | undefined,
): Omit<AllowanceOffer, "card"> | undefined {
  if (!allows || !offer) return undefined;
  const gate = allows.gate?.trim();
  return {
    offer,
    action: allows.action,
    covers: allows.covers.trim(),
    ...(gate ? { gate } : {}),
    ...(allows.when?.length ? { when: allows.when } : {}),
  };
}

/**
 * Whether a click on a marked button is a yes: always with no `when`, else
 * when the captain picked any one answer it names. A skip's Default is the
 * card's proposal and words under Something else are no option, so neither
 * is a yes.
 */
export function answersSayYes(
  when: readonly YesAnswer[] | undefined,
  answers: readonly CardAnswer[] | undefined,
): boolean {
  if (!when?.length) return true;
  return (answers ?? []).some(
    (answer) =>
      !answer.skipped &&
      !answer.json &&
      when.some(
        (entry) =>
          entry.question === answer.name &&
          answer.values.some((value) => entry.values.includes(value)),
      ),
  );
}

/**
 * A recorded yes as a later reader is served it, with the task it was given
 * on when that is another: `plan` when that task is the approved plan that
 * filed the reader's task as a part, or that plan's own earlier work.
 */
export type ServedAllowance = CaptainAllowance & {
  from?: { key: string; title: string; plan?: true };
};

/** What a crewmate's turn is served as already allowed: the override standing on its own task and each recorded yes it carries. */
export type AlreadyAllowed = {
  override?: Pick<HoldOverride, "words" | "holds" | "until">;
  allowances: readonly ServedAllowance[];
};

/** Who reads the list: the task's own crewmate, or the reviewer of its change. */
export type AllowedReader = "crewmate" | "reviewer";

/** The heading every list opens with, so the rule that points at it can name it. */
export const ALREADY_ALLOWED_HEADING = "Already allowed";

/** What a crewmate's list says when nothing stands, so an earlier list it read is not taken as current. */
// i18n-exempt: served to the model, never shown.
export const NOTHING_ALREADY_ALLOWED = "Nothing is recorded as already allowed on this task now.";

/** How a crewmate's list opens, the same bytes in every brief that carried one. */
export function alreadyAllowedOpening(reader: AllowedReader): string {
  return `${ALREADY_ALLOWED_HEADING}, as the app recorded it from the captain's own words and clicks${reader === "reviewer" ? " on this change" : " on this task"}:`;
}

/** One yes, with its card, which a check request names to take its approval from it (INF-4446). */
function allowanceLine(entry: ServedAllowance): string {
  // i18n-exempt: served to the model, never shown.
  const where = entry.from
    ? ` on ${entry.from.key} "${entry.from.title}", ${entry.from.plan ? "whose approved plan filed this task" : "whose work this is"}`
    : "";
  // i18n-exempt: served to the model, never shown.
  const gate = entry.gate
    ? ` It lets the stopped call ${entry.gate} run once${entry.gateUsed ? ", and that call already ran on it" : ""}.`
    : "";
  // i18n-exempt: served to the model, never shown.
  const listed = entry.checks
    ? ` It lists ${entry.checks.map((check) => check.id).join(", ")} and covers no other check: ask for another on a new card.`
    : "";
  return `- The captain's yes${where} (${entry.card}): "${entry.words}". What it covers, as its card said it: "${entry.covers}".${gate}${listed}`;
}

/**
 * The one "already allowed" list a crewmate or a reviewer is served
 * (INF-3170 piece 2): the captain's standing override and each yes the app
 * recorded from their click. A yes on it is that consent, so a later ask it
 * covers is not asked again; the reader judges what falls inside it. A
 * write `github_write` would keep for the captain's click goes on the yes
 * it names as its allowance (`kept-write`); a browser handoff and anything
 * no entry names still ask. Empty when nothing is recorded. `write` is the
 * reader's name for that write (`standingOverrideWords`); only a crewmate's
 * list names it.
 */
export function alreadyAllowedWords(
  allowed: AlreadyAllowed,
  reader: AllowedReader,
  write: string,
): string {
  const lines = [
    ...(allowed.override
      ? [
          `- ${reader === "reviewer" ? reviewerOverrideWords(allowed.override) : standingOverrideWords(allowed.override, write)}`,
        ]
      : []),
    ...allowed.allowances.map(allowanceLine),
  ];
  if (lines.length === 0) return "";
  const close =
    reader === "reviewer"
      ? "Access or a step an entry covers is not a finding; access or a step none covers still needs the captain's consent on a card."
      : `Where an ask of yours falls inside an entry, it is that consent: do not ask again; for a write ${write} would keep, name the entry's card as its allowance, except a yes the action gate kept, which lets only its own call run, once. A browser handoff and anything no entry names still ask. Only the captain's words take an entry back.`;
  return [alreadyAllowedOpening(reader), ...lines, close].join("\n");
}

/** What a crewmate is served when the captain takes back a recorded yes. */
export function allowanceTakenBackWords(entry: Pick<CaptainAllowance, "words" | "covers">): string {
  return `The captain took back their yes "${entry.words}", which covered "${entry.covers}": ask again before anything it covered.`;
}

/** A recorded yes as its timeline row says it. */
export function allowanceRowWords(entry: Pick<CaptainAllowance, "words" | "covers">): string {
  return `You said yes: "${entry.words}". It covers: "${entry.covers}"`;
}

/**
 * The captain's Allow on a Secrets use card as a recorded yes's words
 * (docs/secrets.md, "One yes for a check and its key"); the card's title
 * names the key and the program, and is left out when unknown. The scope
 * rides in the words, since the host never judges what a reason names.
 */
export function secretsAllowWords(title: string): string {
  // i18n-exempt: the record's words, served to the model like choiceWords' click; the card's title is already in the captain's language.
  return `Allow on ${title.trim() ? `the Secrets card "${title.trim()}"` : "a Secrets card"}: a yes only for the check its reason names, never a deploy, send or other action`;
}
