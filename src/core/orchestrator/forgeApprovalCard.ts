import type { Card } from "@shared/cards";
import { currentLanguage } from "@shared/i18n/current";
import * as m from "@shared/i18n/messages.generated";
import {
  ALLOW_VALUE,
  ASK_ROW_WORDS,
  allowFieldOf,
  INTEGRATION_APPROVAL_WORDS,
  integrationApprovalsButtonLines,
} from "@shared/integrations";
import { offerWords, pickedChoice, type ReaderOfferRow } from "@shared/readerOffers";
import {
  BUILD_ROW_ALWAYS_VALUE,
  type BuildRowAsk,
  buildRowAlwaysFieldOf,
  buildRowFieldOf,
  type ForgeWriteAsk,
  type IntegrationAsk,
  type WebReadAsk,
  type WriteAsk,
} from "@shared/writeAsk";
import { inputLines } from "./callInput";
import { escapeCardText } from "./cardText";
import { HOST_CARD_PRIORITY } from "./hostCards";
import { APPROVAL_CARD_META, askKey, moreWaitingFold, rowTag } from "./integrationApprovalCard";

/**
 * The asks an approval card drew, by the row marks it carries, each with
 * the revision of its words (`askKey`); undefined on a card of one ask its
 * asker never changed, whose action names it.
 */
export function offeredAsks(body: string): string[] | undefined {
  const keys = [...body.matchAll(/data-inf-(?:(?:ask|build)-row|ask-drawn)="([^"]*)"/g)].map(
    (match) =>
      (match[1] ?? "")
        .replace(/&quot;/g, '"')
        .replace(/&gt;/g, ">")
        .replace(/&lt;/g, "<")
        .replace(/&amp;/g, "&"),
  );
  return keys.length > 0 ? keys : undefined;
}

/**
 * The host's one approval card for an unsafe data reader's held calls
 * (docs/agents-reach.md, "An unsafe data reader"), drawn as the integration
 * approval card draws several asks: one ticked row per call, its exact call
 * and what it sends, and the same tally and legend. A row is a write where
 * its project lives, an integration call the reader's rules keep, or a web
 * page it waits to open, shown by its whole address. It
 * offers only Only this time and Not now: a reader's call is never allowed
 * beyond the one click. The click answers every row it showed
 * (`CardActions.answerIntegrationCard`).
 *
 * An offer row (docs/agents-reach.md, "A reader's offer rows") shows the task
 * the reader proposes from an open issue: its title, the issue as a link,
 * its offer's label, its goal and why whole, and the offer's choices in the
 * runbook's words, the one it comes picked with arriving on the yes. It has
 * no tick, so it is drawn outside the tally's rows. The choices' help lines
 * are said once for the card, under its rows.
 */
export function readerApprovalCard(
  listed: readonly WriteAsk[],
  task: { id: string; title: string },
  options: {
    id?: string;
    joined?: ReadonlySet<string>;
    more?: number;
    /**
     * An offer row's id to its offer as the click would act on it
     * (`rowOffer`); a row with none draws no choice, and its click files nothing.
     */
    offers?: ReadonlyMap<string, ReaderOfferRow>;
    /** The name of the turned-on rule whose run started the reader, which an offer row's From now on tick answers for. */
    rule?: string;
  } = {},
): Card {
  const first = listed[0];
  if (!first) throw new Error("An approval card lists at least one ask.");
  const text = escapeCardText;
  const choices = ["deny", "once"] as const;
  const writes = listed.filter(
    (ask): ask is Exclude<WriteAsk, BuildRowAsk> => ask.kind !== "build",
  );
  const builds = listed.filter((ask): ask is BuildRowAsk => ask.kind === "build");
  // A card of one call shows it whole.
  const fold = (ask: WriteAsk) => (listed.length > 1 ? askKey(ask) : undefined);
  const rows = writes.map((ask, index) =>
    [
      `<li class="inf-ask" data-inf-ask-row="${text(askKey(ask))}">`,
      '<div class="inf-ask-head">',
      `<span class="inf-ask-n">${index + 1}</span>`,
      ask.kind !== "integration"
        ? `<span class="inf-ask-name inf-ask-call inf-mono">${text(readerAskCall(ask))}</span>`
        : `<span class="inf-ask-name">${text(`${ask.place}: ${ask.label ?? ask.action}`)}</span>`,
      rowTag(ask, options.joined),
      `<label class="inf-ask-out"><input type="checkbox" name="${text(allowFieldOf(ask.id))}" value="${ALLOW_VALUE}" checked> ${ASK_ROW_WORDS.allow}</label>`,
      "</div>",
      ask.kind === "integration" ? `<p class="inf-ask-why">${text(callEffect(ask))}</p>` : "",
      ask.kind === "integration"
        ? inputLines(ask.input, fold(ask))
        : ask.kind !== "web" && ask.body !== undefined
          ? inputLines(ask.body, fold(ask))
          : "",
      // The reason comes from a model reading strangers' words, so it is named as the crewmate's.
      ask.kind === "integration" && ask.reason
        ? `<p class="inf-ask-why">${m.cardReaderCallWhy()} ${text(ask.reason)}</p>`
        : "",
      "</li>",
    ].join(""),
  );
  const language = currentLanguage();
  const offers = builds.map((ask) => options.offers?.get(ask.id) ?? ask.offer);
  const buildRows = builds.map((ask, index) =>
    buildRowLines(
      ask,
      offers[index],
      language,
      writes.length + index + 1,
      options.joined?.has(ask.id) === true,
      options.rule,
    ),
  );
  // Only this time's line speaks of ticked rows; a card of offer rows alone
  // has none, and its own lines already say what each row's choice files.
  const legend = integrationApprovalsButtonLines(undefined).filter(
    ({ choice }) =>
      (choices as readonly string[]).includes(choice) && (choice !== "once" || writes.length > 0),
  );
  // Writes on one place keep the words that name it; integration calls, or
  // writes on several places, are spoken of as calls; waiting web pages add
  // their own lead.
  const calls = writes.filter((ask): ask is ForgeWriteAsk | IntegrationAsk => ask.kind !== "web");
  const pages = calls.length < writes.length;
  const place = calls[0]?.kind === "integration" ? undefined : calls[0]?.place;
  const onePlace =
    place !== undefined && calls.every((ask) => ask.kind !== "integration" && ask.place === place);
  const words =
    calls.length === 0
      ? undefined
      : onePlace
        ? {
            title: pages ? m.cardReaderAsksTitle({ place }) : m.cardReaderWritesTitle({ place }),
            lead: m.cardReaderWritesLead({ task: task.title, place }),
            how: m.cardReaderWritesHow({ place }),
          }
        : {
            title: pages ? m.cardReaderCallsPagesTitle() : m.cardReaderCallsTitle(),
            lead: m.cardReaderCallsLead({ task: task.title }),
            how: m.cardReaderCallsHow(),
          };
  return {
    id: options.id ?? `write-ask-${first.id}`,
    taskId: task.id,
    author: "host",
    priority: HOST_CARD_PRIORITY,
    // The reader that asked answers a reply under its card, as every asker does.
    answeredBy: "crewmate",
    title:
      words?.title ??
      (pages ? m.cardReaderPagesTitle() : m.cardReaderOffersTitle({ place: first.place })),
    meta: APPROVAL_CARD_META,
    body: [
      ...(words ? [`<p>${text(words.lead)}</p>`, `<p>${text(words.how)}</p>`] : []),
      ...(pages
        ? [
            `<p>${text(m.cardReaderPagesLead({ task: task.title }))}</p>`,
            `<p>${text(m.cardReaderPagesHow())}</p>`,
          ]
        : []),
      ...(writes.length > 0
        ? [
            `<ol class="inf-asks">${rows.join("")}<li class="inf-asks-tally" data-of="${ASK_ROW_WORDS.of}" data-ticked="${ASK_ROW_WORDS.ticked}"></li></ol>`,
          ]
        : []),
      ...(builds.length > 0
        ? [
            `<p>${text(m.cardReaderOffersLead({ task: task.title }))}</p>`,
            `<ol class="inf-asks inf-builds" start="${writes.length + 1}">${buildRows.join("")}</ol>`,
          ]
        : []),
      moreWaitingFold(options.more),
      '<dl class="inf-asks-buttons">',
      // The choices' help shares the buttons' list, so both read in one column.
      builds.length > 0 ? choiceHelp(offers, language) : "",
      ...legend.map(
        ({ choice, words }) => `<dt>${INTEGRATION_APPROVAL_WORDS[choice]}</dt><dd>${words}</dd>`,
      ),
      "</dl>",
    ].join(""),
    actions: choices.map((choice) => ({
      id: choice,
      // A card that only proposes steps names its yes by what it does, so a
      // ticked From now on never sits above a button saying Only this time.
      label:
        choice === "once" && writes.length === 0 && builds.length > 0
          ? m.cardReaderOffersFile()
          : INTEGRATION_APPROVAL_WORDS[choice],
      variant: choice === "once" ? "primary" : "secondary",
      default: choice === "once",
      effect: { kind: "request_write", ask: first.id, integration: choice },
    })),
    status: "ready",
    createdAt: first.at,
  };
}

/** What an integration row does, as the ordinary integration card says it, then its action's own description. */
function callEffect(ask: IntegrationAsk): string {
  const effect =
    ask.effect === "reads"
      ? m.cardReaderCallReads()
      : ask.effect === "sends"
        ? m.cardReaderCallSends()
        : m.cardReaderCallChanges();
  return ask.description ? `${effect} ${ask.description}` : effect;
}

/** One reader ask as its row and its kept call show it: the write's request, or a page's whole address. */
export function readerAskCall(ask: ForgeWriteAsk | WebReadAsk): string {
  return ask.kind === "web" ? `GET ${ask.url}` : `${ask.method} ${ask.path}`;
}

/**
 * What each choice on the card's offer rows does, in the runbook's words,
 * once for the card: a choice two offers word and explain alike is said once.
 */
function choiceHelp(offers: readonly (ReaderOfferRow | undefined)[], language: string): string {
  const text = escapeCardText;
  const lines = new Map<string, string>();
  for (const offer of offers) {
    if (!offer) continue;
    const words = offerWords(offer, language);
    for (const choice of offer.choices) {
      const said = words.choices[choice.id];
      if (!said) continue;
      const line = `<dt>${text(said.label)}</dt><dd>${text(said.help)}</dd>`;
      lines.set(line, line);
    }
  }
  return lines.size ? `<div data-inf-offer-help>${[...lines.values()].join("")}</div>` : "";
}

/**
 * One offer row: what its task would be told, and its offer's choices, the
 * one it comes picked with checked; on a reader a turned-on rule's run
 * started, when a choice may stand, an unticked From now on that keeps the
 * pick as the rule's answer for the row's offer.
 */
function buildRowLines(
  ask: BuildRowAsk,
  offer: ReaderOfferRow | undefined,
  language: string,
  n: number,
  joined: boolean,
  rule?: string,
): string {
  const text = escapeCardText;
  const field = text(buildRowFieldOf(ask.id));
  const words = offer && offerWords(offer, language);
  const picked = offer && pickedChoice(offer);
  return [
    `<li class="inf-build" data-inf-build-row="${text(ask.id)}">`,
    '<div class="inf-ask-head">',
    `<span class="inf-ask-n">${n}</span>`,
    `<span class="inf-ask-name inf-ask-call">${text(ask.title)}</span>`,
    joined ? `<span class="inf-ask-joined">${text(m.secretsRowsJoined())}</span>` : "",
    "</div>",
    '<p class="inf-build-facts">',
    `<a class="inf-mono" href="${text(ask.issueUrl)}">${text(m.cardReaderOfferIssue({ number: String(ask.issue) }))}</a>`,
    words ? ` · ${text(words.label)}` : "",
    "</p>",
    '<dl class="inf-ask-input">',
    `<dt>${text(m.cardReaderOfferGoal())}</dt><dd>${text(ask.goal)}</dd>`,
    `<dt>${text(m.cardReaderOfferWhy())}</dt><dd>${text(ask.why)}</dd>`,
    "</dl>",
    offer && words
      ? [
          `<fieldset class="inf-build-choice" data-inf-options-only><legend>${text(words.legend)}</legend>`,
          ...offer.choices.map(
            (choice) =>
              `<label><input type="radio" name="${field}" value="${text(choice.id)}"${choice.id === picked?.id ? " checked" : ""}> ${text(words.choices[choice.id]?.label ?? choice.id)}</label>`,
          ),
          "</fieldset>",
        ].join("")
      : "",
    rule === undefined || !words?.always || !offer?.choices.some((choice) => choice.stands)
      ? ""
      : `<label class="inf-build-always"><input type="checkbox" name="${text(buildRowAlwaysFieldOf(ask.id))}" value="${BUILD_ROW_ALWAYS_VALUE}"> ${text(
          words.always.replaceAll("{rule}", rule),
        )}</label>`,
    "</li>",
  ].join("");
}
