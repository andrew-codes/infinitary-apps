import type { Card } from "@shared/cards";
import * as m from "@shared/i18n/messages.generated";
import {
  ALLOW_VALUE,
  ASK_ROW_WORDS,
  allowFieldOf,
  INTEGRATION_ASK_WORDS,
  type IntegrationApprovalChoice,
  type IntegrationRule,
  integrationApprovalLabel,
  integrationApprovalsButtonLines,
  integrationApprovalsTitle,
  integrationApprovalTitle,
  placeWords,
} from "@shared/integrations";
import { placeOf } from "@shared/placeFacts";
import { type IntegrationAsk, revisionOf, type SavedScope, type WriteAsk } from "@shared/writeAsk";
import { WHOLE_ACTION } from "../integrations/scopes";
import { inputLines } from "./callInput";
import { escapeCardText } from "./cardText";
import { STANDING_YES_ACTION_ID, standingStrip } from "./cardYeses";
import { HOST_CARD_PRIORITY } from "./hostCards";
import { integrationConfirmCard } from "./integrationConfirmCard";
import { writeAskStrip } from "./requestStrips";

/** The label every host approval card for a held call carries. */
export const APPROVAL_CARD_META = "Integration approval";

/**
 * INF-950: only typed held-call facts, with the agent's reason explicitly
 * attributed. A crewmate's card sits on its task; the first mate's has no
 * task, so the row the host files for it holds the call (INF-1108).
 */
export function integrationApprovalCard(
  asked: IntegrationAsk | readonly IntegrationAsk[],
  task?: { id: string; title: string },
  options: ApprovalCardOptions = {},
): Card {
  const listed: readonly IntegrationAsk[] = Array.isArray(asked)
    ? asked
    : [asked as IntegrationAsk];
  const ask = listed[0];
  if (!ask) throw new Error("An approval card lists at least one ask.");
  // A place's question stands alone on its own card, which no other ask joins.
  if (ask.confirm) return integrationConfirmCard({ ...ask, confirm: ask.confirm }, task, options);
  if (listed.length > 1) return integrationApprovalsCard(listed, task, options);
  const text = escapeCardText;
  const preferred = ask.effect === "reads" ? "always" : "once";
  const effect =
    ask.effect === "reads"
      ? "It reads and changes nothing."
      : ask.effect === "sends"
        ? "It sends something to other people."
        : "It changes something outside your project.";
  const panel = !task && ask.by === "panel" ? ask.panel : undefined;
  const asker = task
    ? `The crewmate on “${text(task.title)}”`
    : panel
      ? `Your panel “${text(panel.title)}”`
      : "Your first mate";
  // Only a crewmate's ask that names its scope offers the rest of its task
  // (INF-2993). The footer draws the default last, so listing it after
  // Always allow draws it between Only this time and Always allow.
  const scope = task && ask.by === undefined ? ask.scope : undefined;
  // Always allow keeps what `ask.always` says: a place, nothing, or the whole action.
  // An ask kept under Ask first offers Only this time alone.
  const choices = (["deny", "once", "always", "task"] as const).filter(
    (choice) =>
      (choice !== "always" || (ask.always !== "none" && !ask.once)) &&
      (choice !== "task" || (scope && !ask.once)),
  );
  const words = task
    ? "the crewmate's words"
    : panel
      ? "the panel's manifest"
      : "your first mate's words";
  const place = placeOf(scope);
  // A kept github_write that offered words to make standing (docs/forge.md,
  // "A write that asks"): the same send, and the words the first mate keeps.
  const standing = task && ask.by === undefined && !ask.once ? ask.standing : undefined;
  return {
    id: options.id ?? `integration-ask-${ask.id}`,
    ...(task ? { taskId: task.id } : {}),
    author: "host",
    priority: HOST_CARD_PRIORITY,
    title: place
      ? place.removes
        ? INTEGRATION_ASK_WORDS.removalTitle(ask.place)
        : INTEGRATION_ASK_WORDS.changeTitle(ask.place)
      : integrationApprovalTitle(ask.label ?? ask.action, ask.place),
    // Whoever asked answers a reply under the card, and a crewmate's heads
    // with its task; a panel cannot answer one, so the first mate does.
    meta: task ? task.title : APPROVAL_CARD_META,
    answeredBy: task ? "crewmate" : "firstmate",
    body:
      changedLine(ask) +
      (scope
        ? scopedAskBody(ask, scope)
        : [
            `<p>${asker} wants to use this action. ${effect}</p>`,
            accountLine(ask),
            `<p>${text(ask.description ?? "")}</p>`,
            `<h3>Why, in ${words}</h3><blockquote>${text(ask.reason ?? "")}</blockquote>`,
            ask.once ? askFirstParagraph() : alwaysParagraph(ask),
            writeAskStrip(ask),
          ].join("")) +
      (standing ? standingStrip(standing) : "") +
      moreWaitingFold(options.more),
    actions: [
      ...choices.map((choice) => ({
        id: choice,
        label: choiceLabel(choice, ask.always),
        variant: choice === preferred ? ("primary" as const) : ("secondary" as const),
        default: choice === preferred,
        effect: { kind: "request_write" as const, ask: ask.id, integration: choice },
      })),
      ...(standing
        ? [
            {
              id: STANDING_YES_ACTION_ID,
              label: m.cardStandingYes(),
              variant: "secondary" as const,
              effect: {
                kind: "request_write" as const,
                ask: ask.id,
                integration: "once" as const,
                standing,
              },
            },
          ]
        : []),
    ],
    status: "ready",
    createdAt: ask.at,
  };
}

/** A button's label; Always allow reads Always allow here where it keeps a place (INF-7339 piece 2). */
function choiceLabel(choice: IntegrationApprovalChoice, always: IntegrationAsk["always"]): string {
  return choice === "always" && always === "place"
    ? INTEGRATION_ASK_WORDS.alwaysHere
    : integrationApprovalLabel(choice);
}

/** Why a card kept under Ask first offers Only this time alone. */
function askFirstParagraph(): string {
  return `<p class="inf-grants-note" data-inf-ask-first>${escapeCardText(INTEGRATION_ASK_WORDS.askFirst)}</p>`;
}

/**
 * The first mate's or a panel's card: how far Always allow reaches. A place
 * names itself; a call that takes no lasting yes says nothing, since the
 * card offers no Always allow.
 */
function alwaysParagraph(ask: IntegrationAsk): string {
  const text = escapeCardText;
  if (ask.always === "none") return "";
  if (ask.always === "place" && ask.scope)
    return `<dl class="inf-asks-buttons" data-inf-ask-reach><dt>${text(INTEGRATION_ASK_WORDS.alwaysHere)}</dt><dd>${text(INTEGRATION_ASK_WORDS.alwaysPlaceLine(placeWords(ask.scope)))}</dd></dl>`;
  return `<p>Always allow lasts until you change it in Settings, replace the connection, or the action changes.</p>`;
}

/**
 * Which account would act, said once another connection reaches the same
 * service (`IntegrationAsk.account`, docs/integrations.md "Several
 * accounts"); empty on a service with one connection, or one whose place
 * says nobody is signed in, whose name alone tells it apart. A grouped
 * card's asks share one connection, so its first ask's account is theirs.
 */
function accountLine(ask: IntegrationAsk): string {
  return ask.account
    ? `<p data-inf-ask-account>${withMono((account) => m.cardIntegrationAskAccount({ account }), ask.account)}</p>`
    : "";
}

/**
 * The fold under a card's rows counting the asks on the cards waiting their
 * turn behind it, which come up once the captain answers it
 * (`IntegrationAsks.showWaiting`); empty when none waits.
 */
export function moreWaitingFold(more: number | undefined): string {
  if (!more) return "";
  return `<details class="inf-asks-more" data-inf-asks-more="${more}"><summary>${escapeCardText(m.cardAsksMoreWaiting({ count: more }))}</summary><p>${escapeCardText(m.cardAsksMoreHow())}</p></details>`;
}

/**
 * A crewmate's ask that offers its task's yes (INF-7339 piece 1, the
 * captain's pick "Answer in the footer"): rows naming the project, the
 * request in plain words and the crewmate's reason, with the exact call
 * folded; then one line beside each yes saying how far it reaches, in the
 * order of a change card's keys (⌘1 to ⌘3), and one quiet line naming what the
 * task's yes leaves asking. No method or path text shows until the fold
 * opens, except the path inside the plain words.
 */
function scopedAskBody(ask: IntegrationAsk, scope: SavedScope): string {
  const text = escapeCardText;
  const words = INTEGRATION_ASK_WORDS;
  const place = placeOf(scope);
  const request = !place
    ? text(ask.label ?? ask.action)
    : place.size === "container"
      ? text(place.removes ? words.removeProject : words.changeProject)
      : withMono(place.removes ? words.remove : words.addOrChange, place.path);
  const reach = !place
    ? // New files in My Drive share the whole action's empty key, not its words.
      scope.key === WHOLE_ACTION.key && scope.words === WHOLE_ACTION.words
      ? text(words.taskWhole)
      : text(words.taskFor(scope.words))
    : text(
        place.size === "changes"
          ? words.taskChanges
          : place.size === "removals"
            ? words.taskRemovals
            : place.size === "container"
              ? words.taskProject
              : words.taskExact,
      );
  return [
    accountLine(ask),
    '<dl class="inf-grants" data-inf-ask-facts>',
    place?.container
      ? `<dt>${text(words.project)}</dt><dd><span class="inf-mono">${text(place.container)}</span></dd>`
      : "",
    `<dt>${text(words.request)}</dt><dd>${request}`,
    `<details class="inf-grants-more" data-inf-ask-whole><summary>${text(words.whole)}</summary>`,
    ask.description ? `<p>${text(ask.description)}</p>` : "",
    writeAskStrip(ask),
    "</details></dd>",
    ask.reason ? `<dt>${text(words.reason)}</dt><dd>${text(ask.reason)}</dd>` : "",
    "</dl>",
    '<dl class="inf-asks-buttons" data-inf-ask-reach>',
    `<dt>${text(integrationApprovalLabel("once"))}</dt><dd>${text(words.onceLine)}</dd>`,
    ...(ask.once ? ["</dl>", askFirstParagraph()] : [onceLater(ask, reach)]),
  ].join("");
}

/** The lasting yeses' lines on a scoped ask's card, and what its task yes leaves asking. */
function onceLater(ask: IntegrationAsk, reach: string): string {
  const text = escapeCardText;
  const words = INTEGRATION_ASK_WORDS;
  const still = stillAsks([ask.scope]);
  return [
    `<dt>${text(integrationApprovalLabel("task"))}</dt><dd>${reach}</dd>`,
    ask.always === "none"
      ? ""
      : ask.always === "place"
        ? `<dt>${text(words.alwaysHere)}</dt><dd>${text(words.alwaysHereLine)}</dd>`
        : `<dt>${text(integrationApprovalLabel("always"))}</dt><dd>${text(words.alwaysLine)}</dd>`,
    "</dl>",
    `<p class="inf-grants-note" data-inf-ask-still>${text(still)}</p>`,
  ].join("");
}

/**
 * What the task's yes on these scopes leaves asking: removals when every one
 * is an add or change in a container, adds and changes when every one is a
 * removal there, and anything else otherwise. A card whose asks declare a
 * place also says a
 * decision model may run an add or change elsewhere that belongs to the job
 * while Screen approval requests is on (`screenedWords`).
 */
function stillAsks(scopes: readonly (SavedScope | undefined)[]): string {
  const words = INTEGRATION_ASK_WORDS;
  const sizes = new Set(scopes.map((scope) => placeOf(scope)?.size));
  const still =
    sizes.size === 1 && sizes.has("changes")
      ? words.stillRemovals
      : sizes.size === 1 && sizes.has("removals")
        ? words.stillChanges
        : words.stillElse;
  return screenedWords(still, scopes);
}

/**
 * A promise that what the yes leaves still asks, qualified on asks that
 * declare a place, the only ones whose yes a decision model screens against
 * (docs/integrations.md, "Inside a job you allowed"). The qualification names the switch it depends on, so a card
 * that waits while the captain turns Screen approval requests on or off stays
 * true either way.
 */
export function screenedWords(still: string, scopes: readonly (SavedScope | undefined)[]): string {
  return scopes.some((scope) => placeOf(scope))
    ? `${still} ${INTEGRATION_ASK_WORDS.stillScreened}`
    : still;
}

/** What an approval card is drawn with: its id, the asks that joined, and how many wait behind it. */
export type ApprovalCardOptions = {
  id?: string;
  joined?: ReadonlySet<string>;
  /** How many asks wait on cards behind this one (`moreWaitingFold`). */
  more?: number;
  /**
   * The captain's rule for the asked action now, as Settings shows it; a
   * place's question about a send reads it (`integrationConfirmCard`).
   */
  actionRule?: IntegrationRule;
};

/**
 * A catalog sentence with one fill, escaped as a whole: the catalog's own
 * functions put a fill in raw, so a marker stands in for it until the
 * sentence is escaped. Split and join, not a replacement string, so a `$`
 * in the value stays as written.
 */
const FILL = "\u0000fill\u0000";
export function withMono(sentence: (fill: string) => string, value: string): string {
  return escapeCardText(sentence(FILL))
    .split(FILL)
    .join(`<span class="inf-mono">${escapeCardText(value)}</span>`);
}

/**
 * An ask as a card's row mark names it: its id, and after a `#` how many
 * times its asker changed it while it waited, so a press on a drawing of an
 * earlier version is refused (`IntegrationAsks.drewAsks`).
 */
export function askKey(ask: WriteAsk): string {
  const revision = revisionOf(ask);
  return revision ? `${ask.id}#${revision}` : ask.id;
}

/** On a row: it joined the card while it waited, or its asker changed it there. */
export function rowTag(ask: WriteAsk, joined: ReadonlySet<string> | undefined): string {
  const words =
    ask.kind === "integration" && ask.revision
      ? m.cardAskChanged()
      : joined?.has(ask.id)
        ? m.secretsRowsJoined()
        : undefined;
  return words === undefined ? "" : `<span class="inf-ask-joined">${escapeCardText(words)}</span>`;
}

/** A one-call card has no row to mark, so a changed call says so on a line of its own that carries its mark. */
export function changedLine(ask: IntegrationAsk): string {
  return ask.revision
    ? `<p><span class="inf-ask-joined" data-inf-ask-drawn="${escapeCardText(askKey(ask))}">${escapeCardText(m.cardAskChanged())}</span></p>`
    : "";
}

/** Who asked, as the card of several calls leads and explains its rows. */
function askerWords(
  ask: IntegrationAsk,
  task: { title: string } | undefined,
): { lead: string; how: string } {
  const place = ask.place;
  if (task)
    return {
      lead: m.cardAsksCrewmateLead({ task: task.title, place }),
      how: m.cardAsksCrewmateHow(),
    };
  return ask.by === "panel" && ask.panel
    ? {
        lead: m.cardAsksPanelLead({ panel: ask.panel.title, place }),
        how: m.cardAsksPanelHow(),
      }
    : {
        lead: m.cardAsksFirstmateLead({ place }),
        how: m.cardAsksFirstmateHow(),
      };
}

/**
 * One card for an asker's calls to one connection (INF-2993 piece 2): each
 * ask that arrived while the card waited joined it as a row. A row leads
 * with its action and the exact input it runs, then its asker's reason;
 * its Allow box comes ticked, an unticked row is struck through, and the tally
 * under the rows counts both as the captain ticks (`.inf-asks` in the frame
 * stylesheet). A legend says what each button does to the rows.
 */
function integrationApprovalsCard(
  listed: readonly IntegrationAsk[],
  task: { id: string; title: string } | undefined,
  options: ApprovalCardOptions,
): Card {
  const text = escapeCardText;
  const first = listed[0] as IntegrationAsk;
  const reads = listed.every((ask) => ask.effect === "reads");
  const preferred = reads ? "always" : "once";
  const effect = reads
    ? m.cardAsksRead()
    : listed.some((ask) => ask.effect === "sends")
      ? m.cardAsksSend()
      : m.cardAsksChange();
  // Every row must name its scope for the rest of the task to be offered,
  // and a row asked under Ask first leaves the card Only this time alone.
  const once = listed.some((ask) => ask.once);
  const scoped =
    !once &&
    task !== undefined &&
    listed.every((ask) => ask.by === undefined && ask.scope !== undefined);
  const covers = [
    ...new Map(
      listed.map((ask) => [
        `${ask.action}\n${ask.scope?.key ?? ""}`,
        `${ask.label ?? ask.action} for ${ask.scope?.words ?? ""}`,
      ]),
    ).values(),
  ];
  // Always allow is offered only when it keeps the same size for every row:
  // the whole action for each, or each row's own place (INF-7339 piece 2).
  const always = new Set(listed.map((ask) => ask.always));
  const lasting = !once && always.size === 1 && !always.has("none");
  const here = lasting && always.has("place");
  const choices = (["deny", "once", "always", "task"] as const).filter(
    (choice) => (choice !== "always" || lasting) && (choice !== "task" || scoped),
  );
  const rows = listed.map((ask, index) =>
    [
      `<li class="inf-ask" data-inf-ask-row="${text(askKey(ask))}">`,
      '<div class="inf-ask-head">',
      `<span class="inf-ask-n">${index + 1}</span>`,
      `<span class="inf-ask-name">${text(ask.label ?? ask.action)}</span>`,
      rowTag(ask, options.joined),
      `<label class="inf-ask-out"><input type="checkbox" name="${text(allowFieldOf(ask.id))}" value="${ALLOW_VALUE}" checked> ${ASK_ROW_WORDS.allow}</label>`,
      "</div>",
      inputLines(ask.input, askKey(ask)),
      ask.reason ? `<p class="inf-ask-why">${text(ask.reason)}</p>` : "",
      "</li>",
    ].join(""),
  );
  const descriptions = [...new Set(listed.map((ask) => ask.description ?? ""))].filter(Boolean);
  const asker = askerWords(first, task);
  const legend = integrationApprovalsButtonLines(
    scoped ? text(covers.join("; ")) : undefined,
    here,
  ).filter(({ choice }) => (choices as readonly string[]).includes(choice));
  return {
    id: options.id ?? `integration-ask-${first.id}`,
    ...(task ? { taskId: task.id } : {}),
    author: "host",
    priority: HOST_CARD_PRIORITY,
    title: integrationApprovalsTitle(listed.length, first.place),
    meta: task ? task.title : APPROVAL_CARD_META,
    answeredBy: task ? "crewmate" : "firstmate",
    body: [
      `<p>${text(asker.lead)} ${text(effect)} ${descriptions.map((description) => text(description)).join(" ")}</p>`,
      accountLine(first),
      `<p>${text(asker.how)}</p>`,
      `<ol class="inf-asks">${rows.join("")}<li class="inf-asks-tally" data-of="${ASK_ROW_WORDS.of}" data-ticked="${ASK_ROW_WORDS.ticked}"></li></ol>`,
      moreWaitingFold(options.more),
      '<dl class="inf-asks-buttons">',
      ...legend.map(
        ({ choice, words }) =>
          `<dt>${escapeCardText(choiceLabel(choice, here ? "place" : undefined))}</dt><dd>${words}</dd>`,
      ),
      "</dl>",
      ...(once ? [askFirstParagraph()] : []),
      ...(scoped
        ? [
            `<p class="inf-grants-note" data-inf-ask-still>${text(
              stillAsks(listed.map((ask) => ask.scope)),
            )}</p>`,
          ]
        : []),
      `<p class="inf-muted">${text(m.cardAsksOrder({ place: first.place }))}</p>`,
    ].join(""),
    actions: choices.map((choice) => ({
      id: choice,
      label: choiceLabel(choice, here ? "place" : undefined),
      variant: choice === preferred ? "primary" : "secondary",
      default: choice === preferred,
      effect: { kind: "request_write", ask: first.id, integration: choice },
    })),
    status: "ready",
    createdAt: first.at,
  };
}
