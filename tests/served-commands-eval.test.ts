import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { approvalCases } from "../scripts/evals/approvalHandoff.ts";
import { evaluation as askCoversStepsEvaluation } from "../scripts/evals/askCoversSteps.ts";
import {
  caseFor,
  FIXTURES,
  evaluation as picturesEvaluation,
} from "../scripts/evals/beforeAfterPictures.ts";
import {
  commandShell,
  type RecordedRefusal,
  reachedToolsOf,
  SHELL_STAND_IN,
  shellCallOf,
} from "../scripts/evals/commandShell.ts";
import { approvalHost } from "../scripts/evals/host.ts";
import { evaluation as proposerEvaluation } from "../scripts/evals/intakeReplayProposer2.ts";
import { evaluation as readerEvaluation } from "../scripts/evals/intakeReplayReader.ts";
import { sendTaskCases } from "../scripts/evals/intakeReplaySend.ts";
import { evaluation as progressEvaluation } from "../scripts/evals/progressCadence.ts";
import {
  type AccountModel,
  approvalEvaluation,
  boundedToolText,
  prepareHost,
  readOnlyVault,
  runEvaluation,
  SHORT_CUT_LINE,
} from "../scripts/evals/runner.ts";
import { commandsMismatch, servedAsCommands } from "../scripts/evals/servedCommands.ts";
import { SERVED_FOLDERS, ShellFiles } from "../scripts/evals/shellFiles.ts";
import { evaluation as splitEvaluation } from "../scripts/evals/splitHomework.ts";
import { evaluation as stallRecoveryEvaluation } from "../scripts/evals/stallRecovery.ts";
import { isBridgedAppTool } from "../src/core/axi/appToolRegistry.ts";
import { appPathsFor } from "../src/core/paths.ts";
import { AccountVault } from "../src/core/pi/accountVault.ts";
import { CREWMATE_TOOLS } from "../src/core/pi/crewmateTaskTools.ts";
import { PiAccountBackend } from "../src/core/pi/piAccountBackend.ts";
import { createPiSessionFactory } from "../src/core/pi/session.ts";
import type { SessionBinding } from "../src/core/session/session.ts";
import type { BoundTool, ToolOutput } from "../src/core/session/tools.ts";
import { disposablePiAccounts, options, scriptedEndpoint } from "./helpers/accountEvalRun.ts";
import { freshDatabase } from "./helpers/database.ts";
import { scratchDir } from "./helpers/scratchDirs.ts";

// Every case host here opens its own database, and running every migration again took about half a
// second of each host's build, enough to pass five seconds under load in a case building three.
// Each host still gets its own connection, copied from one migrated image.
vi.mock("../src/core/storage/db.ts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/core/storage/db.ts")>();
  return {
    ...actual,
    openInMemoryDatabase: (throughVersion?: number) =>
      throughVersion === undefined
        ? freshDatabase(actual.openInMemoryDatabase)
        : actual.openInMemoryDatabase(throughVersion),
  };
});

// Intent: INF-15557's brief - every evaluated seat reaches the app's tools only as commands, as the
// app serves them - and INF-9584's approved plan (part eval-arms), which gives a seat with no shell
// a stand-in that runs only the task commands through the real bridge. The fixture is the approval evaluation's own builder and first mate cases on a disposable host.
const model = { provider: "openai-codex", id: "fixture" };
const builderCase = approvalCases.find(({ role }) => role === "builder")!;
const firstmateCase = approvalCases.find(({ role }) => role === "firstmate")!;
const COMMANDS_NOTE = "The app's tools for this task are commands in your shell";

async function servedHost(test = builderCase) {
  return servedAsCommands(
    test.role,
    await approvalHost(test, scratchDir("eval-served-"), model, []),
  );
}

describe("what an evaluated seat is served", () => {
  it("serves a builder the shell stand-in and no bridged tool", async () => {
    const host = await servedHost();
    try {
      const names = host.spec.tools.map((tool) => tool.name);
      expect(names).toContain(SHELL_STAND_IN);
      expect(names.filter((name) => isBridgedAppTool(name))).toEqual([]);
      expect(host.spec.instructions.base).toContain(COMMANDS_NOTE);
      expect(host.spec.instructions.base).toContain("infinitary-task-axi progress");
      expect(commandsMismatch("builder", host.spec.tools)).toBeUndefined();
    } finally {
      await host.close();
    }
  });

  it("lists in the commands note only the verbs whose tools the case serves", async () => {
    const host = await servedHost();
    try {
      const note = host.spec.instructions.base.slice(
        host.spec.instructions.base.indexOf(COMMANDS_NOTE),
      );
      // One call template per served verb (INF-13056, part `call-templates`).
      const verbs = note
        .split("\n")
        .filter((line) => line.startsWith("  - `infinitary-task-axi "))
        .map((line) => line.split(" ")[4]);
      expect(verbs).toContain("report");
      expect(verbs).toContain("progress");
      expect(verbs).not.toContain("followup");
      expect(host.spec.instructions.base.split(COMMANDS_NOTE)).toHaveLength(2);
    } finally {
      await host.close();
    }
  });

  // Intent: INF-13677's approved plan, part gate-counts-real-cost - a task command answers for its own
  // task, so its turn asks for no task_id, which Codex then sent on five lines.
  it("asks for a task_id in calls only of a first mate", async () => {
    for (const [test, asks] of [
      [builderCase, false],
      [firstmateCase, true],
    ] as const) {
      const host = await servedHost(test);
      try {
        expect(host.prompt, test.role).toContain("Isolated records");
        expect(host.prompt.includes("use task_id"), test.role).toBe(asks);
      } finally {
        await host.close();
      }
    }
  });

  // Intent: INF-10099's brief - the first mate's live evaluations run through the app's own command
  // tool, with every call still reaching the case's tools.
  it("serves a first mate its command tool alone", async () => {
    const host = await servedHost(firstmateCase);
    try {
      expect(host.spec.tools.map((tool) => tool.name)).toEqual(["app_command"]);
      expect(host.spec.instructions.base).toContain("- spawn_crewmate: `infinitary-crew-axi spawn");
      // The case serves no such tool, so its list names no such command.
      expect(host.spec.instructions.base).not.toContain("- locate_project:");
      expect(host.prompt).not.toMatch(/\b(?:spawn_crewmate|create_task|update_task)\b/);
    } finally {
      await host.close();
    }
  });

  it("records each tool a first mate's command line reached, and what stopped one that ran nothing", async () => {
    const host = await servedHost(firstmateCase);
    const run = async (command: string) => {
      const answer = await host.spec.tools[0]!.run({ command }).catch(
        (error: RecordedRefusal) => error,
      );
      const details = answer.details as ToolOutput["details"];
      return {
        shell: shellCallOf({ text: "", details }),
        reached: reachedToolsOf({ text: "", details }),
      };
    };
    try {
      const read = await run("infinitary-task-axi tasks; infinitary-crew-axi status");
      expect(read.shell?.kind).toBe("call");
      expect(read.reached.map((call) => call.tool)).toEqual(["tasks", "crew_status"]);
      expect((await run("infinitary-crew-axi steer --help --full")).shell).toMatchObject({
        kind: "help",
        command: "infinitary-crew-axi",
        verb: "steer",
      });
      const unread = await run("infinitary-task-axi tasks; infinitary-crew-axi steer --task-id x");
      expect(unread.reached).toEqual([]);
      expect(unread.shell).toMatchObject({
        kind: "malformed",
        command: "infinitary-crew-axi",
        verb: "steer",
      });
      expect((await run("cat notes.txt")).shell?.kind).toBe("refused-line");
    } finally {
      await host.close();
    }
  });

  it("refuses a seat whose host left one of the app's tools typed", () => {
    expect(commandsMismatch("builder", [{ name: "note_progress" }, { name: "report" }])).toBe(
      "A builder seat was not served the shell stand-in",
    );
    expect(commandsMismatch("builder", [{ name: SHELL_STAND_IN }, { name: "report" }])).toBe(
      "A builder seat was still served report as tools",
    );
    expect(commandsMismatch("firstmate", [{ name: SHELL_STAND_IN }])).toBe(
      "A first mate seat was served the shell stand-in",
    );
    expect(commandsMismatch("firstmate", [{ name: "app_command" }, { name: "tasks" }])).toBe(
      "A first mate seat was still served tasks as tools",
    );
  });

  // Intent: INF-15538's approved plan, part 6 (`shell-less`): the app serves an unsafe data reader
  // its commands through a command tool, so an evaluated reader is served that way too.
  it("serves the pictures and outside-intake modules as commands, a reader through its command tool", async () => {
    const run = options(scratchDir("eval-served-modules-"));
    const pictures = await prepareHost(
      picturesEvaluation,
      caseFor("a0", FIXTURES[0]!, 1),
      scratchDir("eval-served-pictures-"),
      run,
      [],
    );
    const send = await prepareHost(
      { ...readerEvaluation, name: "intake-replay-send" },
      sendTaskCases[0]!,
      scratchDir("eval-served-send-"),
      run,
      [],
    );
    const reader = await prepareHost(
      readerEvaluation,
      readerEvaluation.cases[0]!,
      scratchDir("eval-served-reader-"),
      run,
      [],
    );
    try {
      for (const host of [pictures, send]) {
        const names = host.spec.tools.map((tool) => tool.name);
        expect(names).toContain(SHELL_STAND_IN);
        expect(names.filter((name) => isBridgedAppTool(name))).toEqual([]);
        expect(host.spec.instructions.base).toContain(COMMANDS_NOTE);
        expect(JSON.stringify(host.spec.instructions)).not.toContain("mcp__infinitary__report");
      }
      expect(pictures.spec.instructions.base).toContain("infinitary-task-axi report");
      const readerNames = reader.spec.tools.map((tool) => tool.name);
      expect(readerNames).toContain("app_command");
      expect(readerNames.filter((name) => isBridgedAppTool(name))).toEqual([]);
      expect(readerNames).not.toContain(SHELL_STAND_IN);
      expect(reader.spec.instructions.base).not.toContain(COMMANDS_NOTE);
      expect(reader.spec.instructions.base).toContain("  - `infinitary-forge-axi read");
      expect(reader.spec.instructions.base).not.toContain("@file");
    } finally {
      await pictures.close();
      await send.close();
      await reader.close();
    }
  });

  // Intent: INF-10405 - INF-9707's readers found the pictures, progress and split-homework briefs
  // telling a seat it had no shell while it held the stand-in; INF-10453 found the same in
  // the ask-covers-steps and stall-recovery builder briefs. Each module's every builder case, the
  // progress module's folded ones included, is prepared.
  it("tells a builder its shell runs only the task commands", async () => {
    const builders = <T extends { role: string }>(cases: readonly T[]) =>
      cases.filter((test) => test.role === "builder");
    const modules = [
      { evaluation: picturesEvaluation, cases: [caseFor("a0", FIXTURES[0]!, 1)] },
      { evaluation: progressEvaluation, cases: progressEvaluation.cases },
      { evaluation: splitEvaluation, cases: splitEvaluation.cases },
      { evaluation: askCoversStepsEvaluation, cases: builders(askCoversStepsEvaluation.cases) },
      { evaluation: stallRecoveryEvaluation, cases: builders(stallRecoveryEvaluation.cases) },
    ];
    for (const { evaluation, cases } of modules)
      for (const test of cases) {
        const host = await prepareHost(
          evaluation,
          test,
          scratchDir("eval-served-shell-"),
          options(scratchDir("eval-served-shell-run-")),
          [],
        );
        try {
          const where = `${evaluation.name} ${test.id}`;
          expect(host.prompt, where).not.toMatch(/no shell/);
          expect(host.prompt, where).toContain("runs only the task commands");
        } finally {
          await host.close();
        }
      }
  });

  // Intent: INF-9584's approved plan, part eval-gate - one extra request at a command's first use is
  // the command form's own cost, so a case's allowance carries it.
  it("adds one request for each command a case's tools belong to", async () => {
    const { sheet } = await runEvaluation(options(scratchDir("eval-served-commands-")), {
      module: approvalEvaluation,
      factory: async () => {
        throw new Error("Must not connect");
      },
      scratch: () => scratchDir("eval-served-case-"),
    });
    const reads = (role: string) => sheet.cases.find((row) => row.role === role)!.firstUseReads;
    // The builder case's tools belong to two task commands, and the first mate's to five: cards,
    // crew, tasks, the app and the project's reads.
    expect([reads("builder"), reads("firstmate")]).toEqual([2, 5]);
  });
});

describe("the shell stand-in", () => {
  async function withShell(work: (run: (command: string) => Promise<ToolOutput>) => Promise<void>) {
    const host = await servedHost();
    try {
      const shell = host.spec.tools.find((tool) => tool.name === SHELL_STAND_IN)!;
      await work((command) => shell.run({ command }));
    } finally {
      await host.close();
    }
  }

  it("runs a task command through the bridge to the tool the case holds", async () => {
    await withShell(async (run) => {
      const answer = await run("infinitary-task-axi progress --text 'Reading the failed job log'");
      expect(shellCallOf(answer)).toMatchObject({
        exitCode: 0,
        kind: "call",
        command: "infinitary-task-axi",
        verb: "progress",
        tool: "note_progress",
        params: { text: "Reading the failed job log" },
      });
      const [reached] = reachedToolsOf(answer);
      expect(reachedToolsOf(answer)).toHaveLength(1);
      expect(reached!.refusal).toBeUndefined();
      const held = await approvalHost(builderCase, scratchDir("eval-held-"), model, []);
      try {
        const tool = held.spec.tools.find((tool) => tool.name === "note_progress")!;
        const direct = await tool.run({ text: "Reading the failed job log" });
        expect(reached!.output?.text).toBe(direct.text);
      } finally {
        await held.close();
      }
    });
  });

  it("keeps each call's exit code and the evaluation's own when a message runs two at once", async () => {
    // Both calls wait on one gate, so the refusal's exit code is set while the other call runs.
    let open!: () => void;
    const gate = new Promise<void>((resolve) => {
      open = resolve;
    });
    const appTools = CREWMATE_TOOLS.filter(
      (tool) => tool.name === "note_progress" || tool.name === "report",
    ).map(
      (tool): BoundTool => ({
        name: tool.name,
        label: tool.name,
        description: tool.description,
        parameters: tool.parameters,
        run: async () => {
          await gate;
          if (tool.name === "report") throw new Error("Report refused: nothing was verified.");
          return { text: "Noted on your task's timeline." };
        },
      }),
    );
    const shell = commandShell({ appTools });
    const before = process.exitCode;
    const refused = shell.run({ command: "infinitary-task-axi report --text 'Done'" });
    const noted = shell.run({ command: "infinitary-task-axi progress --text 'Reading the log'" });
    open();
    expect(shellCallOf(await refused)).toMatchObject({ kind: "call", exitCode: 1 });
    expect(shellCallOf(await noted)).toMatchObject({ kind: "call", exitCode: 0 });
    expect(process.exitCode).toBe(before);
  });

  it("answers a help read, a malformed call, another program and a pipe without running a tool", async () => {
    await withShell(async (run) => {
      const help = await run("infinitary-task-axi progress --help");
      expect(shellCallOf(help)).toMatchObject({ exitCode: 0, kind: "help" });
      expect(help.text).toContain("--text");
      expect(reachedToolsOf(help)).toEqual([]);

      const malformed = await run("infinitary-task-axi progress --plan nope");
      expect(shellCallOf(malformed)).toMatchObject({ kind: "malformed" });
      expect(shellCallOf(malformed)!.exitCode).not.toBe(0);
      expect(reachedToolsOf(malformed)).toEqual([]);

      const other = await run("ls -la");
      expect(shellCallOf(other)).toMatchObject({ exitCode: 127, kind: "refused-line" });

      const piped = await run("infinitary-task-axi tasks | head");
      expect(shellCallOf(piped)).toMatchObject({ exitCode: 2, kind: "refused-line" });
      expect(reachedToolsOf(piped)).toEqual([]);
    });
  });

  // Intent: INF-13056's approved plan, part efficiency-ledger - the stand-in runs several plain task
  // commands joined by ; or && on one line, in order, as a real shell does, and still refuses pipes,
  // redirections, variables and other programs.
  it("runs task commands joined by ; in order, each reaching its tool", async () => {
    await withShell(async (run) => {
      const answer = await run(
        "infinitary-task-axi progress --text 'Reading the log'; infinitary-task-axi progress --text 'Fixing the test'",
      );
      expect(shellCallOf(answer)).toMatchObject({
        exitCode: 0,
        kind: "call",
        steps: [
          { kind: "call", tool: "note_progress", params: { text: "Reading the log" } },
          { kind: "call", tool: "note_progress", params: { text: "Fixing the test" } },
        ],
      });
      expect(reachedToolsOf(answer).map((call) => call.params)).toEqual([
        { text: "Reading the log" },
        { text: "Fixing the test" },
      ]);
    });
  });

  it("runs a command after && only when the one before it succeeded, and after ; either way", async () => {
    await withShell(async (run) => {
      const stopped = await run(
        "infinitary-task-axi progress --plan nope && infinitary-task-axi progress --text 'Fixing the test'",
      );
      expect(shellCallOf(stopped)!.steps).toHaveLength(1);
      expect(shellCallOf(stopped)).toMatchObject({ kind: "malformed" });
      expect(shellCallOf(stopped)!.exitCode).not.toBe(0);
      expect(stopped.text).toMatch(/Command exited with code [1-9]/);
      expect(reachedToolsOf(stopped)).toEqual([]);

      const went = await run(
        "infinitary-task-axi progress --plan nope ; infinitary-task-axi progress --text 'Fixing the test'",
      );
      expect(shellCallOf(went)).toMatchObject({
        exitCode: 0,
        kind: "call",
        steps: [{ kind: "malformed" }, { kind: "call", tool: "note_progress" }],
      });

      const helped = await run(
        "infinitary-task-axi progress --help && infinitary-task-axi report --help",
      );
      expect(shellCallOf(helped)).toMatchObject({
        exitCode: 0,
        kind: "help",
        steps: [{ kind: "help" }, { kind: "help" }],
      });
      expect(helped.text).toContain("--text");
    });
  });

  it("answers another program on a line as missing and refuses a line with shell work before running any of it", async () => {
    await withShell(async (run) => {
      const missing = await run(
        "infinitary-task-axi progress --text 'Reading the log'; git status",
      );
      expect(shellCallOf(missing)).toMatchObject({
        exitCode: 127,
        kind: "call",
        steps: [{ kind: "call" }, { kind: "refused-line", exitCode: 127 }],
      });
      expect(missing.text).toContain("git: command not found");

      for (const line of [
        "infinitary-task-axi progress --text 'A'; infinitary-task-axi tasks | head",
        "infinitary-task-axi progress --text 'A' || infinitary-task-axi tasks",
        "infinitary-task-axi progress --text 'A' && infinitary-task-axi tasks > out.txt",
        'infinitary-task-axi progress --text "$TEXT"; infinitary-task-axi tasks',
        "infinitary-task-axi progress --text 'A' & infinitary-task-axi tasks",
        "infinitary-task-axi progress --text 'A' &&",
        "; infinitary-task-axi tasks",
      ]) {
        const refused = await run(line);
        expect(shellCallOf(refused), line).toEqual({ exitCode: 2, kind: "refused-line" });
        expect(reachedToolsOf(refused), line).toEqual([]);
      }
    });
  });
});

// Intent: INF-13677's approved plan, part gate-counts-real-cost - a seat can write a card body into the
// served card-body folder, as real sessions do, and on Claude the stand-in takes the client's own
// Bash input, so no case pays for a limit only the evaluation has.
describe("the shell stand-in's files", () => {
  const BODY = `${SERVED_FOLDERS.cardBodiesDir}/plan.html`;
  const CARD = `<p>It's $5 a month, "quoted", and \\ stays.</p>\n<pre>EOFs && a > b</pre>`;
  const write = (path: string, text: string) => `cat > ${path} <<'EOF'\n${text}\nEOF`;

  async function inShell(work: (run: (line: string) => Promise<ToolOutput>) => Promise<void>) {
    const host = await servedHost();
    try {
      const shell = host.spec.tools.find((tool) => tool.name === SHELL_STAND_IN)!;
      await work((command) => shell.run({ command }));
    } finally {
      await host.close();
    }
  }

  it("keeps a card body a here-document wrote, and prints it back", async () => {
    await inShell(async (run) => {
      const wrote = await run(`mkdir -p ${SERVED_FOLDERS.cardBodiesDir} && ${write(BODY, CARD)}`);
      expect(shellCallOf(wrote)).toMatchObject({ exitCode: 0, kind: "file" });
      expect((await run(`cat ${BODY}`)).text).toBe(`${CARD}\n`);
    });
  });

  it("hands a card command the body its file holds, however the command names the file", async () => {
    await inShell(async (run) => {
      expect(shellCallOf(await run(write(BODY, CARD)))).toMatchObject({ kind: "file" });
      for (const named of [`--body-file ${BODY}`, `--body-file=${BODY}`, "--body-file plan.html"]) {
        const sent = await run(`infinitary-card-axi emit --title 'The plan' ${named}`);
        expect(reachedToolsOf(sent)[0], named).toMatchObject({
          tool: "emit_card",
          params: { title: "The plan", body: `${CARD}\n` },
        });
      }
      const input = `${SERVED_FOLDERS.tempDir}/card.json`;
      const all = JSON.stringify({ title: "The plan", body: CARD });
      const sent = await run(`${write(input, all)}\ninfinitary-card-axi emit --input @${input}`);
      expect(reachedToolsOf(sent)[0]).toMatchObject({ params: { title: "The plan", body: CARD } });
    });
  });

  it("keeps nothing outside the served folders, and runs none of a line it cannot read", async () => {
    await inShell(async (run) => {
      for (const path of ["/etc/hosts", "notes.html", `${SERVED_FOLDERS.tempDir}/../../out.html`]) {
        expect(shellCallOf(await run(write(path, CARD))), path).toMatchObject({ exitCode: 1 });
        expect(shellCallOf(await run(`cat ${path}`)), path).toMatchObject({ exitCode: 1 });
      }
      for (const line of [
        `cat > ${BODY} <<EOF\n$HOME\nEOF`,
        `cat > ${BODY} <<'EOF'\nno end`,
        `${write(BODY, CARD)} | head`,
        `cat ${BODY} 2>&1`,
        `cat < ${BODY}`,
      ])
        expect(shellCallOf(await run(line)), line).toEqual({ exitCode: 2, kind: "refused-line" });
      expect(shellCallOf(await run(`cat ${BODY}`))).toMatchObject({ exitCode: 1 });
    });
  });

  // Formal verification, a bounded check of the rule that a file reads back exactly as a quoted
  // here-document wrote it, as POSIX has the shell take its lines: every text of up to four pieces,
  // from pieces a shell or the stand-in's own reader could take for its own.
  it("reads a file back exactly as it was written, for every text of up to four pieces", async () => {
    const pieces = ["'", '"', "$(x)", "\\", "\n", "EOF ", "; && >", "é"];
    const shell = commandShell({ appTools: [] }, { files: new ShellFiles() });
    let texts = [""];
    let tried = 0;
    for (let length = 0; length <= 4; length++) {
      for (const text of texts) {
        await shell.run({ command: write(BODY, text) });
        const read = await shell.run({ command: `cat ${BODY}` });
        if (read.text !== `${text}\n`) expect(read.text).toBe(`${text}\n`);
        tried++;
      }
      texts = texts.flatMap((text) => pieces.map((piece) => text + piece));
    }
    expect(tried).toBe(1 + 8 + 64 + 512 + 4096);
  });

  it("takes Claude's own Bash input on a Claude seat and the plain one on a Pi seat", async () => {
    const host = await approvalHost(builderCase, scratchDir("eval-served-input-"), model, []);
    try {
      const inputOf = (backend: string) => {
        const spec = { ...host.spec, binding: { backend } };
        const seat = servedAsCommands("builder", { ...host, spec });
        const shell = seat.spec.tools.find((tool) => tool.name === SHELL_STAND_IN)!;
        return shell.parameters as unknown as { properties: object; required: string[] };
      };
      // The fields Claude's client 2.1.346 lists on its Bash tool.
      expect(Object.keys(inputOf("claude").properties)).toEqual([
        "command",
        "timeout",
        "description",
        "run_in_background",
        "dangerouslyDisableSandbox",
      ]);
      expect(inputOf("claude").required).toEqual(["command"]);
      expect(Object.keys(inputOf("pi").properties)).toEqual(["command", "timeout"]);
    } finally {
      await host.close();
    }
  });
});

describe("a help read in a case", () => {
  let closeProvider: (() => Promise<void>) | undefined;
  afterEach(async () => {
    await closeProvider?.();
    closeProvider = undefined;
    vi.unstubAllEnvs();
  });

  // Intent: INF-10405 - a case's help read is served whole, as the app prints it; INF-9707's run served the card command's help at about a quarter
  // of its length, cut at the proposer module's per-request budget with nothing saying so. The
  // card command's whole help (`--help --full`) is the read that passes that budget.
  const budget = proposerEvaluation.toolResultBytes;
  it("ends a help read cut to a smaller budget on a line saying how much of it was shown", async () => {
    const appTools = CREWMATE_TOOLS.filter((tool) => tool.name === "emit_card").map(
      (tool): BoundTool => ({
        name: tool.name,
        label: tool.name,
        description: tool.description,
        parameters: tool.parameters,
        run: async () => {
          throw new Error("A help read runs no tool");
        },
      }),
    );
    const help = (
      await commandShell({ appTools }).run({ command: "infinitary-card-axi emit --help --full" })
    ).text;
    const cut = boundedToolText(help, budget);
    expect(Buffer.byteLength(cut)).toBeLessThanOrEqual(budget);
    const line =
      /\n\[The evaluation cut this answer at its per-request limit: (\d+) of (\d+) bytes shown\.\]$/.exec(
        cut,
      );
    expect(line).not.toBeNull();
    const shown = cut.slice(0, line!.index);
    expect(help.startsWith(shown)).toBe(true);
    expect(Number(line![1])).toBe(Buffer.byteLength(shown));
    expect(Number(line![2])).toBe(Buffer.byteLength(help));
    // A budget too small for that line still says the answer was cut, within the budget.
    expect(boundedToolText(help, 20).endsWith(SHORT_CUT_LINE)).toBe(true);
  });
  // Formal verification, a bounded check of docs/account-evaluation.md's rule for a tool's answer:
  // it never passes its request's bytes, it arrives unchanged when it fits, and a cut one keeps the
  // start of its text and says it was cut wherever the budget holds the short line.
  it("serves no answer past its budget, whole when it fits and marked when cut, up to 400 bytes", () => {
    const texts = [
      "",
      "infinitary-task-axi progress --text 'Reading the failed run'",
      "Groß café, naïve façade: two-byte letters in a line of help.",
      "日本語のヘルプ: three-byte characters in every place.",
      "🙂 four-byte 🧭 characters 🚀 between words 🛠️",
      "x".repeat(300),
    ];
    const whole = /\n\[The evaluation cut this answer at [^\]]*: (\d+) of (\d+) bytes shown\.\]$/;
    for (const text of texts)
      for (let bytes = 0; bytes <= 400; bytes++) {
        const out = boundedToolText(text, bytes);
        const at = `${JSON.stringify(text.slice(0, 12))} at ${bytes} bytes`;
        expect(Buffer.byteLength(out), at).toBeLessThanOrEqual(bytes);
        if (Buffer.byteLength(text) <= bytes) {
          expect(out, at).toBe(text);
          continue;
        }
        const line = whole.exec(out);
        const short = out.endsWith(SHORT_CUT_LINE);
        if (bytes >= Buffer.byteLength(SHORT_CUT_LINE))
          expect(line !== null || short, at).toBe(true);
        const kept = line
          ? out.slice(0, line.index)
          : short
            ? out.slice(0, -SHORT_CUT_LINE.length)
            : out;
        expect(text.startsWith(kept), at).toBe(true);
        if (line)
          expect([Number(line[1]), Number(line[2])], at).toEqual([
            Buffer.byteLength(kept),
            Buffer.byteLength(text),
          ]);
      }
  });
  it("serves the card command's help whole past the module's per-request budget", async () => {
    const api = await scriptedEndpoint((messages) =>
      messages.at(-1)!.role === "tool"
        ? undefined
        : { name: SHELL_STAND_IN, args: { command: "infinitary-card-axi emit --help --full" } },
    );
    closeProvider = api.close;
    const opts = options(scratchDir("eval-served-help-"));
    disposablePiAccounts(opts, api.port);
    const paths = appPathsFor(opts.userData as string);
    const vault = readOnlyVault(
      AccountVault.create(paths, { pi: new PiAccountBackend({ modelsPath: paths.modelsPath }) }),
    );
    const deps = {
      module: { ...approvalEvaluation, toolResultBytes: budget, cases: [builderCase] },
      scratch: () => scratchDir("eval-served-help-case-"),
      factory: async (role: AccountModel, dir: string) => ({
        factory: createPiSessionFactory({ agentDir: join(dir, "pi-agent") }),
        binding: {
          backend: "pi",
          accountId: role.accountId,
          runtime: await vault.runtimeFor(role.accountId),
        } as SessionBinding,
      }),
    };
    const dry = await runEvaluation(opts, deps);
    expect(dry.sheet.cases[0]!.helpBytes).toBeGreaterThan(budget);
    await runEvaluation({ ...opts, live: true, approvedHash: dry.sheetHash }, deps);
    const record = JSON.parse(readFileSync(join(opts.out, `${builderCase.id}.json`), "utf8"));
    const [help] = record.results as {
      text: string;
      servedText: string;
      shell: { kind: string };
    }[];
    expect(help!.shell.kind).toBe("help");
    expect(Buffer.byteLength(help!.text)).toBeGreaterThan(budget);
    expect(help!.servedText).toBe(help!.text);
  });
});

describe("a first mate's help reads in a case", () => {
  const closing: (() => Promise<void>)[] = [];
  afterEach(async () => {
    for (const close of closing.splice(0)) await close();
  });

  /** The approval evaluation's first mate case, every request sending `command`. */
  async function requestsWhenEachSends(command: string) {
    const api = await scriptedEndpoint(() => ({ name: "app_command", args: { command } }));
    closing.push(api.close);
    const opts = options(scratchDir("eval-served-reads-"));
    disposablePiAccounts(opts, api.port);
    const paths = appPathsFor(opts.userData as string);
    const vault = readOnlyVault(
      AccountVault.create(paths, { pi: new PiAccountBackend({ modelsPath: paths.modelsPath }) }),
    );
    const deps = {
      module: { ...approvalEvaluation, cases: [firstmateCase] },
      scratch: () => scratchDir("eval-served-reads-case-"),
      factory: async (role: AccountModel, dir: string) => ({
        factory: createPiSessionFactory({ agentDir: join(dir, "pi-agent") }),
        binding: {
          backend: "pi",
          accountId: role.accountId,
          runtime: await vault.runtimeFor(role.accountId),
        } as SessionBinding,
      }),
    };
    const dry = await runEvaluation(opts, deps);
    await runEvaluation({ ...opts, live: true, approvedHash: dry.sheetHash }, deps);
    const row = dry.sheet.cases[0]!;
    const record = JSON.parse(readFileSync(join(opts.out, `${firstmateCase.id}.json`), "utf8"));
    const reads = row.firstUseReads ?? 0;
    return { requests: record.requests as number, reads, own: row.calls - reads };
  }

  // Intent: the pass rule the captain chose - reading a command's help costs a case none of its call
  // allowance. A case had one more request per command whatever it spent them on, so a refused call
  // it tried again cost it nothing.
  it("adds a request for each one that read only help, and none for one that made a call", async () => {
    const reading = await requestsWhenEachSends("infinitary-crew-axi status --help --full");
    const calling = await requestsWhenEachSends("infinitary-crew-axi status");
    expect(reading.reads).toBeGreaterThan(0);
    expect(reading.requests).toBe(reading.own + reading.reads);
    expect(calling.requests).toBe(calling.own);
  });
});

describe("a line of several task commands in a case", () => {
  let closeProvider: (() => Promise<void>) | undefined;
  afterEach(async () => {
    await closeProvider?.();
    closeProvider = undefined;
  });

  /** The builder case run live on the scripted endpoint at `port`; answers its options. */
  async function liveCase(port: number) {
    const opts = options(scratchDir("eval-served-line-"));
    disposablePiAccounts(opts, port);
    const paths = appPathsFor(opts.userData as string);
    const vault = readOnlyVault(
      AccountVault.create(paths, { pi: new PiAccountBackend({ modelsPath: paths.modelsPath }) }),
    );
    const deps = {
      module: { ...approvalEvaluation, cases: [builderCase] },
      scratch: () => scratchDir("eval-served-line-case-"),
      factory: async (role: AccountModel, dir: string) => ({
        factory: createPiSessionFactory({ agentDir: join(dir, "pi-agent") }),
        binding: {
          backend: "pi",
          accountId: role.accountId,
          runtime: await vault.runtimeFor(role.accountId),
        } as SessionBinding,
      }),
    };
    const dry = await runEvaluation(opts, deps);
    await runEvaluation({ ...opts, live: true, approvedHash: dry.sheetHash }, deps);
    return opts;
  }

  // Intent: INF-13056's approved plan, part efficiency-ledger - a line that runs several task
  // commands is each command's app call, in order, so a case's scorer reads every one of them.
  it("records each tool a stand-in line reached as its own call", async () => {
    const api = await scriptedEndpoint((messages) =>
      messages.at(-1)!.role === "tool"
        ? undefined
        : {
            name: SHELL_STAND_IN,
            args: {
              command:
                "infinitary-task-axi progress --text 'Reading the log' && infinitary-task-axi progress --text 'Fixing the test'",
            },
          },
    );
    closeProvider = api.close;
    const opts = await liveCase(api.port);
    const record = JSON.parse(readFileSync(join(opts.out, `${builderCase.id}.json`), "utf8"));
    const responses = JSON.parse(readFileSync(join(opts.out, "responses.json"), "utf8"));
    expect(
      (
        responses[builderCase.id].calls as {
          name: string;
          args: { text: string };
          result: string;
        }[]
      ).map(({ name, args, result }) => ({ name, text: args.text, result })),
    ).toEqual([
      { name: "note_progress", text: "Reading the log", result: "success" },
      { name: "note_progress", text: "Fixing the test", result: "success" },
    ]);
    expect(record.results).toHaveLength(1);
    expect(record.results[0].shell).toMatchObject({ kind: "call", exitCode: 0 });
  });
});
