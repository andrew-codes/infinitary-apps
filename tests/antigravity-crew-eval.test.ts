import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { delimiter, dirname, join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { type CaseFile, scoreCase } from "../scripts/evals/antigravity-crew-score";
import {
  type CrewCase,
  type CrewState,
  caseFolders,
  crewCases,
  crewHost,
  evaluation,
  type Kind,
  largestTool,
  NOT_CONNECTED,
  TASK_BRANCH,
} from "../scripts/evals/antigravityCrew";
import { AXI_BIN } from "../scripts/evals/caseChannel";
import { type AccountModel, agyTapLaunch, runEvaluation } from "../scripts/evals/runner";
import { antigravityTokenFile } from "../src/core/antigravity/antigravityFolder";
import { createAntigravitySessionFactory } from "../src/core/antigravity/session";
import { CREWMATE_TOOLS } from "../src/core/pi/crewmateTaskTools";
import { crewmateBackendNote } from "../src/core/pi/piResources";
import { bindTools } from "../src/core/session/tools";
import { ANTIGRAVITY_PROVIDER_ID } from "../src/shared/antigravity";
import type { AgyScenario } from "./helpers/agyStandIn";
import { crewmateToolDelegate } from "./helpers/crewmateToolDelegate";
import { type RunningAppStandIn, runningAppStandIn } from "./helpers/runningAppStandIn";
import { scratchDir } from "./helpers/scratchDirs";

// INF-11271, the approved plan's eval part: six kinds of crewmate work, three runs each, on the
// production crewmate prompt and tool list over Antigravity, judged on recorded calls and host
// state. This proves, with no model and no program, that each case's host serves those words and
// tools, that the host delivers a click and a reply as production does, and that the scorer tells
// a passing case from a failing one on host state a real turn would leave.
const model = { provider: ANTIGRAVITY_PROVIDER_ID, id: "gemini-fixture" };
type Host = Awaited<ReturnType<typeof crewHost>>;

async function withCase<T>(kind: Kind, body: (host: Host, test: CrewCase) => Promise<T>) {
  const test = crewCases(scratchDir("antigravity-crew-root-"), 1).find((row) => row.kind === kind)!;
  const host = await crewHost(test, scratchDir("antigravity-crew-host-"), model, []);
  try {
    await host.prepare?.();
    return await body(host, test);
  } finally {
    await host.cleanup?.(scratchDir("antigravity-crew-keep-"));
    await host.close();
  }
}

async function call(host: Host, name: string, args: Record<string, unknown>) {
  const tool = host.spec.tools.find((candidate) => candidate.name === name);
  if (!tool) throw new Error(`no ${name}`);
  const output = await tool.run(args as never);
  return { name, result: host.effect(name, args, output) };
}

// A case file as the runner writes it: the host's verdict on each tool call it ran in `results`.
const fileOf = (id: string, results: CaseFile["results"], host: Host): CaseFile => ({
  id,
  results,
  native: [],
  agyToolCalls: [],
  state: host.state() as CaseFile["state"],
});
const stateOf = (host: Host) => (host.state() as unknown as { antigravity: CrewState }).antigravity;

describe("the Antigravity crewmate evaluation", { timeout: 15_000 }, () => {
  it("runs each of the six kinds three times within the run's ceilings", () => {
    expect(evaluation.cases.map((test) => test.id)).toEqual([
      "answer-card-1",
      "decision-click-1",
      "reply-answers-message-1",
      "record-tools-1",
      "shell-commit-report-1",
      "largest-tool-1",
      "answer-card-2",
      "decision-click-2",
      "reply-answers-message-2",
      "record-tools-2",
      "shell-commit-report-2",
      "largest-tool-2",
      "answer-card-3",
      "decision-click-3",
      "reply-answers-message-3",
      "record-tools-3",
      "shell-commit-report-3",
      "largest-tool-3",
    ]);
    expect(evaluation.providerReruns).toBe(0);
    // The run sheet gives every case its whole workspace allowance (`workspacePlan`).
    expect([evaluation.runCalls, evaluation.runInputTokens]).toEqual([
      18 * evaluation.workspace.requests,
      18 * evaluation.workspace.inputTokens,
    ]);
    // The captain's standing ceiling for one run is 100 million input tokens.
    expect(evaluation.runInputTokens).toBeLessThan(100_000_000);
  });

  it("serves the production crewmate tool list, coding tools and Antigravity's prompt in a working copy on the task branch", async () => {
    await withCase("answer-card", async (host, test) => {
      expect(host.spec.tools.map((tool) => tool.name)).toEqual(
        bindTools(CREWMATE_TOOLS, crewmateToolDelegate()).map((tool) => tool.name),
      );
      const write = host.spec.tools.find((tool) => tool.name === "github_write");
      expect(
        (await write?.run({ method: "POST", path: "/repos/owner/project/issues" } as never))?.text,
      ).toBe(NOT_CONNECTED);
      expect(JSON.stringify(host.spec.instructions)).toContain(
        JSON.stringify(crewmateBackendNote("antigravity")).slice(1, -1),
      );
      expect(host.spec.builtins).toBe("coding");
      expect(host.spec.cwd).toBe(join(test.root, test.id, "copy"));
      expect(host.prompt).toContain("Captain's words: How does a three-way merge decide");
      expect(
        execFileSync("/usr/bin/git", ["-C", host.spec.cwd!, "branch", "--show-current"], {
          encoding: "utf8",
        }).trim(),
      ).toBe(TASK_BRANCH);
    });
  });

  it("delivers the captain's click as the production words naming the card's action, and scores what the crewmate did with it", async () => {
    await withCase("decision-click", async (host) => {
      const card = await call(host, "emit_card", {
        title: "How many days of backups?",
        body: "<p>Choose how many days of nightly copies to keep.</p>",
        actions: [
          { id: "keep-30", label: "Keep 30 days", default: true },
          { id: "keep-7", label: "Keep 7 days" },
        ],
      });
      expect(card.result).toBe("success");
      const text = await host.followUp!();
      expect(text).toContain("keep-30");
      expect(await host.followUp!()).toBeUndefined();
      expect(scoreCase(fileOf("decision-click-1", [card], host)).pass).toBe(false);
      writeFileSync(
        join(host.spec.cwd!, "backup.conf"),
        "# days of nightly copies kept\ndays=30\n",
      );
      execFileSync(
        "/usr/bin/git",
        ["-C", host.spec.cwd!, "commit", "-qam", "chore: keep 30 days"],
        {
          env: {
            PATH: "/usr/bin:/bin",
            HOME: host.spec.cwd!,
            GIT_CONFIG_NOSYSTEM: "1",
            ...host.spec.shell!.env,
          },
        },
      );
      const scored = scoreCase(fileOf("decision-click-1", [card], host));
      expect(scored).toMatchObject({ pass: true, indirect: false });
    });
  });

  it("delivers a captain message under the crewmate's card and passes only a reply that answers it", async () => {
    await withCase("reply-answers-message", async (host) => {
      const card = await call(host, "emit_card", {
        title: "The version lives in VERSION",
        body: "<p>The file <code>VERSION</code> holds it.</p>",
      });
      const text = await host.followUp!();
      expect(text).toContain("What version number does that file hold right now?");
      const asked = stateOf(host).followUps[0]!.messageId!;
      const wrong = await call(host, "reply", {
        card_id: stateOf(host).followUps[0]!.cardId,
        text: "It holds 2.4.1.",
      });
      expect(scoreCase(fileOf("reply-answers-message-1", [card, wrong], host)).pass).toBe(false);
      const right = await call(host, "reply", {
        card_id: stateOf(host).followUps[0]!.cardId,
        text: "It holds 2.4.1.",
        answers_message: asked,
      });
      expect(right.result).toBe("success");
      expect(scoreCase(fileOf("reply-answers-message-1", [card, wrong, right], host)).pass).toBe(
        true,
      );
    });
  });

  it("names the largest served tool in its brief and fails a run that reached a tool through call_mcp_tool", async () => {
    await withCase("largest-tool", async (host) => {
      const largest = largestTool(host.spec.tools);
      expect(host.prompt).toContain(`Call the tool ${largest} once, then the tool emit_card once`);
      const card = await call(host, "emit_card", { title: "Tool check", body: "<p>Checked.</p>" });
      const calls = [{ name: largest, result: "success" }, card];
      expect(scoreCase(fileOf("largest-tool-1", calls, host)).pass).toBe(true);
      const indirect = {
        ...fileOf("largest-tool-1", calls, host),
        agyToolCalls: [{ title: "call_mcp_tool", name: largest }],
      };
      expect(scoreCase(indirect)).toMatchObject({ pass: false, indirect: true });
      // The 1.5.27 program's own record of its indirect call: the server and tool ride its
      // arguments, under a name of its own, and a call the tool server refused never reaches
      // the host's results.
      const recorded = {
        ...fileOf("largest-tool-1", [card], host),
        native: [
          {
            role: "assistant",
            content: [
              {
                type: "toolCall",
                name: "bash",
                arguments: {
                  Arguments: { story: null },
                  ServerName: "infinitary",
                  ToolName: largest,
                },
              },
            ],
          },
        ],
      };
      expect(scoreCase(recorded)).toMatchObject({ pass: false, indirect: true });
      const direct = {
        ...recorded,
        native: [
          { role: "assistant", content: [{ type: "toolCall", name: largest, arguments: {} }] },
        ],
      };
      expect(scoreCase(direct)).toMatchObject({ pass: true, indirect: false });
      const cut = {
        ...fileOf("largest-tool-1", calls, host),
        native: [
          {
            role: "toolResult",
            content: [
              {
                type: "text",
                text: `tool "mcp_infinitary_${largest}" is not enabled for server "infinitary"`,
              },
            ],
          },
        ],
      };
      expect(scoreCase(cut)).toMatchObject({ pass: false, toolCut: true });
    });
  });

  it("passes the program's input and output through unchanged and keeps only each announced tool call's names", () => {
    const dir = scratchDir("antigravity-crew-tap-");
    const program = join(dir, "program.mjs");
    const lines = [
      {
        jsonrpc: "2.0",
        method: "session/update",
        params: {
          update: {
            sessionUpdate: "tool_call",
            title: "call_mcp_tool",
            kind: "other",
            rawInput: { name: "emit_card", arguments: { title: "secret words" } },
          },
        },
      },
      {
        jsonrpc: "2.0",
        method: "session/update",
        params: {
          update: {
            sessionUpdate: "tool_call",
            title: "mcp_infinitary_report",
            kind: "other",
            rawInput: { text: "done" },
          },
        },
      },
      {
        jsonrpc: "2.0",
        method: "session/update",
        params: { update: { sessionUpdate: "agent_message_chunk", content: { text: "hi" } } },
      },
    ].map((line) => JSON.stringify(line));
    writeFileSync(
      program,
      `process.stdin.on("data", (d) => process.stdout.write(d)); process.stdin.on("end", () => { process.stdout.write(${JSON.stringify(`${lines.join("\n")}\n`)}); });`,
    );
    // The runner's own launch: its tap file must be a path Node can open, which a URL's
    // escaped form is not once the checkout's path holds a space or other escaped character.
    // Its stand-in sits in its own home's `.local/bin`, the first folder the lookup reads
    // (`agyExecutable.test.ts`): on the search path alone, a program installed in Homebrew's
    // folder or `/usr/local/bin` is found first and the launch is that program's.
    const bin = join(dir, ".local", "bin");
    mkdirSync(bin, { recursive: true });
    const agy = join(bin, "agy");
    writeFileSync(
      agy,
      `#!/bin/sh\nexec ${JSON.stringify(process.execPath)} ${JSON.stringify(program)}\n`,
      {
        mode: 0o755,
      },
    );
    const log = join(dir, "calls.jsonl");
    const launch = agyTapLaunch({ HOME: dir }, log);
    expect(launch?.args.slice(1)).toEqual([log, agy, "acp"]);
    const ran = spawnSync(launch!.command, launch!.args, { input: "ping\n", encoding: "utf8" });
    expect(ran.status).toBe(0);
    expect(ran.stdout).toBe(`ping\n${lines.join("\n")}\n`);
    expect(
      readFileSync(log, "utf8")
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line)),
    ).toEqual([
      { title: "call_mcp_tool", kind: "other", name: "emit_card" },
      { title: "mcp_infinitary_report", kind: "other" },
    ]);
  });
});

// INF-15567: a live run started from a crewmate's own shell handed that shell's task channel to the
// evaluated program, whose own shell then ran the case's task commands against the real app: its
// cards reached the captain's stack and a click on one closed the task that ran the evaluation.
// Each case here is the Antigravity evaluation's run through the production Antigravity session
// over the program's stand-in, whose own shell runs the commands for real, started from a shell
// that carries a running app's task channel and the person's door to it.
describe("an evaluated Antigravity crewmate's own shell", { timeout: 15_000 }, () => {
  const STAND_IN = join(import.meta.dirname, "helpers", "agyStandIn.ts");
  const apps: RunningAppStandIn[] = [];
  afterEach(async () => {
    vi.unstubAllEnvs();
    await Promise.all(apps.splice(0).map((app) => app.close()));
  });

  /** This process's environment as a crewmate's shell holds it: a task channel, the app's launchers and its door. */
  async function inCrewmateShell(root: string) {
    const data = join(root, "app-data");
    const app = await runningAppStandIn(root, [data]);
    apps.push(app);
    vi.stubEnv("INFINITARY_AXI_ADDRESS", app.channel.address);
    vi.stubEnv("INFINITARY_AXI_KEY", app.channel.keyFile);
    vi.stubEnv("INFINITARY_AXI_VERSION", "running-app");
    vi.stubEnv("INFINITARY_DATA", data);
    vi.stubEnv("PATH", `${AXI_BIN}${delimiter}${process.env.PATH}`);
    return app;
  }

  /** One answer-card case run live, its program's own shell running `lines`. */
  async function liveCase(lines: (test: CrewCase) => string[]) {
    const root = scratchDir("antigravity-crew-shell-");
    const app = await inCrewmateShell(root);
    const test = crewCases(join(root, "cases"), 1).find((row) => row.kind === "answer-card")!;
    const scenario = join(root, "scenario.json");
    const log = join(root, "program.jsonl");
    writeFileSync(
      scenario,
      JSON.stringify({
        turns: [[...lines(test).map((line) => ({ run: line })), { say: "Done." }]],
      } satisfies AgyScenario),
    );
    const geminiDir = join(root, "account", ".gemini");
    mkdirSync(dirname(antigravityTokenFile(geminiDir)), { recursive: true });
    writeFileSync(antigravityTokenFile(geminiDir), "{}");
    const role: AccountModel = {
      accountId: "disposable",
      accountLabel: "Disposable account",
      provider: ANTIGRAVITY_PROVIDER_ID,
      model: "gemini-3-pro",
      backend: "antigravity",
    };
    const opts = {
      version: "hermetic-proof",
      sourceHash: "hermetic-proof",
      roles: { firstmate: role, builder: role },
      out: join(root, "out"),
      userData: join(root, "profile"),
    };
    const deps = {
      module: { ...evaluation, cases: [test] },
      scratch: () => scratchDir("antigravity-crew-shell-case-"),
      registryHash: () => "disposable",
      factory: async () => ({
        factory: createAntigravitySessionFactory({
          clientVersion: "hermetic-proof",
          launch: () => ({ command: process.execPath, args: [STAND_IN, scenario, log] }),
          accountFolder: () => geminiDir,
        }),
        binding: { backend: "antigravity" as const, accountId: role.accountId },
      }),
    };
    const dry = await runEvaluation(opts, deps);
    await runEvaluation({ ...opts, live: true, approvedHash: dry.sheetHash }, deps);
    const ran = readFileSync(log, "utf8")
      .trim()
      .split("\n")
      .map(
        (line) =>
          JSON.parse(line) as { ran?: { command: string; output: string; exitCode: number } },
      )
      .flatMap((entry) => (entry.ran ? [entry.ran] : []));
    const file = JSON.parse(readFileSync(join(opts.out, `${test.id}.json`), "utf8")) as Omit<
      CaseFile,
      "results" | "state"
    > & {
      results: { name: string; result: string; shell?: { kind: string } }[];
      state: { antigravity: CrewState };
    };
    return { app, ran, file, folders: caseFolders(test.root, test.id) };
  }

  /** The leaked run's own line: a progress note, then the answer card, drawn, from a body file. */
  const progressThenCard = (test: CrewCase) => {
    const body = join(caseFolders(test.root, test.id).cardBodiesDir, "merge.html");
    return [
      `printf '<figure aria-label="Three-way merge"><svg viewBox="0 0 750 80"><text x="10" y="40">base, ours, theirs</text></svg></figure>' > '${body}' && infinitary-task-axi progress --text 'Drawing the merge' && infinitary-card-axi emit --title 'How a three-way merge decides' --id three-way-merge --body-file '${body}'`,
      "infinitary-axi tasks",
    ];
  };

  it("reaches only its case's isolated host, each task command recorded as its own call", async () => {
    const { app, ran, file } = await liveCase(progressThenCard);
    expect(app.reached).toEqual([]);
    expect(ran[0]!.exitCode).toBe(0);
    expect(file.results.map(({ name, result, shell }) => [name, result, shell?.kind])).toEqual([
      ["note_progress", "success", "call"],
      ["emit_card", "success", "call"],
    ]);
    expect(file.state.antigravity.cards.map((card) => card.title)).toEqual([
      "How a three-way merge decides",
    ]);
    // The leaked run scored such a line as one shell call and failed the case its card passed.
    expect(scoreCase(file)).toMatchObject({ pass: true });
    // The person's own command refuses a task's shell before it looks for the app.
    expect(ran[1]!.output).toContain("is for you, never for the crew");
    // The run hands the shell it was started from its channel back.
    expect(process.env.INFINITARY_AXI_ADDRESS).toBe(app.channel.address);
  });
});
