import {
  APP_AXI_COMMAND,
  APP_TOOL_COMMANDS,
  type AppToolCommandDef,
  type AppToolTable,
  type AppToolVerbDef,
  appCommandForTool,
  appToolTable,
  CARD_AXI_COMMAND,
  KNOWLEDGE_AXI_COMMAND,
  TASK_AXI_COMMAND,
} from "./appToolRegistry.ts";

/**
 * The first mate's commands (docs/axi-commands.md, "The first mate's
 * commands"): its typed tools as verbs of six commands, which its one
 * command tool runs (`seatCommands.ts`). A tool a crewmate holds too keeps
 * the crew's command and verb, so one name means one thing in both seats;
 * the rest join the command whose noun they act on. `read_more` stays a
 * tool: it reads on in the command tool's own answer.
 */

export const CREW_AXI_COMMAND = "infinitary-crew-axi";
export const PROJECT_AXI_COMMAND = "infinitary-project-axi";

/**
 * A verb's tool, alone or with the optional fields its call template shows
 * (`AppToolVerbDef`'s `shows` and `showsWhenNeeded`, where `shape.review_of` names a JSON
 * object's own field) and the field rules under it (`rulesUnder`): field names and a rule's
 * opening words, never words of its own.
 */
type SeatVerb =
  | string
  | {
      readonly tool: string;
      readonly shows?: readonly string[];
      readonly showsWhenNeeded?: readonly string[];
      readonly rulesUnder?: readonly SeatRule[];
    };

/**
 * A rule under a seat verb's template names its field: the seat's line already carries the tool's
 * whole description, so a rule from it, as the crew's emit names, would be said twice.
 */
type SeatRule = { readonly field: string; readonly opens: string };

type SeatVerbTool<S> = S extends string ? S : S extends { readonly tool: infer T } ? T : never;

/**
 * A verb as both seats' template code reads it. A verb a crewmate holds too, the same command,
 * verb and tool, shows what the crew's template shows as well as the seat's own, so a choice made
 * for the crew's template is made once. Its rules are the seat's own (`SeatRule`).
 */
function seatVerb<T extends string>(command: string, verb: string, given: SeatVerb) {
  const own = typeof given === "string" ? { tool: given } : given;
  const crew: AppToolVerbDef | undefined = (
    APP_TOOL_COMMANDS.find((def) => def.command === command)?.verbs as
      | readonly AppToolVerbDef[]
      | undefined
  )?.find((entry) => entry.verb === verb && entry.tool === own.tool);
  const shows = [...new Set([...(crew?.shows ?? []), ...(own.shows ?? [])])];
  const showsWhenNeeded = [
    ...new Set([...(crew?.showsWhenNeeded ?? []), ...(own.showsWhenNeeded ?? [])]),
  ].filter((field) => !shows.includes(field));
  const rulesUnder = own.rulesUnder ?? [];
  return {
    verb,
    tool: own.tool as T,
    does: verb,
    ...(shows.length > 0 ? { shows } : {}),
    ...(showsWhenNeeded.length > 0 ? { showsWhenNeeded } : {}),
    ...(rulesUnder.length > 0 ? { rulesUnder } : {}),
  };
}

/**
 * A command and the tool each of its verbs runs. A verb has no words of its
 * own: what a tool is for, and when and how to call it, is said once, in the
 * tool's own description and fields, which the prompt's list and the command's
 * help both serve (`seatCommands.ts`).
 */
function seatCommand<const V extends Readonly<Record<string, SeatVerb>>>(
  command: string,
  verbs: V,
) {
  const names = Object.keys(verbs);
  return {
    command,
    // i18n-exempt: served to the first mate in English
    description: `Verbs: ${names.join(", ")}.`,
    verbs: names.map((verb) =>
      seatVerb<SeatVerbTool<V[keyof V]>>(command, verb, verbs[verb] as SeatVerb),
    ),
  } as const satisfies AppToolCommandDef;
}

/**
 * The first mate's own template choices are the optional fields most of its calls sent in a round
 * of its evaluations at commands, where each first call followed a whole help read: shown when
 * nearly every call sent it, in brackets when a call sends it only as it applies. Its rules under
 * a template are the field rules whose absence its calls were refused for once that read was gone:
 * an action without an id, a title or short title past its limit, a free constraint with no text
 * and queued work with no blocked_by. Update shows the title that makes an unstarted task an
 * approved plan's piece: shown only its start fields, a first mate filed a new first piece beside
 * the plan's waiting build where, after update's help, it retitled that build. Shown its start
 * policy too, it queued the build with --start-now and no blocked_by, which is refused. Emit
 * shows the title, which only a reply alone leaves out, so a card's first call writes it as it did
 * while the field was required.
 */
// i18n-exempt: a description's opening words that find its rule, never shown to a person
const TITLE_RULES: readonly SeatRule[] = [
  { field: "title", opens: "Sentence-case title saying" },
  { field: "short_title", opens: "Its name in at most" },
];
// i18n-exempt: a description's opening words that find its rule, never shown to a person
const BRIEF_RULES: readonly SeatRule[] = [
  ...TITLE_RULES,
  { field: "constraints", opens: "text: Required when kind is free" },
];
const BLOCKED_BY_RULE: SeatRule = { field: "blocked_by", opens: "Required for when-ready" };

/**
 * A work call's source fields, which the host refuses a call without when its turn read several
 * sources: on a day of the first mate on commands, 30 of 106 refusals were origin or ask_id left
 * out. Their rule stays in the first mate's core and in the refusal that states it
 * (`withAskAttribution`).
 */
const SOURCE_FIELDS = ["origin", "ask_id"] as const;

export const SEAT_COMMANDS = [
  seatCommand(CARD_AXI_COMMAND, {
    emit: {
      tool: "emit_card",
      shows: ["title", "body", "id"],
      showsWhenNeeded: [
        "reply",
        "answering",
        "answers_message",
        "signs_off",
        "task_id",
        "related",
        "ask_id",
      ],
      // i18n-exempt: a description's opening words that find its rule, never shown to a person
      rulesUnder: [{ field: "actions", opens: "Action buttons: id" }],
    },
    close: "close_card",
    "flag-duplicate": "flag_duplicate",
  }),
  seatCommand(CREW_AXI_COMMAND, {
    spawn: {
      tool: "spawn_crewmate",
      shows: ["short_title", "constraints", "shape.runs_on_ask", "shape.review_of"],
      showsWhenNeeded: ["user_words", "repo_id", "personal_ui", ...SOURCE_FIELDS],
      rulesUnder: BRIEF_RULES,
    },
    steer: { tool: "steer_crewmate", showsWhenNeeded: SOURCE_FIELDS },
    interrupt: "interrupt_crewmate",
    status: { tool: "crew_status", showsWhenNeeded: ["task_id"] },
    log: "supervision_log",
    "flag-missed": "flag_missed_escalation",
  }),
  seatCommand(TASK_AXI_COMMAND, {
    tasks: "tasks",
    create: {
      tool: "create_task",
      shows: ["short_title", "start_policy"],
      showsWhenNeeded: [
        "user_words",
        "repo_id",
        "parent",
        "basis",
        "kind",
        "blocked_by",
        "constraints",
        "captain_stop",
        ...SOURCE_FIELDS,
      ],
      rulesUnder: [...BRIEF_RULES, BLOCKED_BY_RULE],
    },
    update: {
      tool: "update_task",
      showsWhenNeeded: [
        "start_now",
        "start_plan",
        "title",
        "short_title",
        "project",
        "repository",
        ...SOURCE_FIELDS,
      ],
      rulesUnder: TITLE_RULES,
    },
    link: "link_tasks",
    move: "move_task",
    settle: {
      tool: "settle_task",
      shows: ["why"],
      showsWhenNeeded: ["closing_sentence", ...SOURCE_FIELDS],
    },
    "open-work": { tool: "open_work", showsWhenNeeded: ["index"] },
    "let-wait": "let_wait",
    sql: { tool: "sql", showsWhenNeeded: ["param"] },
  }),
  seatCommand(KNOWLEDGE_AXI_COMMAND, {
    search: "knowledge",
    record: "record_knowledge",
  }),
  seatCommand(APP_AXI_COMMAND, {
    state: "app_state",
    change: "app_change",
    personalize: "personalize",
    "install-plugin": { tool: "install_plugin", shows: ["from"] },
    locate: "locate_project",
    schedule: "schedule_prompt",
    "cancel-schedule": "cancel_schedule",
    integrations: "integrations",
    "use-integration": "use_integration",
    "ask-secret": "ask_secret",
    "give-secret": "give_secret",
    "say-on-call": "say_on_call",
    correction: "correction_case",
  }),
  // Reads of a project's folder (`projectReadTools.ts`).
  seatCommand(PROJECT_AXI_COMMAND, {
    read: "read_project_file",
    search: { tool: "search_project", showsWhenNeeded: ["text", "names", "under"] },
  }),
] as const;

export type SeatToolName = (typeof SEAT_COMMANDS)[number]["verbs"][number]["tool"];

export const SEAT_COMMAND_TABLE: AppToolTable = {
  ...appToolTable(SEAT_COMMANDS, false),
  optionHelp: true,
};

export const SEAT_TOOL_NAMES: readonly SeatToolName[] = SEAT_COMMANDS.flatMap((entry) =>
  entry.verbs.map(({ tool }) => tool),
);

/** The seat tool a command and its verb run; `undefined` for words that are no seat command. */
export function seatToolOf(words: string): SeatToolName | undefined {
  return SEAT_TOOL_NAMES.find((tool) => seatCommandWords(tool) === words);
}

/** A seat tool as its command writes it, or `undefined` for a tool the seat lacks. */
export function seatCommandWords(tool: string): string | undefined {
  const entry = appCommandForTool(tool, SEAT_COMMAND_TABLE);
  return entry && `${entry.command} ${entry.verb}`;
}
