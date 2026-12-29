import { execFileSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { MOVED_PROJECT_REMOTES, type MovedProject, movedProjectSchema } from "@shared/homeMove";
import { standbyHomeSchema } from "@shared/standby";
import { describe, expect, it, vi } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { pickFrom, seededRandom } from "../../../tests/helpers/seededRandom";
import { placeMovedPushes, setManagedOriginPush, taskRemoteName } from "../workspace/git";
import { carriedRemoteNames, readRemotes } from "./outgoingProjectReads";

// Real git, at this run's own priority (tests/helpers/unclampedQos.ts).
vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

const run = (cwd: string, ...args: string[]) =>
  execFileSync("git", ["-C", cwd, ...args], { stdio: "pipe" }).toString();

describe("the remotes a move carries", () => {
  // A move that read `git remote get-url` carried the rewritten https address,
  // so the new home asked to change a project saved with its SSH address.
  it("carries each remote's saved address, not the one an insteadOf rule rewrites it to", async () => {
    const repo = join(scratchDir("infinitary-move-remotes-"), "infra");
    execFileSync("git", ["init", "--initial-branch=main", repo], { stdio: "pipe" });
    run(repo, "config", "url.https://github.com/.insteadOf", "git@github.com:");
    run(repo, "remote", "add", "origin", "git@github.com:o/infra.git");
    run(repo, "remote", "add", "upstream", "git@github.com:acme/infra.git");

    expect(await readRemotes(repo)).toEqual([
      { name: "origin", url: "git@github.com:o/infra.git" },
      { name: "upstream", url: "git@github.com:acme/infra.git" },
    ]);
  });

  // Bug: git lists remotes sorted and every task remote, `infinitary-<branch>`, sorts before
  // origin, so a project with 32 live task remotes moved with no origin at all.
  it("carries origin and the project's own remotes when its task remotes alone fill the limit", async () => {
    const repo = join(scratchDir("infinitary-move-remotes-"), "infra");
    execFileSync("git", ["init", "--initial-branch=main", repo], { stdio: "pipe" });
    run(repo, "remote", "add", "origin", "git@github.com:o/infra.git");
    run(repo, "remote", "add", "upstream", "git@github.com:acme/infra.git");
    // Each task's remote fetches from origin's address, as `inheritWorktreeRemotes` saves it.
    for (let n = 1; n <= MOVED_PROJECT_REMOTES; n++)
      run(
        repo,
        "remote",
        "add",
        taskRemoteName(`inf/fix-sign-in-${n}`),
        "git@github.com:o/infra.git",
      );

    expect((await readRemotes(repo))?.slice(0, 2)).toEqual([
      { name: "origin", url: "git@github.com:o/infra.git" },
      { name: "upstream", url: "git@github.com:acme/infra.git" },
    ]);
  });
});

/**
 * The rule, from the ask that a move carry origin whatever number of task
 * remotes a project holds: a move carries origin whenever the project has
 * one, first, since a takeover clones from the first remote, and leaves out
 * an app task remote before any of the project's own, never carrying more
 * than a destination reads (`MOVED_PROJECT_REMOTES`).
 *
 * Bounded check: every project with and without origin and from none to two
 * past the limit each of its own remotes, named to sort before, between and
 * after the task remotes and origin, and of task remotes, listed sorted as
 * `git remote` lists them and in reverse.
 */
describe("which remotes a move carries", () => {
  it("carries origin first and drops task remotes before the project's own, for every mix up to two past the limit", () => {
    const most = MOVED_PROJECT_REMOTES + 2;
    const broken: string[] = [];
    let cases = 0;
    for (const origin of [false, true])
      for (let owned = 0; owned <= most; owned++)
        for (let tasks = 0; tasks <= most; tasks++) {
          const own = Array.from(
            { length: owned },
            (_, n) => [`fork-${n}`, `mirror-${n}`, `upstream-${n}`][n % 3] as string,
          );
          const task = Array.from({ length: tasks }, (_, n) => taskRemoteName(`inf/task-${n}`));
          const sorted = [...(origin ? ["origin"] : []), ...own, ...task].sort();
          for (const listed of [sorted, [...sorted].reverse()]) {
            cases++;
            const carried = carriedRemoteNames(listed);
            const at = `origin ${origin}, ${owned} own, ${tasks} task, ${listed === sorted ? "sorted" : "reversed"}`;
            if (carried.length !== Math.min(listed.length, MOVED_PROJECT_REMOTES))
              broken.push(`${at}: carried ${carried.length}`);
            if (
              new Set(carried).size !== carried.length ||
              carried.some((n) => !listed.includes(n))
            )
              broken.push(`${at}: carried a name twice or one it was not given`);
            if (origin && carried[0] !== "origin") broken.push(`${at}: origin not first`);
            if (carried.some((n) => task.includes(n)) && own.some((n) => !carried.includes(n)))
              broken.push(`${at}: a task remote carried while one of the project's own was not`);
          }
        }
    expect(cases).toBe(2 * (most + 1) ** 2 * 2);
    expect(broken).toEqual([]);
  });
});

/**
 * INF-16265 and INF-16274. One rule, checked across seeded cases so every
 * run tries the same ones: a project folder's config, once a move's list of
 * files or a takeover's crossing carried it and the new clone took it, holds
 * each remote's `pushurl` lines and the contribution push the app set, with
 * the lines it replaced, exactly as the old folder's did, so it pushes where
 * it pushed there.
 * Git itself reads both folders; the generator makes no expected answer.
 */
const SEED = 0x16265;
const CASES = 40;
/** Cases under way at once: each waits on git, one process at a time. */
const AT_ONCE = 4;
const REMOTE_NAMES = ["origin", "upstream", "fork", "infinitary-inf/fix-footer-a1b2"] as const;
/** Push addresses as people save them, and the characters git's config quoting must keep. */
const ADDRESSES = [
  (repo: string) => `https://example.com/sam/${repo}.git`,
  (repo: string) => `git@example.com:sam/${repo}.git`,
  (repo: string) => `ssh://git@example.com:2222/sam/${repo}.git`,
  (repo: string) => `https://x-access-token:example-token@example.com/sam/${repo}.git`,
  (repo: string) => `/Users/sam/My Projects/${repo}.git`,
  (repo: string) => `C:\\Users\\sam\\repos\\${repo}.git`,
  (repo: string) => `/srv/git/team "a"/${repo}#1;v2.git`,
  // An empty line, which a recent git reads as forgetting the lines before it.
  () => "",
] as const;

/** JSON as an order or a list of files carries it. */
const asJson = (value: unknown): unknown => JSON.parse(JSON.stringify(value));

/**
 * How a project's remotes reach the folder cloned again: as JSON, read back
 * through each schema on the way as the other computer reads it.
 */
const CROSSINGS = {
  // The move's list of files.
  move: (project: MovedProject) => movedProjectSchema.parse(asJson(project)).remotes,
  // What the home tells a copy (`inf:standby:home`), which its keeper keeps, then the list of
  // files the takeover lays out from it.
  takeover: (project: MovedProject) =>
    movedProjectSchema.parse(
      asJson(standbyHomeSchema.shape.projects.element.parse(asJson(project))),
    ).remotes,
} as const;

/** Where each remote of a folder pushes, as git reads the folder's own config. */
function pushesOf(repo: string): Record<string, string[]> {
  const read = (key: string) => {
    try {
      return run(repo, "config", "--local", "--null", "--get-all", key).split("\0").slice(0, -1);
    } catch {
      return [];
    }
  };
  const kept: Record<string, string[]> = {
    "infinitary.contributionPush": read("infinitary.contributionPush"),
    "infinitary.contributionPushPrevious": read("infinitary.contributionPushPrevious"),
  };
  for (const name of run(repo, "remote").split("\n").filter(Boolean))
    kept[`remote.${name}.pushurl`] = read(`remote.${name}.pushurl`);
  return kept;
}

describe("the push addresses a move or a takeover carries", () => {
  it(`land in the new clone's config as the old folder kept them, after a move and after a takeover, over ${CASES} seeded folders`, async () => {
    const next = seededRandom(SEED);
    const root = scratchDir("infinitary-move-pushes-");
    const cases = Array.from({ length: CASES }, (_, index) => {
      const remotes = REMOTE_NAMES.filter(() => next() < 0.6);
      return {
        index,
        remotes: remotes.map((name) => ({
          name,
          url: `https://example.com/acme/site-${index}.git`,
          pushUrls: Array.from({ length: Math.floor(next() * 4) }, () =>
            pickFrom(next, ADDRESSES)(`site-${index}`),
          ),
        })),
        managed:
          remotes.includes("origin") && next() < 0.6
            ? pickFrom(next, ADDRESSES.slice(0, -1))(`site-${index}-fork`)
            : null,
      };
    });
    const wrong: {
      index: number;
      crossing: string;
      old: Record<string, string[]>;
      landed: Record<string, string[]>;
    }[] = [];
    const check = async ({ index, remotes, managed }: (typeof cases)[number]) => {
      const old = join(root, `old-${index}`);
      mkdirSync(old);
      run(old, "init", "-q");
      for (const remote of remotes) {
        run(old, "remote", "add", remote.name, remote.url);
        for (const push of remote.pushUrls)
          run(old, "config", "--add", `remote.${remote.name}.pushurl`, push);
      }
      if (managed) await setManagedOriginPush(old, managed);
      const read = { id: `r${index}`, path: old, remotes: (await readRemotes(old)) ?? [] };
      const before = pushesOf(old);
      for (const [crossing, cross] of Object.entries(CROSSINGS)) {
        const crossed = cross(read);
        const landed = join(root, `landed-${crossing}-${index}`);
        mkdirSync(landed);
        run(landed, "init", "-q");
        // As the arrive adds each remote before it places the pushes.
        for (const remote of crossed) run(landed, "remote", "add", remote.name, remote.url);
        await placeMovedPushes(landed, crossed);
        const after = pushesOf(landed);
        if (JSON.stringify(before) !== JSON.stringify(after))
          wrong.push({ index, crossing, old: before, landed: after });
      }
    };
    for (let at = 0; at < cases.length; at += AT_ONCE)
      await Promise.all(cases.slice(at, at + AT_ONCE).map(check));

    expect(wrong).toEqual([]);
    // Five times the fastest measured run on a Mac (9.3 s, a move's and a takeover's clone of
    // each folder), rounded up to a whole 5 s.
  }, 50_000);
});
