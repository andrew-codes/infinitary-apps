import {
  ALLOWANCE_READER_COMMAND_MAX,
  allowanceReaderCommandSchema,
  readerSheetItem,
} from "@shared/allowanceReader";
import type { AllowsMark } from "@shared/captainAllowances";
import type { CardFile } from "@shared/cardFiles";
import { cardSizeRefusal } from "@shared/cardSize";
import {
  type AgentEffect,
  type CardMutation,
  type CardPicture,
  LIVE_ATTACHMENT_LABEL_MAX,
} from "@shared/cards";
import { servedNumber } from "@shared/i18n/format";
import { integrationSignIn, isIntegrationSignIn } from "@shared/integrations";
import type { SqlViewName } from "@shared/personal/contracts";
import { PANEL_READ_NAMES } from "@shared/personal/manifest";
import { PLAN_PART_GOAL_MAX, type PlanPart } from "@shared/planParts";
import type { PutOffUntil } from "@shared/putOff";
import {
  copiedRequiredActionsSchema,
  declaredRequiredActionsSchema,
  type RequiredAction,
} from "@shared/requiredActions";
import {
  RISK_DIMENSIONS,
  RISK_WHY_MAX,
  type RiskDeclaration,
  riskDeclarationSchema,
} from "@shared/risk";
import { settingsPlaceRefusal } from "@shared/settingsPlaces";
import { isPublishedView, SQL_VIEWS } from "@shared/sql";
import { TASK_BROWSER_REQUEST_MAX } from "@shared/taskBrowser";
import { SHORT_TITLE_MAX, SHORT_TITLE_WORDS, TASK_TITLE_MAX } from "@shared/taskTitle";
import { cutText } from "@shared/textCut";
import { parseWithZodRefusal, zodRefusal } from "@shared/zodRefusal";
import { type Static, type TSchema, Type } from "typebox";
import { appTool } from "../axi/appToolWords";
import { withoutBrowserActions } from "../browser/browserPolicy";
import { browserCommand } from "../browser/commandWords";
import { cardMutationText } from "../orchestrator/cardMutationText";
import {
  CARD_PARAMS,
  CREWMATE_EMIT_CARD_DESCRIPTION,
  crewCardActionsDescription,
  FIRSTMATE_EMIT_CARD_DESCRIPTION,
} from "../prompts/cardContract";
import {
  STEP_CHECK_FIRST,
  STEP_OWN_CARD,
  STEP_SITE_FIELD,
  STEP_TERMINAL_FIELD,
  STEP_WAITS,
} from "../prompts/requiredActionWords";
import {
  bindTool,
  boundTool,
  CardRefusedError,
  type CrewmateTool,
  type CrewmateToolDelegate,
  callWithSignal,
  cardRefusalOf,
  crewmateTool,
  type DeclaredAction,
  type EmittedAction,
  labeledActions,
  OutcomeUnknownError,
  stringEnum,
  type ToolOutput,
} from "../session/tools";
import { parsePlanParts } from "../tasks/planChain";
import { MAX_CARD_BODY_LENGTH, readCardBodyFile } from "./cardBodyFile";
import {
  type CardFileRoot,
  cardFileRoot,
  keepCardFiles,
  keepFirstmateCardFiles,
} from "./cardFiles";
import {
  type CardPictureRoot,
  cardPictureRoot,
  type FirstmateCardFolders,
  verifyCardImages,
} from "./cardImages";

/**
 * The card surface (decision D-9): a custom Pi tool through which an agent
 * emits cards - one shape, its actions carrying effects (cards/tasks/agents
 * P1). The description IS the card contract (`src/core/prompts/
 * cardContract.ts`, contract v2.0) plus the caller's role addendum, and the
 * crewmate's tool is one entry of the crewmate tool spec
 * (`../session/tools.ts`) that both runtimes generate their tool from, so
 * the two cannot drift.
 *
 * Trap to respect: Pi's `tools` allowlist gates custom tools too - the
 * session must list "emit_card" or the tool is silently disabled.
 */

export const EMIT_CARD_TOOL_NAME = "emit_card";
export const CLOSE_CARD_TOOL_NAME = "close_card";

export function closeCardToolDescription(): string {
  return [
    `Withdraw a card of YOUR OWN that is no longer valid or necessary, by the id ${appTool("emit_card")} returned.`,
    "Never withdraw a note emitted as this turn's answer.",
    "Close a decision only when the choice no longer applies, as obsolete, never to answer for the captain.",
    // Someone else's card is said by close_card's own refusal, which names
    // revising it or replying on it (docs/card-threads.md, "Shared cards").
  ].join(" ");
}

const STABLE_CARD_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const STABLE_CARD_ID_MAX = 64;

/** The crewmate's emit_card description: the contract plus the merge card. */
export const EMIT_CARD_TOOL_DESCRIPTION = CREWMATE_EMIT_CARD_DESCRIPTION;

/**
 * The Firstmate persona's emit_card description: the contract plus attach
 * first (task-system P1) and steer-not-answer (WI-12). A crewmate's cards
 * attach to its own task by construction, so its description stays without
 * them, and so does its schema.
 */
export const FIRSTMATE_EMIT_CARD_TOOL_DESCRIPTION = FIRSTMATE_EMIT_CARD_DESCRIPTION;

/**
 * A declared card action as the tools carry it: `default` is WI-10's
 * decision shape, `effect` and `danger` P1's effect vocabulary
 * (`src/shared/cards.ts`). One type for the Pi and Claude tools and the
 * supervisor's input.
 */
export type { EmittedAction } from "../session/tools";

/**
 * The effect parameter as the model passes it, for both tool runtimes:
 * a flat shape with `confirm` as a plain boolean, normalized to the wire's
 * `AgentEffect` (settle | open; the host kind is not offered).
 */
export type EffectParam =
  | { kind: "settle"; mode: "discard"; confirm?: boolean; proceed_with_open?: boolean }
  | {
      kind: "merge";
      after: "close" | "continue";
      review?: string;
      asks_first?: string;
      proceed_with_open?: boolean;
    }
  | { kind: "request_write"; ask: string }
  | {
      kind: "open";
      target: "settings" | "subscriptions" | "projects" | "browser" | "wrapped";
      sign_in?: string;
      folder?: boolean;
      reader_account?: string;
      reader_command?: string;
      section?: string;
      item?: string;
    };

/**
 * An open effect's `sign_in` as Integrations starts it: a host, a kind and
 * host (`github-enterprise:code.example.com`) or a kind that signs in by its
 * name, with GitHub's kind name sent as github.com (`integrationSignIn`).
 * Anything else would reach Integrations as an address and open a key form
 * for it, so the model hears why instead.
 */
function signInOf(signIn: string): string {
  const named = integrationSignIn(signIn.trim().toLowerCase());
  if (!isIntegrationSignIn(named))
    throw new Error(
      `sign_in "${signIn}" names no sign-in: give a host such as github.com or gitlab.example.com, a kind and host such as github-enterprise:code.example.com, or gitlab, bitbucket, github-enterprise or google.`,
    );
  return named;
}

/**
 * A crewmate's reader for an account's allowance reader sheet (docs/quota.md,
 * "Offering a reader"): the button opens Settings -> Intelligence on that
 * sheet with the command filled in, and only the captain's Save sets it.
 */
function readerFill(effect: Extract<EffectParam, { kind: "open" }>): {
  item?: string;
  readerCommand?: string;
} {
  const account = effect.reader_account?.trim();
  const command = effect.reader_command;
  if (!account && command === undefined) return {};
  if (!account || command === undefined || effect.target !== "subscriptions")
    throw new Error(
      "reader_account and reader_command go together, with target subscriptions: they open that account's allowance reader sheet filled in.",
    );
  const parsed = allowanceReaderCommandSchema.safeParse(command);
  if (!parsed.success)
    throw new Error(
      `reader_command must be one command line of at most ${ALLOWANCE_READER_COMMAND_MAX} characters.`,
    );
  return { item: readerSheetItem(account), readerCommand: parsed.data };
}

/**
 * The Settings row a button opens (docs/card-authoring.md, "Actions and
 * effects"): a section and one row there, from the shared list of places,
 * so the model hears which names pass rather than a button that opens
 * Settings somewhere else.
 */
function settingsPlace(effect: Extract<EffectParam, { kind: "open" }>): {
  section?: string;
  item?: string;
} {
  const section = effect.section?.trim();
  const item = effect.item?.trim();
  if (!section && !item) return {};
  if (!section || effect.target !== "settings")
    throw new Error(
      "section and item go with target settings: section names the Settings section, and item one row there.",
    );
  const refusal = settingsPlaceRefusal(section, item);
  if (refusal) throw new Error(refusal);
  return { section, ...(item ? { item } : {}) };
}

export function agentEffect(effect: EffectParam): AgentEffect {
  if (effect.kind === "open") {
    if (effect.folder && effect.target !== "projects")
      throw new Error("folder true goes with target projects: it makes a Choose folder button.");
    return {
      kind: "open",
      target: effect.target,
      ...(effect.sign_in ? { signIn: signInOf(effect.sign_in) } : {}),
      ...(effect.folder ? { folder: true as const } : {}),
      ...readerFill(effect),
      ...settingsPlace(effect),
    };
  }
  if (effect.kind === "merge") {
    return {
      kind: "merge",
      after: effect.after,
      ...(effect.review ? { review: effect.review } : {}),
      ...(effect.asks_first?.trim() ? { asksFirst: cutText(effect.asks_first.trim(), 400) } : {}),
      ...(effect.proceed_with_open ? { proceedWithOpen: true } : {}),
    };
  }
  if (effect.kind === "request_write") {
    return { kind: "request_write", ask: effect.ask };
  }
  return {
    kind: "settle",
    mode: effect.mode,
    ...(effect.confirm ? { confirm: true } : {}),
    ...(effect.proceed_with_open ? { proceedWithOpen: true } : {}),
  };
}

/**
 * A put-off as the model passes it ("Not until…", INF-3846 piece 3): flat,
 * a task key for a close, an ISO time for a date, and an integration, its
 * event and filter for an event, as an Automation event rule names them.
 * The home resolves the key to its task and refuses an unknown task, a time
 * already past or an event nothing connected tells (`CardEmits`), so a time
 * that does not parse stays unparsed here.
 */
export type UntilParam = {
  kind: "close" | "date" | "event" | "word";
  task?: string;
  at?: string;
  integration?: string;
  event?: string;
  filter?: Record<string, string>;
};

export function putOffUntil(until: UntilParam): PutOffUntil {
  if (until.kind === "close") return { kind: "close", task: until.task?.trim() ?? "" };
  if (until.kind === "date") return { kind: "date", at: Date.parse(until.at ?? "") };
  if (until.kind === "event")
    return {
      kind: "event",
      integration: until.integration?.trim() ?? "",
      event: until.event?.trim() ?? "",
      ...(until.filter ? { filter: until.filter } : {}),
    };
  return { kind: "word" };
}

/**
 * The emit_card action parameter's own fields, shared by the Pi and Claude
 * tools. A crewmate's action may come without a label (`DeclaredAction`).
 */
export function emittedAction(action: {
  id: string;
  label?: string;
  default?: boolean;
  effect?: EffectParam;
  danger?: boolean;
  declines?: boolean;
  until?: UntilParam;
}): DeclaredAction {
  return {
    id: action.id,
    ...(action.label !== undefined ? { label: action.label } : {}),
    ...(action.default ? { default: true } : {}),
    ...(action.effect ? { effect: agentEffect(action.effect) } : {}),
    ...(action.danger ? { danger: true } : {}),
    ...(action.declines ? { declines: true } : {}),
    ...(action.until ? { until: putOffUntil(action.until) } : {}),
  };
}

/** One card shape (ruling D1 a): the emitter declares no kind. */
export type EmittedCard = {
  title: string;
  body: string;
  /** A completion from the current saved change story; resolved by the home before any card lint. */
  presentationRevision?: number;
  /** The crewmate's summary of what changed since the captain's last merge card (`since_seen`). */
  sinceSeen?: string;
  actions: EmittedAction[];
  id?: string;
  /**
   * The task the card is about (task-system P1, attach first): an answer
   * about existing work, or a decision gating it - a settle effect needs
   * it. Consumed at the tool boundary; it does not ride into the rendered
   * card. Only the Firstmate's schema carries it.
   */
  taskId?: string;
  /** The independent review whose findings the first mate relays; host validates reviewOf. */
  reviewTaskId?: string;
  /**
   * The revision of someone else's card the write read (docs/card-threads.md, "Shared cards"):
   * without it, the write is a line on that card's thread alone.
   */
  expectedRevision?: string;
  /**
   * The tasks the card mentions, by id or key (INF-2714): the host links
   * each one's record to the card's own record as related. The card stays
   * the first mate's own. Only the Firstmate's schema carries it.
   */
  relatedTaskIds?: string[];
  /**
   * The pictures the host verified in the body and copied under the task
   * (card pictures, phase 2): written on the card row, never the bytes.
   */
  pictures?: CardPicture[];
  /**
   * The files for the captain the host kept where the crewmate runs
   * (`files`, docs/card-authoring.md "Files for the captain"): references,
   * never the bytes.
   */
  files?: CardFile[];
  /**
   * The author's width hint (`width` on the tool): it can only widen what
   * the body's facts already ask for (`decidedCardWidth`).
   */
  width?: "wide" | "full";
  /** Replies stay shown and arrivals come forward; every choice still closes. */
  holdsPlace?: boolean;
  /** The short answer to the captain's reply in this card's thread, posted beside a revision. */
  reply?: string;
  /**
   * The label of the button that opens the crewmate's task browser
   * (`browser_button`, only on a task that has one): the host resolves it
   * into the card's live attachment, or refuses the card.
   */
  browserButton?: string;
  /**
   * The HTML file in the crewmate's task's project that its browser button
   * opens (`browser_page`, only beside `browser_button`): the host checks it
   * and turns the button into the card's page from the project, or refuses
   * the card.
   */
  browserPage?: string;
  /**
   * The live reads and views a crewmate's card body may use while the card
   * is open (`reads`, `sql`; docs/ui-plugins.md "A card's reads"), checked
   * against the panels' list (`cardReadsOf`).
   */
  reads?: string[];
  sql?: SqlViewName[];
  /**
   * A request that the captain take over the crewmate's task browser
   * (`browser_handoff`, only on a task that has one): the host pauses the
   * browser before the card goes up, or refuses the card; `signIn`
   * (`browser_sign_in`) asks for a sign-in, which the computer keeps.
   */
  browserHandoff?: {
    site: string;
    reason: string;
    after: string;
    savedFailed?: true;
    signIn?: true;
  };
  /** Bind the shown ordinary action to a recorded validation request. */
  validationDecision?: { request: string; action: string; gaps?: string[]; checks?: string[] };
  /** The ordinary action whose click the app keeps as the captain's yes, and what it covers (`allows`). */
  allows?: AllowsMark;
  /** The standing yes a kept write's card offers beside its send, and the direction's words (`standing`). */
  standing?: { covers: string };
  /**
   * The crewmate's risk assessment of its change (`risk`, only on its
   * merge card; docs/card-authoring.md "The risk chart"): the host
   * measures the change beside it and draws both as the card's radar.
   */
  riskDeclaration?: RiskDeclaration;
  requiredActions?: RequiredAction[];
  /** A plan card's parts and what each needs (`parts`; docs/task-graph.md, "An approved plan's chain"). */
  planParts?: PlanPart[];
  /** Declared: this card still asks a question and is not the ready plan. */
  asking?: boolean;
  /** Declared: this offer is design-only. Not inferred from its sentences. */
  designOnly?: boolean;
  /** Declared: the captain's choice on it is not the task's answer (INF-1226). */
  continues?: boolean;
  /** Declared: it answers the captain's message it is about (INF-1610). */
  answering?: boolean;
  /** Declared: it asks again, on purpose, a question answered on this earlier card. */
  asksAgain?: { card: string; why: string };
};

/**
 * The first mate's own card shown with a thread line (INF-5202): its id and
 * the words saying what that line did to the captain's question.
 */
export type ShownWithLine = { shown: string; line: string };

type CardWriteResult = string | CardMutation | NotedMutation | ShownWithLine | undefined;

export type OnCardEmitted = (card: EmittedCard) => CardWriteResult | Promise<CardWriteResult>;

/**
 * The first mate's emit_card with its body left out (INF-6128): one line
 * on the thread of the card its id names, which stays as it is.
 */
export type ReplyAlone = {
  /** The id as the call passed it; the host resolves it as a revision's id. */
  cardId: string;
  text: string;
  answersMessage?: number;
  operationId?: string;
  /** The first mate judged the captain's words say they are done with the card (INF-6317). */
  signsOff?: boolean;
  /** What the first mate judged the captain's words decided, ending its decision (#454). */
  settles?: string;
  /** When the captain's words asked to see the card again, putting it off until then (INF-13176). */
  putsOff?: PutOffUntil;
  /** Passed only beside `settles` or `putsOff`, so the host refuses the mark on a progress line. */
  interim?: boolean;
  /**
   * What the call names beside its words (INF-17128), as it passed them. Only the host knows which
   * task the card is on, so it carries each out or refuses it in words (`lineNamesRefusal`), or says
   * in the receipt that answering did nothing on someone else's card (`answeringOnCommentWords`).
   */
  taskId?: string;
  relatedTaskIds?: string[];
  answering?: true;
};

/**
 * A write on someone else's card with words its receipt adds after the
 * host's, which only the writer's turn knows, such as a message its line
 * leaves open (INF-16917).
 */
export type NotedMutation = { mutation: CardMutation; note: string };

export function mutationReceipt(written: CardMutation | NotedMutation): string {
  return "mutation" in written
    ? `${cardMutationText(written.mutation)} ${written.note}`
    : cardMutationText(written);
}

/** Writes the line and answers with its receipt's words; a refusal of the call is thrown. */
export type OnReplyAlone = (reply: ReplyAlone) => string | Promise<string>;

/** The refusal of a first mate emit_card that marks signs_off beside a body (INF-6317). */
// i18n-exempt: a refusal served only to the first mate's model
export const FIRSTMATE_SIGN_OFF_BODY_REFUSAL =
  "Card refused: signs_off, settles and puts_off go on a reply alone. Leave body out, keep id, reply and answers_message. Nothing was shown.";

/**
 * The refusal of a first mate emit_card that gives no body and is no reply alone. Its title is
 * optional too, so the refusal names both, and a call that follows it is shown.
 */
// i18n-exempt: a refusal served only to the first mate's model
export const REPLY_ALONE_REFUSAL =
  "Card refused: give title and body. Leave them out only to write reply alone, with id naming the card whose thread it writes on. Nothing was shown.";

/**
 * The refusal of a first mate reply alone that names reads, sql, files, actions, required_actions,
 * validation_request, holds_place, width, asks_again or review_task_id. A write with no body adds a
 * line to the thread and leaves the card as it is, so whatever it named would be dropped with no
 * word; a card's reads, views, files, buttons, steps and gap request change only with its body.
 * None of the last four can act on a line either (INF-17102, INF-17128): holds_place brings a card
 * forward only when it arrives, and a line never moves its card; width sizes a body the line leaves
 * as it is; asks_again only lets a decision past the repeated-question refusal, and a line asks
 * nothing; review_task_id labels the findings a body relays.
 * An empty list names nothing, so it drops nothing and the line is written: required_actions'
 * description asks for `[]` when there are none, so a reply alone may carry one. holds_place false
 * is the same as leaving it out on every card, so it names nothing either.
 */
function replyAloneReachRefusal(params: EmitCardParams): string | undefined {
  const named = [
    params.reads?.length && "reads",
    params.sql?.length && "sql",
    params.files?.length && "files",
    params.actions?.length && "actions",
    params.required_actions?.length && "required_actions",
    params.validation_request && "validation_request",
    params.holds_place === true && "holds_place",
    params.width !== undefined && "width",
    params.asks_again !== undefined && "asks_again",
    params.review_task_id?.trim() && "review_task_id",
  ].filter(Boolean);
  if (named.length === 0) return undefined;
  // i18n-exempt: a refusal served only to the first mate's model
  return `Card refused: a write without body only adds reply to the card's thread, so it would drop the ${named.join(", ")} it names. To change them on your own card, send it again with title and body; leave them out to write reply alone. Nothing was written.`;
}

/**
 * The refusal of a card with no title. Only the first mate's schema leaves title optional, for
 * its reply alone (INF-15553: a first mate opened every sign-off with a reply alone
 * and no --title, which the command refused before it ran); every crewmate's requires it.
 */
// i18n-exempt: a refusal served only to the first mate's model
export const FIRSTMATE_TITLE_REFUSAL =
  "Card refused: give title beside body. Only a reply alone, with body left out, goes without one. Nothing was shown.";

/**
 * What a schema refusal of answers_message adds: the field takes a thread
 * line's number, never a message's id, and a message typed outside any card
 * has none. The type's own refusal says only that a number passes, which
 * tells a first mate holding a message's open_asks id nothing about where
 * that id goes or that the field can be left out. It reaches only a call
 * that parses, such as a quoted id; an unquoted one is refused by the model
 * client first, so the first mate's schema also serves the rule
 * (`CARD_PARAMS.firstmateAnswersMessage`).
 */
// i18n-exempt: a refusal served only to the model
export const ANSWERS_MESSAGE_REFUSAL_HINT =
  "answers_message takes only the number of the captain's line it answers, as a wake or the card's thread gives it, such as 5897, never a message's id. A message with no such number, such as one typed outside any card, takes none: leave answers_message out. Nothing was shown.";

const EMIT_CARD_REFUSAL_HINTS = { answers_message: ANSWERS_MESSAGE_REFUSAL_HINT } as const;

/** A card as the tool reads it from the call, before any action is checked for words. */
type DeclaredCard = Omit<EmittedCard, "actions"> & { actions: DeclaredAction[] };

/**
 * A boundary lint over the emitted card (contract v1 shape rules, v2.0
 * facts-and-fix refusals): returns corrective refusal text, or undefined to
 * let the card through. A refusal is thrown as a loud tool error and the
 * card is never shown.
 */
export type CardLint = (card: EmittedCard) => string | undefined;

export type CloseCardInput = {
  cardId: string;
  reason?: string;
};

export type OnCardClosed = (input: CloseCardInput) => string;

export function parseStableCardId(raw: string | undefined): string | undefined {
  const id = raw?.trim() ?? "";
  if (!id) return undefined;
  if (id.length > STABLE_CARD_ID_MAX || !STABLE_CARD_ID.test(id)) {
    throw new Error(
      "Card id must be kebab-case and at most 64 characters (for example fm-feed-scroll).",
    );
  }
  return id;
}

export function resolveFirstmateCardId(stableId: string): string {
  if (stableId.startsWith("card-fm-")) return stableId;
  if (stableId.startsWith("fm-")) return `card-${stableId}`;
  return `card-fm-${stableId}`;
}

const settleEffectParam = Type.Object({
  kind: Type.Literal("settle"),
  mode: stringEnum(["discard"]),
  confirm: Type.Optional(Type.Boolean()),
  proceed_with_open: Type.Optional(Type.Boolean()),
});

/**
 * The one merge effect (INF-2744): the merge card of any of the task's pull
 * requests. Its words ride the actions parameter, so a Claude crewmate reads them.
 */
const mergeEffectParam = Type.Object({
  kind: Type.Literal("merge"),
  after: stringEnum(["close", "continue"]),
  review: Type.Optional(Type.String()),
  asks_first: Type.Optional(Type.String()),
  proceed_with_open: Type.Optional(Type.Boolean()),
});

/** A crewmate's ask to send a write it kept (FI3-1571 piece 4); no Firstmate schema carries it. */
const requestWriteEffectParam = Type.Object({
  kind: Type.Literal("request_write"),
  ask: Type.String(),
});

const settingsPlaceParams = {
  section: Type.Optional(Type.String()),
  item: Type.Optional(Type.String()),
};
const openEffectParam = Type.Object({
  kind: Type.Literal("open"),
  target: stringEnum(["settings", "subscriptions", "projects"]),
  sign_in: Type.Optional(Type.String()),
  ...settingsPlaceParams,
});

/**
 * A crewmate's open effect: the same, and the reader it wrote for an
 * account's allowance reader sheet (`readerFill`).
 */
const readerFillParams = {
  reader_account: Type.Optional(Type.String()),
  reader_command: Type.Optional(Type.String()),
};
const crewOpenEffectParam = Type.Object({
  ...openEffectParam.properties,
  ...readerFillParams,
});

/**
 * The Firstmate's open effect: the same, `folder` on `projects` for a
 * Choose folder button (docs/fleet.md, "A folder that is not there"), and
 * `wrapped` for Open Wrapped (docs/usage.md, "The December door"). Its words
 * ride the actions parameter.
 */
const firstmateOpenEffectParam = Type.Object({
  ...openEffectParam.properties,
  target: stringEnum(["settings", "subscriptions", "projects", "wrapped"]),
  folder: Type.Optional(Type.Boolean()),
});

/**
 * The open effect a crewmate whose task has its own browser may also
 * declare: its browser's view, with the captain in control, on a card that
 * asks for his help (`browser_handoff`).
 */
const browserOpenEffectParam = Type.Object({
  kind: Type.Literal("open"),
  target: stringEnum(["settings", "subscriptions", "projects", "browser"]),
  sign_in: Type.Optional(Type.String()),
  ...settingsPlaceParams,
  ...readerFillParams,
});

/**
 * A put-off choice's end. Its fields ride the actions parameter
 * (`CARD_PARAMS.actions`) and `putOffUntil` reads each with a default, so
 * the served schema names only `kind`.
 */
export const untilParamSchema = {
  type: "object",
  required: ["kind"],
  properties: { kind: { type: "string", enum: ["close", "date", "event", "word"] } },
  additionalProperties: true,
};
const untilParam = Type.Unsafe<UntilParam>(untilParamSchema);

function actionParam<Effect extends TSchema>(effect: Effect) {
  // Open to fields it does not declare, so each reaches `emitCard` on both
  // runtimes and is refused there by name (`refuseActionFields`) rather than
  // dropped (the Claude client would strip an undeclared field).
  return Type.Object(
    {
      id: Type.String(),
      label: Type.String(),
      default: Type.Optional(Type.Boolean()),
      effect: Type.Optional(effect),
      danger: Type.Optional(Type.Boolean()),
      declines: Type.Optional(Type.Boolean()),
      until: Type.Optional(untilParam),
    },
    { additionalProperties: true },
  );
}

/**
 * A crewmate's declared action: the same, with its label optional (FI3-249).
 * The crewmate is told the host attaches a merge card's buttons
 * and to declare no labels, so a schema that asked for one refused that
 * card before the host saw it. The host words its own buttons and refuses
 * any other action without words (`labeledActions`).
 */
function crewActionParam<Effect extends TSchema>(effect: Effect) {
  return Type.Object(
    { ...actionParam(effect).properties, label: Type.Optional(Type.String()) },
    { additionalProperties: true },
  );
}

/**
 * The first mate's card is never a plan card: it declares no parts or plan
 * steps a prerequisite could name, the host refuses a step's `when` there and
 * reads no `now`, so its copy leaves those words out (docs/orchestrator-contract.md,
 * "The fixed-context budget"). The terminal and site fields, a step's waits,
 * its own card and the check before declaring one are its required-actions
 * guide's (`requiredActionWords.ts`).
 * Every other word is the crewmate's, but the closing sentence on what the first
 * mate may declare at once, which a crewmate is never served: it can't use it.
 */
function requiredActionsDescription(role: EmitCardRole): string {
  const crewmate = role === "crewmate";
  // i18n-exempt: a tool description served to the first mate and its crew
  const declaring = crewmate
    ? `, ${STEP_TERMINAL_FIELD}, ${STEP_SITE_FIELD}, and on a plan card's step only, when? {question, values}. ${STEP_WAITS} Merge never performs them; only the captain can. ${STEP_OWN_CARD}`
    : ". Merge never performs them; only the captain can.";
  // i18n-exempt: a tool description served to the first mate and its crew
  return `Required on merge cards, [] when none. Display-only obligations: id (stable kebab-case), optional sharedId (explicitly shared outstanding action), target, title (imperative), consequence, instructions (list), whyOnlyYou (one line, at most 100 characters, naming what the crew lacks), criterion, prerequisites (task keys${crewmate ? ", or a plan card's part or step ids" : ""}, [] when none), completion (manual with label, device-version with deviceId and minVersion, or terminal)${declaring}${crewmate ? ` ${STEP_CHECK_FIRST}` : ""} Declare only the captain's own part, such as a device in hand, a payment or a click only they can make, and ask for consent, not manual work, when consent is all you lack. Crew work goes in the story's afterMerge, website work a task's browser can do included: that task's browser asks for the sign-in it needs, so the sign-in is never declared. For crew work an open task already does, name that task's key in your report instead of declaring it or listing it in afterMerge; a captain step another task also needs is still declared, with that step's sharedId.${crewmate ? " A plan card declares its steps only the captain can give the same way, which wait for approval, not a merge; a crewmate's step with now: true on a card without a merge goes up on its own card at once instead, such as an administrator command a look needs before any approval." : " The first mate may declare immediately required actions on a non-merge card."}`;
}

/**
 * The ids of a crewmate's steps marked `now: true`, read before the step
 * schema strips the mark: `now` is the card's fact, never the step's, so the
 * card's saved steps and every later copy of them keep their one shape.
 */
function stepsNowOf(steps: unknown): string[] {
  if (!Array.isArray(steps)) return [];
  return steps.flatMap((step) =>
    step && typeof step === "object" && (step as { now?: unknown }).now === true
      ? [String((step as { id?: unknown }).id ?? "")]
      : [],
  );
}

const requiredActionsParam = (role: EmitCardRole) =>
  Type.Optional(
    // The description names every field and the host parses each entry
    // (`declaredRequiredActionsSchema`), so the served schema stays open rather than
    // repeating that shape.
    Type.Unsafe<RequiredAction[]>({
      type: "array",
      items: { type: "object", additionalProperties: true },
      description: requiredActionsDescription(role),
    }),
  );

/**
 * The fields every emit_card carries, whichever role calls it. Only the
 * top-level ones are described: an action's rules ride `actions` and the
 * tool's own description (`CARD_PARAMS`).
 */
const sharedCardParams = {
  required_actions: requiredActionsParam("crewmate"),
  title: Type.String({ description: CARD_PARAMS.title }),
  body: Type.String({ description: CARD_PARAMS.body }),
  id: Type.Optional(Type.String({ description: CARD_PARAMS.id })),
  width: Type.Optional(stringEnum(["wide", "full"], { description: CARD_PARAMS.width })),
  holds_place: Type.Optional(Type.Boolean({ description: CARD_PARAMS.holds_place })),
  reply: Type.Optional(Type.String({ description: CARD_PARAMS.reply })),
  answering: Type.Optional(Type.Boolean({ description: CARD_PARAMS.answering })),
  // A write on someone else's card, all four served bare
  // (docs/orchestrator-contract.md, "The fixed-context budget"): the refusal
  // of a write there says to pass expected_revision with the revision read,
  // or reply alone for the thread; a resent operation_id's receipt says it
  // already ran; and every refusal, wake and receipt about a waiting captain
  // question names answers_message, as reply's description does.
  expected_revision: Type.Optional(Type.String()),
  contribution_reason: Type.Optional(Type.String()),
  operation_id: Type.Optional(Type.String()),
  answers_message: Type.Optional(Type.Integer({ minimum: 1 })),
  // The refusal of a repeated question says when to pass it and what the
  // card then opens with (INF-6523 part 4); its fields are named here, since
  // a nested field carries no description of its own.
  asks_again: Type.Optional(
    Type.Object(
      { card: Type.String(), why: Type.String() },
      { description: CARD_PARAMS.asks_again },
    ),
  ),
  actions: Type.Optional(
    Type.Array(
      actionParam(Type.Union([mergeEffectParam, settleEffectParam, firstmateOpenEffectParam])),
      { description: CARD_PARAMS.actions },
    ),
  ),
};

/**
 * A crewmate's risk assessment, on its merge card alone: every dimension,
 * each rated. Its shape rides the top-level description, which names the
 * dimensions and the {level, why} each takes; the host refuses a declaration
 * that does not read and names the field (`RISK_MISSING_REFUSAL`, `labeledActions`'
 * precedent), so the served schema stays open instead of repeating seven ratings.
 */
const riskParam = Type.Object({}, { additionalProperties: true, description: CARD_PARAMS.risk });

/** The Firstmate's attribution and attach-first fields (task-system P1); no crewmate schema carries them. */
const firstmateCardParams = {
  required_actions: requiredActionsParam("firstmate"),
  // The first mate's fixed context is held to its boundary
  // (tests/firstmate-fixed-context.test.ts), and its descriptor already says
  // what body and id are (`CARD_MECHANICS`: a raw HTML fragment; reuse an open
  // card's id to revise it in place) and when to pass task_id
  // (`FIRSTMATE_CARD_ADDENDUM`), so id and task_id are served bare to it, and
  // body says only what leaving it out does: a reply alone (INF-6128).
  body: Type.Optional(Type.String({ description: CARD_PARAMS.firstmateBody })),
  title: Type.Optional(Type.String({ description: CARD_PARAMS.firstmateTitle })),
  // Top-level, so a Claude first mate reads it whole (INF-6317 part 1).
  signs_off: Type.Optional(Type.Boolean({ description: CARD_PARAMS.firstmateSignsOff })),
  settles: Type.Optional(Type.String({ description: CARD_PARAMS.firstmateSettles })),
  puts_off: Type.Optional(
    Type.Unsafe<UntilParam>({ ...untilParamSchema, description: CARD_PARAMS.firstmatePutsOff }),
  ),
  // Described here though the shared field is served bare: an unquoted id
  // here never reaches the app's refusal (`CARD_PARAMS.firstmateAnswersMessage`).
  answers_message: Type.Optional(
    Type.Integer({ minimum: 1, description: CARD_PARAMS.firstmateAnswersMessage }),
  ),
  id: Type.Optional(Type.String()),
  task_id: Type.Optional(Type.String()),
  review_task_id: Type.Optional(Type.String({ description: CARD_PARAMS.review_task_id })),
  related: Type.Optional(Type.Array(Type.String(), { description: CARD_PARAMS.related })),
  // A crewmate card's reach (docs/live-prototype-security.md, "Who may
  // declare"), described in a few words, since every word counts in the
  // first mate's fixed context.
  reads: Type.Optional(Type.Array(Type.String(), { description: CARD_PARAMS.firstmateReads })),
  sql: Type.Optional(Type.Array(Type.String(), { description: CARD_PARAMS.firstmateSql })),
  files: Type.Optional(Type.Array(Type.String(), { description: CARD_PARAMS.firstmateFiles })),
  // INF-11899 part G: the captain accepts a task's proof gaps on the first
  // mate's card, recorded on that task as its builder's gap card records them.
  validation_request: Type.Optional(
    Type.Object(
      {
        request: Type.String(),
        action: Type.String(),
        gaps: Type.Optional(Type.Array(Type.String())),
      },
      { description: CARD_PARAMS.firstmateValidationRequest },
    ),
  ),
};

export type EmitCardRole = "crewmate" | "firstmate";

type EmitCardParams = Omit<Static<typeof crewmateCardParams>, "actions" | "risk" | "title"> & {
  /** Required by every crewmate's schema; the first mate's leaves it out of a reply alone. */
  title?: string;
  actions?: Static<typeof crewmateBrowserCardParams>["actions"];
  signs_off?: boolean;
  settles?: string;
  puts_off?: UntilParam;
  /** As the call carried it: the host reads it again (`riskDeclarationOf`). */
  risk?: unknown;
  task_id?: string;
  review_task_id?: string;
  related?: string[];
  browser_button?: string;
  validation_request?: { request: string; action: string; gaps?: string[]; checks?: string[] };
  allows?: AllowsMark;
  standing?: { covers: string };
  browser_handoff?: { site: string; reason: string; after: string; saved_failed?: boolean };
  browser_sign_in?: boolean;
  browser_page?: string;
};

/**
 * The yes the app keeps (INF-3170 piece 2): a top-level parameter, so a
 * Claude crewmate reads it whole.
 */
export const ALLOWS_PARAM =
  "Mark the yes action of a consent ask: action names an ordinary action with no effect, covers says what a yes allows, as the card asks it. when, required when the body asks a question with options, lists the answers that mean yes as {question: its control name, values}: the yes is kept once the captain picks any one of them, even beside a no to another question, and never when they pick none, so covers must limit itself to what they pick. The captain's own click on it is recorded and served as already allowed to later turns of this task, its reviewer, a stronger-model retry and a takeover of its work, so none asks again. gate, for a call the action gate stopped, names the action key its refusal gave: the app shows the captain that exact call and its yes lets it run once; a key the gate has not stopped on this task is refused.";

/**
 * The standing yes beside a kept write's send (docs/forge.md, "A yes that
 * still stands"): a top-level parameter, so a Claude crewmate reads it
 * whole. When to offer it is the crewmate's judgment; the host checks only
 * that the card sends one kept write where the project lives.
 */
export function standingParam(): string {
  // i18n-exempt: a tool description served to a crewmate
  return `Only on a card asking to send one write kept by ${appTool("github_write")} on your project, with at most one other action: the host adds another button, Yes, and make it standing, beside its send. Offer it when the task record, the rule's notes or your Already allowed list show the captain approved this same kind of write before. covers is the standing direction in the captain's voice, naming the kind of write and where, such as: Post replies to reporters on this project's issues. That click sends this write and asks the first mate to keep covers as a project direction heard from this card, so later writes it covers go with no card, naming it as ${appTool("github_write")} allowance.`;
}

/**
 * The summary of what changed since the captain's last merge card
 * (INF-3715): a top-level parameter, so a Claude crewmate reads it whole.
 * It says what the summary is for and who reads it, and leaves the words to
 * the crewmate: no sections, length or required items.
 */
export const SINCE_SEEN_PARAM =
  "If the captain saw an earlier merge card, summarize changes since in your words. Only the captain reads it.";

/**
 * The saved-story rule, said once (INF-416 piece J). A top-level parameter,
 * so a Claude crewmate reads it whole. The prompt, the brief and the other
 * tools do not restate it.
 */
export const SAVED_STORY_RULE = [
  `The saved-story rule, said once: every branch and local-only change uses ${appTool("prepare_change")}'s story (${appTool("show_merge_card")} prepares, publishes and shows it; the rest applies where it is not served).`,
  `Pass the current revision as presentation here and to ${appTool("open_change")} with its saved title and one merge action (no body, body_file, risk or required_actions; autonomy on merges from it). A host-identified upstream contribution shows its published presentation as a note without actions.`,
  `Local-only skips ${appTool("open_change")}: prepare then show. Other branches publish with ${appTool("open_change")}; host uses it at green.`,
  "After a push, show the same presentation (host republishes at that version). Changed words or a later local-only/plain-branch commit need a new revision (same base/title, updated verification) published before the card.",
  "After the merge click, a same-version story revision keeps approval: publish it without another merge card; only another commit needs one.",
].join(" ");

/**
 * Files for the captain on a crewmate's card (docs/card-authoring.md, "Files
 * for the captain"). A top-level parameter, so a Claude crewmate reads it whole.
 */
export const CARD_FILES_PARAM = [
  "Files for the captain to open, edit, attach or send (absolute or working-copy-relative paths, <=1 GB each).",
  "Never give a path instead (least of all on another computer or in temp/evidence folders). A revision's list replaces the card's.",
  // i18n-exempt: a parameter description served only to the crewmate's model
  "A merge card's files go in its story's files instead.",
].join(" ");

function cardReadsRefusal(what: string): CardRefusedError {
  return new CardRefusedError(`Card refused: ${what}`, "shape", what);
}

/**
 * A crewmate card's declared reads and views, checked: each read one a
 * custom panel may name (`PANEL_READ_NAMES`), each view one this version
 * publishes, each named once in the order given. Refused in words that name
 * what to drop.
 */
export function cardReadsOf(
  reads: readonly string[] | undefined,
  sql: readonly string[] | undefined,
): { reads?: string[]; sql?: SqlViewName[] } {
  const named = [...new Set((reads ?? []).map((read) => read.trim()).filter(Boolean))];
  const unknownRead = named.find((read) => !(PANEL_READ_NAMES as readonly string[]).includes(read));
  if (unknownRead !== undefined)
    throw cardReadsRefusal(
      // i18n-exempt: a refusal served only to the model that emits the card
      `reads names "${unknownRead}", which is not a read a card may use: name only ${PANEL_READ_NAMES.join(", ")}, and emit it again.`,
    );
  const views = [...new Set((sql ?? []).map((view) => view.trim()).filter(Boolean))];
  const unknownView = views.find((view) => !isPublishedView(view));
  if (unknownView !== undefined)
    throw cardReadsRefusal(
      // i18n-exempt: a refusal served only to the model that emits the card
      `sql names "${unknownView}", which is not a view this version publishes: name only ${SQL_VIEWS.join(", ")}, and emit it again.`,
    );
  return {
    ...(named.length ? { reads: named } : {}),
    ...(views.length ? { sql: views as SqlViewName[] } : {}),
  };
}

/**
 * docs/task-graph.md, "An approved plan's chain". The careful-tick sentence
 * repeats the card contract's rule for plan cards because, in the plan-chain
 * evaluation, planners that read a plan-card rule only in the card contract
 * missed it on every two-part card; emit_card refuses a careful question
 * written in the body all the same (`carefulAskRefusal`).
 */
const PLAN_PARTS_DESCRIPTION = `Only on an answer task's plan card: the tasks its approval files, each {id (kebab-case), title (at most ${TASK_TITLE_MAX} characters), short_title (its name in at most ${SHORT_TITLE_WORDS} words and ${SHORT_TITLE_MAX} characters, in the title's language), goal (at most ${servedNumber(PLAN_PART_GOAL_MAX)} characters), repo? (project name, the plan's own when absent), kind (implement, fix or chore ships a change through its project's delivery; research, reproduce, retrieval or plan finds something out read-only and opens no pull request), when? {question, values}: filed only when the captain's answer holds one, review? (why you recommend a careful review of it), needs: [{on: a part id, step id or task key, moment: approved (default: it needs that work's code, files or output) or merged (only when something outside its working copy must see that work merged or released), why: what must see it, required with merged}], [] when none, waits_for?: {integration, event, filter?, why: a few words read after Waiting for, such as the runtime library's 1.8.0 release}: an outside event the part also waits for, as an Automation rule names it, moment?: tag with moment_tag?: a tag name expression, such as ^v[0-9]: it starts only once a tag, matching moment_tag when given, holds the work it needs merged}. A step's prerequisites may name part ids. The app draws a careful review tick on each change part's row, one part included, ticked for a part with a review; an answer part takes no review and no merged need on it; the body asks no careful question.`;

const crewmateCardParams = Type.Object({
  ...sharedCardParams,
  files: Type.Optional(Type.Array(Type.String(), { description: CARD_FILES_PARAM })),
  reads: Type.Optional(Type.Array(Type.String(), { description: CARD_PARAMS.reads })),
  sql: Type.Optional(Type.Array(Type.String(), { description: CARD_PARAMS.sql })),
  // INF-2884: a revision's reply that names no captain message is refused
  // while one waits, unless it is marked a progress note.
  interim: Type.Optional(Type.Boolean({ description: CARD_PARAMS.interim })),
  title: Type.String({
    description: CARD_PARAMS.title,
  }),
  presentation: Type.Optional(
    Type.Integer({
      minimum: 1,
      description: SAVED_STORY_RULE,
    }),
  ),
  since_seen: Type.Optional(Type.String({ description: SINCE_SEEN_PARAM })),
  parts: Type.Optional(
    // The host parses each entry (`parsePlanParts`) and names a bad one, so the
    // served schema stays open rather than repeating the description's shape.
    Type.Unsafe<unknown[]>({
      type: "array",
      items: { type: "object", additionalProperties: true },
      description: PLAN_PARTS_DESCRIPTION,
    }),
  ),
  actions: Type.Optional(
    Type.Array(
      crewActionParam(
        Type.Union([
          mergeEffectParam,
          settleEffectParam,
          requestWriteEffectParam,
          crewOpenEffectParam,
        ]),
      ),
      {
        description: crewCardActionsDescription(),
      },
    ),
  ),
  body: Type.Optional(sharedCardParams.body),
  risk: Type.Optional(riskParam),
  asking: Type.Optional(Type.Boolean({ description: CARD_PARAMS.asking })),
  design_only: Type.Optional(Type.Boolean({ description: CARD_PARAMS.design_only })),
  continues: Type.Optional(Type.Boolean({ description: CARD_PARAMS.continues })),
  validation_request: Type.Optional(
    Type.Object(
      {
        request: Type.String(),
        action: Type.String(),
        gaps: Type.Optional(
          Type.Array(Type.String(), {
            description: "Other gaps of this version, on one checklist.",
          }),
        ),
        checks: Type.Optional(
          Type.Array(Type.String(), {
            description:
              // i18n-exempt: served only to the crewmate as its card tool's schema
              "Other check requests, on one list with request; the card's words name only the checks listed.",
          }),
        ),
      },
      {
        description:
          "Bind an approval action to a recorded validation request; only the captain's click grants it, never a merge.",
      },
    ),
  ),
  allows: Type.Optional(
    Type.Object(
      {
        action: Type.String(),
        covers: Type.String(),
        when: Type.Optional(
          Type.Array(Type.Object({ question: Type.String(), values: Type.Array(Type.String()) })),
        ),
        gate: Type.Optional(Type.String()),
      },
      { description: ALLOWS_PARAM },
    ),
  ),
  standing: Type.Optional(Type.Object({ covers: Type.String() }, { description: standingParam() })),
  body_file: Type.Optional(
    Type.String({
      description: `Write UTF-8 HTML card bodies in the task's card body folder outside the working copy (absolute or folder-relative path). Revise in place only what the captain's words changed, so the app can mark it; full rewrites are fine if shape changed (say so first). Call ${appTool("emit_card")} with the same id, current title and actions. Give exactly one of body_file or body; read only on this call.`,
    }),
  ),
});

/**
 * The browser button, on the emit_card of a crewmate whose task has its own
 * browser (docs/task-browser.md, "From a card"); every other crewmate's
 * schema, and the Firstmate's, go without it. Its rules ride its own
 * description, which a Claude model reads.
 */
const BROWSER_BUTTON_DESCRIPTION = [
  `Optional: label (<=${LIVE_ATTACHMENT_LABEL_MAX} chars) for a button under the card opening this task's browser to watch.`,
  "It never answers or closes the card.",
  `Needs a browser opened with ${browserCommand("open <url>")} (reopens if stopped); for a local server, pass --start '<command>' --within <seconds> (wakes you once on failure).`,
].join(" ");

/**
 * The page a crewmate's browser button opens from its task's project
 * (docs/task-browser.md, "A page from the project"). Its rules ride its own
 * description, which a Claude model reads.
 */
const BROWSER_PAGE_DESCRIPTION = [
  "Optional (only beside browser_button): project .html/.htm working-copy-relative path (no .. or symlink) opened by the button.",
  "Serves only project files (opens current file or says missing); needs no open browser; never beside browser_handoff.",
].join(" ");

/** The label the request's description gives as its example of the captain's step to sign in. */
export const BROWSER_SIGN_IN_STEP = "Open browser and sign in";
/** And its example of the captain's step to pay, which the browser's purchase review names. */
export { BROWSER_PAY_STEP } from "@shared/taskBrowser";

/**
 * The request for the captain to take over the browser, on the same
 * crewmate's emit_card (docs/task-browser.md, "Asking for help"). Its rules
 * ride the top-level description, which a Claude model reads.
 */
const BROWSER_HANDOFF_DESCRIPTION = [
  "Optional: ask the captain to take over this task's browser for what only a person should do - a sign-in, a code, a payment - never in a card reply.",
  `Give site (host), reason (why) and after (next step), each <=${TASK_BROWSER_REQUEST_MAX} chars.`,
  `A hand-off is a decision naming site and why, with exactly one action whose effect is { kind: "open", target: "browser" }, labeled as their step such as ${BROWSER_SIGN_IN_STEP}, beside one such as Leave waiting.`,
  "The app pauses your browser until control returns (resuming you once, earlier refs gone); put steps and values to copy in the body.",
  // i18n-exempt: served to a crewmate; a link pasted in the address field is kept nowhere (docs/task-browser.md, "Typing an address").
  "While the captain holds the browser they can type or paste an address there, so never ask for a link in a reply.",
  `Returning control gives the signed-in site, never permission to buy, pay or submit something that matters; ${browserCommand("stop")} withdraws a waiting request.`,
  // What a purchase review names lives in the browser's home view and the
  // help of the commands that press (`BROWSER_RULES.review`), read when the
  // work reaches a purchase; this keeps who makes it (INF-6570's budget card).
  "A purchase, booking or other submission that commits the captain is the captain's to make: prepare it up to its last step and ask here, with the card as its review; your browser's home view says what a review names.",
].join(" ");

/**
 * The handoff's sign-in mark (docs/task-browser.md, "Signed-in sites"): the
 * captain's Take control opens the site in the computer's kept profile, so
 * the sign-in stays there for later tasks under the captain's rule. Its
 * rules ride its own top-level description, which a Claude model reads.
 */
const BROWSER_SIGN_IN_DESCRIPTION = [
  "Optional, only beside browser_handoff: true whenever the captain will sign in to the site or create an account there.",
  "The captain's Take control then opens the site in this computer's kept browser profile, where the sign-in stays for later tasks under the captain's rule.",
  "Never for a code, a payment or a review alone.",
].join(" ");

const crewmateBrowserCardParams = Type.Object({
  ...crewmateCardParams.properties,
  actions: Type.Optional(
    Type.Array(
      crewActionParam(
        Type.Union([
          mergeEffectParam,
          settleEffectParam,
          requestWriteEffectParam,
          browserOpenEffectParam,
        ]),
      ),
      {
        description: crewCardActionsDescription(),
      },
    ),
  ),
  browser_button: Type.Optional(Type.String({ description: BROWSER_BUTTON_DESCRIPTION })),
  browser_page: Type.Optional(Type.String({ description: BROWSER_PAGE_DESCRIPTION })),
  browser_handoff: Type.Optional(
    Type.Object(
      {
        site: Type.String(),
        reason: Type.String(),
        after: Type.String(),
        // The saved-sign-in notice says when; it is not fixed context (INF-1849).
        saved_failed: Type.Optional(Type.Boolean()),
      },
      { description: BROWSER_HANDOFF_DESCRIPTION },
    ),
  ),
  browser_sign_in: Type.Optional(Type.Boolean({ description: BROWSER_SIGN_IN_DESCRIPTION })),
});

/** The refusal for a merge card of the task's own change that declares no risk. */
export const RISK_MISSING_REFUSAL = `a merge card carries risk: give each of ${RISK_DIMENSIONS.join(", ")} a level (low, medium or high) and why, one line of at most ${RISK_WHY_MAX} characters, and emit it again.`;

export const RISK_ELSEWHERE_REFUSAL = "risk rides only on a merge card: drop it from this card.";

/**
 * A crewmate's declared risk, read again whatever its runtime's schema let
 * through: every dimension, a level from the three and a line of words. A
 * line's spaces are folded, so a line the model wrapped reads as one.
 * Refused in words that name what to fix.
 */
export function riskDeclarationOf(raw: unknown): RiskDeclaration {
  const folded =
    raw && typeof raw === "object"
      ? Object.fromEntries(
          Object.entries(raw as Record<string, unknown>).map(([dimension, rating]) => [
            dimension,
            rating && typeof rating === "object"
              ? {
                  ...(rating as Record<string, unknown>),
                  ...(typeof (rating as { why?: unknown }).why === "string"
                    ? { why: (rating as { why: string }).why.replace(/\s+/g, " ").trim() }
                    : {}),
                }
              : rating,
          ]),
        )
      : raw;
  const parsed = riskDeclarationSchema.safeParse(folded);
  if (parsed.success) return parsed.data;
  const text = `${zodRefusal(parsed.error, { input: folded, prefix: "risk" })} ${RISK_MISSING_REFUSAL}`;
  throw new CardRefusedError(`Card refused: ${text}`, "shape", text);
}

/**
 * Why a saved-story merge card is refused: its story is the saved
 * revision's, and a copy of its facts that differs from it competes with it
 * (INF-2744). The tool says it for the call's shape; the home says it for a
 * copy that differs from the story it holds (`CrewmateCards`).
 */
const SAVED_STORY_REFUSAL =
  "A saved-story merge card gives presentation and one merge action for your task's current change, without body, risk, required_actions or browser controls; those facts come from its saved revision.";

/**
 * The saved-story refusal naming each field it refused (INF-3717 piece 1),
 * so a crewmate drops exactly those rather than guessing.
 */
export function savedStoryRefusal(refused: readonly string[]): string {
  return refused.length
    ? `${SAVED_STORY_REFUSAL} Refused: ${refused.join(", ")}.`
    : SAVED_STORY_REFUSAL;
}

function savedStoryRefusedFields(params: EmitCardParams, note = false): string[] {
  const actions = params.actions ?? [];
  const merge = actions.find((action) => action.effect?.kind === "merge");
  const effect = merge?.effect as { review?: string } | undefined;
  return [
    ...(note
      ? []
      : actions.length !== 1
        ? [`actions (${actions.length} given; one merge action only)`]
        : !merge
          ? ["actions (the one action must merge)"]
          : []),
    ...(effect?.review ? ["review on the merge effect (it merges your current change)"] : []),
    ...(
      [
        "body",
        "body_file",
        "browser_button",
        "browser_handoff",
        "browser_page",
        "browser_sign_in",
        "files",
        "reads",
        "sql",
        "asking",
        "design_only",
        "continues",
      ] as const
    )
      .filter((field) => {
        const value = params[field];
        if (field === "body" || field === "body_file") return value !== undefined;
        return Array.isArray(value) ? value.length > 0 : Boolean(value);
      })
      // The story's own files ride its merge card (`STORY_FILES_RULE`).
      // i18n-exempt: a refusal served only to the crewmate's model
      .map((field) => (field === "files" ? "files (name them in the story's files)" : field)),
  ];
}

/**
 * The copies of a saved story's risk and required actions a merge card's
 * call passed, read as the home compares them; one that does not read is
 * no copy of the story, so it is the saved-story refusal (INF-3060).
 */
function savedStoryCopies(params: EmitCardParams): {
  facts: Pick<DeclaredCard, "riskDeclaration" | "requiredActions">;
  names: string[];
} {
  try {
    return {
      facts: {
        ...(params.risk !== undefined ? { riskDeclaration: riskDeclarationOf(params.risk) } : {}),
        ...(params.required_actions !== undefined
          ? { requiredActions: copiedRequiredActionsSchema.parse(params.required_actions) }
          : {}),
      },
      names: [
        ...(params.risk !== undefined ? ["risk"] : []),
        ...(params.required_actions !== undefined ? ["required_actions"] : []),
      ],
    };
  } catch {
    throw new Error(
      savedStoryRefusal([
        ...(params.risk !== undefined ? ["risk (does not read as a risk declaration)"] : []),
        ...(params.required_actions !== undefined
          ? ["required_actions (do not read as required actions)"]
          : []),
      ]),
    );
  }
}

function cardTitle(params: EmitCardParams): string {
  if (params.title === undefined) throw new Error(FIRSTMATE_TITLE_REFUSAL);
  return params.title;
}

/** The schema of the tool a call came by, as far as its field names go. */
type CardFieldsSchema = {
  properties: { actions: { items: { properties: Record<string, unknown> } } };
};

/**
 * Refuses a card whose action holds a field actions do not take, since
 * `emittedAction` copies only the ones it knows: a consent's `allows` written
 * inside its button went without a word, so the press kept no yes and Decide
 * automatically answered the card (INF-20645).
 */
function refuseActionFields(
  actions: NonNullable<EmitCardParams["actions"]>,
  schema: CardFieldsSchema,
): void {
  // keeps_open is retired (contract 4.65, FI3-642): dropping it would turn
  // a revise button into a closing choice, so a leftover is refused instead.
  const keptOpen = actions.find((action) => Object.hasOwn(action, "keeps_open"));
  if (keptOpen) {
    throw new Error(
      `Card refused: action "${keptOpen.id}" passes keeps_open, which is retired. Every action closes the card, and the captain asks for changes by reply: drop keeps_open, and drop an action that only asked for a revision.`,
    );
  }
  const taken = schema.properties.actions.items.properties;
  const strays = actions.flatMap((action) =>
    Object.keys(action)
      .filter((field) => !Object.hasOwn(taken, field))
      .map((field) => ({
        // i18n-exempt: a refusal served only to the model that emits the card
        said: `action "${action.id}" holds ${field}`,
        cardField: Object.hasOwn(schema.properties, field),
      })),
  );
  if (strays.length === 0) return;
  const where = strays.map(({ said, cardField }) =>
    cardField
      ? // i18n-exempt: a refusal served only to the model that emits the card
        `${said}, a field of the card itself: pass it beside actions, not inside one.`
      : // i18n-exempt: a refusal served only to the model that emits the card
        `${said}, which no action takes.`,
  );
  const list = strays.some(({ cardField }) => !cardField)
    ? // i18n-exempt: a refusal served only to the model that emits the card
      [`An action takes only ${Object.keys(taken).join(", ")}.`]
    : [];
  const why = [...where, ...list].join(" ");
  throw new CardRefusedError(`Card refused: ${why}`, "shape", why);
}

/**
 * One emit_card call, whichever role and runtime made it: the size bound,
 * the stable id, the pictures, then the host, which reads the card as
 * declared. Thrown errors are the loud refusals the tool reports.
 */
async function emitCard(
  params: EmitCardParams,
  options: {
    onCard: (card: DeclaredCard) => CardWriteResult | Promise<CardWriteResult>;
    /** The caller's own emit_card schema, which says what its actions take. */
    schema: CardFieldsSchema;
    firstmate?: boolean;
    /** The first mate's reply alone: absent, a call without body is refused. */
    onReplyAlone?: OnReplyAlone;
    pictures?: CardPictureRoot;
    /** Where a crewmate's card files are kept; absent, a card naming files is refused. */
    files?: CardFileRoot;
    /**
     * The first mate's: the evidence folders of the tasks a card names, by
     * the names it gave; absent, a first mate card naming a file is refused.
     */
    folders?: (refs: string[]) => FirstmateCardFolders;
    cardBodiesDir?: string;
    /** The schema offered `browser_button`: the crewmate's task has its own browser. */
    browserButton?: boolean;
    contributionNotes?: boolean;
  },
): Promise<string> {
  refuseActionFields(params.actions ?? [], options.schema);
  if (!options.firstmate && params.presentation !== undefined) {
    const actions = params.actions ?? [];
    const merges =
      actions.length === 1 && actions[0]?.effect?.kind === "merge" && !actions[0].effect.review;
    // The home alone knows whether this task contributes upstream and may
    // show an actionless story. It refuses that shape on an ordinary task.
    // The risk and required actions of a saved-story merge card are the
    // saved revision's facts. A copy is handed on for the home to hold
    // against the story, which leaves out one that repeats it exactly and
    // refuses one that differs (INF-3060: three repeats refused in a day;
    // the captain's "we should not take any guesses here"). A body is
    // refused here as before: the story's body carries media names the home
    // mints as it shows the card, so no copy could match it.
    // A story note with no action is allowed where contribution notes are.
    const note = options.contributionNotes === true && actions.length === 0;
    const refused = savedStoryRefusedFields(params, note);
    if ((!merges && !note) || refused.length) throw new Error(savedStoryRefusal(refused));
    const copies = savedStoryCopies(params);
    const id = parseStableCardId(params.id);
    const shown = await options.onCard({
      title: cardTitle(params),
      body: "",
      presentationRevision: params.presentation,
      actions: actions.map(emittedAction),
      ...(id ? { id } : {}),
      ...(params.reply?.trim() ? { reply: params.reply.trim() } : {}),
      ...(params.reply?.trim() && params.interim === true ? { interim: true } : {}),
      ...(params.holds_place ? { holdsPlace: true } : {}),
      ...(params.answering ? { answering: true } : {}),
      ...(params.width ? { width: params.width } : {}),
      ...(params.since_seen?.trim() ? { sinceSeen: params.since_seen.trim() } : {}),
      ...copies.facts,
    });
    const dropped = copies.names.length
      ? `The ${copies.names.join(", ")} you passed repeats the saved revision exactly, so the copy was left out.`
      : "";
    if (typeof shown === "object" && "line" in shown)
      return [
        `Card shown from presentation ${params.presentation} (${shown.shown}).`,
        shown.line,
        dropped,
      ]
        .filter(Boolean)
        .join(" ");
    if (typeof shown === "object")
      return [mutationReceipt(shown), dropped].filter(Boolean).join(" ");
    const said = `Card shown from presentation ${params.presentation}${shown ? ` (${shown})` : ""}`;
    return dropped ? `${said}. ${dropped}` : said;
  }
  // The first mate answers in a thread without sending the card again
  // (INF-6128): with a body required, the placeholder it sent beside its
  // answer replaced the card's own body. Left out, only the line is written.
  if (
    options.firstmate &&
    (params.signs_off === true || params.settles !== undefined || params.puts_off !== undefined) &&
    params.body !== undefined
  ) {
    throw new Error(FIRSTMATE_SIGN_OFF_BODY_REFUSAL);
  }
  if (options.firstmate && params.body === undefined && params.body_file === undefined) {
    const reach = replyAloneReachRefusal(params);
    if (reach) throw new Error(reach);
    const text = params.reply?.trim();
    const cardId = params.id?.trim();
    if (!text || !cardId || !options.onReplyAlone) throw new Error(REPLY_ALONE_REFUSAL);
    const related = relatedOf(params.related);
    return await options.onReplyAlone({
      cardId,
      text,
      ...(params.answers_message !== undefined ? { answersMessage: params.answers_message } : {}),
      ...(params.operation_id?.trim() ? { operationId: params.operation_id.trim() } : {}),
      ...(params.signs_off === true ? { signsOff: true } : {}),
      ...(params.settles !== undefined ? { settles: params.settles } : {}),
      ...(params.puts_off !== undefined ? { putsOff: putOffUntil(params.puts_off) } : {}),
      ...((params.settles !== undefined || params.puts_off !== undefined) && params.interim === true
        ? { interim: true }
        : {}),
      ...(params.task_id?.trim() ? { taskId: params.task_id.trim() } : {}),
      ...(related.length > 0 ? { relatedTaskIds: related } : {}),
      ...(params.answering ? { answering: true } : {}),
    });
  }
  const title = cardTitle(params);
  if ((params.body !== undefined) === (params.body_file !== undefined)) {
    // INF-961: a merge card given neither may have meant its saved story.
    const story =
      !options.firstmate &&
      params.body === undefined &&
      (params.actions ?? []).some((action) => action.effect?.kind === "merge");
    throw new Error(
      `Card refused: give exactly one of body or body_file.${story ? ` A saved-story merge card gives presentation: the newest revision ${appTool("prepare_change")} returned at the committed version. Publish it with ${appTool("open_change")} before the card, except on local-only work, which skips publication. After a push the host republishes the published story; a story whose words changed needs a new revision.` : ""}`,
    );
  }
  if (options.firstmate && params.body_file !== undefined) {
    throw new Error("Card refused: the first mate's cards use inline body, not body_file.");
  }
  const sourceBody =
    params.body_file !== undefined
      ? await readCardBodyFile(params.body_file, options.cardBodiesDir)
      : (params.body as string);
  if (sourceBody.length > MAX_CARD_BODY_LENGTH) {
    throw new Error(
      `Card body too large: ${servedNumber(sourceBody.length)} characters, over the ${servedNumber(MAX_CARD_BODY_LENGTH)}-character (64 KB) limit; emit a smaller card.`,
    );
  }
  // Measured as the window will receive it, against the window's own limit (INF-3887).
  const tooLarge = cardSizeRefusal(sourceBody);
  if (tooLarge) throw new Error(tooLarge);
  const id = parseStableCardId(params.id);
  const firstmate = options.firstmate === true;
  // A crewmate's merge card carries its risk, and no other card does
  // (docs/card-authoring.md "The risk chart"): the merge card of its own
  // change always, and one of another pull request when it chooses. The
  // Firstmate's schema has no risk to give.
  const mergeEffects = (params.actions ?? []).flatMap((action) =>
    action.effect?.kind === "merge" ? [action.effect] : [],
  );
  const merges = mergeEffects.some((effect) => !effect.review);
  let riskDeclaration: RiskDeclaration | undefined;
  if (!firstmate && params.risk !== undefined) {
    if (mergeEffects.length === 0) {
      throw new CardRefusedError(
        `Card refused: ${RISK_ELSEWHERE_REFUSAL}`,
        "shape",
        RISK_ELSEWHERE_REFUSAL,
      );
    }
    riskDeclaration = riskDeclarationOf(params.risk);
  } else if (!firstmate && merges) {
    throw new CardRefusedError(
      `Card refused: ${RISK_MISSING_REFUSAL}`,
      "shape",
      RISK_MISSING_REFUSAL,
    );
  }
  const live = cardReadsOf(params.reads, params.sql);
  // A first mate card names files from the evidence folders of the tasks it
  // names (docs/live-prototype-security.md, "Who may declare").
  const folders = firstmate
    ? (options.folders?.(
        relatedOf([...(params.task_id ? [params.task_id] : []), ...(params.related ?? [])]),
      ) ?? { tasks: [] })
    : undefined;
  // Pictures are markup (card pictures, phase 2): every <img> naming a
  // working-copy path is verified, copied under the task and rewritten
  // before the lint reads the card, so the lint never sees a path.
  const { body, pictures } = await verifyCardImages(sourceBody, folders ?? options.pictures);
  // Files for the captain are kept where the crewmate runs; the card holds their references.
  const files = folders
    ? await keepFirstmateCardFiles(params.files ?? [], folders)
    : await keepCardFiles(params.files ?? [], options.files);
  const planParts =
    firstmate || params.parts === undefined ? undefined : parsePlanParts(params.parts);
  if (planParts && !Array.isArray(planParts))
    throw new CardRefusedError(`Card refused: ${planParts.refused}`, "shape", planParts.refused);
  const card: DeclaredCard = {
    title,
    body,
    ...(pictures.length ? { pictures } : {}),
    ...(files.length ? { files } : {}),
    ...live,
    actions: (options.browserButton || firstmate
      ? (params.actions ?? [])
      : withoutBrowserActions(params.actions ?? [])
    ).map(emittedAction),
    ...(id ? { id } : {}),
    ...(params.width ? { width: params.width } : {}),
    ...(params.holds_place ? { holdsPlace: true } : {}),
    ...(params.reply?.trim() ? { reply: params.reply.trim() } : {}),
    ...(params.reply?.trim() && params.interim === true ? { interim: true } : {}),
    // Only the schema of a crewmate whose task has a browser offers them.
    ...(options.browserButton && params.browser_button !== undefined
      ? { browserButton: params.browser_button }
      : {}),
    ...(params.validation_request ? { validationDecision: params.validation_request } : {}),
    ...(params.allows ? { allows: params.allows } : {}),
    ...(!firstmate && params.standing ? { standing: params.standing } : {}),
    ...(!firstmate && params.since_seen?.trim() ? { sinceSeen: params.since_seen.trim() } : {}),
    ...(options.browserButton && params.browser_handoff !== undefined
      ? {
          browserHandoff: {
            site: params.browser_handoff.site,
            reason: params.browser_handoff.reason,
            after: params.browser_handoff.after,
            ...(params.browser_handoff.saved_failed === true ? { savedFailed: true as const } : {}),
            ...(params.browser_sign_in === true ? { signIn: true as const } : {}),
          },
        }
      : {}),
    ...(options.browserButton && params.browser_page !== undefined
      ? { browserPage: params.browser_page }
      : {}),
    ...(riskDeclaration ? { riskDeclaration } : {}),
    ...(params.required_actions !== undefined
      ? {
          requiredActions: parseWithZodRefusal(
            declaredRequiredActionsSchema,
            params.required_actions,
            { prefix: "required_actions", lead: "Card refused" },
          ),
        }
      : {}),
    ...(!firstmate && stepsNowOf(params.required_actions).length
      ? { stepsNow: stepsNowOf(params.required_actions) }
      : {}),
    ...(planParts ? { planParts } : {}),
    ...(params.asking ? { asking: true } : {}),
    ...(params.design_only ? { designOnly: true } : {}),
    ...(params.continues ? { continues: true } : {}),
    ...(params.answering ? { answering: true } : {}),
    ...(params.asks_again?.card.trim() && params.asks_again.why.trim()
      ? { asksAgain: { card: params.asks_again.card.trim(), why: params.asks_again.why.trim() } }
      : {}),
    // The attribution and attach-first fields exist only in the Firstmate's schema; a
    // crewmate's runtime never passes them.
    ...(firstmate && params.task_id?.trim() ? { taskId: params.task_id.trim() } : {}),
    ...(firstmate && params.review_task_id?.trim()
      ? { reviewTaskId: params.review_task_id.trim() }
      : {}),
    ...(firstmate && relatedOf(params.related).length > 0
      ? { relatedTaskIds: relatedOf(params.related) }
      : {}),
    // On someone else's card (docs/card-threads.md, "Shared cards").
    ...(params.expected_revision?.trim()
      ? { expectedRevision: params.expected_revision.trim() }
      : {}),
    ...(params.contribution_reason?.trim()
      ? { contributionReason: params.contribution_reason.trim() }
      : {}),
    ...(params.operation_id?.trim() ? { operationId: params.operation_id.trim() } : {}),
    ...(params.answers_message !== undefined ? { answersMessage: params.answers_message } : {}),
  };
  const shown = await options.onCard(card);
  // A write on someone else's card answers what the host saved, typed.
  if (typeof shown === "object" && "line" in shown)
    return `Card shown: ${title} (${shown.shown}). ${shown.line}`;
  if (typeof shown === "object") return mutationReceipt(shown);
  return typeof shown === "string" && shown
    ? `Card shown: ${title} (${shown})`
    : `Card shown: ${title}`;
}

function relatedOf(refs: string[] | undefined): string[] {
  return [...new Set((refs ?? []).map((ref) => ref.trim()).filter(Boolean))];
}

function crewmateEmitCard(
  delegate: CrewmateToolDelegate,
  onCard: NonNullable<CrewmateToolDelegate["onCard"]>,
  browserButton: boolean,
  schema: CardFieldsSchema,
): (params: EmitCardParams & { title: string }, signal?: AbortSignal) => Promise<ToolOutput> {
  const pictures = cardPictureRoot(delegate);
  const files = cardFileRoot(delegate);
  return async (params, signal) => {
    try {
      return {
        text: await emitCard(params, {
          ...(files ? { files } : {}),
          onCard: (card) => callWithSignal(onCard, [card], signal),
          schema,
          cardBodiesDir: delegate.cardBodiesDir,
          contributionNotes: delegate.contributionNotes,
          browserButton,
          ...(pictures ? { pictures } : {}),
        }),
      };
    } catch (error) {
      // A refused merge card is a fact the host keeps, whichever
      // step refused it: the crewmate's report may still say it went up.
      // One whose request went out and was never answered may already be
      // up, so it is no refusal: its error tells the crewmate what to check.
      if (
        !(error instanceof OutcomeUnknownError) &&
        (params.actions ?? []).some(
          (action) => action.effect?.kind === "settle" || action.effect?.kind === "merge",
        )
      ) {
        delegate.onCardRefused?.({ title: params.title, ...cardRefusalOf(error) });
      }
      throw error;
    }
  };
}

/**
 * The crewmate's emit_card, one entry of the crewmate tool spec: the
 * contract plus the merge card, and no task_id or related. A
 * crewmate whose task has its own browser gets `browser_button` beside the
 * rest; every other crewmate's schema stays as it was.
 */
export const EMIT_CARD_TOOL: CrewmateTool<
  typeof EMIT_CARD_TOOL_NAME,
  typeof crewmateBrowserCardParams
> = {
  name: EMIT_CARD_TOOL_NAME,
  label: "Emit card",
  description: CREWMATE_EMIT_CARD_DESCRIPTION,
  // Everything the tool can take; each crewmate's bound schema is its own.
  parameters: crewmateBrowserCardParams,
  bind: (delegate) => {
    const onCard = delegate.onCard;
    if (!onCard) return undefined;
    const browserButton = delegate.browser !== undefined;
    // The narrower schema is the same one less its optional field: a
    // call it validates is one the wider type describes.
    const parameters = (
      browserButton ? crewmateBrowserCardParams : crewmateCardParams
    ) as typeof crewmateBrowserCardParams;
    return boundTool({
      name: EMIT_CARD_TOOL_NAME,
      label: "Emit card",
      description: CREWMATE_EMIT_CARD_DESCRIPTION,
      parameters,
      run: crewmateEmitCard(delegate, onCard, browserButton, parameters),
      refusalHints: EMIT_CARD_REFUSAL_HINTS,
    });
  },
};

/**
 * The emit_card tool for one role: the crewmate's (the default) reads the
 * contract plus the merge card and never sees task_id or related;
 * the Firstmate's reads the contract plus attach-first and carries both.
 */
export function createEmitCardTool(
  onCard: OnCardEmitted,
  lint?: CardLint,
  options: {
    role?: EmitCardRole;
    pictures?: CardPictureRoot;
    /** The first mate's: where a card's files come from (`FirstmateCardFolders`). */
    folders?: (refs: string[]) => FirstmateCardFolders;
    cardBodiesDir?: string;
    /** The first mate's reply alone, which writes a line and no card, so no lint reads it. */
    onReplyAlone?: OnReplyAlone;
  } = {},
) {
  const firstmate = options.role === "firstmate";
  const parameters = firstmate
    ? Type.Object({ ...sharedCardParams, ...firstmateCardParams })
    : crewmateCardParams;
  return boundTool({
    name: EMIT_CARD_TOOL_NAME,
    label: "Emit card",
    description: firstmate ? FIRSTMATE_EMIT_CARD_TOOL_DESCRIPTION : EMIT_CARD_TOOL_DESCRIPTION,
    parameters,
    run: async (params) => {
      const text = await emitCard(params as EmitCardParams, {
        // No host words these buttons, so every action carries its own
        // before the lint reads the card.
        onCard: (declared) => {
          const card: EmittedCard = { ...declared, actions: labeledActions(declared.actions) };
          const refusal = lint?.(card);
          if (refusal) {
            throw new Error(`Card refused: ${refusal}`);
          }
          return onCard(card);
        },
        schema: parameters,
        firstmate,
        cardBodiesDir: options.cardBodiesDir,
        ...(firstmate && options.onReplyAlone ? { onReplyAlone: options.onReplyAlone } : {}),
        ...(options.pictures ? { pictures: options.pictures } : {}),
        ...(firstmate && options.folders ? { folders: options.folders } : {}),
      });
      return { text };
    },
    refusalHints: EMIT_CARD_REFUSAL_HINTS,
  });
}

/** close_card, shared by the Firstmate and every crewmate on both runtimes. */
export const CLOSE_CARD_TOOL = crewmateTool({
  name: CLOSE_CARD_TOOL_NAME,
  label: "Close card",
  description: closeCardToolDescription(),
  parameters: Type.Object({
    card_id: Type.String(),
    reason: Type.Optional(
      Type.String({
        description:
          "Why you ended it, in one plain line; a seen card stays up, marked ended, with it",
      }),
    ),
  }),
  bind: ({ onCloseCard }) =>
    onCloseCard &&
    (async (params, signal) => ({
      text: await callWithSignal(
        onCloseCard,
        [
          {
            cardId: params.card_id,
            ...(params.reason !== undefined ? { reason: params.reason } : {}),
          },
        ],
        signal,
      ),
    })),
});

export function createCloseCardTool(onClose: OnCardClosed) {
  return bindTool(CLOSE_CARD_TOOL, { onCloseCard: onClose });
}
