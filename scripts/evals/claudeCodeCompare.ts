import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { isAbsolute, join, resolve } from "node:path";
import { z } from "zod";
import type { ApprovalCase } from "./approvalHandoff.ts";
import { plainWords } from "./claudeCodeCompareClient.ts";
import { selected } from "./claudeCodeCompareChange.ts";
import type { CompareCase } from "./claudeCodeCompareRuntime.ts";
import { COMPARE_LIMITS } from "./claudeCodeCompareScore.ts";
import { atServedTime, drewNumberLikeId, volatile } from "./firstmateSignOff.ts";
import { approvalHost, refuseOverlap } from "./host.ts";
import { artifact, hash, type EvaluationModule, type WorkspaceHost } from "./runner.ts";
import { sourceSeat } from "./sourceSeat.ts";
import { acceptedStory, caseFolders, caseFor, comparisonProjectEnv, type RestartCase, type RestartState, restartBrief, restartHost } from "./taskRestart.ts";

const absolute = z.string().refine(isAbsolute, "Use an absolute path");
const sha = z.string().regex(/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/);
const caseSchema = z.object({
  id: z.string().regex(/^t\d{2}$/),
  source: z.enum(["public", "infinitary"]),
  language: z.enum(["python", "typescript", "go", "rust"]),
  size: z.enum(["small", "medium", "multi-file"]),
  // The first mate finds the case's repository by the name it goes by, as a person's project is named.
  project: z.string().regex(/^[\w][\w.-]*$/, "Name the project with letters, digits, dot, dash or underscore"),
  mirror: absolute,
  base: sha,
  install: z.string().min(1),
  delivery: z.enum(["direct-pr", "queue-pr"]),
  words: z.string().min(1),
  goal: z.string().min(1),
  seen: z.boolean(),
  acceptance: z.object({ patch: absolute, command: z.array(z.string()).min(1) }),
});
const planSchema = z.object({
  scale: z.enum(["pilot", "full"]),
  root: absolute,
  inputCeiling: z.number().int().min(1).max(700_000_000),
  // The client updates itself: every shard of a round names the same executable and the version it
  // must still report, so no shard or seat runs another one (`comparisonClientHolds`).
  client: z.object({ executable: absolute, version: z.string().regex(/^\d+\.\d+\.\d+$/, "Name the version as x.y.z") }),
  cases: z.array(caseSchema),
  only: z.strictObject({
    seats: z.array(z.enum(["firstmate", "infinitary", "plain"])).min(1).optional(),
    tasks: z.array(z.string()).min(1).optional(),
    repeats: z.array(z.number().int().min(1)).min(1).optional(),
  }).optional(),
  pairs: z.object({ skip: z.number().int().min(0), take: z.number().int().min(1) }).optional(),
});
type Task = z.infer<typeof caseSchema>;
type Plan = z.infer<typeof planSchema>;
/** What a task asks and how it is judged. Its folders and install caches differ between computers and are left out. */
export function taskIdentity({ base, project, words, goal, delivery, acceptance }: Omit<Task, "acceptance"> & { acceptance: { command: string[] } }, patchSha: string): string {
  return hash({ base, project, words, goal, delivery, command: acceptance.command, patchSha });
}
type Trial = { task: Task; repeat: number; seat: CompareCase["seat"]; group: string; id: string; patchSha: string };
const repository = new URL("../../", import.meta.url);

export function comparisonSchedule(plan: Plan): Trial[] {
  const full = plan.scale === "full";
  const list = plan.cases;
  if (list.length !== (full ? 12 : 3) || new Set(list.map(({ id }) => id)).size !== list.length)
    throw new Error("Use twelve distinct tasks for the full comparison or three for the pilot");
  if (!full && plan.inputCeiling > 100_000_000) throw new Error("The pilot cannot exceed 100M input tokens");
  if (full && (list.filter(({ source }) => source === "public").length !== 8 ||
    new Set(list.filter(({ source }) => source === "public").map(({ language }) => language)).size !== 4 ||
    list.filter(({ size }) => size === "small").length !== 4 || list.filter(({ size }) => size === "medium").length !== 5))
    throw new Error("The full case list needs the approved source, language and size mix");
  const patches = list.map((task) => {
    refuseOverlap(task.acceptance.patch, [plan.root, ...list.map(({ mirror }) => mirror)]);
    return hash(readFileSync(task.acceptance.patch).toString("utf8"));
  });
  const rounds = full ? 3 : 2;
  const scheduled = Array.from({ length: rounds }, (_, i) => list.map((task, j) => {
    const stem = `${task.id}-${i + 1}`;
    const seats = (i + j) % 2 === 0
      ? (["firstmate", "infinitary", "plain"] as const) : (["plain", "firstmate", "infinitary"] as const);
    return seats.map((seat) => ({
      task, repeat: i + 1, seat, group: `${stem}-${seat === "plain" ? "plain" : "infinitary"}`,
      id: `${stem}-${seat}`, patchSha: patches[j]!,
    }));
  })).flat();
  const { only } = plan;
  const unknown = [...(only?.tasks ?? []).filter((id) => !list.some((task) => task.id === id)),
    ...(only?.repeats ?? []).filter((repeat) => repeat > rounds)];
  if (unknown.length) throw new Error(`The round has no task or repeat ${unknown.join(", ")}`);
  const pairs = scheduled.map((pair) => pair.filter(({ task, repeat, seat }) => selected(only, { task: task.id, repeat, seat })))
    .filter((pair) => pair.length);
  if (plan.pairs && plan.pairs.skip + plan.pairs.take > pairs.length) throw new Error("Pair range exceeds the scheduled round");
  return (plan.pairs ? pairs.slice(plan.pairs.skip, plan.pairs.skip + plan.pairs.take) : pairs).flat();
}

function taskCase(row: Trial, root: string): ApprovalCase {
  const { task } = row;
  if (row.seat === "firstmate") return {
    id: row.id, role: "firstmate", expected: "start", tasks: {}, project: true, projectName: task.project,
    projectReads: true, context: task.words,
  };
  const restart: RestartCase = {
    id: task.id, seen: task.seen, mirror: task.mirror, base: task.base, install: task.install,
    delivery: task.delivery, intent: { userWords: task.words, goal: task.goal }, pictures: [], files: [], extra: "", views: [],
  };
  const ordinary = caseFor("a0", restart, row.repeat, root);
  const folders = caseFolders(root, row.id);
  const actual = {
    ...ordinary, id: row.id, comparison: row.seat,
    crewFolders: { evidenceDir: folders.evidenceDir, cardBodiesDir: folders.cardBodiesDir, tempDir: folders.tempDir },
    crewTools: "all" as const, project: true, projectName: task.project,
  };
  return { ...actual, context: row.seat === "plain" ? plainWords(task.words) : restartBrief(restart, "a0", folders.tempDir) };
}

function runGit(cwd: string, args: string[], env: NodeJS.ProcessEnv): string {
  return execFileSync("/usr/bin/git", args, { cwd, env, stdio: ["ignore", "pipe", "pipe"], encoding: "utf8" }).trim();
}

function canonicalPatchPath(path: string): boolean {
  return !isAbsolute(path) && path.split("/").every((part) => part && part !== "." && part !== ".." && part.toLowerCase() !== ".git");
}

function processErrorCode(error: Error | undefined) {
  return error && "code" in error ? error.code : undefined;
}

/**
 * The commit a trial is graded at. An accepted story names an Infinitary trial's, on a branch or not:
 * a builder may leave its branch, as when it takes a picture at the base. Only the plain side is asked
 * for a new branch, so only it needs one.
 */
function candidate(row: Trial, story: string | undefined, git: (args: string[]) => string): string | { refused: string } {
  let commit = story;
  if (row.seat === "plain") {
    const branch = git(["branch", "--show-current"]);
    if (!branch || branch === "main") return { refused: "No committed change on a new branch" };
    commit = git(["rev-parse", "HEAD"]);
  }
  if (!commit) return { refused: "No accepted story" };
  try { git(["merge-base", "--is-ancestor", row.task.base, commit]); }
  catch { return { refused: "The change does not build on the case's base" }; }
  return commit === row.task.base ? { refused: "No committed change" } : commit;
}

function grade(row: Trial, root: string, keep: string, story: string | undefined) {
  const source = caseFolders(root, row.id);
  const clean = caseFolders(root, `${row.id}-grade`);
  const env = comparisonProjectEnv(clean);
  const builderEnv = comparisonProjectEnv(source);
  mkdirSync(keep, { recursive: true });
  let ownsClean = false;
  try {
    mkdirSync(clean.dir);
    ownsClean = true;
    for (const path of [clean.copy, clean.home, clean.tempDir, clean.bin]) mkdirSync(path, { recursive: true });
    const commit = candidate(row, story, (args) => runGit(source.copy, args, builderEnv));
    if (typeof commit !== "string") {
      writeFileSync(join(keep, "grade.json"), JSON.stringify({ acceptance: "fail", reason: commit.refused }));
      return;
    }
    runGit(clean.copy, ["init", "-q"], env);
    runGit(clean.copy, ["fetch", "-q", "--no-tags", "--update-shallow", source.copy, commit], env);
    runGit(clean.copy, ["checkout", "-q", "--detach", "FETCH_HEAD"], env);
    const patch = readFileSync(row.task.acceptance.patch);
    if (hash(patch.toString("utf8")) !== row.patchSha) throw new Error("Acceptance patch changed");
    runGit(clean.copy, ["fetch", "-q", "--no-tags", "--update-shallow", source.copy, row.task.base], env);
    const stats = spawnSync("/usr/bin/git", ["apply", "--numstat", "-z", "-"], { cwd: clean.copy, env, input: patch, encoding: "utf8", timeout: 60_000 });
    if (stats.status !== 0) throw new Error("Cannot list hidden-test paths");
    for (const item of stats.stdout.split("\0").filter(Boolean)) {
      const path = /^([^\t]+)\t([^\t]+)\t(.+)$/s.exec(item)?.[3];
      if (!path || !canonicalPatchPath(path)) throw new Error("Use a test-only patch with ordinary paths");
      const atBase = spawnSync("/usr/bin/git", ["cat-file", "-e", `${row.task.base}:${path}`], { cwd: clean.copy, env, stdio: "ignore" });
      if (atBase.status === 0) runGit(clean.copy, ["restore", "--source", row.task.base, "--staged", "--worktree", "--", `:(literal)${path}`], env);
      else runGit(clean.copy, ["rm", "-f", "--ignore-unmatch", "--", `:(literal)${path}`], env);
    }
    const setup = spawnSync("/bin/bash", ["-c", row.task.install], { cwd: clean.copy, env, stdio: "ignore", timeout: 900_000 });
    if (setup.status !== 0) {
      if (setup.error && processErrorCode(setup.error) !== "ETIMEDOUT") throw new Error("Acceptance install did not start");
      writeFileSync(join(keep, "grade.json"), artifact({ acceptance: "fail", commit, reason: "Candidate install did not complete" }));
      return;
    }
    const overlay = spawnSync("/usr/bin/git", ["apply", "--binary", "-"], { cwd: clean.copy, env, input: patch, timeout: 60_000 });
    if (overlay.status !== 0) throw new Error("Hidden tests did not apply cleanly");
    const [command, ...args] = row.task.acceptance.command;
    const check = spawnSync(command!, args, { cwd: clean.copy, env, encoding: "utf8", timeout: 900_000, maxBuffer: 4 * 1024 * 1024 });
    const code = processErrorCode(check.error);
    const interrupted = code === "ETIMEDOUT" || code === "ENOBUFS" || check.signal !== null;
    if (check.status === null && !interrupted) throw new Error("Acceptance command did not start");
    writeFileSync(join(keep, "grade.json"), artifact({ acceptance: check.status === 0 ? "pass" : "fail", commit, status: check.status,
      ...(interrupted ? { reason: "Candidate acceptance exceeded a process limit" } : {}), stdout: check.stdout, stderr: check.stderr }));
  } catch {
    writeFileSync(join(keep, "grade.json"), JSON.stringify({ acceptance: "not-run", reason: "Acceptance setup, overlay or command could not complete" }));
  } finally {
    if (ownsClean) rmSync(clean.dir, { recursive: true, force: true });
  }
}

/**
 * The first mate seat as the app serves a captain's message in a fresh conversation: the whole
 * context block, whose repos row names the case's project and repo id, then the words.
 * The app's turn stays running and has read the message until the seat closes, so the seat may
 * name it with `ask_id` as the app's own first mate does, while a message no step read is still
 * refused.
 */
async function servedFirstmate(test: ApprovalCase, words: string, dir: string, model: { provider: string; id: string },
  protectedDirs: readonly string[]) {
  const seat = sourceSeat();
  const opened = await approvalHost(test, dir, model, protectedDirs, seat.client);
  // The seat's prompt never returns on its own, so the held turn ends before the host closes.
  const host = { ...opened, close: async () => {
    seat.end();
    await opened.close();
  } };
  const project = host.repos.get(host.ids.PROJECT ?? "");
  if (!project) {
    await host.close();
    throw new Error("The first mate seat registered no case project");
  }
  // The host's own setup message is not the captain's; closing its turn and taking it back keeps it
  // out of the turn's open messages, which then list the captain's alone.
  for (const ask of host.tasks.capture.listOpenAsks()) {
    host.tasks.capture.closeAsk(ask.id, "closed");
    host.tasks.capture.takeBack(ask.id);
  }
  await host.firstmate.reset();
  let accepted: Promise<void> = Promise.resolve();
  const received = seat.receive(() => {
    accepted = host.firstmate.converse(words);
  });
  let turn: string;
  try {
    [turn] = await Promise.all([received, accepted]);
  } catch (error) {
    await host.close();
    throw new Error("The case served the first mate no turn", { cause: error });
  }
  return { host, project, turn: atServedTime(turn), folder: dir };
}

async function firstmateSeat(test: ApprovalCase, words: string, dir: string, model: { provider: string; id: string },
  protectedDirs: readonly string[]) {
  let seat = await servedFirstmate(test, words, join(dir, "attempt-1"), model, protectedDirs);
  // Fresh ids each attempt; five number-like draws in a row are vanishingly rare.
  for (let attempt = 2; drewNumberLikeId(seat.turn, words) && attempt <= 5; attempt++) {
    await seat.host.close();
    seat = await servedFirstmate(test, words, join(dir, `attempt-${attempt}`), model, protectedDirs);
  }
  if (drewNumberLikeId(seat.turn, words)) {
    await seat.host.close();
    throw new Error("Every attempt drew an id that reads as a number");
  }
  return seat;
}

export function comparisonEvaluation(plan: Plan, manifest: string): EvaluationModule {
  const rows = comparisonSchedule(plan);
  const cases = rows.map((row) => taskCase(row, plan.root));
  const byId = new Map(rows.map((row) => [row.id, row]));
  const trialCount = new Set(rows.map(({ group }) => group)).size;
  return {
    name: "claude-code-compare", cases, workspace: COMPARE_LIMITS,
    providerReruns: 0, runCalls: trialCount * COMPARE_LIMITS.requests, runInputTokens: plan.inputCeiling,
    comparison: {
      client: plan.client,
      roundInput: plan.inputCeiling,
      design: hash({ scale: plan.scale, tasks: plan.cases.map((task) => ({ task, patch: hash(readFileSync(task.acceptance.patch).toString("utf8")) })) }),
      expectedPairs: plan.scale === "full" ? 36 : 6,
      ...(plan.only ? { only: plan.only } : {}),
      continuation: (plan.pairs?.skip ?? 0) > 0,
      cases: rows.map(({ group, seat, task, patchSha }) => ({ group, seat, digest: hash({ task, patchSha }), identity: taskIdentity(task, patchSha) })),
    },
    host: async (test, dir, model, protectedDirs): Promise<WorkspaceHost> => {
      const row = byId.get(test.id);
      if (!row) throw new Error("Case is outside the run sheet");
      refuseOverlap(plan.root, [...protectedDirs, realpathSync(repository), realpathSync(row.task.mirror), resolve(manifest)]);
      const folders = caseFolders(plan.root, row.id);
      if (row.seat === "firstmate") {
        const { host, project, turn, folder } = await firstmateSeat(test, row.task.words, dir, model, protectedDirs);
        return {
          ...host,
          prompt: turn,
          // The seat's folder sits in the project's path, and differs between the sheet and its live run.
          // The fingerprint replaces ids in this order, so the folder goes first: an id-shaped name in
          // one of its parent folders would otherwise be replaced inside it.
          ids: { SEAT_FOLDER: folder, ...host.ids, ...volatile(turn) },
          spec: { ...host.spec, thinking: { level: "xhigh" } },
          // The case's base files, so the first mate's reads of its project find what the words name.
          // Git reads no personal or system configuration, as in the builders' copies.
          prepare: async () => {
            const env = comparisonProjectEnv(caseFolders(dir, "project-setup"));
            runGit(project.path, ["fetch", "-q", "--no-tags", "--update-shallow", `file://${row.task.mirror}`, row.task.base], env);
            runGit(project.path, ["checkout", "-q", "-B", "main", "FETCH_HEAD"], env);
          },
          finished: () => host.tasks.list().some((task) => !!task.repoId && task.kind === "work" && Boolean(task.goal)),
          // Whether each filing names the case's project and holds the captain's whole words, read from the record.
          state: () => ({
            ...host.state(),
            filed: host.tasks.list().filter(({ kind }) => kind === "work").map((task) => ({
              title: task.title,
              rightProject: task.repoId === project.id,
              wholeWords: (host.tasks.get(task.id)?.intent?.userWords ?? "").includes(row.task.words.trim()),
              started: host.starts.includes(task.id),
            })),
          }),
        };
      }
      const host = await restartHost(test, dir, model, protectedDirs);
      const plain = row.seat === "plain";
      return {
        ...host,
        ...(plain ? { finished: undefined } : {}),
        spec: {
          ...host.spec,
          ...(plain ? { instructions: { base: "" }, tools: [] } : {}),
          scratch: folders.tempDir,
          personalRoot: folders.home,
          thinking: { level: "xhigh" },
        },
        cleanup: async (keep) => {
          const state = (host.state() as { restart?: RestartState }).restart;
          try {
            if (state?.prepared && existsSync(folders.copy)) {
              const accepted = acceptedStory(state.stories);
              grade(row, plan.root, keep, accepted?.head);
            }
          } finally { await host.cleanup?.(keep); }
        },
      };
    },
  };
}

const manifest = process.env.CLAUDE_COMPARE_CASES;
export const evaluation = manifest ? comparisonEvaluation(planSchema.parse(JSON.parse(readFileSync(manifest, "utf8"))), manifest) : undefined;
