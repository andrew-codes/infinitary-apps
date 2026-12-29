/**
 * The run with no model that a reproduction counts by (docs/outside-intake.md, "Reproduced on
 * GitHub"), on real processes. The intent is the approved plan's reproduction part (INF-16043): a
 * bug joins the hand-off only after a job with no model reran the agent's script and saw the
 * failure itself.
 */

import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { rerun, sawFailure } from "../scripts/intake/reproduce/rerun.mjs";

const dirs: string[] = [];
afterEach(() => {
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true });
});
const LINE = "SAW the draft gone";

async function seen(script: string, timeout?: number) {
  const folder = mkdtempSync(join(tmpdir(), "intake-rerun-"));
  dirs.push(folder);
  writeFileSync(join(folder, "run.mjs"), script);
  return sawFailure({ ...(await rerun({ folder, app: folder, timeout })), failureLine: LINE });
}

describe("the rerun with no model", () => {
  it("sees the failure only when the script says so by its own exit and prints the named line", async () => {
    expect(await seen(`console.log("start");console.log("${LINE}");process.exitCode = 10;`)).toBe(
      true,
    );
    expect(await seen(`console.log("${LINE}");`)).toBe(false);
    expect(await seen(`console.log("another line");process.exitCode = 10;`)).toBe(false);
    expect(await seen(`console.log("${LINE}");throw new Error("crashed");`)).toBe(false);
  });

  it("never takes a script stopped at its time cap for one that saw the failure", async () => {
    expect(await seen(`console.log("${LINE}");setInterval(() => {}, 1000);`, 1_500)).toBe(false);
  });
});
