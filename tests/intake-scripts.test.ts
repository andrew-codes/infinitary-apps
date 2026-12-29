/**
 * Unit tests and fixed-seed property test for scripts/intake/ closed-check
 * scripts (INF-9438 part 2, incidents 6, 7, 9, 11, 20, 21).
 *
 * Uses realistic fixtures: disposable git histories with real commits, merges
 * and tags, and the crew's own recorded drafts (with handles sanitized)
 * including the three incomplete thank-yous from INF-8353.
 */

import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import {
  checkDraft,
  DEFAULT_DOCS_ORIGIN,
  DEFAULT_PAGE_PATH,
  DEFAULT_REPO,
  fillAuthor,
  readMethodTemplates,
  renderBugWelcome,
  renderThankYouBody,
} from "../scripts/intake/draft-check.mjs";
import {
  compareVersionTags,
  DEFAULT_TAG_PATTERN,
  findHoldingTags,
} from "../scripts/intake/release-holds.mjs";
import { DISPOSITIONS } from "../scripts/triage-mark.mjs";

const RELEASE_HOLDS_CLI = fileURLToPath(
  new URL("../scripts/intake/release-holds.mjs", import.meta.url),
);
const DRAFT_CHECK_CLI = fileURLToPath(
  new URL("../scripts/intake/draft-check.mjs", import.meta.url),
);
const REPO_ROOT = fileURLToPath(new URL("..", import.meta.url));

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function cleanGitEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env };
  for (const key of Object.keys(env)) {
    if (key.startsWith("GIT_")) delete env[key];
  }
  env.GIT_CONFIG_GLOBAL = "/dev/null";
  env.GIT_CONFIG_SYSTEM = "/dev/null";
  env.GIT_AUTHOR_NAME = "Intake Test";
  env.GIT_AUTHOR_EMAIL = "intake-test@example.com";
  env.GIT_COMMITTER_NAME = "Intake Test";
  env.GIT_COMMITTER_EMAIL = "intake-test@example.com";
  return env;
}

function git(cwd: string, args: string[]): string {
  return execFileSync("git", args, {
    cwd,
    env: cleanGitEnv(),
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
}

function initRepo(cwd: string): void {
  git(cwd, ["init", "-q", "-b", "main"]);
  git(cwd, ["config", "user.name", "Intake Test"]);
  git(cwd, ["config", "user.email", "intake-test@example.com"]);
}

function commitFile(cwd: string, name: string, content: string, message: string): string {
  writeFileSync(join(cwd, name), content, "utf8");
  git(cwd, ["add", name]);
  git(cwd, ["commit", "-q", "-m", message]);
  return git(cwd, ["rev-parse", "HEAD"]);
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe("release-holds.mjs (incidents 6, 9, 11)", () => {
  it("fetches tags from origin and returns holding tags in semver order with earliest first", () => {
    const root = makeTempDir("intake-release-holds-");
    const origin = join(root, "origin.git");
    const upstream = join(root, "upstream");
    const work = join(root, "work");

    git(root, ["init", "-q", "--bare", origin]);
    git(root, ["clone", "-q", origin, upstream]);
    git(upstream, ["checkout", "-q", "-b", "main"]);
    git(upstream, ["config", "user.name", "Intake Test"]);
    git(upstream, ["config", "user.email", "intake-test@example.com"]);

    const base = commitFile(upstream, "a.txt", "base\n", "chore: base");
    git(upstream, ["tag", "v0.8.14-alpha.9"]);
    git(upstream, ["push", "-q", "origin", "main", "--tags"]);

    // Clone before later commits and tags exist on origin, simulating lagging local tags (incident 11).
    git(root, ["clone", "-q", origin, work]);

    const fix1 = commitFile(upstream, "fix1.txt", "fix1\n", "fix: issue 79");
    git(upstream, ["tag", "v0.8.14-alpha.10"]);
    git(upstream, ["tag", "non-release-note"]);
    const fix2 = commitFile(upstream, "fix2.txt", "fix2\n", "fix: issue 88");
    git(upstream, ["tag", "v0.8.14-alpha.100"]);
    git(upstream, ["tag", "v0.8.14"]);
    const fix3 = commitFile(upstream, "fix3.txt", "fix3\n", "fix: unreleased");
    git(upstream, ["push", "-q", "origin", "main", "--tags"]);

    // Fetch commits into work without tags first so commits exist locally while tags still lag.
    git(work, ["fetch", "-q", "origin", "main", "--no-tags"]);

    // Running release-holds.mjs fetches tags and orders alpha.10 < alpha.100 < 0.8.14.
    const forFix1 = findHoldingTags({ commits: [fix1], cwd: work });
    expect(forFix1).toEqual({
      ok: true,
      commits: [fix1],
      pattern: DEFAULT_TAG_PATTERN,
      tags: ["v0.8.14-alpha.10", "v0.8.14-alpha.100", "v0.8.14"],
      earliest: "v0.8.14-alpha.10",
      holds: true,
    });

    // Multi-commit intersection: only tags holding both fix1 and fix2 qualify.
    const forBoth = findHoldingTags({ commits: [fix1, fix2], cwd: work, fetch: false });
    expect(forBoth.ok).toBe(true);
    if (forBoth.ok) {
      expect(forBoth.tags).toEqual(["v0.8.14-alpha.100", "v0.8.14"]);
      expect(forBoth.earliest).toBe("v0.8.14-alpha.100");
    }

    // Commit after all tags is unreleased.
    const unreleased = findHoldingTags({ commits: [fix3], cwd: work, fetch: false });
    expect(unreleased).toEqual({
      ok: true,
      commits: [fix3],
      pattern: DEFAULT_TAG_PATTERN,
      tags: [],
      earliest: null,
      holds: false,
    });

    // Base commit is held by all four semver tags in ascending version order.
    const forBase = findHoldingTags({ commits: [base], cwd: work, fetch: false });
    expect(forBase.ok).toBe(true);
    if (forBase.ok) {
      expect(forBase.tags).toEqual([
        "v0.8.14-alpha.9",
        "v0.8.14-alpha.10",
        "v0.8.14-alpha.100",
        "v0.8.14",
      ]);
      expect(forBase.earliest).toBe("v0.8.14-alpha.9");
    }
  });

  it("fails closed on unknown commit and via CLI exits non-zero", () => {
    const repo = makeTempDir("intake-release-unknown-");
    initRepo(repo);
    commitFile(repo, "a.txt", "a\n", "chore: init");

    const bad = findHoldingTags({
      commits: ["deadbeefdeadbeefdeadbeefdeadbeefdeadbeef"],
      cwd: repo,
      fetch: false,
    });
    expect(bad.ok).toBe(false);

    let exitCode = 0;
    try {
      execFileSync(
        process.execPath,
        [RELEASE_HOLDS_CLI, "--no-fetch", "--cwd", repo, "deadbeefdeadbeef"],
        { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
      );
    } catch (error: unknown) {
      exitCode = (error as { status?: number }).status ?? 1;
    }
    expect(exitCode).toBe(1);
  });

  it("formal verification property (fixed seed): a tag holds a commit set iff every commit is its ancestor", () => {
    // Fixed-seed mulberry32 PRNG for deterministic property testing across random git DAGs.
    function mulberry32(seedStr: string) {
      let h = 2166136261;
      for (let i = 0; i < seedStr.length; i++) {
        h ^= seedStr.charCodeAt(i);
        h = Math.imul(h, 16777619);
      }
      let a = h >>> 0;
      return () => {
        a |= 0;
        a = (a + 0x6d2b79f5) | 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
      };
    }

    const SEED = "inf-9460-release-holds-v1";
    const rand = mulberry32(SEED);
    const pick = <T>(arr: readonly T[]): T => {
      const item = arr[Math.floor(rand() * arr.length)];
      if (item === undefined) throw new Error("Empty array in pick");
      return item;
    };
    const patternRe = new RegExp(DEFAULT_TAG_PATTERN);

    const DAGS = 25;
    const QUERIES_PER_DAG = 8;
    let totalChecked = 0;

    for (let d = 0; d < DAGS; d++) {
      const repo = makeTempDir(`intake-fv-dag-${d}-`);
      initRepo(repo);

      // Build a random commit DAG using git commit-tree so we can create arbitrary
      // single-parent and merge commits cleanly, while tracking exact ancestor sets
      // independently in memory.
      const tree = git(repo, ["mktree"]);
      const commits: string[] = [];
      const ancestors = new Map<string, Set<string>>();
      const nodeCount = 5 + Math.floor(rand() * 6); // 5..10 commits

      for (let n = 0; n < nodeCount; n++) {
        const parentArgs: string[] = [];
        const anc = new Set<string>();
        if (commits.length > 0) {
          const p1 = pick(commits);
          parentArgs.push("-p", p1);
          for (const a of ancestors.get(p1) ?? []) anc.add(a);
          if (commits.length >= 2 && rand() < 0.35) {
            const p2 = pick(commits);
            if (p2 !== p1) {
              parentArgs.push("-p", p2);
              for (const a of ancestors.get(p2) ?? []) anc.add(a);
            }
          }
        }
        const sha = git(repo, ["commit-tree", tree, ...parentArgs, "-m", `c${n}`]);
        anc.add(sha);
        commits.push(sha);
        ancestors.set(sha, anc);
      }

      // Create random matching semver tags (alphas and stables) and non-matching tags.
      const tagSpecs: { name: string; target: string }[] = [];
      const usedNames = new Set<string>();
      const tagCount = 3 + Math.floor(rand() * 6); // 3..8 tags
      for (let t = 0; t < tagCount; t++) {
        let name: string;
        if (rand() < 0.2) {
          name = `misc-tag-${t}`;
        } else {
          const major = Math.floor(rand() * 2);
          const minor = 7 + Math.floor(rand() * 4);
          const patch = Math.floor(rand() * 4);
          const isAlpha = rand() < 0.6;
          name = isAlpha
            ? `v${major}.${minor}.${patch}-alpha.${1 + Math.floor(rand() * 120)}`
            : `v${major}.${minor}.${patch}`;
        }
        if (usedNames.has(name)) continue;
        usedNames.add(name);
        const target = pick(commits);
        git(repo, ["tag", name, target]);
        tagSpecs.push({ name, target });
      }

      for (let q = 0; q < QUERIES_PER_DAG; q++) {
        const subsetSize = 1 + Math.floor(rand() * 3); // 1..3 commits
        const subset: string[] = [];
        for (let k = 0; k < subsetSize; k++) subset.push(pick(commits));

        // Independent reference oracle computed purely from in-memory DAG ancestry.
        const expected = tagSpecs
          .filter(
            (t) =>
              patternRe.test(t.name) &&
              subset.every((c) => ancestors.get(t.target)?.has(c) ?? false),
          )
          .map((t) => t.name)
          .sort(compareVersionTags);

        const actual = findHoldingTags({ commits: subset, cwd: repo, fetch: false });
        expect(actual.ok).toBe(true);
        if (actual.ok) {
          expect(actual.tags).toEqual(expected);
          expect(actual.earliest).toBe(expected[0] ?? null);
          expect(actual.holds).toBe(expected.length > 0);
        }
        totalChecked++;
      }
    }

    expect(totalChecked).toBe(DAGS * QUERIES_PER_DAG);
  });
});

describe("draft-check.mjs (incidents 7, 20, 21 and INF-8353 recorded drafts)", () => {
  const templates = readMethodTemplates(DEFAULT_PAGE_PATH);

  it("reads crewmate line, alpha sentence and templates directly from docs/outside-intake.md", () => {
    expect(templates.crewmateLine).toBe(
      "_Written by an Infinitary crewmate, an AI agent working for this project's maintainer._",
    );
    expect(templates.alphaSentence).toBe(
      "That is an alpha release; an alpha release is usually promoted to stable within a day.",
    );
    expect(templates.releasedMark).toBe("<!-- infinitary-triage v1 disposition=released -->");
  });

  it("names the item's author where a reply kept the page's @author, and leaves other logins and addresses alone", () => {
    const kept =
      "Thank you, @author, for this report.\n@author-x wrote to me@author.org. (@author)";
    expect(fillAuthor(kept, "@reporter-117")).toBe(
      "Thank you, @reporter-117, for this report.\n@author-x wrote to me@author.org. (@reporter-117)",
    );
    expect(fillAuthor(kept, "")).toBe(kept);
    const draft = `${templates.crewmateLine}\n\n${fillAuthor(kept, "reporter-117").split("\n")[0]}\n\n<!-- infinitary-triage v1 disposition=answered -->`;
    expect(checkDraft({ draft, author: "reporter-117", itemKind: "issue" }).problems).toEqual([]);
  });

  it("rejects all three incomplete thank-yous that reached GitHub on Dec 1-2 (INF-8353)", () => {
    // Crew's own recorded drafts from comments 7328605760 (#92), 7328622107 (#69),
    // and 7328615362 (#95), with reporter logins replaced by stand-ins.
    const recordedIncomplete = [
      {
        issue: 92,
        author: "reporter-92",
        release: "v0.8.14-alpha.88",
        draft: [
          templates.crewmateLine,
          "",
          "Thanks again, @reporter-92. This now ships: when the app delivers approved changes through its batch, each change's commit credits every author of that change, not only the last commit's author. The first author stays as the commit's author, and the other authors appear as `Co-authored-by` lines at the end of the message, with duplicates removed.",
          "",
          "It is in the alpha release 0.8.14-alpha.88 and will reach the stable release after it.",
          "",
          "I'm closing this issue as done. Please open a new one if you still see credit missing on a delivered commit.",
        ].join("\n"),
      },
      {
        issue: 69,
        author: "reporter-69",
        release: "v0.8.14-alpha.88",
        draft: [
          templates.crewmateLine,
          "",
          'Thank you again, @reporter-69. This shipped in alpha 0.8.14-alpha.88: tasks that are only waiting on someone outside your crew, such as a maintainer\'s review of their pull request, now list under "waiting on others" at the end of Working and no longer count toward the Working total. They stay visible, and their pull requests stay watched. Tasks that need your decision still appear under Waiting on you, as before.',
          "",
          "I'm closing this issue now. If it doesn't behave the way you expected, please open a new issue with what you see.",
        ].join("\n"),
      },
      {
        issue: 95,
        author: "reporter-95",
        release: "v0.8.14-alpha.87",
        draft: [
          templates.crewmateLine,
          "",
          'Thanks again, @reporter-95. This is fixed in 0.8.14-alpha.87. Unlock now checks whether Secrets storage actually opened. If it is still locked, the card now says so instead of leaving the same "locked" message after you enter your password. Closing this; please open a new issue if you still see it on that release or later.',
        ].join("\n"),
      },
    ];

    for (const item of recordedIncomplete) {
      const res = checkDraft({
        draft: item.draft,
        author: item.author,
        itemKind: "issue",
        thankYou: true,
        prerelease: true,
        release: item.release,
        releaseUrl: `https://github.com/${DEFAULT_REPO}/releases/tag/${item.release}`,
      });
      expect(res.ok).toBe(false);
      const checks = new Set(res.problems.map((p) => p.check));
      expect(checks.has("triage-mark")).toBe(true);
      expect(checks.has("alpha-sentence")).toBe(true);
      expect(checks.has("thank-you-template")).toBe(true);
    }
  });

  it("accepts exact issue and PR thank-yous and rejects incident 7 non-release reproducedOn", () => {
    const release = "v0.8.15-alpha.119";
    const releaseUrl = `https://github.com/${DEFAULT_REPO}/releases/tag/${release}`;
    const validAlphaIssue = [
      templates.crewmateLine,
      "",
      renderThankYouBody({
        templates,
        itemKind: "issue",
        author: "reporter-261",
        release,
        releaseUrl,
        reproducedOn: "v0.8.15-alpha.117",
        prerelease: true,
      }),
      "",
      templates.releasedMark,
    ].join("\n");

    expect(
      checkDraft({
        draft: validAlphaIssue,
        author: "reporter-261",
        itemKind: "issue",
        thankYou: true,
        prerelease: true,
        release,
        releaseUrl,
        reproducedOn: "v0.8.15-alpha.117",
      }),
    ).toEqual({ ok: true, disposition: "released", problems: [] });

    // Round-drafted thank-you with one answer paragraph passes with allowAnswerParagraph; two fail.
    const withOnePara = [
      templates.crewmateLine,
      "",
      renderThankYouBody({
        templates,
        itemKind: "pull",
        author: "contributor-141",
        release: "v0.8.15",
        releaseUrl: `https://github.com/${DEFAULT_REPO}/releases/tag/v0.8.15`,
        prerelease: false,
      }),
      "",
      "The setting you asked about is already in Settings under General.",
      "",
      templates.releasedMark,
    ].join("\n");
    expect(
      checkDraft({
        draft: withOnePara,
        author: "contributor-141",
        itemKind: "pull",
        thankYou: true,
        prerelease: false,
        release: "v0.8.15",
        releaseUrl: `https://github.com/${DEFAULT_REPO}/releases/tag/v0.8.15`,
        allowAnswerParagraph: true,
      }).ok,
    ).toBe(true);

    // Incident 7: git describe string or platform name in reproducedOn is rejected.
    const describeBad = checkDraft({
      draft: validAlphaIssue.replace("v0.8.15-alpha.117", "v0.9.0-14-gabc1234"),
      author: "reporter-261",
      itemKind: "issue",
      thankYou: true,
      prerelease: true,
      release,
      releaseUrl,
      reproducedOn: "v0.9.0-14-gabc1234",
    });
    expect(describeBad.ok).toBe(false);
    expect(describeBad.problems.some((p) => p.check === "thank-you-template")).toBe(true);
  });

  it("enforces alpha sentence exactly when prerelease is true (incident 20)", () => {
    const missingAlpha = [
      templates.crewmateLine,
      "",
      "Thank you, @reporter-210. This was fixed in v0.8.14-alpha.106.",
      "",
      "<!-- infinitary-triage v1 disposition=answered -->",
    ].join("\n");

    const resMissing = checkDraft({
      draft: missingAlpha,
      author: "reporter-210",
      itemKind: "issue",
      prerelease: true,
    });
    expect(resMissing.ok).toBe(false);
    expect(resMissing.problems.some((p) => p.check === "alpha-sentence")).toBe(true);

    const withAlpha = [
      templates.crewmateLine,
      "",
      `Thank you, @reporter-210. This was fixed in v0.8.14-alpha.106. ${templates.alphaSentence}`,
      "",
      "<!-- infinitary-triage v1 disposition=answered -->",
    ].join("\n");
    expect(
      checkDraft({
        draft: withAlpha,
        author: "reporter-210",
        itemKind: "issue",
        prerelease: true,
      }).ok,
    ).toBe(true);

    // Stable release must NOT carry the alpha sentence.
    const stableWithAlpha = checkDraft({
      draft: withAlpha,
      author: "reporter-210",
      itemKind: "issue",
      prerelease: false,
    });
    expect(stableWithAlpha.ok).toBe(false);
    expect(stableWithAlpha.problems.some((p) => p.check === "alpha-sentence")).toBe(true);
  });

  it("checks quoted STRATEGY.md lines verbatim against the version it names (incident 21)", () => {
    // A test checkout holds only the version under test, with no main branch, so the test names HEAD;
    // the crew's own runs read main, the script's default.
    const misquote = [
      templates.crewmateLine,
      "",
      'Thank you, @contributor-184. This aligns with STRATEGY.md ("Infinitary hosts every workspace in the cloud.").',
      "",
      "<!-- infinitary-triage v1 disposition=accepted -->",
    ].join("\n");
    const bad = checkDraft({
      draft: misquote,
      author: "contributor-184",
      itemKind: "pull",
      cwd: REPO_ROOT,
      strategyRef: "HEAD",
    });
    expect(bad.ok).toBe(false);
    expect(bad.problems).toEqual([
      {
        check: "strategy-quote",
        message:
          'Quoted STRATEGY.md line is not present verbatim on HEAD: "Infinitary hosts every workspace in the cloud."',
      },
    ]);

    const exactQuote = [
      templates.crewmateLine,
      "",
      'Thank you, @contributor-184. This fits STRATEGY.md ("The feeling it aims for is calm: confidence that the work is in hand, yet they remain in control of their vision and important decisions.").',
      "",
      "<!-- infinitary-triage v1 disposition=accepted -->",
    ].join("\n");
    const good = checkDraft({
      draft: exactQuote,
      author: "contributor-184",
      itemKind: "pull",
      cwd: REPO_ROOT,
      strategyRef: "HEAD",
    });
    expect(good).toEqual({ ok: true, disposition: "accepted", problems: [] });
  });

  it("checks mentions, project links, no images/HTML, unmarked replies and item-kind marks", () => {
    // Unmarked bug first reply passes with noMark: true.
    const firstReply = [
      templates.crewmateLine,
      "",
      "Thank you, @reporter-1, for this report. The maintainer's crew read it and will reply when it knows more.",
    ].join("\n");
    expect(
      checkDraft({ draft: firstReply, author: "reporter-1", itemKind: "issue", noMark: true }).ok,
    ).toBe(true);

    // Security reply naming help@getinfinitary.com (email, not @mention) and project link passes.
    const securityReply = [
      templates.crewmateLine,
      "",
      `Thank you, @reporter-2. Please write privately to help@getinfinitary.com as described in [CONTRIBUTING.md](https://github.com/${DEFAULT_REPO}/blob/main/CONTRIBUTING.md) and ${DEFAULT_DOCS_ORIGIN}/install/.`,
      "",
      "<!-- infinitary-triage v1 disposition=answered -->",
    ].join("\n");
    expect(checkDraft({ draft: securityReply, author: "reporter-2", itemKind: "issue" }).ok).toBe(
      true,
    );

    // Violations: other mention, external link, image, HTML tag, wrong item-kind mark.
    const badDraft = [
      templates.crewmateLine,
      "",
      "Thank you, @reporter-2 and @other-user. See https://example.com/blog and ![shot](https://example.com/a.png) and <b>bold</b>.",
      "",
      "<!-- infinitary-triage v1 disposition=changes-requested -->",
    ].join("\n");
    const badRes = checkDraft({ draft: badDraft, author: "reporter-2", itemKind: "issue" });
    expect(badRes.ok).toBe(false);
    const checks = new Set(badRes.problems.map((p) => p.check));
    expect(checks.has("mentions")).toBe(true);
    expect(checks.has("links")).toBe(true);
    expect(checks.has("no-image-or-html")).toBe(true);
    expect(checks.has("triage-mark")).toBe(true);

    // CLI exits 0 on valid draft and 1 on failing draft.
    const cliOk = execFileSync(
      process.execPath,
      [DRAFT_CHECK_CLI, "--author", "reporter-1", "--item-kind", "issue", "--no-mark"],
      { input: firstReply, encoding: "utf8" },
    );
    expect(JSON.parse(cliOk).ok).toBe(true);
  });

  // docs/outside-intake.md, "Which bugs the crew takes": that reply goes out with no click, so
  // nothing but the page's words may pass, save the one paragraph a caller asks to add before the
  // mark. A bounded check: every draft of up to 5 paragraphs from these six, with the flag and without.
  it("passes no bug welcome but the page's words and at most one asked-for paragraph before the mark", () => {
    const [line, body, mark] = renderBugWelcome({ author: "reporter-3" }).split("\n\n") as [
      string,
      string,
      string,
    ];
    const altered = body.replace("will not fix it", "may fix it later");
    const paragraphs = [line, body, mark, altered, "v0.8.19 clears the card.", "It still stays."];
    let drafts: string[][] = [[]];
    const wrong: string[] = [];
    for (let length = 1; length <= 5; length++) {
      drafts = drafts.flatMap((draft) => paragraphs.map((next) => [...draft, next]));
      for (const draft of drafts) {
        for (const allowAnswerParagraph of [false, true]) {
          const asWritten =
            draft.length === 3 && draft[0] === line && draft[1] === body && draft[2] === mark;
          const answered =
            allowAnswerParagraph &&
            draft.length === 4 &&
            draft[0] === line &&
            draft[1] === body &&
            draft[2] !== mark &&
            draft[3] === mark;
          const { ok } = checkDraft({
            draft: draft.join("\n\n"),
            author: "reporter-3",
            itemKind: "issue",
            bug: true,
            labels: ["bug"],
            allowAnswerParagraph,
          });
          if (ok !== (asWritten || answered))
            wrong.push(
              `${allowAnswerParagraph} ${draft.map((p) => paragraphs.indexOf(p)).join(",")}`,
            );
        }
      }
    }
    expect(wrong).toEqual([]);
  });

  // The captain's answer on INF-17646's plan: a bug that is not high priority welcomes a pull
  // request with no click, so its reply is the page's words alone and says these three things.
  it("holds a bug's pull-request-welcome reply to the page's words, its labels and its version", () => {
    const labels = ["needs triage", "bug"];
    const check = (draft: string, extra: Partial<Parameters<typeof checkDraft>[0]> = {}) =>
      checkDraft({ draft, author: "reporter-3", itemKind: "issue", bug: true, labels, ...extra });
    const plain = renderBugWelcome({ author: "reporter-3" });
    expect(plain).toContain(
      "Thank you, @reporter-3, for this report. The maintainer's crew has not reproduced it. The crew",
    );
    expect(plain).toContain("the crew will not fix it. A pull request that fixes it is welcome");
    expect(plain).toContain(`(https://github.com/${DEFAULT_REPO}/blob/main/CONTRIBUTING.md)`);
    expect(plain).not.toMatch(/\[The|reproduced it on/);
    expect(check(plain)).toEqual({ ok: true, disposition: "pr-welcome", problems: [] });

    const reproduced = renderBugWelcome({ author: "reporter-3", reproducedOn: "v0.8.14" });
    expect(reproduced).toContain("The maintainer's crew reproduced it on v0.8.14. The crew");
    expect(reproduced).not.toContain("has not reproduced it");
    expect(check(reproduced, { reproducedOn: "v0.8.14" }).ok).toBe(true);

    const refused = (draft: string, extra = {}) => check(draft, extra).problems.map((p) => p.check);
    expect(refused(plain.replace("will not fix it", "may fix it later"))).toEqual(["bug-welcome"]);
    expect(refused(reproduced)).toEqual(["bug-welcome"]);
    expect(refused(reproduced, { reproducedOn: "v0.8.15" })).toEqual(["bug-welcome"]);
    expect(refused(plain, { labels: ["bug", "pr-welcome"] })).toEqual(["bug-welcome"]);
    expect(refused(plain, { labels: ["bug", "accepted"] })).toEqual(["bug-welcome"]);
    expect(refused(plain, { labels: undefined })).toEqual(["bug-welcome"]);
    // docs/outside-intake.md, "Which bugs the crew takes": a shipped fix a comment says did not
    // work gets the same words plus one paragraph that answers it.
    const mark = "<!-- infinitary-triage v1 disposition=pr-welcome -->";
    const said =
      "v0.8.19 clears the card when its task closes. A comment reports that the card still stays.";
    const withAnswer = plain.replace(mark, `${said}\n\n${mark}`);
    expect(check(withAnswer, { allowAnswerParagraph: true })).toEqual({
      ok: true,
      disposition: "pr-welcome",
      problems: [],
    });
    expect(refused(withAnswer)).toEqual(["bug-welcome"]);
    expect(
      refused(withAnswer.replace(mark, `One more.\n\n${mark}`), { allowAnswerParagraph: true }),
    ).toEqual(["bug-welcome"]);
    expect(
      refused(withAnswer.replace("will not fix it", "may fix it later"), {
        allowAnswerParagraph: true,
      }),
    ).toEqual(["bug-welcome"]);
    // An idea's welcome keeps its own words, once the maintainer's name the issue.
    const idea = `${templates.crewmateLine}\n\nThank you, @reporter-3. A pull request for this idea is welcome.\n\n<!-- infinitary-triage v1 disposition=pr-welcome -->`;
    expect(check(idea, { bug: false, labels: undefined, maintainerNamed: true }).ok).toBe(true);

    const args = ["--author", "reporter-3", "--item-kind", "issue", "--bug", "--labels"];
    const cli = (given: string) =>
      spawnSync(process.execPath, [DRAFT_CHECK_CLI, ...args, given], { input: plain }).status;
    expect([cli("needs triage,bug"), cli("bug, pr-welcome")]).toEqual([0, 1]);
  });

  /**
   * Formal verification, bounded check. The rule, from the captain's words on INF-18519 ("we should
   * not welcome PR for all feature ideas. only purely corrective fixes, and features that clearly fit
   * with our vision"): an idea's pull-request-welcome reply passes only when it quotes a line
   * STRATEGY.md holds or links a file of the project on main, unless the maintainer's own words name
   * the issue. Every set of the eight things a reply can point to, on both sides of those words, 512
   * cases, runs on the real check. The expected answer is typed from the rule: which of the eight are
   * reasons, and that a line STRATEGY.md does not hold spoils any reply.
   */
  it("passes an idea's pull-request-welcome reply only when it names the line it fits or the file that already says it", () => {
    const repo = makeTempDir("intake-idea-welcome-");
    initRepo(repo);
    const fits = "every feature works from the keyboard";
    mkdirSync(join(repo, "docs"));
    commitFile(repo, "STRATEGY.md", `One surface is like another: ${fits}.\n`, "docs: strategy");
    commitFile(repo, "CONTRIBUTING.md", "Send a pull request.\n", "docs: contributing");
    commitFile(repo, "docs/keyboard.md", "Tab reaches every control.\n", "docs: keyboard");
    const blob = `https://github.com/${DEFAULT_REPO}/blob/main`;
    const pointers = [
      { says: `It fits STRATEGY.md: "${fits}".`, reason: true },
      { says: 'It fits STRATEGY.md: "every idea is welcome here".', reason: false, spoils: true },
      { says: `It is what [the keyboard page](${blob}/docs/keyboard.md#tab) says.`, reason: true },
      { says: `It is what [a page](${blob}/docs/gone.md) says.`, reason: false },
      { says: `It is what [the docs](${blob}/docs) says.`, reason: false },
      { says: `It is what [the docs folder](${blob}/docs/) says.`, reason: false },
      { says: `[CONTRIBUTING.md](${blob}/CONTRIBUTING.md) says how to send it.`, reason: false },
      { says: `[STRATEGY.md](${blob}/STRATEGY.md) says what fits.`, reason: false },
    ];
    let passed = 0;
    for (let set = 0; set < 2 ** pointers.length; set++) {
      const named = pointers.filter((_, at) => set & (2 ** at));
      for (const maintainerNamed of [false, true]) {
        const draft = [
          templates.crewmateLine,
          "Thank you, @reporter-4. A pull request for this idea is welcome.",
          ...named.map(({ says }) => says),
          "<!-- infinitary-triage v1 disposition=pr-welcome -->",
        ].join("\n\n");
        const { ok, problems } = checkDraft({
          draft,
          author: "reporter-4",
          itemKind: "issue",
          maintainerNamed,
          cwd: repo,
        });
        const spoiled = named.some(({ spoils }) => spoils);
        // A quote the file does not hold is refused as a misquote, so it needs no second refusal.
        const lacksReason = !maintainerNamed && !spoiled && !named.some(({ reason }) => reason);
        expect(
          problems.map(({ check }) => check),
          `${maintainerNamed} ${named.map(({ says }) => says).join(" ")}`,
        ).toEqual([
          ...(lacksReason ? ["idea-welcome"] : []),
          ...(spoiled ? ["strategy-quote"] : []),
        ]);
        passed += Number(ok);
      }
    }
    // Without the misquote, 128 sets: 96 hold one of the two reasons, and the maintainer's words pass all 128.
    expect(passed).toBe(96 + 128);
  });

  /**
   * Formal verification, bounded check. The rule, from the captain's words on INF-18519 ("assume we
   * can get it wrong, we tell users why we thought it's a reject and invite users to clarify"): a
   * reply that turns an idea down passes only when it holds the page's words that ask its author
   * what the crew missed. Every disposition, on each kind of item, for an idea, a bug and stopped
   * work, with those words whole, wrapped over lines, cut to their first sentence and left out, 192 cases, runs on the
   * real check.
   */
  it("passes a reply that turns an idea down only when it asks its author what the crew missed", () => {
    const { invitation } = templates;
    const endings = {
      whole: invitation,
      wrapped: invitation.replace(". ", ".\n"),
      half: invitation.slice(0, invitation.indexOf(". ") + 1),
      without: "",
    };
    const refused: string[] = [];
    let cases = 0;
    for (const disposition of Object.keys(DISPOSITIONS))
      for (const itemKind of ["issue", "pull"] as const)
        for (const [of, flags] of [
          ["an idea", {}],
          ["a bug", { bug: true, labels: [] }],
          ["stopped work", { stopped: true }],
        ] as const)
          for (const [how, ending] of Object.entries(endings)) {
            cases++;
            const draft = [
              templates.crewmateLine,
              "Thank you, @reporter-5.",
              ending,
              `<!-- infinitary-triage v1 disposition=${disposition} -->`,
            ]
              .filter(Boolean)
              .join("\n\n");
            const { problems } = checkDraft({ draft, author: "reporter-5", itemKind, ...flags });
            if (problems.some(({ check }) => check === "idea-invitation"))
              refused.push(`${disposition} to ${of}, ${itemKind}, ${how}`);
          }
    expect(cases).toBe(192);
    expect(refused).toEqual([
      "declined to an idea, issue, half",
      "declined to an idea, issue, without",
    ]);

    const cli = (...flags: string[]) =>
      spawnSync(
        process.execPath,
        [DRAFT_CHECK_CLI, "--author", "reporter-5", "--item-kind", "issue", ...flags],
        {
          input: `${templates.crewmateLine}\n\nThank you, @reporter-5. The maintainer stopped the work.\n\n<!-- infinitary-triage v1 disposition=declined -->`,
        },
      ).status;
    expect([cli(), cli("--stopped")]).toEqual([1, 0]);
  });

  it("takes the maintainer's words for an idea from its flag alone, and refuses a malformed link", () => {
    const welcome = (words: string) =>
      `${templates.crewmateLine}\n\nThank you, @reporter-4. A pull request is welcome. ${words}\n\n<!-- infinitary-triage v1 disposition=pr-welcome -->`;
    const run = (words: string, ...flags: string[]) =>
      spawnSync(
        process.execPath,
        [DRAFT_CHECK_CLI, "--author", "reporter-4", "--item-kind", "issue", ...flags],
        { input: welcome(words), encoding: "utf8" },
      );
    expect(run("The maintainer asked for it.").status).toBe(1);
    expect(run("The maintainer asked for it.", "--maintainer-named").status).toBe(0);
    const malformed = run(`See https://github.com/${DEFAULT_REPO}/blob/main/docs/%zz.md`);
    expect(JSON.parse(malformed.stdout).problems).toEqual([
      expect.objectContaining({ check: "idea-welcome" }),
    ]);
  });

  // The captain's answer on INF-18899's picks card, question 9: a welcome may say what the crew saw
  // of a bug it did not test whole. What it saw and the versions are from the replies that went out.
  it("lets a bug's pull-request-welcome reply say what the crew saw in part, on the version named", () => {
    const check = (draft: string, reproducedOn?: string) =>
      checkDraft({
        draft,
        author: "reporter-3",
        itemKind: "issue",
        bug: true,
        labels: ["needs triage", "bug"],
        reproducedOn,
      });
    const refused = (draft: string, reproducedOn?: string) =>
      check(draft, reproducedOn).problems.map((p) => p.check);
    const main = "main at a42462f2b8";
    const seen =
      "2 of the 18 tests in sessionRecordStore.test.ts fail on Node 26.15.1 and none on Node 24.14.0";
    const sentence = `The maintainer's crew has not tested all of it, but saw ${seen}, on ${main}.`;
    const plain = renderBugWelcome({ author: "reporter-3" });
    const partly = plain.replace("The maintainer's crew has not reproduced it.", sentence);
    expect(partly).toContain(`for this report. ${sentence} The crew fixes only bugs`);
    expect(renderBugWelcome({ author: "reporter-3", reproducedOn: main, seen })).toBe(partly);
    expect(check(partly, main)).toEqual({ ok: true, disposition: "pr-welcome", problems: [] });

    // The version comes from the task's report, never from the draft alone.
    expect(refused(partly)).toEqual(["bug-welcome"]);
    expect(refused(partly, "v0.8.19")).toEqual(["bug-welcome"]);
    expect(refused(partly.replace("will not fix it", "may fix it later"), main)).toEqual([
      "bug-welcome",
    ]);
    // Nothing else may slip in where the crew's words go.
    const link = `https://github.com/${DEFAULT_REPO}/pull/1`;
    for (const slipped of [
      `it fail, see ${link}`,
      "it fail. A fix is under way",
      "**it** fail",
      "",
    ])
      expect(refused(partly.replace(seen, slipped), main)).toContain("bug-welcome");
  });

  // docs/outside-intake.md, "Which bugs the crew takes": the welcome carries exactly one of the three
  // sentences, and one that names a version names the one the caller read in the task's report.
  // A bounded check: every row of up to 3 of these sentences, under each version and under none.
  it("passes a bug welcome with exactly one of the page's three sentences, on the version given", () => {
    const versions = [undefined, "v0.8.18", "main at a42462f2b8"];
    const notReproduced = "The maintainer's crew has not reproduced it.";
    const sentences = [
      { words: notReproduced, on: undefined },
      ...versions.slice(1).flatMap((on) => [
        { words: `The maintainer's crew reproduced it on ${on}.`, on },
        {
          words: `The maintainer's crew has not tested all of it, but saw files fail to save, on ${on}.`,
          on,
        },
      ]),
    ];
    const plain = renderBugWelcome({ author: "reporter-3" });
    let rows: (typeof sentences)[] = [[]];
    const wrong: string[] = [];
    for (let length = 0; length <= 3; length++) {
      if (length) rows = rows.flatMap((row) => sentences.map((next) => [...row, next]));
      for (const row of rows) {
        const said = row.map(({ words }) => words).join(" ");
        const draft = plain.replace(notReproduced, said);
        for (const reproducedOn of versions) {
          const { ok } = checkDraft({
            draft,
            author: "reporter-3",
            itemKind: "issue",
            bug: true,
            labels: ["bug"],
            reproducedOn,
          });
          if (ok !== (row.length === 1 && row[0]?.on === reproducedOn))
            wrong.push(`${reproducedOn}: ${said}`);
        }
      }
    }
    expect(wrong).toEqual([]);
  });
});
