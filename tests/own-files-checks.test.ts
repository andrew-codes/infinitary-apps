import { execFileSync } from "node:child_process";
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { OWN_FILES_CHECKS, pullRequestPaths, startsCheck } from "../scripts/own-files-checks.ts";
import { hostEnv } from "../src/core/hostEnv";
import { loadCi, loadYamlFile, workflowValue } from "./helpers/releaseWorkflows";
import { scratchDir } from "./helpers/scratchDirs";

/**
 * INF-18127's daily development review, the approved part "three checks run
 * only for their own files" (docs/testing/own-files-checks.md): on a pushed branch, Linux Secrets, the shared card page, the docs
 * site and the worker environments kit start only when the branch's own files, from the change's base, are on
 * their lists; a rebase that brings main's files in starts none of them.
 */

const lists = new Map(
  OWN_FILES_CHECKS.map((check) => {
    const workflow = loadYamlFile(`.github/workflows/${check}.yml`) as {
      on: { pull_request: { paths: string[] } };
    };
    return [check, workflow.on.pull_request.paths];
  }),
);

/** A repository whose main holds each real list file, with a branch left from it. */
function repository() {
  const root = scratchDir("own-files-");
  const git = (...args: string[]) =>
    execFileSync("git", args, { cwd: root, env: hostEnv(), encoding: "utf8" }).trim();
  const write = (path: string, text: string) => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  };
  const commit = (...paths: string[]) => {
    for (const path of paths) write(path, `${path}\n`);
    git("add", "-A");
    git("commit", "-q", "-m", "change");
  };
  git("init", "-q", "-b", "main");
  git("config", "user.email", "test@example.com");
  git("config", "user.name", "Test");
  for (const check of OWN_FILES_CHECKS) {
    const file = `.github/workflows/${check}.yml`;
    write(file, readFileSync(file, "utf8"));
  }
  commit("README.md");
  git("checkout", "-q", "-b", "inf/change");
  const started = () => {
    const base = git("merge-base", "main", "HEAD");
    return OWN_FILES_CHECKS.filter((check) => startsCheck(check, base, root));
  };
  return { root, git, commit, started };
}

const TOUCHED = {
  "linux-secrets": "src/core/secrets/store/vault.ts",
  "share-page": "tests/share-page/cards/decision.html",
  "docs-site": ".claude/skills/infinitary-design/assets/fonts/mono.woff2",
  "worker-environments": "src/core/environments/driverHost.ts",
};

describe("which checks a pushed branch starts", () => {
  it("reads each list as the workflow's own YAML does", () => {
    for (const [check, paths] of lists) {
      const text = readFileSync(`.github/workflows/${check}.yml`, "utf8");
      expect(pullRequestPaths(text), check).toEqual(paths);
    }
  });

  it("starts none for a rebased branch whose own files are on no list", () => {
    const { git, commit, started } = repository();
    commit("docs/notes.md");
    git("checkout", "-q", "main");
    commit(...Object.values(TOUCHED), "src/shared/secrets.ts", "docs-site/package.json");
    git("checkout", "-q", "inf/change");
    git("rebase", "-q", "main");
    expect(started()).toEqual([]);
  });

  it.each(Object.entries(TOUCHED))("starts %s alone for its own file", (check, path) => {
    const { commit, started } = repository();
    commit(path);
    expect(started()).toEqual([check]);
  });

  it("counts every commit the branch adds, not only its newest", () => {
    const { commit, started } = repository();
    commit(TOUCHED["linux-secrets"]);
    commit("docs/notes.md");
    expect(started()).toEqual(["linux-secrets"]);
  });

  it("counts a file moved off a list", () => {
    const { git, commit, started } = repository();
    git("checkout", "-q", "main");
    commit("src/shared/secrets.ts");
    git("checkout", "-q", "-B", "inf/change");
    git("mv", "src/shared/secrets.ts", "moved.ts");
    git("commit", "-q", "-m", "move");
    expect(started()).toEqual(["linux-secrets"]);
  });

  // The rule, over every entry of every list and each way a branch can touch a
  // file: a check starts when, and only when, the branch changes a file on its
  // list. INF-19179 adds single-segment wildcards for the page's shared code and catalog areas.
  // The expected answer uses path components rather than git's glob matcher.
  it("starts exactly the checks whose list holds the file, for every list entry", () => {
    const { root, git, commit } = repository();
    const entries = [...new Set([...lists.values()].flat())];
    const holds = (entry: string, path: string) => {
      if (entry.endsWith("/**")) return path.startsWith(entry.slice(0, -2));
      const parts = path.split("/");
      const pattern = entry.split("/");
      return (
        parts.length === pattern.length &&
        pattern.every((part, i) => {
          const star = part.indexOf("*");
          const actual = parts[i] ?? "";
          if (star === -1) return part === actual;
          return (
            actual.length >= part.length - 1 &&
            actual.startsWith(part.slice(0, star)) &&
            actual.endsWith(part.slice(star + 1))
          );
        })
      );
    };
    const on = entries.map((entry) =>
      entry.replace("/**", "/deep/file.ts").replace("/*/", "/en/").replace("/*.ts", "/current.ts"),
    );
    const beside = entries.map((entry, i) =>
      entry.endsWith("/**") ? entry.replace("/**", "-beside/file.ts") : `${on[i]}x`,
    );
    const isList = (path: string) =>
      OWN_FILES_CHECKS.some((check) => path === `.github/workflows/${check}.yml`);
    git("checkout", "-q", "main");
    commit(...on.filter((path) => !isList(path)), "elsewhere.txt");
    const main = git("rev-parse", "HEAD");
    const append = (path: string) => {
      mkdirSync(dirname(join(root, path)), { recursive: true });
      appendFileSync(join(root, path), "# changed\n");
    };
    const move = (from: string, to: string) => {
      mkdirSync(dirname(join(root, to)), { recursive: true });
      git("mv", from, to);
    };
    const cases = [...on, ...beside].flatMap((path) => {
      // A list's own file is read for the list, so it is only edited or deleted.
      const present = on.includes(path);
      const ways: [string, string[], () => void][] = present
        ? [
            ["edited", [path], () => append(path)],
            ["deleted", [path], () => git("rm", "-q", path)],
          ]
        : [["added", [path], () => append(path)]];
      if (present && !isList(path)) {
        ways.push(["moved off", [path, "moved.txt"], () => move(path, "moved.txt")]);
        const added = `${path}.added`;
        ways.push(["moved on", ["elsewhere.txt", added], () => move("elsewhere.txt", added)]);
      }
      return ways;
    });

    const wrong: string[] = [];
    for (const [way, touched, change] of cases) {
      git("checkout", "-q", "-f", "-B", "inf/case", main);
      change();
      git("add", "-A");
      git("commit", "-q", "-m", way);
      const started = OWN_FILES_CHECKS.filter((check) => startsCheck(check, main, root));
      const expected = OWN_FILES_CHECKS.filter((check) =>
        lists.get(check)?.some((entry) => touched.some((path) => holds(entry, path))),
      );
      if (started.join() !== expected.join()) {
        wrong.push(`${way} ${touched.join(" -> ")}: started [${started}], listed [${expected}]`);
      }
    }
    expect(
      entries.filter((entry) => /[*?[]/.test(entry.replace(/\/\*\*$|\/\*\/|\/\*\.ts$/g, ""))),
    ).toEqual([]);
    expect(cases.length).toBeGreaterThan(entries.length * 4);
    expect(wrong).toEqual([]);
  }, 240_000);

  it("starts every check when the change cannot be compared", () => {
    const { root } = repository();
    const unknown = "0123456789012345678901234567890123456789";
    expect(OWN_FILES_CHECKS.filter((check) => startsCheck(check, unknown, root))).toEqual(
      OWN_FILES_CHECKS,
    );
  });
});

describe("ci.yml's calls of the path-listed checks", () => {
  const { calls } = loadCi();
  const runs = (check: string, output: string, eventName = "push") =>
    workflowValue(calls[check]?.if ?? "false", {
      github: { event_name: eventName },
      needs: { "journeys-list": { outputs: { [check]: output } } },
    });

  it.each(OWN_FILES_CHECKS)("calls %s on a push unless its list was missed", (check) => {
    expect(calls[check]?.uses).toBe(`./.github/workflows/${check}.yml`);
    expect(calls[check]?.needs).toBe("journeys-list");
    expect(runs(check, "true")).toBe(true);
    // journeys-list failed before reading the list, so nothing is known.
    expect(runs(check, "")).toBe(true);
    expect(runs(check, "false")).toBe(false);
    // A pull request starts the workflow itself, by its own paths.
    expect(runs(check, "true", "pull_request")).toBe(false);
  });
});
