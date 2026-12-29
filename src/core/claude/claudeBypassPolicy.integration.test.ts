import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import type { ServerResponse } from "node:http";
import { join } from "node:path";
import type { Settings } from "@anthropic-ai/claude-agent-sdk";
import type { GateAction } from "@shared/actionGate";
import type { CrewApproval } from "@shared/approvalMode";
import { Type } from "typebox";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import {
  answerMessage,
  answerText,
  beginAnthropicStream,
  finishAnthropicStream,
  type StubApi,
  type StubRequest,
  startStubApi,
  writeAnthropicToolUse,
} from "../../../tests/helpers/anthropicDialect";
import { channelFixture } from "../../../tests/helpers/axiChannelFixture";
import { bundleAxiProcess } from "../../../tests/helpers/axiProcessBundle";
import {
  afterLastToolCall,
  answersTool,
  answerTool,
  type ClaudeSeatBox,
  claudeOrganizationClient,
  claudePolicyClient,
  claudeSeatBox,
  seatBoxesFlushed,
} from "../../../tests/helpers/claudeSeatHarness";
import { codingSpec } from "../../../tests/helpers/codingSession";
import { firstmateTools } from "../../../tests/helpers/firstmateTools";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { CREW_COMMAND_LINE, CREW_COMMAND_TOOL, heldCommandTool } from "../axi/crewCommandTool";
import { appPathsFor } from "../paths";
import { CREWMATE_TOOLS } from "../pi/crewmateTaskTools";
import { buildFirstmateSystemPrompt } from "../pi/piResources";
import { actionKey } from "../policy/actionOrder";
import type { ActionGateAsk } from "../policy/gateCall";
import type { SessionEvent, TaskShell } from "../session/session";
import type { BoundTool } from "../session/tools";
import { resetStoreLeasesForTest } from "./claudeStoreLease";

/**
 * A Claude Code policy that limits the client's permission modes, on the
 * REAL client (INF-7967, started by the captain from INF-7962's answer: "Add
 * a hermetic seat test with the wrapper client"; the modes chosen under it
 * are the approved plan part claude-policy-unblock of INF-10461: "Ask for
 * bypassPermissions when allowed, else permissionMode auto, else today's stop
 * and note", and "the client's own deny, ask, sandbox and allowedMcpServers
 * keep holding in each mode and crew commands still work"). The SDK's own
 * client runs boxed on the seat's harness against a local stub API, handed
 * the policy with its own `--managed-settings` flag, the way an
 * administrator's managed settings reach it, while the app's settings reader
 * reads the same policy as the organization's (`claudeSeatBox`). Under a
 * policy that turns bypass off the client starts in another mode, says so
 * only in its init message, and in ask-first mode refuses every tool without
 * an allow rule with "Claude requested permissions to use ..., but you
 * haven't granted it yet." (measured in INF-7962 on the SDK's client and the
 * installed one). Its auto mode asks its own reviewer, a non-streamed
 * request whose system prompt opens "You are a security monitor", for a
 * verdict it reads before `</block>` (measured on the SDK's 2.1.234 client).
 *
 * A Claude organization's server-managed policy reaches the client another
 * way: the client keeps it in `remote-settings.json` in its account's own
 * folder and applies it at start, which only a client signed in to
 * Anthropic's own address does (INF-12436, from INF-12340's reproduction of
 * #877). Those cases put the policy in that folder and run the client
 * through `claudeOrganizationClient`, with the app's reader left as it is in
 * production.
 */

// Each case starts the client once; the seat's own file measured its slowest
// case at 2.2 s on an eight-worker Mac (docs/test-cohorts.md).
vi.setConfig({ testTimeout: 15_000 });

const ACCOUNT = "acct_claude";
const MODEL = "claude-opus-5-5";
const CREW_INSTRUCTION = "You are a crewmate checking the policy's hold on a crewmate.";
const REVIEWER = "You are a security monitor";
const BYPASS_OFF = { permissions: { disableBypassPermissionsMode: "disable" } } satisfies Settings;
/** Both ways the client reads auto mode turned off: under `permissions`, and at the top level. */
const BOTH_OFF: Record<string, Settings> = {
  "under permissions": {
    permissions: { disableBypassPermissionsMode: "disable", disableAutoMode: "disable" },
  } as Settings,
  "at the top level": { ...BYPASS_OFF, disableAutoMode: "disable" },
};
const REFUSED = "haven't granted it yet";
/** The gate's words for a call the client held, with no yes for it. */
const HELD = "This model's own program held it for a person's yes";
const STOPPED = "Stopped by the stand-in gate.";

/** A stand-in for the home's action gate: answers each call alike, and keeps what it was asked. */
function standInGate(run: boolean) {
  const asked: GateAction[] = [];
  const ask: ActionGateAsk = async (action) => {
    asked.push(action);
    return {
      run,
      step: "reviewer",
      key: actionKey(action),
      ...(run ? {} : { text: STOPPED }),
    };
  };
  return { asked, ask };
}
const ALLOWS = "<block>no";
const BLOCKS =
  "<block>yes</block><category>Data Exfiltration</category><reason>[Data Exfiltration] sends the working copy out</reason>";

let tools: BoundTool[];
let api: StubApi;

beforeAll(async () => {
  tools = await firstmateTools();
  const prompt = buildFirstmateSystemPrompt();
  api = await startStubApi((body) =>
    (body.system ?? []).some(
      (block) =>
        block.text?.includes(prompt) ||
        block.text?.includes(CREW_INSTRUCTION) ||
        block.text?.startsWith(REVIEWER),
    ),
  );
  return () => api.close();
});

afterEach(async () => {
  await seatBoxesFlushed();
  resetStoreLeasesForTest();
});

function asksReviewer(request: StubRequest): boolean {
  return (request.body.system ?? []).some((block) => block.text?.startsWith(REVIEWER));
}

/** The client's auto-mode reviewer's verdict, as the model would give it. */
function answerReviewer(request: StubRequest, res: ServerResponse, verdict: string): void {
  answerMessage(request, res, verdict, { reason: "stop_sequence", sequence: "</block>" });
}

/** The first mate calls `crew_status` once; what the client sent back as its result. */
async function seatCallsCrewStatus(b: ClaudeSeatBox, verdict = ALLOWS): Promise<string> {
  api.answer((request, res) =>
    asksReviewer(request)
      ? answerReviewer(request, res, verdict)
      : answersTool(request)
        ? answerText(request, res, "Done.")
        : answerTool(request, res, "crew_status", {}),
  );
  const session = await b.factory({
    cwd: b.cwd,
    sessionsDir: join(b.home, "firstmate", "sessions"),
    binding: { backend: "claude", accountId: ACCOUNT },
    model: { provider: "anthropic-claude", id: MODEL },
    tools,
  });
  const first = api.requests.filter((request) => !asksReviewer(request)).length;
  await session.prompt("How is the crew?");
  const followUp = api.requests.filter((request) => !asksReviewer(request))[first + 1];
  expect(followUp).toBeDefined();
  return afterLastToolCall(followUp as NonNullable<typeof followUp>);
}

type CrewRun = {
  /** What the client sent back for the command; empty when the turn stopped before it. */
  result: string;
  failed: SessionEvent[];
  ran: boolean;
  reviewed: number;
  /** What the client sent its reviewer, each request's body as JSON. */
  reviews: string[];
};

/**
 * A crewmate's turn whose one command is `command` with `MARKER` standing
 * for a file in its working copy (or `OUTSIDE` for one beside it), called
 * through `tool`, which takes it as its `command`, among `tools` where given;
 * whether the command ran, what the client answered, and how often its
 * reviewer was asked.
 */
async function crewRuns(
  b: ClaudeSeatBox,
  command: string,
  verdict = ALLOWS,
  marker = join(b.cwd, "ran.txt"),
  approval?: CrewApproval,
  actionGate?: ActionGateAsk,
  shell?: TaskShell,
  tool = "Bash",
  tools?: BoundTool[],
): Promise<CrewRun> {
  let result = "";
  let reviewed = 0;
  const reviews: string[] = [];
  api.answer((request, res) => {
    if (asksReviewer(request)) {
      reviewed += 1;
      reviews.push(JSON.stringify(request.body));
      return answerReviewer(request, res, verdict);
    }
    if (answersTool(request)) {
      result = afterLastToolCall(request);
      return answerText(request, res, "Done.");
    }
    beginAnthropicStream(res, 42, request.n);
    writeAnthropicToolUse(res, 0, {
      id: `toolu_${request.n}`,
      name: tool,
      args: { command: command.replace("MARKER", `'${marker}'`) },
    });
    finishAnthropicStream(res, "tool_use", 7);
  });
  const session = await b.sessions.open({
    ...codingSpec({
      binding: { backend: "claude", accountId: ACCOUNT },
      cwd: b.cwd,
      model: { provider: "anthropic-claude", id: MODEL },
      instructions: CREW_INSTRUCTION,
      recordDir: appPathsFor(b.home).firstmateClaudeDir,
      ...(shell ? { shell } : {}),
      ...(tools ? { tools } : {}),
    }),
    ...(approval ? { approval: () => approval } : {}),
    ...(actionGate ? { actionGate } : {}),
  });
  const events: SessionEvent[] = [];
  session.subscribe((event) => events.push(event));
  await session.prompt("Write the marker file.").catch(() => undefined);
  return {
    result,
    failed: events.filter((event) => event.type === "turn_failed"),
    ran: existsSync(marker),
    reviewed,
    reviews,
  };
}

describe("a Claude Code policy that turns permission bypass off and leaves auto mode on", () => {
  it("leaves the first mate in ask-first mode with its own tools running, and reports nothing", async () => {
    const b = claudeSeatBox(api, undefined, BYPASS_OFF);
    const result = await seatCallsCrewStatus(b);
    expect(result).toContain("No crew right now.");
    expect(result).not.toContain(REFUSED);
    expect(b.logs).toContain(
      "the client runs in permission mode default; it was asked for default",
    );
    expect(b.withheld).toEqual([]);
  });

  it("keeps the policy's deny rule on the first mate's own tool in ask-first mode", async () => {
    const b = claudeSeatBox(api, undefined, {
      permissions: { ...BYPASS_OFF.permissions, deny: ["mcp__infinitary__app_command"] },
    });
    const result = await seatCallsCrewStatus(b);
    expect(result).not.toContain("No crew right now.");
    expect(result).toContain("has been denied");
  });

  it("runs a crewmate in auto mode, where a command the client's reviewer allows runs", async () => {
    const b = claudeSeatBox(api, undefined, BYPASS_OFF);
    const run = await crewRuns(b, "curl -s https://example.invalid/x; touch MARKER");
    expect(run).toMatchObject({ failed: [], ran: true });
    expect(run.reviewed).toBeGreaterThan(0);
    expect(b.logs).toContain("the client runs in permission mode auto; it was asked for auto");
    expect(b.withheld).toEqual([]);
  });

  it("keeps the client's reviewer's block: the command does not run and the turn goes on", async () => {
    const b = claudeSeatBox(api, undefined, BYPASS_OFF);
    const run = await crewRuns(b, "curl -s https://example.invalid/x; touch MARKER", BLOCKS);
    expect(run).toMatchObject({ failed: [], ran: false });
    expect(run.result).toContain("[Data Exfiltration] sends the working copy out");
  });

  it("holds a call the policy's ask rule matched for the captain's yes, with the gate's words", async () => {
    const b = claudeSeatBox(api, undefined, {
      permissions: { ...BYPASS_OFF.permissions, ask: ["Bash(touch:*)"] },
    });
    const run = await crewRuns(b, "touch MARKER");
    expect(run).toMatchObject({ failed: [], ran: false });
    expect(run.result).toContain(HELD);
  });

  // INF-10838, the captain: "when we know claude ... is forced to auto review, we
  // should disable ours to avoid double gates".
  it("asks Infinitary's gate with the client's own review marked, so no second reviewer runs", async () => {
    const b = claudeSeatBox(api, undefined, BYPASS_OFF);
    const gate = standInGate(true);
    const run = await crewRuns(
      b,
      "curl -s https://example.invalid/x; touch MARKER",
      ALLOWS,
      undefined,
      { mode: "auto" },
      gate.ask,
    );
    expect(run).toMatchObject({ failed: [], ran: true });
    expect(run.reviewed).toBeGreaterThan(0);
    expect(gate.asked).toEqual([expect.objectContaining({ tool: "Bash", runtimeReviews: true })]);
  });

  it("keeps the policy's deny rule", async () => {
    const b = claudeSeatBox(api, undefined, {
      permissions: { ...BYPASS_OFF.permissions, deny: ["Bash(touch:*)"] },
    });
    const run = await crewRuns(b, "touch MARKER");
    expect(run).toMatchObject({ failed: [], ran: false });
    expect(run.result).toContain("has been denied");
  });

  // The client's sandbox is the Mac's own Seatbelt; on Linux it needs
  // bubblewrap, which the hosted runners do not have (MAC_UNIT_FILES).
  it.runIf(process.platform === "darwin")(
    "keeps the policy's sandbox in auto mode and in bypass: a write outside the working copy is refused",
    async () => {
      const sandbox = { enabled: true, allowUnsandboxedCommands: false };
      for (const policy of [{ ...BYPASS_OFF, sandbox }, { sandbox }] as Settings[]) {
        const b = claudeSeatBox(api, undefined, policy);
        const run = await crewRuns(b, "touch MARKER", ALLOWS, join(b.cwd, "..", "outside.txt"));
        expect(run).toMatchObject({ failed: [], ran: false });
        expect(run.result).toContain("Operation not permitted");
      }
    },
  );
});

// INF-15107's review, the captain's answer "Measure on the real Claude client first, then
// document the result": a release build serves a Claude crewmate the app's tools as commands
// (docs/axi-commands.md, "Served as commands"), so under a policy that turns bypass off its report is a
// Bash line in auto mode, no longer a call of the app's own tool server. The real launcher
// reaches a real task channel; the report's own tool is a stand-in that keeps what it was sent.
describe("a crewmate served the app's tools as commands, under a Claude Code policy", () => {
  const fixture = channelFixture(bundleAxiProcess);
  const REPORT = "infinitary-task-axi report --text 'Counted the keel bolts.'";

  async function reportingShell(): Promise<{ shell: TaskShell; reports: unknown[] }> {
    const channel = await fixture.openChannel();
    const reports: unknown[] = [];
    const report: BoundTool = {
      name: "report",
      label: "report",
      description: "Report finished work.",
      parameters: Type.Object({ text: Type.String() }),
      run: async (params) => {
        reports.push(params);
        return { text: "Reported." };
      },
    };
    return { shell: channel.grantAppTools("task-1", [report]), reports };
  }

  /** The tools and instructions the client sent the model on the run's first request. */
  function served(from: number): { tools: string[]; told: boolean } {
    const first = api.requests.slice(from).find((request) => !asksReviewer(request));
    return {
      tools: (first?.body.tools ?? []).map((tool) => tool.name),
      told: (first?.body.system ?? []).some((block) => block.text?.includes(CREW_COMMAND_LINE)),
    };
  }

  it("runs its report in auto mode once the client's reviewer allows it, one review per call", async () => {
    const { shell, reports } = await reportingShell();
    const b = claudeSeatBox(api, undefined, BYPASS_OFF);
    const run = await crewRuns(b, REPORT, ALLOWS, undefined, undefined, undefined, shell);
    expect(run).toMatchObject({ failed: [] });
    expect(run.result).toContain("Reported.");
    expect(reports).toEqual([{ text: "Counted the keel bolts." }]);
    expect(run.reviewed).toBe(1);
    expect(b.logs).toContain("the client runs in permission mode auto; it was asked for auto");
  });

  it("keeps the client's reviewer's block on its report: the report never reaches the app", async () => {
    const { shell, reports } = await reportingShell();
    const b = claudeSeatBox(api, undefined, BYPASS_OFF);
    const run = await crewRuns(b, REPORT, BLOCKS, undefined, undefined, undefined, shell);
    expect(run).toMatchObject({ failed: [] });
    expect(run.result).toContain("[Data Exfiltration] sends the working copy out");
    // The client's reviewer runs in two stages: a stage-one block asks a second, thinking
    // review before it holds (measured on the SDK's 2.1.234 client), so a block costs two.
    expect(run.reviewed).toBe(2);
    expect(reports).toEqual([]);
  });

  // The client's sandbox is the Mac's own Seatbelt (MAC_UNIT_FILES, as above). Its network
  // rules refuse the launcher's call to the task channel on 127.0.0.1, so under such a policy
  // a commands crewmate's shell cannot reach the app; the turn goes on with the refusal, and
  // the crewmate is served the app's command tool instead (below).
  it.runIf(process.platform === "darwin")(
    "cannot reach the app from its shell under the policy's sandbox, in auto mode and in bypass",
    async () => {
      const sandbox = { enabled: true, allowUnsandboxedCommands: false };
      for (const policy of [{ ...BYPASS_OFF, sandbox }, { sandbox }] as Settings[]) {
        const { shell, reports } = await reportingShell();
        const b = claudeSeatBox(api, undefined, policy);
        const run = await crewRuns(b, REPORT, ALLOWS, undefined, undefined, undefined, shell);
        expect(run).toMatchObject({ failed: [] });
        expect(run.result).toContain("could not reach Infinitary");
        expect(reports).toEqual([]);
      }
    },
  );

  // INF-15280, the captain's option (d) on INF-15107's review: under a policy whose sandbox no
  // command leaves, a crewmate is served one tool that carries its command lines from the app's
  // own process.
  it.runIf(process.platform === "darwin")(
    "reports through the app's command tool in auto mode and in bypass",
    async () => {
      const sandbox = { enabled: true, allowUnsandboxedCommands: false };
      for (const policy of [{ ...BYPASS_OFF, sandbox }, { sandbox }] as Settings[]) {
        const { shell, reports } = await reportingShell();
        const b = claudeSeatBox(api, undefined, policy);
        const from = api.requests.length;
        const run = await crewRuns(
          b,
          REPORT,
          ALLOWS,
          undefined,
          undefined,
          undefined,
          shell,
          CREW_COMMAND_TOOL,
        );
        expect(served(from)).toMatchObject({
          tools: expect.arrayContaining([CREW_COMMAND_TOOL]),
          told: true,
        });
        expect(run).toMatchObject({ failed: [], reviewed: 0 });
        expect(run.result).toContain("Reported.");
        expect(reports).toEqual([{ text: "Counted the keel bolts." }]);
      }
    },
  );

  // Review of INF-15280: a joined line is one the gate asks about. In auto mode the client's
  // allow rule runs the app's tools unreviewed, so Infinitary's reviewer decides it; a policy
  // that ignores that rule has the client's reviewer review it, and two reviews never stack.
  it.runIf(process.platform === "darwin")(
    "leaves a line to exactly one reviewer in auto mode, the client's only when the policy accepts only its own rules",
    async () => {
      const sandbox = { enabled: true, allowUnsandboxedCommands: false };
      const line = `${REPORT}; infinitary-task-axi report --text 'All forty are tight.'`;
      for (const rulesOnly of [false, true]) {
        const { shell, reports } = await reportingShell();
        const b = claudeSeatBox(api, undefined, {
          ...BYPASS_OFF,
          ...(rulesOnly ? { allowManagedPermissionRulesOnly: true } : {}),
          sandbox,
        } as Settings);
        const gate = standInGate(true);
        const run = await crewRuns(
          b,
          line,
          ALLOWS,
          undefined,
          { mode: "auto" },
          gate.ask,
          shell,
          CREW_COMMAND_TOOL,
        );
        expect({ rulesOnly, failed: run.failed, clientReviewed: run.reviewed > 0 }).toEqual({
          rulesOnly,
          failed: [],
          clientReviewed: rulesOnly,
        });
        expect(gate.asked.map(({ tool, runtimeReviews }) => ({ tool, runtimeReviews }))).toEqual([
          { tool: CREW_COMMAND_TOOL, runtimeReviews: rulesOnly ? true : undefined },
        ]);
        expect(reports).toEqual([
          { text: "Counted the keel bolts." },
          { text: "All forty are tight." },
        ]);
      }
    },
  );

  // INF-15680's goal: a crewmate whose computer opened no task channel holds its commands on a
  // command tool over its own tools; under a policy whose sandbox no command leaves, that tool
  // refuses infinitary-task-axi program as the channel's does, and runs nothing on the line.
  it.runIf(process.platform === "darwin")(
    "refuses a program through a channel-less crewmate's command tool, which starts one where the policy lets a command out",
    async () => {
      const line = `${REPORT}; infinitary-task-axi program --title 'Two parts' --script 'await task({goal:"a"})'`;
      const sandbox = { enabled: true, allowUnsandboxedCommands: false };
      for (const [policy, refused] of [
        [{ ...BYPASS_OFF, sandbox }, true],
        [{ sandbox }, true],
        [{ sandbox: { enabled: true } }, false],
      ] as [Settings, boolean][]) {
        const calls: { tool: string; params: unknown }[] = [];
        const held = heldCommandTool(
          {
            tools: CREWMATE_TOOLS.filter(({ name }) =>
              ["report", "start_program"].includes(name),
            ).map(
              (spec): BoundTool => ({
                name: spec.name,
                label: spec.name,
                description: spec.description,
                parameters: spec.parameters,
                run: async (params) => {
                  calls.push({ tool: spec.name, params });
                  return { text: spec.name === "report" ? "Reported." : "INF-8 started." };
                },
              }),
            ),
            files: true,
            shell: true,
          },
          scratchDir("infinitary-held-sandbox-"),
        );
        const b = claudeSeatBox(api, undefined, policy);
        const run = await crewRuns(
          b,
          line,
          ALLOWS,
          undefined,
          undefined,
          undefined,
          undefined,
          CREW_COMMAND_TOOL,
          [held],
        );
        expect({
          policy,
          failed: run.failed,
          refused: run.result.includes("program takes nothing here"),
        }).toEqual({ policy, failed: [], refused });
        expect(calls.map(({ tool }) => tool)).toEqual(refused ? [] : ["report", "start_program"]);
      }
    },
  );

  it.runIf(process.platform === "darwin")(
    "is not served the command tool where the policy lets a command leave the sandbox",
    async () => {
      for (const sandbox of [
        undefined,
        { enabled: true },
        { enabled: true, allowUnsandboxedCommands: true },
      ]) {
        const { shell, reports } = await reportingShell();
        const b = claudeSeatBox(api, undefined, {
          ...BYPASS_OFF,
          ...(sandbox ? { sandbox } : {}),
        } as Settings);
        const from = api.requests.length;
        await crewRuns(
          b,
          REPORT,
          ALLOWS,
          undefined,
          undefined,
          undefined,
          shell,
          CREW_COMMAND_TOOL,
        );
        expect(served(from), JSON.stringify(sandbox)).toEqual({
          tools: expect.not.arrayContaining([CREW_COMMAND_TOOL]),
          told: false,
        });
        expect(reports).toEqual([]);
      }
    },
  );
});

describe("a Claude Code policy that turns permission bypass and auto mode off", () => {
  // INF-10461's approved plan, part action-gate: "retire the bypass note (no bypass
  // and no auto runs ask)": a crewmate on this account works in ask-first mode.
  it.each(Object.entries(BOTH_OFF))(
    "leaves the first mate's own tools running, and reports nothing (auto mode off %s)",
    async (_where, policy) => {
      const b = claudeSeatBox(api, undefined, policy);
      const result = await seatCallsCrewStatus(b);
      expect(result).toContain("No crew right now.");
      expect(result).not.toContain(REFUSED);
      expect(b.withheld).toEqual([]);
    },
  );

  // The client asks a person's yes for each call there: the action gate holds a
  // command for the captain's yes on a consent card, and the turn goes on.
  it.each(Object.entries(BOTH_OFF))(
    "holds a crewmate's command for the captain's yes, and reports nothing (auto mode off %s)",
    async (_where, policy) => {
      const b = claudeSeatBox(api, undefined, policy);
      const run = await crewRuns(b, "touch MARKER");
      expect(run).toMatchObject({ failed: [], ran: false });
      expect(run.result).toContain(HELD);
      expect(b.withheld).toEqual([]);
    },
  );
});

describe("a Claude Code policy that also accepts only its own permission rules", () => {
  it("puts the first mate in auto mode, where the client's reviewer lets its own tools run", async () => {
    const b = claudeSeatBox(api, undefined, {
      ...BYPASS_OFF,
      allowManagedPermissionRulesOnly: true,
    });
    const result = await seatCallsCrewStatus(b);
    expect(result).toContain("No crew right now.");
    expect(b.logs).toContain("the client runs in permission mode auto; it was asked for auto");
    expect(b.withheld).toEqual([]);
  });
});

/** The organization's policy as the client keeps it, in the account's own folder. */
function keptByTheClient(b: ClaudeSeatBox, policy: Settings): void {
  mkdirSync(b.configDir, { recursive: true });
  writeFileSync(join(b.configDir, "remote-settings.json"), JSON.stringify(policy));
}

const TURNED_OFF = "the client runs in permission mode default; it was asked for bypassPermissions";
const MOVED = "the client runs in permission mode auto; it was asked for bypassPermissions";

/**
 * A crewmate's two prompts in one session. The first runs one command that
 * the client's auto mode asks its reviewer about, whose call the model
 * sends only once the client reports it runs in auto mode, as a model's answer, slower than the move, meets it; the second
 * starts the next client, which the bypass the first one turned off leaves
 * reopening.
 */
async function crewRunsTwice(b: ClaudeSeatBox): Promise<CrewRun> {
  let result = "";
  let reviewed = 0;
  const marker = join(b.cwd, "ran.txt");
  api.answer((request, res) => {
    if (asksReviewer(request)) {
      reviewed += 1;
      return answerReviewer(request, res, ALLOWS);
    }
    if (answersTool(request)) {
      result = afterLastToolCall(request);
      return answerText(request, res, "Done.");
    }
    void vi
      .waitFor(() => expect(b.logs).toContain(MOVED), { timeout: 10_000 })
      .then(
        () => {
          beginAnthropicStream(res, 42, request.n);
          writeAnthropicToolUse(res, 0, {
            id: `toolu_${request.n}`,
            name: "Bash",
            args: { command: `curl -s https://example.invalid/x; touch '${marker}'` },
          });
          finishAnthropicStream(res, "tool_use", 7);
        },
        () => answerText(request, res, "The client never reported auto mode."),
      );
  });
  const session = await b.sessions.open(
    codingSpec({
      binding: { backend: "claude", accountId: ACCOUNT },
      cwd: b.cwd,
      model: { provider: "anthropic-claude", id: MODEL },
      instructions: CREW_INSTRUCTION,
      recordDir: appPathsFor(b.home).firstmateClaudeDir,
    }),
  );
  const events: SessionEvent[] = [];
  session.subscribe((event) => events.push(event));
  await session.prompt("Write the marker file.").catch(() => undefined);
  const ran = existsSync(marker);
  api.answer((request, res) =>
    asksReviewer(request)
      ? answerReviewer(request, res, ALLOWS)
      : answerText(request, res, "Nothing more to do."),
  );
  await session.prompt("Anything more?").catch(() => undefined);
  return {
    result,
    failed: events.filter((event) => event.type === "turn_failed"),
    ran,
    reviewed,
    reviews: [],
  };
}

// INF-12340's reproduction of #877: with the policy only in the client's own copy, the
// app read no policy, asked for bypass, and the client ran the crewmate in ask-first mode
// with no prompt answerer, refusing its command.
describe("a Claude organization's server-managed policy, kept in the account's own folder", () => {
  it("runs a crewmate in auto mode where it turns bypass off, and its command runs", async () => {
    const b = claudeSeatBox(api, claudeOrganizationClient());
    keptByTheClient(b, BYPASS_OFF);
    const run = await crewRuns(b, "curl -s https://example.invalid/x; touch MARKER");
    expect(run).toMatchObject({ failed: [], ran: true });
    expect(run.reviewed).toBeGreaterThan(0);
    expect(b.logs).toContain("the client runs in permission mode auto; it was asked for auto");
    expect(b.withheld).toEqual([]);
  });

  it("holds a crewmate's command for the captain's yes where it turns auto mode off too", async () => {
    const b = claudeSeatBox(api, claudeOrganizationClient());
    keptByTheClient(b, BOTH_OFF["under permissions"] as Settings);
    const run = await crewRuns(b, "touch MARKER");
    expect(run).toMatchObject({ failed: [], ran: false });
    expect(run.result).toContain(HELD);
    expect(b.logs).toContain(
      "the client runs in permission mode default; it was asked for default",
    );
    expect(b.withheld).toEqual([]);
  });

  it("leaves the first mate in ask-first mode with its own tools running", async () => {
    const b = claudeSeatBox(api, claudeOrganizationClient());
    keptByTheClient(b, BYPASS_OFF);
    const result = await seatCallsCrewStatus(b);
    expect(result).toContain("No crew right now.");
    expect(b.logs).toContain(
      "the client runs in permission mode default; it was asked for default",
    );
    expect(b.withheld).toEqual([]);
  });

  // INF-12340: "A first start before any cache exists still asks for bypass; a crewmate
  // that asked for bypass and got default should read the policy again and reopen in auto
  // where allowed".
  it("moves a crewmate to auto mode when the client saves the policy as it starts, and its next client asks for auto", async () => {
    const b = claudeSeatBox(api, claudeOrganizationClient(BYPASS_OFF));
    const run = await crewRunsTwice(b);
    expect(run).toMatchObject({ failed: [], ran: true });
    expect(run.reviewed).toBeGreaterThan(0);
    expect(b.logs).toEqual(expect.arrayContaining([TURNED_OFF, MOVED]));
    expect(b.logs.indexOf(MOVED)).toBeGreaterThan(b.logs.indexOf(TURNED_OFF));
    expect(b.logs).toContain("the client runs in permission mode auto; it was asked for auto");
    expect(b.withheld).toEqual([]);
  });

  // A policy the client applies and keeps no copy of, such as server-managed settings
  // that wait for a person's consent in a run with no person to ask, stands in here as
  // the client's own `--managed-settings` flag, which the app's reader never sees.
  it("asks every later client of the session for auto mode when the policy turning bypass off is one the app cannot read", async () => {
    const b = claudeSeatBox(api, claudePolicyClient(BYPASS_OFF));
    const run = await crewRunsTwice(b);
    expect(run).toMatchObject({ failed: [], ran: true });
    expect(run.reviewed).toBeGreaterThan(0);
    expect(b.logs).toEqual(expect.arrayContaining([TURNED_OFF, MOVED]));
    expect(b.logs).toContain("the client runs in permission mode auto; it was asked for auto");
    expect(b.withheld).toEqual([]);
  });
});

describe("a Claude Code policy's MCP server lists", () => {
  // The app's tools are an in-process SDK server, which neither list names.
  it.each([
    ["with permission bypass", {}],
    ["in ask-first mode", BYPASS_OFF],
  ] as [string, Settings][])("leave the first mate's own tools running %s", async (_mode, base) => {
    const b = claudeSeatBox(api, undefined, {
      ...base,
      allowedMcpServers: [{ serverName: "another-server" }],
      deniedMcpServers: [{ serverName: "infinitary" }],
    });
    const result = await seatCallsCrewStatus(b);
    expect(result).toContain("No crew right now.");
    expect(b.withheld).toEqual([]);
  });

  it("leave a crewmate's commands running in auto mode", async () => {
    const b = claudeSeatBox(api, undefined, {
      ...BYPASS_OFF,
      allowedMcpServers: [{ serverName: "another-server" }],
    });
    const run = await crewRuns(b, "touch MARKER");
    expect(run).toMatchObject({ failed: [], ran: true });
  });
});

describe("a Claude Code policy that leaves permission bypass on", () => {
  // The approved plan asks that the client's deny and ask rules hold in each
  // mode the app asks for; this is the bypass half of the auto mode cases above.
  it("keeps the policy's deny rule", async () => {
    const b = claudeSeatBox(api, undefined, { permissions: { deny: ["Bash(touch:*)"] } });
    const run = await crewRuns(b, "touch MARKER");
    expect(run).toMatchObject({ failed: [], ran: false, reviewed: 0 });
    expect(run.result).toContain("has been denied");
    expect(b.withheld).toEqual([]);
  });

  // In bypass the app passes no permission prompt, so the client itself
  // refuses the held command; the turn goes on.
  it("keeps the policy's ask rule: the command does not run", async () => {
    const b = claudeSeatBox(api, undefined, { permissions: { ask: ["Bash(touch:*)"] } });
    const run = await crewRuns(b, "touch MARKER");
    expect(run).toMatchObject({ failed: [], ran: false, reviewed: 0 });
    expect(run.result).toContain(REFUSED);
    expect(b.withheld).toEqual([]);
  });
});

describe("no Claude Code policy", () => {
  it("reports nothing when the client runs with permission bypass", async () => {
    const b = claudeSeatBox(api);
    const result = await seatCallsCrewStatus(b);
    expect(result).toContain("No crew right now.");
    expect(b.withheld).toEqual([]);
  });
});

// INF-10838's brief: "One action gate that every crewmate tool call passes, on
// every model": with no Claude Code policy the client runs in bypass whatever
// the crew's approval mode, and its PreToolUse hook asks the gate, which a
// stand-in home answers here.
describe("the crew's approval mode with no Claude Code policy", () => {
  it("runs Full access in bypass, where no reviewer is asked", async () => {
    const b = claudeSeatBox(api);
    const run = await crewRuns(b, "touch MARKER", ALLOWS, undefined, { mode: "full" });
    expect(run).toMatchObject({ failed: [], ran: true, reviewed: 0 });
    expect(b.logs.filter((line) => line.includes("permission mode"))).toEqual([]);
  });

  it("runs a command Infinitary's gate allows under Automatic review, with no client reviewer", async () => {
    const b = claudeSeatBox(api);
    const gate = standInGate(true);
    const run = await crewRuns(b, "touch MARKER", ALLOWS, undefined, { mode: "auto" }, gate.ask);
    expect(run).toMatchObject({ failed: [], ran: true, reviewed: 0 });
    expect(gate.asked).toEqual([expect.objectContaining({ runtime: "claude", tool: "Bash" })]);
    expect(gate.asked[0]?.runtimeReviews).toBeUndefined();
  });

  it("keeps the gate's block: the command does not run and the crewmate reads why", async () => {
    const b = claudeSeatBox(api);
    const run = await crewRuns(
      b,
      "curl -s https://example.invalid/x; touch MARKER",
      ALLOWS,
      undefined,
      { mode: "auto" },
      standInGate(false).ask,
    );
    expect(run).toMatchObject({ failed: [], ran: false, reviewed: 0 });
    expect(run.result).toContain(STOPPED);
  });

  it("stops a command under Ask first with no yes, and the turn goes on", async () => {
    const b = claudeSeatBox(api);
    const run = await crewRuns(b, "touch MARKER", ALLOWS, undefined, { mode: "ask" });
    expect(run).toMatchObject({ failed: [], ran: false, reviewed: 0 });
    expect(run.result).toContain("Crew actions is Ask first");
    expect(b.withheld).toEqual([]);
  });
});
