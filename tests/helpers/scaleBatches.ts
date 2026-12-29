import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { Batches } from "@core/batches/batches";
import type { ForgeCheck, ForgePull } from "@core/forge";
import { ForgeBranchMissing } from "@core/forge";
import { holdCleanups } from "@core/workspace/git";
import { RepoRegistry } from "@core/workspace/repoRegistry";
import { seedProject } from "@core/workspace/seedProject";
import type { BatchChange } from "@shared/batches";
import { vi } from "vitest";
import { BatchHostForge } from "./batchHost";
import { freshDatabase } from "./database";
import { scratchDir } from "./scratchDirs";

/** The changes the held batch carries, inside the 33 to 58 that batches of Dec 23 and 24 held. */
export const HELD = 40;
/** One waiting change in five edits a line a held change also edits, at every line size. */
const CLASHING_SHARE = 5;
const REPO = "repo-scale-batches";
const AUTHOR = "Meter Dev <dev@example.com> 1790000000 +0000";

export type BatchWork = {
  /** Git processes the app started. */
  git: number;
  /** Reads of the project's host. */
  reads: number;
  /** Passes the queue gave a turn. */
  passes: number;
};

export type BatchSample = {
  /** The changes waiting in line, the size the counts are read against. */
  line: number;
  work: Record<
    "arrivals behind a running pass" | "a pass with nothing new" | "one more approval",
    BatchWork
  >;
  /** Passes that started between a crewmate's write being asked and it being saved. */
  passesAheadOfCrewWrite: number;
};

/** The host reads a forge answers; its writes are not reads. */
const READS = new Set([
  "branchHead",
  "changeFor",
  "checks",
  "defaultBranch",
  "inHostQueue",
  "mergeWays",
  "ownComments",
  "pull",
]);

/**
 * A project whose default branch holds a source file for each change, and each change's own
 * branch with one commit on it, written by one `git fast-import` and cloned as the home holds it.
 */
function project(changes: number) {
  const root = scratchDir("infinitary-scale-batches-");
  const origin = join(root, "origin.git");
  const home = join(root, "home");
  const source = (n: number, value: string) =>
    `export const part${n} = {\n  id: ${n},\n  value: "${value}",\n};\n`;
  const data = (text: string) => `data ${Buffer.byteLength(text)}\n${text}\n`;
  const commit = (ref: string, from: ":1" | undefined, title: string, files: [string, string][]) =>
    [
      `commit ${ref}\n`,
      from ? "" : "mark :1\n",
      `author ${AUTHOR}\n`,
      `committer ${AUTHOR}\n`,
      data(title),
      from ? `from ${from}\n` : "",
      ...files.map(([path, text]) => `M 100644 inline ${path}\n${data(text)}`),
      "\n",
    ].join("");
  const branch = (i: number) => `inf/change-${i}`;
  // Held changes are 0 to HELD - 1; every fifth waiting change edits a held change's file.
  const fileOf = (i: number) =>
    i >= HELD && (i - HELD) % CLASHING_SHARE === 0 ? (i - HELD) / CLASHING_SHARE : i;
  const stream = [
    commit(
      "refs/heads/main",
      undefined,
      "chore: start",
      Array.from({ length: changes }, (_, n) => [`src/part${n}.ts`, source(n, "start")]),
    ),
    ...Array.from({ length: changes }, (_, i) =>
      commit(`refs/heads/${branch(i)}`, ":1", `fix: change ${i}`, [
        [`src/part${fileOf(i)}.ts`, source(fileOf(i), `change ${i}`)],
      ]),
    ),
  ].join("");
  const run = (args: string[], input?: string) =>
    execFileSync("git", args, { encoding: "utf8", input, stdio: ["pipe", "pipe", "pipe"] }).trim();
  run(["init", "-q", "--bare", "-b", "main", origin]);
  run(["-C", origin, "fast-import", "--quiet"], stream);
  run(["clone", "-q", origin, home]);
  /** A branch's version where the project lives; read beside the app, so it is not its work. */
  const headOf = (name: string): string | undefined => {
    try {
      return run(["-C", origin, "rev-parse", "--verify", "-q", `refs/heads/${name}`]);
    } catch {
      return undefined;
    }
  };
  const changesOf = Array.from(
    { length: changes },
    (_, i): BatchChange => ({
      taskId: `task-${i}`,
      branch: branch(i),
      head: headOf(branch(i)) as string,
      title: `fix: change ${i}`,
      body: "",
      at: i,
    }),
  );
  return { origin, home, headOf, changes: changesOf };
}

/** The batch's pull request over the real branches, with the checks the test sets for it. */
class ScaleHost extends BatchHostForge {
  checkItems: ForgeCheck[] = [];
  /** Run once as the next reading of the pull request arrives, to hold that pass there. */
  atNextPull?: () => Promise<void>;

  constructor(private readonly headOf: (branch: string) => string | undefined) {
    super();
  }
  override async branchHead(branch: string) {
    const head = this.headOf(branch);
    if (!head) throw new ForgeBranchMissing("GitHub");
    return head;
  }
  override async pull(number: number): Promise<ForgePull> {
    const hold = this.atNextPull;
    this.atNextPull = undefined;
    await hold?.();
    const branch = this.batch?.branch as string;
    this.batchHead = this.headOf(branch) as string;
    return super.pull(number);
  }
  override async checks() {
    return { complete: true, items: this.checkItems };
  }
}

/**
 * The real batch code over real git, with `HELD` approved changes in a held batch and `line`
 * more approved while a pass runs: the work those arrivals and the passes after them take, the
 * work of one more pass with nothing new, and how many passes started ahead of a crewmate's
 * write. `gitStarts` counts the git processes the app has started, from the caller's mock of
 * `workspace/gitProcess`.
 */
export async function measureBatches(line: number, gitStarts: () => number): Promise<BatchSample> {
  const { origin, home, headOf, changes } = project(HELD + line + 1);
  const db = freshDatabase();
  const repos = new RepoRegistry(db, join(scratchDir("infinitary-scale-fleet-"), "fleet"));
  seedProject(db, { id: REPO, name: "meter", path: home, origin, delivery: "queue-pr" });
  const host = new ScaleHost(headOf);
  let reads = 0;
  const forge = new Proxy(host, {
    get(target, key) {
      const value = Reflect.get(target, key, target);
      if (typeof value !== "function") return value;
      return (...args: unknown[]) => {
        if (READS.has(String(key))) reads += 1;
        return Reflect.apply(value, target, args);
      };
    },
  });
  const approvals = new Map<string, string>();
  // Each combine dates its commits with this clock, and git refuses a date near zero.
  let clock = Date.UTC(2026, 11, 24);
  let request: { step: () => void; signal: AbortSignal } | undefined;
  // A pass is one run of the owner's private step; each turn the queue gives a pass runs it once.
  const passes = vi.spyOn(Batches.prototype as unknown as { step: () => Promise<void> }, "step");
  const releaseCleanups = holdCleanups();
  const batches = new Batches({
    repos,
    forgeFor: () => forge,
    now: () => (clock += 1),
    request: () => request,
    approved: (taskId, head) => approvals.get(taskId) === head,
    live: () => true,
    story: async (member) => ({ region: `<!-- ${member.taskId} -->`, projectText: "" }),
    settle: () => {},
    sentBack: () => {},
    addressMoved: () => {},
    held: () => {},
    note: () => {},
    taskNote: () => {},
    rebuild: () => {},
    practice: true,
  });
  const approve = (change: BatchChange) => {
    approvals.set(change.taskId, change.head);
    return batches.enqueue(REPO, change);
  };
  /** Every turn asked so far has ended, and the tip tried each waiting change it was owed. */
  const idle = async () => {
    await batches.pass(REPO);
    await batches.fitted(REPO);
  };
  const counts = () => ({ git: gitStarts(), reads, passes: passes.mock.calls.length });
  const since = (before: BatchWork): BatchWork => {
    const now = counts();
    return {
      git: now.git - before.git,
      reads: now.reads - before.reads,
      passes: now.passes - before.passes,
    };
  };

  try {
    // The held batch: approved while new batches are paused, so Start now takes all of them.
    await batches.control(REPO, { control: "pause" });
    // At once, so one pass reads the whole line: one at a time, each would practice it again.
    await Promise.all(changes.slice(0, HELD).map(approve));
    await batches.control(REPO, { control: "start-now" });
    host.checkItems = [{ name: "code checks", state: "failure" }];
    await idle();
    await idle();
    const open = batches.record(REPO).open;
    if (open?.members.length !== HELD || !open.hold)
      throw new Error(`The held batch did not form: ${JSON.stringify(open)}`);

    let release = () => {};
    let reached = () => {};
    const running = new Promise<void>((resolve) => (reached = resolve));
    host.atNextPull = () => {
      reached();
      return new Promise<void>((resolve) => (release = resolve));
    };
    const before = counts();
    const held = batches.pass(REPO);
    await running;
    // The line arrives while that pass runs, each change with the pass its arrival asks for,
    // and then a crewmate's write is asked behind all of them.
    const asked: Promise<unknown>[] = [held];
    for (const change of changes.slice(HELD, HELD + line))
      asked.push(approve(change), batches.pass(REPO));
    const startedAtAsk = passes.mock.calls.length;
    let ahead: number | undefined;
    const record = repos.recordBatch.bind(repos);
    const saves = vi.spyOn(repos, "recordBatch").mockImplementation((repoId, next) => {
      if (next.open?.repair === "repair") ahead ??= passes.mock.calls.length - startedAtAsk;
      record(repoId, next);
    });
    request = { step: () => {}, signal: new AbortController().signal };
    asked.push(batches.declareFix(REPO, "repair", open.head));
    request = undefined;
    release();
    await Promise.all(asked);
    await idle();
    // The pass after the tells reads each told change's branch once.
    await idle();
    const arrivals = since(before);
    saves.mockRestore();
    if (ahead === undefined) throw new Error("The crewmate's write was never saved");
    if (batches.record(REPO).line.length !== line)
      throw new Error(`${batches.record(REPO).line.length} of ${line} changes wait in line`);

    const still = counts();
    await idle();
    const nothingNew = since(still);
    const last = counts();
    await approve(changes[HELD + line] as BatchChange);
    await idle();
    return {
      line,
      work: {
        "arrivals behind a running pass": arrivals,
        "a pass with nothing new": nothingNew,
        "one more approval": since(last),
      },
      passesAheadOfCrewWrite: ahead,
    };
  } finally {
    passes.mockRestore();
    releaseCleanups();
    db.close();
  }
}

/** The counts that grew faster than the line did, by trigger: `[at the shorter, at the longer]`. */
export function lineGrowth(shorter: BatchSample, longer: BatchSample) {
  const found: Record<string, Partial<Record<keyof BatchWork, [number, number]>>> = {};
  for (const trigger of Object.keys(longer.work) as (keyof BatchSample["work"])[])
    for (const metric of ["git", "reads", "passes"] as const) {
      const was = shorter.work[trigger][metric];
      const now = longer.work[trigger][metric];
      if (now * shorter.line <= was * longer.line) continue;
      found[trigger] = { ...found[trigger], [metric]: [was, now] };
    }
  return found;
}
