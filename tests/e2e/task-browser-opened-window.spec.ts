import { execFile } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { promisify } from "node:util";
import { expect, test } from "@playwright/test";
import electronPath from "electron";
import type { OpenedWindowRun, OpenedWindowStep } from "../fixtures/opened-window/entry";
import { claimedPort } from "../helpers/claimedPort";
import { CHROMIUM_HOST_RULES } from "../helpers/closedRun";
import { scratchDir } from "../helpers/scratchDirs";
import { hermeticEnv } from "./launch";
import { stopWithWorker } from "./workerApps";

/**
 * A window a page opens in the built-in engine (docs/task-browser.md, "A
 * second page"). Intent, INF-20197: "a page that opens a window goes on only
 * once that window has its page guard", in the window and in its frames, the
 * page's wait ends when the window closes or its guard cannot be put in, and
 * a page that did not wait gets no window.
 */

/** Runs the steps on the real core and host (`tests/fixtures/opened-window/entry.ts`), and gives each one's answer by name. */
async function answersTo(steps: OpenedWindowStep[]): Promise<Record<string, unknown>> {
  const dir = scratchDir("infinitary-opened-window-");
  const userDataDir = scratchDir("infinitary-opened-window-data-");
  const require = createRequire(import.meta.url);
  const { build } = createRequire(require.resolve("vite"))("esbuild") as {
    build: (options: unknown) => Promise<unknown>;
  };
  const entry = join(dir, "entry.cjs");
  await build({
    entryPoints: ["tests/fixtures/opened-window/entry.ts"],
    bundle: true,
    platform: "node",
    format: "cjs",
    external: ["electron"],
    tsconfig: "tsconfig.node.json",
    outfile: entry,
    // Nothing here loads the Windows path helper that reads `import.meta`.
    logLevel: "error",
  });
  const run: OpenedWindowRun = { steps, evidence: dir, answers: join(dir, "answers.json") };
  const runFile = join(dir, "run.json");
  writeFileSync(runFile, JSON.stringify(run));
  stopWithWorker(userDataDir);
  await promisify(execFile)(
    electronPath as unknown as string,
    [
      `--user-data-dir=${userDataDir}`,
      "--use-mock-keychain",
      `--host-resolver-rules=${CHROMIUM_HOST_RULES}`,
      ...(process.platform === "linux" ? ["--disable-gpu"] : []),
      entry,
      runFile,
    ],
    {
      timeout: 100_000,
      env: hermeticEnv({
        userDataDir,
        homeDir: scratchDir("infinitary-opened-window-home-"),
        loopbackPort: String(await claimedPort()),
      }),
    },
  );
  await test.info().attach("answers", { path: run.answers, contentType: "application/json" });
  return JSON.parse(readFileSync(run.answers, "utf8"));
}

const GUARDED_CALLS = {
  "passkey sign-in": "guard",
  "new passkey": "guard",
  "copy command": "guard",
  "clipboard read": "guard",
};
const GUARDED = { window: GUARDED_CALLS, frame: GUARDED_CALLS };

test("a page goes on once the window it opened has its page guard", async () => {
  const page = (name: string, script: string): OpenedWindowStep => ({
    name,
    script,
    reads: "page",
  });
  const opened = (name: string, script: string): OpenedWindowStep => ({
    name,
    script: `${script}; "went on"`,
    reads: "opened page",
  });
  const steps = [
    page("window.open", `reading(open(""))`),
    page("document.open with three values", `reading(document.open("", "_blank", ""))`),
    page("a window the opened window opens", `reading(open("").open(""))`),
    opened("a link", `link("/opened", "noopener")`),
    opened("a link that keeps its opener", `link("/opened", "opener")`),
    opened("a sent form", `send("/opened")`),
    opened("window.open on a page", `open("/opened")`),
    opened("a link to another site", `link(OTHER + "/opened", "noopener")`),
    opened("window.open on another site", `open(OTHER + "/opened")`),
    opened("a page with a frame from another site", `link("/framing", "noopener")`),
  ];
  expect(await answersTo(steps)).toEqual(
    Object.fromEntries(steps.map((step) => [step.name, GUARDED])),
  );
});

test("a page gets no window it did not wait for", async () => {
  const pictureInPicture = `"documentPictureInPicture" in window ? "offered" : "not offered"`;
  expect(
    await answersTo([
      {
        name: "window.open of a removed frame, then its own",
        script: `const ofFrame = fromRemovedFrame((view) => view.open);
          [reading(ofFrame.call(window, "", "named")), reading(open("", "named"))]`,
        reads: "page",
      },
      {
        name: "document.open of a removed frame",
        script: `const ofFrame = fromRemovedFrame((view) => view.Document.prototype.open);
          reading(ofFrame.call(document, "", "_blank", ""))`,
        reads: "page",
      },
      {
        name: "window.open again by name while the page waits",
        script: `open("", "named"); again`,
        asMade: `var again = reading(open("", "named"))`,
        reads: "page",
      },
      { name: "picture-in-picture", script: pictureInPicture, reads: "page" },
      {
        name: "picture-in-picture in the process of the site's service worker",
        script: pictureInPicture,
        reads: "page",
        inWorkerProcess: true,
      },
    ]),
  ).toEqual({
    "window.open of a removed frame, then its own": ["no window", GUARDED],
    "document.open of a removed frame": "no window",
    "window.open again by name while the page waits": "no window",
    "picture-in-picture": "not offered",
    "picture-in-picture in the process of the site's service worker": "not offered",
  });
});

test("a page goes on when the window it opened closes or cannot be prepared", async () => {
  const goesOn = `open(""); "went on"`;
  const another = `reading(open(""))`;
  expect(
    await answersTo([
      { name: "closes", script: goesOn, reads: "page", ending: "closes" },
      { name: "closes, then another", script: another, reads: "page", samePage: true },
      { name: "fails", script: goesOn, reads: "page", ending: "cannot be prepared" },
      { name: "fails, then another", script: another, reads: "page", samePage: true },
      { name: "its own debugger statement", script: `debugger; "went on"`, reads: "page" },
    ]),
  ).toEqual({
    closes: "went on",
    "closes, then another": GUARDED,
    fails: "went on",
    "fails, then another": GUARDED,
    "its own debugger statement": "went on",
  });
});
