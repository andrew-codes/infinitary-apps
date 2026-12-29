import { type BatchChange, type BatchRecord, EMPTY_BATCH_RECORD } from "@shared/batches";
import type { RepoView } from "@shared/repos";
import { describe, expect, it, vi } from "vitest";
import { AT, change, host, run, write } from "../../../tests/helpers/combineHost";
import type { Forge } from "../forge/forge";
import { combine } from "./combine";
import { combined, enqueue } from "./line";
import { BatchPractice } from "./practice";
import type { WaitingTip } from "./tip";

// This file chains real git and is not about the utility-QoS clamp, so what
// the product spawns runs at this run's own priority (tests/helpers/unclampedQos.ts).
vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

/**
 * Every step a run waits on, one after another. Real git answers each question once and its
 * answer is kept for the next run that asks the same, so every case below runs in memory.
 */
const steps = vi.hoisted(() => {
  const answers = new Map<string, Promise<unknown>>();
  return {
    /** Called as each step is waited on, where the rest of the app may change the record. */
    waited: () => {},
    /** The default branch where the project lives, and what a combine's own questions answer. */
    main: "",
    context: "",
    /** The tip as the run last kept it. */
    kept: undefined as WaitingTip | undefined,
    async wait<T>(question: unknown[], read: () => Promise<T>): Promise<T> {
      const key = JSON.stringify(question);
      const answer = (answers.get(key) as Promise<T> | undefined) ?? read();
      answers.set(key, answer);
      const known = await answer;
      steps.waited();
      return known;
    },
  };
});

vi.mock("./combine", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./combine")>();
  const waited =
    <A extends unknown[], T>(name: string, read: (...args: A) => Promise<T>) =>
    (...args: A) =>
      steps.wait([name, ...args], () => read(...args));
  return {
    ...actual,
    combine: (input: Parameters<typeof actual.combine>[0]) =>
      steps.wait(["combine", steps.context, input], () => actual.combine(input)),
    fetchDefault: () => steps.wait(["fetchDefault", steps.main], async () => steps.main),
    contains: waited("contains", actual.contains),
    readable: waited("readable", actual.readable),
    versionsClash: waited("versionsClash", actual.versionsClash),
    // Each run publishes under a name of its own, so neither question names it.
    deleteRef: (...args: Parameters<typeof actual.deleteRef>) =>
      steps.wait(["deleteRef"], () => actual.deleteRef(...args)),
    pushRef: (input: Parameters<typeof actual.pushRef>[0]) =>
      steps.wait(["pushRef", input.repoDir, input.head], () => actual.pushRef(input)),
  };
});

vi.mock("./recommitted", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./recommitted")>();
  return {
    carriedTrees: (...args: Parameters<typeof actual.carriedTrees>) =>
      steps.wait(["carriedTrees", ...args], () => actual.carriedTrees(...args)),
    recommitted: (input: Parameters<typeof actual.recommitted>[0]) =>
      steps.wait(["recommitted", input], () => actual.recommitted(input)),
    editedWhereMoved: (...args: Parameters<typeof actual.editedWhereMoved>) =>
      steps.wait(["editedWhereMoved", ...args], () => actual.editedWhereMoved(...args)),
    wholeVersions: (...args: Parameters<typeof actual.wholeVersions>) =>
      steps.wait(["wholeVersions", ...args], () => actual.wholeVersions(...args)),
    sameFiles: (...args: Parameters<typeof actual.sameFiles>) =>
      steps.wait(["sameFiles", ...args], () => actual.sameFiles(...args)),
  };
});

// A tip kept by one case is no other case's (tip.test.ts reads one back from git).
vi.mock("./tip", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./tip")>()),
  keptTip: async () => undefined,
  keepTip: async (_repoDir: string, tip: WaitingTip) => {
    steps.kept = tip;
  },
}));

vi.mock("./ownEdits", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./ownEdits")>();
  return {
    ...actual,
    ownVersion: (...args: Parameters<typeof actual.ownVersion>) =>
      steps.wait(["ownVersion", ...args], () => actual.ownVersion(...args)),
    OwnEdits: class extends actual.OwnEdits {
      override clash(...pair: Parameters<InstanceType<typeof actual.OwnEdits>["clash"]>) {
        return steps.wait(["ownEdits", ...pair], () => super.clash(...pair));
      }
    },
  };
});

// Integration budget (docs/test-cohorts.md): real git answers each question once.
vi.setConfig({ testTimeout: 90_000 });

// Intent: INF-19268's approved plan, "Fit on approval": "Check in every order of events: the tip
// holds only changes whose approval stands, no approved change is lost, and the tip equals its
// changes combined in order."
// And INF-17168's ask, from INF-17152's finding that whole practices told nothing because
// something always moved while they ran, and INF-9159's approved answer that a replaced version is
// never told (docs/forge.md, "A change rebuilt while it waits"): at the moment a change is told, it
// and every change its new version carries stand at the versions told and approved, on the open
// batch practiced; and what moves elsewhere never keeps a change from being told in the same run.
// And the plan's part "Fit before checks": a change approved while its own checks still run is tried
// on the tip at once and a clash told then; it joins the tip only once its checks pass and its
// approval stands, goes in no batch before that, and is carried in no other change's rebuild, in
// every order of its checks ending, its approval ending, the tip moving and a batch forming.
// Bounded check: every move below alone, and every two of `PAIRED`, at every step a run waits on.

const REPORT = "src/report.ts";
const TITLE = "src/title.ts";
const ELSEWHERE = "src/elsewhere.ts";
const BRANCH = "infinitary-batch/1";
const fileText = (text: string) => `export const text = "${text}";`;

/**
 * An open batch of `task-member`, and changes waiting for the next one: `task-legend` clashes
 * with the member, `task-heading`, rebuilt on a version carrying the member and `task-rows`,
 * clashes with `task-title`, and `task-checking` is not approved yet. The heading's version
 * carries the member's lines, so it also clashes with the legend's, over lines it never edited.
 */
async function project() {
  const at = host();
  const main = run(at.bare, "rev-parse", "main");
  /** What each version writes, by its head. */
  const writes = new Map<string, { path: string; text: string }>();
  const edit = (taskId: string, path: string, text: string, approvedAt: number, from?: string) => {
    const made = change(at, {
      taskId,
      title: `feat(page): ${taskId}`,
      files: { [path]: `${fileText(text)}\n` },
      approvedAt,
      ...(from ? { from } : {}),
    });
    writes.set(made.head, { path, text: fileText(text) });
    return made;
  };
  steps.main = main;
  const member = edit("task-member", REPORT, "member", 500);
  const onto = { repoDir: at.home, defaultBranch: "main", at: AT };
  const batch = await combine({ ...onto, changes: [member] });
  run(at.home, "push", "--quiet", "origin", `${batch.head}:refs/heads/${BRANCH}`);
  const start = combined(EMPTY_BATCH_RECORD, batch, { branch: BRANCH, at: AT });
  const rows = edit("task-rows", "src/rows.ts", "rows", 3_000);
  const carrying = await combine({ ...onto, changes: [rows], onto: batch.head });
  run(at.home, "push", "--quiet", "origin", `${carrying.head}:refs/heads/practiced`);
  const members = [member, rows].map(({ taskId, head }) => ({ taskId, head }));
  const heading = (text: string) => ({
    ...edit("task-heading", TITLE, text, 4_000, carrying.head),
    onBatch: { head: carrying.head, members },
  });
  const line: BatchChange[] = [
    edit("task-title", TITLE, "title", 1_000),
    edit("task-legend", REPORT, "legend", 2_000),
    rows,
    heading("heading"),
    edit("task-checking", "src/checking.ts", "checking", 4_500),
  ];
  const joins = edit("task-joins", "src/joins.ts", "joins", 5_000);
  // Two approved changes whose own checks still run: one fits, and one clashes with `task-title`.
  const early = {
    "task-early": edit("task-early", "src/early.ts", "early", 6_000),
    "task-late": edit("task-late", TITLE, "late", 7_000),
  };
  /** `made` on a branch of its own, so a case may read either version of a change first. */
  const beside = (made: BatchChange, first: BatchChange | undefined): BatchChange => {
    const branch = `${made.branch}-again`;
    run(at.work, "push", "--quiet", "origin", `${made.head}:refs/heads/${branch}`);
    run(
      at.work,
      "push",
      "--quiet",
      "--force",
      "origin",
      `${first?.head}:refs/heads/${made.branch}`,
    );
    return { ...made, branch };
  };
  const again = {
    "task-title": beside(edit("task-title", TITLE, "title again", 1_000), line[0]),
    "task-legend": beside(edit("task-legend", REPORT, "legend again", 2_000), line[1]),
    "task-rows": beside(edit("task-rows", "src/rows.ts", "rows again", 3_000), line[2]),
    "task-heading": beside(heading("heading again"), line[3]),
    "task-late": beside(edit("task-late", TITLE, "late again", 7_000), early["task-late"]),
  };
  // The default branch after someone else's work landed on it.
  run(at.work, "checkout", "--quiet", "-B", "newer", main);
  write(at.work, ELSEWHERE, `${fileText("elsewhere")}\n`);
  run(at.work, "add", "-A");
  run(at.work, "commit", "-qm", "feat(page): elsewhere");
  run(at.work, "push", "--quiet", "origin", "HEAD:refs/heads/newer");
  const elsewhere = run(at.work, "rev-parse", "HEAD");
  run(at.home, "fetch", "--quiet", "origin");

  const known = new Map<string, string>();
  const once = (...args: string[]) => {
    const key = args.join(" ");
    const answer = known.get(key) ?? run(at.home, ...args);
    known.set(key, answer);
    return answer;
  };
  /** The default branch `on` once `theirs` landed on it as one commit. */
  const landed = (on: string, theirs: string) =>
    once(
      ...["-c", "user.name=Ada Crew", "-c", "user.email=ada@example.com"],
      ...["commit-tree", once("merge-tree", "--write-tree", on, theirs), "-p", on, "-m", "land"],
    );
  const textAt = (version: string, path: string) =>
    once("ls-tree", version, path) && once("show", `${version}:${path}`);
  return { at, main, line, start, joins, early, again, writes, elsewhere, landed, textAt };
}

type Project = Awaited<ReturnType<typeof project>>;
type Early = keyof Project["early"];
type Waiting = Exclude<keyof Project["again"], Early>;
type TaskId = Waiting | Early | "task-member" | "task-checking" | "task-joins";
const WAITING: Waiting[] = ["task-title", "task-legend", "task-rows", "task-heading"];

type Move =
  | { kind: "replaced"; taskId: keyof Project["again"] }
  | { kind: "checks pass" | "checks fail"; taskId: Early }
  | { kind: "unapproved"; taskId: TaskId }
  | { kind: "approved" }
  | { kind: "joins" }
  | { kind: "default branch moves" }
  | { kind: "batch forms" }
  | { kind: "batch merges" }
  | { kind: "batch goes stale" };

const EARLY: Early[] = ["task-early", "task-late"];

const replaced = WAITING.map((taskId): Move => ({ kind: "replaced", taskId }));
const unapproved = (taskIds: TaskId[]) =>
  taskIds.map((taskId): Move => ({ kind: "unapproved", taskId }));
const ANYWHERE: Move[] = [
  ...replaced,
  ...unapproved(WAITING),
  { kind: "approved" },
  { kind: "joins" },
  { kind: "default branch moves" },
];
const BESIDE_A_BATCH: Move[] = [
  ...ANYWHERE,
  ...unapproved(["task-member"]),
  { kind: "batch merges" },
  { kind: "batch goes stale" },
];
const BEFORE_A_BATCH: Move[] = [...ANYWHERE, { kind: "batch forms" }, { kind: "batch merges" }];

/**
 * The moves also made two at a time: one of each kind that reaches the tip, for a change on it and
 * for one that clashes. Every pair of all the moves is far past this file's budget.
 */
const PAIRED = new Set(
  [
    { kind: "replaced", taskId: "task-title" },
    { kind: "replaced", taskId: "task-legend" },
    ...unapproved(["task-title", "task-member"]),
    { kind: "default branch moves" },
    { kind: "batch forms" },
    { kind: "batch merges" },
  ].map((move) => JSON.stringify(move)),
);

/** What ends the wait of a change whose checks run. */
const EARLY_ENDS: Move[] = [
  ...EARLY.flatMap((taskId): Move[] => [
    { kind: "checks pass", taskId },
    { kind: "checks fail", taskId },
    { kind: "unapproved", taskId },
  ]),
  { kind: "replaced", taskId: "task-late" },
];
/** What moves the tip beneath it. */
const TIP_MOVES: Move[] = [
  { kind: "replaced", taskId: "task-title" },
  { kind: "unapproved", taskId: "task-title" },
  { kind: "joins" },
  { kind: "default branch moves" },
];
const BATCH_MOVES: Move[] = [{ kind: "batch forms" }, { kind: "batch merges" }];

/** Every order of `moves`. */
const ordersOf = (moves: readonly Move[]): Move[][] =>
  moves.length < 2
    ? [[...moves]]
    : moves.flatMap((move) =>
        ordersOf(moves.filter((other) => other !== move)).map((rest) => [move, ...rest]),
      );

/** Each clashing change beside the open batch, and what its new version is told to carry. */
const CARRIES: { taskId: Waiting; members: TaskId[] }[] = [
  { taskId: "task-legend", members: ["task-member", "task-title", "task-rows"] },
  { taskId: "task-heading", members: ["task-member", "task-title", "task-rows"] },
];

/** The clashing changes no move touches, which the same run therefore still tells. */
const untouched = (moves: readonly Move[]): TaskId[] =>
  moves.some((move) => move.kind === "batch merges" || move.kind === "batch goes stale")
    ? []
    : CARRIES.filter(({ taskId, members }) =>
        moves.every((move) => !("taskId" in move) || ![taskId, ...members].includes(move.taskId)),
      ).map(({ taskId }) => taskId);

type Told = { taskId: string; head: string; members: { taskId: string; head: string }[] };

/** One run of the project, each move made as the step it names is waited on, then one more. */
async function practiced(
  world: Project,
  open: boolean,
  moves: readonly { move: Move; step: number }[] = [],
  /** Whether the two changes whose checks still run are tried too. */
  withEarly = false,
) {
  let record: BatchRecord = { ...(open ? world.start : EMPTY_BATCH_RECORD), line: world.line };
  steps.main = world.main;
  steps.kept = undefined;
  const ended = new Set<string>();
  let checkingApproved = false;
  const merged = new Map<string, string>();
  const approved = (taskId: string, head: string) =>
    !ended.has(`${taskId} ${head}`) && (taskId !== "task-checking" || checkingApproved);
  /** Each change whose own checks still run, at the version they run at. */
  const running = new Map<string, BatchChange>(withEarly ? Object.entries(world.early) : []);
  const runs = ({ taskId, head }: { taskId: string; head: string }) =>
    running.get(taskId)?.head === head && approved(taskId, head);
  const told: Told[] = [];
  const wrong: string[] = [];
  /** The changes seen on the tip, and whether what lies beneath it moves in this case. */
  const fitted: { taskId: string; head: string }[] = [];
  const rebased = moves.some(({ move }) => /batch|branch/.test(move.kind));
  const stands = ({ taskId, head }: { taskId: string; head: string }) =>
    approved(taskId, head) &&
    [...(record.open?.members ?? []), ...record.line].some(
      (entry) => entry.taskId === taskId && entry.head === head,
    );
  // The project's turns, one after another as `BatchTurns` runs them.
  let last: Promise<unknown> = Promise.resolve();
  const turn = <T>(_repoId: string, work: () => Promise<T>): Promise<T> => {
    const next = last.then(work);
    last = next.catch(() => {});
    return next;
  };
  const context = () =>
    JSON.stringify([[...merged], record.open?.members.map(({ taskId, head }) => [taskId, head])]);
  const practice = new BatchPractice({
    options: {
      combine: (input) => {
        steps.context = context();
        for (const { taskId, head } of input.changes) {
          const same = (one: { taskId: string; head: string }) =>
            one.taskId === taskId && one.head === head;
          if (fitted.some(same) && !rebased) wrong.push(`${taskId} tried again though it fits`);
        }
        // A rebuilt change is carried over nothing that left, so only its own try reads it again.
        fitted.push(...(input.tip ?? []).filter(({ onBatch }) => !onBatch));
        return combine(input);
      },
      forgeFor: () => ({ defaultBranch: async () => "main" }) as unknown as Forge,
      checksRunning: (taskId, head) => running.get(taskId)?.head === head,
      live: (taskId) => !merged.has(taskId),
      merged: (taskId) => merged.get(taskId),
      now: () => AT,
      rebuild: ({ change: { taskId, head }, told: { members, branch, on } }) => {
        const before = told.filter((one) => one.taskId === taskId && one.head === head).at(-1);
        // Told again only once what it was told to carry, or to build on, no longer stands.
        if (before?.members.every(stands) && moves.every(({ move }) => "taskId" in move))
          wrong.push(`${taskId} told twice`);
        told.push({ taskId, head, members: members.map((m) => ({ ...m })) });
        if (!stands({ taskId, head }) && !runs({ taskId, head }))
          wrong.push(`${taskId} told once it no longer stands`);
        for (const each of members)
          if (!stands(each)) wrong.push(`${taskId} told with ${each.taskId}`);
        if (record.open?.stale) wrong.push(`${taskId} told once the batch moved`);
        for (const [path, text] of texts(members))
          if (branch !== "main" && world.textAt(on, path) !== text)
            wrong.push(`${taskId} told to build on a version without ${text}`);
      },
      taskNote: () => {},
    },
    approved,
    record: () => record,
    save: (_id, next) => {
      record = next;
      return next;
    },
    stillAt: () => true,
    tellOpen: (_id, { taskId, head }) => {
      const free = record.line.filter(
        (one) => one.taskId !== taskId && approved(one.taskId, one.head),
      );
      if (free.some(({ taskId: id }) => id === "task-rows"))
        wrong.push(`${taskId} told to rebuild without the line`);
      told.push({ taskId, head, members: [] });
    },
    turn,
  });
  /** The file each of `entries` leaves, the later over the earlier. */
  const texts = (entries: readonly { head: string }[]) =>
    new Map(
      entries.flatMap(({ head }) => {
        const wrote = world.writes.get(head);
        return wrote ? [[wrote.path, wrote.text] as const] : [];
      }),
    );
  /** Whether `head` holds exactly what its changes wrote over `onto`, read file by file. */
  const equalsItsChanges = (
    head: string,
    onto: string,
    members: readonly { head: string }[],
    what: string,
  ) => {
    const wrote = texts(members);
    for (const path of [ELSEWHERE, ...[...world.writes.values()].map((wrote) => wrote.path)]) {
      const expected = wrote.get(path) ?? world.textAt(onto, path);
      if (world.textAt(head, path) !== expected) wrong.push(`${what} differs in ${path}`);
    }
  };
  const repo = { id: "repo-meter", path: world.at.home, origin: null } as unknown as RepoView;
  const formBatch = () =>
    turn(repo.id, async () => {
      if (record.open) return;
      const standing = record.line.filter(({ taskId, head }) => approved(taskId, head));
      const made = await practice.form(
        repo,
        { repoDir: world.at.home, defaultBranch: "main" },
        record.line,
        AT,
      );
      if (!made) return;
      for (const { taskId, head } of made.members)
        if (!standing.some((one) => one.taskId === taskId && one.head === head))
          wrong.push(`the batch formed with ${taskId}, whose approval does not stand`);
      equalsItsChanges(made.head, made.base, made.members, "the batch formed");
      const waited = record.line;
      if (made.members.length) record = combined(record, made, { branch: BRANCH, at: AT });
      // Saved as `Batches` saves one: what stayed out waits in line as it did.
      const inBatch = new Set(made.members.map(({ taskId }) => taskId));
      record = {
        ...record,
        line: waited.filter(({ taskId }) => !inBatch.has(taskId)),
        leftOut: [],
      };
    });
  const forming: Promise<void>[] = [];
  const make = (move: Move) => {
    if (move.kind === "joins") record = { ...record, line: [...record.line, world.joins] };
    else if (move.kind === "approved") checkingApproved = true;
    else if (move.kind === "default branch moves")
      steps.main = world.landed(steps.main, world.elsewhere);
    else if (move.kind === "batch forms") forming.push(formBatch());
    else if (move.kind === "batch merges") {
      if (!record.open || record.open.stale) return;
      steps.main = world.landed(steps.main, record.open.head);
      for (const { taskId, head } of record.open.members) merged.set(taskId, head);
      const { open: _open, ...rest } = record;
      record = rest;
    } else if (move.kind === "batch goes stale")
      record = { ...record, ...(record.open ? { open: { ...record.open, stale: true } } : {}) };
    else if (move.kind === "checks fail") running.delete(move.taskId);
    else if (move.kind === "checks pass") {
      // As `Batches.enqueue` takes it, which the change's kept merge asks only while it is approved.
      const change = running.get(move.taskId);
      running.delete(move.taskId);
      if (!change || !approved(change.taskId, change.head)) return;
      record = enqueue(record, change);
      practice.endEarly(repo.id, change);
    } else if (move.kind === "replaced" && move.taskId === "task-late") {
      const change = world.again[move.taskId];
      if (!running.has(change.taskId)) return;
      running.set(change.taskId, change);
      void practice.tryEarly(repo, change);
    } else if (move.kind === "replaced")
      record = {
        ...record,
        line: record.line.map((entry) =>
          entry.taskId === move.taskId ? world.again[move.taskId] : entry,
        ),
      };
    else
      for (const { taskId, head } of [
        ...(record.open?.members ?? []),
        ...record.line,
        ...running.values(),
      ])
        if (taskId === move.taskId) ended.add(`${taskId} ${head}`);
  };
  let step = 0;
  steps.waited = () => {
    const now = step++;
    for (const one of moves) if (one.step === now) make(one.move);
  };
  for (const change of running.values()) void practice.tryEarly(repo, change);
  await practice.run(repo);
  const first = {
    steps: step,
    told: told.map(({ taskId, members }) => ({ taskId, members: members.map((m) => m.taskId) })),
    kept: record.checked?.entries.map(({ taskId, state }) => `${taskId} ${state}`) ?? [],
  };
  // The pass each move asks for, once all of them were made.
  steps.waited = () => {};
  await Promise.all(forming);
  await last;
  await practice.run(repo);

  // `keepTip` above wrote it since this run cleared it, which the compiler cannot see.
  const tip = steps.kept as WaitingTip | undefined;
  if (tip && !record.open?.stale) {
    const head = tip.members.at(-1)?.member.commit ?? tip.onto;
    const onTip = tip.members.map(({ member }) => member);
    for (const member of onTip)
      if (!stands(member)) wrong.push(`the tip holds ${member.taskId}, whose approval ended`);
    if (tip.onto !== (record.open?.head ?? steps.main)) wrong.push("the tip stands elsewhere");
    equalsItsChanges(head, tip.onto, onTip, "the tip");
    const asked =
      record.open?.members.every(({ taskId, head: at }) => approved(taskId, at)) ?? true;
    for (const { taskId, head: at } of record.line) {
      if (!approved(taskId, at) || onTip.some((m) => m.taskId === taskId && m.head === at))
        continue;
      // One rebuilt on a change whose approval ended says so, and waits for it.
      const reading = record.checked?.entries.find((entry) => entry.taskId === taskId);
      const base = record.line.find((entry) => entry.taskId === reading?.ahead);
      if (reading?.state === "waiting-base" && base && !approved(base.taskId, base.head)) continue;
      const isTold =
        told.some((one) => one.taskId === taskId && one.head === at) ||
        // A batch whose own approval ended is combined again before anyone builds on it.
        !asked;
      if (!isTold) wrong.push(`${taskId} is lost: neither on the tip nor told`);
    }
  }
  // Its own checks still run and its approval stands: its clash was told without waiting for them.
  for (const change of running.values())
    if (
      runs(change) &&
      change.taskId === "task-late" &&
      !record.open?.stale &&
      record.line.some(({ taskId, head }) => taskId === "task-title" && approved(taskId, head)) &&
      !told.some(({ taskId, head }) => taskId === change.taskId && head === change.head)
    )
      wrong.push(`${change.taskId} clashes while its checks run and nobody was told`);
  const stale = (record.checked?.entries ?? [])
    .filter(({ taskId, head }) => !record.line.some((c) => c.taskId === taskId && c.head === head))
    .map(({ taskId }) => taskId);
  return { ...first, wrong, stale };
}

const ORDER_GAPS = [0, 1, 3];

/** Each two of `moves` that `PAIRED` names. */
function pairsOf(moves: readonly Move[]): [Move, Move][] {
  const paired = moves.filter((move) => PAIRED.has(JSON.stringify(move)));
  return paired.flatMap((move, i) =>
    paired.slice(i + 1).map((other): [Move, Move] => [move, other]),
  );
}

/** Every move alone, and each two of `PAIRED`, at every step: `check` answers what broke. */
async function everyOrder(
  moves: readonly Move[],
  count: number,
  check: (made: { move: Move; step: number }[]) => Promise<string | undefined>,
  /** The moves made two at a time, each at every step. */
  pairs: readonly (readonly [Move, Move])[] = pairsOf(moves),
  /** Moves made one after another from every step on, `ORDER_GAPS` steps apart. */
  orders: readonly (readonly Move[])[] = [],
) {
  const wrong: string[] = [];
  let cases = 0;
  const one = async (made: { move: Move; step: number }[]) => {
    cases += 1;
    const broke = await check(made);
    if (broke) wrong.push(broke);
  };
  for (const move of moves) for (let step = 0; step < count; step += 1) await one([{ move, step }]);
  for (const [move, other] of pairs)
    for (let step = 0; step < count; step += 1)
      for (let at = 0; at < count; at += 1)
        await one([
          { move, step },
          { move: other, step: at },
        ]);
  for (const order of orders)
    for (const gap of ORDER_GAPS)
      for (let step = 0; step < count; step += 1)
        await one(order.map((move, i) => ({ move, step: step + i * gap })));
  return { cases, wrong };
}

describe("the waiting batch's tip, whatever moves at any step of a run", () => {
  it("beside an open batch, holds what stands, loses no change and tells every clash nothing touched", async () => {
    const world = await project();
    const still = await practiced(world, true);
    expect(still).toMatchObject({
      told: CARRIES,
      wrong: [],
      kept: [
        "task-title fits",
        "task-legend rebuilding",
        "task-rows fits",
        "task-heading rebuilding",
      ],
    });
    const { cases, wrong } = await everyOrder(BESIDE_A_BATCH, still.steps, async (made) => {
      const one = await practiced(world, true, made);
      const moves = made.map(({ move }) => move);
      const ids = one.told.map(({ taskId }) => taskId);
      const missed = untouched(moves).filter((id) => !ids.includes(id));
      const lost = untouched(moves).filter((id) => !one.kept.includes(`${id} rebuilding`));
      return missed.length || lost.length || one.wrong.length || one.stale.length
        ? JSON.stringify({ made, missed, lost, ...one })
        : undefined;
    });
    expect(wrong).toEqual([]);
    expect({ steps: still.steps, cases }).toEqual({ steps: 16, cases: 4_064 });
  });

  it("before a batch forms and as one forms from it, holds what stands and loses no change", async () => {
    const world = await project();
    const still = await practiced(world, false);
    expect(still).toMatchObject({ wrong: [] });
    const { cases, wrong } = await everyOrder(BEFORE_A_BATCH, still.steps, async (made) => {
      const one = await practiced(world, false, made);
      return one.wrong.length || one.stale.length ? JSON.stringify({ made, ...one }) : undefined;
    });
    expect(wrong).toEqual([]);
    expect({ steps: still.steps, cases }).toEqual({ steps: 13, cases: 2_704 });
  });

  for (const [open, taskId] of [true, false].flatMap((o) => EARLY.map((id) => [o, id] as const)))
    it(`${open ? "beside an open batch" : "before a batch forms and as one forms"}, carries a change whose checks run nowhere before they pass and tells its clash at once, whatever moves ${taskId}`, async () => {
      const world = await project();
      const still = await practiced(world, open, [], true);
      expect(still).toMatchObject({ wrong: [] });
      expect(still.told.map(({ taskId }) => taskId)).toContain("task-late");
      const beside = open ? BATCH_MOVES.slice(1) : BATCH_MOVES;
      const ends = EARLY_ENDS.filter((move) => "taskId" in move && move.taskId === taskId);
      const moves = [...ends, ...TIP_MOVES, ...beside];
      const pairs = [
        ...ends.flatMap((move) =>
          [...TIP_MOVES, ...beside].map((other): [Move, Move] => [move, other]),
        ),
        [
          { kind: "checks pass", taskId },
          { kind: "unapproved", taskId },
        ] satisfies [Move, Move],
      ];
      const orders = ordersOf([
        { kind: "checks pass", taskId },
        { kind: "unapproved", taskId },
        { kind: "default branch moves" },
        { kind: open ? "batch merges" : "batch forms" },
      ]);
      const { cases, wrong } = await everyOrder(
        moves,
        still.steps,
        async (made) => {
          const one = await practiced(world, open, made, true);
          return one.wrong.length || one.stale.length
            ? JSON.stringify({ made, ...one })
            : undefined;
        },
        pairs,
        orders,
      );
      expect(wrong.slice(0, 5)).toEqual([]);
      expect({ steps: still.steps, cases }).toEqual(
        open
          ? { steps: 21, cases: taskId === "task-early" ? 8_736 : 10_962 }
          : { steps: 19, cases: taskId === "task-early" ? 8_398 : 10_583 },
      );
    });
});
