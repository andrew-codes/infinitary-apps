import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { type LaunchedApp, launchApp } from "../e2e/launch";
import { SPAWN_PROMPT_MARKER, startMockProvider } from "../e2e/mockProvider";
import { promptInput } from "../e2e/prompt";
import { pressRow, recordBar, reportLine, taskKey } from "../e2e/rails";
import { pressKey, runFromSearch } from "../e2e/windowKeys";
import { cleanGitEnv } from "../helpers/gitHttpHost";
import { scratchDir } from "../helpers/scratchDirs";
import {
  evidenceFolder,
  INSIDE_COMMIT,
  INSIDE_PAGE,
  INSIDE_REPORT,
  INSIDE_STEP,
  INSIDE_TITLE,
  insideCrew,
  reading,
} from "./containerCrew";
import { containers, mountCount, RUNTIME, runtimeEnv } from "./runtime";

/**
 * A crewmate whose working copy is inside its container
 * (docs/worker-environments.md, "The copy inside"). INF-18977's goal: "a
 * journey with no mount in which an edit made inside comes back as a commit
 * on the task's base", and "the app copies the evidence folder out before it
 * destroys the environment", and "a file an app command names is read or
 * written inside through the driver". The app restarts before the task
 * closes, since the only copy inside has to outlast it. The app, the runtime
 * and git are real, and the model is a stand-in.
 */

const git = (cwd: string, ...args: string[]) =>
  execFileSync("git", ["-C", cwd, ...args], { encoding: "utf8", env: cleanGitEnv() }).trim();

test("an edit made in a container that shares no folder comes back as a commit on the task's base", async () => {
  test.setTimeout(8 * 60_000);
  const before = containers();
  const answered: string[] = [];
  const mockProvider = await startMockProvider({ scenarios: [insideCrew(answered)] });
  const homes = {
    userDataDir: scratchDir("infinitary-inside-container-"),
    homeDir: scratchDir("infinitary-inside-container-home-"),
  };
  const env = { ...runtimeEnv(), INFINITARY_WORKSPACE_INSIDE: "1" };
  const launch = () => launchApp({ reuseMockProvider: mockProvider, ...homes, env });
  let launched: LaunchedApp | undefined;
  try {
    launched = await launch();
    const { page } = launched;
    const repo = await page.evaluate(async (runsIn) => {
      const { repo } = await window.infinitary.repos.setup({ kind: "init", name: "website" });
      return window.infinitary.repos.configure(repo.id, { runsIn });
    }, RUNTIME);
    const base = git(repo.path, "rev-parse", "HEAD");

    const input = promptInput(page);
    await expect(input).toBeEnabled({ timeout: 30_000 });
    await input.fill(`${SPAWN_PROMPT_MARKER} ${INSIDE_TITLE}`);
    await input.press("Enter");
    const key = await taskKey(page, INSIDE_TITLE);
    const reported = reportLine(page, key).filter({ hasText: INSIDE_REPORT });
    // A start the app refused says why here, where a report that never comes would not.
    const refusal = () =>
      page.evaluate(async (key) => {
        const { tasks } = await window.infinitary.tasks.board();
        return tasks.find((task) => task.key === key)?.startNotice?.reason ?? "no report yet";
      }, key);
    await expect
      .poll(async () => ((await reported.isVisible()) ? INSIDE_REPORT : refusal()), {
        timeout: 4 * 60_000,
      })
      .toBe(INSIDE_REPORT);
    const evidence = evidenceFolder(
      mockProvider.requestBodies().find((body) => body.includes("/evidence")) ?? "",
    );

    const made = containers().filter((name) => !before.includes(name));
    await test.step("its container has no folder of this computer, and its tools and shell share one copy", () => {
      expect(made.map(mountCount)).toEqual([0]);
      const [, read = "", shell = ""] = answered;
      expect(read).toContain(INSIDE_PAGE.trim());
      expect(reading(shell, "page")).toBe(INSIDE_PAGE.trim());
    });

    await test.step("an app command reads a file its shell wrote, and its shell reads one an app command wrote", async () => {
      const recorded = await page.evaluate(async (key) => {
        const { tasks } = await window.infinitary.tasks.board();
        const task = tasks.find((one) => one.key === key);
        return (
          task && (await window.infinitary.tasks.detail(task.id)).events.map(({ data }) => data)
        );
      }, key);
      expect(JSON.stringify(recorded)).toContain(INSIDE_STEP);
      expect(reading(answered[6] ?? "", "picture")).toBe("89 50 4e 47");
    });

    await test.step("its edit is a commit on the task's base in the project", () => {
      const [tip = "", ...more] = git(
        repo.path,
        "log",
        "--branches",
        `--grep=${INSIDE_COMMIT}`,
        "--format=%H",
      ).split("\n");
      expect(more).toEqual([]);
      expect(git(repo.path, "rev-parse", `${tip}~1`)).toBe(base);
      expect(git(repo.path, "show", `${tip}:page.html`)).toBe(INSIDE_PAGE.trim());
      expect(git(repo.path, "rev-parse", "HEAD")).toBe(base);
    });

    await test.step("its container outlasts a restart of the app", async () => {
      await launched?.close();
      launched = undefined;
      launched = await launch();
      expect(containers().filter((name) => !before.includes(name))).toEqual(made);
    });

    await test.step("closing the task brings its evidence out, then removes its container", async () => {
      // An app command brought what stood there when it ran; the stop writes the rest as the task closes.
      expect(readFileSync(join(evidence, "proof.html"), "utf8")).toBe(INSIDE_PAGE);
      expect(existsSync(join(evidence, "stopped.html"))).toBe(false);
      const { app, page } = launched as LaunchedApp;
      await pressRow(page, key);
      await runFromSearch(app, page, "task.close-done");
      await pressKey(recordBar(page).locator("[data-record-close-done-confirm]"), "Enter");
      await expect.poll(containers, { timeout: 90_000 }).toEqual(before);
      expect(readFileSync(join(evidence, "stopped.html"), "utf8")).toBe(INSIDE_PAGE);
    });
  } finally {
    await launched?.close();
    await mockProvider.close();
  }
});
