import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { GITHUB_STUB_KEY, seedGitHubSignIn, startGitHubStub } from "../e2e/githubStub";
import { launchApp } from "../e2e/launch";
import { SPAWN_PROMPT_MARKER } from "../e2e/mockProvider";
import { promptInput } from "../e2e/prompt";
import { pressRow, recordBar, reportLine, taskKey } from "../e2e/rails";
import { onPage } from "../e2e/taskBrowser";
import { pressKey, runFromSearch } from "../e2e/windowKeys";
import { cleanGitEnv, startGitHttpHost } from "../helpers/gitHttpHost";
import { scratchDir } from "../helpers/scratchDirs";
import {
  BRANCH,
  COMMIT,
  containerCrew,
  evidenceFolder,
  MARK,
  PAGE_TITLE,
  REPORT,
  reading,
  TITLE,
} from "./containerCrew";
import { containers, RUNTIME, readInside, runtimeEnv, startBystander } from "./runtime";

/**
 * A crewmate's work in a local container (docs/worker-environments.md, "In
 * the app"; INF-18976's own checks, from INF-18770's approved plan): "a
 * command runs inside, an app command answers, its browser opens a page
 * inside, a push goes through the git endpoint, and close removes only that
 * container". The app, the runtime and git are real; the model and the code
 * host are stand-ins.
 */

const git = (cwd: string, ...args: string[]) =>
  execFileSync("git", ["-C", cwd, ...args], { encoding: "utf8", env: cleanGitEnv() }).trim();

test("a crewmate works inside its container, and closing its task removes only that one", async () => {
  test.setTimeout(6 * 60_000);
  const root = scratchDir("infinitary-container-host-");
  const bare = join(root, "octo", "journey.git");
  const host = await startGitHttpHost((authorization) =>
    Buffer.from((authorization ?? "").replace(/^Basic /, ""), "base64")
      .toString()
      .endsWith(`:${GITHUB_STUB_KEY}`),
  );
  host.setRoot(root);
  const github = await startGitHubStub();
  // The page's own port is taken on this computer, by a page that is not the task's.
  const other = createServer((_, answer) => answer.end("<title>This computer</title>"));
  await new Promise<void>((done) => other.listen(0, "127.0.0.1", done));
  const { port } = other.address() as AddressInfo;

  const userDataDir = scratchDir("infinitary-container-");
  seedGitHubSignIn(userDataDir);
  const bystander = `infinitary-journey-bystander-${process.pid}`;
  const removeBystander = startBystander(bystander);
  const before = containers();
  const answered: string[] = [];
  const launched = await launchApp({
    withMockProvider: true,
    scenarios: [
      containerCrew({ repository: "https://github.com/octo/journey.git", port, answered }),
    ],
    userDataDir,
    env: { ...github.env, ...runtimeEnv(), INFINITARY_GIT_UPSTREAM_URL: host.origin },
  });
  try {
    const { app, page, mockProvider } = launched;
    const repo = await page.evaluate(async (runsIn) => {
      const { repo } = await window.infinitary.repos.setup({ kind: "init", name: "website" });
      return window.infinitary.repos.configure(repo.id, { runsIn });
    }, RUNTIME);
    execFileSync("git", ["clone", "-q", "--bare", repo.path, bare], { env: cleanGitEnv() });
    const mainBefore = git(bare, "rev-parse", "main");

    const input = promptInput(page);
    await expect(input).toBeEnabled({ timeout: 30_000 });
    await input.fill(`${SPAWN_PROMPT_MARKER} ${TITLE}`);
    await input.press("Enter");
    const key = await taskKey(page, TITLE);
    const reported = reportLine(page, key).filter({ hasText: REPORT });
    // A start the app refused says why here, where a report that never comes would not.
    const refusal = () =>
      page.evaluate(async (key) => {
        const { tasks } = await window.infinitary.tasks.board();
        return tasks.find((task) => task.key === key)?.startNotice?.reason ?? "no report yet";
      }, key);
    await expect
      .poll(async () => ((await reported.isVisible()) ? REPORT : refusal()), {
        message: "an app command answers",
        timeout: 4 * 60_000,
      })
      .toBe(REPORT);

    const made = containers().filter((name) => !before.includes(name));
    expect(made).toHaveLength(1);
    const [mine] = made as [string];
    const [shell = "", , opened = ""] = answered;
    const mark = readInside(mine, MARK);

    await test.step("its shell's command ran inside, holding no sign-in, key or app address", () => {
      expect(reading(shell, "os")).toBe("Linux");
      expect(mark).toMatch(/^\d+$/);
      expect(existsSync(MARK)).toBe(false);
      expect(reading(shell, "env")).not.toMatch(/^(?:INFINITARY_|GIT_ASKPASS|GH_TOKEN|GITHUB_)/m);
      expect(shell).not.toContain(GITHUB_STUB_KEY);
    });

    await test.step("its push reached the code host through the app, and main did not move", () => {
      expect(reading(shell, "push")).toContain(BRANCH);
      expect(git(bare, "log", "-1", "--format=%s", BRANCH)).toBe(COMMIT);
      expect(reading(shell, "main")).toContain("main is the default branch");
      expect(git(bare, "rev-parse", "main")).toBe(mainBefore);
    });

    await test.step("its commit came home to the project's own repository", () => {
      expect(git(repo.path, "log", "--branches", "--format=%s")).toContain(COMMIT);
    });

    await test.step("its browser shows the page served inside, never this computer's own on that port", async () => {
      expect(opened).toContain("Infinitary ran your --start command");
      const url = `http://127.0.0.1:${port}/`;
      expect(await onPage(app, url, "document.title")).toBe(PAGE_TITLE);
      expect(await onPage(app, url, "document.body.innerText.trim()")).toBe(mark);
    });

    await test.step("closing the task runs its stop inside, then removes its container alone", async () => {
      const evidence = evidenceFolder(
        mockProvider?.requestBodies().find((body) => body.includes("/evidence")) ?? "",
      );
      await pressRow(page, key);
      await runFromSearch(app, page, "task.close-done");
      await pressKey(recordBar(page).locator("[data-record-close-done-confirm]"), "Enter");
      await expect.poll(containers, { timeout: 90_000 }).toEqual(before);
      expect(before).toContain(bystander);
      expect(readFileSync(join(evidence, "stopped"), "utf8").trim()).toBe(mark);
    });
  } finally {
    await launched.close();
    removeBystander();
    other.close();
    await github.close();
    await host.close();
  }
});
