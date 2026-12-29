import { randomBytes } from "node:crypto";
import { setImmediate as nextTurn } from "node:timers/promises";
import {
  type BatchChange,
  type BatchMember,
  type BatchRecord,
  repairTrialOf,
} from "@shared/batches";
import type { RepoView } from "@shared/repos";
import { resolvedWorkBranch } from "@shared/workingBranch";
import { gitFailure } from "../workspace/git";
import type { BatchesOptions } from "./batches";
import { recordedVersions } from "./branchVersions";
import { clashPartner } from "./clashPartner";
import {
  BASE_REF,
  type Combined,
  type CombineInput,
  combine as combineChanges,
  deleteRef,
  fetchDefault,
  LEFT_OUT_WORDS,
  mergedBaseIn,
  PRACTICE_REF_PREFIX,
  pushRef,
  readable,
  versionsClash,
} from "./combine";
import { readingApprovals } from "./heldAnswers";
import {
  carried,
  declarationsOf,
  joinedSince,
  mainTold,
  mergedWith as mergedVersion,
  practiceTold,
  rebuildStands,
  rebuildTold,
  standing,
  toldPractice,
} from "./line";
import { freeOf, goesBehind, waitingOn, without } from "./lineBehind";
import { OwnEdits } from "./ownEdits";
import { tellStackMain } from "./rebuild";
import { trialStands } from "./repairSet";
import { forgetAhead } from "./sentAhead";
import {
  type PracticeReads,
  practiceBatchKey,
  type StackDisposition,
  stackPracticeKey,
  stackStands,
} from "./stackPractice";
import { stackRefsStand } from "./stackReplay";
import {
  keepTip,
  keptTip,
  membersOf,
  movedOnto,
  named,
  reworded,
  standingTip,
  TIP_HEAD_REF,
  type TipMember,
  triedKey,
  type Verdict,
  type WaitingTip,
} from "./tip";
import { combineKey } from "./turnOptions";
import { turnGitRead } from "./turns";
import { BATCH_WORDS } from "./words";

/** Where a try beside the batch's own combine keeps what it fetches (`CombineInput.scratch`). */
const PRACTICE_REFS = "refs/infinitary/practice/";
const PRACTICE_BASE_REF = `${PRACTICE_REFS}base`;

/**
 * How long a batch that forms before anything fits its tip tries the waiting changes itself: it
 * goes then with those that fit, so its start waits no longer for the rest.
 */
const FIRST_TRIES_MS = 30_000;

/**
 * `waiting-base`: practice skipped it because of another change it is built on, named by
 * `ahead`, which has not merged: held back while that change is out of line, waiting for it to
 * combine, or left out until it is brought onto that change's version in line; for a pull
 * request stacked on a branch no change in the line or the open batch has, `ahead` names the
 * open task whose branch that is.
 * `waiting-repair`: held back for an earlier rebuild, read only from a record an earlier version
 * of the app saved.
 * `clashes`: it clashes on a held batch's early run, where practice tells no rebuild until
 * that run's commit becomes the batch's version.
 * `clashes-change`: it clashes with the change `ahead` names, and no crewmate rebuilds it: none is
 * told yet, or none can be, as for an outside pull request.
 * `clashes-branch`: the same with the branch work goes into. `moved`: its pushed branch is no
 * longer at the approved version. `refused`: the batch cannot take it, for `reason`.
 */
const PRACTICE_LINE_STATES = [
  "fits",
  "rebuilding",
  "waiting-repair",
  "waiting-base",
  "clashes",
  "clashes-change",
  "clashes-branch",
  "moved",
  "refused",
] as const;
export type PracticeLineState = (typeof PRACTICE_LINE_STATES)[number];

export type BatchPracticeSnapshot = {
  /** The open batch head practiced against, or null when practiced against the default branch alone. */
  onto: string | null;
  /** Whether practice ran against a verified held batch snapshot (never mixing waiting work into it). */
  held: boolean;
  /** Present when practice ran onto a stale held batch's early run, whose commit `onto` names. */
  trial?: true;
  /** The branch work goes into, present only while an entry clashes with it. */
  branch?: string;
  entries: {
    taskId: string;
    head: string;
    state: PracticeLineState;
    ahead?: string;
    reason?: string;
  }[];
  /** The change whose try is under way, never saved. */
  trying?: { taskId: string; head: string };
};

type Entry = BatchPracticeSnapshot["entries"][number];

export type PracticeOwner = {
  options: Pick<
    BatchesOptions,
    | "stackReplay"
    | "combine"
    | "forgeFor"
    | "branchTask"
    | "checksRunning"
    | "live"
    | "merged"
    | "mergedBase"
    | "now"
    | "parentVersions"
    | "readApprovals"
    | "approvalsRead"
    | "rebuild"
    | "taskNote"
    | "unmergedBase"
  >;
  approved?: BatchesOptions["approved"];
  record: (repoId: string) => BatchRecord;
  save: (repoId: string, record: BatchRecord) => BatchRecord;
  stillAt: (repo: RepoView) => boolean;
  /** Tell a change's crewmate to rebuild on the open batch's version (`BatchRebuilds.tellRebuild`). */
  tellOpen: (
    repoId: string,
    change: BatchChange,
    reason: string,
    /** `early`: the change's own checks still run, so it is not in line yet. */
    told: { early?: true },
  ) => void;
  /** Notify listeners when a project's waiting-line practice reading changed. */
  onPracticed?: (repoId: string) => void;
  /** Every waiting change was tried and `tip` holds those that fit: once for each tip. */
  fitted?: (repo: RepoView, tip: WaitingTip) => void;
  /** A ref among `BatchRecord.practiced` that stays though no told rebuild names it. */
  kept?: (repo: RepoView) => string | undefined;
  /**
   * One short turn at a project's record, in line with its passes and writes; absent, nothing
   * else writes it. No git and no host is read inside one.
   */
  turn?: <T>(repoId: string, work: () => Promise<T>) => Promise<T>;
};

/** What one look at the record says the tip is to hold and stand on. */
type Plan = {
  repo: RepoView;
  record: BatchRecord;
  open: NonNullable<BatchRecord["open"]> | undefined;
  /** The early run of a stale held batch, on which nothing is told (`earlyRunOf`). */
  trial: ReturnType<typeof earlyRunOf>;
  /** The changes the tip stands on: the early run's, or the open batch's. */
  onMembers: readonly BatchMember[];
  /** Whether each of those is approved now: none is offered to a crewmate otherwise. */
  onApproved: boolean;
  /** What the tip stands on, as one string (`practiceBatchKey`). */
  target: string;
  /** What a stacked change's answer was read from (`BatchPractice.key`). */
  stackKey: string;
  /** Every change the next batches could take, approved or not. */
  coming: readonly BatchChange[];
  /** The approved ones, in the order a batch takes them, less each that waits for another. */
  line: readonly BatchChange[];
  waiting: ReadonlyMap<string, { change: BatchChange; key: string }>;
  /** Approved changes whose own checks still run: tried on the tip, never put on it. */
  early: ReadonlyMap<string, { change: BatchChange; key: string }>;
  heldBack: BatchPracticeSnapshot["entries"];
  closed: (taskId: string) => boolean;
};

/** What git said of the plan's target, read again only once the target or the run is new. */
type Ground = {
  target: string;
  defaultBranch: string;
  main: string;
  onto: string;
  /** Whether each branch a stacked change stands on is still where the record has it. */
  refsCurrent: boolean;
  /** The batches formed from the tip when it was read: a forming reads the branch anew. */
  formed: number;
};

type State = {
  /** The clone the tip's commits are in. */
  path: string;
  tip?: WaitingTip;
  /** Moves whenever a change leaves the tip, so what was tried on it is tried again. */
  epoch: number;
  verdicts: Map<string, Verdict>;
  /**
   * What the last try of each change whose checks still run said, and the tip it was tried on: one
   * that fits is not on the tip, so whatever joins it later may still clash.
   */
  early: Map<string, { verdict: Verdict; tip: WaitingTip }>;
  /** What no change's own key names: the branch's version, the regenerate setting, the refs. */
  setting?: string;
  /** The tip as this clone last kept it (`keepTip`). */
  kept?: WaitingTip;
  /** How many times a batch formed from the tip. */
  formed: number;
};

/**
 * The waiting batch's tip (docs/forge.md, "The waiting batch's tip"): the open batch's version
 * or the default branch with each approved waiting change that fits on top, each as its own
 * commit. A change is tried once, on the tip as it is, by the batch's own combine, and git runs
 * outside the project's turn: the tip takes it in a short one that reads its approval again.
 * One that clashes has its crewmate told once to rebuild it (docs/forge.md, "A change rebuilt
 * while it waits"): on the default branch for a clash with it alone while no batch is open, on
 * the open batch's version while the tip holds nothing more, and otherwise on the tip, which the
 * app publishes for it under a ref that is no branch (`PRACTICE_REF_PREFIX`), and deletes
 * once no told rebuild names it. A batch forms from the tip (`form`). An approved change whose own
 * checks still run is tried and told the same way (`tryEarly`), and is kept here alone, never in
 * the record's line: so no tip, batch or version told to another change can carry it.
 */
export class BatchPractice {
  private readonly states = new Map<string, State>();
  private readonly runs = new Map<
    string,
    { repo: RepoView; again: boolean; done: Promise<void> }
  >();

  private readonly stacks = new Map<
    string,
    { key: string; outcomes: Map<string, StackDisposition> }
  >();

  private readonly snapshots = new Map<string, BatchPracticeSnapshot>();

  /** Each project's changes to try while their own checks run, by task. */
  private readonly early = new Map<string, Map<string, BatchChange>>();

  snapshot(repoId: string, record: BatchRecord): BatchPracticeSnapshot | undefined {
    const kept = this.snapshots.get(repoId);
    return kept && practicedOn(record, kept) ? kept : undefined;
  }

  private key(repo: RepoView, record: BatchRecord): string {
    return JSON.stringify([
      repo.path,
      repo.origin,
      earlyRunOf(record)?.head ?? null,
      this.reading(() => stackPracticeKey(record, this.reads(repo))),
    ]);
  }

  /** Each version's answer while one reading shares them (`reading`). */
  private answered: Map<string, boolean> | undefined;

  /**
   * One synchronous reading of a project's approvals: several keys may read every waiting change,
   * and each version's merge question is asked once for them all. Nothing may write inside it, and
   * the next reading asks again.
   */
  private reading<T>(read: () => T): T {
    if (this.answered) return read();
    this.answered = new Map();
    try {
      return readingApprovals(this.host.options, read);
    } finally {
      this.answered = undefined;
    }
  }

  private approved(repo: RepoView, taskId: string, head: string): boolean {
    const asked = `${taskId} ${head}`;
    const answer =
      this.answered?.get(asked) ??
      (!this.host.approved || this.host.approved(taskId, head, repo) === true);
    this.answered?.set(asked, answer);
    return answer;
  }

  private stacksStand(repo: RepoView, members: readonly BatchMember[]): boolean {
    return this.reading(() =>
      stackStands(
        {
          approved: (taskId, head) => this.approved(repo, taskId, head),
          stackReplay: this.host.options.stackReplay,
        },
        repo,
        members,
      ),
    );
  }

  private reads(repo: RepoView): PracticeReads {
    return {
      replay: (child, parent) => this.host.options.stackReplay?.(repo, child, parent),
      approved: (c) => this.approved(repo, c.taskId, c.head),
      merged: (taskId) => this.host.options.merged?.(taskId),
    };
  }

  private stack(repo: RepoView, key: string, child: string) {
    const prior = this.stacks.get(repo.id);
    return prior?.key === key ? prior.outcomes.get(child) : undefined;
  }

  constructor(private readonly host: PracticeOwner) {}

  private readonly stackProbes = new Map<string, string>();

  /** The idle sweep reads a decision, never Git. Only a new input schedules an unresolved practice. */
  stackDisposition(
    repo: RepoView,
    taskId: string,
    childHead: string,
    parentId: string,
    parentHead: string,
    serialize: (job: () => Promise<void>) => Promise<void>,
  ): StackDisposition {
    if (!this.host.options.stackReplay || !this.host.approved) return "recover";
    const record = this.host.record(repo.id);
    const entries = [...(record.open?.members ?? []), ...record.line];
    const child = entries.find((c) => c.taskId === taskId && c.head === childHead);
    if (
      !child?.admission?.parent ||
      child.after !== parentId ||
      declarationsOf(record, child).length > 0 ||
      child.onBatch ||
      child.fork ||
      child.heldBase
    )
      return "recover";
    const parent = entries.find((c) => c.taskId === parentId && c.head === parentHead);
    if (!parent) return "wait";
    if (!this.host.options.stackReplay(repo, child, parent)) return "recover";
    // From here an answer reads the line's approvals all at once. This caller cannot wait for a
    // start's read ahead of them, and asks again at its next look.
    if (this.host.options.approvalsRead?.()) return "wait";
    if (
      !record.open?.stale &&
      record.open?.members.some(
        (c) => c.taskId === taskId && c.head === childHead && c.appliedParent === parentHead,
      ) &&
      this.stacksStand(repo, record.open.members)
    )
      return "carry";
    if (
      record.open?.stale ||
      (record.open?.hold &&
        (record.open.hold.head !== record.open.head ||
          !record.open.members.every((m) => this.host.approved?.(m.taskId, m.head, repo) === true)))
    )
      return "wait";
    const key = this.key(repo, record);
    const outcome = this.stack(repo, key, taskId);
    if (outcome) return outcome;
    if (this.stackProbes.get(repo.id) === `checked:${key}`) return "recover";
    if (this.stackProbes.get(repo.id) !== key) {
      this.stackProbes.set(repo.id, key);
      void serialize(async () => {
        if (this.key(repo, this.host.record(repo.id)) === key) await this.run(repo);
      })
        .then(() => {
          if (this.stackProbes.get(repo.id) === key)
            this.stackProbes.set(repo.id, `checked:${key}`);
        })
        .catch((caught: unknown) =>
          console.warn("[batches] checking a stack:", gitFailure(caught)),
        );
    }
    return "wait";
  }

  /** The parent landed separately: practice and assembly share the durable one-tell for this child version. */
  tellStackMain(
    repo: RepoView,
    change: BatchChange,
    reason: string,
    target: { branch: string; head: string },
    early = false,
  ): void {
    if (this.host.stillAt(repo) && this.host.approved?.(change.taskId, change.head, repo) === true)
      tellStackMain(this.host, repo.id, this.host.record(repo.id), change, reason, target, early);
  }

  /**
   * Bring a project's tip up to its line and tell each clash. One runs at a time: asked again
   * meanwhile, it looks once more before it ends, and both asks end with it.
   */
  run(repo: RepoView): Promise<void> {
    const running = this.runs.get(repo.id);
    if (running) {
      running.repo = repo;
      running.again = true;
      return running.done;
    }
    const run = { repo, again: false, done: Promise.resolve() };
    this.runs.set(repo.id, run);
    run.done = (async () => {
      try {
        do {
          run.again = false;
          await this.bringUp(run.repo);
        } while (run.again);
      } finally {
        this.runs.delete(repo.id);
        this.triesEnded(repo.id);
      }
    })();
    return run.done;
  }

  /**
   * Try an approved change on the tip while its own checks run. In memory alone: a start runs
   * every kept merge again, which asks this again.
   */
  tryEarly(repo: RepoView, change: BatchChange): Promise<void> {
    const changes = this.early.get(repo.id) ?? new Map<string, BatchChange>();
    this.early.set(repo.id, changes.set(change.taskId, change));
    return this.run(repo);
  }

  /** A change that went in line, or whose task closed, is tried there or nowhere. */
  endEarly(repoId: string, { taskId, head }: Pick<BatchChange, "taskId" | "head">): void {
    const changes = this.early.get(repoId);
    if (changes?.get(taskId)?.head !== head) return;
    changes.delete(taskId);
    this.states.get(repoId)?.early.delete(taskId);
  }

  /** The end of the run under way for a project, or now with none. */
  settled(repoId: string): Promise<void> {
    return this.runs.get(repoId)?.done ?? Promise.resolve();
  }

  private turn<T>(repo: RepoView, work: () => T): Promise<T> {
    const run = async () => work();
    return this.host.turn ? this.host.turn(repo.id, run) : run();
  }

  private state(repo: RepoView): State {
    const known = this.states.get(repo.id);
    if (known?.path === repo.path) return known;
    const state: State = {
      path: repo.path,
      epoch: 0,
      verdicts: new Map(),
      early: new Map(),
      formed: 0,
    };
    this.states.set(repo.id, state);
    return state;
  }

  private merged = (taskId: string): string | undefined => this.host.options.merged?.(taskId);

  /**
   * What the record asks of the tip now, with every approval read in one go; undefined while
   * nothing can be tried: a stale batch waits to be combined again, except on its early run's
   * commit, and a held one is stood on only while each change it holds is approved, for the next
   * batch and never for its repair (the pinned choice).
   */
  private plan(repo: RepoView): Plan | undefined {
    const record = this.host.record(repo.id);
    const open = record.open?.members.length ? record.open : undefined;
    const trial = earlyRunOf(record);
    if (!this.host.options.rebuild || (open?.stale && !trial)) return undefined;
    if (open?.hold && open.hold.head !== open.head) return undefined;
    const closed = (taskId: string) =>
      open?.members.some((m) => m.taskId === taskId) || !this.host.options.live(taskId);
    // Without a declared fix, which is never tried here, whichever batch takes it.
    const coming = carried({ ...record, open: undefined }, "none", closed).filter(
      (change) => declarationsOf(record, change).length === 0,
    );
    return this.reading(() => {
      const approved = (change: BatchChange) =>
        this.approved(repo, change.taskId, change.head) === true;
      const onApproved = open?.members.every(approved) ?? true;
      if (open?.hold && !onApproved) return undefined;
      // A change whose approval does not stand now, such as one being read again, is tried by
      // nobody and holds up only what waits for it.
      const line = without(coming, (change) => !approved(change), closed);
      return {
        repo,
        record,
        open,
        trial,
        onMembers: trial?.members ?? open?.members ?? [],
        onApproved,
        target: practiceBatchKey(record),
        stackKey: this.key(repo, record),
        coming,
        line,
        waiting: new Map(
          line.map((change) => [
            change.taskId,
            { change, key: triedKey(record, change, this.merged) },
          ]),
        ),
        early: new Map(
          this.earlyOf(repo, record, line, closed).map((change) => [
            change.taskId,
            { change, key: triedKey(record, change, this.merged) },
          ]),
        ),
        heldBack: standing(record, closed).practice(line),
        closed,
      };
    });
  }

  /**
   * The changes tried while their checks run: each approved now, with those checks still running at
   * its version. One in line or in the open batch is read there, and a held batch's fix by the batch.
   */
  private earlyOf(
    repo: RepoView,
    record: BatchRecord,
    line: readonly BatchChange[],
    closed: (taskId: string) => boolean,
  ): BatchChange[] {
    const changes = [...(this.early.get(repo.id)?.values() ?? [])];
    for (const change of changes)
      if (!this.host.options.live(change.taskId)) this.endEarly(repo.id, change);
    // An older version still in line is read there only while its own approval stands.
    const inLine = ({ taskId, head }: BatchChange) =>
      [...line, ...record.line.filter((entry) => entry.head === head)].some(
        (entry) => entry.taskId === taskId,
      );
    return changes.filter(
      (change) =>
        !closed(change.taskId) &&
        !inLine(change) &&
        declarationsOf(record, change).length === 0 &&
        this.host.options.checksRunning?.(change.taskId, change.head) === true &&
        this.approved(repo, change.taskId, change.head),
    );
  }

  /** One run: a try, a tell or a step of the tip at a time, until nothing is owed. */
  private async bringUp(repo: RepoView): Promise<void> {
    await this.deleteUnnamed(repo);
    const edits = new Map<boolean, OwnEdits>();
    const ownEdits = ({ record }: Plan) => {
      const regenerates = record.regenerated !== undefined;
      const own = edits.get(regenerates) ?? new OwnEdits(repo.path, regenerates);
      edits.set(regenerates, own);
      return own;
    };
    // Not told in this run, though owed: the next run asks again.
    const later = new Set<string>();
    let ground: Ground | undefined;
    let worked = false;
    // Each reading of the whole line gets a turn of the event loop of its own, here and below.
    await nextTurn();
    let plan = this.plan(repo);
    for (;;) {
      if (!plan || !this.host.stillAt(repo)) return;
      if (plan.line.length === 0) {
        this.empty(repo, plan);
        if (plan.early.size === 0) return;
      }
      const formed = this.state(repo).formed;
      if (ground?.target !== plan.target || ground.formed !== formed)
        ground = await this.ground(repo, plan, formed);
      if (!ground) return;
      const state = await this.stand(repo, plan, ground);
      if (!state) {
        plan = this.plan(repo);
        continue;
      }
      const tip = state.tip as WaitingTip;
      const next = plan.line.find((change) => this.untried(state, plan as Plan, ground, change));
      if (next) {
        worked = true;
        plan = await this.try(repo, plan, ground, state, tip, next, ownEdits(plan));
      } else {
        const owes = (change: BatchChange, verdict: Verdict | undefined) =>
          verdict?.left?.clash &&
          !verdict.answered &&
          !later.has(change.taskId) &&
          !this.keepsPlace(plan as Plan, verdict.left);
        const changes = [...plan.early.values()].map(({ change }) => change);
        // The line first: whether an early change fits is read on the tip the line leaves.
        const early = changes.find((change) =>
          this.untriedEarly(state, plan as Plan, ground, change),
        );
        const owed = plan.trial
          ? undefined
          : (plan.line.find((change) => owes(change, state.verdicts.get(change.taskId))) ??
            changes.find((change) =>
              owes(change, this.earlyVerdict(state, plan as Plan, ground, change)),
            ));
        if (owed) {
          worked = true;
          const told = await this.answer(repo, plan, ground, state, tip, owed, ownEdits(plan));
          if (told === "later") later.add(owed.taskId);
        } else if (early) await this.tryOneEarly(repo, plan, ground, state, tip, early);
        else if (plan.line.length === 0) return;
        else if (await this.finish(repo, plan, ground, state, worked)) return;
        await nextTurn();
        plan = this.plan(repo);
      }
    }
  }

  /** Nothing approved waits: what is held back is all there is to show. */
  private empty(repo: RepoView, plan: Plan): void {
    const heldStacks = this.waitingStacks(plan);
    if (heldStacks.size && !plan.trial)
      this.stacks.set(repo.id, { key: plan.stackKey, outcomes: heldStacks });
    if (plan.heldBack.length) this.keep(repo.id, snapshotOf(plan, plan.heldBack));
    else if (this.snapshots.delete(repo.id)) this.host.onPracticed?.(repo.id);
  }

  /** A stacked change waiting for one that is not approved has nothing to recover from. */
  private waitingStacks(plan: Plan): Map<string, StackDisposition> {
    return new Map(
      plan.coming
        .filter((change) => change.admission?.parent && !plan.waiting.has(change.taskId))
        .map((change) => [change.taskId, "wait"]),
    );
  }

  /** Undefined when this clone misses the open batch's version: nothing to stand on. */
  private async ground(repo: RepoView, plan: Plan, formed: number): Promise<Ground | undefined> {
    const forge = this.host.options.forgeFor(repo);
    const defaultBranch = await resolvedWorkBranch(repo.workingBranch, () => forge.defaultBranch());
    const main = await fetchDefault({
      repoDir: repo.path,
      defaultBranch,
      ref: PRACTICE_BASE_REF,
      ...(repo.origin ? { remote: repo.origin } : {}),
    });
    const onto = plan.trial?.head ?? plan.open?.head ?? main;
    if (!(await readable(repo.path, onto))) return undefined;
    // A force-push outside the app changes no task row; a pass reads it here, not the idle sweep.
    const refs = [...(plan.open?.members ?? []), ...plan.line];
    const lastStack = refs.findLastIndex(
      (c) =>
        c.admission?.parent &&
        refs.some((p) => p.taskId === c.after && p.head !== c.admission?.base),
    );
    const refsCurrent =
      lastStack < 0 ||
      (await stackRefsStand(repo.path, repo.origin ?? "origin", refs.slice(0, lastStack + 1)));
    return { target: plan.target, defaultBranch, main, onto, refsCurrent, formed };
  }

  /**
   * The project's state with its tip standing on `ground` and holding only what still stands.
   * Undefined when the tip moved while git was asked: a batch forms from it in the project's own
   * turn, beside a run outside one, and what the later of the two wrote is what stands.
   */
  private async stand(repo: RepoView, plan: Plan, ground: Ground): Promise<State | undefined> {
    const state = this.state(repo);
    const at = this.host.options.now();
    const { tip: read, formed } = state;
    const tip = read ?? (await keptTip(repo.path));
    const known = tip && (await movedOnto(repo.path, tip, ground.onto, at));
    const moved = known?.tip ?? { onto: ground.onto, members: [] };
    const stood = await standingTip(
      repo.path,
      moved,
      plan.waiting,
      (members) =>
        ground.refsCurrent &&
        !!this.host.approved &&
        this.stacksStand(repo, [...plan.onMembers, ...members]),
      at,
    );
    const next = await reworded(repo.path, stood, plan.waiting, at);
    if (state.tip !== read || state.formed !== formed) return undefined;
    const setting = JSON.stringify([ground.refsCurrent, plan.record.regenerated !== undefined]);
    if (!known || known.changed || stood !== moved || state.setting !== setting) state.epoch += 1;
    state.setting = setting;
    state.tip = next;
    if (!read) state.kept = tip;
    return state;
  }

  /** What a verdict on `change` rests on beside the change itself (`Verdict.on`). */
  private restsOn(
    state: State,
    plan: Plan,
    ground: Ground,
    change: BatchChange,
    clash: boolean,
  ): string {
    if (clash) return String(state.epoch);
    const owners = [...(plan.open?.members ?? []), ...plan.record.line];
    const parent = goesBehind(change, owners);
    const on = parent && state.tip?.members.find(({ member }) => member.taskId === parent);
    const base = change.after && owners.find((entry) => entry.taskId === change.after);
    return JSON.stringify([
      ...[state.epoch, ground.onto, ground.main, on ? on.member.head : null],
      change.admission?.parent && base
        ? this.host.options.stackReplay?.(plan.repo, change, base)
        : null,
    ]);
  }

  /** Whether `change` is owed a try on the tip as it is. */
  private untried(
    state: State,
    plan: Plan,
    ground: Ground | undefined,
    change: BatchChange,
  ): boolean {
    if (!ground || state.tip?.members.some(({ member }) => member.taskId === change.taskId))
      return false;
    if (!change.admission?.parent && this.toldStands(state, plan, change)) return false;
    return !this.verdictOf(state, plan, ground, change);
  }

  /** Whether `change`, whose checks still run, is owed a try on the tip as it is. */
  private untriedEarly(
    state: State,
    plan: Plan,
    ground: Ground | undefined,
    change: BatchChange,
  ): boolean {
    if (!change.admission?.parent && this.toldStands(state, plan, change)) return false;
    return !this.earlyVerdict(state, plan, ground, change);
  }

  private earlyVerdict(
    state: State,
    plan: Plan,
    ground: Ground | undefined,
    change: BatchChange,
  ): Verdict | undefined {
    const tried = state.early.get(change.taskId);
    if (!ground || !tried || tried.verdict.key !== plan.early.get(change.taskId)?.key)
      return undefined;
    const clash = tried.verdict.left?.clash === true;
    if (!clash && tried.tip !== state.tip) return undefined;
    return tried.verdict.on === this.restsOn(state, plan, ground, change, clash)
      ? tried.verdict
      : undefined;
  }

  private verdictOf(
    state: State,
    plan: Plan,
    ground: Ground,
    change: BatchChange,
  ): Verdict | undefined {
    const verdict = state.verdicts.get(change.taskId);
    if (!verdict || verdict.key !== plan.waiting.get(change.taskId)?.key) return undefined;
    const on = this.restsOn(state, plan, ground, change, verdict.left?.clash === true);
    return verdict.on === on ? verdict : undefined;
  }

  /**
   * Whether the crewmate of `change` was told at this version and what it was told still stands:
   * it is tried again only at a new version, or once the change it clashes with leaves. One told
   * to come up to date with the default branch clashes with no change, so that branch moving is
   * what may answer it.
   */
  private toldStands(state: State, plan: Plan, change: BatchChange): boolean {
    const { record } = plan;
    if (rebuildStands(record, change)) return true;
    if (mainTold(record, change)) return false;
    return (
      rebuildTold(record, change) || practiceTold(record, change, this.stillComing(state, plan))
    );
  }

  /**
   * The changes a told rebuild may still find ahead of it: each on the tip, and each other that
   * waits for its approval or its try rather than for a rebuild of its own.
   */
  private stillComing(state: State, plan: Plan): BatchChange[] {
    const on = new Set(state.tip?.members.map(({ member }) => member.taskId));
    return plan.coming.filter(
      (change) =>
        on.has(change.taskId) ||
        (!state.verdicts.get(change.taskId)?.left?.clash &&
          !plan.record.rebuilds?.some(
            (told) => told.taskId === change.taskId && told.head === change.head,
          )),
    );
  }

  /**
   * A stacked change and a part built on another's version keep their own place until what they
   * build on merged: then each is a change of its own (INF-6854).
   */
  private keepsPlace(plan: Plan, left: Combined["leftOut"][number]): boolean {
    const { change } = left;
    if (left.stackFrom) return false;
    return change.after
      ? !this.baseMerged(plan, change.after)
      : change.base !== undefined && !left.stackLanded;
  }

  private baseMerged(plan: Plan, taskId: string): boolean {
    return (
      !plan.open?.members.some((member) => member.taskId === taskId) &&
      this.merged(taskId) !== undefined
    );
  }

  private combineInput(
    repo: RepoView,
    plan: Plan,
    ground: Ground,
  ): Omit<CombineInput, "changes" | "tip"> {
    const { options } = this.host;
    const { record, open } = plan;
    const mergedWith = (taskId: string) =>
      open?.members.find((member) => member.taskId === taskId)?.head ??
      mergedVersion(record, taskId, options.merged);
    return {
      repoDir: repo.path,
      defaultBranch: ground.defaultBranch,
      ...(repo.origin ? { remote: repo.origin } : {}),
      priorMembers: plan.onMembers,
      defaultTip: ground.main,
      stackReplay: (child, parent) => options.stackReplay?.(repo, child, parent),
      at: options.now(),
      onto: ground.onto,
      ...(record.ways ? { mergeCommits: record.ways.merge } : {}),
      ...(record.regenerated !== undefined ? { regenerates: true } : {}),
      keep: TIP_HEAD_REF,
      scratch: PRACTICE_REFS,
      merged: mergedWith,
      versions: recordedVersions(record),
      ...(options.unmergedBase ? { unmergedBase: options.unmergedBase } : {}),
      ...(options.mergedBase ? { mergedBase: options.mergedBase } : {}),
      ...(options.parentVersions ? { parentVersions: options.parentVersions } : {}),
      mergedWith,
    };
  }

  /**
   * One change tried on the tip outside the project's turn, and its answer taken in one: only
   * while the change and every one on the tip stand as they were tried, on the same tip. Anything
   * else leaves the answer unread, and the next step tries on what is there then. Answers the
   * plan read in that turn.
   */
  private async try(
    repo: RepoView,
    plan: Plan,
    ground: Ground,
    state: State,
    tip: WaitingTip,
    change: BatchChange,
    edits: OwnEdits,
  ): Promise<Plan | undefined> {
    const key = plan.waiting.get(change.taskId)?.key as string;
    this.show(repo, plan, ground, state, change);
    const result = await (this.host.options.combine ?? combineChanges)({
      ...this.combineInput(repo, plan, ground),
      tip: membersOf(tip),
      changes: [change],
    });
    const left = result.leftOut[0];
    const clash = left ? await this.clashWith(repo, plan, ground, tip, left, edits) : {};
    await nextTurn();
    return this.turn(repo, () => {
      const now = this.stands(repo, plan, state, tip, [change]);
      if (!now?.stands) return now?.plan;
      const joined = result.members[tip.members.length];
      if (joined) {
        state.tip = { onto: tip.onto, members: [...tip.members, { key, member: joined }] };
        state.verdicts.delete(change.taskId);
      } else {
        state.verdicts.set(change.taskId, {
          key,
          on: this.restsOn(state, now.plan, ground, change, left?.clash === true),
          ...(left ? { left } : {}),
          ...clash,
        });
        if (left?.stackMain && !plan.trial)
          this.tellStackMain(repo, change, left.reason, left.stackMain);
      }
      // Telling its crewmate writes the record, which says the change is being rebuilt.
      const told = { ...now.plan, record: this.host.record(repo.id) };
      this.saveShown(repo, this.show(repo, told, ground, state));
      return told;
    });
  }

  /**
   * What a change left out for a clash clashes with, where the combine named no change ahead of
   * it: the open batch's changes all stand beneath the one it was tried on, so the combine says
   * the same of a clash with one of them as of one with the branch.
   */
  private async clashWith(
    repo: RepoView,
    plan: Plan,
    ground: Ground,
    tip: WaitingTip,
    left: Combined["leftOut"][number],
    edits: OwnEdits,
  ): Promise<Pick<Verdict, "partner" | "clashesBranch">> {
    const outside = left.change.fork !== undefined && left.reason === LEFT_OUT_WORDS.conflict;
    if (left.ahead || left.holdsVersion || (plan.trial ? !outside : !left.clash && !outside))
      return {};
    const from = await this.ownFrom(repo, left);
    const chain = [...plan.onMembers, ...membersOf(tip)];
    const partner = await this.partnerIn(repo, plan, ground, left, from, chain, edits);
    if (partner) return { partner: partner.taskId };
    const regenerates = plan.record.regenerated !== undefined;
    return (await versionsClash(repo.path, ground.main, left.change.head, from, regenerates))
      ? { clashesBranch: true }
      : {};
  }

  /** Tried as the combine carries it: a part whose base merged, as its own difference from it. */
  private async ownFrom(
    repo: RepoView,
    { change, stackFrom }: Combined["leftOut"][number],
  ): Promise<string | undefined> {
    return (
      stackFrom ??
      (change.after
        ? await mergedBaseIn(repo.path, change.head, this.merged(change.after))
        : undefined)
    );
  }

  private partnerIn(
    repo: RepoView,
    plan: Plan,
    ground: Ground,
    left: Combined["leftOut"][number],
    from: string | undefined,
    chain: readonly BatchMember[],
    edits: OwnEdits,
  ): Promise<BatchMember | undefined> {
    // The combine marks a change built on a version no pass offered it.
    const { head, onBatch } = left.change;
    return clashPartner({
      repoDir: repo.path,
      head,
      from,
      carried: left.stackFrom ?? onBatch?.head ?? from,
      holds: onBatch?.members ?? [],
      chain,
      root: (plan.trial ?? plan.open)?.base ?? ground.main,
      main: ground.main,
      regenerates: plan.record.regenerated !== undefined,
      edits,
    });
  }

  /**
   * One change whose checks still run, tried as `try` does one in line. What it says is kept
   * beside the tip, which it never joins: its own checks passing put it in line, where it is tried
   * again.
   */
  private async tryOneEarly(
    repo: RepoView,
    plan: Plan,
    ground: Ground,
    state: State,
    tip: WaitingTip,
    change: BatchChange,
  ): Promise<void> {
    const key = plan.early.get(change.taskId)?.key as string;
    const { leftOut } = await (this.host.options.combine ?? combineChanges)({
      ...this.combineInput(repo, plan, ground),
      tip: membersOf(tip),
      changes: [change],
    });
    const tried = leftOut[0];
    await nextTurn();
    await this.turn(repo, () => {
      const now = this.stands(repo, plan, state, tip, [change]);
      if (!now?.stands) return;
      const { coming, line, closed } = now.plan;
      // As the line holds back a change behind one whose approval does not stand (`without`): a
      // clash over that one's work says nothing. What it was rebuilt on is read by the combine.
      const waits =
        tried &&
        waitingOn(
          tried.change,
          coming,
          new Set(line.map(({ taskId }) => taskId)),
          closed,
          new Map(coming.map(({ taskId, head }) => [taskId, head])),
        );
      const left = waits === undefined ? tried : undefined;
      const on = this.restsOn(state, now.plan, ground, change, left?.clash === true);
      state.early.set(change.taskId, { verdict: { key, on, ...(left ? { left } : {}) }, tip });
      if (left?.stackMain && !plan.trial)
        this.tellStackMain(repo, change, left.reason, left.stackMain, true);
    });
  }

  /**
   * The record read again before anything is written: whether the batch, the tip, each change on
   * it and each of `changes` stand as `plan` had them, a change tried while its checks run only
   * while they still do. Undefined once nothing can be tried.
   */
  private stands(
    repo: RepoView,
    plan: Plan,
    state: State,
    tip: WaitingTip,
    changes: readonly BatchChange[],
  ): { plan: Plan; stands: boolean } | undefined {
    if (!this.host.stillAt(repo)) return undefined;
    return this.reading(() => {
      const now = this.plan(repo);
      if (!now) return undefined;
      const same = ({ taskId }: Pick<BatchChange, "taskId">) =>
        now.waiting.get(taskId)?.key === plan.waiting.get(taskId)?.key &&
        now.early.get(taskId)?.key === plan.early.get(taskId)?.key;
      return {
        plan: now,
        stands:
          now.target === plan.target &&
          state.tip === tip &&
          changes.every(same) &&
          tip.members.every(({ member }) => same(member)) &&
          this.stacksStand(repo, [...now.onMembers, ...membersOf(tip)]),
      };
    });
  }

  /**
   * Have a clashing change's crewmate told to rebuild it on the tip as it is. `later` when the
   * record moved meanwhile, so this run's next look, or the next run, decides again.
   */
  private async answer(
    repo: RepoView,
    plan: Plan,
    ground: Ground,
    state: State,
    tip: WaitingTip,
    change: BatchChange,
    edits: OwnEdits,
  ): Promise<"done" | "later"> {
    const early = plan.early.has(change.taskId);
    const tried = state.early.get(change.taskId);
    const verdict = (early ? tried?.verdict : state.verdicts.get(change.taskId)) as Verdict;
    const left = verdict.left as Combined["leftOut"][number];
    const { open, record } = plan;
    const settle = (answered: Verdict["answered"]) => {
      if (early) {
        if (tried && state.early.get(change.taskId) === tried)
          state.early.set(change.taskId, { ...tried, verdict: { ...verdict, answered } });
        return "done" as const;
      }
      if (state.verdicts.get(change.taskId) === verdict)
        state.verdicts.set(change.taskId, { ...verdict, answered });
      this.show(repo, plan, ground, state);
      return "done" as const;
    };
    if (
      rebuildTold(record, change) ||
      rebuildStands(record, change) ||
      practiceTold(record, change, this.stillComing(state, plan))
    )
      return settle("told");
    const regenerates = record.regenerated !== undefined;
    const from = await this.ownFrom(repo, left);
    const { onBatch } = left.change;
    // The version told is a commit of the tip, so it carries the changes up to the first that
    // would wait for this one.
    const free = freeOf(plan.line, change, plan.closed);
    const on = membersOf(tip);
    const bound = on.findIndex((m) => !free.some((one) => one.taskId === m.taskId));
    const fitting = bound < 0 ? on : on.slice(0, bound);
    const mainClash =
      !left.stackFrom &&
      !open &&
      !onBatch &&
      (await versionsClash(repo.path, ground.main, change.head, from, regenerates));
    const chain = [...plan.onMembers, ...fitting];
    const partner =
      fitting.find((member) => member.taskId === left.ahead) ??
      chain.find((member) => member.taskId === verdict.partner) ??
      (await this.partnerIn(repo, plan, ground, left, from, chain, edits));
    // A change that clashes with the default branch and with no change that fits, with no batch to
    // build on, is brought up to date with that branch: it needs no version carrying others.
    const mainOnly = mainClash && !partner;
    const ahead = mainOnly ? [] : fitting;
    const carries = [...(open?.members ?? []), ...ahead];
    const members = carries.map(({ taskId, head }) => ({ taskId, head }));
    const target = ahead.at(-1)?.commit ?? ground.onto;
    const reason = this.reasonFor(plan, left, { mainOnly, ahead, partner, target });
    const stands = () => {
      const now = this.stands(repo, plan, state, tip, [change]);
      return now?.stands === true && now.plan.onApproved;
    };
    if (open && !open.hold && target === open.head) {
      await nextTurn();
      return this.turn(repo, () => {
        if (!stands()) return "later";
        this.host.tellOpen(
          repo.id,
          change,
          left.holdsVersion ? left.reason : LEFT_OUT_WORDS.clashesBatch,
          early ? { early } : {},
        );
        return settle("told");
      });
    }
    let branch = ground.defaultBranch;
    if (members.length) {
      branch = `${PRACTICE_REF_PREFIX}${randomBytes(4).toString("hex")}`;
      await nextTurn();
      // Kept to delete before the push, so a push that never comes back is still deleted.
      const named = await this.turn(repo, () => {
        if (!stands()) return false;
        const latest = this.host.record(repo.id);
        const practiced = [...(latest.practiced ?? []), branch];
        this.host.save(repo.id, { ...latest, practiced });
        return true;
      });
      if (!named) return "later";
      const pushed = await pushRef({
        repoDir: repo.path,
        ref: branch,
        head: target,
        ...(repo.origin ? { remote: repo.origin } : {}),
      }).then(
        () => true,
        () => false,
      );
      // A host that refuses such a ref tells nothing: the change is left out as the batch forms.
      if (!pushed) return settle("unpublished");
    }
    await nextTurn();
    return this.turn(repo, () => {
      if (!stands()) return "later";
      const settles = partner ? { settles: [partner.taskId] } : {};
      const told = toldPractice(
        this.host.record(repo.id),
        change,
        { on: target, branch, members, ...settles },
        this.host.options.now(),
      );
      this.host.save(repo.id, told.record);
      settle("told");
      this.host.options.taskNote(
        change.taskId,
        early
          ? BATCH_WORDS.rebuildEarly(reason, target)
          : members.length
            ? BATCH_WORDS.rebuildWaiting(reason, target)
            : BATCH_WORDS.rebuildMain(reason, target),
      );
      this.host.options.rebuild?.({
        change,
        reason,
        told: told.told,
        ...(early ? { early: true as const } : {}),
        ...(open ? { open } : {}),
        carries: carries.map(({ taskId, title }) => ({ taskId, title })),
      });
      return "done";
    });
  }

  /** Why the crewmate rebuilds, naming the change it clashes with where the version told adds it. */
  private reasonFor(
    plan: Plan,
    left: Combined["leftOut"][number],
    told: {
      mainOnly: boolean;
      ahead: readonly BatchMember[];
      partner: BatchMember | undefined;
      target: string;
    },
  ): string {
    const { ahead, partner } = told;
    if (left.holdsVersion) return left.reason;
    if (told.mainOnly) return LEFT_OUT_WORDS.conflict;
    if (partner && ahead.includes(partner)) return LEFT_OUT_WORDS.aheadInLine(partner.title);
    // A rebuilt version's own reason names no change and asks for a rebuild on the batch's
    // version as it is now: told onto any other version, a crewmate that follows it leaves out
    // the changes ahead (INF-10344). What it no longer combines with is beneath them.
    if (left.change.onBatch && told.target !== plan.open?.head)
      return plan.open ? LEFT_OUT_WORDS.clashesBatch : LEFT_OUT_WORDS.conflict;
    return left.reason;
  }

  /** Where one waiting change stands, as the panel reads it; undefined until it is known. */
  private entryOf(
    plan: Plan,
    ground: Ground,
    state: State,
    change: BatchChange,
  ): Entry | undefined {
    const { taskId, head } = change;
    if (state.tip?.members.some(({ member }) => member.taskId === taskId))
      return { taskId, head, state: "fits" };
    const verdict = this.verdictOf(state, plan, ground, change);
    const left = verdict?.left;
    const owners = [...(plan.open?.members ?? []), ...plan.record.line];
    const waits = (ahead: string | undefined) =>
      ahead === undefined || this.baseMerged(plan, ahead)
        ? undefined
        : { taskId, head, state: "waiting-base" as const, ahead };
    if (verdict && !left)
      return change.after
        ? { taskId, head, state: "waiting-base", ahead: change.after }
        : undefined;
    const clashing = left?.ahead ?? verdict?.partner;
    const ahead = clashing ? { ahead: clashing } : {};
    if (left) {
      if (left.reason === LEFT_OUT_WORDS.moved) return { taskId, head, state: "moved" };
      const rebuilding =
        verdict?.answered === "told" ||
        mainTold(plan.record, change) ||
        this.toldStands(state, plan, change);
      const stuck = (): Entry => {
        if (rebuilding) return { taskId, head, state: "rebuilding", ...ahead };
        if (clashing) return { taskId, head, state: "clashes-change", ahead: clashing };
        if (verdict?.clashesBranch) return { taskId, head, state: "clashes-branch" };
        return { taskId, head, state: "refused", reason: left.reason };
      };
      // A stacked change waits for the change whose branch that is, or, with no such change in the
      // line or the open batch, for the open task whose branch it is, such as one not approved yet.
      if (left.stacked)
        return (
          waits(
            goesBehind(change, owners) ??
              (change.base === undefined
                ? undefined
                : this.host.options.branchTask?.(plan.repo, change.base)),
          ) ?? stuck()
        );
      if (left.behind || (left.clash && this.keepsPlace(plan, left)))
        return waits(goesBehind(change, owners)) ?? stuck();
      if (left.clash && plan.trial && !rebuilding)
        return { taskId, head, state: "clashes", ...ahead };
      return stuck();
    }
    if (this.toldStands(state, plan, change)) {
      const told = plan.record.rebuilds?.find((entry) => entry.taskId === taskId);
      const settled = told?.settles?.[0];
      return { taskId, head, state: "rebuilding", ...(settled ? { ahead: settled } : {}) };
    }
    return undefined;
  }

  private show(
    repo: RepoView,
    plan: Plan,
    ground: Ground,
    state: State,
    trying?: BatchChange,
  ): BatchPracticeSnapshot {
    const known = this.snapshots.get(repo.id) ?? plan.record.checked;
    const entries: Entry[] = [
      ...plan.heldBack,
      ...plan.line.flatMap((change): Entry[] => {
        const entry = this.entryOf(plan, ground, state, change);
        if (entry) return [entry];
        // While the tip is built again, a change keeps its last answer until its own next try.
        if (state.verdicts.has(change.taskId) && this.verdictOf(state, plan, ground, change))
          return [];
        return (known?.entries ?? []).flatMap((last) => {
          // A newer version of the app may have saved a state this one does not know.
          const state = PRACTICE_LINE_STATES.find((each) => each === last.state);
          // A clash on an early run says nothing once the line goes on another version.
          if (state === "clashes" && !plan.trial) return [];
          return state && last.taskId === change.taskId && last.head === change.head
            ? [{ ...last, state }]
            : [];
        });
      }),
    ];
    const shown = {
      ...snapshotOf(plan, entries),
      ...(entries.some((entry) => entry.state === "clashes-branch")
        ? { branch: ground.defaultBranch }
        : {}),
    };
    this.keep(
      repo.id,
      trying ? { ...shown, trying: { taskId: trying.taskId, head: trying.head } } : shown,
    );
    return shown;
  }

  /** A run that stopped at a try, such as one git failed, leaves no change reading as tried. */
  private triesEnded(repoId: string): void {
    const kept = this.snapshots.get(repoId);
    if (!kept?.trying) return;
    const { trying: _ended, ...rest } = kept;
    this.keep(repoId, rest);
  }

  /**
   * Kept after each try, not once all are done: the batch the tip stands on may form, merge or
   * the app may close meanwhile, and the panel then reads these until each change's next try.
   */
  private saveShown(repo: RepoView, shown: BatchPracticeSnapshot, always = false): void {
    const record = this.host.record(repo.id);
    const { at: _at, ...last } = record.checked ?? { at: 0 };
    if (always || JSON.stringify(last) !== JSON.stringify(shown))
      this.host.save(repo.id, {
        ...record,
        checked: { at: this.host.options.now(), ...shown },
      });
  }

  /** Nothing is owed: keep what was read, unless the record moved meanwhile. Whether it ended. */
  private async finish(
    repo: RepoView,
    plan: Plan,
    ground: Ground,
    state: State,
    worked: boolean,
  ): Promise<boolean> {
    const tip = state.tip as WaitingTip;
    await nextTurn();
    const ended = await this.turn(repo, () => {
      const now = this.stands(repo, plan, state, tip, plan.line);
      if (!now) return true;
      if (!now.stands || now.plan.line.length !== plan.line.length) return false;
      this.saveShown(repo, this.show(repo, now.plan, ground, state), worked);
      // A stack's disposition waits while the batch is stale; an early run decides nothing.
      if (!now.plan.trial)
        this.stacks.set(repo.id, {
          key: now.plan.stackKey,
          outcomes: this.outcomes(now.plan, ground, state),
        });
      return true;
    });
    for (const taskId of state.verdicts.keys())
      if (!plan.record.line.some((change) => change.taskId === taskId))
        state.verdicts.delete(taskId);
    if (ended && state.kept !== tip && state.tip === tip) {
      await keepTip(repo.path, tip);
      state.kept = tip;
      if (tip.members.length) this.host.fitted?.(repo, tip);
    }
    return ended;
  }

  private outcomes(plan: Plan, ground: Ground, state: State): Map<string, StackDisposition> {
    const outcomes = this.waitingStacks(plan);
    for (const { taskId, admission } of plan.line) {
      if (!admission?.parent) continue;
      const on = state.tip?.members.find(({ member }) => member.taskId === taskId)?.member;
      const verdict = state.verdicts.get(taskId);
      const disposition = (): StackDisposition => {
        if (on) return on.appliedParent ? "carry" : "recover";
        if (verdict && !verdict.left) return ground.refsCurrent ? "wait" : "recover";
        // The rebuild owner alone can supply a usable target for an intervening clash.
        if (verdict?.left?.stackFrom) return verdict.answered === "told" ? "rebuild" : "wait";
        return "recover";
      };
      outcomes.set(taskId, disposition());
    }
    return outcomes;
  }

  /**
   * The next batch, formed from the tip inside the project's turn: the changes the tip holds,
   * each approved now, on the default branch as `input` reads it, with none tried again. One not
   * tried yet waits for the next batch, so a start waits for no try; only while the tip holds
   * nothing are the waiting changes tried here, for `FIRST_TRIES_MS`, or no batch would start. A
   * change found clashing is left out as it was read, and one refused for another reason is read
   * again and left out with it. Undefined when nothing approved waits. A pass that starts over
   * for a change that joined the line meanwhile goes on with the batch formed here.
   */
  form(
    repo: RepoView,
    input: Omit<CombineInput, "changes" | "at">,
    changes: readonly BatchChange[],
    at: number,
  ): Promise<Combined | undefined> {
    return turnGitRead(
      () => this.formNow(repo, input, changes, at),
      () => {
        // The whole line, since the tip can hold a change `changes` leaves waiting.
        const record = this.host.record(repo.id);
        const late = joinedSince(record, at);
        const line = record.line.filter((change) => !late.includes(change));
        const versions = line.map(({ taskId, head }) => [taskId, head]);
        return `form:${JSON.stringify(versions)}:${combineKey({ ...input, changes, at })}`;
      },
    );
  }

  private async formNow(
    repo: RepoView,
    input: Omit<CombineInput, "changes" | "at">,
    changes: readonly BatchChange[],
    at: number,
  ): Promise<Combined | undefined> {
    const started = this.host.options.now();
    const plan = this.plan(repo);
    if (!plan?.line.length) return undefined;
    const state = this.state(repo);
    const kept = state.tip ?? (await keptTip(repo.path));
    const from = kept && (await this.formFrom(repo, plan, input).catch(unreadTip));
    const on = from ? from.tip.members : [];
    const known: Combined["leftOut"] = [];
    const owed: BatchChange[] = [];
    const untried = new Set<string>();
    for (const change of changes) {
      const { taskId } = change;
      if (!plan.waiting.has(taskId)) continue;
      if (on.some(({ member }) => member.taskId === taskId)) continue;
      const left = from && this.verdictOf(state, plan, from.ground, change)?.left;
      if (left?.clash) {
        known.push({ ...left, change });
        continue;
      }
      // One its last try left out for another reason, such as a branch that moved or that adds
      // nothing, is read again here, since each batch gives the next a new base to read it on, and
      // the batch says why it stays out. One behind a change not tried yet waits with it.
      const last = state.verdicts.get(taskId);
      const refused =
        last?.key === plan.waiting.get(taskId)?.key && !!last?.left && !last.left.clash;
      const parent = goesBehind(change, plan.record.line);
      if (on.length && (!refused || (parent !== undefined && untried.has(parent))))
        untried.add(taskId);
      else owed.push(change);
    }
    const result = await (this.host.options.combine ?? combineChanges)({
      ...input,
      ...(from
        ? {
            onto: from.ground.onto,
            defaultTip: from.ground.main,
            tip: named(from.tip, plan.waiting),
          }
        : {}),
      changes: owed,
      at,
      enough: (fitting) => fitting > 0 && this.host.options.now() - started >= FIRST_TRIES_MS,
    });
    state.formed += 1;
    state.tip = {
      onto: result.base,
      members: result.members.map(
        (member): TipMember => ({
          key: plan.waiting.get(member.taskId)?.key as string,
          member,
        }),
      ),
    };
    return { ...result, leftOut: [...known, ...result.leftOut] };
  }

  /** The tip on the default branch as it is now, for a batch to form from. */
  private async formFrom(
    repo: RepoView,
    plan: Plan,
    input: Pick<CombineInput, "defaultBranch" | "remote">,
  ): Promise<{ ground: Ground; tip: WaitingTip }> {
    const main = await fetchDefault({
      repoDir: repo.path,
      defaultBranch: input.defaultBranch,
      ref: BASE_REF,
      ...(input.remote ? { remote: input.remote } : {}),
    });
    const ground: Ground = {
      target: plan.target,
      defaultBranch: input.defaultBranch,
      main,
      onto: main,
      refsCurrent: true,
      formed: this.state(repo).formed,
    };
    // A run beside this turn only moves the tip between its own turns, by dropping what left.
    let state = await this.stand(repo, plan, ground);
    while (!state) state = await this.stand(repo, plan, ground);
    return { ground, tip: state.tip as WaitingTip };
  }

  private keep(repoId: string, next: BatchPracticeSnapshot): void {
    if (JSON.stringify(this.snapshots.get(repoId)) === JSON.stringify(next)) return;
    this.snapshots.set(repoId, next);
    this.host.onPracticed?.(repoId);
  }

  /** Delete each published practice version no told rebuild names any more, less one kept in use. */
  private async deleteUnnamed(repo: RepoView): Promise<void> {
    const record = this.host.record(repo.id);
    const named = new Set([
      ...(record.rebuilds ?? []).map((told) => told.branch),
      this.host.kept?.(repo),
    ]);
    const unnamed = (record.practiced ?? []).filter((ref) => !named.has(ref));
    if (unnamed.length === 0) return;
    const remote = repo.origin ? { remote: repo.origin } : {};
    const deleted: string[] = [];
    for (const ref of unnamed)
      await forgetAhead(repo.path, ref)
        .then(() => deleteRef({ repoDir: repo.path, ref, ...remote }))
        .then(
          () => deleted.push(ref),
          // The host cannot be reached now: the next pass tries again.
          () => {},
        );
    if (deleted.length === 0) return;
    await this.turn(repo, () => {
      const now = this.host.record(repo.id);
      const practiced = (now.practiced ?? []).filter((branch) => !deleted.includes(branch));
      const { practiced: _practiced, ...rest } = now;
      this.host.save(repo.id, practiced.length ? { ...rest, practiced } : rest);
    });
  }
}

/** A tip git cannot read costs a batch its head start, never its forming. */
function unreadTip(caught: unknown): undefined {
  console.warn("[batches] forming from the waiting batch's tip:", gitFailure(caught));
}

/**
 * The early run a stale held batch stands on (`trialStands`): the commit practice counts the
 * waiting line against until `promoted` makes it the batch's version.
 */
function earlyRunOf(record: BatchRecord) {
  return record.open?.stale && trialStands(record) ? repairTrialOf(record) : undefined;
}

/** Whether a practice's reading was made on what the line would be combined onto now. */
export function practicedOn(
  record: BatchRecord,
  kept: Pick<BatchPracticeSnapshot, "onto" | "held" | "trial">,
): boolean {
  const open = record.open?.members.length ? record.open : undefined;
  const trial = earlyRunOf(record);
  if (open?.stale && !trial) return false;
  return (
    (trial?.head ?? open?.head ?? null) === kept.onto &&
    Boolean(trial) === Boolean(kept.trial) &&
    (trial !== undefined || Boolean(open?.hold) === kept.held)
  );
}

function snapshotOf(
  { open, trial }: Pick<Plan, "open" | "trial">,
  entries: BatchPracticeSnapshot["entries"],
): BatchPracticeSnapshot {
  return trial
    ? { onto: trial.head, held: false, trial: true, entries }
    : { onto: open?.head ?? null, held: Boolean(open?.hold), entries };
}
