import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { fakeHost, waitFor } from "../../tests/helpers/bootedCore";
import { scratchDir } from "../../tests/helpers/scratchDirs";
import { startCore } from "./index";
import { appPathsFor } from "./paths";
import { catalogRefreshesSettled } from "./pi/modelRuntime";

/**
 * The ask (INF-17317): the crew status report files an earlier version left
 * are removed, which a person never asks for, so a running app does it.
 * `crewReportFiles.test.ts` owns which files go; this one, that a run has
 * the pass, over the database the app itself made.
 */
it("removes an earlier version's file nothing names ten minutes into a run, and keeps one a crewmate's conversation names", async () => {
  vi.stubEnv("PI_OFFLINE", "1");
  const userData = scratchDir("core-crew-report-files-");
  const paths = appPathsFor(userData);
  mkdirSync(paths.overflowDir, { recursive: true });
  const [unnamed, named] = ["1c40e7b2", "9585aed0"].map((id) =>
    join(paths.overflowDir, `crew-status-report-${id}.txt`),
  ) as [string, string];
  for (const file of [unnamed, named]) writeFileSync(file, "The rivets are counted.");
  const sessions = join(paths.crewmatesDir, "t-rivets", "sessions");
  mkdirSync(sessions, { recursive: true });
  writeFileSync(join(sessions, "s1.jsonl"), `${JSON.stringify({ type: "user", text: named })}\n`);
  const core = await startCore(fakeHost(userData).host);
  try {
    const { ticker } = core.services;
    ticker.stop();
    for (let minute = 1; minute <= 10; minute++) ticker.tick();
    await waitFor(() => !existsSync(unnamed), 20_000);
    expect(existsSync(named)).toBe(true);
  } finally {
    await core.dispose();
    await catalogRefreshesSettled();
    vi.unstubAllEnvs();
  }
}, 60_000);
