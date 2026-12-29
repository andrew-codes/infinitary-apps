import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { root } from "./helpers/releaseWorkflows";
import { scratchDir } from "./helpers/scratchDirs";

// INF-16958: the request a task branch runs reads the lines a change to a
// built-in runbook's panel adds or removes, not only the files it names. The
// counts line edit to the Batches panel (35499f2a2be) adds data-batches-line-practice,
// which batch-panel reads; that reason comes only from the diff the command line takes.

const SCRIPTS = ["affected-journeys.ts", "screen-journeys.ts", "window-messages.ts"];

const fixture = JSON.parse(
  readFileSync(join(root, "tests/fixtures/affected-journeys/runbook-panel-batches.json"), "utf8"),
) as {
  file: string;
  journeys: Record<string, string>;
  practice: { before: string; after: string };
};

describe("a task branch's request for an edit to a built-in runbook's panel (scripts/affected-journeys.ts)", () => {
  it("names the hook the edit adds, which a journey reads, as the command line's reason", () => {
    const dir = scratchDir("affected-journeys-");
    const git = (...args: string[]) =>
      execFileSync("git", args, {
        cwd: dir,
        encoding: "utf8",
        env: {
          ...process.env,
          GIT_AUTHOR_NAME: "t",
          GIT_AUTHOR_EMAIL: "t@test",
          GIT_COMMITTER_NAME: "t",
          GIT_COMMITTER_EMAIL: "t@test",
        },
      }).trim();
    const commit = (files: Record<string, string>) => {
      for (const [file, text] of Object.entries(files)) {
        mkdirSync(dirname(join(dir, file)), { recursive: true });
        writeFileSync(join(dir, file), text);
      }
      git("add", "-A");
      git("commit", "-q", "-m", Object.keys(files).join(" "));
    };
    git("init", "-q", "-b", "main");
    mkdirSync(join(dir, "scripts"));
    for (const script of SCRIPTS)
      copyFileSync(join(root, "scripts", script), join(dir, "scripts", script));
    symlinkSync(join(root, "node_modules"), join(dir, "node_modules"));
    commit({
      ".gitignore": "node_modules\n",
      [fixture.file]: fixture.practice.before,
      ...fixture.journeys,
    });
    commit({ [fixture.file]: fixture.practice.after });
    const request = JSON.parse(
      execFileSync(
        process.execPath,
        [
          "scripts/affected-journeys.ts",
          "--request",
          "--base",
          "HEAD~1",
          "--head",
          "HEAD",
          "--json",
        ],
        { cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] },
      ),
    ) as Record<string, string[]>;
    expect(request["tests/e2e/batch-panel.spec.ts"]).toContain(
      "reads data-batches-line-practice, which the change adds or removes",
    );
  });
});
