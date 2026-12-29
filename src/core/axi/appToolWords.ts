import { fieldToFlag } from "./appToolCommands";
import {
  APP_TOOL_COMMANDS,
  appCommandForTool,
  type BridgedAppToolName,
  isBridgedAppTool,
} from "./appToolRegistry";
import { SEAT_TOOL_NAMES, type SeatToolName, seatCommandWords } from "./seatRegistry";

/**
 * The one words helper for the app's tools in served text
 * (docs/axi-commands.md, "Words"): a crewmate and the first mate reach every
 * app tool as a command, so served text names a tool by the command and verb
 * that run it (`infinitary-card-axi emit`), never by the tool's own name.
 */

export type { BridgedAppToolName };

/** Names a first mate tool in text written for it, by its command. */
export function seatTool(tool: SeatToolName): string {
  return seatCommandWords(tool) ?? tool;
}

/**
 * A first mate tool named in fixed text. Prose also uses `tasks`, `knowledge`
 * and `integrations` as ordinary words, so those count only in wording that
 * can mean nothing but the tool; other text names them through `seatTool`.
 * A name already written as its command's verb is left alone, so rewording
 * twice changes nothing.
 */
// i18n-exempt: matches wording served to the first mate in English
const NAMED_SEAT_TOOL = new RegExp(
  [
    "(?:[Tt]he )?(?<named>tasks|knowledge|integrations) (?:tool|query)(?!\\w)",
    "tasks(?= by key\\b| with projects\\b| key read\\b|/crew_status\\b)",
    "(?<=\\w_\\w+, or )tasks(?!\\w)",
    "(?<=the task board or )tasks(?!\\w)",
    "integrations(?= shows only\\b| read the same\\b| lists it\\b)",
    "(?<=event_filter from )integrations(?!\\w)",
    `(?:personalize|${SEAT_TOOL_NAMES.filter((name) => name.includes("_")).join("|")})(?!\\w)`,
  ]
    .map((wording) => `(?<![\\w{:.-]|(?<!tasks)/)(?<!-axi )${wording}`)
    .join("|"),
  "g",
);

/** A read the app's text names in words, such as `app_state read models.offered, args {"id": "..."}`. */
// i18n-exempt: matches wording served to the first mate in English
const NAMED_APP_READ =
  /(?<![\w{:.-])app_state read (?<read>[\w-]+(?:\.[\w-]+)+)(?:, args (?<args>\{[^{}\n]*\}))?/g;

/** A whole call the app's text shows, such as `spawn_crewmate with args {"title": "<title>"}`. */
// i18n-exempt: matches wording served to the first mate in English
const SHOWN_CALL = /(?<![\w{:.-])(?<tool>[a-z]+(?:_[a-z]+)+) with args (?<args>\{"[^{}\n]*\})/g;

/** A shown call as the command line that makes it, a flag for each of its text arguments. */
function shownCommand(tool: string, args: string): string | undefined {
  const command = seatCommandWords(tool);
  if (!command) return undefined;
  const fields = Object.entries(JSON.parse(args) as Record<string, string>);
  return [command, ...fields.map(([name, value]) => `${fieldToFlag(name)} "${value}"`)].join(" ");
}

/**
 * Fixed app text, such as a prompt or a tool's description, with each first
 * mate tool it names as its command. A read named in words becomes the flags
 * that run it: copied as words it is a line the command refuses. A whole call
 * shown with its arguments becomes the whole line for the same reason. Only
 * for words the app wrote: a person's own words that happen to name a tool
 * stay as they wrote them.
 */
export function inSeatCommands(text: string): string {
  return text
    .replace(NAMED_APP_READ, (_mention, read: string, args?: string) =>
      [seatCommandWords("app_state"), "--read", read, ...(args ? [`--args '${args}'`] : [])].join(
        " ",
      ),
    )
    .replace(
      SHOWN_CALL,
      (mention, tool: string, args: string) => shownCommand(tool, args) ?? mention,
    )
    .replace(
      NAMED_SEAT_TOOL,
      (mention, named?: string) => seatCommandWords(named ?? mention) ?? mention,
    );
}

/** All 28 bridged crewmate app tool names, in registry order. */
export const BRIDGED_APP_TOOL_NAMES: readonly BridgedAppToolName[] = APP_TOOL_COMMANDS.flatMap(
  (entry) => entry.verbs.map((verb) => verb.tool),
);

/**
 * The 20 snake_case bridged app tool names that never appear as ordinary
 * English words (`report`, `tasks`, `reply`, `knowledge` and `conversation` are
 * excluded because prose uses them as ordinary words too).
 */
export const DISTINCTIVE_BRIDGED_APP_TOOLS: readonly BridgedAppToolName[] =
  BRIDGED_APP_TOOL_NAMES.filter((name) => name.includes("_"));

/** Names a bridged app tool in served text: the `<command> <verb>` that runs it. */
export function appTool(tool: BridgedAppToolName): string {
  const entry = appCommandForTool(tool);
  if (!entry) throw new Error(`Unknown bridged app tool: ${tool}`);
  return `${entry.command} ${entry.verb}`;
}

const TOOL_PLACEHOLDER = /\{\{tool:([a-z][a-z0-9_]*)\}\}/g;

/** Returns every unknown `{{tool:<name>}}` placeholder name in `text`, in order. */
export function findUnknownAppToolPlaceholders(text: string): string[] {
  if (!text.includes("{{tool:")) return [];
  const unknown: string[] = [];
  for (const match of text.matchAll(TOOL_PLACEHOLDER)) {
    const name = match[1];
    if (name && !isBridgedAppTool(name)) unknown.push(name);
  }
  return unknown;
}

/**
 * Expands `{{tool:<name>}}` placeholders in runbook and skill guidance through
 * `appTool`, failing fast on any unknown tool name.
 */
export function renderAppToolMentions(text: string): string {
  if (!text.includes("{{tool:")) return text;
  return text.replace(TOOL_PLACEHOLDER, (_match, name: string) => {
    if (!isBridgedAppTool(name)) throw new Error(`Unknown bridged app tool placeholder: ${name}`);
    return appTool(name as BridgedAppToolName);
  });
}

/**
 * Renders the placeholders a saved brief may hold. A brief is saved with its
 * commands written out; one saved by a version that also served tools by name
 * holds placeholders instead. It also carries words people wrote, such as the
 * captain's, so a placeholder naming no bridged tool is left as it was.
 */
export function renderSavedAppToolMentions(text: string): string {
  if (!text.includes("{{tool:")) return text;
  return text.replace(TOOL_PLACEHOLDER, (match, name: string) =>
    isBridgedAppTool(name) ? appTool(name as BridgedAppToolName) : match,
  );
}
