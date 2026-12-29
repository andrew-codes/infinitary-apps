import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { delimiter, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { configureBundledGit, hostEnv } from "../hostEnv";
import { resolveBundledGit } from "./bundledGit";
import { git } from "./git";
import { makeTaskClone } from "./taskClone";

// This file chains real git and is not about the utility-QoS clamp (tests/helpers/unclampedQos.ts).
vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

/**
 * Outside issue #2635: a hook a person set in their Git configuration to
 * refuse a push never ran for a crewmate on a Mac. The rules: such a hook
 * runs in a crewmate's shell, and whatever hooks the configuration sets, for
 * whichever of git's events, none runs in the app's own git steps, but for
 * the limits docs/forge.md, "Hooks", names.
 *
 * Everything here is a real git and a hook that refuses: the app's own where
 * this checkout has it, which must read such hooks, else the search path's,
 * which has nothing to show before 2.54.
 */

const REPO_ROOT = join(__dirname, "../../..");
const appGit = resolveBundledGit({ packaged: false, appDir: REPO_ROOT, resourcesDir: "" }, {});
const said = spawnSync(appGit?.binary ?? "git", ["--version"], { encoding: "utf8" }).stdout;
const [, major = 0, minor = 0] = (/(\d+)\.(\d+)/.exec(said) ?? []).map(Number);
const nothingToShow = !appGit && (major < 2 || (major === 2 && minor < 54));

/** The events of githooks(5), typed from its page for 2.56.1 and not read from the code under test. */
const EVENTS = [
  "applypatch-msg",
  "pre-applypatch",
  "post-applypatch",
  "pre-commit",
  "pre-merge-commit",
  "prepare-commit-msg",
  "commit-msg",
  "post-commit",
  "pre-rebase",
  "post-checkout",
  "post-merge",
  "pre-push",
  "pre-receive",
  "update",
  "proc-receive",
  "post-receive",
  "post-update",
  "reference-transaction",
  "push-to-checkout",
  "pre-auto-gc",
  "post-rewrite",
  "sendemail-validate",
  "fsmonitor-watchman",
  "p4-changelist",
  "p4-prepare-changelist",
  "p4-post-changelist",
  "p4-pre-submit",
  "post-index-change",
];

/** Names a person may give a hook, with every character that has a meaning where the app writes them. */
const NAMES = [
  "guard",
  "my guard",
  "it's",
  "a=b",
  "team.guard",
  'say "no"',
  "c:\\guard",
  "wächter!",
];

/** The person's settings, a project with a change left to commit, and a remote with nothing in it. */
function world(hooks: readonly { name: string; events: readonly string[] }[]) {
  const base = scratchDir("infinitary-config-hooks-");
  const [home, repo, remote] = ["home", "repo", "remote.git"].map((name) => join(base, name)) as [
    string,
    string,
    string,
  ];
  for (const dir of [home, repo]) mkdirSync(dir);
  const settings = join(home, ".gitconfig");
  const person = "[user]\n\tname = Person\n\temail = person@localhost\n";
  writeFileSync(settings, person);
  vi.stubEnv("HOME", home);
  vi.stubEnv("GIT_CONFIG_GLOBAL", settings);

  const ran = join(base, "ran");
  const refuse = join(home, "refuse.sh");
  writeFileSync(refuse, `#!/bin/sh\necho ran >> '${ran}'\necho 'refused by my hook' >&2\nexit 1\n`);
  chmodSync(refuse, 0o755);
  const shell = (line: string) =>
    spawnSync("/bin/sh", ["-c", line], { cwd: repo, env: hostEnv(), encoding: "utf8" });
  const made = shell(
    `git init -q --bare '${remote}' && git init -q -b main . && git remote add origin '${remote}' &&
     echo one > a.txt && git add a.txt && git commit -q -m one && echo two > a.txt && git add a.txt`,
  );
  if (made.status !== 0) throw new Error(made.stderr);
  const quoted = (name: string) => name.replace(/(["\\])/g, "\\$1");
  writeFileSync(
    settings,
    person +
      hooks
        .map(
          ({ name, events }) =>
            `[hook "${quoted(name)}"]\n\tcommand = '${refuse}'\n${events.map((event) => `\tevent = ${event}\n`).join("")}`,
        )
        .join(""),
  );
  return {
    base,
    repo,
    shell,
    hookRan: () => existsSync(ran),
    pushed: () => existsSync(join(remote, "refs", "heads", "main")),
  };
}

/**
 * This git answering as 2.54, the one version that takes `hook.<event>.enabled`
 * for a hook called `<event>`: the event settings are dropped before it reads
 * them, so only what turns a hook off by its own name can.
 */
function gitThatNeedsNames(version = 'echo "git version 2.54.0"'): string {
  const dir = scratchDir("infinitary-git-254-");
  const parts = Object.entries(appGit?.env ?? {}).map(
    ([key, value]) => `export ${key}='${value}'\n`,
  );
  const real =
    appGit?.binary ??
    spawnSync("/bin/sh", ["-c", "command -v git"], { encoding: "utf8" }).stdout.trim();
  writeFileSync(
    join(dir, "git"),
    `#!/bin/sh
[ "$1" = --version ] && { ${version}; exit; }
${parts.join("")}GIT_CONFIG_PARAMETERS=$(printf %s "$GIT_CONFIG_PARAMETERS" | sed "s/'hook[.][a-z0-9-]*[.]enabled=false'//g")
export GIT_CONFIG_PARAMETERS
exec '${real}' "$@"
`,
  );
  chmodSync(join(dir, "git"), 0o755);
  return dir;
}

beforeEach(() => configureBundledGit(appGit));
afterEach(() => {
  configureBundledGit(undefined);
  vi.unstubAllEnvs();
});

describe.skipIf(nothingToShow)("a hook set in the person's Git configuration", () => {
  it("stops a crewmate's push that it refuses", () => {
    const { shell, hookRan, pushed } = world([{ name: "guard", events: ["pre-push"] }]);
    const push = shell("git push origin main");
    expect(push.stderr).toContain("refused by my hook");
    expect(push.status).not.toBe(0);
    expect(hookRan()).toBe(true);
    expect(pushed()).toBe(false);
  });

  describe.each([
    ["the git the app runs", () => {}],
    [
      "a git that needs each hook named",
      () => {
        vi.stubEnv("PATH", [gitThatNeedsNames(), process.env.PATH].join(delimiter));
        configureBundledGit(undefined);
      },
    ],
  ] as const)("with %s", (_, choose) => {
    beforeEach(choose);

    it("lets the app's own commit, push and new working copy finish", async () => {
      const { base, repo, hookRan, pushed } = world([
        { name: "guard", events: ["pre-commit", "pre-push", "post-checkout"] },
      ]);
      const copy = join(base, "copy");
      await git(repo, ["commit", "--quiet", "-m", "two"]);
      await git(repo, ["push", "--quiet", "origin", "main"]);
      await git(repo, ["worktree", "add", "--quiet", "-b", "work", copy]);
      expect(readFileSync(join(copy, "a.txt"), "utf8")).toBe("two\n");
      expect(pushed()).toBe(true);
      expect(hookRan()).toBe(false);
    });

    // The captain's answer for work in a container: the app's git uses its own settings, never the copy's.
    it("stages in a contained task's copy whose own settings a command in it broke", async () => {
      const { base, repo, hookRan } = world([{ name: "guard", events: ["post-index-change"] }]);
      await git(repo, ["branch", "work"]);
      const cwd = join(base, "work");
      await makeTaskClone({ cwd, taskId: "t1", repoDir: repo, branch: "work" });
      writeFileSync(join(cwd, ".git", "config"), "[core\n");
      writeFileSync(join(cwd, "a.txt"), "three\n");
      await git(cwd, ["add", "-A"]);
      expect(await git(cwd, ["show", ":a.txt"])).toBe("three");
      expect(hookRan()).toBe(false);
    });

    it("runs none of them in the app's own steps, whatever its event and name", async () => {
      const { repo, shell, hookRan } = world(NAMES.map((name) => ({ name, events: EVENTS })));
      // `git hook run` starts an event's hooks as the command that owns the event does.
      for (const event of EVENTS) await git(repo, ["hook", "run", "--ignore-missing", event]);
      expect(hookRan()).toBe(false);
      expect(shell("git hook run pre-push").stderr.match(/refused by my hook/g)).toHaveLength(
        NAMES.length,
      );
    });
  });

  it("runs none in the app's own commit when the git cannot say its version", async () => {
    vi.stubEnv("PATH", [gitThatNeedsNames("exit 1"), process.env.PATH].join(delimiter));
    configureBundledGit(undefined);
    const { repo, hookRan } = world([{ name: "guard", events: ["pre-commit"] }]);
    await git(repo, ["commit", "--quiet", "-m", "two"]);
    expect(hookRan()).toBe(false);
  });
});
