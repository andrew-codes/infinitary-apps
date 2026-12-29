import { randomUUID } from "node:crypto";
import { AxiError } from "axi-sdk-js";
import { Type } from "typebox";
import { pageToolAnswers } from "../session/answerPages";
import { COMMAND_WAIT_MS, isStillRunning } from "../session/stillRunning";
import { validateToolArgs } from "../session/toolArgs";
import { type BoundTool, boundTool, type ToolOutput } from "../session/tools";
import { answerAppToolOp } from "./appToolCalls";
import {
  appToolAxi,
  type BridgeToolSpec,
  childRule,
  type JsonSchema,
  parseAppToolParams,
  ruleFlag,
  type TemplateDrop,
  verbCallTemplate,
} from "./appToolCommands";
import { type AppToolVerbDef, appToolCommandSpec } from "./appToolRegistry";
import { inSeatCommands } from "./appToolWords";
import {
  commandHelpAnswer,
  parseAxiArguments,
  quoteArgument,
  toolHelpAnswer,
  unknownCommandAnswer,
} from "./cli";
import { NotPlainCommand, type PlainCommand, shellCommands } from "./commandLine";
import { APP_COMMAND_TOOL_NAME } from "./names";
import { SEAT_COMMAND_TABLE, SEAT_COMMANDS, seatCommandWords } from "./seatRegistry";
import { APP_COMMANDS_HELP_LINE, ruleSentence } from "./servedAppCommands";

/**
 * The first mate's one command tool (docs/axi-commands.md, "The first mate's
 * commands"). The first mate has no shell and gets none: this reads a line of
 * the app's own commands, and each verb runs the typed tool it names through
 * the bridge the crew's commands use - the same flags, help, argument check
 * and dispatch - so every check and consent stays in the tool. A line is read
 * whole before any of it runs: one that is not all plain, known and well
 * formed has no effect.
 */

export const SEAT_COMMAND_TOOL_NAME = APP_COMMAND_TOOL_NAME;

/** What one command of a line did, kept on the answer's `details.commands`. */
export type SeatCommandStep = {
  /** `malformed`: the command the bridge could not read, which kept its whole line from running. */
  kind: "call" | "help" | "malformed";
  command: string;
  verb?: string;
  /** The typed tool the verb ran, and what it was handed. */
  tool?: string;
  params?: Record<string, unknown>;
  refused?: boolean;
};

/** A line that ran nothing, whose `steps` name the command at fault, or whose every command was refused by its tool. */
export class SeatCommandRefusal extends Error {
  constructor(
    message: string,
    readonly steps: readonly SeatCommandStep[] = [],
    options?: ErrorOptions,
  ) {
    super(message, options);
  }
}

/** Hears each typed tool a line runs, so a turn's record names tools and not this one's name. */
export type SeatToolHeard = (event: {
  type: "start" | "end";
  id: string;
  tool: string;
  isError?: boolean;
}) => void;

type Planned =
  | { kind: "help"; command: string; verb?: string; text: string }
  | {
      kind: "call";
      command: string;
      verb: string;
      tool: BoundTool;
      params: Record<string, unknown>;
    };

/** "As create_task's short_title.", "As spawn_crewmate's shape.basis.": one field's rule, kept on another's. */
const FIELD_REFERENCE =
  /^(?<label>[a-z_]+: )?As (?<tool>[a-z_]+)(?:'s |\.| )(?<path>[a-z_]+(?:\.[a-z_]+)*)(?<rest>.*)$/gm;

/** The rule of the field at `path` of `tool`: its own description, or its line in its group's. */
function fieldRule(tool: DescribedTool | undefined, path: string): string | undefined {
  type Described = { description?: string; properties?: Record<string, Described> };
  const names = path.split(".");
  let group = tool?.parameters as Described | undefined;
  for (const key of names.slice(0, -1)) group = group?.properties?.[key];
  return childRule(group, names.at(-1) ?? "");
}

/**
 * A description with the rules it points at written out. Typed tools sit in
 * one list, so one may point at another's field; a command's help is read
 * alone, where a pointer hides the rule.
 */
function wholeRules(
  description: string,
  held: ReadonlyMap<string, DescribedTool>,
  seen: readonly string[] = [],
): string {
  return description.replace(FIELD_REFERENCE, (line: string, ...match) => {
    const { label = "", tool, path, rest } = match.at(-1) as Record<string, string>;
    const at = `${tool}.${path}`;
    const found = seen.includes(at) ? undefined : fieldRule(held.get(tool ?? ""), path ?? "");
    if (!found) return line;
    const rule = wholeRules(found, held, [...seen, at]);
    // i18n-exempt: served to the first mate in English
    return rest === "." ? `${label}${rule}` : `${line} That field: ${rule}`;
  });
}

type DescribedTool = Pick<BoundTool, "name" | "description" | "parameters">;

/**
 * Words a command's help adds to its tool's description. The first mate reads
 * the close command's help at the moment it would close, and without this
 * sentence it closes a finished answer's task while its note is still up.
 */
// i18n-exempt: served to the first mate in English
const COMMAND_ONLY_WORDS: Readonly<Record<string, string>> = {
  settle_task: "While a task's note is still on the captain's screen, leave the task open.",
};

/** A tool's description as its command gives it, in the list and in its help alike. */
function seatDescription(tool: Pick<BoundTool, "name" | "description">): string {
  const described = inSeatCommands(tool.description);
  const added = Object.hasOwn(COMMAND_ONLY_WORDS, tool.name)
    ? COMMAND_ONLY_WORDS[tool.name]
    : undefined;
  return added ? `${described} ${added}` : described;
}

/**
 * A tool's description and every description inside its parameters, naming
 * commands and, for a field that points at another tool's in `held`, whole.
 */
export function seatToolSpec(tool: DescribedTool, held: ReadonlyMap<string, DescribedTool>) {
  const reworded = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(reworded);
    if (value === null || typeof value !== "object") return value;
    return Object.fromEntries(
      Object.entries(value).map(([key, child]) => [
        key,
        key === "description" && typeof child === "string"
          ? inSeatCommands(wholeRules(child, held))
          : reworded(child),
      ]),
    );
  };
  return {
    name: tool.name,
    description: seatDescription(tool),
    parameters: reworded(tool.parameters) as JsonSchema,
  } satisfies BridgeToolSpec;
}

/**
 * The refusal of a line whose quote opened at `opened` never closes. Most such lines put an
 * apostrophe inside single-quoted text, which ends that text early and leaves a later quote opening
 * text of its own, so the refusal names that apostrophe, at `apostrophe`, when the line had one.
 */
function unclosedQuote(line: string, opened: number, apostrophe: number | undefined): string {
  const around = (at: number) => {
    const from = Math.max(0, at - 30);
    const text = `${from > 0 ? "…" : ""}${line.slice(from, at + 30)}${at + 30 < line.length ? "…" : ""}`;
    return text.replaceAll("\n", " ");
  };
  const word =
    apostrophe === undefined
      ? undefined
      : `${/[A-Za-z]+$/.exec(line.slice(0, apostrophe))?.[0] ?? ""}'${/^[A-Za-z]+/.exec(line.slice(apostrophe + 1))?.[0] ?? ""}`;
  // i18n-exempt: served to the first mate in English
  return [
    `This line has an unterminated quote, so nothing ran: the ${line.charAt(opened)} at character ${opened + 1} opens text that never closes, in ${around(opened)}`,
    ...(word && apostrophe !== undefined
      ? [
          `Single-quoted text ends at the next ', so the apostrophe in ${word} ended it early, in ${around(apostrophe)}`,
        ]
      : []),
    `Put text that holds ' in double quotes, "like ${word ?? "this one's"}", escaping any " $ \` or \\ in it with \\, or as "$(cat <<'EOF'\n...\nEOF\n)" with EOF alone on its line.`,
  ].join("\n");
}

/** The line's commands, each checked whole; throws when any could not run, before any does. */
function planLine(tools: ReadonlyMap<string, BoundTool>, line: string) {
  let commands: PlainCommand[];
  try {
    commands = shellCommands(line);
  } catch (error) {
    if (!(error instanceof NotPlainCommand)) throw error;
    if (error.opened !== undefined)
      throw new SeatCommandRefusal(unclosedQuote(line, error.opened, error.apostrophe));
    // i18n-exempt: served to the first mate in English
    throw new SeatCommandRefusal(
      `This line has ${error.message}, so nothing ran. It takes only your app commands, joined by ; or &&, with long text in single quotes or as "$(cat <<'EOF' ... EOF)".`,
    );
  }
  if (commands.length === 0)
    // i18n-exempt: served to the first mate in English
    throw new SeatCommandRefusal("The line is empty, so nothing ran.");
  return commands.map((command) => {
    try {
      return { ...(command.after ? { after: command.after } : {}), ...planned(tools, command) };
    } catch (error) {
      const help = error instanceof AxiError ? error.suggestions : [];
      const lines = [error instanceof Error ? error.message : String(error), ...help];
      // i18n-exempt: served to the first mate in English
      if (commands.length > 1) lines.push("Nothing on this line ran.");
      const [named = "", verb] = command.words;
      const unread: SeatCommandStep[] = appToolCommandSpec(named, SEAT_COMMAND_TABLE)
        ? [{ kind: "malformed", command: named, ...(verb ? { verb } : {}) }]
        : [];
      throw new SeatCommandRefusal(lines.join("\n").trimEnd(), unread, { cause: error });
    }
  });
}

function planned(tools: ReadonlyMap<string, BoundTool>, { words }: PlainCommand): Planned {
  const [name = "", verb, ...argv] = words;
  const def = appToolCommandSpec(name, SEAT_COMMAND_TABLE);
  if (!def) {
    const named = seatCommandWords(name);
    // i18n-exempt: served to the first mate in English
    throw new Error(
      named
        ? `${name} is now \`${named}\`.`
        : `${quoteArgument(name)} is not one of your commands: ${SEAT_COMMANDS.map((entry) => entry.command).join(", ")}.`,
    );
  }
  const held = def.verbs.flatMap((entry) => tools.get(entry.tool) ?? []);
  const cli = appToolAxi(
    def.command,
    held.map((tool) => seatToolSpec(tool, tools)),
    "",
    // Help and parsing connect to nothing, and a call goes straight to its tool below.
    () => Promise.reject(new Error("The first mate's commands open no channel")),
    "",
    SEAT_COMMAND_TABLE,
  );
  const flags = words.slice(1, words.includes("--") ? words.indexOf("--") : undefined);
  if (verb === undefined || verb === "--help")
    return { kind: "help", command: def.command, text: toolHelpAnswer(cli) };
  const spec = Object.hasOwn(cli.commands, verb) ? cli.commands[verb] : undefined;
  const entry = def.verbs.find((candidate) => candidate.verb === verb);
  const tool = entry && tools.get(entry.tool);
  if (!spec || !tool) throw new Error(unknownCommandAnswer(cli, verb));
  if (flags.includes("--help"))
    return {
      kind: "help",
      command: def.command,
      verb,
      text: commandHelpAnswer(cli, verb, flags.includes("--full"), flags.slice(1)) ?? "",
    };
  const params = parseAppToolParams(
    def.command,
    verb,
    seatToolSpec(tool, tools),
    parseAxiArguments(argv, spec.flags, spec.flagHelp, spec.parse),
    "",
    SEAT_COMMAND_TABLE.files,
  );
  const checked = validateToolArgs(tool, params);
  if (!checked.ok)
    throw new AxiError(checked.message, "VALIDATION_ERROR", [...(spec.parse?.refusalHelp ?? [])]);
  return { kind: "call", command: def.command, verb, tool, params };
}

async function runCall(
  step: Extract<Planned, { kind: "call" }>,
  signal: AbortSignal | undefined,
  heard: SeatToolHeard | undefined,
): Promise<{ output: ToolOutput; refusal?: unknown }> {
  const id = randomUUID();
  let output: ToolOutput | undefined;
  let refusal: unknown;
  const tool: BoundTool = {
    ...step.tool,
    run: async (params) => {
      try {
        output = await step.tool.run(params, signal);
        return output;
      } catch (error) {
        refusal = error;
        throw error;
      }
    },
  };
  heard?.({ type: "start", id, tool: tool.name });
  const answer = await answerAppToolOp(
    { appTools: [tool] },
    step.command,
    "app.call",
    { tool: tool.name, params: step.params },
    SEAT_COMMAND_TABLE,
  );
  const refused = answer.refused !== undefined;
  heard?.({ type: "end", id, tool: tool.name, isError: refused });
  return {
    // The tool's own answer, pictures and record included: the model has no shell to shape it for.
    output: output ?? { text: answer.text ?? "" },
    ...(refused ? { refusal: refusal ?? new Error(answer.text) } : {}),
  };
}

async function runLine(
  tools: ReadonlyMap<string, BoundTool>,
  line: string,
  signal: AbortSignal | undefined,
  heard: SeatToolHeard | undefined,
): Promise<ToolOutput> {
  const plan = planLine(tools, line);
  const steps: SeatCommandStep[] = [];
  const answers: { name: string; output: ToolOutput; refusal?: unknown }[] = [];
  let failed = false;
  let stopped = false;
  let skipped = 0;
  const startedAt = Date.now();
  for (const step of plan) {
    // Later commands may need the answer not here yet, and a line of slow ones would hold the turn.
    stopped = answers.some(({ output }) => isStillRunning(output));
    stopped ||= Date.now() - startedAt >= COMMAND_WAIT_MS;
    if (stopped) break;
    if (step.after === "&&" && failed) {
      skipped += 1;
      continue;
    }
    signal?.throwIfAborted();
    const name = [step.command, step.verb].filter(Boolean).join(" ");
    const base = { command: step.command, ...(step.verb ? { verb: step.verb } : {}) };
    if (step.kind === "help") {
      steps.push({ kind: "help", ...base });
      answers.push({ name, output: { text: step.text } });
      failed = false;
      continue;
    }
    const ran = await runCall(step, signal, heard);
    failed = ran.refusal !== undefined;
    steps.push({
      kind: "call",
      ...base,
      tool: step.tool.name,
      params: step.params,
      ...(failed ? { refused: true } : {}),
    });
    answers.push({ name, ...ran });
  }
  const text =
    plan.length === 1
      ? (answers[0]?.output.text ?? "")
      : [
          ...answers.map(
            ({ name, output, refusal }) =>
              // i18n-exempt: served to the first mate in English
              `[${name}${refusal === undefined ? "" : ", refused"}]\n${output.text}`,
          ),
          // i18n-exempt: served to the first mate in English
          ...(stopped
            ? [
                // i18n-exempt: served to the first mate in English
                `Not run, since this line has taken long enough: ${plan
                  .slice(steps.length + skipped)
                  .map((step) => [step.command, step.verb].filter(Boolean).join(" "))
                  .join(", ")}. Run each again once what it needs has answered.`,
              ]
            : []),
          // i18n-exempt: served to the first mate in English
          ...(skipped > 0 ? [`${skipped} did not run: && waits on the one before.`] : []),
        ].join("\n\n");
  // A runtime marks a thrown answer as an error, as it did when the tool itself threw.
  if (answers.every((answer) => answer.refusal !== undefined))
    throw new SeatCommandRefusal(text, steps, { cause: answers[0]?.refusal });
  const images = answers.flatMap((answer) => answer.output.images ?? []);
  return {
    text,
    ...(images.length > 0 ? { images } : {}),
    details: { ...(plan.length === 1 ? answers[0]?.output.details : {}), commands: steps },
  };
}

/**
 * The command tool over the first mate's typed `tools`; `heard` hears each one
 * a line runs. It reaches only the tools a command names.
 */
export function seatCommandTool(tools: readonly BoundTool[], heard?: SeatToolHeard): BoundTool {
  const held = new Map(tools.map((tool) => [tool.name, tool]));
  return boundTool({
    name: SEAT_COMMAND_TOOL_NAME,
    // i18n-exempt: Pi's label for its own transcript, never shown in the app
    label: "App command",
    // i18n-exempt: served to the first mate in English
    description:
      "Run the app commands your instructions list: one, or several joined by ; or &&. It is no shell: it runs no other program and has no files, pipes or variables. Put text in single quotes, and text that holds them in \"$(cat <<'EOF' ... EOF)\".",
    parameters: Type.Object({ command: Type.String() }),
    run: ({ command }, signal) => runLine(held, command, signal, heard),
  }) as unknown as BoundTool;
}

/** What the first mate is served. */
export type SeatServing = {
  /** The command tool, its answers paged as the client needs, and `read_more`. */
  tools: readonly BoundTool[];
  /** The typed tools the commands run: a reworded one starts a Claude conversation over. */
  commands: readonly BoundTool[];
};

/**
 * Serves the first mate's `tools`, unpaged, as the command tool.
 */
export function seatServing(
  tools: readonly BoundTool[],
  answerWhole: number | undefined,
  heard?: SeatToolHeard,
): SeatServing {
  const commands = tools.filter((tool) => seatCommandWords(tool.name) !== undefined);
  const paged: readonly BoundTool[] = pageToolAnswers(
    [seatCommandTool(commands, heard)],
    answerWhole,
  );
  return { tools: paged, commands };
}

/**
 * The prompt's list of the commands over the held `tools`: each tool's own
 * name, which a saved direction or an older message may still use, the call
 * template of the command that runs it, from the crew's template code over the
 * tool's spec as its help reads it (`verbCallTemplate`, `seatToolSpec`), and
 * the tool's own description, whole and as its help gives it, and under it
 * each field rule its verb names, its flag and then its sentence (`rulesUnder`,
 * `ruleFlag`, `ruleSentence`).
 * A first mate decides whether to call from the same words a typed tool shows
 * it, so nothing here is written a second time, and only `COMMAND_ONLY_WORDS` is
 * written for commands alone; the words around the list say only how a
 * command is run, the template line in the crew's words.
 */
export function seatCommandsNote(tools: readonly BoundTool[], dropped?: TemplateDrop[]): string {
  // Only a call that collects drops has to walk the templates again.
  if (dropped) return writeCommandsNote(tools, dropped);
  const written = notes.get(tools) ?? writeCommandsNote(tools);
  notes.set(tools, written);
  return written;
}

/**
 * Opening a seat reads the note of its one tool list four times (its stamp
 * before and in the spec, its prompt and its summary point), and writing it
 * walks every verb's schema. A list is never changed once served, so its note
 * is written once and goes with it.
 */
const notes = new WeakMap<readonly BoundTool[], string>();

function writeCommandsNote(tools: readonly BoundTool[], dropped?: TemplateDrop[]): string {
  const held = new Map(tools.map((tool) => [tool.name, tool]));
  const lines = SEAT_COMMAND_TABLE.commands.flatMap((def) =>
    def.verbs.flatMap((entry: AppToolVerbDef) => {
      const tool = held.get(entry.tool);
      if (!tool) return [];
      const spec = seatToolSpec(tool, held);
      const template = verbCallTemplate(
        def.command,
        entry.verb,
        spec.parameters,
        entry.shows,
        entry.showsWhenNeeded,
        SEAT_COMMAND_TABLE.files,
        dropped,
      );
      // A rule line opens with its flag: "Required for when-ready" alone under create did not
      // say it was blocked_by's, and queued pieces came without it.
      const rules = (entry.rulesUnder ?? []).flatMap((rule) => {
        const sentence = ruleSentence(spec, rule);
        if (!sentence) return [];
        const flag = rule.field
          ? ruleFlag(spec.parameters, rule.field, SEAT_COMMAND_TABLE.files)
          : undefined;
        return [flag ? `${flag}: ${sentence}` : sentence];
      });
      return [
        `- ${entry.tool}: \`${template}\` - ${seatDescription(tool)}`,
        ...rules.map((rule) => `  ${rule}`),
      ];
    }),
  );
  // i18n-exempt: served to the first mate in English
  return [
    `Your tools are commands, run through ${SEAT_COMMAND_TOOL_NAME}. Each line gives a tool's name, which older words may still use, the call template of the command that runs it, and the tool's own description; a line under it gives a flag's rule a first call needs:`,
    ...lines,
    `An answer or message that gives a next call as a tool and its args means that tool's command with --input '<args>'.`,
    APP_COMMANDS_HELP_LINE,
    "Join reads, or calls that need nothing from each other's answers, with `;` in one line.",
  ].join("\n");
}
