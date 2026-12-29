import { execFileSync } from "node:child_process";
import { describe, expect, it, vi } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { TagReader } from "../workspace/tagReader";
import { type ReleaseBuilds, ReleaseFacts, type ReleaseWant } from "./releaseFacts";

// The product's git runs at this run's own priority (tests/helpers/unclampedQos.ts).
vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

/**
 * Where merged work stands in a release, for the task board's Your asks
 * (INF-16976's approved plan, part 1: "When the project's history holds the
 * home's running build commit: whether that build holds the merge, the
 * home's version, and each connected computer whose build lacks it.
 * Otherwise: the earliest tag holding the merge, or none. No fact while
 * tags are unread."). Each case builds real git, tagged the way a project
 * with desktop alphas and phone builds tags.
 */

function gitIn(folder: string, args: string[], date?: string): string {
  return execFileSync("git", ["-C", folder, ...args], {
    encoding: "utf8",
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: "Test",
      GIT_AUTHOR_EMAIL: "test@example.com",
      GIT_COMMITTER_NAME: "Test",
      GIT_COMMITTER_EMAIL: "test@example.com",
      ...(date ? { GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date } : {}),
    },
  }).trim();
}

function commitAt(folder: string, message: string, date: string): string {
  gitIn(folder, ["commit", "--allow-empty", "-q", "-m", message], date);
  return gitIn(folder, ["rev-parse", "HEAD"]);
}

function freshFolder(): string {
  const folder = scratchDir("release-facts-");
  gitIn(folder, ["init", "-q", "-b", "main"]);
  return folder;
}

const oneFetchAtATime = {
  oneFetchAtATime: async (_repo: string, fetch: () => Promise<unknown>) => {
    await fetch();
  },
};

/** The home on a version and commit, and a computer on its own run from source. */
function builds(home: string | null, laptop?: string): ReleaseBuilds {
  return {
    home: { contract: "1.0.0", app: "0.8.21-alpha.3", version: "0.8.21-alpha.3", commit: home },
    computers: laptop
      ? [{ name: "Laptop", side: { contract: "1.0.0", build: { commit: laptop, source: true } } }]
      : [],
  };
}

async function read(wants: ReleaseWant[], against: ReleaseBuilds) {
  let changed = 0;
  const facts = new ReleaseFacts({
    tags: new TagReader(oneFetchAtATime),
    builds: () => against,
    changed: () => {
      changed += 1;
    },
  });
  expect(facts.read(wants).size).toBe(0);
  await facts.look();
  return { facts: facts.read(wants), changed };
}

describe("a merged task's release fact", () => {
  it("says whether the home's build holds the merge, names a computer whose build lacks it, and when it took effect", async () => {
    const folder = freshFolder();
    const start = commitAt(folder, "start", "2026-12-01T10:00:00Z");
    const early = commitAt(folder, "the export fix", "2026-12-02T10:00:00Z");
    const home = commitAt(folder, "release", "2026-12-03T10:00:00Z");
    gitIn(folder, ["tag", "phone-v0.24.0"]);
    commitAt(folder, "desktop release", "2026-12-04T10:00:00Z");
    gitIn(folder, ["tag", "v0.8.21-alpha.3"]);
    const late = commitAt(folder, "the import fix", "2026-12-05T10:00:00Z");

    const { facts, changed } = await read(
      [
        { taskId: "early", folder, commit: early, since: true },
        { taskId: "late", folder, commit: late },
      ],
      builds(home, start),
    );

    expect(facts.get("early")).toEqual({
      fact: { kind: "build", holds: true, version: "0.8.21-alpha.3", lacking: ["Laptop"] },
      // The first tag of the home's own line holding it, not the earlier phone build.
      effectSince: Date.parse("2026-12-04T10:00:00Z"),
    });
    expect(facts.get("late")).toEqual({
      fact: { kind: "build", holds: false, version: "0.8.21-alpha.3", lacking: ["Laptop"] },
    });
    expect(changed).toBe(1);
  });

  it("reads a merge saved by its short id against the home's build and a computer's", async () => {
    const folder = freshFolder();
    const start = commitAt(folder, "start", "2026-12-01T10:00:00Z");
    const merge = commitAt(folder, "the fix", "2026-12-02T10:00:00Z");
    const home = commitAt(folder, "release", "2026-12-03T10:00:00Z");
    gitIn(folder, ["tag", "v0.8.21-alpha.3"]);

    const { facts } = await read(
      [{ taskId: "fix", folder, commit: merge.slice(0, 11), since: true }],
      builds(home, start),
    );

    expect(facts.get("fix")).toEqual({
      fact: { kind: "build", holds: true, version: "0.8.21-alpha.3", lacking: ["Laptop"] },
      effectSince: Date.parse("2026-12-03T10:00:00Z"),
    });
  });

  it("names no computer whose build holds the merge", async () => {
    const folder = freshFolder();
    const merge = commitAt(folder, "the fix", "2026-12-01T10:00:00Z");
    const home = commitAt(folder, "release", "2026-12-02T10:00:00Z");
    const laptop = commitAt(folder, "newer source", "2026-12-03T10:00:00Z");

    const { facts } = await read([{ taskId: "fix", folder, commit: merge }], builds(home, laptop));

    expect(facts.get("fix")?.fact).toEqual({
      kind: "build",
      holds: true,
      version: "0.8.21-alpha.3",
      lacking: [],
    });
  });

  it("names the earliest tag of any kind when the history lacks the home's build, or none", async () => {
    const folder = freshFolder();
    commitAt(folder, "start", "2026-12-01T10:00:00Z");
    gitIn(folder, ["tag", "v1.4.0"]);
    const shipped = commitAt(folder, "the footer", "2026-12-02T10:00:00Z");
    commitAt(folder, "phone build", "2026-12-03T10:00:00Z");
    gitIn(folder, ["tag", "phone-v0.24.0"]);
    commitAt(folder, "desktop build", "2026-12-04T10:00:00Z");
    gitIn(folder, ["tag", "v1.5.0"]);
    const pending = commitAt(folder, "the header", "2026-12-05T10:00:00Z");

    const { facts } = await read(
      [
        { taskId: "shipped", folder, commit: shipped },
        { taskId: "pending", folder, commit: pending },
      ],
      // A home build this project's history does not hold.
      builds("f".repeat(40)),
    );

    expect(facts.get("shipped")).toEqual({ fact: { kind: "tag", tag: "phone-v0.24.0" } });
    expect(facts.get("pending")).toEqual({ fact: { kind: "tag", tag: null } });
  });

  it("gives no fact while the project's tags cannot be read", async () => {
    const origin = scratchDir("release-facts-origin-");
    gitIn(origin, ["init", "-q", "--bare", "-b", "main"]);
    const upstream = freshFolder();
    gitIn(upstream, ["remote", "add", "origin", origin]);
    const change = commitAt(upstream, "the change", "2026-12-10T12:00:00Z");
    gitIn(upstream, ["tag", "v0.8.18-alpha.164"]);
    gitIn(upstream, ["push", "-q", "origin", "main", "v0.8.18-alpha.164"]);
    const folder = scratchDir("release-facts-folder-");
    execFileSync("git", ["clone", "-q", "--no-tags", origin, folder]);
    gitIn(folder, ["remote", "set-url", "origin", `${origin}-gone`]);

    const { facts, changed } = await read([{ taskId: "t1", folder, commit: change }], builds(null));

    expect(facts.size).toBe(0);
    expect(changed).toBe(0);
  });
});
