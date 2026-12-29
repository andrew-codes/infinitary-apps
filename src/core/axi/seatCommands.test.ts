import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { decode } from "@toon-format/toon";
import { describe, expect, it, vi } from "vitest";
import { firstmateTools as typedTools } from "../../../tests/helpers/firstmateTools";
import {
  bashQuote,
  generateForSchema,
  mulberry32,
  pick,
  serializeAppToolCall,
} from "../../../tests/helpers/generatedCalls";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { dropLine, SEAT_TEMPLATES_FILE, seatTemplates } from "../../../tests/helpers/seatTemplates";
import { createProjectReadTools } from "../pi/projectReadTools";
import { createFirstmateSqlTool } from "../pi/sqlTool";
import { CARD_PARAMS } from "../prompts/cardContract";
import { COMMAND_WAIT_MS, STILL_RUNNING_DETAILS } from "../session/stillRunning";
import { toolValidationSchema, validateToolArgs } from "../session/toolArgs";
import type { BoundTool } from "../session/tools";
import { fieldToFlag, fieldToKebab, type JsonSchema } from "./appToolCommands";
import type { AppToolVerbDef } from "./appToolRegistry";
import {
  SeatCommandRefusal,
  type SeatCommandStep,
  seatCommandsNote,
  seatCommandTool,
  seatServing,
  seatToolSpec,
} from "./seatCommands";
import { SEAT_COMMANDS } from "./seatRegistry";
import { APP_COMMANDS_HELP_LINE } from "./servedAppCommands";

// Intent: INF-10069's approved plan, part `firstmate-commands`: the first mate's tools become a few
// commands behind one tool, "nobody should notice", and "every call still runs the tool's own code,
// argument checks and consent". Its rules, each checked across cases on the real code:
// - every tool the first mate holds has one command, and only read_more stays a tool;
// - a call written as a command line runs the same tool with the same arguments;
// - a line with any part that is no plain, known and well-formed command runs nothing, and no
//   command reads a file.

vi.setConfig({ testTimeout: 60_000 });

/**
 * Every tool a first mate on commands holds: its typed tools, and the reads of a project's folder
 * and the record query, which it holds only on commands (`projectReadTools.ts`, `sqlTool.ts`).
 */
async function firstmateTools(): Promise<BoundTool[]> {
  const sql = createFirstmateSqlTool({
    query: async () => ({ columns: ["n"], rows: [{ n: 1 }], truncated: false, elapsedMs: 1 }),
  });
  return [...(await typedTools()), ...createProjectReadTools(() => undefined), sql];
}

type Ran = { tool: string; params: unknown };

/** The command tool over the first mate's real tools, each recording its call in place of its work. */
async function recording(refuses: (tool: string) => boolean = () => false) {
  const ran: Ran[] = [];
  const held = await firstmateTools();
  const tools = held.map(
    (tool): BoundTool => ({
      ...tool,
      run: async (params) => {
        ran.push({ tool: tool.name, params });
        if (refuses(tool.name)) throw new Error(`${tool.name} said no`);
        return { text: `${tool.name} answered` };
      },
    }),
  );
  const command = seatCommandTool(tools);
  return { held, ran, run: (line: string) => command.run({ command: line }) };
}

const VERBS = SEAT_COMMANDS.flatMap((def) =>
  def.verbs.map(({ verb, tool }) => ({ words: `${def.command} ${verb}`, tool: tool as string })),
);

describe("the first mate's commands", () => {
  // Intent: the prompt trim must not take away attribution on a catalog change.
  it("keeps the named source of a catalog direction revision", async () => {
    const { ran, run } = await recording();
    for (const source of [{ ask_id: "da576ac8" }, { origin: "card-fm-2-d1f4d7" }]) {
      const params = {
        action: "direction",
        value: { op: "revise", id: "d:harbor-review", text: "Check Harbor's changes." },
        evidence: "Update Harbor's direction.",
        ...source,
      };
      await run(`infinitary-app-axi change --input ${bashQuote(JSON.stringify(params))}`);
      expect(ran.pop()).toEqual({ tool: "app_change", params });
    }
  });

  it("give each tool it holds one verb, and leave only read_more a tool", async () => {
    const held = (await firstmateTools()).map((tool) => tool.name);
    const verbsOf = (name: string) => VERBS.filter(({ tool }) => tool === name).length;
    expect(held.filter((name) => verbsOf(name) !== 1)).toEqual([]);
    const served = seatServing(await firstmateTools(), 10_000).tools;
    expect(served.map((tool) => tool.name)).toEqual(["app_command", "read_more"]);
    expect(VERBS.filter(({ tool }) => !held.includes(tool))).toEqual([]);
    expect(new Set(VERBS.map(({ words }) => words)).size).toBe(VERBS.length);
  });

  // Intent: the captain's ask, after four rounds of rules written for commands alone, for a fix
  // "in a robust and fundamental way": what a tool is for and when to call it is written once, in
  // the tool's own description, so a first mate on commands decides from the words one on typed
  // tools reads. A line worded here a second time would be heard in one mode only. The one sentence
  // a command adds is the captain's later ruling, after a round where a first mate on commands
  // closed a finished answer's task with its note still up: that sentence goes back.
  const ADDED: Record<string, string> = {
    settle_task: " While a task's note is still on the captain's screen, leave the task open.",
  };

  it("say of each tool, in the list a first mate is served, that tool's own description whole", async () => {
    const { held, run } = await recording();
    const names = held.map((tool) => tool.name);
    const listed = seatCommandsNote(held)
      .split("\n")
      .filter((line) => line.startsWith("- "));
    expect(listed).toHaveLength(VERBS.length);
    let wordForWord = 0;
    for (const { words, tool: name } of VERBS) {
      const tool = held.find((candidate) => candidate.name === name) as BoundTool;
      const line = listed.find((candidate) => candidate.startsWith(`- ${name}: \`${words}`));
      expect(line, words).toBeDefined();
      const whole = (line as string).slice((line as string).indexOf("` - ") + "` - ".length);
      const help = decode((await run(`${words} --help --full`)).text) as { description: string };
      expect(whole, words).toBe(help.description);
      const added = ADDED[name] ?? "";
      expect(whole.endsWith(added), words).toBe(true);
      const said = whole.slice(0, whole.length - added.length);
      // Every sentence of the typed description is there, in order, whatever names it writes as commands.
      expect(said.split(". "), words).toHaveLength(tool.description.split(". ").length);
      // A description that names no tool has no name to write as a command, so it is served as typed.
      if (names.some((other) => tool.description.includes(other))) continue;
      expect(said, words).toBe(tool.description);
      wordForWord++;
    }
    expect(wordForWord).toBeGreaterThan(10);
  });

  // Intent: a first mate keeps the integrations template it had before an unsafe data reader's
  // verbs joined the crew's table (INF-15538's approved plan, part 6, names no first mate change),
  // and the crew's entry for the same verb is merged into the first mate's (`seatVerb`).
  it("keep the first mate's use-integration template as it was before the reader's verbs joined", async () => {
    const note = seatCommandsNote(await firstmateTools());
    const line = note.split("\n").find((candidate) => candidate.startsWith("- use_integration: `"));
    expect(line?.slice(0, line.indexOf("` - ") + 1)).toBe(
      '- use_integration: `infinitary-app-axi use-integration --name "<name>" --action "<action>"`',
    );
  });

  // Intent: a first mate on commands reads the reply alone's rules on body and title, which its
  // prompt gives only as emit's placeholders, since it carries no field descriptions. Worded past a
  // placeholder's limit, body's rule showed as `--body "<body>"`, and a Claude first mate on
  // commands sent the card's body with every sign-off and settle reply (INF-16635).
  it("show emit's body and title rules as their placeholders in its template", async () => {
    const note = seatCommandsNote(await firstmateTools());
    const line = note.split("\n").find((candidate) => candidate.startsWith("- emit_card: `")) ?? "";
    const template = line.slice(0, line.indexOf("` - "));
    expect(template).toContain(`--title "<${CARD_PARAMS.firstmateTitle}>"`);
    expect(template).toContain(`--body "<${CARD_PARAMS.firstmateBody}>"`);
  });

  // Intent: INF-16711's Pi first mate round, where a first mate on commands shown only
  // `--origin "<origin>"` named the card the captain had replied under and was refused. Each work
  // template that offers origin names the ids it takes, origin's title in create_task's schema.
  it("show which ids origin takes in each template that offers it", async () => {
    const held = await firstmateTools();
    const create = held.find((tool) => tool.name === "create_task");
    const properties = (
      create?.parameters as { properties?: Record<string, { title?: string }> } | undefined
    )?.properties;
    const title = properties?.origin?.title;
    expect(title).toMatch(/card/);
    const note = seatCommandsNote(held);
    for (const name of [
      "steer_crewmate",
      "spawn_crewmate",
      "create_task",
      "settle_task",
      "update_task",
    ]) {
      const line = note.split("\n").find((candidate) => candidate.startsWith(`- ${name}: \``));
      expect(line?.slice(0, line.indexOf("` - ")), name).toContain(`--origin "<${title}>"`);
    }
  });

  // Intent: INF-16308's approved plan, part `template-words-check`: a description past
  // TEMPLATE_PLACEHOLDER_MAX showed as its bare name with no warning, and INF-16278's body words
  // reached no check on their way there. Every seat's served templates are listed in a generated
  // file, so a template change shows in review and fails here until the list is regenerated.
  it("match the generated list of every seat's served call templates", async () => {
    const built = await seatTemplates();
    const listed = readFileSync(join(process.cwd(), SEAT_TEMPLATES_FILE), "utf8");
    const was = new Set(listed.split("\n"));
    const bare = built.drops
      .map(dropLine)
      .filter((line) => !was.has(line))
      .map((line) => `${line}: its words became its bare name`);
    expect(
      built.text === listed ? [] : [...new Set(bare)],
      `${SEAT_TEMPLATES_FILE} is out of step with the built templates; run node scripts/generate-seat-templates.ts`,
    ).toEqual([]);
    expect(built.text).toBe(listed);
  });

  // Intent: INF-14311's card, where the captain chose to give the first mate the crew's call
  // templates so that a command's first use in a conversation no longer costs a help read. A line
  // copied from a verb's template, each placeholder filled with a value its field takes, must run
  // that verb's tool with those fields; a seat with no file access is offered no file form.
  it("give each verb a call template a first call can be copied from without reading help", async () => {
    const { held, ran, run } = await recording();
    const note = seatCommandsNote(held);
    expect(note).not.toContain("@file");
    expect(note).not.toContain("--help --full`: it gives");
    expect(note).toContain(APP_COMMANDS_HELP_LINE);
    const rng = mulberry32(0x1457_4001);
    for (const { words, tool: name } of VERBS) {
      const tool = held.find((candidate) => candidate.name === name) as BoundTool;
      const line = note.split("\n").find((candidate) => candidate.startsWith(`- ${name}: \``));
      const template = (line ?? "").slice(`- ${name}: \``.length, (line ?? "").indexOf("` - "));
      expect(template === words || template.startsWith(`${words} `), `${name}: ${template}`).toBe(
        true,
      );
      const slots = templateSlots(template.slice(words.length));
      const schema = tool.parameters as unknown as JsonSchema & {
        properties: Record<string, JsonSchema>;
        required?: string[];
      };
      const fieldOf = (flag: string): { field: string; key?: string } => {
        for (const [field, fieldSchema] of Object.entries(schema.properties)) {
          if (fieldToFlag(field) === flag || `${fieldToFlag(field)}-json` === flag)
            return { field };
          const keys = Object.keys(fieldSchema.properties ?? {});
          const key = keys.find((name) => `${fieldToFlag(field)}-${fieldToKebab(name)}` === flag);
          if (key) return { field, key };
        }
        return { field: "" };
      };
      const named: Named[] = slots.map((slot) => ({ ...slot, ...fieldOf(slot.flag) }));
      expect(
        named.filter(({ field }) => !field).map(({ flag }) => flag),
        template,
      ).toEqual([]);
      for (const field of schema.required ?? [])
        expect(
          named.map((slot) => slot.field),
          template,
        ).toContain(field);
      for (let i = 0; i < 6; i++) {
        const input = toolValidationSchema(tool);
        const call = filledCall(tool, input, named, rng);
        ran.length = 0;
        const written = writeFromTemplate(words, named, call);
        await run(written);
        expect(ran, written).toEqual([{ tool: name, params: call }]);
      }
    }
  });

  // Intent: INF-15553's approved plan, part templates-show-fields: on a day of the captain's first
  // mate on commands, 20 lines named a field the verb lacks (update given repo_id, create given
  // repository, project search given pattern or glob, spawn given shape's review_of or
  // runs_on_ask at its top) and 30 calls left out origin or ask_id where the turn read several
  // sources. Each verb's template shows the fields its tool takes for these, under their own
  // names, with no alias.
  it("show in templates the fields a day of first mate calls guessed or left out", async () => {
    const lines = seatCommandsNote(await firstmateTools()).split("\n");
    const template = (tool: string) => {
      const line = lines.find((candidate) => candidate.startsWith(`- ${tool}: \``)) ?? "";
      return line.slice(`- ${tool}: \``.length, line.indexOf("` - "));
    };
    const bracketed = (tool: string) => template(tool).match(/(?<=\[)--[a-z][a-z0-9-]*/g) ?? [];
    expect(bracketed("update_task")).toEqual(
      expect.arrayContaining(["--project", "--repository", "--origin", "--ask-id"]),
    );
    expect(bracketed("create_task")).toEqual(
      expect.arrayContaining(["--repo-id", "--origin", "--ask-id"]),
    );
    expect(bracketed("search_project")).toEqual(["--names", "--text", "--under"]);
    for (const tool of ["spawn_crewmate", "steer_crewmate", "settle_task"])
      expect(bracketed(tool), tool).toEqual(expect.arrayContaining(["--origin", "--ask-id"]));
    expect(template("spawn_crewmate")).toContain(
      "--shape-json <{runs_on_ask?: string; review_of?: string; ...}>",
    );
    // The guessed names stay refused, running nothing: no verb takes a second name for a field.
    const { ran, run } = await recording();
    for (const [guessed, flag] of [
      ["infinitary-task-axi update --task INF-12 --repo-id r1", "--repo-id"],
      ["infinitary-project-axi search --project meterlab --pattern litres", "--pattern"],
      [
        `infinitary-crew-axi spawn --title "Review the meter fix" --goal "Review it." --review-of INF-12`,
        "--review-of",
      ],
    ] as const)
      await expect(run(guessed), guessed).rejects.toThrow(`Unknown flag: ${flag}`);
    expect(ran).toEqual([]);
  });

  // Intent: the same card's answer. A first mate copying templates with no help read had calls
  // refused for an action without an id, a title or short title past its limit, a free constraint
  // with no text and queued work with no blocked_by, rules each field's own description gives; the
  // verb names them to sit under its line, after the flag they are for, since "Required for
  // when-ready" alone did not say whose.
  it("serve each field rule a verb names whole, after its flag, on its own line under that verb's template", async () => {
    const held = await firstmateTools();
    const lines = seatCommandsNote(held).split("\n");
    const named = SEAT_COMMANDS.flatMap((def) =>
      def.verbs.flatMap((entry: AppToolVerbDef) =>
        (entry.rulesUnder ?? []).map(({ field, opens }) => ({
          field: field ?? "",
          opens,
          tool: entry.tool,
        })),
      ),
    );
    const flags: Record<string, string> = {
      "emit_card.actions": "--actions",
      "spawn_crewmate.title": "--title",
      "spawn_crewmate.short_title": "--short-title",
      "create_task.title": "--title",
      "create_task.short_title": "--short-title",
      // A list's whole value, such as the rule's [], goes in its JSON form.
      "create_task.blocked_by": "--blocked-by-json",
      "spawn_crewmate.constraints": "--constraints-json",
      "create_task.constraints": "--constraints-json",
      "update_task.title": "--title",
      "update_task.short_title": "--short-title",
    };
    expect(named.map(({ tool, field }) => `${tool}.${field}`)).toEqual(
      expect.arrayContaining(Object.keys(flags)),
    );
    for (const { tool, field, opens } of named) {
      const at = lines.findIndex((line) => line.startsWith(`- ${tool}: \``));
      const end = lines.findIndex((line, index) => index > at && !line.startsWith("  "));
      const under = lines.slice(at + 1, end).map((line) => line.slice(2));
      const line = under.find(
        (candidate) => /^--[a-z-]+: /.test(candidate) && candidate.includes(`: ${opens}`),
      );
      const flag = line?.slice(0, line.indexOf(": "));
      const rule = line?.slice(line.indexOf(": ") + 2);
      // The flag is the field's, and one its verb's template offers, a list's in its JSON form.
      expect(flag, `${tool}.${field}`).toBe(flags[`${tool}.${field}`] ?? flag);
      const offered = [flag, flag?.replace(/-json$/, "")].filter((each) =>
        lines[at]?.includes(`${each} `),
      );
      expect(offered, `${tool}.${field} in ${lines[at]}`).not.toEqual([]);
      // A field may point at another tool's, as spawn's short title points at create's; the line
      // gives the rule its help gives, written out whole.
      const byName = new Map(held.map((candidate) => [candidate.name, candidate]));
      const spec = seatToolSpec(byName.get(tool) as BoundTool, byName).parameters as {
        properties: Record<string, { description: string }>;
      };
      const description = spec.properties[field]?.description ?? "";
      expect(rule, `${tool}.${field} under ${lines[at]}`).toBeDefined();
      // Whole: the line runs to its sentence's end, which the description's next sentence or its
      // own end follows, never an abbreviation's stop such as e.g.'s.
      const after = description.slice(description.indexOf(rule ?? "\0") + (rule ?? "").length);
      expect(description, `${tool}.${field}`).toContain(rule);
      // A sentence's stop, or the description's own end, as the last line of a grouped field's.
      if (after !== "") expect(rule, `${tool}.${field}`).toMatch(/[.!?]$/);
      expect(rule, `${tool}.${field}`).not.toMatch(/\b[a-z]\.[a-z]\.$/i);
      expect(after, `${tool}.${field}: ${rule}`).toMatch(/^(\s|$)/);
    }
  });

  // A typed tool's field may point at another tool's, which the first mate reads beside it; a
  // command's help is read alone.
  it("give a field's whole rule in their help, not a pointer to another command's", async () => {
    const { run } = await recording();
    const helps = new Map<string, string>();
    for (const { words } of VERBS)
      helps.set(words, (await run(`${words} --help --full`)).text.replaceAll("\\n", "\n"));
    expect(helps.get("infinitary-crew-axi spawn")).toMatch(
      /--short-title".*at most 3 words and 24/,
    );
    expect(helps.get("infinitary-crew-axi spawn")).toMatch(/^runs_on_ask: Before start, for task/m);
    expect(helps.get("infinitary-task-axi update")).toMatch(
      /--short-title".*A new title without one drops the old.*at most 3 words and 24/,
    );
    expect(helps.get("infinitary-task-axi create")).toMatch(
      /--internal-step".*True when the captain did not ask for this work/,
    );
    const pointers = [...helps].flatMap(([words, help]) =>
      help
        .split("\n")
        .filter((line) => /\bAs infinitary-/.test(line) && !line.includes("That field: "))
        .map((line) => `${words}: ${line}`),
    );
    expect(pointers).toEqual([]);
  });

  // Intent: the live evaluations of these commands, where first mates copied a steer example's
  // --response-context with a made-up message id and the host refused it; the first mate's optional
  // fields are routing facts it holds only sometimes.
  it("give examples that send only required fields wherever a verb has one", async () => {
    const { held, ran, run } = await recording();
    let checked = 0;
    for (const { words, tool: name } of VERBS) {
      const tool = held.find((candidate) => candidate.name === name) as BoundTool;
      const required = new Set((tool.parameters as { required?: string[] }).required ?? []);
      if (required.size === 0) continue;
      const help = decode((await run(`${words} --help`)).text) as { examples?: string[] };
      for (const example of help.examples ?? []) {
        ran.length = 0;
        await run(example);
        expect(
          ran.map((call) => call.tool),
          example,
        ).toEqual([name]);
        const sent = Object.keys(ran[0]?.params as Record<string, unknown>);
        expect(
          sent.filter((field) => !required.has(field)),
          example,
        ).toEqual([]);
        checked++;
      }
    }
    expect(checked).toBeGreaterThan(40);
  });

  // --input's keys by field name or as a flag spells them: a first mate that has read a verb's
  // flags writes a whole call in their spelling.
  it("run the call a line was written from, as flags, --<flag>-json, --input in either spelling and both", async () => {
    const { held, ran, run } = await recording();
    const rng = mulberry32(0x1009_9001);
    const CASES_PER_TOOL = 12;
    for (const { words, tool: name } of VERBS) {
      const tool = held.find((candidate) => candidate.name === name) as BoundTool;
      const spec = { ...tool, parameters: tool.parameters as unknown as JsonSchema };
      const input = toolValidationSchema(tool);
      for (let i = 0; i < CASES_PER_TOOL; i++) {
        let call: Record<string, unknown>;
        // A call the tool's own schema refuses is refused either way.
        do call = generateForSchema(input, rng) as Record<string, unknown>;
        while (!validateToolArgs(tool, structuredClone(call)).ok);
        const keys = Object.keys(call);
        const split = Math.floor(rng() * (keys.length + 1));
        const part = (from: number, to?: number) =>
          Object.fromEntries(keys.slice(from, to).map((key) => [key, call[key]]));
        const spelled = (key: string) =>
          pick(rng, [key, fieldToKebab(key), fieldToFlag(key).slice(2)]);
        const forms = [
          serializeAppToolCall(spec, call, rng),
          serializeAppToolCall(spec, call, rng, "json"),
          ["--input", JSON.stringify(call)],
          [
            "--input",
            JSON.stringify(Object.fromEntries(keys.map((key) => [spelled(key), call[key]]))),
          ],
          [
            "--input",
            JSON.stringify(part(0, split)),
            ...serializeAppToolCall(spec, part(split), rng),
          ],
        ];
        for (const argv of forms) {
          ran.length = 0;
          const line = [words, ...argv.map((arg) => quoted(arg, rng))].join(" ");
          await run(line);
          expect(ran, line).toEqual([{ tool: name, params: call }]);
        }
      }
    }
  });

  /** A flag and its placeholder, or none for a switch shown bare, which sets its field true. */
  type Slot = { flag: string; placeholder?: string };

  /** A slot's field, and for a small object's flag per field, the key within it. */
  type Named = Slot & { field: string; key?: string };

  /** Each flag a template shows, in order, with the placeholder after it; brackets dropped. */
  function templateSlots(flags: string): Slot[] {
    const slots: Slot[] = [];
    const slot = /\[?(--[a-z][a-z0-9-]*)(?: ("<[^"]*>"|<.*?>))?(?=\]? --|\]?$|\]? \[)/g;
    for (const match of flags.matchAll(slot))
      slots.push({ flag: match[1] as string, ...(match[2] ? { placeholder: match[2] } : {}) });
    expect(slots.map(({ flag }) => flag).join(" "), flags).toBe(
      (flags.match(/(?<=^|[\s[])--[a-z][a-z0-9-]*/g) ?? []).join(" "),
    );
    return slots;
  }

  /** A list of plain values, which a plain flag writes one item at a time. */
  const itemsOneByOne = (value: unknown, flag: string): value is unknown[] =>
    Array.isArray(value) &&
    !flag.endsWith("-json") &&
    value.every((item) => item === null || typeof item !== "object");

  /** A call the tool's own schema takes, holding exactly the template's fields: a list one item per flag. */
  function filledCall(
    tool: BoundTool,
    schema: { properties: Record<string, JsonSchema> },
    slots: readonly Named[],
    rng: () => number,
  ): Record<string, unknown> {
    for (let attempt = 0; attempt < 500; attempt++) {
      const call: Record<string, unknown> = {};
      for (const { field, key, placeholder } of slots) {
        const fieldSchema = schema.properties[field] as JsonSchema;
        if (key) {
          const keys = (fieldSchema.properties ?? {}) as Record<string, JsonSchema>;
          const object = (call[field] ?? {}) as Record<string, unknown>;
          object[key] = generateForSchema(keys[key] as JsonSchema, rng);
          call[field] = object;
        } else call[field] ??= placeholder ? generateForSchema(fieldSchema, rng) : true;
      }
      const fits = slots.every(({ field, flag, key }) => {
        const value = key ? (call[field] as Record<string, unknown>)[key] : call[field];
        const times = slots.filter((slot) => slot.field === field && slot.key === key).length;
        if (itemsOneByOne(value, flag)) return value.length === times;
        return times === 1 && !String(value).startsWith("--");
      });
      const dashed = Object.values(call)
        .flat()
        .some((value) => String(value).startsWith("--"));
      if (fits && !dashed && validateToolArgs(tool, structuredClone(call)).ok) return call;
    }
    throw new Error(`no call fits ${tool.name}'s template ${slots.map(({ flag }) => flag)}`);
  }

  /** The line a first mate writes by putting `call`'s values in the template's places. */
  function writeFromTemplate(
    words: string,
    slots: readonly Named[],
    call: Record<string, unknown>,
  ): string {
    const seen = new Map<string, number>();
    const parts = slots.map(({ flag, field, key, placeholder }) => {
      if (!placeholder) return flag;
      const nth = seen.get(field) ?? 0;
      seen.set(field, nth + 1);
      const whole = key ? (call[field] as Record<string, unknown>)[key] : call[field];
      const value = itemsOneByOne(whole, flag) ? whole[nth] : whole;
      const text = typeof value === "object" ? JSON.stringify(value) : String(value);
      return `${flag} ${bashQuote(text)}`;
    });
    return [words, ...parts].join(" ");
  }

  /** `arg` in a form the tool's description teaches, or with no quotes where it needs none. */
  function quoted(arg: string, rng: () => number): string {
    const forms = [bashQuote(arg), `"${arg.replace(/["\\$`]/g, "\\$&")}"`];
    if (/^[\w./:=-]+$/.test(arg)) forms.push(arg);
    if (!arg.split("\n").includes("EOF")) forms.push(`"$(cat <<'EOF'\n${arg}\nEOF\n)"`);
    return pick(rng, forms);
  }

  // Intent: a defect the live evaluations of these commands showed. A first mate wrote this call,
  // with three fields in their flags' spelling, and the lesson's task started without the
  // captain's words or its personal workspace mark: the argument check drops a key it does not
  // know. The call below is the one it wrote.
  const WRITTEN = {
    title: "Teach how the rook moves in chess",
    "short-title": "Chess rook lesson",
    goal: "Run a lesson teaching the captain how the rook moves in chess.",
    "user-words": "Teach me how the rook moves in chess.",
    "personal-ui": true,
    shape: { ongoing: true, intelligence: "high" },
  };

  it("read a field written in --input as its flag spells it as that field", async () => {
    const { ran, run } = await recording();
    await run(`infinitary-crew-axi spawn --input ${bashQuote(JSON.stringify(WRITTEN))}`);
    expect(ran).toEqual([
      {
        tool: "spawn_crewmate",
        params: {
          title: "Teach how the rook moves in chess",
          short_title: "Chess rook lesson",
          goal: "Run a lesson teaching the captain how the rook moves in chess.",
          user_words: "Teach me how the rook moves in chess.",
          personal_ui: true,
          shape: { ongoing: true, intelligence: "high" },
        },
      },
    ]);
  });

  it("run nothing for an --input that names no field of the verb, or one field twice", async () => {
    const { ran, run } = await recording();
    const unknown = { ...WRITTEN, "captains-words": "Teach me how the rook moves in chess." };
    await expect(
      run(`infinitary-crew-axi spawn --input ${bashQuote(JSON.stringify(unknown))}`),
    ).rejects.toThrow(
      /--input names "captains-words", which is no field of spawn\n.*\n--user-words string/s,
    );
    const twice = { ...WRITTEN, short_title: "Rook lesson" };
    await expect(
      run(`infinitary-crew-axi spawn --input ${bashQuote(JSON.stringify(twice))}`),
    ).rejects.toThrow('--input gives short_title twice, as "short-title" and "short_title"');
    expect(ran).toEqual([]);
  });

  // Intent: INF-17722's goal: "A first mate's first use-integration call with the action's input
  // runs, without a refused line and a retry". In INF-17702's checks a Claude first mate sent the
  // action's input under --input in 5 of 6 fresh turns, and the line was refused.
  it("take an --input naming no field of use-integration as the action's input", async () => {
    const { ran, run } = await recording();
    const read = { path: "/repos/o/r/actions/runs/1/jobs", fields: ["jobs[].name"] };
    const head = 'infinitary-app-axi use-integration --name "github" --action "read"';
    await run(`${head} --input ${bashQuote(JSON.stringify(read))}`);
    await run(`${head} --input-json ${bashQuote(JSON.stringify(read))}`);
    const whole = { name: "github", action: "read", input: read };
    await run(`infinitary-app-axi use-integration --input ${bashQuote(JSON.stringify(whole))}`);
    const call = {
      tool: "use_integration",
      params: { name: "github", action: "read", input: read },
    };
    expect(ran).toEqual([call, call, call]);

    await expect(
      run(`${head} --input ${bashQuote(JSON.stringify({ ...read, reason: "Read jobs" }))}`),
    ).rejects.toThrow('--input names "path", which is no field of use-integration');
    await expect(
      run(
        `${head} --input ${bashQuote(JSON.stringify(read))} --input-json ${bashQuote(JSON.stringify(read))}`,
      ),
    ).rejects.toThrow('--input names "path", which is no field of use-integration');
    expect(ran).toHaveLength(3);
  });

  // Intent: INF-15552, from INF-15538's reading of the captain's first mate on commands: the
  // misses most often named a field of shape at the top of spawn's --input, and the refusal should
  // name where that field goes. The key is the one the first mate wrote.
  it("name the field and flag an --input key belongs in when it is a field inside one", async () => {
    const { ran, run } = await recording();
    const misplaced = { ...WRITTEN, runs_on_ask: "this-mac" };
    const refusal = await run(
      `infinitary-crew-axi spawn --input ${bashQuote(JSON.stringify(misplaced))}`,
    ).catch((error: Error) => error.message);
    expect(refusal).toContain(
      '--input names "runs_on_ask" at its top, but spawn takes it inside shape, as shape.runs_on_ask',
    );
    expect(refusal).toContain(
      `Give --shape '{"runs_on_ask":…}', or that object as --input's "shape"`,
    );
    expect(refusal).toMatch(/^shape\.runs_on_ask: Before start, for task/m);
    expect(ran).toEqual([]);
  });

  // Intent: the same reading's other way round: create takes shape's fields at its top, and a first
  // mate wrote them inside a "shape" object, as spawn takes them. The object is the one it wrote.
  it("say a verb takes an object's fields at its top when --input wraps them in one", async () => {
    const { ran, run } = await recording();
    const call = {
      title: "Read outside issue 1981",
      goal: "Say what outside issue 1981 asks.",
      shape: { unsafe_data_reader: true },
    };
    const refusal = await run(
      `infinitary-task-axi create --input ${bashQuote(JSON.stringify(call))}`,
    ).catch((error: Error) => error.message);
    expect(refusal).toContain(
      '--input names "shape", which is no field of create: create takes its fields at the top of the call, as unsafe_data_reader\nGive each beside the call\'s other fields, or as its flag: --unsafe-data-reader',
    );
    expect(ran).toEqual([]);
  });
});

describe("a line with a quote that never closes", () => {
  // Intent: INF-15552, from INF-15538's reading of the captain's first mate on commands: each
  // unterminated quote was an apostrophe inside single-quoted prose, and the refusal should say
  // where the quote opened and which forms pass.
  it("runs nothing, names where the quote opened and the apostrophe, and the forms that pass", async () => {
    const { ran, run } = await recording();
    const line =
      "infinitary-crew-axi steer --task-id INF-12 --message 'The captain's alpha is out, so start the fix'";
    const refusal = await run(line).catch((error: Error) => error.message);
    expect(refusal).toBe(
      [
        `This line has an unterminated quote, so nothing ran: the ' at character ${line.length} opens text that never closes, in …alpha is out, so start the fix'`,
        "Single-quoted text ends at the next ', so the apostrophe in captain's ended it early, in … INF-12 --message 'The captain's alpha is out, so start the …",
        `Put text that holds ' in double quotes, "like captain's", escaping any " $ \` or \\ in it with \\, or as "$(cat <<'EOF'\n...\nEOF\n)" with EOF alone on its line.`,
      ].join("\n"),
    );
    expect(ran).toEqual([]);
  });

  it("runs the line once its text is in either form the refusal names", async () => {
    const { ran, run } = await recording();
    const message = "The captain's alpha is out, so start the fix";
    await run(`infinitary-crew-axi steer --task-id INF-12 --message "${message}"`);
    await run(
      `infinitary-crew-axi steer --task-id INF-12 --message "$(cat <<'EOF'\n${message}\nEOF\n)"`,
    );
    expect(ran).toEqual([
      { tool: "steer_crewmate", params: { task_id: "INF-12", message } },
      { tool: "steer_crewmate", params: { task_id: "INF-12", message } },
    ]);
  });

  // The shape three of the four lines in that reading took: the apostrophe sits in --input's JSON,
  // so the quote left open is the double quote after it.
  it("names the apostrophe when the quote left open is a double quote after it", async () => {
    const { ran, run } = await recording();
    const call = { task_id: "INF-12", message: "The captain's alpha is out, so start the fix" };
    const refusal = await run(`infinitary-crew-axi steer --input '${JSON.stringify(call)}'`).catch(
      (error: Error) => error.message,
    );
    expect(refusal).toMatch(
      /^This line has an unterminated quote, so nothing ran: the " at character 111 opens text that never closes, in /,
    );
    expect(refusal).toContain("the apostrophe in captain's ended it early");
    expect(ran).toEqual([]);
  });

  it("names where a double quote opened, with no apostrophe to point at", async () => {
    const { run } = await recording();
    const refusal = await run('infinitary-card-axi close --card-id "c1').catch(
      (error: Error) => error.message,
    );
    expect(refusal).toMatch(
      /^This line has an unterminated quote, so nothing ran: the " at character 37 /,
    );
    expect(refusal).not.toContain("apostrophe");
  });

  it("blames no apostrophe that sits inside double-quoted text", async () => {
    const { run } = await recording();
    const refusal = await run(
      `infinitary-crew-axi steer --task-id INF-12 --message "The captain's alpha" --why 'open`,
    ).catch((error: Error) => error.message);
    expect(refusal).toMatch(/^This line has an unterminated quote, so nothing ran: the ' at /);
    expect(refusal).not.toContain("apostrophe");
  });
});

describe("a line", () => {
  const file = join(scratchDir("infinitary-seat-file-"), "call.json");
  writeFileSync(file, JSON.stringify({ card_id: "from-a-file" }));
  /** A command of each kind, and whether a shell would see it succeed; none is one no line may hold. */
  const KINDS: Record<string, { text: string; ran?: string; ok?: boolean }> = {
    call: { text: "infinitary-card-axi close --card-id c1", ran: "close_card", ok: true },
    refused: { text: "infinitary-crew-axi log", ran: "supervision_log", ok: false },
    help: { text: "infinitary-card-axi close --help", ok: true },
    unknownFlag: { text: "infinitary-card-axi close --card-id c1 --now" },
    missingField: { text: "infinitary-card-axi close" },
    unknownVerb: { text: "infinitary-card-axi open --card-id c1" },
    program: { text: "ls" },
    unknownField: { text: `infinitary-card-axi close --input '{"card_id":"c1","now":true}'` },
    inputFile: { text: `infinitary-card-axi close --input ${bashQuote(`@${file}`)}` },
    inputPath: { text: `infinitary-card-axi close --input ${bashQuote(file)}` },
    flagFile: { text: `infinitary-card-axi close --card-id-file ${bashQuote(file)}` },
    pipe: { text: "infinitary-card-axi close --card-id c1 | cat" },
    redirect: { text: "infinitary-card-axi close --card-id c1 > out" },
    expansion: { text: 'infinitary-card-axi close --card-id "$HOME"' },
  };

  it("of up to three commands runs as a shell would, or runs nothing when any part is not one", async () => {
    const { ran, run } = await recording((tool) => tool === "supervision_log");
    const kinds = Object.keys(KINDS);
    const lines: { kinds: string[]; joins: string[] }[] = [];
    for (const a of kinds) {
      lines.push({ kinds: [a], joins: [] });
      for (const b of kinds)
        for (const first of [";", "&&"]) {
          lines.push({ kinds: [a, b], joins: [first] });
          for (const c of kinds)
            for (const second of [";", "&&"])
              lines.push({ kinds: [a, b, c], joins: [first, second] });
        }
    }
    expect(lines).toHaveLength(14 + 2 * 14 ** 2 + 4 * 14 ** 3);
    for (const { kinds: held, joins } of lines) {
      const line = held.reduce(
        (text, kind, i) => `${text}${i ? ` ${joins[i - 1]} ` : ""}${KINDS[kind]?.text}`,
        "",
      );
      const plain = held.every((kind) => KINDS[kind]?.ok !== undefined);
      const expected: string[] = [];
      const answered: boolean[] = [];
      let ok = true;
      for (const [i, kind] of (plain ? held : []).entries()) {
        if (joins[i - 1] === "&&" && !ok) continue;
        const { ran: tool, ok: succeeds } = KINDS[kind] as (typeof KINDS)[string];
        if (tool) expected.push(tool);
        ok = succeeds === true;
        answered.push(ok);
      }
      ran.length = 0;
      const outcome = await run(line).then(
        ({ details }) =>
          ((details?.commands ?? []) as SeatCommandStep[]).map(({ refused }) => !refused),
        (error) => error as Error,
      );
      expect(
        ran.map(({ tool }) => tool),
        line,
      ).toEqual(expected);
      // With nothing done the model must read an error, as from a tool that threw.
      if (answered.some(Boolean)) expect(outcome, line).toEqual(answered);
      else expect(outcome, line).toBeInstanceOf(SeatCommandRefusal);
    }
  });

  // Fix C of the stuck turn's investigation: a line never holds the turn past one command's wait,
  // and what follows a command with no answer yet may need that answer.
  it("stops after a command that is still running, and names what it did not run", async () => {
    const ran: string[] = [];
    const tools = (await firstmateTools()).map(
      (tool): BoundTool => ({
        ...tool,
        run: async () => {
          ran.push(tool.name);
          return tool.name === "close_card"
            ? { text: "Still running.", details: { ...STILL_RUNNING_DETAILS } }
            : { text: `${tool.name} answered` };
        },
      }),
    );
    const line =
      "infinitary-card-axi close --card-id c1; infinitary-crew-axi log && infinitary-crew-axi log";
    const { text } = await seatCommandTool(tools).run({ command: line });
    expect(ran).toEqual(["close_card"]);
    expect(text).toContain("Still running.");
    expect(text).toContain(
      "Not run, since this line has taken long enough: infinitary-crew-axi log, infinitary-crew-axi log.",
    );
  });

  it("starts no further command once its commands took two minutes together", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      const ran: string[] = [];
      const tools = (await firstmateTools()).map(
        (tool): BoundTool => ({
          ...tool,
          run: async () => {
            ran.push(tool.name);
            vi.setSystemTime(Date.now() + COMMAND_WAIT_MS / 2);
            return { text: `${tool.name} answered` };
          },
        }),
      );
      const log = "infinitary-crew-axi log";
      await seatCommandTool(tools).run({ command: [log, log, log].join("; ") });
      expect(ran).toHaveLength(2);
    } finally {
      vi.useRealTimers();
    }
  });
});
