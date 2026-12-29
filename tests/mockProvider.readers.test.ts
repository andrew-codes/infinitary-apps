/**
 * The journey stand-in's readers (INF-2625's plan, the journey stand-ins
 * piece): what the scenarios read of a request and of a crewmate's tool
 * answers. The split moves these out of `mockProvider.ts` and rebases the
 * request readers on `providerRequest.ts`; these tests hold what each one
 * returns for the requests and answers the app's clients actually send, so
 * the move changes where they live and nothing a scenario reads.
 */
import { frameServedInput } from "@shared/servedFrame";
import { encode } from "@toon-format/toon";
import { describe, expect, it } from "vitest";
import { shapeAppToolAnswer } from "../src/core/axi/appToolAnswers";
import { renderAppToolReply } from "../src/core/axi/appToolCommands";
import { SEAT_COMMAND_TOOL_NAME, seatCommandsNote } from "../src/core/axi/seatCommands";
import { BROWSER_COMMAND } from "../src/core/browser/commandWords";
import {
  DELIVERY_CHANGES,
  DELIVERY_COMPACT,
  DELIVERY_COMPLETE,
} from "../src/core/orchestrator/contextDelivery";
import { IN_TURN } from "../src/core/orchestrator/openWork";
import {
  PENDING_RESPONSES_END,
  PENDING_RESPONSES_OPENING,
} from "../src/core/orchestrator/reportWakes";
import { renderWake } from "../src/core/orchestrator/wakes";
import { backgroundJobReceipt } from "../src/core/pi/bashWords";
import { type CrewDelegate, createCrewTools } from "../src/core/pi/crewTools";
import { createTasksQueryTool } from "../src/core/pi/taskTools";
import { CLAUDE_SEAT_TOOL_PREFIX } from "../src/core/storage/sessionReader";
import type { TaskQueryRow } from "../src/core/tasks/taskQuery";
import { SHARE_COMMAND } from "../src/shared/listingShare";
import {
  browser,
  browserShellMessages,
  firstSentence,
  knownRefOf,
  refOf,
  shellJobsRunning,
  toolAnswers,
} from "./e2e/browserScript";
import {
  MOCK_MODEL_ID,
  MOCK_PROVIDER_ID,
  mockModelsJson,
  mockProviderOverrideModelsJson,
} from "./e2e/mockModels";
import { newestOpenAsk } from "./e2e/mockProvider";
import {
  calledTool,
  firstmateToolNames,
  indexTaskId,
  lookUpTask,
  providerMessages,
  providerToolCalls,
  servedInstructions,
  sinceLastUser,
  spawnedTaskOf,
  toolCallCount,
} from "./e2e/providerRequest";
import {
  asScripted,
  MOST_WAITS,
  scriptedCallId,
  slowCommandStep,
  WAIT_LINE,
} from "./e2e/scriptedView";
import { firstmateTools } from "./helpers/firstmateTools";

/** A chat-completions tool loop's two legs, as Pi sends them. */
const chatCall = (name: string, args: unknown, id = "call_1") => ({
  role: "assistant",
  content: null,
  tool_calls: [{ id, type: "function", function: { name, arguments: JSON.stringify(args) } }],
});
const chatResult = (content: string, id = "call_1") => ({
  role: "tool",
  tool_call_id: id,
  content,
});

describe("calledTool reads a call of a tool, never its definition", () => {
  const definitions = {
    tools: [
      { type: "function", function: { name: "report", description: "Report.", parameters: {} } },
    ],
  };

  it("on Pi's completions wire, compact or spaced", () => {
    const body = JSON.stringify({ ...definitions, messages: [{ role: "user", content: "go" }] });
    expect(calledTool(body, "report")).toBe(false);
    const called = JSON.stringify({
      ...definitions,
      messages: [
        { role: "user", content: "go" },
        chatCall("report", { text: "Done." }),
        chatResult("ok"),
      ],
    });
    expect(calledTool(called, "report")).toBe(true);
    expect(calledTool(called, "emit_card")).toBe(false);
    const spaced = JSON.stringify(JSON.parse(called), null, 1).replace(/\n\s*/g, " ");
    expect(spaced).toContain('"name": "report", "arguments"');
    expect(calledTool(spaced, "report")).toBe(true);
  });

  it("on the Responses wire", () => {
    const body = JSON.stringify({
      tools: [{ type: "function", name: "report", parameters: {} }],
      input: [
        { role: "user", content: [{ type: "input_text", text: "go" }] },
        { type: "function_call", call_id: "call_1", name: "report", arguments: "{}" },
        { type: "function_call_output", call_id: "call_1", output: "ok" },
      ],
    });
    expect(calledTool(body, "report")).toBe(true);
    expect(calledTool(body, "emit_card")).toBe(false);
  });

  // Pi 1.8.0 puts a status between a call's name and its arguments; the
  // critical path's crewmate repeated its commit forever while this read none.
  it("on the Responses wire, as Pi 1.8.0 sends a finished call", () => {
    const tools = [
      { type: "function", name: "bash", description: 'Run a "shell" command.', parameters: {} },
    ];
    const ask = { role: "user", content: [{ type: "input_text", text: "go" }] };
    expect(toolCallCount(JSON.stringify({ tools, input: [ask] }), "bash")).toBe(0);
    const body = JSON.stringify({
      tools,
      input: [
        ask,
        {
          type: "function_call",
          id: "fc_5_1",
          call_id: "call_5_1",
          name: "bash",
          status: "completed",
          arguments:
            '{"background":true,"command":"git commit -m \'fix: the meter reads on time\'"}',
        },
        {
          type: "function_call_output",
          call_id: "call_5_1",
          output: "Still running as background job 0aac86f4.",
        },
      ],
    });
    expect(toolCallCount(body, "bash")).toBe(1);
    expect(toolCallCount(body, "report")).toBe(0);
  });

  it("on Anthropic's wire, under the name Claude's client serves the tool by", () => {
    const tool = `${CLAUDE_SEAT_TOOL_PREFIX}report`;
    const defined = {
      tools: [{ name: tool, description: "Report.", input_schema: { type: "object" } }],
    };
    const ask = { role: "user", content: [{ type: "text", text: "go" }] };
    expect(calledTool(JSON.stringify({ ...defined, messages: [ask] }), "report")).toBe(false);
    const body = JSON.stringify({
      ...defined,
      messages: [
        ask,
        {
          role: "assistant",
          content: [{ type: "tool_use", id: "toolu_1", name: tool, input: { text: "Done." } }],
        },
        { role: "user", content: [{ type: "tool_result", tool_use_id: "toolu_1", content: "ok" }] },
      ],
    });
    expect(calledTool(body, "report")).toBe(true);
  });
});

// Intent: INF-10069's approved plan, part `firstmate-commands`, "nobody should notice": a first
// mate served commands calls a tool by running its command, and a scenario that waits for that
// tool's call has to see it. A stand-in that reads no `record_knowledge` call in the command it
// has just sent repeats it until the turn's request cap, as the knowledge gate's does on an alpha
// build.
describe("calledTool reads a first mate's command as a call of the tool it runs", () => {
  /** The knowledge gate scenario's call, as the stand-in sends it to a first mate served commands. */
  const record =
    'infinitary-knowledge-axi record --input \'{"action":"publish","request_id":"deploy-day","kind":"concept","title":"Deploy day","text":"Deploys happen on Tuesdays."}\'';
  const ask = { role: "user", content: "remember that deploys happen on tuesdays" };

  it("on Pi's completions wire", () => {
    const body = JSON.stringify({
      messages: [ask, chatCall(SEAT_COMMAND_TOOL_NAME, { command: record }), chatResult("ok")],
    });
    expect(toolCallCount(body, "record_knowledge")).toBe(1);
    expect(calledTool(body, "knowledge")).toBe(false);
    expect(calledTool(body, SEAT_COMMAND_TOOL_NAME)).toBe(true);
  });

  it("on the Responses wire, as Pi 1.8.0 sends a finished call", () => {
    const body = JSON.stringify({
      input: [
        { role: "user", content: [{ type: "input_text", text: ask.content }] },
        {
          type: "function_call",
          id: "fc_1_1",
          call_id: "call_1_1",
          name: SEAT_COMMAND_TOOL_NAME,
          status: "completed",
          arguments: JSON.stringify({ command: record }),
        },
        { type: "function_call_output", call_id: "call_1_1", output: "ok" },
      ],
    });
    expect(toolCallCount(body, "record_knowledge")).toBe(1);
    expect(calledTool(body, "knowledge")).toBe(false);
  });

  it("on Anthropic's wire, under the name Claude's client serves the command tool by", () => {
    const body = JSON.stringify({
      messages: [
        { role: "user", content: [{ type: "text", text: ask.content }] },
        {
          role: "assistant",
          content: [
            {
              type: "tool_use",
              id: "toolu_1",
              name: `${CLAUDE_SEAT_TOOL_PREFIX}${SEAT_COMMAND_TOOL_NAME}`,
              input: { command: record },
            },
          ],
        },
        { role: "user", content: [{ type: "tool_result", tool_use_id: "toolu_1", content: "ok" }] },
      ],
    });
    expect(toolCallCount(body, "record_knowledge")).toBe(1);
    expect(calledTool(body, "knowledge")).toBe(false);
  });

  it("counts each command of a joined line, and neither a help read nor a line that runs nothing", () => {
    const line = (command: string, id: string) => [
      chatCall(SEAT_COMMAND_TOOL_NAME, { command }, id),
      chatResult("ok", id),
    ];
    const body = JSON.stringify({
      messages: [
        ask,
        ...line("infinitary-task-axi create --help --full", "call_1"),
        ...line(
          "infinitary-task-axi create --title 'Repair the gauge' --goal 'The gauge reads true again.' && infinitary-card-axi emit --title 'Gauge repair filed' --body '<p>It waits in the backlog.</p>'; infinitary-card-axi emit --title 'Second note' --body '<p>Filed.</p>'",
          "call_2",
        ),
        ...line("infinitary-card-axi close --card-id 'card-1' | tee card.txt", "call_3"),
      ],
    });
    expect(toolCallCount(body, "create_task")).toBe(1);
    expect(toolCallCount(body, "emit_card")).toBe(2);
    expect(toolCallCount(body, "close_card")).toBe(0);
  });
});

// Intent: INF-15554's brief: "Make providerToolCalls in tests/e2e/providerRequest.ts read a first
// mate's command lines as the calls they run, as firstmateToolNames and calledTool do", since a
// release build now serves a Claude first mate commands (docs/axi-commands.md, "Served as commands").
describe("providerToolCalls reads a first mate's command as the call it runs", () => {
  const ask = { role: "user", content: "file the gauge repair" };
  const line = (command: string, id: string) => [
    chatCall(SEAT_COMMAND_TOOL_NAME, { command }, id),
    chatResult("ok", id),
  ];

  it("reads --input whole and each flag as its field, in each command of a joined line", () => {
    const body = JSON.stringify({
      messages: [
        ask,
        ...line(
          `infinitary-card-axi emit --input '{"title":"Mock answer","body":"<p>Filed.</p>"}' && infinitary-task-axi create --title 'Repair the gauge' --short-title 'Gauge repair' --blocked-by-json '["INF-7"]'`,
          "call_1",
        ),
      ],
    });
    expect(providerToolCalls(body)).toEqual([
      { name: "emit_card", args: { title: "Mock answer", body: "<p>Filed.</p>" } },
      {
        name: "create_task",
        args: { title: "Repair the gauge", short_title: "Gauge repair", blocked_by: ["INF-7"] },
      },
    ]);
  });

  it("on Anthropic's wire, under the name Claude's client serves the command tool by", () => {
    const body = JSON.stringify({
      messages: [
        { role: "user", content: [{ type: "text", text: ask.content }] },
        {
          role: "assistant",
          content: [
            {
              type: "tool_use",
              id: "toolu_1",
              name: `${CLAUDE_SEAT_TOOL_PREFIX}${SEAT_COMMAND_TOOL_NAME}`,
              input: { command: "infinitary-card-axi close --card-id card-1" },
            },
          ],
        },
        { role: "user", content: [{ type: "tool_result", tool_use_id: "toolu_1", content: "ok" }] },
      ],
    });
    expect(providerToolCalls(body)).toEqual([{ name: "close_card", args: { card_id: "card-1" } }]);
  });

  it("reads no call of a help read, or of a line the command tool runs nothing of", () => {
    const body = JSON.stringify({
      messages: [
        ask,
        ...line("infinitary-task-axi create --help --full", "call_1"),
        ...line("infinitary-card-axi emit --input @card.json", "call_2"),
        ...line(
          "infinitary-card-axi close --card-id card-1 && infinitary-card-axi emit --input '{\"title\": '",
          "call_3",
        ),
        ...line("infinitary-card-axi close --card-id card-1 && rm -rf crew", "call_4"),
      ],
    });
    expect(providerToolCalls(body)).toEqual([]);
  });

  // Intent: docs/architecture.md's one owner every reader calls: calledTool and providerToolCalls
  // read each line the same way, so neither counts a call the other misses.
  it("agrees with calledTool and toolCallCount on every line, run or refused", () => {
    const lines: [command: string, closes: number][] = [
      ["infinitary-card-axi close --card-id card-1", 1],
      ["infinitary-card-axi close --card-id card-1; infinitary-card-axi close --card-id card-2", 2],
      ["infinitary-card-axi close --help", 0],
      ["infinitary-card-axi close --card-id card-1 && rm -rf crew", 0],
      ["infinitary-card-axi close --card-id card-1 && infinitary-card-axi emit --input '{'", 0],
      ["infinitary-card-axi close --card-id card-1 | tee card.txt", 0],
    ];
    for (const [command, closes] of lines) {
      const body = JSON.stringify({ messages: [ask, ...line(command, "call_1")] });
      const read = providerToolCalls(body).filter((call) => call.name === "close_card").length;
      expect(read, command).toBe(closes);
      expect(toolCallCount(body, "close_card"), command).toBe(closes);
      expect(calledTool(body, "close_card"), command).toBe(closes > 0);
    }
  });

  it("keeps a line that names no app command, and a typed call, as they were made", () => {
    const pages = "infinitary-browser-axi pages";
    const body = JSON.stringify({
      messages: [
        ask,
        ...line(pages, "call_1"),
        chatCall("emit_card", { title: "Typed" }, "call_2"),
        chatResult("ok", "call_2"),
      ],
    });
    expect(providerToolCalls(body)).toEqual([
      { name: SEAT_COMMAND_TOOL_NAME, args: { command: pages } },
      { name: "emit_card", args: { title: "Typed" } },
    ]);
  });
});

// Intent: INF-15557's goal: every seat reaches the app's tools only as commands, and the scenarios
// that script typed calls stay as they are. One that waits for its own `report` or counts a
// crewmate's shell calls has to read the shell line the stand-in sent as that call.
describe("a crewmate's shell line reads as the app calls it runs", () => {
  const ask = { role: "user", content: "count the bolts" };
  const body = (name: string, ...commands: string[]) =>
    JSON.stringify({
      messages: [
        ask,
        ...commands.flatMap((command, at) => [
          chatCall(name, { command }, `call_${at}`),
          chatResult("ok", `call_${at}`),
        ]),
      ],
    });
  const REPORT = `infinitary-task-axi report --input '{"text":"Counted: it'\\''s 40.","summary":"40 bolts"}'`;

  it("on both clients' shells, with its arguments, and as no call of the shell itself", () => {
    for (const shell of ["bash", "Bash"]) {
      const sent = body(shell, REPORT);
      expect(providerToolCalls(sent)).toEqual([
        { name: "report", args: { text: "Counted: it's 40.", summary: "40 bolts" } },
      ]);
      expect(toolCallCount(sent, "report")).toBe(1);
      expect(toolCallCount(sent, shell)).toBe(0);
    }
  });

  it("beside the shell call where the line also runs another program", () => {
    const line = "git status && infinitary-task-axi progress --text 'Read the tree.'";
    const sent = body("bash", line, "git log");
    expect(providerToolCalls(sent)).toEqual([
      { name: "bash", args: { command: line } },
      { name: "note_progress", args: { text: "Read the tree." } },
      { name: "bash", args: { command: "git log" } },
    ]);
    expect(toolCallCount(sent, "bash")).toBe(2);
    expect(toolCallCount(sent, "note_progress")).toBe(1);
  });

  it("keeps a JSON flag's text where it names a file, which a shell's command reads", () => {
    const sent = body(
      "bash",
      "infinitary-card-axi emit --title 'Bolts' --actions-json @actions.json",
    );
    expect(providerToolCalls(sent)).toEqual([
      { name: "emit_card", args: { title: "Bolts", actions: "@actions.json" } },
    ]);
  });
});

// Intent: the knowledge gate's "stable and alpha share Knowledge reads, tools, citations and
// purge" (docs/knowledge.md, "Who has it"): the journey reads which tools an alpha's first mate
// holds, and it holds them as commands its instructions list. The reader reads that list only
// where the request offers the command tool, so it never reports a tool a typed request lacks.
describe("firstmateToolNames reads the tools a first mate holds, typed or as commands", () => {
  it("reads the typed tools a request offers", () => {
    const body = JSON.stringify({
      tools: [
        { type: "function", function: { name: "knowledge", parameters: {} } },
        { type: "function", function: { name: "record_knowledge", parameters: {} } },
      ],
      messages: [{ role: "system", content: "Be brief." }],
    });
    expect(firstmateToolNames(body)).toEqual(["knowledge", "record_knowledge"]);
  });

  it.each([
    ["Pi's completions", "", (text: string) => ({ messages: [{ role: "system", content: text }] })],
    [
      "Anthropic's, under the names Claude's client serves",
      CLAUDE_SEAT_TOOL_PREFIX,
      (text: string) => ({ system: [{ type: "text", text }], messages: [] }),
    ],
  ])("reads the listed tools behind the command tool on %s", async (_, prefix, instructions) => {
    const held = await firstmateTools();
    const offered = [`${prefix}${SEAT_COMMAND_TOOL_NAME}`, `${prefix}read_more`];
    const body = JSON.stringify({
      tools: offered.map((name) => ({ name, input_schema: { type: "object" } })),
      ...instructions(`You are the first mate.\n\n${seatCommandsNote(held)}\n\n- Stay brief.`),
    });
    const names = firstmateToolNames(body);
    expect(names).toEqual(expect.arrayContaining(["knowledge", "record_knowledge"]));
    expect([...names].sort()).toEqual(
      [...offered, ...held.map((tool) => tool.name).filter((name) => name !== "read_more")].sort(),
    );
  });

  it("reads no tool off a list while the request offers the typed tools", async () => {
    const body = JSON.stringify({
      tools: [{ type: "function", function: { name: "tasks", parameters: {} } }],
      messages: [{ role: "system", content: seatCommandsNote(await firstmateTools()) }],
    });
    expect(firstmateToolNames(body)).toEqual(["tasks"]);
  });
});

describe("sinceLastUser reads the newest words and the results after them", () => {
  it("on Pi's completions wire", () => {
    const body = JSON.stringify({
      messages: [
        { role: "system", content: "You are a crewmate." },
        { role: "user", content: "older words" },
        { role: "assistant", content: "Done." },
        {
          role: "user",
          content: [
            { type: "text", text: "newest " },
            { type: "text", text: "words" },
          ],
        },
        chatCall("tasks", { text: "meter" }),
        chatResult("first"),
        chatCall("tasks", { text: "gauge" }, "call_2"),
        chatResult("second", "call_2"),
      ],
    });
    const read = sinceLastUser(body);
    expect(read.user).toBe("newest words");
    expect(read.results).toEqual(["first", "second"]);
    expect(read.tail).not.toContain("older words");
    expect(JSON.parse(read.tail)).toHaveLength(5);
  });

  it("on Anthropic's wire, where a result rides a user message of its own and the client adds notes", () => {
    const body = JSON.stringify({
      messages: [
        { role: "user", content: [{ type: "text", text: "older words" }] },
        {
          role: "user",
          content: [
            {
              type: "text",
              text: "<system-reminder>\nToday's date is 2026-11-05.\n</system-reminder>",
            },
            { type: "text", text: "newest words" },
          ],
        },
        {
          role: "assistant",
          content: [{ type: "tool_use", id: "toolu_1", name: "tasks", input: {} }],
        },
        {
          role: "user",
          content: [
            {
              type: "tool_result",
              tool_use_id: "toolu_1",
              content: [{ type: "text", text: "first" }],
            },
            { type: "text", text: "<system-reminder>\nA note.\n</system-reminder>" },
          ],
        },
      ],
    });
    const read = sinceLastUser(body);
    expect(read.user).toContain("newest words");
    expect(read.results).toEqual(["first"]);
  });

  it("reads nothing of a body that is not a request", () => {
    expect(sinceLastUser("not json")).toEqual({ user: "", results: [], tail: "" });
    expect(sinceLastUser(JSON.stringify({ messages: [] }))).toEqual({
      user: "",
      results: [],
      tail: "",
    });
  });
});

describe("servedInstructions reads the instructions in any dialect", () => {
  it.each([
    [
      "Pi's completions",
      {
        messages: [
          { role: "system", content: "Be brief." },
          { role: "user", content: "hi" },
        ],
      },
    ],
    [
      "a developer message",
      { messages: [{ role: "developer", content: [{ type: "text", text: "Be brief." }] }] },
    ],
    ["Responses", { instructions: "Be brief.", input: [] }],
    ["Anthropic's", { system: [{ type: "text", text: "Be brief." }], messages: [] }],
  ])("%s", (_, request) => {
    expect(servedInstructions(JSON.stringify(request)).trim()).toBe("Be brief.");
  });

  it("reads nothing of a body that is not a request", () => {
    expect(servedInstructions("not json")).toBe("");
  });
});

describe("a task's id, read the way a first mate finds it", () => {
  const crew = [
    { task_id: "task-1", title: "Steady the meter", status: "idle" },
    { task_id: "task-2", title: "Steady the meter twice", status: "idle" },
  ];
  const body = JSON.stringify({
    messages: [
      {
        role: "user",
        content: frameServedInput([
          {
            kind: "context",
            body: `[fm-op] context (not the user)\n${encode({ delivery: DELIVERY_COMPLETE, repos: [], crew })}`,
          },
          { kind: "user", origin: "captain", body: "[user]\nhello" },
        ]).text,
      },
    ],
  });

  it("off the context's crew, by its exact title", () => {
    expect(indexTaskId(body, "Steady the meter twice")).toBe("task-2");
    expect(indexTaskId(body, "Steady")).toBeUndefined();
  });

  // The read is the tasks tool's own answer: a list row carries the key and no
  // task id, so a hand-typed row of an older shape sent every journey that
  // starts a filed task to start "missing".
  it("off a tasks list when it is not started: the read, then the call that names its key, then nothing", async () => {
    const start = (task: string) =>
      [{ name: "update_task", args: { task, start_now: true } }] as const;
    expect(lookUpTask("Fix the gauge", [], (task) => [...start(task)])).toEqual({
      calls: [{ name: "tasks", args: { text: "Fix the gauge" } }],
    });
    const planned = (task_id: string, key: string, title: string): TaskQueryRow => ({
      key,
      task_id,
      kind: "work",
      status: "open",
      title,
      project: "INF",
      priority: 2,
      waiting: "Waiting for the first mate’s go · since Dec 5, 9:39 AM",
      updated_at: "2026-12-05T17:39:12.418Z",
    });
    const tasks = createTasksQueryTool(() => ({
      rows: [
        planned("5b9e21c4", "INF-9", "Fix the gauge twice"),
        planned("7c3e9a1f", "INF-8", "Fix the gauge"),
      ],
      total: 2,
    }));
    const read = (await tasks.run({ text: "Fix the gauge" })).text;
    expect(lookUpTask("Fix the gauge", [read], (task) => [...start(task)])).toEqual({
      calls: [...start("INF-8")],
    });
    expect(lookUpTask("Fix the gauge", ["No tasks match."], (task) => [...start(task)])).toEqual({
      calls: [...start("missing")],
    });
    expect(
      lookUpTask("Fix the gauge", [read, "Started."], (task) => [...start(task)]),
    ).toBeUndefined();
  });
});

describe("a started task's id, read off spawn_crewmate's own answer", () => {
  // Scenarios link, steer and file behind the task a spawn names, so this
  // reads the tool's real answer, where the record's key and title follow the id.
  const answer = async (crewmate: "starting" | "queued") => {
    const delegate = {
      commission: async () => ({
        taskId: "7c3e9a1f",
        crewmate,
        key: "INF-8592",
        title: "Ship the gauge",
      }),
    } as unknown as CrewDelegate;
    const spawn = createCrewTools(delegate).find((tool) => tool.name === "spawn_crewmate");
    const result = await spawn?.run({
      title: "Ship the gauge",
      goal: "Ship the gauge.",
      user_words: "ship the gauge",
    });
    return result?.text;
  };

  it("from a recorded task's answer", async () => {
    expect(spawnedTaskOf(await answer("starting"))).toBe("7c3e9a1f");
  });

  it("from a queued task's answer", async () => {
    expect(spawnedTaskOf(await answer("queued"))).toBe("7c3e9a1f");
  });

  it("reads nothing of another tool's answer", () => {
    expect(spawnedTaskOf('Planned INF-8593 "Ship the gauge" (task_id 7c3e9a20)')).toBeUndefined();
  });
});

describe("a crewmate's browser answers, as the browser scripts read them", () => {
  const page =
    'page: Sign in\nrefs: g2\noutline: lines 1-2 of 2\nheading "Sign in" (level 1)\nbutton "Send now" [g2:e4]';

  it("a browser command is one shell call of the task's browser, each word quoted only when it must be", () => {
    expect(browser("click", "g2:e4")).toEqual({
      name: "bash",
      args: { command: `${BROWSER_COMMAND} click g2:e4`, description: "Use this task's browser" },
    });
    expect(browser("fill", "g2:e5", "it's 5 o'clock").args).toMatchObject({
      command: `${BROWSER_COMMAND} fill g2:e5 'it'\\''s 5 o'\\''clock'`,
    });
  });

  it("reads each answer in the browser's own words, a slow one as the one answer it gave", () => {
    const messages = providerMessages(
      JSON.stringify({
        messages: [
          { role: "user", content: "Open the page." },
          chatResult("exit 0\nrunning: open"),
          chatResult(`exit 0\nearlier: Your earlier open finished\n${page}`),
          chatResult(
            'exit 0\npage: Sign in\nrefs: g2\ndid: "Clicked button \\"Send now\\" [g2:e4]."',
          ),
          chatResult('Exit code 1\nerror: "No control has ref g2:e9"'),
          chatResult("README.md\npackage.json"),
        ],
      }),
    );
    expect(toolAnswers(messages)).toEqual([
      page,
      'page: Sign in\nrefs: g2\ndid: Clicked button "Send now" [g2:e4].',
      "No control has ref g2:e9",
      "README.md\npackage.json",
    ]);
    expect(toolAnswers(messages, 4)).toEqual([
      "No control has ref g2:e9",
      "README.md\npackage.json",
    ]);
  });

  it("finds a control's ref in the newest outline of the current book", () => {
    expect(refOf(page, "button", "Send")).toBe("g2:e4");
    expect(refOf(page, "link", "Send")).toBeUndefined();
    const older = 'page: Sign in\nrefs: g1\nbutton "Send now" [g1:e3]';
    const changes = 'refs: g2\ndid: Typed.\n- old line 2: button "Send later" [g2:e7]';
    expect(knownRefOf([older, page, changes], "button", "Send")).toBe("g2:e4");
    expect(knownRefOf([older], "button", "Send")).toBe("g1:e3");
    expect(knownRefOf([older, changes], "button", "Send")).toBeUndefined();
  });

  it("quotes an answer's first sentence", () => {
    expect(firstSentence('did: Clicked button "Send now" [g2:e4]. The page moved.')).toBe(
      'Clicked button "Send now" [g2:e4].',
    );
    expect(firstSentence("exit 0\nThe captain returned control. Take a fresh look.")).toBe(
      "The captain returned control.",
    );
    expect(firstSentence(undefined)).toBe("");
  });

  it("holds a shell job running until its own exit wake comes", () => {
    const receipt = (id: string) => chatResult(backgroundJobReceipt(id));
    const exit = (id: string) => ({
      role: "user",
      content: frameServedInput([
        {
          kind: "wake",
          origin: "agent",
          body: renderWake({
            facts: {
              kind: "job-exit",
              to: "crewmate",
              jobId: id,
              command: "make build",
              exitCode: 0,
              durationMs: 4000,
              tail: "ok",
            },
          }),
        },
      ]).text,
    });
    const body = (...messages: unknown[]) =>
      JSON.stringify({ messages: [{ role: "user", content: "Build it." }, ...messages] });
    expect(shellJobsRunning(body())).toBe(false);
    expect(shellJobsRunning(body(receipt("j1")))).toBe(true);
    expect(shellJobsRunning(body(receipt("j1"), exit("j2")))).toBe(true);
    expect(shellJobsRunning(body(receipt("j1"), exit("j1")))).toBe(false);
    expect(shellJobsRunning(body(receipt("j1"), receipt("j2"), exit("j1")))).toBe(true);
  });

  it("reads a browser job's end at its exit or at the wake that says the quit stopped it", () => {
    const command = `${BROWSER_COMMAND} wait 'Booking confirmed'`;
    const end = (jobId: string, ended: "exit" | "quit") =>
      renderWake({
        facts: {
          kind: "job-exit",
          to: "crewmate",
          jobId,
          command,
          durationMs: 4000,
          ...(ended === "exit"
            ? { exitCode: 1, tail: "error: No browser is open for this task." }
            : { exitCode: null, interrupted: "quit" as const }),
        },
      });
    const read = (...messages: unknown[]) =>
      browserShellMessages(
        providerMessages(
          JSON.stringify({ messages: [{ role: "user", content: "Watch the page." }, ...messages] }),
        ),
      );
    const receipt = chatResult(backgroundJobReceipt("j1"));
    expect(read(receipt).pending).toBe(true);
    expect(read(receipt, { role: "user", content: end("j2", "quit") }).pending).toBe(true);
    const exited = read(receipt, { role: "user", content: end("j1", "exit") });
    expect(exited.pending).toBe(false);
    expect(exited.readings.at(-1)).toEqual({
      role: "tool",
      text: "error: No browser is open for this task.",
    });
    const stopped = read(receipt, { role: "user", content: end("j1", "quit") });
    expect(stopped.pending).toBe(false);
    expect(stopped.readings.at(-1)).toEqual({ role: "tool", text: end("j1", "quit") });
  });
});

describe("the models.json a journey points the app at the stand-in with", () => {
  it("defines the mock model under its own provider", () => {
    expect(JSON.parse(mockModelsJson(4321))).toEqual({
      providers: {
        [MOCK_PROVIDER_ID]: {
          name: "Mock provider",
          baseUrl: "http://127.0.0.1:4321/v1",
          api: "openai-completions",
          apiKey: "mock-key",
          models: [{ id: MOCK_MODEL_ID, name: "Mock model", input: ["text", "image"] }],
        },
      },
    });
  });

  it("points a key-signed provider at the stand-in and defines nothing else", () => {
    expect(JSON.parse(mockProviderOverrideModelsJson(4321))).toEqual({
      providers: { openrouter: { baseUrl: "http://127.0.0.1:4321/v1" } },
    });
    expect(JSON.parse(mockProviderOverrideModelsJson(4321, "xai"))).toEqual({
      providers: { xai: { baseUrl: "http://127.0.0.1:4321/v1" } },
    });
  });
});

// The stand-in first mate names the captain's message its turn carries on its
// own calls, as the served ask_id sentence asks beside any wake (INF-11307). A
// form it cannot read, or an earlier message it takes for the turn's, leaves
// its calls unnamed or naming the wrong message.
describe("newestOpenAsk names the message the served turn carries", () => {
  // The rows and note as a first mate context served them on a journey run.
  const inTurn = { ask_id: "5ca3c26b", sent: "2026-12-10T21:16:35.896Z", state: IN_TURN };
  const earlier = { ask_id: "63871d90", sent: "2026-12-10T21:16:34.792Z", state: "working" };
  const earlierRunning = { ...earlier, running: ["SCR-1: Read the gas meter"] };
  const note =
    "open_asks lists the captain's messages not yet answered on a card they accepted, one per row by ask_id, at most the newest 12, by when each was sent; their words are in your conversation. A row leaves when its message ends or newer ones push it past the listed few. Each ends on its own accepted answering card; two messages about one task can end on the same card. open_work reads every one, with its words.";
  /** The contexts as the stand-in reads them: user turns inside a chat request's JSON body. */
  const served = (...contexts: Record<string, unknown>[]) =>
    JSON.stringify({
      messages: contexts.map((fields) => ({
        role: "user",
        content: `[fm-op] context (not the user)\n${encode({ ...fields, as_of: "2026-12-10T21:16:36.499Z" })}`,
      })),
    });
  const complete = (rows: unknown[]) => ({
    delivery: DELIVERY_COMPLETE,
    open_asks_note: note,
    open_asks: rows,
  });
  const changes = (open_asks: Record<string, unknown>) => ({
    delivery: DELIVERY_CHANGES,
    open_asks,
  });

  it.each([
    ["whole, as a table", complete([inTurn, earlier])],
    ["whole, as a list", complete([inTurn, earlierRunning])],
    ["changed rows, as a table", changes({ changed: [inTurn, earlier] })],
    ["changed rows, as a list", changes({ changed: [inTurn, earlierRunning] })],
  ])("%s", (_form, fields) => {
    expect(newestOpenAsk(served(fields))).toBe("5ca3c26b");
  });

  it("keeps the in-turn message an earlier context listed when a later one changes only an earlier row", () => {
    // The journey's conversation: the reader's start, answered and gone; the
    // carry question and the meter message; then only the carry row changes.
    const started = { ask_id: "aa009ef0", sent: "2026-12-10T21:16:30.112Z", state: IN_TURN };
    const waiting = { ...earlier, state: "waiting on the captain: card card-fm-1-07831d" };
    expect(
      newestOpenAsk(
        served(
          complete([started]),
          changes({ changed: [inTurn, earlier], removed: ["aa009ef0"] }),
          changes({ changed: [waiting] }),
        ),
      ),
    ).toBe("5ca3c26b");
  });

  // INF-16820: a fold's complete context lists the messages as lines, in their own section.
  it("reads the lines a context after a fold lists, until a row takes a line's place", () => {
    const words = "Read the gas meter, then the water meter";
    const line = { ask_id: "5ca3c26b", words, state: IN_TURN };
    const older = { ask_id: "0b1c2d3e", words: "Oil the hinge", state: IN_TURN };
    const folded = {
      delivery: DELIVERY_COMPACT,
      open_asks_note: note,
      open_ask_lines: [
        line,
        older,
        { ask_id: earlier.ask_id, words: "Carry the crates", state: earlier.state },
      ],
    };
    const started = { ask_id: "aa009ef0", sent: "2026-12-10T21:16:30.112Z", state: IN_TURN };
    expect(newestOpenAsk(served(complete([started]), folded))).toBe("5ca3c26b");
    expect(
      newestOpenAsk(served(folded, changes({ changed: [{ ...inTurn, state: "working" }] }))),
    ).toBe("0b1c2d3e");
    expect(newestOpenAsk(served(folded, changes({ removed: ["5ca3c26b"] })))).toBe("0b1c2d3e");
  });

  // askCapture.ts cuts ids from a UUID's hex digits, so some read as a
  // number (all digits, or digits around one e) and the encoder quotes them.
  it.each(["12345678", "1234e567"])("reads an id the encoder quotes, %s", (ask_id) => {
    const quoted = { ...inTurn, ask_id, sent: "2026-12-10T21:16:36.020Z" };
    expect(newestOpenAsk(served(complete([quoted, earlier])))).toBe(ask_id);
    expect(newestOpenAsk(served(complete([quoted, earlierRunning])))).toBe(ask_id);
    expect(newestOpenAsk(served(complete([quoted, inTurn]), changes({ removed: [ask_id] })))).toBe(
      "5ca3c26b",
    );
  });

  it("names none when no message is in the turn, or the in-turn one was removed", () => {
    expect(newestOpenAsk(served(complete([earlier])))).toBeUndefined();
    expect(
      newestOpenAsk(served(complete([inTurn, earlier]), changes({ removed: ["5ca3c26b"] }))),
    ).toBeUndefined();
  });
});

// Intent: INF-15557's ask, "Give the scripted stand-in model one translation that writes each
// scripted typed call as the command line the session is served": the scripts keep reading a
// call and its answer as its tool gives them, whatever shape the command prints.
describe("asScripted reads a command a script's call was written as back as that call", () => {
  const RUNS = {
    status: 200,
    ok: true,
    body: { workflow_runs: [{ id: 7, status: "completed", conclusion: "failure" }] },
  };
  const read = {
    path: "/repos/acme/site/actions/runs",
    fields: ["workflow_runs.id", "workflow_runs.status"],
  };
  /** What `infinitary-forge-axi read` prints of the read's answer in a Pi crewmate's shell. */
  const printed = () => {
    const shaped = shapeAppToolAnswer(
      "infinitary-forge-axi",
      "read",
      "github_read",
      read,
      JSON.stringify(RUNS),
    );
    return `exit 0\n${encode({ ...shaped.data, help: ["Read one run by its id"] })}\n`;
  };

  it("names the call's tool and gives the answer its tool gave, with no exit code or help", () => {
    const body = JSON.stringify({
      messages: [
        { role: "user", content: "find the failed run" },
        chatCall("bash", {
          command: `infinitary-forge-axi read --input '${JSON.stringify(read)}'`,
        }),
        chatResult(printed()),
      ],
    });
    expect(printed()).not.toContain('"workflow_runs"');
    const scripted = asScripted(body);
    expect(providerToolCalls(scripted)).toEqual([{ name: "github_read", args: read }]);
    const { messages } = JSON.parse(scripted) as { messages: { content: string }[] };
    expect(JSON.parse(messages[2]!.content)).toEqual(RUNS);
  });

  it("leaves a line a script wrote with flags, and its answer, as they were", () => {
    const body = JSON.stringify({
      messages: [
        { role: "user", content: "find the failed run" },
        chatCall("bash", { command: "infinitary-forge-axi read --path /repos/acme/site" }),
        chatResult(printed()),
      ],
    });
    expect(asScripted(body)).toBe(body);
  });

  it("leaves a first mate's prose that holds a colon as its tool said it", () => {
    const shown = "Card shown: Directions kept (card-fm-1-f89e0c)";
    const command = `infinitary-card-axi emit --input '{"title":"Directions kept"}'`;
    const scripted = asScripted(
      JSON.stringify({
        messages: [chatCall(SEAT_COMMAND_TOOL_NAME, { command }), chatResult(shown)],
      }),
    );
    expect(providerToolCalls(scripted)).toEqual([
      { name: "emit_card", args: { title: "Directions kept" } },
    ]);
    expect(providerMessages(scripted).at(-1)?.text).toBe(shown);
  });
});

// Intent: the same ask. A command that outlasts the shell's limit keeps its answer for that
// command's next run (docs/axi-commands.md), so a script that took "still answering" for the
// answer went on without the facts its next call needs.
describe("a slow app command's answer reaches the script that made the call", () => {
  const CHANGE = "infinitary-change-axi";
  const line = (verb: string, input: unknown) =>
    `${CHANGE} ${verb} --input '${JSON.stringify(input)}'`;
  const CHECK = line("check", { pull: 151 });
  const PREPARE = line("prepare", { story: { why: ["The meter should read on time."] } });
  const reply = (verb: string, given: Parameters<typeof renderAppToolReply>[2]) =>
    `exit 0\n${renderAppToolReply(CHANGE, verb, given, [])}`;
  const RUNNING = reply("check", { kind: "running", command: "check" });
  const BUSY =
    'exit 1\nerror: "Your earlier check is still running, so this command was not run"\ncode: BUSY\n';
  const kept = (verb: string, text: string) =>
    reply(verb, { kind: "earlier", command: "check", answer: { text } });
  /** What the command run alone opens with (`answerTaskAxiLine`, `src/core/axi/cli.ts`). */
  const HEADER = `exit 0\nbin: /Applications/Infinitary.app/Contents/Resources/axi-bin/${CHANGE}\ndescription: "Prepare change stories, open pull or merge requests, check CI status, and show merge cards."\n`;
  const keptAlone = (text: string) => kept(CHANGE, text).replace("exit 0\n", HEADER);
  /** The command run alone when the app keeps no answer for it. */
  const NOTHING_KEPT = `${HEADER}command: ${CHANGE}\nverbs[4]: prepare,open,check,merge-card\n`;
  const PREPARED = "Prepared presentation 1.";
  const answer = (verb: string, text: string) => reply(verb, { kind: "answer", answer: { text } });

  type Leg = { command: string; printed: string }[];
  /** The conversation after each leg's calls and results, as each client sends it. */
  const dialects = {
    chat: (legs: Leg[]) => ({
      messages: legs.flatMap((leg, at) => [
        {
          role: "assistant",
          content: null,
          tool_calls: leg.map(({ command }, n) => ({
            id: `call_${at}_${n}`,
            type: "function",
            function: { name: "bash", arguments: JSON.stringify({ command }) },
          })),
        },
        ...leg.map(({ printed }, n) => chatResult(printed, `call_${at}_${n}`)),
      ]),
    }),
    messages: (legs: Leg[]) => ({
      messages: legs.flatMap((leg, at) => [
        {
          role: "assistant",
          content: leg.map(({ command }, n) => ({
            type: "tool_use",
            id: `toolu_${at}_${n}`,
            name: "Bash",
            input: { command },
          })),
        },
        {
          role: "user",
          content: leg.map(({ printed }, n) => ({
            type: "tool_result",
            tool_use_id: `toolu_${at}_${n}`,
            content: printed,
          })),
        },
      ]),
    }),
    responses: (legs: Leg[]) => ({
      input: legs.flatMap((leg, at) => [
        ...leg.map(({ command }, n) => ({
          type: "function_call",
          call_id: `call_${at}_${n}`,
          name: "bash",
          arguments: JSON.stringify({ command }),
        })),
        ...leg.map(({ printed }, n) => ({
          type: "function_call_output",
          call_id: `call_${at}_${n}`,
          output: printed,
        })),
      ]),
    }),
  };

  describe.each(Object.entries(dialects))("on the %s wire", (_, request) => {
    const read = (legs: Leg[]) => {
      const body = JSON.stringify(request(legs));
      const scripted = asScripted(body);
      return {
        next: slowCommandStep(body, false),
        calls: providerToolCalls(scripted).map((call) => call.name),
        answers: providerMessages(scripted).flatMap((message) =>
          message.role === "tool" ? [message.text] : [],
        ),
      };
    };

    it("runs the command alone until its answer comes, then gives the call that answer", () => {
      const slow: Leg[] = [[{ command: CHECK, printed: RUNNING }]];
      expect(read(slow).next).toBe(CHANGE);
      slow.push([{ command: CHANGE, printed: BUSY }]);
      expect(read(slow).next).toBe(CHANGE);
      slow.push([{ command: CHANGE, printed: keptAlone("No checks yet.") }]);
      expect(read(slow)).toEqual({
        next: undefined,
        calls: ["check_change"],
        answers: ["No checks yet."],
      });
    });

    // Intent: the same ask. After a report of its own, a journey's own slow integrations line
    // lost the answer the stand-in had read for it, and the crewmate reported a bare listing.
    it("gives a line the script wrote itself its slow answer too", () => {
      const own = `${CHANGE} check --pull 151`;
      const slow: Leg[] = [
        [{ command: own, printed: RUNNING }],
        [{ command: CHANGE, printed: keptAlone("No checks yet.") }],
      ];
      const brought = "result: No checks yet.\n";
      expect(read(slow)).toEqual({ next: undefined, calls: ["check_change"], answers: [brought] });
      const after = [[{ command: PREPARE, printed: answer("prepare", PREPARED) }], ...slow];
      expect(read(after)).toEqual({
        next: undefined,
        calls: ["prepare_change", "check_change"],
        answers: [PREPARED, brought],
      });
    });

    // Intent: the same ask. A share's script reads its slow draft with `status`; run again, that
    // line answered "not sent" in the draft's place, and the journey's card said it was blocked.
    it("leaves a share's script the kept draft its own status line read", () => {
      const running = "exit 0\nrunning: draft\n";
      const brought =
        'exit 0\nearlier: "Your earlier draft finished, so this command was not run; run it again if you still need it"\nask: waccf3f7763ef6\n';
      expect(
        read([
          [
            {
              command: `cp -R ./clock ./tokyo && ${SHARE_COMMAND} draft --folder ./tokyo`,
              printed: running,
            },
          ],
          [{ command: `${SHARE_COMMAND} status`, printed: brought }],
        ]),
      ).toMatchObject({ next: undefined, answers: [running, brought] });
    });

    // Intent: the same ask. Under load Pi's shell moved the read to the background, and the
    // panel build's journey went on without its answer, so its place never ran.
    it("reads again after the shell moved the read to the background", () => {
      const slow: Leg[] = [
        [{ command: CHECK, printed: RUNNING }],
        [{ command: CHANGE, printed: backgroundJobReceipt("3fc941ff", undefined, true) }],
      ];
      expect(read(slow).next).toBe(CHANGE);
      slow.push([{ command: CHANGE, printed: keptAlone("No checks yet.") }]);
      expect(read(slow)).toEqual({
        next: undefined,
        calls: ["check_change"],
        answers: ["No checks yet."],
      });
    });

    // Intent: the same ask. On a busy Mac the app gave the kept answer to the read the shell had
    // moved, so the next read found nothing, and the merge request journey's script opened its
    // change with no story (request-merge.spec.ts).
    it("waits for the read the shell moved when the next one finds nothing kept", () => {
      const receipt = backgroundJobReceipt("6cce0121", undefined, true);
      const moved = request([
        [{ command: CHECK, printed: RUNNING }],
        [{ command: CHANGE, printed: receipt }],
        [{ command: CHANGE, printed: NOTHING_KEPT }],
      ]) as { messages?: unknown[]; input?: unknown[] };
      expect(slowCommandStep(JSON.stringify(moved), false)).toBe("");

      const end = renderWake({
        facts: {
          kind: "job-exit",
          to: "crewmate",
          jobId: "6cce0121",
          command: CHANGE,
          exitCode: 0,
          durationMs: 8_000,
          tail: keptAlone("No checks yet.").replace("exit 0\n", ""),
        },
      });
      (moved.messages ?? moved.input)?.push({ role: "user", content: end });
      const body = JSON.stringify(moved);
      expect(slowCommandStep(body, false)).toBeUndefined();
      expect(
        providerMessages(asScripted(body)).filter((message) => message.role !== "assistant"),
      ).toEqual([{ role: "tool", text: "No checks yet." }]);
    });

    it("runs a refused call again after the shell moved the one before it to the background", () => {
      const receipt = backgroundJobReceipt("3fc941ff", undefined, true);
      const slow: Leg[] = [
        [{ command: CHECK, printed: receipt }],
        [{ command: PREPARE, printed: BUSY }],
      ];
      expect(read(slow).next).toBe(CHANGE);
      slow.push([{ command: CHANGE, printed: keptAlone("No checks yet.") }]);
      expect(read(slow).next).toBe(PREPARE);
      slow.push([{ command: PREPARE, printed: answer("prepare", PREPARED) }]);
      expect(read(slow)).toEqual({
        next: undefined,
        calls: ["check_change", "prepare_change"],
        answers: ["No checks yet.", PREPARED],
      });
    });

    // Intent: INF-21321. A restart journey's report took eight seconds on a hosted Mac; its script
    // took the receipt for the report, ended its turn, and the report landed after it.
    describe("when the shell moved the call itself to the background", () => {
      const receipt = backgroundJobReceipt("208591c7", undefined, true);
      const ended = (printed: string, interrupted?: "quit") =>
        renderWake({
          facts: {
            kind: "job-exit",
            to: "crewmate",
            jobId: "208591c7",
            command: CHECK,
            exitCode: 0,
            durationMs: 8_000,
            ...(interrupted ? { interrupted } : { tail: printed.replace(/^exit 0\n/, "") }),
          },
        });
      const CHECKED = answer("check", "No checks yet.");
      /** The call, `waits` lines the stand-in ran meanwhile, then each message the app served. */
      const conversation = (
        waits: string[],
        served: string[],
        call: Record<string, unknown> = { command: CHECK },
      ) => {
        const body = request([
          [{ command: CHECK, printed: receipt }],
          ...waits.map((printed) => [{ command: WAIT_LINE, printed }]),
        ]) as { messages?: unknown[]; input?: unknown[] };
        (body.messages ?? body.input)?.push(
          ...served.map((content) => ({ role: "user", content })),
        );
        const quoted = (given: unknown) => JSON.stringify(given);
        const text = quoted(body);
        // Chat and Responses carry a call's arguments as text, Anthropic's messages as they are.
        return text
          .replace(quoted(quoted({ command: CHECK })), quoted(quoted(call)))
          .replace(`"input":${quoted({ command: CHECK })}`, `"input":${quoted(call)}`);
      };
      const heard = (body: string) =>
        providerMessages(asScripted(body)).filter((message) => message.role !== "assistant");

      it("waits for its end, then gives the call what it printed, in the turn that made it", () => {
        expect(slowCommandStep(conversation(["exit 0\n"], []), true)).toBe(WAIT_LINE);
        const told = conversation(["exit 0\n", "exit 0\n"], [ended(CHECKED)]);
        expect(slowCommandStep(told, true)).toBeUndefined();
        expect(heard(told)).toEqual([{ role: "tool", text: "No checks yet." }]);
        expect(providerToolCalls(asScripted(told)).map((call) => call.name)).toEqual([
          "check_change",
        ]);
      });

      it("ends a turn that heard of no end in all its waits", () => {
        const waits = Array.from({ length: MOST_WAITS }, () => "exit 0\n");
        expect(slowCommandStep(conversation(waits.slice(1), []), true)).toBe(WAIT_LINE);
        expect(slowCommandStep(conversation(waits, []), true)).toBe("");
      });

      // Intent: the same ask. A question that reached a reader while its report still ran was
      // answered with silence, then hidden behind the message that said the report had landed.
      it("asks the script about a message that starts another turn meanwhile", () => {
        const question = { role: "user", text: "Which base?" };
        const asked = conversation([], [question.text]);
        expect(slowCommandStep(asked, false)).toBeUndefined();
        expect(heard(asked)).toEqual([{ role: "tool", text: receipt }, question]);
        expect(heard(conversation([], [question.text, ended(CHECKED)]))).toEqual([
          { role: "tool", text: "No checks yet." },
          question,
        ]);
      });

      // Intent: the same ask. A reviewer read the assignment under its report's end as a new one,
      // and sent its first findings again after it had passed the change.
      it("leaves out what the app adds to a message that only says it ended", () => {
        const open = `${PENDING_RESPONSES_OPENING}INF-1 after context loss):\nreq-1: Which base?${PENDING_RESPONSES_END}`;
        const assignment =
          "\n\nCurrent review assignment (supersedes earlier heads):\nRead the new version.";
        for (const added of [open, assignment, open + assignment])
          expect(heard(conversation([], [`${ended(CHECKED)}${added}`]))).toEqual([
            { role: "tool", text: "No checks yet." },
          ]);
        const handed = `Host handoff from INF-2.${assignment}`;
        expect(heard(conversation([], [`${ended(CHECKED)}\n\n${handed}`]))).toEqual([
          { role: "tool", text: "No checks yet." },
          { role: "user", text: handed },
        ]);
      });

      it("leaves the other words of the message that says it ended", () => {
        expect(heard(conversation([], [`${ended(CHECKED)}\n\nAlso name the base.`]))).toEqual([
          { role: "tool", text: "No checks yet." },
          { role: "user", text: "Also name the base." },
        ]);
      });

      it("reads the kept answer of one that ended still answering", () => {
        expect(slowCommandStep(conversation([], [ended(RUNNING)]), false)).toBe(CHANGE);
      });

      it("waits for a wait the shell moved to the background too", () => {
        const late = conversation(
          [backgroundJobReceipt("91c72085", undefined, true)],
          [ended(CHECKED)],
        );
        expect(slowCommandStep(late, true)).toBe(WAIT_LINE);
      });

      it("tells the script when a quit cut the command off, and waits no more", () => {
        const cut = ended("", "quit");
        const body = conversation([], [cut]);
        expect(slowCommandStep(body, true)).toBeUndefined();
        expect(heard(body)).toEqual([
          { role: "tool", text: receipt },
          { role: "user", text: cut },
        ]);
      });

      it("goes on from the receipt of a line its script ran in the background", () => {
        const body = conversation([], [], { command: CHECK, background: true });
        expect(slowCommandStep(body, true)).toBeUndefined();
        expect(heard(body)).toEqual([{ role: "tool", text: receipt }]);
      });
    });

    it.each([
      ["was told the first still runs", BUSY, true],
      ["was handed the first one's answer", kept("prepare", "No checks yet."), false],
    ])("runs again a call that %s, and gives each call its own answer", (_case, second, busy) => {
      const slow: Leg[] = [
        [
          { command: CHECK, printed: RUNNING },
          { command: PREPARE, printed: second },
        ],
      ];
      if (busy) {
        expect(read(slow).next).toBe(CHANGE);
        slow.push([{ command: CHANGE, printed: keptAlone("No checks yet.") }]);
      }
      expect(read(slow).next).toBe(PREPARE);
      slow.push([{ command: PREPARE, printed: answer("prepare", PREPARED) }]);
      expect(read(slow)).toEqual({
        next: undefined,
        calls: ["check_change", "prepare_change"],
        answers: ["No checks yet.", PREPARED],
      });
    });

    it("reads calls sent one by one as the one batch, with a steer between them after it", () => {
      const body = request([
        [{ command: CHECK, printed: answer("check", "No checks yet.") }],
        [{ command: PREPARE, printed: answer("prepare", PREPARED) }],
      ]) as { messages?: unknown[]; input?: unknown[] };
      // The stand-in's ids: the second call goes on from the first request's answer.
      const renumbered = JSON.parse(JSON.stringify(body).replaceAll("_1_0", "_0_1"));
      const items = renumbered.messages ?? renumbered.input;
      items.splice(2, 0, { role: "user", content: "Also name the base." });
      const read = providerMessages(asScripted(JSON.stringify(renumbered)));
      expect(read.filter((message) => message.role !== "assistant")).toEqual([
        { role: "tool", text: "No checks yet." },
        { role: "tool", text: PREPARED },
        { role: "user", text: "Also name the base." },
      ]);
    });

    // Intent: the same ask. A journey that opened the app again had its new call's answer read
    // among the calls of before, so its script saw no answer and made the call again.
    it("keeps a reopened app's call in its own turn, though its stand-in counts from one again", () => {
      const legs: Leg[] = [
        [{ command: CHECK, printed: answer("check", "No checks yet.") }],
        [{ command: PREPARE, printed: answer("prepare", PREPARED) }],
      ];
      const kind = JSON.stringify(request(legs)).includes("toolu_") ? "toolu" : "call";
      const body = JSON.parse(
        JSON.stringify(request(legs))
          .replaceAll(`${kind}_0_0`, scriptedCallId(kind, "0a1b2c3d", 1, 0))
          .replaceAll(`${kind}_1_0`, scriptedCallId(kind, "4e5f6071", 1, 0)),
      ) as { messages?: unknown[]; input?: unknown[] };
      (body.messages ?? body.input)?.splice(2, 0, { role: "user", content: "Prepare it." });
      const read = providerMessages(asScripted(JSON.stringify(body)));
      expect(read.filter((message) => message.role !== "assistant")).toEqual([
        { role: "tool", text: "No checks yet." },
        { role: "user", text: "Prepare it." },
        { role: "tool", text: PREPARED },
      ]);
    });

    it("gives the call its refusal, without the words about when it came", () => {
      const refused =
        'exit 1\nerror: "Your earlier check finished, so this infinitary-change-axi was not run; run it again if you still need it: No pull request: #151 is not open."\ncode: REFUSED\n';
      const { next, answers } = read([
        [{ command: CHECK, printed: RUNNING }],
        [{ command: CHANGE, printed: refused }],
      ]);
      expect(next).toBeUndefined();
      expect(answers).toEqual(["No pull request: #151 is not open."]);
    });
  });
});
