import { randomUUID } from "node:crypto";
import { savedScope } from "@shared/placeFacts";
import {
  type IntegrationAsk,
  type IntegrationScope,
  ownCardId,
  type WriteAsk,
  type WriteAskOutcome,
} from "@shared/writeAsk";
import { MODE_WORDS, type ModeKeep } from "../yeses/outsideYeses";
import type { IntegrationAskStore } from "./askStore";
import type {
  IntegrationActionSpec,
  IntegrationAnswer,
  IntegrationCaller,
  IntegrationConfirm,
} from "./binding";
import { READER_WORDS } from "./readerReach";

/**
 * The asks a call keeps for the captain (docs/integrations.md, "Approval"):
 * the exact call, kept where its caller's asks wait, and the card the host
 * presents for it - an approval for a call the captain's rules hold, or a
 * place's own question about a call they let run. `IntegrationsService`
 * decides when a call waits; this is how it waits.
 */

/** The call a kept ask names, as `IntegrationsService` resolved it. */
export type AskedCall = {
  caller: IntegrationCaller;
  /** The connection's id and its reference (`IntegrationAsk.integration`, `.connection`). */
  integration: string;
  connection: string;
  /** The row's name, which the crew calls it by. */
  name: string;
  /** Who it is signed in as, while another row reaches the same service (`IntegrationAsk.account`). */
  account?: string;
  spec: IntegrationActionSpec;
  input: unknown;
  reason: string | undefined;
  /**
   * Words a crewmate's github_write offered to make standing with the yes
   * (`IntegrationAsk.standing`).
   */
  standing?: string;
  /**
   * Why the crew's mode kept it (the one check's step 3): under Ask first
   * its card offers Only this time alone (`IntegrationAsk.once`).
   */
  mode?: ModeKeep;
  /** The caller is an unsafe data reader's task (docs/agents-reach.md, "An unsafe data reader"). */
  reader: boolean;
  /** What a grant binds to (`IntegrationsService.signature`). */
  signature: string;
  /**
   * What an allowance for the rest of the task would cover, or a place
   * Always allow here would keep; none for a reader, nor for the first
   * mate's or a panel's call whose kind names no place.
   */
  scope?: IntegrationScope;
  /** What Always allow saves on its card (`IntegrationAsk.always`); absent, the whole action. */
  always?: IntegrationAsk["always"];
  now: () => number;
};

/** A kept ask's id, as the crewmate and its card name it. */
export function newAskId(): string {
  return `ia${randomUUID().replace(/-/g, "").slice(0, 12)}`;
}

/** What a panel's Always allow would let run later, as its card offers it (`IntegrationAsk.always`). */
function panelLater(always: IntegrationAsk["always"]): string {
  if (always === "none") return "";
  // i18n-exempt: words served to a panel's code, which stay English
  return always === "place"
    ? " Always allow here lets the panel's later calls in the same place run."
    : " Always allow lets the panel's later calls run.";
}

/**
 * The host keeps the exact call and presents its own card (INF-950): on
 * the caller's task, or for the first mate or a panel on the row the host
 * files for that card (INF-1108). The asker's calls to one connection wait
 * together on one card. A panel's reason is its manifest's why.
 */
export function keepAsk(
  call: AskedCall,
  asks: IntegrationAskStore | undefined,
  /** The caller's own waiting call of the same action this one takes the place of (`withWriteAsk`). */
  replaces?: string,
): IntegrationAnswer {
  const { caller, name, spec, reason, reader } = call;
  const firstmate = caller.kind === "firstmate";
  if (
    !asks ||
    (firstmate && !asks.keepForFirstmate) ||
    (caller.kind === "panel" && !asks.keepForPanel)
  )
    return {
      text:
        caller.kind === "panel"
          ? `Not run: ${name}'s ${spec.name} asks the captain, and panels cannot ask here.`
          : `Not run: ${name}'s ${spec.name} asks the captain. Start a crewmate whose brief names the call and its reason.`,
      refused: "refused",
    };
  if (typeof reason !== "string" || !reason.trim())
    return {
      text: `Not run: ${name}'s ${spec.name} asks the captain. Call again with ${firstmate || reader ? "reason" : "--reason"} explaining why this action is needed.`,
      refused: "invalid",
    };
  const ask = replaces === undefined ? askOf(call) : { ...askOf(call), id: replaces };
  let card: string | undefined;
  let joined = false;
  try {
    if (caller.kind === "task") {
      asks.keep(caller.taskId, ask, replaces);
      joined = asks.present?.(caller.taskId, ask) === true;
    } else if (caller.kind === "panel") {
      const kept = asks.keepForPanel?.(ask);
      if (kept && "held" in kept)
        return {
          text:
            kept.held === "asking"
              ? `Not run: ${name}'s ${spec.name} waits for the captain's answer on its approval card.${panelLater(ask.always)}`
              : `Not run: the captain chose Not now for ${name}'s ${spec.name}. The panel's line offers Ask again.`,
          refused: "refused",
        };
      // i18n-exempt: what the panel's own code hears
      return {
        text: `Not run: ${name}'s ${spec.name} asks the captain. ${kept && kept.card !== ownCardId(ask.id) ? `The app added ask ${ask.id} to the approval card already waiting for this panel's calls to ${name}` : `The app raised its approval card for ask ${ask.id}`}: allowing it runs this call.${panelLater(ask.always)}`,
        refused: "refused",
      };
    } else {
      card = asks.keepForFirstmate?.(ask, replaces);
      joined = card !== undefined && card !== ownCardId(ask.id);
    }
  } catch (error) {
    return {
      text: `Not run: ${name}'s ${spec.name} asks the captain, and the app could not keep the call: ${error instanceof Error ? error.message : String(error)}`,
      refused: "refused",
    };
  }
  if (reader)
    return {
      text: READER_WORDS.kept(name, spec.name, ask.id, joined),
      refused: "refused",
      ...(caller.kind === "task" ? { asking: ask.id } : {}),
    };
  const mode = call.mode ? ` ${MODE_WORDS.keep(call.mode)}` : "";
  // i18n-exempt: served to the agent as a tool answer
  return {
    text: `Not run: ${name}'s ${spec.name} asks the captain.${mode} ${replaces !== undefined ? `The app put this call in the place of ask ${ask.id} on its approval card; the earlier version never runs.` : joined ? `The app added ask ${ask.id} to the approval card already waiting for your asks to ${name}.` : `The app raised its approval card for ask ${ask.id}.`} Do not emit another card or repeat the call. You will hear the outcome once through write-answered.`,
    refused: "refused",
    ...(caller.kind === "task" ? { asking: ask.id } : {}),
    ...(card ? { card } : {}),
  };
}

/** The ask a call keeps for the captain, as `keepAsk`, `keepConfirm` and asking ahead keep it. */
export function askOf(call: AskedCall): IntegrationAsk {
  const { caller, spec, input } = call;
  return {
    id: newAskId(),
    kind: "integration",
    ...(caller.kind === "firstmate" ? { by: "firstmate" as const } : {}),
    ...(caller.kind === "panel"
      ? {
          by: "panel" as const,
          panel: { key: caller.panel.key, title: caller.panel.title },
        }
      : {}),
    integration: call.integration,
    connection: call.connection,
    place: call.name,
    ...(call.account !== undefined ? { account: call.account } : {}),
    action: spec.name,
    label: spec.label,
    description: spec.description,
    effect: spec.effect,
    signature: call.signature,
    ...(call.reason !== undefined ? { reason: call.reason } : {}),
    ...(call.standing !== undefined ? { standing: call.standing } : {}),
    input: JSON.stringify(input),
    // A reader's card offers no Allow for the rest of this task.
    ...(call.scope ? { scope: savedScope(call.scope) } : {}),
    ...(call.always ? { always: call.always } : {}),
    ...(call.mode && "once" in call.mode ? { once: true as const } : {}),
    at: call.now(),
  };
}

/**
 * The place stopped a call the captain's rules let run, to ask the
 * captain first (`IntegrationAnswer.confirm`): its question is kept as an
 * ask on a card of its own, and the caller hears it waits, as a held call
 * does. Nothing ran, unless the place asked partway through an action
 * (`IntegrationConfirm.ran`), which the caller then hears.
 */
export function keepConfirm(
  call: AskedCall,
  confirm: IntegrationConfirm,
  asks: IntegrationAskStore | undefined,
): IntegrationAnswer {
  const { caller, name, spec } = call;
  const { scope: _scope, always: _always, ...asked } = askOf(call);
  const ask: IntegrationAsk = { ...asked, confirm };
  const kept = presentConfirm(asks, caller.kind === "task" ? caller.taskId : undefined, ask);
  if ("refused" in kept) return { text: kept.refused, refused: "refused" };
  return {
    // i18n-exempt: words served to the crew, which stay English
    text: `${confirm.ran ? `Partly run: ${confirm.ran} The rest waits:` : "Not run yet:"} ${name} asks the captain to confirm ${spec.name} first. The app raised a card with ${name}'s question for ask ${ask.id}.${caller.kind === "panel" ? "" : " Do not emit another card or repeat the call. You will hear the outcome once through write-answered."}`,
    refused: "refused",
    ...(kept.card ? { card: kept.card } : {}),
  };
}

/**
 * The place asked again about a call the captain answered: the same call
 * is kept as a new ask with the new question, on a new card. It answers why
 * the answered ask ran nothing, for that ask's outcome, and the new ask
 * once it is kept.
 */
export function confirmAgain(
  asks: IntegrationAskStore | undefined,
  taskId: string,
  answered: IntegrationAsk,
  confirm: IntegrationConfirm,
  now: number,
): { why: string; confirming?: string } {
  const {
    scope: _scope,
    always: _always,
    card: _card,
    sentAt: _sent,
    untold: _untold,
    outcome: _outcome,
    ...asked
  } = answered;
  // A question asked again on a retry that reused the earlier changes still names them.
  const ran = confirm.ran ?? answered.confirm?.ran;
  // A place's question again about a call the app never asked about is still one.
  const unasked = answered.confirm?.unasked;
  const again: IntegrationAsk = {
    ...asked,
    id: newAskId(),
    confirm: { ...confirm, ...(ran ? { ran } : {}), ...(unasked ? { unasked } : {}) },
    at: now,
  };
  const kept = presentConfirm(asks, taskId, again);
  return "refused" in kept
    ? { why: kept.refused }
    : {
        // i18n-exempt: words served to the crew, which stay English
        why: `${answered.place} asked the captain to confirm it first, on a new card (ask ${again.id}). ${ran ? `${ran} The rest has not run` : "Nothing ran yet"}; you hear that ask's outcome once through write-answered.`,
        confirming: again.id,
      };
}

/**
 * An outcome of a question the place asked partway through an action
 * (`IntegrationConfirm.ran`): a refusal or an unknown outcome also names what
 * already ran, so a question that never runs still tells the crew.
 */
export function withRan(ask: WriteAsk, outcome: WriteAskOutcome): WriteAskOutcome {
  const ran = ask.kind === "integration" ? ask.confirm?.ran : undefined;
  if (!ran || (outcome.kind !== "refused" && outcome.kind !== "unknown")) return outcome;
  return { ...outcome, why: `${outcome.why.replace(/\.?$/, ".")} ${ran}` };
}

/**
 * Keep a confirmation's ask where its asker's asks wait - the task's,
 * the first mate's row or the panel's - and put up its card, which no
 * other ask joins. It answers the card when a new row holds it, or why it
 * could not be kept.
 */
function presentConfirm(
  asks: IntegrationAskStore | undefined,
  taskId: string | undefined,
  ask: IntegrationAsk,
): { card?: string } | { refused: string } {
  // i18n-exempt: words served to the crew, which stay English
  const ran = ask.confirm?.ran ? ` ${ask.confirm.ran}` : "";
  // i18n-exempt: words served to the crew, which stay English
  const cannot = `Not run: ${ask.place} asks the captain to confirm ${ask.action} first, and the app cannot put its question to the captain here.${ran}`;
  try {
    if (ask.by === "firstmate") {
      const card = asks?.keepForFirstmate?.(ask);
      return card ? { card } : { refused: cannot };
    }
    if (ask.by === "panel") {
      const kept = asks?.keepForPanel?.(ask);
      if (!kept) return { refused: cannot };
      if ("held" in kept)
        return {
          // i18n-exempt: words served to the crew, which stay English
          refused: `Not run: ${ask.place} asks the captain to confirm ${ask.action} first, and the panel's ask for it already waits or was declined.${ran}`,
        };
      return { card: kept.card };
    }
    if (!asks || taskId === undefined) return { refused: cannot };
    asks.keep(taskId, ask);
    asks.present?.(taskId, ask);
    return {};
  } catch (error) {
    return {
      // i18n-exempt: words served to the crew, which stay English
      refused: `Not run: ${ask.place} asks the captain to confirm ${ask.action} first, and the app could not keep the question: ${error instanceof Error ? error.message : String(error)}.${ran}`,
    };
  }
}
