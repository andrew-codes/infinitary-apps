/**
 * What Activity says when a local merge has to be signed (outside issue
 * #948): that the person's signing program may be asking, on the first
 * mate's own computer, then why the merge stopped, with git's own error on
 * the task's record alone. Through the real settle over real git, with an
 * SSH key made for the case and no key of the person's own.
 */
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { HERE_IN, hereAs } from "@shared/deviceNames";
import { inLanguage } from "@shared/i18n/current";
import { wordSaid } from "@shared/i18n/said";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  fakeCrewmate,
  fakeCrewTimersEachTest,
  intentOf,
  setup,
  tick,
} from "../../../tests/helpers/crewHarness";
import { gitRepo } from "../../../tests/helpers/crewHarnessGit";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { ActivityStore } from "../storage/activityStore";
import { recentFeed } from "../tasks/taskFeed";

// Real git, not about the utility-QoS clamp (tests/helpers/unclampedQos.ts).
vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);
fakeCrewTimersEachTest();
vi.setConfig({ testTimeout: 15_000 });
beforeEach(() => {
  // The run holds signing off over every project's own setting (tests/helpers/runnerGitSettings.ts).
  for (const name of Object.keys(process.env))
    if (/^GIT_CONFIG_(COUNT|KEY_|VALUE_)/.test(name)) vi.stubEnv(name, undefined);
  vi.stubEnv("GIT_CONFIG_GLOBAL", "/dev/null");
  vi.stubEnv("SSH_AUTH_SOCK", undefined);
});
afterEach(() => vi.unstubAllEnvs());

const git = (dir: string, ...args: string[]) =>
  execFileSync("git", ["-C", dir, ...args], { encoding: "utf8" }).trim();

const WAITING =
  "Signing the merge. If your signing program asks for a passphrase or a touch, answer it on this computer.";
const NOT_SIGNED =
  "Cannot merge: this project signs its commits, and git could not sign the merge. Nothing changed. Unlock or fix your signing key, then merge again.";
const NO_ANSWER =
  "Cannot merge: this project signs its commits, and your signing program did not answer within 60 seconds. Nothing changed. Unlock it, then merge again.";

/** A finished task whose merge needs a commit, in a project that signs with `signer`, a shell script. */
async function finishedTask(signer: (asked: string) => string) {
  const crewmate = fakeCrewmate({ sessionId: "tides" });
  const h = setup(crewmate, { realWorkspace: true });
  const { dir } = gitRepo("harbour");
  git(dir, "config", "user.name", "Test");
  git(dir, "config", "user.email", "test@localhost");
  const { repo } = await h.repos.setup({ kind: "adopt", path: dir, name: "harbour" });
  // The first mate merges by itself only in a project that lets it.
  h.repos.configure(repo.id, { delivery: "local-only", rigor: "quick", autonomy: true });
  const { taskId, started } = await h.supervisor.intake.commission({
    title: "Chart the tides",
    intent: intentOf("chart the tides"),
    repoId: repo.id,
  });
  await started;
  await tick();
  const worktree = h.tasks.get(taskId)?.worktreeDir;
  if (!worktree) throw new Error("The task started with no working copy.");
  writeFileSync(join(worktree, "tides.md"), "The tides at noon.\n");
  git(worktree, "add", "-A");
  git(worktree, "commit", "-q", "-m", "docs: chart the tides");
  crewmate.finishPrompt();
  await tick();
  git(dir, "commit", "-q", "--allow-empty", "-m", "docs: main moved");

  const keys = scratchDir("infinitary-settle-signing-");
  const asked = join(keys, "asked");
  const program = join(keys, "signer");
  execFileSync("ssh-keygen", ["-q", "-t", "ed25519", "-N", "", "-C", "test", "-f", `${keys}/id`]);
  writeFileSync(program, `#!/bin/sh\n${signer(asked)}\n`);
  chmodSync(program, 0o755);
  git(dir, "config", "gpg.format", "ssh");
  git(dir, "config", "user.signingkey", `${keys}/id`);
  git(dir, "config", "gpg.ssh.program", program);
  git(dir, "config", "commit.gpgsign", "true");
  const feed = () => recentFeed(h.tasks, new ActivityStore(h.db), 200);
  const lines = () => feed().filter((line) => line.taskKey === h.tasks.get(taskId)?.key);
  return {
    h,
    dir,
    taskId,
    asked,
    main: git(dir, "rev-parse", "main"),
    lines,
    newest: () => lines().at(-1),
    record: () => h.tasks.timeline(taskId).map((event) => event.text),
  };
}

/** The captain's click on the card, and the first mate's own merge, whose answer is no Activity line. */
const WAYS = ["the captain's click", "the first mate's tool"] as const;
const land = (task: Awaited<ReturnType<typeof finishedTask>>, way: (typeof WAYS)[number]) => {
  const { settle } = task.h.supervisor.settling;
  return way === "the captain's click"
    ? settle.reportCardSettle(task.taskId, "land")
    : settle.settleTaskDetailed(task.taskId, "land");
};

it.each(WAYS)("says why a merge git could not sign stopped, after %s", async (way) => {
  const task = await finishedTask(() => "echo 'Load key: the agent refused' >&2; exit 1");

  expect(await land(task, way)).toMatchObject({ ok: false });
  expect(task.newest()?.text).toBe(NOT_SIGNED);
  expect(task.record()).toContain(WAITING);
  expect(task.record().filter((text) => text === NOT_SIGNED)).toHaveLength(1);
  expect(task.record().join("\n")).toContain("Load key: the agent refused");
  expect(git(task.dir, "rev-parse", "main")).toBe(task.main);
});

it.each(WAYS)("says the signer is asked, then that it did not answer, after %s", async (way) => {
  const task = await finishedTask((asked) => `touch '${asked}'; exec sleep 600`);

  const landing = land(task, way);
  await vi.waitFor(() => expect(existsSync(task.asked)).toBe(true), { timeout: 10_000 });
  const waiting = task.newest();
  expect(waiting?.text).toBe(WAITING);
  await vi.advanceTimersByTimeAsync(59_000);
  expect(task.newest()?.text).toBe(WAITING);
  await vi.advanceTimersByTimeAsync(1_000);

  expect(await landing).toMatchObject({ ok: false });
  expect(task.newest()?.text).toBe(NO_ANSWER);
  expect(git(task.dir, "rev-parse", "main")).toBe(task.main);

  // The signer asks on the first mate's computer, which every other window names.
  const fact = waiting?.said;
  if (!fact) throw new Error("Activity's line carries no fact.");
  for (const language of Object.keys(HERE_IN))
    expect(
      hereAs(inLanguage(language, () => wordSaid(fact)) ?? "", "Mac mini"),
      language,
    ).toContain("Mac mini");
});

it("leaves no line about signing once the signed merge is in", async () => {
  const task = await finishedTask(() => 'exec ssh-keygen "$@"');

  expect(await land(task, "the captain's click")).toMatchObject({ ok: true });
  expect(task.newest()?.text).toContain("Merged");
  expect(git(task.dir, "log", "-1", "--format=%P", "main").split(" ")).toHaveLength(2);
});

it("leaves no line about signing once the signed merge is in and its task goes on", async () => {
  const task = await finishedTask(() => 'exec ssh-keygen "$@"');
  const { settle } = task.h.supervisor.settling;

  expect(
    await settle.reportCardSettle(task.taskId, "land", undefined, undefined, "continue"),
  ).toMatchObject({ ok: true, continued: true });
  expect(task.record()).toContain(WAITING);
  const lines = task.lines().map((line) => line.text);
  expect(lines).not.toContain(WAITING);
  expect(lines.at(-1)).toContain("Merged");
});
