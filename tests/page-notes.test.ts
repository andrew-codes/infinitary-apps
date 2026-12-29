import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { expect, it } from "vitest";
import { END, START } from "../scripts/move-crossing.ts";
import { grownPages, PAGE_NOTES } from "../scripts/page-notes.ts";
import { scratchDir } from "./helpers/scratchDirs";

// INF-17172, the captain's pick to split the shared files most changes clash
// on: "a change adds its own small file instead of a line" in these pages.
it("refuses a page that grows once its folder is there, and takes a correction, a removal and a new note", () => {
  const root = scratchDir("infinitary-page-notes-");
  const git = (...args: string[]) =>
    execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=test@localhost", ...args], {
      cwd: root,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    }).trim();
  const write = (path: string, text: string) => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  };
  const page = "docs/live-voice.md";
  const commit = () => {
    git("add", "-A");
    git("commit", "-q", "-m", "docs(calls): say what a call does");
    return git("rev-parse", "HEAD");
  };
  git("init", "-q", "-b", "main");
  write(page, "# Live voice\n\nA call is quiet.\nMute stops the microphone.\n");
  const before = commit();
  write("docs/live-voice/README.md", "# Live voice notes\n");
  const base = commit();

  write(
    page,
    "# Live voice\n\nA call is quiet.\nA call ends by itself.\nMute stops the microphone.\n",
  );
  const [refused, ...others] = grownPages(root, base);
  expect(others).toEqual([]);
  expect(refused).toContain(`${page}: 1 line(s) longer than at its base`);
  expect(refused).toContain("docs/live-voice/");
  // A change that started before the folder was there is not asked to move its line.
  expect(grownPages(root, before)).toEqual([]);

  write(page, "# Live voice\n\nA call is quiet until someone speaks.\n");
  write("docs/live-voice/ending.md", "# How a call ends\n\nA call ends by itself.\n");
  expect(grownPages(root, base)).toEqual([]);
});

// INF-17330: docs/testing.md and five more pages take "a new fact [as] a file of its own and the page never grows".
it("has a notes folder for every page that may not grow", () => {
  const missing = Object.values(PAGE_NOTES).filter(
    (folder) => !existsSync(resolve(__dirname, "..", folder, "README.md")),
  );
  expect(missing).toEqual([]);
  expect(Object.keys(PAGE_NOTES)).toEqual(
    expect.arrayContaining(
      ["testing", "test-cohorts", "axi-commands", "android", "helper", "files"].map(
        (name) => `docs/${name}.md`,
      ),
    ),
  );
});

// INF-17330: a long line "is broken at its punctuation into lines that render exactly as before", which is no new fact,
// and the crossing table scripts/move-crossing.ts draws in docs/helper.md has no file of its own to go to.
it("counts neither a broken line nor a drawn table row as growth", () => {
  const root = scratchDir("infinitary-page-notes-");
  const git = (...args: string[]) =>
    execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=test@localhost", ...args], {
      cwd: root,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    }).trim();
  const write = (path: string, text: string) => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  };
  const page = "docs/helper.md";
  const drawn = (rows: string[]) => [START, "| Store |", "| --- |", ...rows, END].join("\n");
  git("init", "-q", "-b", "main");
  write("docs/helper/README.md", "# Helper notes\n");
  write(
    page,
    `# Helper\n\nA move waits for the turn, its commands and its page.\n\n${drawn(["| Evidence |"])}\n`,
  );
  git("add", "-A");
  git("commit", "-q", "-m", "docs(move): say what a move waits for");
  const base = git("rev-parse", "HEAD");

  const brokenUp = "A move waits for the turn,\nits commands and its page.";
  write(page, `# Helper\n\n${brokenUp}\n\n${drawn(["| Evidence |", "| Stops |"])}\n`);
  expect(grownPages(root, base)).toEqual([]);
  write(page, `# Helper\n\n${brokenUp}\nIt tells the crewmate.\n\n${drawn(["| Evidence |"])}\n`);
  expect(grownPages(root, base)).toEqual([expect.stringContaining(`${page}: 1 line(s) longer`)]);
});
