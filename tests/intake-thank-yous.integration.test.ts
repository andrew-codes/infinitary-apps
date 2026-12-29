import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { outsideIssueWork } from "../scripts/intake/outside-issue.mjs";
import { publicRelease, type Store } from "../scripts/intake/public-release.mjs";
import { candidates } from "../scripts/intake/thank-yous.mjs";
import { scratchDir } from "./helpers/scratchDirs";

// Integration budget (docs/test-cohorts.md): real git in one small repository for each case.
vi.setConfig({ testTimeout: 10_000 });

/**
 * What GitHub's thank-yous read from git (docs/outside-intake.md, "Thanked on GitHub"), from the
 * approved plan: the issues whose every line a published release holds and the outside pull requests
 * whose merge it holds, a phone fix only once its store offers that version.
 */

const repository = "infinitary-labs/infinitary-apps";
const REPORTER = "octo-reporter";
const MAINTAINER = "maintainer-1";
const HOUR = 3_600_000;
const FILED = Date.parse("2026-12-20T10:00:00Z");
const iso = (ms: number) => new Date(ms).toISOString();

/** A small project with an alpha and a stable, whose phone tags run ahead of the store. */
function projectWithReleases() {
  const cwd = scratchDir("infinitary-thank-yous-");
  const git = (...args: string[]) =>
    execFileSync("git", ["-c", "user.name=Ada", "-c", "user.email=ada@example.com", ...args], {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    }).trim();
  git("init", "--quiet", "--initial-branch=main");
  const commit = (message: string, path = "src/report.ts") => {
    mkdirSync(dirname(join(cwd, path)), { recursive: true });
    writeFileSync(join(cwd, path), message);
    git("add", "-A");
    git("commit", "--quiet", "-m", message);
    return git("rev-parse", "HEAD");
  };
  commit("chore: start");
  return { cwd, git, commit };
}
const listed = (tag: string, hours: number) => ({
  tag,
  url: `https://github.com/${repository}/releases/tag/${tag}`,
  prerelease: tag.includes("-"),
  publishedAt: iso(FILED + hours * HOUR),
});

describe("the release an item's work is out in", () => {
  it("is the earliest published one that holds every commit, never a tag with no release", () => {
    const { cwd, git, commit } = projectWithReleases();
    const first = commit("fix: a");
    git("tag", "v0.8.23-alpha.1");
    const second = commit("fix: b");
    // A failed release run leaves a tag that was never published.
    git("tag", "v0.8.23-alpha.2");
    git("tag", "v0.8.23-alpha.3");
    git("tag", "v0.8.23");
    const releases = [
      listed("v0.8.23", 9),
      listed("v0.8.23-alpha.3", 5),
      listed("v0.8.23-alpha.1", 1),
    ];
    const ask = (...commits: string[]) =>
      publicRelease({
        work: commits.map((sha) => ({ commit: sha, app: "desktop" as const })),
        releases,
        store: null,
        repository,
        cwd,
      });
    expect(ask(first).release?.name).toBe("v0.8.23-alpha.1");
    expect(ask(first, second).release?.name).toBe("v0.8.23-alpha.3");
    expect(ask(first, commit("fix: c"))).toEqual({
      waits: "a published release that holds all of it",
    });
  });

  // INF-20532: on Dec 27 the App Store offered 0.29.0 while a fix was first in phone-v0.30.0.
  it("is the version the App Store offers for an iPhone fix, however far the tags are", () => {
    const { cwd, git, commit } = projectWithReleases();
    git("tag", "phone-v0.29.0");
    const fix = commit("fix(phone): scroll a wide table", "ios/Table.swift");
    git("tag", "v0.8.23");
    git("tag", "phone-v0.30.0");
    git("tag", "phone-v0.31.0");
    const ask = (store: Store | null, app: "iPhone" | "Android" = "iPhone") =>
      publicRelease({
        work: [{ commit: fix, app }],
        releases: [listed("v0.8.23", 1)],
        store,
        repository,
        cwd,
      });
    const offered = (version: string) => ({ version, releasedAt: iso(FILED + 40 * HOUR) });
    expect(ask(offered("0.29.0"))).toEqual({ waits: "the App Store, which offers 0.29.0" });
    expect(ask(null).release).toBeUndefined();
    // The version people can get is named, not the first tag that held the fix.
    expect(ask(offered("0.31.0")).release).toEqual({
      name: "version 0.31.0 for iPhone and iPad",
      url: `https://github.com/${repository}/releases/tag/phone-v0.31.0`,
      prerelease: false,
      publishedAt: iso(FILED + 40 * HOUR),
    });
    expect(ask(offered("0.31.0"), "Android").release).toBeUndefined();
    // A store version with no tag here is no answer, never a yes.
    expect(() => ask(offered("0.32.0"))).toThrow("git could not say");
  });
});

describe("what a round reads of an issue's lines", () => {
  // The page has a round hold Android work until Play has published it, whether or not its line says Android.
  it("names the app each line's work ships in, by its files when the line names none", () => {
    const { cwd, commit } = projectWithReleases();
    commit("fix(android): keep the draft\n\nOutside-issue: #415 1 of 2", "android/Draft.kt");
    commit("fix(tasks): keep the draft\n\nOutside-issue: #415 2 of 2");
    const script = join(import.meta.dirname, "../scripts/intake/outside-issue.mjs");
    const printed = execFileSync(process.execPath, [script, "--issue", "415", "--ref", "main"], {
      cwd,
      encoding: "utf8",
    });
    const { lines, complete } = JSON.parse(printed);
    expect(lines.map((line: { part: number; app: string }) => [line.part, line.app])).toEqual([
      [2, "desktop"],
      [1, "Android"],
    ]);
    expect(complete).toBe(true);
  });
});

describe("the items a run looks at", () => {
  it("are the issues main's commits name and the outside pull requests it merged", async () => {
    const { cwd, git, commit } = projectWithReleases();
    commit("fix(tasks): keep the filter\n\nOutside-issue: #412");
    commit("fix(tasks): half of it\n\nOutside-issue: #413 1 of 2");
    commit("fix(tasks): thanked before\n\nOutside-issue: #414");
    const merged = commit("feat(report): add a total row");
    git("tag", "v0.8.23-alpha.278");
    const pull = (number: number, login: string, over = {}) => ({
      number,
      user: { login, type: "User" },
      merged_at: iso(FILED + 24 * HOUR),
      updated_at: iso(FILED + 24 * HOUR),
      merge_commit_sha: merged,
      labels: [],
      ...over,
    });
    const answers: Record<string, unknown[]> = {
      "/{repo}/issues?labels=released": [{ number: 414 }],
      "/{repo}/releases": [
        {
          tag_name: "v0.8.23-alpha.278",
          html_url: `https://github.com/${repository}/releases/tag/v0.8.23-alpha.278`,
          prerelease: true,
          published_at: iso(FILED + 30 * HOUR),
        },
      ],
      "/{repo}/pulls?state=closed&base=main": [
        pull(50, REPORTER),
        pull(51, MAINTAINER),
        pull(52, REPORTER, { merged_at: null }),
        pull(53, REPORTER, { labels: [{ name: "released" }] }),
      ],
    };
    const answer = async (path: string) =>
      Object.entries(answers).find(([start]) => path.startsWith(start))![1];
    const found = await candidates({
      gh: { read: answer, readAll: answer } as never,
      repository,
      cwd,
      now: Date.now(),
      canWrite: async (login) => login === MAINTAINER,
      store: () => Promise.reject(new Error("no phone work here")),
    }).then((items) => items.map((each) => [each.number, each.out.release?.name]));
    // #414 was thanked before, #51 is a maintainer's, #52 never merged and #53 was thanked before.
    expect(found).toEqual([
      [413, "v0.8.23-alpha.278"],
      [412, "v0.8.23-alpha.278"],
      [50, "v0.8.23-alpha.278"],
    ]);
    expect(outsideIssueWork({ cwd }).get(412)?.lines).toHaveLength(1);
  });
});
