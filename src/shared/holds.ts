import { sameRequestLink } from "./forge.ts";
import {
  englishOf,
  type Said,
  type SaidPart,
  said,
  saidList,
  saidPart,
  saidTally,
} from "./i18n/said.ts";

/**
 * Where a way names the crewmate's write where the project lives, which
 * `softHoldWords` fills with its reader's name for that write: a crewmate
 * served commands reads it as a command, everyone else as `github_write`.
 */
const WRITE_SLOT = "{write}";

export type HoldOwner = "captain" | "firstmate" | "crewmate" | "outside" | "nobody";
export type HoldAction =
  | "close"
  | "start"
  | "move"
  | "merge"
  | "run"
  | "write"
  | "link"
  | "publish"
  | "file"
  | "escalate";

/**
 * Every hold the app places on work, in one list, each with its level
 * (INF-242's plan, moves 2 and 3 of INF-484; docs/delivery-rigor.md, "The
 * holds"). A hold is `fixed` only when no word of the captain's changes
 * what it rests on - a physical limit or a fact outside the app. One that
 * rests on a fact the app holds, on his own consent or on a number the app
 * made up is `soft`: his words, relayed by the first mate as one recorded
 * override (`HoldOverride`), pass it. Which level a hold takes is a
 * judgment its author and reviewer make by the four questions, never a
 * lint; `scripts/holds.ts` in `pnpm check` only keeps this list, its sites
 * and the docs table in step.
 *
 * Each site cites its hold through `overridePasses`, `softHoldWords` or
 * `fixedHoldWords`, so a refusal names its kind and every kind here has a
 * site. A soft hold with `way` is passed by the captain's words another
 * way, which the refusal already names; every other soft hold is passed by
 * the override.
 */
export const HOLDS = {
  "asks-first": {
    appliesWhen: ["merge"],
    endedBy: ["captain"],
    level: "soft",
    restsOn: "consent",
    name: "asking first",
  },
  decisions: {
    appliesWhen: ["close", "merge"],
    endedBy: ["captain", "outside"],
    level: "soft",
    restsOn: "record",
    name: "the open decisions",
  },
  waits: {
    appliesWhen: ["close", "merge"],
    endedBy: ["crewmate", "outside", "firstmate"],
    level: "soft",
    restsOn: "record",
    name: "the waits",
  },
  parts: {
    appliesWhen: ["close", "merge"],
    endedBy: ["crewmate"],
    level: "soft",
    restsOn: "record",
    name: "the open parts",
  },
  checks: {
    appliesWhen: ["merge"],
    endedBy: ["outside"],
    level: "soft",
    restsOn: "record",
    name: "the checks",
  },
  proof: {
    appliesWhen: ["close", "merge"],
    endedBy: ["crewmate"],
    level: "soft",
    restsOn: "record",
    name: "the delivery proof",
  },
  story: {
    appliesWhen: ["publish", "merge"],
    endedBy: ["crewmate"],
    level: "soft",
    restsOn: "consent",
    name: "the saved story",
  },
  escalation: {
    appliesWhen: ["escalate"],
    endedBy: ["captain"],
    level: "soft",
    restsOn: "made-up number",
    name: "the stronger-model limit",
    way: "the captain names the model",
  },
  "program-bound": {
    appliesWhen: ["file"],
    endedBy: ["firstmate", "crewmate"],
    level: "soft",
    restsOn: "consent",
    name: "the program's bound",
    way: "on the captain's words the crewmate that started it raises it with infinitary-task-axi program, or the first mate with update_task program_bound",
  },
  "start-waits": {
    appliesWhen: ["start", "move"],
    endedBy: ["firstmate", "crewmate", "outside", "captain"],
    level: "soft",
    restsOn: "record",
    name: "a start's waits",
    way: "the first mate removes the wait on the captain's words",
  },
  // i18n-exempt: hold words served to the agents in their soft-hold sentence, not shown to a person
  "card-question": {
    appliesWhen: ["start"],
    endedBy: ["captain", "firstmate"],
    level: "soft",
    restsOn: "consent",
    name: "the open question card",
    way: "the first mate has read the captain's answer on that card, the captain types their own words, or the first mate withdraws the card, and the first mate starts the task again",
  },
  "load-line": {
    appliesWhen: ["run"],
    endedBy: ["outside"],
    level: "soft",
    restsOn: "record",
    name: "the heavy-run line",
  },
  "cost-limit": {
    appliesWhen: ["run"],
    endedBy: ["captain"],
    level: "soft",
    restsOn: "consent",
    name: "the cost limit",
  },
  // i18n-exempt: hold words served to the agents in their soft-hold sentence, not shown to a person
  "model-levels": {
    appliesWhen: ["start", "move"],
    endedBy: ["captain"],
    level: "soft",
    restsOn: "record",
    name: "the model levels",
    way: "the captain places a model that can take it on a level in Settings, names one for the task, or adds a sign-in that serves one where it runs",
  },
  // i18n-exempt: hold words served to the agents in their soft-hold sentence, not shown to a person
  "kept-write": {
    appliesWhen: ["write"],
    endedBy: ["captain"],
    level: "soft",
    restsOn: "consent",
    name: "the kept write",
    way: `the captain clicks the button that sends it, or ${WRITE_SLOT} names as its allowance a yes that still stands and covers it: a direction the task's crew is served, heard from the captain, by its d: id, a card on the task's Already allowed list, or standing for the captain's standing override`,
  },
  // i18n-exempt: the merge refusal is served to agents in English
  "draft-review-only": {
    appliesWhen: ["merge"],
    endedBy: ["captain"],
    level: "soft",
    restsOn: "consent",
    name: "the review-only merge hold",
    way: "the captain chooses Send for review only if this pull request is still a draft, then clicks Merge on its current merge card; neither words nor an override pass it",
  },
  "host-rules": {
    appliesWhen: ["merge"],
    endedBy: ["outside"],
    level: "fixed",
    restsOn: "outside fact",
    name: "the rules where the project lives",
  },
  "nothing-to-merge": {
    appliesWhen: ["merge"],
    endedBy: ["nobody"],
    level: "fixed",
    restsOn: "physical limit",
    name: "nothing to merge",
  },
  "sign-in": {
    appliesWhen: ["run"],
    endedBy: ["captain"],
    level: "fixed",
    restsOn: "outside fact",
    name: "the sign-in",
  },
  "sent-once": {
    appliesWhen: ["write", "merge"],
    endedBy: ["nobody"],
    level: "fixed",
    restsOn: "outside fact",
    name: "sending once",
  },
  "recorded-path": {
    appliesWhen: ["merge", "link"],
    endedBy: ["nobody"],
    level: "fixed",
    restsOn: "physical limit",
    name: "the recorded path",
  },
} as const satisfies Record<
  string,
  {
    appliesWhen: readonly [HoldAction, ...HoldAction[]];
    endedBy: readonly [HoldOwner, ...HoldOwner[]];
    level: "soft" | "fixed";
    restsOn: "consent" | "record" | "made-up number" | "outside fact" | "physical limit";
    name: string;
    way?: string;
  }
>;

export type HoldKind = keyof typeof HOLDS;

/** A soft hold the recorded override passes: every soft hold without its own way. */
export type OverridableHold = {
  [K in HoldKind]: (typeof HOLDS)[K] extends { level: "soft"; way?: undefined } ? K : never;
}[HoldKind];
export type FixedHold = {
  [K in HoldKind]: (typeof HOLDS)[K] extends { level: "fixed" } ? K : never;
}[HoldKind];

export const HOLD_KINDS = Object.keys(HOLDS) as HoldKind[];

export const OVERRIDABLE_HOLDS = HOLD_KINDS.filter(
  (kind) => HOLDS[kind].level === "soft" && !("way" in HOLDS[kind]),
) as OverridableHold[];

export function isOverridable(kind: HoldKind): kind is OverridableHold {
  return (OVERRIDABLE_HOLDS as HoldKind[]).includes(kind);
}

/** A branch exception has no numbered request: both the address and the failed checks belong to its version. */
export type BranchCheckTarget = {
  repoId: string;
  origin: string;
  branch: string;
  head: string;
  failed: string[];
};

/**
 * The captain's one recorded override on a task: his own words, the soft
 * holds the first mate declared they pass, and how long - this version or
 * the task's life, the first mate's reading of his words. The app keeps the
 * words and never reads them; it checks only that each hold is soft and
 * that the turn carried his words.
 */
export type HoldOverride = {
  words: string;
  holds: OverridableHold[];
  until: "version" | "task";
  /** The covered version, except for a batch branch whose binding carries its head. */
  head?: string;
  /**
   * The pull request that version belongs to, as the task's facts named it
   * when the override was given - the task's own, or one it selected to
   * read (`docs/forge.md`, "A requested merge") - so the record binds the
   * override to that pull request rather than to whatever the task names later.
   */
  prNumber?: number;
  /** Its head stays inside this binding: an older reader cannot treat it as a head-only override. */
  branchChecks?: BranchCheckTarget;
  /** The verified request page when the exception was given. */
  prUrl?: string;
  /**
   * The words are the captain's click on a merge (INF-1966): the completion
   * card's merge, Merge when checks pass among its words, or an ordinary
   * request_merge card's. That click is his approval of the merge, kept
   * until the checks pass, not a general override. Older saved overrides
   * carrying this marker remain in history but never stand or pass a hold.
   */
  mergeClick?: true;
  /**
   * The words are the text of the captain's standing direction of the
   * task's project, cited by its id (INF-7021), at the revision that was
   * current and heard when the first mate cited it. The override stands
   * only while that revision does: the host ends it once the direction is
   * revised or retired (`CaptainOverrides.directionsChanged`), and the
   * captain's own words replace it but never the other way round.
   */
  direction?: { id: string; revision: number };
  at: number;
};

/**
 * An ordinary merge click approves only its scoped merge, never an
 * override (INF-3284). Explicit words and exception clicks remain separate.
 */
export function mergeClickRefusal(words: string): string {
  return `Override refused: nothing was recorded. The words cited, "${words}", are the captain's click on a merge: approval of that change at that version, not a general override. The app keeps that scoped approval and its accepted repairs until the checks pass; the click never passes the checks or any other hold. Only separately given words or an explicit exception choice can declare an override.`;
}

export function standingOverride(
  delivery: { override?: HoldOverride } | null | undefined,
  head?: string,
): HoldOverride | undefined {
  const override = delivery?.override;
  if (!override || override.mergeClick) return undefined;
  const version = override.branchChecks?.head ?? override.head;
  return override.until === "task" || (head !== undefined && head === version)
    ? override
    : undefined;
}

export function overridePasses(
  delivery: { override?: HoldOverride } | null | undefined,
  kind: OverridableHold,
  head?: string,
  request?: string | BranchCheckTarget | null,
): boolean {
  const saved = delivery?.override;
  const branch = saved?.branchChecks;
  if (branch)
    return (
      saved.until === "version" &&
      !saved.mergeClick &&
      kind === "checks" &&
      saved.holds.includes(kind) &&
      !!request &&
      typeof request !== "string" &&
      head === branch.head &&
      request.head === head &&
      request.repoId === branch.repoId &&
      request.origin === branch.origin &&
      request.branch === branch.branch &&
      request.failed.length > 0 &&
      request.failed.every((name) => branch.failed.includes(name))
    );
  const override = standingOverride(delivery, head);
  return (
    !!override?.holds.includes(kind) &&
    (override.until === "task" ||
      (request && typeof request !== "string"
        ? override.prNumber === undefined && override.prUrl === undefined
        : request === undefined || sameRequestLink(override.prUrl, request)))
  );
}

/**
 * What `from` names to reuse the words of the override standing on a task
 * (INF-1582 finding 2): the first mate names more holds with the captain's
 * one recorded sentence, so a second sentence is never asked for the same
 * go-ahead.
 */
export const STANDING_WORDS_FROM = "standing";

/**
 * The captain's click on a card's button as the words it records (INF-1582
 * finding 2): the button's words, the card they were on, and anything they
 * wrote beside the click. The same on every card, the first mate's and a
 * crewmate's, Merge anyway included.
 */
export function choiceWords(label: string, cardTitle: string, written?: string): string {
  const said = written?.trim();
  return `${label}, on the card "${cardTitle}"${said ? `: ${said}` : ""}`;
}

/** The holds an override passes, in the captain's words: `the review and the checks`. */
export function holdNames(kinds: readonly HoldKind[]): string {
  const names = kinds.flatMap((kind) => (HOLDS[kind] ? [HOLDS[kind].name] : []));
  return names.length <= 1
    ? (names[0] ?? "")
    : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
}

/** How long an override lasts, as its row says it: the version itself rides the record, never the words. */
export function overrideSpan(override: Pick<HoldOverride, "until">): string {
  return override.until === "task" ? "for the rest of this task" : "for this version";
}

/** The override as its timeline row says it: what their words pass, for how long, and their words. */
export function overrideWords(override: Pick<HoldOverride, "words" | "holds" | "until">): string {
  return `Your words pass ${holdNames(override.holds)} ${overrideSpan(override)}: "${override.words}"`;
}

/**
 * The captain's standing override as a crewmate on the task is served it
 * (INF-1216): his words, what they pass and for how long. His words also
 * stand in for the crewmate's own consent asks they reach - the crewmate
 * judges which - while the asks that reach outside the task or need him
 * in person keep their own. `write` is the crewmate's name for its write
 * where the project lives, `appTool("github_write")` from the core caller,
 * since a crewmate served commands reads that write as a command and this
 * shared module cannot import the words helper.
 */
export function standingOverrideWords(
  override: Pick<HoldOverride, "words" | "holds" | "until">,
  write: string,
): string {
  if (!holdNames(override.holds))
    return `The captain's earlier count holds are retired, but their standing words still apply ${overrideSpan(override)}: "${override.words}". Judge which consent asks their words reach; for a check that declares what it uses, a validation effect or a write ${write} would keep that these words cover, name ${STANDING_WORDS_FROM} as its allowance. An effect still needs exact independent clearance. Keychain or signing access, writes outside the project and browser handoffs still ask. Only their words take it back.`;
  return `The captain's standing override on this task, recorded by the first mate: their words pass ${holdNames(override.holds)} ${overrideSpan(override)}: "${override.words}". Where their words reach a consent ask of your own, such as their plan's allowance, they are that consent and you do not ask again; for a check that declares what it uses, a validation effect or a write ${write} would keep that these words cover, name ${STANDING_WORDS_FROM} as its allowance. An effect still needs exact independent clearance. Keychain or signing access, writes outside the project and browser handoffs still ask. Only their words take it back.`;
}

/**
 * An override standing on a task this one is part of, as this task's
 * crewmate is served it (INF-1939 friction 5): a labeled fact, never this
 * task's own ask or consent. The captain's words reach the tasks they cover
 * through the first mate recording them on each (the captain's pick "Fact
 * only; first mate passes your words to each covered step").
 */
export function inheritedOverrideWords(
  override: Pick<HoldOverride, "words" | "holds" | "until">,
  from: { key: string; title: string },
): string {
  const passes = holdNames(override.holds);
  return `Inherited, not this task's ask: the captain's standing override on ${from.key} "${from.title}", the task this one is part of${passes ? ` (it passes ${passes} on that task)` : ""}: "${override.words}". It passes no hold and stands in for no consent ask on this task. Where their words cover this task, the first mate records them on it.`;
}

/** What the reviewer of a change is served while the captain's override stands on it (INF-1216). */
export function reviewerOverrideWords(
  override: Pick<HoldOverride, "words" | "holds" | "until">,
): string {
  if (!holdNames(override.holds))
    return `The captain's standing words on this change ${overrideSpan(override)}: "${override.words}". The earlier count holds are retired; access or a step their words cover is not a finding.`;
  return `The captain's standing override on this change: their words pass ${holdNames(override.holds)} ${overrideSpan(override)}: "${override.words}". Access or a step their words cover is not a finding.`;
}

/**
 * What a crewmate is served beside a standing override whose words are a
 * direction's (INF-7021): it lasts only while that direction's revision does.
 */
export function directionOverrideWords(direction: NonNullable<HoldOverride["direction"]>): string {
  // i18n-exempt: served to a crewmate, never shown to a person
  return `These words are the captain's direction d:${direction.id}, revision ${direction.revision}: the override ends when that direction is revised or retired.`;
}

/** What a crewmate is served when the direction its standing override cited changes (INF-7021). */
export function directionOverrideEndedWords(
  override: Pick<HoldOverride, "holds"> & { direction: NonNullable<HoldOverride["direction"]> },
): string {
  // i18n-exempt: served to a crewmate, never shown to a person
  return `The captain's direction d:${override.direction.id} was revised or retired, so the standing override on this task that cited it ended: ${holdNames(override.holds)} hold again, and its words no longer stand in for your consent asks.`;
}

/** What a crewmate is served when the captain takes his override back (INF-1216). */
export function overrideTakenBackWords(override: Pick<HoldOverride, "holds">): string {
  return `The captain took back their standing override on this task: ${holdNames(override.holds)} hold again, and their earlier words no longer stand in for your consent asks.`;
}

/**
 * Each hold an override can pass, as the captain reads it on the task's
 * record and a merge card's strip in their own language (INF-7021);
 * `HOLDS`' names stay the words the crew is served. A kind a later version
 * retired, still on a saved override, reads as a retired hold.
 */
const HOLD_SAID = {
  "asks-first": "taskHoldAsksFirst",
  decisions: "taskHoldDecisions",
  waits: "taskHoldWaits",
  parts: "taskHoldParts",
  checks: "taskHoldChecks",
  proof: "taskHoldProof",
  story: "taskHoldStory",
  "load-line": "taskHoldLoadLine",
  "cost-limit": "taskHoldCostLimit",
} as const satisfies Record<OverridableHold, string>;
const RETIRED_HOLD_SAID = "taskHoldRetired";

function holdSaidName(kind: string) {
  return Object.hasOwn(HOLD_SAID, kind) ? HOLD_SAID[kind as OverridableHold] : RETIRED_HOLD_SAID;
}

/** The holds an override passes, as one list the record words where it is shown. */
export function holdsSaid(holds: readonly string[]): SaidPart {
  const [first = RETIRED_HOLD_SAID, ...rest] = [...new Set(holds.map(holdSaidName))];
  return saidList([first, ...rest]);
}

/**
 * `holdNames` as one list the record words where it is shown, while every
 * hold is one an override passes now; none for a saved override holding a
 * hold since retired, whose line `holdNames` words without it.
 */
export function holdNamesSaid(holds: readonly string[]): SaidPart | undefined {
  return holds.length > 0 && holds.every((kind) => Object.hasOwn(HOLD_SAID, kind))
    ? holdsSaid(holds)
    : undefined;
}

/** The facts strip's override cell: each hold their words pass; a hold a later version retired keeps its place. */
export function overrideCellSaid(holds: readonly string[]): SaidPart {
  return saidTally(holds.map((kind) => saidPart(holdSaidName(kind))));
}

export function overrideCellWords(holds: readonly OverridableHold[]): string {
  return englishOf(overrideCellSaid(holds));
}

/**
 * `overrideWords` as the strip's override cell keeps it for rest, a fact
 * each window words in its own language; the captain's words stay as they
 * wrote them. Its list leaves out a retired hold beside one that still
 * holds, as `holdNames` does.
 */
export function overrideRestSaid(override: Pick<HoldOverride, "words" | "holds" | "until">): Said {
  const known = override.holds.filter((kind) => Object.hasOwn(HOLD_SAID, kind));
  return said(
    override.until === "task"
      ? "recordNoteHostOverrideForTask"
      : "recordNoteHostOverrideForVersion",
    { holds: holdsSaid(known.length > 0 ? known : override.holds), words: override.words },
  );
}

/**
 * The sentence a soft refusal ends with, naming the override for whoever
 * reads it: the first mate declares one on the captain's words; a crewmate
 * only passes his words on. A hold with its own way names that way. A way
 * that names the write where the project lives names it as `write`: a
 * crewmate's site passes `appTool("github_write")`, while the first mate
 * reads the crewmate's tool by the name every record gives it.
 */
export function softHoldWords(
  kind: Exclude<HoldKind, FixedHold>,
  audience: "firstmate" | "crewmate",
  write = "github_write",
): string {
  const hold = HOLDS[kind];
  if ("way" in hold)
    return `Soft hold ${kind}: it passes when ${hold.way.replace(WRITE_SLOT, write)}.`;
  return audience === "firstmate"
    ? `Soft hold ${kind}: the captain's own words pass it; when their words in this turn, or their reply or click on a card of the task or Crewmate tab line, pass it, declare it with update_task override (from cites one not in this turn).`
    : `Soft hold ${kind}: only the captain's words pass it, relayed by the first mate; if they gave them, in a reply, a click on your card's button or the Crewmate tab, report them, naming the card or the Crewmate tab they came in.`;
}

/** The sentence a fixed limit's refusal ends with: no one's word passes it. */
export function fixedHoldWords(kind: FixedHold): string {
  return `This is the fixed limit ${kind}: no one's word passes it.`;
}

/**
 * The refusal of an override that names a hold it cannot pass (INF-762): a
 * fixed limit, which no one's word passes, or a soft hold the captain's
 * words pass another way. Nothing is recorded, and the refusal ends with
 * each such hold's own sentence, so the first mate reads the fact that
 * holds it. `undefined` when the override passes every hold named.
 */
export function overrideRefusal(kinds: readonly HoldKind[]): string | undefined {
  const held = [...new Set(kinds)].filter((kind) => !isOverridable(kind));
  if (held.length === 0) return undefined;
  const sentences = held.map((kind) =>
    // A hold a later version retired, named from an older record or habit.
    !HOLDS[kind]
      ? `${kind} is a retired hold: nothing holds on it now, so leave it out.`
      : HOLDS[kind].level === "fixed"
        ? fixedHoldWords(kind as FixedHold)
        : softHoldWords(kind as Exclude<HoldKind, FixedHold>, "firstmate"),
  );
  return `Override refused: nothing was recorded. ${sentences.join(" ")}`;
}

/** Reads the sentences above by their opening, which a reader's own names for the tools leave as it is. */
const HOLD_NAMED = /(?:Soft hold|This is the fixed limit) ([a-z-]+):/g;

/** The hold a refusal's sentence names, the last one when it names several; undefined when it names none. */
export function holdNamedIn(text: string): HoldKind | undefined {
  const kind = [...text.matchAll(HOLD_NAMED)].at(-1)?.[1];
  return kind && Object.hasOwn(HOLDS, kind) ? (kind as HoldKind) : undefined;
}

/**
 * `text` with every hold sentence taken out, for a line the captain reads:
 * the sentences speak to the agents who act on a refusal, and his own line
 * says what happened in his words. Only the exact sentences above are taken.
 */
export function withoutHoldWords(text: string): string {
  let out = text;
  for (const kind of Object.keys(HOLDS) as HoldKind[]) {
    const hold = HOLDS[kind];
    const sentences =
      hold.level === "fixed"
        ? [fixedHoldWords(kind as FixedHold)]
        : [
            softHoldWords(kind as Exclude<HoldKind, FixedHold>, "firstmate"),
            softHoldWords(kind as Exclude<HoldKind, FixedHold>, "crewmate"),
          ];
    for (const sentence of sentences)
      out = out.split(` ${sentence}`).join("").split(sentence).join("");
  }
  return out;
}
