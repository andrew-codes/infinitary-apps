import type { SummaryPoint } from "@shared/summaryPoint";
import { describe, expect, it, vi } from "vitest";
import {
  endTurn,
  type FakeCrewmate,
  fakeCrewmate,
  fakeCrewTimersEachTest,
  intentOf,
  type SetupExtras,
  setup,
  tick,
} from "../../../tests/helpers/crewHarness";
import { fakeBinding } from "../../../tests/helpers/fakeSession";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { APP_TOOL_COMMANDS, appCommandDescription, isBridgedAppTool } from "../axi/appToolRegistry";
import { DISTINCTIVE_BRIDGED_APP_TOOLS } from "../axi/appToolWords";
import { READER_RECORD_REFUSAL, sandboxedCrewSpec } from "../axi/crewCommandTool";
import { compactionNow } from "../session/compaction";
import type { SessionBinding } from "../session/session";
import type { BoundTool } from "../session/tools";
import { AgentSql } from "../sql/agentSql";
import { seedProject } from "../workspace/seedProject";
import { SUPERVISOR_STEER } from "./crewRuntime";

// Intent: INF-9584's approved plan, part 6 (`switch`), and direction d:d-ujycf8:
// every crewmate reaches the app's tools only as commands. One with a shell is
// served no bridged app tool, its shell holds them as commands, and its prompt
// carries one line per command and names commands.

fakeCrewTimersEachTest();

type Backend = "pi" | "claude" | "antigravity";

async function opened(
  backend: Backend,
  reader = false,
  summaryPoint?: () => SummaryPoint,
  crewmates: FakeCrewmate[] = [],
  channel = true,
  extras: Pick<SetupExtras, "programProcess" | "agentSql"> = {},
) {
  const crewmate = fakeCrewmate();
  const granted: { taskId: string; tools: string[] }[] = [];
  const h = setup(crewmate, {
    crewmates,
    ...extras,
    alsoServes: ["claude", "antigravity"],
    bind: async (accountId): Promise<SessionBinding> =>
      backend === "pi" ? fakeBinding(accountId) : { backend, accountId: accountId ?? "acct" },
    ...(channel
      ? {
          taskCommands: {
            grant: (taskId: string) => ({
              env: { INFINITARY_AXI_KEY: `/channel/${taskId}.key` },
              path: [],
            }),
            grantAppTools: (taskId: string, tools: readonly BoundTool[]) => {
              granted.push({ taskId, tools: tools.map((tool) => tool.name) });
              return {
                env: { INFINITARY_AXI_KEY: `/channel/${taskId}.key` },
                path: ["/app/axi-bin"],
              };
            },
          },
        }
      : {}),
    ...(summaryPoint ? { summaryPoint } : {}),
    // A reader's own reads: the web, and the captain's integrations under its task's rules.
    ...(reader
      ? {
          webRead: async () => "The page reads: meter readings keep their unit.",
          integrations: {
            forReader: () => ({
              list: async () => [],
              show: async () => ({ refused: true, text: "No such integration." }),
              call: async () => ({ text: "No such integration." }),
            }),
          } as unknown as NonNullable<Parameters<typeof setup>[1]>["integrations"],
        }
      : {}),
  });
  seedProject(h.db, {
    id: "meterlab",
    name: "Meterlab",
    path: scratchDir("inf-app-commands-"),
    origin: "https://github.com/octo/meterlab.git",
    delivery: "queue-pr",
  });
  await h.supervisor.intake.commission({
    title: "Load saved readings whole",
    intent: {
      ...intentOf("a saved meter reading loses its unit"),
      ...(reader ? { constraints: [{ kind: "read-only" as const }] } : {}),
    },
    repoId: "meterlab",
    shape: reader ? { unsafe_data_reader: true } : { kind: "fix" },
  });
  await vi.waitFor(() => expect(crewmate.promptCalls).toHaveLength(1));
  const spec = h.sessionSpecs.at(-1);
  if (!spec) throw new Error("no session opened");
  return { spec, granted, brief: crewmate.promptCalls[0] ?? "", h, crewmate };
}

const served = (tools: readonly BoundTool[]) => tools.map((tool) => tool.name);
const BRIDGED_COUNT = APP_TOOL_COMMANDS.reduce((sum, def) => sum + def.verbs.length, 0);
const mentions = (text: string) =>
  DISTINCTIVE_BRIDGED_APP_TOOLS.filter((name) => new RegExp(`\\b${name}\\b`).test(text));

describe.each<Backend>(["pi", "claude", "antigravity"])("a %s crewmate", (backend) => {
  it("holds its bridged tools only as commands", async () => {
    const { spec, granted, brief } = await opened(backend);
    const bridged = served(spec.appCommands ?? []);
    expect(served(spec.tools).filter(isBridgedAppTool)).toEqual([]);
    expect(served(spec.tools)).not.toContain("app_command");
    expect(bridged).toEqual(
      expect.arrayContaining(["report", "emit_card", "tasks", "note_progress", "guide"]),
    );
    expect(bridged.filter((name) => !isBridgedAppTool(name))).toEqual([]);
    expect([...(granted[0]?.tools ?? [])].sort()).toEqual([...bridged].sort());
    expect(bridged.length).toBeLessThanOrEqual(BRIDGED_COUNT);
    // A command's line describes only the verbs the seat holds (INF-11054 item 7).
    for (const def of APP_TOOL_COMMANDS.filter((d) =>
      d.verbs.some((v) => bridged.includes(v.tool)),
    )) {
      const held = def.verbs.filter((v) => bridged.includes(v.tool)).map((v) => v.verb);
      expect(spec.instructions.base).toContain(
        `\`${def.command}\`: ${appCommandDescription(def, held)}\n`,
      );
      // Each held verb has its call template (INF-13056, part `call-templates`), but a guide's,
      // whose whole command the prompt names beside its moment.
      for (const verb of held.filter((v) => v !== "guide"))
        expect(spec.instructions.base).toContain(`  - \`${def.command} ${verb}`);
    }
    expect(spec.instructions.base).toContain(
      '  - `infinitary-task-axi report --text "<The report: outcome first, then what you verified; plain prose>" --summary "<summary>" [--check-back-minutes <minutes> --check-back-waiting-for "<What you wait for.>"] [--needs-firstmate "<needs_firstmate>"]`',
    );
    expect(spec.instructions.base).not.toContain("before first use");
    expect(mentions(spec.instructions.base)).toEqual([]);
    expect(mentions(brief)).toEqual([]);
    expect(brief).toContain("infinitary-change-axi open");
  });
});

// Intent: INF-15538's approved plan, part 6 (`shell-less`): an unsafe data reader and a crewmate
// whose computer has no task channel are served the app's commands through one command tool over
// exactly the tools they hold, never a shell or a grant.
describe.each<Backend>(["pi", "claude"])("a %s seat with no task channel", (backend) => {
  const toolName = backend === "claude" ? "mcp__infinitary__app_command" : "app_command";

  it("is a reader served its tools through its command tool, reading no file", async () => {
    const on = await opened(backend, true);
    const bridged = served(on.spec.appCommands ?? []);
    expect(bridged).toEqual(
      expect.arrayContaining(["report", "web_read", "integrations", "use_integration"]),
    );
    expect(served(on.spec.tools).filter(isBridgedAppTool)).toEqual([]);
    expect(served(on.spec.tools).at(-1)).toBe("app_command");
    expect(on.spec.appCommandTool).toBe(true);
    expect(on.spec.shell).toBeUndefined();
    expect(on.granted).toEqual([]);
    const prompt = on.spec.instructions.base;
    expect(prompt).toContain(
      `The app's tools for this task are commands you run with your \`${toolName}\` tool, never a shell`,
    );
    expect(prompt).toContain("  - `infinitary-app-axi web-read");
    expect(prompt).not.toContain("@file");
    expect(on.brief).toContain("the app's commands run only through your command tool");
    expect(mentions(prompt)).toEqual([]);
    expect(mentions(on.brief)).toEqual([]);
  });

  // Formal verification (bounded check), the rule of readerCommandTool.bounded.test.ts at the
  // seat: a bare command, which a crewmate's tool answers with its task's state, shows a reader
  // none, since a reader reads neither its status nor its open cards.
  it("shows a reader's bare command no task state, as it shows a crewmate's", async () => {
    const reader = await opened(backend, true);
    const crewmate = await opened(backend, false, undefined, [], false);
    for (const command of ["infinitary-task-axi", "infinitary-card-axi"]) {
      const answer = async (seat: typeof reader) => {
        const tool = seat.spec.tools.find((each) => each.name === "app_command");
        if (!tool) throw new Error("no command tool");
        return (await tool.run({ command }, new AbortController().signal)).text;
      };
      expect(await answer(crewmate), command).toContain("openCards");
      expect(await answer(reader), command).not.toContain("openCards");
    }
  });

  // Intent: INF-16678's approved plan, part review-window-reads: "An unsafe data reader is
  // refused both reads, and the refusal says what passes", at the seat its fence wires.
  it("refuses a reader's review window reads at its seat, saying what passes", async () => {
    const reader = await opened(backend, true);
    expect(served(reader.spec.appCommands ?? [])).not.toContain("conversation");
    const tool = reader.spec.tools.find((each) => each.name === "app_command");
    if (!tool) throw new Error("no command tool");
    for (const command of [
      "infinitary-task-axi conversation --since 7",
      "infinitary-task-axi tasks --since 7",
    ]) {
      const answer = await tool.run({ command }, new AbortController().signal).then(
        (done) => done.text,
        (error: unknown) => (error instanceof Error ? error.message : String(error)),
      );
      expect(answer, command).toContain(READER_RECORD_REFUSAL);
      expect(answer, command).toContain("code: REFUSED");
    }
  });

  it("is a crewmate whose computer opened no channel served its tools through its command tool", async () => {
    const withChannel = await opened(backend);
    const { spec, granted } = await opened(backend, false, undefined, [], false);
    expect(served(spec.tools).filter(isBridgedAppTool)).toEqual([]);
    expect(served(spec.tools)).toEqual([...served(withChannel.spec.tools), "app_command"]);
    expect(served(spec.appCommands ?? [])).toEqual(served(withChannel.spec.appCommands ?? []));
    expect(spec.appCommandTool).toBe(true);
    expect(granted).toEqual([]);
    expect(spec.instructions.base).toContain(`commands you run with your \`${toolName}\` tool`);
    expect(spec.instructions.base).toContain('infinitary-task-axi report --text "<The report');
  });
});

// The command tool a seat with no channel holds runs the very tool its line names, with the
// arguments its typed call would carry.
it("runs a channel-less crewmate's command line through the tool it names", async () => {
  const { spec } = await opened("pi", false, undefined, [], false);
  const tool = spec.tools.find((each) => each.name === "app_command");
  if (!tool) throw new Error("no command tool");
  const progress = spec.appCommands?.find((each) => each.name === "note_progress");
  if (!progress) throw new Error("no note_progress");
  const ran: unknown[] = [];
  const original = progress.run;
  (progress as { run: BoundTool["run"] }).run = async (params, signal) => {
    ran.push(params);
    return original(params, signal);
  };
  const answer = await tool.run(
    { command: "infinitary-task-axi progress --text 'Reading the saved meter files'" },
    new AbortController().signal,
  );
  expect(ran).toEqual([{ text: "Reading the saved meter files" }]);
  expect(JSON.stringify(answer)).not.toContain("error:");
});

// Intent: INF-15680's goal: a crewmate on its command tool with no task channel, under a Claude
// Code policy whose sandbox lets no command out, is refused infinitary-task-axi program as the
// channel's command tool refuses it, and no program starts; without the policy it starts one.
it("refuses a channel-less Claude crewmate's program through its command tool under a sandbox policy", async () => {
  const { spec } = await opened("claude", false, undefined, [], false, {
    programProcess: {
      spawn: () => {
        throw new Error("a program's script started");
      },
    },
  });
  const start = spec.appCommands?.find((each) => each.name === "start_program");
  if (!start) throw new Error("no start_program");
  const started: unknown[] = [];
  (start as { run: BoundTool["run"] }).run = async (params) => {
    started.push(params);
    return { text: "INF-8 started." };
  };
  const line = `infinitary-task-axi program --title 'Two parts' --script 'await task({goal:"a"})'`;
  const answer = async (tools: readonly BoundTool[]) => {
    const tool = tools.find((each) => each.name === "app_command");
    if (!tool) throw new Error("no command tool");
    try {
      return (await tool.run({ command: line }, new AbortController().signal)).text;
    } catch (error) {
      return (error as Error).message;
    }
  };
  expect(await answer(sandboxedCrewSpec(spec).tools)).toContain(
    "so infinitary-task-axi program takes nothing here",
  );
  expect(started).toEqual([]);
  expect(await answer(spec.tools)).toContain("INF-8 started.");
  expect(started).toEqual([{ title: "Two parts", script: 'await task({goal:"a"})' }]);
});

// Review finding on part 6: a wake the host sends a crewmate later, outside
// its open, still names the app's tools in the words its conversation holds.
it("names commands in a wake the host sends a crewmate", async () => {
  const { h, crewmate } = await opened("pi");
  const taskId = h.tasks.list()[0]?.id ?? "";
  await endTurn(crewmate, taskId);
  await h.supervisor.steer.steerInternal(
    taskId,
    {
      facts: {
        kind: "checks-settled",
        outcome: "first-failure",
        change: "PR #23",
        checks: [{ name: "unit", state: "failure" }],
      },
    },
    SUPERVISOR_STEER,
  );
  await tick();
  const woke = crewmate.promptCalls.at(-1) ?? "";
  expect(woke).toContain("The first failed check on PR #23");
  expect(woke).toContain("infinitary-change-axi check");
  expect(woke).not.toContain("check_change");
});

// Intent: INF-10360: a crewmate reads its write where the project lives as that
// command in what the captain already allowed - the standing override and the Already allowed
// list on its next turn, and the list a stronger-model retry of its work is briefed with - and
// never as the tool's name.
it("names the write as a command in what the captain already allowed", async () => {
  const retry = fakeCrewmate();
  const { h, crewmate } = await opened("pi", false, undefined, [retry]);
  const taskId = h.tasks.list()[0]?.id ?? "";
  const key = h.tasks.get(taskId)?.key ?? "";
  const served = (fake: FakeCrewmate) =>
    [
      ...fake.promptCalls,
      ...fake.steer.mock.calls.map((call) =>
        typeof call[0] === "string" ? call[0] : JSON.stringify(call[0]),
      ),
    ].join("\n");
  await h.specs[0]?.onCard?.({
    title: "Run the meter check on your account",
    body: "<p>The check needs your own account; it changes nothing on it.</p>",
    actions: [
      { id: "yes", label: "Use my account", default: true },
      { id: "no", label: "Not now" },
    ],
    allows: { action: "yes", covers: "Signing in with your own account for the meter check" },
  });
  await endTurn(crewmate, taskId, "The meter check waits on your consent.");
  const card = h.supervisor.cards.snapshot().find((entry) => entry.taskId === taskId);
  if (!card) throw new Error("the consent card did not go up");
  h.supervisor.cardActions.act(card.id, "yes", "chrome");
  await vi.waitFor(() =>
    expect(served(crewmate)).toContain(
      "for a write infinitary-forge-axi write would keep, name the entry's card as its allowance",
    ),
  );
  await endTurn(crewmate, taskId);
  expect(
    h.supervisor.overrides.declareOverride(taskId, {
      words: "merge it once it is green",
      holds: ["asks-first"],
      until: "task",
    }).ok,
  ).toBe(true);
  await h.supervisor.steer.steerInternal(
    taskId,
    {
      facts: {
        kind: "checks-settled",
        outcome: "first-failure",
        change: "PR #23",
        checks: [{ name: "unit", state: "failure" }],
      },
    },
    SUPERVISOR_STEER,
  );
  await vi.waitFor(() =>
    expect(served(crewmate)).toContain(
      "a validation effect or a write infinitary-forge-axi write would keep that these words cover",
    ),
  );
  expect(served(crewmate)).not.toContain("github_write");

  crewmate.finishPrompt();
  await tick();
  await h.supervisor.intake.commission({
    title: "Load saved readings whole again",
    intent: intentOf("a saved meter reading loses its unit"),
    repoId: "meterlab",
    shape: { escalate_from: key },
  });
  await vi.waitFor(() => expect(retry.promptCalls.length).toBeGreaterThan(0));
  expect(retry.promptCalls[0]).toContain(
    `The captain's yes on ${key} "Load saved readings whole", whose work this is`,
  );
  expect(retry.promptCalls[0]).toContain(
    "for a write infinitary-forge-axi write would keep, name the entry's card as its allowance",
  );
  expect(retry.promptCalls[0]).not.toContain("github_write");
});

// Intent: INF-9709's approved plan, part summary-point, on the captain's answer "After the same
// work as tools: the full saving on long sessions": under Automatic a session served commands
// summarizes sooner by the tool text it is no longer served, less the command lines served in
// their place, read from that session's own tools; a number the person chose stays as set.
describe.each<Backend>(["pi", "claude"])("a %s crewmate's summary point", (backend) => {
  // The provider's view of a tool and the prompt's command block, each counted at four
  // characters a token, worked out here from what the session was served.
  const tokens = (text: string) => Math.ceil(text.length / 4);
  const toolText = (tools: readonly BoundTool[]) =>
    tools.reduce(
      (sum, tool) =>
        sum +
        tokens(
          JSON.stringify({
            name: tool.name,
            description: tool.description,
            input_schema: tool.parameters,
          }),
        ),
      0,
    );
  const commandBlock = (prompt: string) =>
    /The app's tools for this task are commands in your shell[\s\S]*?each answers in turn\./.exec(
      prompt,
    )?.[0] ?? "";

  it("comes sooner under Automatic by the tool text it is not served", async () => {
    let point: SummaryPoint = "automatic";
    const commands = await opened(backend, false, () => point);
    const rule = (spec: typeof commands.spec) => compactionNow(spec.compaction);
    const block = commandBlock(commands.spec.instructions.base);
    expect(block).toContain("infinitary-task-axi");
    const unserved = toolText(commands.spec.appCommands ?? []) - tokens(block);
    // Twenty-odd tools' schemas: thousands of tokens, never the whole point.
    expect(unserved).toBeGreaterThan(5_000);
    expect(unserved).toBeLessThan(20_000);
    expect(rule(commands.spec)).toEqual({
      maxContextTokens: 300_000 - unserved,
      belowPriceStep: true,
    });
    // A point the person chose, or each model's limit, stays as set.
    point = 200_000;
    expect(rule(commands.spec)).toEqual({ maxContextTokens: 200_000 });
    point = "model";
    expect(rule(commands.spec)).toEqual({});
    // Back on Automatic, the commands session's point is its own again.
    point = "automatic";
    expect(rule(commands.spec)?.maxContextTokens).toBe(300_000 - unserved);
  });
});

// Intent: INF-16650's plan, part 1 (`agent-sql`): every crewmate but an unsafe data reader holds
// `infinitary-task-axi sql`, only as a command, never as a typed tool.
describe("the record query", () => {
  const agentSql = new AgentSql({
    service: {
      query: async () => ({ columns: ["n"], rows: [{ n: 3 }], truncated: false, elapsedMs: 1 }),
    },
    holds: () => ({ held: {}, mark: "" }),
  });

  it.each<Backend>(["pi", "claude", "antigravity"])(
    "is a %s crewmate's command and never its typed tool",
    async (backend) => {
      const on = await opened(backend, false, undefined, [], true, { agentSql });
      expect(served(on.spec.appCommands ?? [])).toContain("sql");
      expect(served(on.spec.tools)).not.toContain("sql");
      expect(on.spec.instructions.base).toContain("  - `infinitary-task-axi sql --query");
      expect(on.granted[0]?.tools).toContain("sql");
    },
  );

  it("is held by no unsafe data reader", async () => {
    const { spec, granted } = await opened("claude", true, undefined, [], true, { agentSql });
    expect(served(spec.appCommands ?? [])).not.toContain("sql");
    expect(served(spec.tools)).not.toContain("sql");
    expect(granted.flatMap((grant) => grant.tools)).not.toContain("sql");
  });
});
