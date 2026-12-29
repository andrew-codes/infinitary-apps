import type { ChildProcess } from "node:child_process";
import { subscribe, unsubscribe } from "node:diagnostics_channel";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it, onTestFinished, vi } from "vitest";
import { EXPORT, home, PARSER, REPO } from "./ownBatchesHome";
import { scratchDir } from "./scratchDirs";

// A home whose folder a test names runs several real gits.
vi.setConfig({ testTimeout: 10_000 });

/**
 * Intent: INF-20151's goal, "Tests built on the shared batch home start no real git program unless
 * they ask for one": in a case of 49 homes the starts alone took most of its 5 seconds on hosted
 * Linux, and two cases ran out of them.
 */

/**
 * What the test starts from here on. Node names a program only on the thread that starts it, and
 * the app may start git from another one, so git is also read from its own trace, which each git
 * writes as it starts, whoever started it.
 */
function startsHeard(): { programs(): string[][]; gits(): string[][] } {
  const trace = join(scratchDir("infinitary-git-trace-"), "trace.json");
  vi.stubEnv("GIT_TRACE2_EVENT", trace);
  const children: ChildProcess[] = [];
  const hear = (message: unknown) => {
    children.push((message as { process: ChildProcess }).process);
  };
  subscribe("child_process", hear);
  onTestFinished(() => {
    unsubscribe("child_process", hear);
    vi.unstubAllEnvs();
  });
  return {
    // Node names a child before it has its arguments, so they are read only here.
    programs: () => children.map((child) => child.spawnargs),
    gits: () =>
      (existsSync(trace) ? readFileSync(trace, "utf8") : "")
        .split("\n")
        .filter((line) => line.includes('"event":"start"'))
        .map((line) => (JSON.parse(line) as { argv: string[] }).argv),
  };
}

/** A batch forms from the waiting batch's tip, and the tip then tries a change waiting behind it. */
async function formsAndTries(options?: Parameters<typeof home>[1]) {
  const heard = startsHeard();
  const at = home(undefined, options);
  at.approve(PARSER);
  await at.pass();
  expect(at.members()).toEqual([PARSER.id]);
  at.approve(EXPORT);
  await at.pass();
  // A try that git failed ends with that failure.
  await Promise.allSettled([at.batches().fitted(REPO)]);
  expect(at.record().line.map((change) => change.taskId)).toEqual([EXPORT.id]);
  return { programs: heard.programs(), gits: heard.gits() };
}

it("starts no program for a home whose test names no folder", async () => {
  expect(await formsAndTries()).toEqual({ programs: [], gits: [] });
});

it("starts git in the folder a test names", async () => {
  const path = scratchDir("infinitary-own-batches-home-");
  const { gits } = await formsAndTries({ path });
  expect(gits.filter((argv) => argv.includes(path))).not.toEqual([]);
});
