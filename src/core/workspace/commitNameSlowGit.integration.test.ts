import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, writeFileSync } from "node:fs";
import { delimiter, join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { type CommitName, sessionCommitName } from "./commitName";

// This file chains real git and is not about the utility-QoS clamp (tests/helpers/unclampedQos.ts).
vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

/**
 * Outside issue #1770: on a Windows PC where programs start slowly, a task
 * did not start because its git calls together took over 10 s. The rules: a
 * git that answers never stops a session's open for adding up, one that
 * never answers stops it in about 10 s in words a person can use, and no
 * failed read passes for a computer with no saved name.
 *
 * The limit is the real one, so the cases run beside each other.
 */

const real = spawnSync("/bin/sh", ["-c", "command -v git"], { encoding: "utf8" }).stdout.trim();
const TASK = "ab12cd34";
const BRANCH = `inf/teach-the-colors-${TASK.slice(0, 4)}`;

/** Each git one name asks for, by words only its own arguments hold. */
const READS = {
  "the hooks its settings name": "--name-only",
  "the branches": "for-each-ref",
  "the task's mark and remotes": "infinitarytask",
  "the saved name": "GIT_AUTHOR_IDENT",
} as const;
type Read = keyof typeof READS;

/** A git that calls itself 2.54, whose hooks the app lists first, and does what the file `acts` beside a project says. */
function actingGit(): string {
  const dir = scratchDir("infinitary-acting-git-");
  writeFileSync(
    join(dir, "git"),
    `#!/bin/sh
[ "$1" = --version ] && { echo "git version 2.54.0"; exit; }
acts="$2/../acts"
if [ "$1" = -C ] && [ -f "$acts" ]; then
  while read -r words act; do
    case "$*" in *"$words"*) eval "$act" ;; esac
  done < "$acts"
fi
exec '${real}' "$@"
`,
  );
  chmodSync(join(dir, "git"), 0o755);
  return dir;
}

/** A project whose task branch lives on another host than its origin, with a saved name. */
function project(acts: Partial<Record<Read, string>>): string {
  const base = scratchDir("infinitary-slow-git-");
  const repo = join(base, "repo");
  execFileSync(real, ["init", "-q", "-b", "main", repo]);
  const run = (...args: string[]) => execFileSync(real, ["-C", repo, ...args]);
  run("config", "user.name", "Ada Lovelace");
  run("config", "user.email", "ada@example.invalid");
  run("commit", "-q", "--allow-empty", "-m", "init");
  run("branch", BRANCH);
  run("config", `branch.${BRANCH}.infinitaryTask`, TASK);
  run("remote", "add", "origin", "https://github.com/example/project.git");
  run("remote", "add", "task", "https://gitlab.com/example/project.git");
  run("config", `branch.${BRANCH}.remote`, "task");
  const lines = Object.entries(acts).map(([read, act]) => `${READS[read as Read]} ${act}\n`);
  writeFileSync(join(base, "acts"), lines.join(""));
  return repo;
}

const ACCOUNT = { name: "The Octocat", email: "octocat@example.invalid" };

/** The name a session opening on `repo` gets, and the hosts it asked an account of. */
async function nameOn(repo: string, known: boolean) {
  const hosts: string[] = [];
  const name = await sessionCommitName(
    repo,
    known ? { branch: BRANCH } : { taskId: TASK },
    (host) => {
      hosts.push(host);
      return { commitsAs: null, account: ACCOUNT };
    },
  );
  return { name, hosts };
}

beforeAll(() => {
  vi.stubEnv("GIT_CONFIG_GLOBAL", join(scratchDir("infinitary-slow-home-"), ".gitconfig"));
  vi.stubEnv("GIT_CONFIG_NOSYSTEM", "1");
  vi.stubEnv("PATH", [actingGit(), process.env.PATH].join(delimiter));
});
afterAll(() => {
  vi.unstubAllEnvs();
});

/** Room past the 10 s limit, for a loaded computer. */
const CASE_MS = 60_000;

describe.concurrent("a session's commit name on a slow git", () => {
  it(
    "is read when every answer comes in time, though together they take longer than one may",
    async () => {
      const slow = "sleep 6";
      const repo = project({
        "the branches": slow,
        "the task's mark and remotes": slow,
        "the saved name": slow,
      });
      expect(await nameOn(repo, false)).toEqual({
        name: { name: "Ada Lovelace", email: "ada@example.invalid" },
        hosts: ["gitlab.com"],
      });
    },
    CASE_MS,
  );

  // Bounded check: every git one name asks for, on a first open and on a branch the record holds, each ending both ways.
  const cases = (Object.keys(READS) as Read[]).flatMap((read) =>
    [false, true]
      .filter((known) => !(known && read === "the branches"))
      .flatMap((known) =>
        [
          {
            how: "never answers",
            act: "exec sleep 600",
            says: "Git took too long to answer, so Infinitary stopped it.",
          },
          { how: "is killed", act: "kill -KILL $$", says: "Command failed: git" },
        ].map((ending) => ({
          read,
          known,
          open: known ? "a later open" : "a first open",
          ...ending,
        })),
      ),
  );
  it.each(cases)(
    "fails, and falls back to no other name, when the git reading $read $how on $open",
    async ({ read, known, act, says }) => {
      const ended = await nameOn(project({ [read]: act }), known).then(
        ({ name }): CommitName => name,
        (error: Error) => error.message,
      );
      expect(ended).toEqual(expect.stringContaining(says));
    },
    CASE_MS,
  );
});

// Outside issue #2707: the app's own thread, held past the limit between two fast reads, ended a start.
it(
  "is read when git is fast and the app's own thread is held past the limit",
  async () => {
    const name = await sessionCommitName(project({}), { taskId: TASK }, () => {
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10_500);
      return { commitsAs: null, account: ACCOUNT };
    });
    expect(name).toEqual({ name: "Ada Lovelace", email: "ada@example.invalid" });
  },
  CASE_MS,
);

it(
  "stops at the first read when git does not even say its version",
  async () => {
    const dir = scratchDir("infinitary-silent-git-");
    writeFileSync(join(dir, "git"), "#!/bin/sh\nexec sleep 600\n");
    chmodSync(join(dir, "git"), 0o755);
    vi.stubEnv("PATH", [dir, "/usr/bin", "/bin"].join(delimiter));
    await expect(nameOn(project({}), false)).rejects.toThrow("Git took too long to answer");
  },
  CASE_MS,
);
