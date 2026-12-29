import { execFile } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { promisify } from "node:util";
import type { ContainerRuntime, RunsIn, RuntimeFact } from "@shared/runsIn";
import { describe, expect, it, vi } from "vitest";
import { codingSpec } from "../../../tests/helpers/codingSession";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { AXI_ADDRESS_ENV, AXI_KEY_ENV } from "../axi/channel";
import { withCrewShell } from "../claude/claudeCrewShell";
import { withTaskShell } from "../hostEnv";
import { JobManager } from "../jobs/jobManager";
import type { SessionBinding, SessionSpec } from "../session/session";
import { containedOpen } from "./containedOpen";

// Formal verification (bounded check), intent: INF-18976's goal - "Every crew command enters the
// container ... Pi's bash tool, the Claude client's shell wrapper", "A missing runtime refuses the
// start ... and never falls back to a working copy", "Antigravity runs its own commands on the
// computer, so such a project refuses its crewmates by name".
// Rule: the shell command of a crewmate's Pi or Claude session runs in its task's container exactly
// when its task has one, and a container that cannot be had opens no session.
// Bound: a working copy and each runtime; each kind of session; a computer that opens containers,
// one that cannot, a runtime that stopped and a start that failed; a person with and without a
// shell prefix of their own. The container here is a script that marks each command it is given.
// Not reached: the commands the app starts itself, such as stops and page starts, and a container
// that goes while its session is open.

// Integration budget: some twenty short real shells.
vi.setConfig({ testTimeout: 30_000 });

const RUNS_IN: RunsIn[] = [null, "docker", "podman", "container"];
const BINDINGS: SessionBinding[] = [
  { backend: "pi", runtime: {} as never },
  { backend: "claude", accountId: "acct-1" },
  { backend: "antigravity", accountId: "acct-2" },
];
const COMPUTERS = ["opens", "no containers", "runtime stopped", "start failed"] as const;
const PERSONS_PREFIX = [false, true];

const BIN_DIR = resolve(__dirname, "../../../resources/axi-bin");

function program(path: string, body: string): string {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `#!/bin/sh\n${body}\n`);
  chmodSync(path, 0o755);
  return path;
}

/** What each way into a shell was given, one mark a command. */
function world() {
  const root = scratchDir("contained-open-");
  const marks = join(root, "entered");
  const cwd = join(root, "copy");
  mkdirSync(cwd);
  return {
    root,
    cwd,
    enter: program(join(root, "enter"), `echo entered >>'${marks}'\nexec /bin/sh "$@"`),
    prefix: program(join(root, "own-prefix"), 'exec /bin/sh -c "$1"'),
    entered: () => (existsSync(marks) ? readFileSync(marks, "utf8").trim().split("\n").length : 0),
  };
}

function computer(kind: (typeof COMPUTERS)[number], enter: string) {
  if (kind === "no containers") return undefined;
  return {
    open: async () => {
      if (kind !== "opens") throw new Error("the start said no");
      return { enter };
    },
    fact: async (runtime: ContainerRuntime): Promise<RuntimeFact> => ({
      runtime,
      state: kind === "runtime stopped" ? "stopped" : "ready",
    }),
  } as unknown as Parameters<typeof containedOpen>[0];
}

/** Runs one command as the session's own backend does. */
async function runCommand(spec: SessionSpec, persons: string | undefined): Promise<string> {
  const { shell, cwd } = spec;
  if (spec.binding.backend === "pi") {
    const jobs = new JobManager({ onExit: () => {}, belowUi: false });
    const done = await jobs.run({
      ownerId: spec.owner,
      command: "echo ran",
      cwd,
      ...(shell ? { shell } : {}),
    });
    return done.kind === "done" ? done.output : done.kind;
  }
  const env = withCrewShell(
    withTaskShell(
      { PATH: "/usr/bin:/bin", ...(persons ? { CLAUDE_CODE_SHELL_PREFIX: persons } : {}) },
      shell,
    ),
    shell,
  );
  // The Claude client's own line for a command (docs/claude-client.md, "A crewmate's shell").
  const { stdout } = await promisify(execFile)(
    env.CLAUDE_CODE_SHELL ?? "/bin/sh",
    ["-c", `'${env.CLAUDE_CODE_SHELL_PREFIX}' 'echo ran'`],
    { cwd, env },
  );
  return stdout.trim();
}

describe("a crewmate's session on a task that may have a container", () => {
  it("runs its command in the container exactly when the task has one, or does not open", async () => {
    const outcomes: Record<string, number> = {};
    for (const runsIn of RUNS_IN)
      for (const binding of BINDINGS)
        for (const kind of COMPUTERS)
          for (const own of PERSONS_PREFIX) {
            const label = `${runsIn} · ${binding.backend} · ${kind} · own prefix ${own}`;
            const at = world();
            const spec: SessionSpec = {
              ...codingSpec({
                binding,
                cwd: at.cwd,
                recordDir: at.root,
                shell: { env: {}, path: [BIN_DIR] },
              }),
              ...(runsIn ? { runsIn } : {}),
            };
            const opened = await containedOpen(computer(kind, at.enter), spec, []).catch(
              (error: unknown) => error as Error,
            );
            const opens = !runsIn || (kind === "opens" && binding.backend !== "antigravity");
            expect(opened instanceof Error, label).toBe(!opens);
            const outcome = !opens ? "refused" : runsIn ? "in the container" : "on the computer";
            outcomes[outcome] = (outcomes[outcome] ?? 0) + 1;
            // Antigravity's program runs its own commands, so there is none of the app's to run.
            if (opened instanceof Error || binding.backend === "antigravity") continue;
            expect(await runCommand(opened, own ? at.prefix : undefined), label).toBe("ran");
            expect(at.entered(), label).toBe(runsIn ? 1 : 0);
          }
    expect(outcomes).toEqual({
      "on the computer": 24,
      "in the container": 12,
      refused: 60,
    });
  });

  it("says what helps when it does not open", async () => {
    const at = world();
    const said = async (kind: (typeof COMPUTERS)[number], binding: SessionBinding) => {
      const spec = { ...codingSpec({ binding, cwd: at.cwd }), runsIn: "podman" as const };
      return containedOpen(computer(kind, at.enter), spec, []).then(
        () => "opened",
        (error: Error) => error.message,
      );
    };
    const [pi, , antigravity] = BINDINGS as [SessionBinding, SessionBinding, SessionBinding];
    expect(await said("runtime stopped", pi)).toMatch(/Podman/);
    expect(await said("start failed", pi)).toBe("the start said no");
    expect(await said("opens", antigravity)).toMatch(/Antigravity/);
  });

  it("makes each shared folder before the container starts, which a runtime would make as root", async () => {
    const at = world();
    const folder = join(at.root, "temp", "deep");
    let there = false;
    const environments = {
      open: async () => {
        there = existsSync(folder);
        return { enter: at.enter };
      },
      fact: async (runtime: ContainerRuntime) => ({ runtime, state: "ready" as const }),
    } as unknown as Parameters<typeof containedOpen>[0];
    const spec = codingSpec({ binding: BINDINGS[0] as SessionBinding, cwd: at.cwd });
    await containedOpen(environments, { ...spec, runsIn: "docker" }, [folder]);
    expect(there).toBe(true);
  });

  it("keeps the task channel's address and key for its command tool on the computer", async () => {
    const at = world();
    const key = join(at.root, "key");
    const spec = codingSpec({
      binding: BINDINGS[0] as SessionBinding,
      cwd: at.cwd,
      shell: { env: { [AXI_ADDRESS_ENV]: "127.0.0.1:9", [AXI_KEY_ENV]: key }, path: [BIN_DIR] },
    });
    const opened = await containedOpen(
      computer("opens", at.enter),
      { ...spec, runsIn: "docker" },
      [],
    );
    expect(opened.tools.map((tool) => tool.name)).toEqual(["app_command"]);
    expect(opened.instructions.base).toContain("app_command");
  });
});
