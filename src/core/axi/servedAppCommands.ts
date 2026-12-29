import { estimateTokens } from "../routing/capability";
import {
  firstSentence,
  type JsonSchema,
  type TemplateDrop,
  verbCallTemplate,
} from "./appToolCommands";
import {
  APP_TOOL_COMMANDS,
  type AppToolRule,
  type AppToolVerbDef,
  appCommandDescription,
  isBridgedAppTool,
} from "./appToolRegistry";

/**
 * How a crewmate reaches the app's tools (docs/axi-commands.md): as commands
 * in its shell, or through its command tool for an unsafe data reader and a
 * crewmate whose computer has no task channel. This module splits a session's
 * bound tools and writes the prompt's lines for the commands it holds.
 */

/**
 * The bridged tools a session holds as commands, in its shell or command tool,
 * and the tools it is served whole, such as web search.
 */
export function splitAppCommands<T extends { name: string }>(
  tools: readonly T[],
): { commands: T[]; kept: T[] } {
  const commands: T[] = [];
  const kept: T[] = [];
  for (const tool of tools) (isBridgedAppTool(tool.name) ? commands : kept).push(tool);
  return { commands, kept };
}

/** A bridged tool the session holds, with the schema its call template is read from. */
export type HeldAppTool = {
  readonly name: string;
  readonly description: string;
  readonly parameters: unknown;
};

/**
 * How a session writes a call, said once under the command
 * lines (axi.md principles 7 and 9): it acts from a verb's template and reads
 * help only for what the template does not show, never a manual up front.
 */
// i18n-exempt: served to the crew in English
export const APP_COMMANDS_HELP_LINE =
  "Call a verb from its template. Read `<command> <verb> --help` when you need a flag the template does not show, and `<command> <verb> --help --full` for a field's whole rule.";

/**
 * Claude's commands note says this (`crewmateBackendNote`): its client's Bash call takes an
 * optional description, which a session wrote on most lines calling the app's tool commands at
 * about 150 output tokens a trial (INF-13677). The line names only the commands listed as the
 * app's tools (`APP_TOOL_COMMANDS`), whose verb and flags say what the call does: the crew
 * transcript names any task command by its command and verb and shows a written description as
 * the line's reading, so a load run or browser line keeps the description that names what it ran.
 * The action gate leaves the description out of its pass and key.
 */
// i18n-exempt: served to the crew in English
export const CLAUDE_TASK_COMMAND_DESCRIPTION_LINE =
  "A bash call running only commands listed as the app's tools needs no description: its command line says what it does.";

/**
 * The prompt's lines for a session's commands: one per command whose
 * verbs it holds, saying what those verbs do, with one call template per
 * held verb (`verbCallTemplate`): its required flags and the optional ones
 * its entry shows, with their placeholders, those passed only when they apply
 * in brackets. A verb whose entry is `describedWhole` has its tool's
 * description whole on the line under its template; every other verb's rest is
 * in its help alone. A verb the prompt names elsewhere (`namedInPrompt`) has no line here.
 */
export function appCommandLines(
  held: readonly HeldAppTool[],
  files = true,
  dropped?: TemplateDrop[],
): string[] {
  const byName = new Map(held.map((tool) => [tool.name, tool]));
  return APP_TOOL_COMMANDS.flatMap((def) => {
    const entries: readonly AppToolVerbDef[] = def.verbs;
    const verbs = entries.flatMap((entry) => {
      const tool = byName.get(entry.tool);
      return tool && !entry.namedInPrompt ? [{ entry, tool }] : [];
    });
    if (verbs.length === 0) return [];
    const description = appCommandDescription(
      def,
      verbs.map(({ entry }) => entry.verb),
    );
    const templates = verbs.map(({ entry, tool }) => {
      const template = `  - \`${verbCallTemplate(def.command, entry.verb, tool.parameters as JsonSchema, entry.shows, entry.showsWhenNeeded, files, dropped)}\``;
      const under = [
        ...(entry.describedWhole ? [tool.description] : []),
        ...(entry.rulesUnder ?? []).flatMap((rule) => ruleSentence(tool, rule) ?? []),
      ];
      return [template, ...under.map((line) => `    ${line}`)].join("\n");
    });
    // i18n-exempt: served to the crew in English
    return [[`- \`${def.command}\`: ${description}`, ...templates].join("\n")];
  });
}

/**
 * A rule's words in a held tool's own text: the sentence that opens with `rule.opens`, in its
 * description or in the named field's, with all that follows it when the rule is `whole`. The
 * rule's one home stays the tool.
 */
export function ruleSentence(tool: HeldAppTool, rule: AppToolRule): string | undefined {
  const parameters = tool.parameters as { properties?: Record<string, { description?: unknown }> };
  const text = rule.field ? parameters.properties?.[rule.field]?.description : tool.description;
  if (typeof text !== "string") return undefined;
  const at = text.indexOf(rule.opens);
  if (at < 0) return undefined;
  return rule.whole ? text.slice(at) : firstSentence(text.slice(at));
}

/**
 * Where a session's commands run: its shell, through the task channel, or its
 * command tool over the tools it holds (`heldCommandTool`), which reads no
 * file where `files` is false.
 */
export type AppCommandsCarrier = { kind: "shell" } | { kind: "tool"; name: string; files: boolean };

/** The prompt's block for a session's commands, led by what they are and where they run. */
export function appCommandsNote(
  held: readonly HeldAppTool[],
  carrier: AppCommandsCarrier = { kind: "shell" },
): string | undefined {
  const lines = appCommandLines(held, carrier.kind === "shell" || carrier.files);
  if (lines.length === 0) return undefined;
  // i18n-exempt: served to the crew in English
  return carrier.kind === "shell"
    ? [
        "The app's tools for this task are commands in your shell; each answers for this task alone:",
        ...lines,
        APP_COMMANDS_HELP_LINE,
        "Several of these commands may share one shell line joined by `;`, and each answers in turn.",
      ].join("\n")
    : [
        `The app's tools for this task are commands you run with your \`${carrier.name}\` tool, never a shell; each answers for this task alone:`,
        ...lines,
        APP_COMMANDS_HELP_LINE,
        `Several of these commands may share one \`${carrier.name}\` line joined by \`;\`, and each answers in turn.`,
      ].join("\n");
}

/**
 * The tokens `held` tools take as a provider is sent them: each one's name,
 * description and schema, at the app's own four characters a token
 * (`estimateTokens`), which counts a schema's dense JSON as fewer tokens than
 * a provider does.
 */
export function appToolTextTokens(held: readonly HeldAppTool[]): number {
  return held.reduce(
    (sum, tool) =>
      sum +
      estimateTokens(
        JSON.stringify({
          name: tool.name,
          description: tool.description,
          input_schema: tool.parameters,
        }),
      ),
    0,
  );
}

/**
 * The tokens a session is spared by holding `held` as commands: each tool's
 * text (`appToolTextTokens`), less the command lines served in their place.
 * Automatic's summary point comes sooner by it, so a conversation is summarized
 * after the same work as when the schemas filled its context. Undercounting the
 * schemas keeps the point from falling too low.
 */
export function unservedToolTokens(held: readonly HeldAppTool[], note: string | undefined): number {
  return Math.max(0, appToolTextTokens(held) - (note ? estimateTokens(note) : 0));
}
