import { GATE_CALL_MAX } from "@shared/actionGate";
import { type AllowsMark, answersSayYes, type YesAnswer } from "@shared/captainAllowances";
import { anythingElseOf, type CardAnswer } from "@shared/cardAnswers";
import { type QuestionForm, questionForms } from "@shared/cardQuestions";
import { cardSizeRefusal } from "@shared/cardSize";
import { requestWriteEffectOf } from "@shared/cards";
import { servedNumber } from "@shared/i18n/format";
import * as m from "@shared/i18n/messages.generated";
import { said, saidMark } from "@shared/i18n/said";
import type { WriteAsk } from "@shared/writeAsk";
import { appTool } from "../axi/appToolWords";
import { clean, KnowledgeRefusal, MAX } from "../knowledge/access";
import { stoppedCall } from "../policy/actionGateService";
import { CardRefusedError, type DeclaredCardInput, type EmittedAction } from "../session/tools";
import type { TaskEvent } from "../storage/taskEventStore";
import type { TaskRecord } from "../storage/taskRecords";
import { reviewBuilderOf } from "../tasks/taskView";
import { escapeCardText } from "./cardText";
import { allowsStrip, gateStrip } from "./requestStrips";

/**
 * A crewmate card's yeses the host keeps: a marked yes (`allows`) and a
 * standing yes beside a kept write (`standing`, docs/forge.md, "A yes that
 * still stands"), the same send whose click also asks the first mate to keep
 * the card's words as a project direction heard from that card.
 */

/**
 * A crewmate's marked yes (`allows`, INF-3170 piece 2) names one ordinary
 * action of the card - no effect, and not the validation approval, whose
 * click the app keeps on its own (a check's yes among the captain's other
 * yeses, INF-4446) - and says what the yes covers.
 */
export function allowsRefusal(input: DeclaredCardInput): void {
  const allows = input.allows;
  if (!allows) return;
  const action = input.actions.find((entry) => entry.id === allows.action);
  if (!action || action.effect)
    throw new Error(
      `Card refused: allows names "${allows.action}", which is not an ordinary action of this card. Name the action whose click is the captain's yes, one with no effect.`,
    );
  if (input.validationDecision?.action === allows.action)
    throw new Error(
      "Card refused: allows and validation_request name the same action. The app keeps that approval itself, a check's as the captain's yes; mark a different yes, or leave allows out.",
    );
  if (!allows.covers.trim())
    throw new Error(
      "Card refused: allows needs covers, saying what the captain's yes allows, as the card asks it.",
    );
  const why = yesWhenRefusal(input.body, allows.when ?? []);
  if (why) throw new Error(`Card refused: ${why}`);
}

/**
 * Why the answers a mark names as the yes cannot tell a yes from a no on
 * this body, or undefined. The host never reads what an option means, so a
 * card that offers options says which of them is the yes.
 */
function yesWhenRefusal(body: string, when: readonly YesAnswer[]): string | undefined {
  const asked = questionForms(body).filter((question) => question.options.length > 0);
  if (when.length === 0)
    // i18n-exempt: a refusal served to the crewmate, never shown to a person
    return asked[0]
      ? `allows marks a button that also sends the answer to "${asked[0].name}", so a no there would be kept as the captain's yes. Name the answers that mean yes in allows.when, as [{question: "${asked[0].name}", values: [...]}]. When the click itself is the yes whatever they pick, name every option of one required question, or ask for the yes on a card of its own with no question.`
      : undefined;
  for (const { question: name, values } of when) {
    const question = asked.find((entry) => entry.name === name);
    if (!question)
      // i18n-exempt: a refusal served to the crewmate, never shown to a person
      return `allows.when names the question "${name}", but the body asks ${asked.length > 0 ? `only ${asked.map((entry) => `"${entry.name}"`).join(", ")}` : "no question with options"}. Name a radio, checkbox or select question of the body by its control name.`;
    if (values.length === 0)
      // i18n-exempt: a refusal served to the crewmate, never shown to a person
      return `allows.when names no value for "${name}". List the values that mean yes.`;
    for (const value of values) {
      const offered = question.options.filter((option) => option.value === value);
      if (offered.length !== 1)
        // i18n-exempt: a refusal served to the crewmate, never shown to a person
        return offered.length === 0
          ? `allows.when names the value "${value}", which "${name}" does not offer. Its values are ${question.options.map((option) => `"${option.value}"`).join(", ")}.`
          : `"${name}" has ${offered.length} options with the value "${value}", so its answer cannot tell the yes from the other. Give each option its own value.`;
      if (question.opening.some((option) => option.value === value))
        // i18n-exempt: a refusal served to the crewmate, never shown to a person
        return `"${name}" arrives with "${value}" already picked, so a click could keep a yes the captain never picked. Leave it unpicked.`;
    }
  }
  return undefined;
}

/** A question's options by the words the captain reads, as one phrase of alternatives. */
function optionWords(
  forms: readonly QuestionForm[],
  { question: name, values }: YesAnswer,
): string {
  const options = forms.find((entry) => entry.name === name)?.options;
  return values
    .map((value) => options?.find((option) => option.value === value)?.label || value)
    .join(" / ");
}

/** A question's own words, ready for its answer to follow. */
function askedWords(forms: readonly QuestionForm[], name: string): string {
  const asked = forms.find((entry) => entry.name === name)?.label || name;
  return /[?？:：]$/.test(asked) ? asked : `${asked}:`;
}

/**
 * The answers a marked button's yes waits on, drawn in its strip; empty when
 * the click itself is the yes. One line for them all, because any one of
 * them keeps the yes: a line each would read as if every one were needed.
 */
function yesWhenLine(body: string, when: readonly YesAnswer[] | undefined): string {
  if (!when?.length) return "";
  const forms = questionForms(body);
  const choice = when
    .map((entry) =>
      when.length > 1
        ? `${askedWords(forms, entry.question)} ${optionWords(forms, entry)}`
        : optionWords(forms, entry),
    )
    .join(" / ");
  return saidMark(said("planPartOnlyIf", { choice }), "p", "data-inf-yes-only-if");
}

/**
 * What the captain said beside a marked button, when their answers make the
 * click a yes, else undefined, so nothing is kept. It quotes their answer to
 * every question the mark names, a no included: the kept `covers` speaks for
 * all of them, so a later reader learns here which part was declined.
 */
export function yesSaid(
  body: string,
  when: readonly YesAnswer[] | undefined,
  answers: readonly CardAnswer[] | undefined,
): { words: string } | undefined {
  if (!answersSayYes(when, answers)) return undefined;
  const forms = questionForms(body);
  const named = [...new Set((when ?? []).map((entry) => entry.question))];
  const words = [
    ...named.map((name) => {
      const answer = answers?.find((entry) => entry.name === name && !entry.skipped);
      const given = [
        optionWords(forms, { question: name, values: answer?.values ?? [] }),
        answer?.written,
      ].filter(Boolean);
      // i18n-exempt: the record's words, served to the model like choiceWords' click
      return `${askedWords(forms, name)} ${given.join(", ") || "not answered"}`;
    }),
    anythingElseOf(answers),
  ];
  return { words: words.filter(Boolean).join("; ") };
}

/**
 * A review's card keeps no yes (#2277): the yes would stand on the review's
 * own task, which the reviewed work never reads, so its builder would ask the
 * captain again. A stopped call's yes (`gate`) is the review's own call and
 * stays.
 */
export function reviewYesRefusal(
  input: Pick<DeclaredCardInput, "allows">,
  record: Pick<TaskRecord, "shape" | "parentId"> | undefined,
): void {
  if (!input.allows || input.allows.gate?.trim() || !record || !reviewBuilderOf(record)) return;
  // i18n-exempt: a refusal served to the reviewer, never shown to a person
  const why = `a review's card keeps no yes: allows would keep it on this review alone, and the crewmate who built the reviewed work never sees it. For a live check, take the question off this card and record the missing check as an auto-fix finding on ${appTool("report")}.validation with kind review; the builder plans it and asks the captain once on its own check card. For any other question, show the card without allows; the app sends the captain's choice to the builder.`;
  throw new CardRefusedError(`Card refused: ${why}`, "shape", why);
}

/**
 * The stopped call a card's `allows.gate` names (docs/action-gate.md, "The
 * captain's yes"): the task's newest stop of that key the captain's yes can
 * lift. A key the gate never stopped on the task is refused, so a yes
 * covers only a call the card shows.
 */
export function allowedStop(
  timeline: () => readonly Pick<TaskEvent, "data">[],
  gate: string | undefined,
): { tool: string; input: string } | undefined {
  const key = gate?.trim();
  if (!key) return undefined;
  const call = stoppedCall(timeline(), key);
  if (call === "too-long")
    throw new Error(
      `Card refused: allows.gate names ${key}, a stopped call whose input is longer than the ${servedNumber(GATE_CALL_MAX)} characters a card can show, so no card can show the captain the exact call their yes would run. Do the same work in shorter calls instead.`,
    );
  if (!call)
    throw new Error(
      `Card refused: allows.gate names ${key}, but the action gate has not stopped that call on this task in a way the captain's yes can lift. Name the key from a stopped call's words, after it was stopped again if it ran on an earlier yes; an administrator's refusal and a hard deny take no yes.`,
    );
  return call;
}

/**
 * A consent card is refused when its body with the stopped call drawn whole
 * would not open in the window, measured as every card is (`cardSizeRefusal`).
 */
export function gateCardRefusal(
  input: Pick<DeclaredCardInput, "body" | "actions" | "allows">,
  stopped: { tool: string; input: string } | undefined,
): void {
  if (!stopped || !input.allows) return;
  const tooLarge = cardSizeRefusal(
    `${input.body}${yesStrip(input.actions, input.allows, stopped, input.body)}`,
    // i18n-exempt: a refusal served to the crewmate, never shown to a person
    "The app draws the stopped call whole on the card: make the card's own words shorter, or do the same work in shorter calls.",
  );
  if (tooLarge) throw new Error(tooLarge);
}

/** Every refusal a card's `allows` meets, then the stopped call it lets run once, if it names one. */
export function allowsStop(
  input: DeclaredCardInput,
  timeline: () => readonly Pick<TaskEvent, "data">[],
): { tool: string; input: string } | undefined {
  if (input.allows) allowsRefusal(input);
  const stopped = allowedStop(timeline, input.allows?.gate);
  gateCardRefusal(input, stopped);
  return stopped;
}

/** What the captain's yes keeps: the exact stopped call it lets run once, or what it covers. */
export function yesStrip(
  actions: readonly { id: string; label?: string }[],
  allows: AllowsMark,
  stopped: { tool: string; input: string } | undefined,
  body: string,
): string {
  const label = actions.find((action) => action.id === allows.action)?.label ?? allows.action;
  const onlyIf = yesWhenLine(body, allows.when);
  return stopped ? gateStrip(label, stopped, onlyIf) : allowsStrip(label, allows.covers, onlyIf);
}

/** The host's standing yes's action id, which no declared action may take. */
export const STANDING_YES_ACTION_ID = "inf-standing-yes";

/** Why `standing` is refused on a card that sends no kept write. */
// i18n-exempt: a refusal served to the crewmate, never shown to a person
// i18n-exempt: served to the crewmate, never shown to a person
export const STANDING_WITHOUT_WRITE = `standing rides only a card that asks to send a write ${appTool("github_write")} kept.`;

/**
 * Refuses `standing` unless the card sends one kept write where the task's own
 * project lives, from a task that is no unsafe data reader, with room for the
 * host's extra button.
 */
export function standingRefusal(
  input: DeclaredCardInput,
  ask: WriteAsk | undefined,
  record: TaskRecord | undefined,
): void {
  // i18n-exempt: refusals served to the crewmate, never shown to a person
  const why = !ask
    ? STANDING_WITHOUT_WRITE
    : ask.kind === "integration" ||
        ask.kind === "web" ||
        ask.kind === "build" ||
        ask.feedback ||
        ask.share
      ? `standing rides only a write ${appTool("github_write")} kept on your project, never an integration's, a page read, a Build row, a feedback report or a share.`
      : ask.via !== "project" || ask.own !== true || !record?.repoId
        ? "standing rides only a write on your task's own repository; a project direction cannot cover another place."
        : record.shape?.unsafe_data_reader === true
          ? "an unsafe data reader's writes always wait for the captain's tick; leave standing out."
          : input.actions.some((action) => action.id === STANDING_YES_ACTION_ID)
            ? `${STANDING_YES_ACTION_ID} is the host's own button's id; give your actions other ids.`
            : input.actions.length > 2
              ? "the host adds Yes, and make it standing as a third button, so the card declares at most its send and one other action."
              : coversRefusal(input.standing?.covers ?? "");
  if (why) throw new CardRefusedError(`Card refused: ${why}`, "shape", why);
}

/**
 * Why the direction's words cannot be saved as they stand, by the direction
 * writer's own bounds and checks, or undefined: the click approves exactly
 * the words the card showed, so none are trimmed or cut afterwards.
 */
export function coversRefusal(covers: string): string | undefined {
  // i18n-exempt: refusals served to the crewmate, never shown to a person
  if (!covers.trim())
    return "standing needs covers, the project direction's words in the captain's voice.";
  try {
    if (clean(covers, "covers", MAX.explanation, true) !== covers)
      // i18n-exempt: a refusal served to the crewmate, never shown to a person
      return "covers must be the direction's exact words, with no space before or after them.";
  } catch (refused) {
    if (refused instanceof KnowledgeRefusal) return refused.message;
    throw refused;
  }
  return undefined;
}

/** The host's standing yes: the same send, carrying the words its click asks the first mate to keep. */
export function standingAction(
  input: DeclaredCardInput,
  actions: readonly Parameters<typeof requestWriteEffectOf>[0][],
): EmittedAction[] {
  const sendEffect = actions.map((action) => requestWriteEffectOf(action)).find(Boolean);
  if (!input.standing || !sendEffect) return [];
  return [
    {
      id: STANDING_YES_ACTION_ID,
      label: m.cardStandingYes(),
      effect: { ...sendEffect, standing: input.standing.covers },
    },
  ];
}

/** What the standing yes beside a kept write's send asks the first mate to keep, drawn by the host. */
export function standingStrip(covers: string): string {
  return [
    '<section class="inf-call" data-inf-call="standing">',
    `<div class="inf-call-k">${escapeCardText(m.cardStandingStripLead({ button: m.cardStandingYes() }))}</div>`,
    `<div class="inf-call-line" data-inf-call-line>${escapeCardText(covers.trim())}</div>`,
    `<p class="inf-muted">${escapeCardText(m.cardStandingStripNote())}</p>`,
    "</section>",
  ].join("");
}
