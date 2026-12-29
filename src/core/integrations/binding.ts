import type { ForgeSignInState } from "@shared/forges";
import type {
  IntegrationAppChoice,
  IntegrationClientView,
  IntegrationDiscordView,
  IntegrationDoorView,
  IntegrationEffect,
  IntegrationKind,
  IntegrationSignInTarget,
  IntegrationView,
} from "@shared/integrations";
import type { McpServerFacts } from "@shared/mcpPolicy";
import { appWords } from "@shared/outsideData";
import type { PanelIntegrationUse } from "@shared/personal/contracts";
import type { IntegrationScope } from "@shared/writeAsk";
import type { z } from "zod";
import type { GivenKey, KeyPlace, KeyPlaceRefused, KeyPlaceTarget } from "../secrets/keyPlaces";
import type { HostReading } from "./answerWatch";

/**
 * What one kind of integration declares and does (docs/integrations.md,
 * "A kind"): a binding, the way a forge kind is one (`createForgeResolver`).
 * The service reads these facts and nothing of the kind's name, so a new
 * kind is one more binding under `./providers/`.
 */

/**
 * Who is calling: the first mate's seat, one task's crewmate, or one panel.
 * A task's call runs under that task's rules - a change it asks for is kept
 * on the task as an ask the captain's click sends (`docs/forge.md`, "A
 * write that asks"). A panel's call reaches only what its manifest names
 * (`PanelCaller.uses`) and runs under each action's own rule, the one every
 * caller follows (docs/integrations.md, "Panels").
 */
export type IntegrationCaller =
  | { kind: "firstmate"; clicked?: true }
  | { kind: "task"; taskId: string; clicked?: true }
  | { kind: "panel"; panel: PanelCaller };

/**
 * One panel as a caller: `key` names it for its asks and its kept words
 * (`yours:<id>` or `installed:<id>`), `title` is what a card calls it, and
 * `uses` is its manifest's `integrations`, the only connections, actions
 * and events it reaches.
 */
export type PanelCaller = {
  key: string;
  title: string;
  uses: readonly PanelIntegrationUse[];
  /**
   * Hears whether each of its reads worked (docs/personal-panels.md, "Reads
   * that keep failing"): `failure` is the place's answer when the binding
   * refused or threw, null when it answered. An ask that waits on the
   * captain, a paused or off integration and a refusal of the app's own are
   * neither. `everyMs` is an event's cadence.
   */
  reads?: (read: PanelReadOutcome, failure: string | null, everyMs?: number) => void;
};

/** One read a panel makes of an integration: `place` is the name it shows now. */
export type PanelReadOutcome =
  | { kind: "call"; integration: string; place: string; action: string }
  | { kind: "event"; integration: string; place: string; event: string };

export type IntegrationActionSpec = {
  name: string;
  /** A few plain words for the Settings row ("Read from GitHub"). */
  label: string;
  /** What it does to the world: the binding's own word, never read off its name. */
  effect: IntegrationEffect;
  /** What it does and how to call it, for the first mate and the crew. */
  description: string;
  /**
   * The place marks the action destructive (MCP's `destructiveHint`): a
   * group press never sets it, nor does a group's standing rule cover it,
   * and every yes binds the mark (`actionSignature`). A mark only makes the
   * app ask more, so trusting the place's word is safe.
   */
  destructive?: true;
  /**
   * What the place offers for this action right now (an MCP server's
   * resource addresses), read by the crew after `description`. No yes binds
   * it (`actionSignature`), so a change in what is on offer keeps them.
   */
  offers?: string;
  /**
   * The description an earlier build gave this action, worked out from what
   * the place offers now: a yes kept under it carries over to `description`
   * (`signatureHolds`), so rewording the action's own text asks nothing again.
   */
  earlier?: string;
  /** Its input, checked before the call; its JSON Schema is what `show` lists. */
  input: z.ZodType;
  /**
   * The input's JSON Schema as the place itself declared it, shown in
   * place of `input`'s: an MCP server's tool keeps its own, and the server
   * checks the input it receives.
   */
  schema?: Record<string, unknown>;
  /**
   * The action answers a file the host saves into the calling task's
   * hand-over folder (`IntegrationAnswer.file`), so only a crewmate may
   * call it: the first mate has no folder to save into.
   */
  delivers?: "file";
  /**
   * Words saying why the action cannot run on this connection now, from a
   * fact the binding holds (Google's sign-in granted no Drive): the service
   * answers them as a refusal before it asks the captain anything.
   */
  unavailable?: string;
  /**
   * The MCP tool this action calls, by the server's own name for it, which
   * the administrator's `deniedMcpTools` names (docs/managed-policy.md).
   */
  mcpTool?: string;
  /**
   * What one Allow for the rest of this task covers, read from a checked
   * input (INF-2993): calls whose keys are equal fall under one allowance.
   * Without one, an allowance covers every call of the action on the
   * connection.
   */
  scope?: (input: unknown) => IntegrationScope;
};

/**
 * The input names an action's schema requires at its top level, for the
 * integrations list beside each action's rule: a caller that never opened
 * the integration still learns them before its first call (INF-10198,
 * finding 5). The full shape stays `show`'s. Read on the input side, so a
 * field with a default is not one a caller must give.
 */
export function requiredInputs(spec: IntegrationActionSpec): string[] {
  const schema = spec.schema ?? spec.input.toJSONSchema({ io: "input" });
  const required = (schema as { required?: unknown }).required;
  return Array.isArray(required)
    ? required.filter((name): name is string => typeof name === "string")
    : [];
}

/**
 * Something a connection can tell (docs/integrations.md, "What an integration can tell"): a rule
 * listening to it looks every `every` minutes through the binding's `look`.
 */
export type IntegrationEventSpec = {
  name: string;
  /** A few plain words for the Settings row ("The count changed"). */
  label: string;
  /** What it means and how to read what changed, for the first mate. */
  description: string;
  /** How often, in minutes, a listening rule looks. */
  every: number;
  /**
   * The cadence is a budget the rules that look share, since each look
   * spends the same daily allowance at the service: with n turned-on rules
   * that look (not waiting on a paused integration or a replaced connection),
   * each looks every `every` times n minutes, so together they
   * look as often as one rule would.
   */
  shared?: true;
  /**
   * Closed string filters the kind accepts, drawn by the shared event
   * editor; a rule must name a `required` one, since the kind cannot look without it.
   */
  filters?: readonly IntegrationEventFilter[];
  /**
   * Why a rule's filter values could never be looked with, refused when the
   * rule is saved; undefined when they can.
   */
  checkFilter?: (filter: Record<string, string> | undefined) => string | undefined;
  /**
   * The kind says when something arrives (the inbox's drop), so a rule
   * finds its place the moment it listens and the next arrival fires it.
   */
  atOnce?: boolean;
  /**
   * The event is a watch (`answer_changed`, `./answerWatch.ts`): the read a
   * rule's filter names, which the service checks against the read's rule
   * before every look; undefined for a filter that names no read.
   */
  watches?: (
    filter: Record<string, string> | undefined,
  ) => { action: string; input: unknown } | undefined;
};

export type IntegrationEventFilter = {
  name: string;
  label: string;
  defaultValue?: string;
  required?: true;
};

/** One thing that happened, by the place's own id, in one line. */
export type IntegrationEventItem = { id: string; summary: string };

/**
 * What a look found since the cursor: the items, and the cursor to pass
 * next time. `resynced` says the place could not answer from that cursor -
 * what happened in between is not known - so the rule starts again from now.
 */
export type IntegrationLook = {
  cursor: string;
  items: IntegrationEventItem[];
  resynced?: boolean;
  /** What the host said of its limits beside a watch's answer (`HostReading`). */
  reading?: HostReading;
};

/** One connection of a kind that exists now: a sign-in there, or a server it runs. */
export type IntegrationConnection = {
  id: string;
  /** The forge sign-in this connection manages, when it has one. */
  host?: string;
  /**
   * The forge sign-in its calls go through, by the key the forge's sign-in
   * store keeps it under (`forgeSignInKey`), so a write the gateway keeps
   * finds the connection of the sign-in that would send it
   * (`IntegrationsService.connectionSending`) without naming a kind or an id.
   */
  forgeSignIn?: string;
  /** Who it is signed in as; null until it has answered once, or where nothing signs in. */
  account: string | null;
  /**
   * The service it reaches when that is narrower than its kind
   * (docs/integrations.md, "Several accounts"): two connections of one kind
   * with the same `key` are two accounts of one service, such as two MCP
   * connections to one address. `name` is what a caller calls the service
   * itself, such as Notion, which picks none of them once it has two;
   * absent where the service has no name of its own. Without `service`,
   * the kind is the service and its name the service's name.
   */
  service?: { key: string; name?: string };
  health: ForgeSignInState;
  /** Its name until the person renames it; the kind's name without one. */
  name?: string;
  /** What it runs, for Settings alone (`IntegrationView.runs`). */
  runs?: string;
  /** Where it runs, for Settings alone (`IntegrationView.runsAt`). */
  runsAt?: IntegrationView["runsAt"];
  canEditRuns?: true;
  actions: readonly IntegrationActionSpec[];
  events?: readonly IntegrationEventSpec[];
  /** The inbox's door, for Settings alone (`IntegrationView.door`). */
  door?: IntegrationDoorView;
  /** It signs in in the person's browser, and can be signed in again (`IntegrationView.signIn`). */
  signIn?: true;
  /** It asked for a sign-in it has never had (`IntegrationView.firstSignIn`). */
  firstSignIn?: true;
  /** What holds it unstarted, for Settings (`IntegrationView.held`). */
  held?: IntegrationView["held"];
  /** The administrator's `allowedMcpServers` does not allow it, so it never starts (`IntegrationView.blocked`). */
  blocked?: true;
  /**
   * The MCP server it is, as the administrator's `allowedMcpServers` and
   * `deniedMcpTools` name one: the service holds every caller's call to it
   * to that caller's policy. Absent on a connection that is not one server.
   */
  mcpServer?: McpServerFacts;
  /**
   * What the crew reads about this connection before its actions, in
   * `show`: how the place names what a person points at (a Slack link).
   */
  about?: string;
  /**
   * This connection's answers and event summaries carry words anyone can
   * write, in place of the binding's `fence`: an MCP server at an address,
   * whose program-run servers stay unfenced.
   */
  fence?: string;
  /**
   * With its own `fence`: how many days its words stay in saved
   * conversations, as `IntegrationBinding.kept` says for a kind (X's 30).
   * Absent, they stay for no days and are never noted as read.
   */
  kept?: { days: number; what: string };
  /**
   * Its service said the person's credits ran out (X's 402), until a call
   * goes through: Settings says so on the row with where to add them.
   */
  outOfCredits?: true;
  /** A Discord row's bot, for Settings alone (`IntegrationView.discord`). */
  discord?: IntegrationDiscordView;
};

/** An action's answer: words for the caller, or a refusal that says why and what to do. */
/** Binary content an answer carries: its file name to save under, its media type, its bytes, and what it is in words. */
export type IntegrationMedia = { name: string; type: string; bytes: Buffer; said: string };

export type IntegrationAnswerPart = string | IntegrationMedia;

/** A media item where it is not saved, as every caller read it before files were saved. */
// i18n-exempt: words served to the crew, which stay English
export function mediaWords(media: IntegrationMedia, why = "not shown"): string {
  return `[${media.said}, ${why}]`;
}

export type IntegrationAnswer = {
  text: string;
  refused?: "refused" | "invalid";
  /** A refusal's words from the place itself, which end `text` after the app's own (`PlaceError`). */
  said?: string;
  /** A task's call kept for the captain's approval card: the id of the ask that waits there. */
  asking?: string;
  /**
   * The first mate's call only, set by the service (INF-1108): the approval
   * card the host raised for its held call, or that a change or send ran.
   * Its turn counts either as an action that took effect.
   */
  card?: string;
  ran?: "changes" | "sends";
  /**
   * A file the action fetched, from an action that `delivers` one: the
   * service saves it into the calling task's hand-over folder and answers
   * its name, type, size and path in its place, so its bytes never reach
   * an agent's words or cross the connection.
   */
  file?: { name: string; type?: string; bytes: Buffer };
  /**
   * The answer in its order when it holds pictures, sounds or other binary
   * content beside its words (an MCP tool's image or audio block, a
   * resource's blob): `text` is these joined by lines, each media item
   * read as `mediaWords`. The service saves each item into a calling
   * crewmate's hand-over folder and answers its name, type, size and path in
   * its place, so its bytes never reach an agent's words (#1957).
   */
  parts?: IntegrationAnswerPart[];
  /**
   * The place stopped the call to ask the person first (Google's
   * confirmation, docs/integrations.md, "Google"): its own words and
   * choices, which the service puts to the captain on a card, and the state
   * the same call takes back with the captain's pick (`IntegrationConfirmed`).
   * Nothing ran yet, and no agent reads it.
   */
  confirm?: IntegrationConfirm;
};

/**
 * A place's question for the person about one call: its words, its question
 * line, its choices, and the state to answer it with. `asker` is the
 * service within the place that asks, such as Gmail within Google, which
 * the card names as the one asking. `step` names the call asked about when
 * it only reads, as a step of an action that changes or sends something,
 * such as Sheets' get_spreadsheet within "Create a Google Sheet". `tool`
 * names the call asked about by the place's own name, step or not; absent
 * on a question kept before it was named. `unasked` marks a question
 * about a call that ran with no card of the app's own, under a standing
 * yes or inside an allowed job, so the app did not ask before it. `ran` is
 * words for the crew naming what the action already changed before the
 * place asked, which the crew hears with every outcome of the question.
 */
export type IntegrationConfirm = {
  message: string;
  question?: string;
  options: { value: string; label: string }[];
  state: string;
  asker?: string;
  step?: string;
  tool?: string;
  unasked?: true;
  ran?: string;
};

/** The captain's pick for a place's question, with the state the question came with. */
export type IntegrationConfirmed = { state: string; choice: string };

/**
 * A failure that quotes the place: `said` is the place's own words, which
 * end the message after the app's. A place's error can repeat what it holds,
 * a subject or a name, so where its answers are kept only for a while the
 * service marks this part as it marks an answer, and the app's part stays
 * outside the marks as words the agent acts on.
 */
export class PlaceError extends Error {
  constructor(
    message: string,
    readonly said?: string,
  ) {
    super(message);
  }

  /** The app's part of the message, for a record that keeps no words from outside. */
  get own(): string {
    return this.said && this.message.endsWith(this.said)
      ? appWords(this.message.slice(0, -this.said.length))
      : this.message;
  }
}

/**
 * What a binding's `call` throws when it failed after the request left for
 * the place - a timeout, a dropped connection, a server error - so whether
 * the place acted on it is not known. A kept ask that meets one is never
 * run again, and its crewmate reads the place before going on.
 */
export class IntegrationOutcomeUnknown extends PlaceError {}

/**
 * A sign-in page opened in the person's browser: its address, the host the
 * person's own app's code and secret go to when it is not the page's, and a
 * way to open it again.
 */
export type IntegrationSignInPage = {
  page: string;
  tokenHost?: string;
  again: () => Promise<void>;
};

/** A sign-in the person makes in their browser while Settings waits: it ends when `signal` aborts. */
export type IntegrationSignInHandle = {
  signal: AbortSignal;
  opened: (page: IntegrationSignInPage) => void;
  /**
   * The app the person registered at a sign-in that registers none itself
   * (`IntegrationOwnApp`), or another row of the same server whose kept app
   * it uses again (`IntegrationKeptApp`).
   */
  app?: IntegrationAppChoice;
};

/**
 * Why a kind holds one connection (docs/integrations.md, "Several
 * accounts"). Every other kind takes another connection for each account
 * the person adds, so a kind declares this only for a reason it can name;
 * `bindingAccounts.contract.test.ts` holds every registered binding to it.
 */
export type IntegrationOneConnection = {
  why: string;
};

/** Which account a sign-in or a client file is for, on a kind that takes several (Google's). */
export type { IntegrationSignInTarget };

/** One key a program gets: its variable, and what keeps a copy for it, answering the copy's reference. */
export type IntegrationKeyGiven = {
  variable: string;
  keep: (label: string) => Promise<string | undefined>;
};

/**
 * A binding's own key field (docs/secrets.md, "The other places a key goes"):
 * `KeyHandOver` finds the saved connection a give names, holds a new one's id
 * while it is added, and registers the field with Secrets.
 */
export type IntegrationKeyField = Pick<KeyPlace, "id" | "takes" | "settings" | "replaced"> & {
  /** What a give would set: the connection `id` names, or a new one. */
  target: (
    id: string | undefined,
    settings: Record<string, string>,
  ) => Promise<IntegrationKeyTarget | KeyPlaceRefused>;
  /** The id of each connection, or set-up not yet signed in, holding any of these copies. */
  holding: (refs: readonly string[]) => string[];
};

export type IntegrationKeyTarget = Omit<KeyPlaceTarget, "give"> & {
  /** `claim` holds a new connection's id, as `add`'s does. */
  give: (key: GivenKey, claim: (id: string) => boolean) => Promise<void>;
};

export type IntegrationKeyPlace =
  | {
      /** Which program runs, as the line writes it: no key's word, and PATH's, which decides where the program is found. */
      program: string;
      /** Each variable a kept key goes in already, by its reference in Secrets. */
      keys: Record<string, string>;
    }
  | { refused: "not-a-program" | "policy" | "runs" };

export type IntegrationBinding = {
  kind: IntegrationKind;
  /**
   * The kind holds one connection, for the reason given: Settings stops
   * offering it once it is connected. Absent, the kind is always addable,
   * one connection for each account.
   */
  one?: IntegrationOneConnection;
  /**
   * Its connections are the person's own panels
   * (docs/integrations.md, "A panel's own actions"): they come and go with
   * the panels, so nothing adds or removes one here, and no panel reaches
   * one, since a panel never calls another.
   */
  panels?: true;
  /**
   * A kind whose identity exists even while signed out. Its id, default
   * name and saved name belong to it; another connection cannot take them
   * while it is absent. `several` marks a kind that takes several
   * connections and keeps the identity for its first account alone
   * (Google's and GitHub's), so it declares no `one`: its id is the old
   * fixed id a call may no longer pick one of them by, and every further
   * account's connection has an id of its own.
   */
  identity?: { id: string; name: string; several?: true };
  /**
   * Text with any key the kind holds in memory replaced (`REDACTED`), for
   * every answer and refusal that leaves the service; a key kept in Secrets
   * never reaches the kind's code at all.
   */
  redact?: (text: string) => string;
  /**
   * Its answers and event summaries carry words anyone can write, such as
   * a message or an invitation: the label they reach every agent under,
   * between marks nobody who wrote them could forge (`@shared/outsideData`,
   * docs/integrations.md "Data from outside"). Absent, they reach it as
   * they are.
   */
  fence?: string;
  /**
   * With a fence: how many days its words stay in saved conversations
   * before a note takes their place, and what a person calls them
   * (`SavedOutsideData`, docs/task-retention.md "Words from outside").
   */
  kept?: { days: number; what: string };
  /**
   * Labels its connections fence words under (`IntegrationConnection.fence`)
   * that stay for a while, with their days: declared by the binding so a
   * pass still replaces them once every such connection is gone.
   */
  keptLabels?: readonly { label: string; days: number; what: string }[];
  /**
   * The place relays its own question to the person before what it judges
   * needs one (Google's approval questions; docs/integrations.md, "The
   * rules"): `name` is the place as Settings names it, and its actions whose
   * effect `effects` lists start at Always allowed, drawn as that place
   * asking, until the person sets one to Asks you. Absent where nobody would
   * ask but Infinitary, as on an MCP server, whose questions nothing relays.
   */
  asksItself?: { name: string; effects: readonly IntegrationEffect[] };
  connections: () => IntegrationConnection[];
  /**
   * Whether a connection of this kind may be saved here, read from whether
   * its saved record is present alone, never its secrets; true when a record
   * is there but cannot be read. Without it, `connections` answers.
   */
  saved?: () => boolean;
  /**
   * Add a connection from the person's own words (an MCP server's name and
   * what it runs) and answer its id; throws words when it cannot connect.
   * `claim` holds a candidate id for this addition before the binding waits
   * on the place, and answers false when the id or a name like it is
   * another's, so the binding tries its next one (docs/integrations.md, "Names").
   * With `signIn`, a place that asks for a sign-in is signed in to in the
   * person's browser; without it, such a place is refused with words.
   */
  add?: (
    input: unknown,
    claim?: (id: string) => boolean,
    signIn?: IntegrationSignInHandle,
    key?: IntegrationKeyGiven,
  ) => Promise<string>;
  /**
   * Sign one connection in again in the person's browser (an MCP server's
   * whose sign-in ended); throws words when it cannot. Its actions and
   * rules stay as they were.
   */
  signInAgain?: (id: string, signIn: IntegrationSignInHandle) => Promise<void>;
  /**
   * Sign in where the person signs in in their own browser (Google's
   * loopback sign-in) and answer the connection's id once it comes back;
   * throws words when it cannot, and ends when `signal` aborts. `settle`
   * takes the wait for good before the sign-in is saved or a failure undoes
   * what it would replace, so nothing ends it after; false when it had
   * already ended. `over` aborts once the sign-in is kept and its view
   * pushed, or once it failed: a computer that caught the browser's return
   * hears the sign-in end only then (`SignInReturnTo.ended`), since a phone
   * reads the connections as it hears it.
   */
  signIn?: (
    signal: AbortSignal,
    settle: () => boolean,
    over: AbortSignal,
    target?: IntegrationSignInTarget,
  ) => Promise<string>;
  /**
   * A sign-in that came back as another account than the row it was for,
   * held for the person's answer (Google's): the row stays as it was.
   */
  otherAccount?: () => { connection: string; account: string } | undefined;
  /**
   * The person's answer to `otherAccount`: add it as a row of its own,
   * answering its id, or let it go, answering nothing.
   */
  answerOtherAccount?: (add: boolean) => Promise<string | undefined>;
  /**
   * The client a kind signs in as, when it signs in as the person's own
   * (Google's): whether one is kept, and what the place said of it and of
   * the sign-in made with it (`IntegrationView.client`): a row's, by its id,
   * or without one the client the next account's setup keeps.
   */
  client?: (id?: string) => IntegrationClientView;
  /**
   * Keep the person's own client from the file its place gave them, as they
   * dropped or pasted it, for the account `target` names; throws words when
   * it is not such a file.
   */
  keepClientFile?: (text: string, target?: IntegrationSignInTarget) => Promise<void>;
  /** Ask the place who the person is now, and keep its answer as the health. */
  check: (id: string) => Promise<void>;
  /** Discover the replacement before handing its synchronous publish to the service. */
  editRuns?: (id: string, runs: string, commit: (save: () => void) => void) => Promise<void>;
  /**
   * Where a kept secret can go (docs/secrets.md, "Handing a kept secret to a
   * connection"): a saved connection's program, or one a line being added
   * names, or why it can go nowhere there.
   */
  keyPlace?: (at: { id: string } | { runs: string }) => IntegrationKeyPlace;
  /** The kept keys a connection's saved line names, by reference, whether or not it may run now. */
  heldKeys?: (id: string) => readonly string[];
  /**
   * Start the connection's program with one more key beside the live one, then
   * hand `commit` the save, as `editRuns` does; throws words and leaves the
   * saved line, its keys and the live program as they were when it cannot.
   */
  giveKey?: (
    id: string,
    key: IntegrationKeyGiven,
    commit: (save: () => void) => void,
  ) => Promise<void>;
  /** A key field of the binding's own that a kept secret can be given to. */
  keyField?: IntegrationKeyField;
  /** Forget the connection's sign-in, and tell the place to forget it where it can. */
  remove: (id: string) => void | Promise<void>;
  /** Refresh action facts before the service checks a grant (MCP can change tools). */
  prepare?: (id: string) => Promise<void>;
  /**
   * Run one action whose input already passed its schema; `confirmed`
   * answers the question an earlier run of the same call asked (`confirm`).
   */
  call: (
    id: string,
    action: string,
    input: unknown,
    caller: IntegrationCaller,
    confirmed?: IntegrationConfirmed,
  ) => Promise<IntegrationAnswer>;
  /**
   * The place's calls run out and it keeps some for what the captain clicks
   * (`HostCallShare.admit`), so a call their click sends says so in its caller.
   */
  hearsClicks?: true;
  /**
   * The answer a crewmate's call gets in place of an approval card or a
   * reviewer's reading (`CallConsent.insteadOfAsking`): the call to make
   * when another of its own tools sends the same one at once, or why it
   * could never run. It runs nothing. Answering nothing, or absent, the call
   * goes on to the crew's mode and the captain's yeses.
   */
  insteadOfAsking?: (
    id: string,
    action: string,
    input: unknown,
    taskId: string,
  ) => Promise<string | undefined>;
  /**
   * What a call's card says its yes covers, where the place must be asked for
   * the name, in place of its scope's own words: the same scope, read before
   * the ask is kept. A refusal answers the call, and no card is raised.
   * Answering nothing, or absent, the scope's words stand.
   */
  scopeWords?: (
    id: string,
    action: string,
    input: unknown,
  ) => Promise<{ words: string } | { refused: IntegrationAnswer } | undefined>;
  /** Look for one event since the cursor (null: start from now). */
  look?: (
    id: string,
    event: string,
    cursor: string | null,
    filter?: Record<string, string>,
  ) => Promise<IntegrationLook>;
  /** Stop whatever the binding started (an MCP server's program) as the app quits. */
  close?: () => Promise<void>;
};
