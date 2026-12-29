import { ownTaskCommand } from "./names.ts";

/**
 * The task commands that carry the crew's app tools: six bridge 22 crewmate
 * app tools onto the task channel (INF-9584 part 1, `command-bridge`), and
 * `infinitary-app-axi` holds an unsafe data reader's own three (`integrations`,
 * `use_integration`, `web_read`), which only its command tool runs, in the
 * app's own process: a reader has no shell and no channel grant
 * (docs/agents-reach.md, "An unsafe data reader").
 *
 * This module is the single source of truth for command names, verb-to-tool
 * mappings, and shell-command recognition (used by AxiChannel, axiProcess,
 * tool repetition, and the transcript view).
 */

export const TASK_AXI_COMMAND = "infinitary-task-axi";
export const CARD_AXI_COMMAND = "infinitary-card-axi";
export const CHANGE_AXI_COMMAND = "infinitary-change-axi";
export const FORGE_AXI_COMMAND = "infinitary-forge-axi";
export const KNOWLEDGE_AXI_COMMAND = "infinitary-knowledge-axi";
export const PANEL_AXI_COMMAND = "infinitary-panel-axi";
/** The first mate's command for the same tools under the same names (`seatRegistry.ts`). */
export const APP_AXI_COMMAND = "infinitary-app-axi";

/**
 * A rule under a call template: the sentence of the tool's description, or of `field`'s, that
 * opens with these words. `whole` takes everything from there on, for a rule its sentences make
 * only together, such as a test with its cases.
 */
export type AppToolRule = {
  readonly field?: string;
  readonly opens: string;
  readonly whole?: true;
};

export type AppToolVerbDef = {
  readonly verb: string;
  readonly tool: string;
  /** What the verb does, as a clause of its command's description when a seat holds only some verbs. */
  readonly does: string;
  /**
   * Optional fields the verb's call template shows beside its required ones: a field most first
   * calls need, which a session copying the template would otherwise send only after a help read.
   */
  readonly shows?: readonly string[];
  /**
   * Optional fields its call template shows in brackets, passed only when they apply: a field a
   * session otherwise sent with no value, though it takes one.
   */
  readonly showsWhenNeeded?: readonly string[];
  /**
   * Its tool's description sits whole under its call template in the prompt, because it says when
   * to call the verb, which a template cannot show and a help read comes too late to tell.
   */
  readonly describedWhole?: true;
  /**
   * The prompt's own sentences name its whole command line, each beside the moment it is for, so
   * it has no call template there; its help is served as every verb's is.
   */
  readonly namedInPrompt?: true;
  /** Its answer is prose with quoted markup, printed as written: an encoded string would escape it. */
  readonly answersProse?: true;
  /**
   * Its tool's own rules that sit under its call template. Each keeps its one home in the tool;
   * this names it, and one the tool's version lacks is left out.
   */
  readonly rulesUnder?: readonly AppToolRule[];
};

export type AppToolCommandDef = {
  readonly command: string;
  readonly description: string;
  readonly verbs: readonly AppToolVerbDef[];
};

export const APP_TOOL_COMMANDS = [
  {
    command: TASK_AXI_COMMAND,
    // i18n-exempt: served to the crew in English
    description:
      "Report finished work, note timeline progress, file follow-ups, start programs, and query the task record.",
    // i18n-exempt: served to the crew in English
    verbs: [
      {
        verb: "report",
        tool: "report",
        does: "report finished work",
        shows: ["summary"],
        showsWhenNeeded: ["needs_firstmate", "check_back"],
      },
      {
        verb: "progress",
        tool: "note_progress",
        does: "note timeline progress",
        shows: ["plan"],
        describedWhole: true,
      },
      {
        verb: "followup",
        tool: "file_followup",
        does: "file follow-ups",
        shows: ["short_title"],
        showsWhenNeeded: ["priority"],
        rulesUnder: [
          // Nobody weeds repeats among normal filings, so the search is told before the first call.
          { opens: "Search " },
          // Its opening sentence alone names no case, so a crewmate reading it would file normal.
          { field: "priority", opens: "A follow-up is normal unless", whole: true },
        ],
      },
      { verb: "program", tool: "start_program", does: "start programs" },
      {
        verb: "tasks",
        tool: "tasks",
        does: "query the task record",
        shows: ["key"],
        showsWhenNeeded: ["field", "text", "limit"],
      },
      {
        verb: "conversation",
        tool: "conversation",
        does: "read the captain's conversation",
        shows: ["since"],
      },
      {
        verb: "sql",
        tool: "sql",
        does: "count with SQL",
      },
      {
        verb: "guide",
        tool: "guide",
        does: "open a guide",
        namedInPrompt: true,
        answersProse: true,
      },
    ],
  },
  {
    command: CARD_AXI_COMMAND,
    // i18n-exempt: served to the crew in English
    description:
      "Show cards to the captain, close your own cards, reply in card threads, and revise required actions.",
    // i18n-exempt: served to the crew in English
    verbs: [
      {
        verb: "emit",
        tool: "emit_card",
        does: "show cards to the captain",
        shows: ["id", "body_file"],
        showsWhenNeeded: ["asking", "actions"],
        rulesUnder: [
          { opens: "A decision gives 2 or 3 actions" },
          { field: "browser_handoff", opens: "A hand-off is a decision" },
        ],
      },
      { verb: "close", tool: "close_card", does: "close your own cards" },
      { verb: "reply", tool: "reply", does: "reply in card threads" },
      { verb: "revise-action", tool: "revise_required_action", does: "revise required actions" },
    ],
  },
  {
    command: CHANGE_AXI_COMMAND,
    // i18n-exempt: served to the crew in English
    description:
      "Prepare change stories, open pull or merge requests, check CI status, and show merge cards.",
    // i18n-exempt: served to the crew in English
    verbs: [
      { verb: "prepare", tool: "prepare_change", does: "prepare change stories" },
      {
        verb: "open",
        tool: "open_change",
        does: "open pull or merge requests",
        shows: ["presentation"],
      },
      {
        verb: "check",
        tool: "check_change",
        does: "check CI status",
        showsWhenNeeded: ["diagnosis"],
      },
      {
        verb: "merge-card",
        tool: "show_merge_card",
        does: "show merge cards",
      },
    ],
  },
  {
    command: FORGE_AXI_COMMAND,
    // i18n-exempt: served to the crew in English
    description:
      "Read and write where your project lives, inspect CI workflow runs and logs, and download CI artifacts.",
    // i18n-exempt: served to the crew in English
    verbs: [
      {
        verb: "read",
        tool: "github_read",
        does: "read where your project lives",
        shows: ["fields"],
      },
      {
        verb: "write",
        tool: "github_write",
        does: "write where your project lives",
        showsWhenNeeded: ["body", "allowance"],
      },
      {
        verb: "workflow",
        tool: "read_workflow",
        does: "inspect CI workflow runs and logs",
        showsWhenNeeded: ["jobId", "save", "limit"],
      },
      {
        verb: "artifact",
        tool: "download_artifact",
        does: "download CI artifacts",
        showsWhenNeeded: ["list"],
      },
    ],
  },
  {
    command: KNOWLEDGE_AXI_COMMAND,
    // i18n-exempt: served to the crew in English
    description: "Search and record user-owned knowledge concepts, findings, and saved sources.",
    // i18n-exempt: served to the crew in English
    verbs: [
      {
        verb: "search",
        tool: "knowledge",
        does: "search user-owned knowledge concepts, findings, and saved sources",
      },
      {
        verb: "record",
        tool: "record_knowledge",
        does: "record user-owned knowledge concepts, findings, and saved sources",
      },
    ],
  },
  {
    command: PANEL_AXI_COMMAND,
    // i18n-exempt: served to the crew in English
    description: "Lint, place, and capture live side panels in the personal workspace (home only).",
    // i18n-exempt: served to the crew in English
    verbs: [
      {
        verb: "lint",
        tool: "lint_panel",
        does: "lint live side panels in the personal workspace (home only)",
      },
      {
        verb: "place",
        tool: "place_panel",
        does: "place live side panels in the personal workspace (home only)",
      },
      {
        verb: "capture",
        tool: "capture_panel",
        does: "capture live side panels in the personal workspace (home only)",
      },
    ],
  },
  {
    command: APP_AXI_COMMAND,
    // i18n-exempt: served to the crew in English
    description:
      "List the captain's integrations and run their actions, and read public web pages (an unsafe data reader's own).",
    // Each tool's description sits whole: it says when to call and what not to do after.
    // i18n-exempt: served to the crew in English
    verbs: [
      {
        verb: "integrations",
        tool: "integrations",
        does: "list the captain's integrations",
        describedWhole: true,
      },
      {
        verb: "use-integration",
        tool: "use_integration",
        does: "run an integration's action",
        describedWhole: true,
      },
      { verb: "web-read", tool: "web_read", does: "read public web pages", describedWhole: true },
    ],
  },
] as const satisfies readonly AppToolCommandDef[];

export type BridgedAppToolName = (typeof APP_TOOL_COMMANDS)[number]["verbs"][number]["tool"];

/**
 * One kind of seat's commands, read both ways. The bridge takes the crew's
 * unless it is given the first mate's (`SEAT_COMMAND_TABLE`, seatRegistry.ts).
 */
export type AppToolTable = {
  readonly commands: readonly AppToolCommandDef[];
  readonly byCommand: ReadonlyMap<string, AppToolCommandDef>;
  readonly byTool: ReadonlyMap<string, { command: string; verb: string }>;
  /** Whether a flag may name a file: a seat with no file access is offered no such form. */
  readonly files: boolean;
  /** Its help calls may name one option and get that option's words alone: the first mate's only. */
  readonly optionHelp?: true;
};

export function appToolTable(commands: readonly AppToolCommandDef[], files: boolean): AppToolTable {
  return {
    commands,
    byCommand: new Map(commands.map((entry) => [entry.command, entry])),
    byTool: new Map(
      commands.flatMap((entry) =>
        entry.verbs.map(({ verb, tool }) => [tool, { command: entry.command, verb }] as const),
      ),
    ),
    files,
  };
}

export const CREW_COMMAND_TABLE: AppToolTable = appToolTable(APP_TOOL_COMMANDS, true);

const { byCommand: BY_COMMAND, byTool: BY_TOOL } = CREW_COMMAND_TABLE;
const BY_COMMAND_VERB = new Map<string, string>(
  [...BY_TOOL].map(([tool, { command, verb }]) => [`${command}:${verb}`, tool]),
);

/**
 * The command's description for a seat that holds `verbs`: the whole description when it holds
 * every verb, otherwise only what the held verbs do, so the line never offers a verb the seat's
 * command refuses as unknown.
 */
export function appCommandDescription(def: AppToolCommandDef, verbs: readonly string[]): string {
  const entries: readonly AppToolVerbDef[] = def.verbs;
  const described = entries.filter((entry) => !entry.namedInPrompt);
  const held = described.filter((entry) => verbs.includes(entry.verb));
  if (held.length === described.length) return def.description;
  const clauses = held.map((entry) => entry.does);
  // i18n-exempt: served to the crew in English
  const list =
    clauses.length <= 2
      ? clauses.join(" and ")
      : `${clauses.slice(0, -1).join(", ")}, and ${clauses.at(-1)}`;
  return `${list.charAt(0).toUpperCase()}${list.slice(1)}.`;
}

export function isAppToolCommand(name: string): boolean {
  return BY_COMMAND.has(ownTaskCommand(name));
}

export function appToolCommandSpec(
  command: string,
  table: AppToolTable = CREW_COMMAND_TABLE,
): AppToolCommandDef | undefined {
  return table.byCommand.get(ownTaskCommand(command));
}

export function appCommandForTool(
  toolName: string,
  table: AppToolTable = CREW_COMMAND_TABLE,
): { command: string; verb: string } | undefined {
  return table.byTool.get(toolName);
}

export function isBridgedAppTool(toolName: string): boolean {
  return BY_TOOL.has(toolName);
}

/**
 * Recognizes a shell command line that invokes one of the seven app-tool
 * commands, returning its normalized command name, verb (if present and known),
 * and underlying app tool name (if a known verb is present). Handles leading
 * directory paths, quotes, and Windows `.cmd` suffixes.
 */
export function bridgedToolFromShellCommand(
  commandLine: string,
): { command: string; verb?: string; tool?: string } | undefined {
  const trimmed = commandLine.trim();
  if (!trimmed) return undefined;
  const tokens = trimmed.split(/\s+/, 2);
  const rawFirst = (tokens[0] ?? "").replace(/^["']|["']$/g, "");
  const base = rawFirst.slice(Math.max(rawFirst.lastIndexOf("/"), rawFirst.lastIndexOf("\\")) + 1);
  const stripped = base.toLowerCase().endsWith(".cmd") ? base.slice(0, -4) : base;
  const command = ownTaskCommand(stripped);
  if (!BY_COMMAND.has(command)) return undefined;
  const rawSecond = tokens[1]?.replace(/^["']|["']$/g, "");
  if (rawSecond && /^[a-z][a-z-]*$/.test(rawSecond)) {
    const tool = BY_COMMAND_VERB.get(`${command}:${rawSecond}`);
    if (tool) return { command, verb: rawSecond, tool };
  }
  return { command };
}
