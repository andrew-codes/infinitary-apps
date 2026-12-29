import type { Card } from "@shared/cards";
import * as m from "@shared/i18n/messages.generated";
import {
  AHEAD_CARD_WORDS,
  ALLOW_VALUE,
  allowFieldOf,
  INTEGRATION_ASK_WORDS,
  integrationApprovalLabel,
} from "@shared/integrations";
import { placeOf } from "@shared/placeFacts";
import type { IntegrationAsk } from "@shared/writeAsk";
import { WHOLE_ACTION } from "../integrations/scopes";
import { inputLines } from "./callInput";
import { escapeCardText } from "./cardText";
import { HOST_CARD_PRIORITY } from "./hostCards";
import {
  type ApprovalCardOptions,
  askKey,
  moreWaitingFold,
  rowTag,
  screenedWords,
  withMono,
} from "./integrationApprovalCard";

/**
 * The card for a crewmate's rows asked ahead to one connection (INF-7339
 * piece 3, docs/integrations.md "Asking ahead"; the prototype's job card):
 * the crewmate's reason, then "The job needs" with one ticked line per row
 * saying what its yes would cover, a removal marked, each example request
 * folded, one quiet line on how far the yes reaches, and a fold counting
 * the rows on cards waiting behind it. Not now and Allow for this task are
 * its only buttons: a row asked ahead runs nothing, so nothing here could
 * run once or be kept for every task.
 */
export function integrationAheadCard(
  listed: readonly IntegrationAsk[],
  task: { id: string; title: string },
  options: ApprovalCardOptions = {},
): Card {
  const text = escapeCardText;
  const first = listed[0];
  if (!first) throw new Error("An approval card lists at least one ask.");
  const reasons = [...new Set(listed.map((ask) => ask.reason ?? ""))];
  // One reason the rows share is said once; rows of different reasons say their own.
  const shared = reasons.length === 1 ? reasons[0] : undefined;
  const rows = listed.map((ask, index) =>
    [
      `<li class="inf-ask${removes(ask) ? " inf-ask-removes" : ""}" data-inf-ask-row="${text(askKey(ask))}">`,
      '<div class="inf-ask-head">',
      `<span class="inf-ask-n">${index + 1}</span>`,
      `<span class="inf-ask-name inf-ask-call">${aheadLine(ask)}</span>`,
      rowTag(ask, options.joined),
      `<label class="inf-ask-out"><input type="checkbox" name="${text(allowFieldOf(ask.id))}" value="${ALLOW_VALUE}" checked> ${text(AHEAD_CARD_WORDS.allow)}</label>`,
      "</div>",
      !shared && ask.reason ? `<p class="inf-ask-why">${text(ask.reason)}</p>` : "",
      `<details class="inf-grants-more" data-inf-ask-whole><summary>${text(AHEAD_CARD_WORDS.example)}</summary>`,
      ask.description ? `<p>${text(ask.description)}</p>` : "",
      `<div data-inf-call>${inputLines(ask.input, listed.length > 1 ? askKey(ask) : undefined)}</div>`,
      "</details>",
      "</li>",
    ].join(""),
  );
  return {
    id: options.id ?? `integration-ask-${first.id}`,
    taskId: task.id,
    author: "host",
    priority: HOST_CARD_PRIORITY,
    title: AHEAD_CARD_WORDS.title(first.place),
    meta: task.title,
    answeredBy: "crewmate",
    body: [
      '<dl class="inf-grants" data-inf-ask-facts>',
      shared ? `<dt>${text(INTEGRATION_ASK_WORDS.reason)}</dt><dd>${text(shared)}</dd>` : "",
      `<dt>${text(AHEAD_CARD_WORDS.needs)}</dt>`,
      `<dd><ol class="inf-asks" data-inf-ahead>${rows.join("")}</ol></dd>`,
      "</dl>",
      `<p class="inf-grants-note" data-inf-ask-still>${text(
        screenedWords(
          AHEAD_CARD_WORDS.note,
          listed.map((ask) => ask.scope),
        ),
      )}</p>`,
      moreWaitingFold(options.more),
    ].join(""),
    actions: (["deny", "task"] as const).map((choice) => ({
      id: choice,
      label: integrationApprovalLabel(choice),
      variant: choice === "task" ? "primary" : "secondary",
      default: choice === "task",
      effect: { kind: "request_write", ask: first.id, integration: choice },
    })),
    status: "ready",
    createdAt: first.at,
  };
}

function removes(ask: IntegrationAsk): boolean {
  return placeOf(ask.scope)?.removes === true;
}

/**
 * What one row's yes covers, in the words its card's task yes uses, its
 * container or path in mono. A row whose scope declares no place names its
 * action and the scope's own words.
 */
function aheadLine(ask: IntegrationAsk): string {
  const text = escapeCardText;
  const scope = ask.scope;
  const place = placeOf(scope);
  const mono = (value: string) => `<span class="inf-mono">${text(value)}</span>`;
  if (place?.container && place.size === "changes")
    return withMono((project) => m.integrationsPlaceChanges({ project }), place.container);
  if (place?.container && place.size === "removals")
    return withMono((project) => m.integrationsPlaceRemovals({ project }), place.container);
  if (place?.container && place.size === "container")
    return `${text(place.removes ? INTEGRATION_ASK_WORDS.removeProject : INTEGRATION_ASK_WORDS.changeProject)} ${mono(place.container)}`;
  if (place) return withMono(AHEAD_CARD_WORDS.exact, place.path);
  const label = text(ask.label ?? ask.action);
  if (!scope || (scope.key === WHOLE_ACTION.key && scope.words === WHOLE_ACTION.words))
    return `${label}: ${text(INTEGRATION_ASK_WORDS.taskWhole)}`;
  return `${label}: ${text(INTEGRATION_ASK_WORDS.taskFor(scope.words))}`;
}
