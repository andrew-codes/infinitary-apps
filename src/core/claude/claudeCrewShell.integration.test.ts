import { type ChildProcess, spawn } from "node:child_process";
import { once } from "node:events";
import { accessSync, constants, writeFileSync } from "node:fs";
import { delimiter, dirname, join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { hostEnv, withTaskShell } from "../hostEnv";
import { windowsBash } from "../pi/windowsBash";
import { carriedAccess } from "./claudeAccess";
import { withCrewShell } from "./claudeCrewShell";

/**
 * INF-16408: after the app ended unexpectedly, and again after it restarted
 * for an update (INF-16252), Claude crewmates that resumed together got
 * "command not found" for the app's task commands, Node and pnpm in every
 * command. The client writes each session's
 * shell snapshot from the person's login shell and stops that shell after
 * 10 s; under that load the snapshot was cut before its last line, which sets
 * the client's search path again after the command's shell has run the
 * person's start-up files. Those reset it on the computer it happened on
 * (nix-darwin's /etc/zshenv), so the commands ran on the system's folders.
 *
 * Here one command runs the client's way (docs/claude-client.md, "A
 * crewmate's shell"): in the environment a Claude crewmate's session hands
 * its client, the shell runs the crew shell program with the client's
 * command line, which sources a snapshot cut where one was cut then, in a
 * shell whose start-up file sets the system's folders. The command still
 * runs on the search path the session handed its client.
 *
 * INF-19705: the environment that session hands its client may also hold the
 * person's token command, which is for the client; a crewmate's command runs
 * without it.
 */

const BIN_DIR = resolve(__dirname, "../../../resources/axi-bin");

/** A snapshot the client cut after 10 s, as the computer it happened on kept it. */
const CUT_SNAPSHOT = [
  "# Snapshot file",
  "# Unset all aliases to avoid conflicts with functions",
  "unalias -a 2>/dev/null || true",
  "# Functions",
  "",
].join("\n");

/** What nix-darwin's /etc/zshenv leaves on the search path, less its own profiles. */
const SYSTEM_FOLDERS = "/usr/bin:/bin:/usr/sbin:/sbin";

const quoted = (text: string) => `'${text.split("'").join(`'\\''`)}'`;

function shellNamed(name: string): string | undefined {
  return ["/bin", "/usr/bin", "/usr/local/bin", "/opt/homebrew/bin", "/run/current-system/sw/bin"]
    .map((dir) => join(dir, name))
    .find((path) => {
      try {
        accessSync(path, constants.X_OK);
        return true;
      } catch {
        return false;
      }
    });
}

/**
 * Each shell's start-up file that every `-c` shell reads: zsh's `.zshenv`,
 * and for bash, which reads none for `-c`, the file `BASH_ENV` names.
 */
const SHELLS = [
  {
    name: "zsh",
    path: shellNamed("zsh"),
    startUp: (dir: string) => {
      writeFileSync(join(dir, ".zshenv"), `export PATH=${SYSTEM_FOLDERS}\n`);
      return { ZDOTDIR: dir };
    },
  },
  {
    name: "bash",
    path: shellNamed("bash"),
    startUp: (dir: string) => {
      const file = join(dir, "bash-env.sh");
      writeFileSync(file, `export PATH=${SYSTEM_FOLDERS}\n`);
      return { BASH_ENV: file };
    },
  },
];

function runAsTheClient(
  shellPath: string,
  startUp: Record<string, string>,
  dir: string,
  command: string,
): Promise<{ stdout: string; clientPath: string }> {
  const shell = { env: {}, path: [BIN_DIR] };
  const env = withCrewShell(
    withTaskShell(
      {
        PATH: [dirname(process.execPath), "/usr/bin", "/bin"].join(delimiter),
        HOME: dir,
        CLAUDE_CODE_SHELL: shellPath,
        ...startUp,
      },
      shell,
    ),
    shell,
  );
  const { CLAUDE_CODE_SHELL: clientShell, CLAUDE_CODE_SHELL_PREFIX: prefix } = env;
  if (!clientShell || !prefix) throw new Error("the session gave its client no crew shell");
  const snapshot = join(dir, "snapshot-cut.sh");
  writeFileSync(snapshot, CUT_SNAPSHOT);
  // The client's command line, as a crewmate's `ps` read it on the installed 2.1.346.
  const line = [
    `source ${quoted(snapshot)} 2>/dev/null || true`,
    "{ \\builtin shopt -u extglob failglob || \\builtin setopt NO_EXTENDED_GLOB NO_BARE_GLOB_QUAL NO_BRACE_CCL NO_MAGIC_EQUAL_SUBST NO_RC_QUOTES NO_EQUALS; } >/dev/null 2>&1 || true",
    "{ \\builtin unalias -- 'which'; \\builtin unset -f -- 'which'; } >/dev/null 2>&1 || true",
    "{ \\builtin unalias -- 'unsetenv'; \\builtin unset -f -- 'unsetenv'; } >/dev/null 2>&1 || true",
    `eval ${quoted(command)} < /dev/null`,
    `pwd -P >| ${quoted(join(dir, "client-cwd"))}`,
  ].join(" && ");
  return new Promise((done, fail) => {
    const child = spawn(clientShell, ["-c", `${quoted(prefix)} ${quoted(line)}`], {
      cwd: dir,
      env,
      stdio: ["ignore", "pipe", "inherit"],
    });
    let stdout = "";
    child.stdout.on("data", (chunk: Buffer) => {
      stdout += chunk.toString("utf8");
    });
    child.on("error", fail);
    child.on("exit", () => done({ stdout, clientPath: env.PATH ?? "" }));
  });
}

describe("a Claude crewmate's command whose shell snapshot the client cut short", () => {
  for (const one of SHELLS) {
    it.skipIf(!one.path)(`runs in ${one.name} on its client's search path`, async () => {
      const dir = scratchDir(`infinitary-crew-shell-path-${one.name}-`);
      const { stdout, clientPath } = await runAsTheClient(
        one.path ?? "",
        one.startUp(dir),
        dir,
        `printf '%s\\n' "$PATH"; command -v infinitary-task-axi; command -v node`,
      );
      expect(stdout.split("\n")).toEqual([
        clientPath,
        join(BIN_DIR, "infinitary-task-axi"),
        process.execPath,
        "",
      ]);
    });
  }
});

describe("a Claude crewmate's command on a computer with a token command", () => {
  for (const one of SHELLS) {
    it.skipIf(!one.path)(`runs in ${one.name} without the token command`, async () => {
      const dir = scratchDir(`infinitary-crew-shell-token-${one.name}-`);
      const { env } = carriedAccess({
        apiKeyHelper: "gateway-token --profile work",
        env: { ANTHROPIC_BASE_URL: "https://llm-gateway.example.com" },
      });
      const { stdout } = await runAsTheClient(one.path ?? "", { ...env, KEPT: "kept" }, dir, "env");
      expect(stdout).toContain("KEPT=kept");
      expect(stdout).not.toContain("gateway-token");
    });
  }
});

/**
 * INF-19911, part empty-input of INF-19803's approved plan: a command that
 * holds a heredoc and a program reading its input, often a bare
 * `cat > /dev/null`, never ended, since the client leaves the shell's input
 * open and never writes to it (39 of 52 such commands hung). A shell command
 * now gets an empty input, while the client's command hooks and stdio tool
 * servers, which it starts through the same program with CLAUDE_PROJECT_DIR
 * set, and the `.cmd` launchers' `--exec` still read theirs.
 *
 * Each case starts the real program the client's way with an open pipe as
 * its input. They run on every system, and on Windows in Git Bash in the
 * Windows check's tests job.
 */
const started: ChildProcess[] = [];

afterEach(() => {
  // Ends a program still reading its input, as a hung command would be.
  for (const child of started.splice(0)) child.stdin?.destroy();
});

/** What the client adds to a hook's or a tool server's environment and to no shell command's. */
const HOOK_OR_SERVER = { CLAUDE_PROJECT_DIR: "/the/project" };

function withOpenInput(
  arguments_: (prefix: string) => string[],
  extra: Record<string, string> = {},
) {
  const dir = scratchDir("infinitary-crew-shell-input-");
  // No task channel: the program would tell the app that runs these tests.
  const outside = { INFINITARY_AXI_ADDRESS: "", INFINITARY_AXI_KEY: "" };
  const env = withCrewShell(hostEnv({ HOME: dir, ...outside, ...extra }), { path: [BIN_DIR] });
  const { CLAUDE_CODE_SHELL_PREFIX: prefix } = env;
  const shell = process.platform === "win32" ? windowsBash() : env.CLAUDE_CODE_SHELL;
  if (!shell || !prefix) throw new Error("the session gave its client no crew shell");
  const child = spawn(shell, arguments_(prefix), {
    cwd: dir,
    env,
    stdio: ["pipe", "pipe", "inherit"],
    windowsHide: true,
  });
  started.push(child);
  let stdout = "";
  child.stdout.on("data", (chunk: Buffer) => {
    stdout += chunk.toString("utf8");
  });
  return { child, ended: once(child, "close").then(([code]) => ({ code, stdout })) };
}

const asOneArgument = (line: string) => (prefix: string) => [
  "-c",
  `${quoted(prefix)} ${quoted(line)}`,
];

describe("the input of what a Claude crewmate's client starts through the crew shell", () => {
  it("is empty for a shell command, whose heredoc still feeds its own program", async () => {
    const command = "cat > /dev/null; cat <<'EOF'\nfrom the heredoc\nEOF\necho after it";
    const { ended } = withOpenInput(asOneArgument(`eval ${quoted(command)}`));
    expect(await ended).toEqual({ code: 0, stdout: "from the heredoc\nafter it\n" });
  });

  it("reaches a command hook", async () => {
    const { child, ended } = withOpenInput(asOneArgument("cat"), HOOK_OR_SERVER);
    child.stdin.end('{"hook_event_name":"PreToolUse"}');
    expect(await ended).toEqual({ code: 0, stdout: '{"hook_event_name":"PreToolUse"}' });
  });

  it("reaches a stdio tool server, which answers while it stays open", async () => {
    const server = 'while read -r line; do echo "answered $line"; done';
    const { child, ended } = withOpenInput(asOneArgument(server), HOOK_OR_SERVER);
    child.stdin.write("initialize\n");
    const [answer] = await once(child.stdout, "data");
    expect(String(answer)).toBe("answered initialize\n");
    child.stdin.end("tools/list\n");
    expect(await ended).toEqual({
      code: 0,
      stdout: "answered initialize\nanswered tools/list\n",
    });
  });

  it("reaches a script run with --exec", async () => {
    const script = join(scratchDir("infinitary-crew-shell-exec-input-"), "read.sh");
    writeFileSync(script, "cat\n");
    const { child, ended } = withOpenInput((prefix) => [prefix, "--exec", script]);
    child.stdin.end("to the script");
    expect(await ended).toEqual({ code: 0, stdout: "to the script" });
  });
});
