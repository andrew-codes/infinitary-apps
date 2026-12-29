import { BATCH_BRANCH_PREFIX } from "@shared/batches";
import { checkSnapshotSummary, noCheckRan } from "@shared/checkSnapshot";
import { awaitingWorkflows, type HostWorkflow, mayStillRegister } from "../../awaitedWorkflows";
import {
  allowanceResetOf,
  checkTimes,
  type ForgeChange,
  type ForgeCheck,
  type ForgeCheckState,
  ForgeError,
  isSignInForgeFailure,
  isTransientForgeFailure,
} from "../../forge";
import { type BranchCheckRules, readBranchCheckRules } from "./branchRules";

export type CheckRunJson = {
  id?: number;
  name: string;
  status: string;
  conclusion: string | null;
  check_suite?: { id: number } | null;
  app?: { slug?: string };
  pull_requests?: { number: number }[];
  started_at?: string | null;
  completed_at?: string | null;
};

type ActionsJob = {
  id: number;
  name: string;
  run_id: number;
  run_attempt: number;
  status: string;
  conclusion: string | null;
  runner_id?: number | null;
  runner_name?: string | null;
  steps?: unknown[];
};

/** A job GitHub cancelled before a runner took it: no runner and no steps. */
function neverStarted(job: ActionsJob) {
  return (
    job.status === "completed" &&
    job.conclusion === "cancelled" &&
    !job.runner_id &&
    !job.runner_name &&
    job.steps?.length === 0
  );
}

export type StatusJson = {
  id?: number;
  context: string;
  state: string;
  description?: string | null;
  target_url?: string | null;
  created_at?: string;
  updated_at?: string;
};

/** The workflow run a check suite belongs to, as far as superseding needs it. */
export type SuiteRunJson = {
  id?: number;
  name?: string;
  check_suite_id: number;
  workflow_id: number;
  event: string;
  run_number: number;
  run_attempt?: number;
  conclusion?: string | null;
  path?: string;
  status: string;
  created_at?: string | null;
  run_started_at?: string | null;
  updated_at?: string | null;
  head_branch?: string | null;
  head_repository?: RunRepository | null;
  pull_requests?: (Pick<BranchRequest, "number"> & Partial<Pick<BranchRequest, "head">>)[];
};

/** The events whose runs are a change's own checks: a push to its branch, or its pull request. */
const CANCELLED_EVENTS = new Set(["push", "pull_request", "pull_request_target"]);

// i18n-exempt: generic GitHub Actions same-attempt allocation-recovery protocol
const ALLOCATION_RECOVERY_MARKER = "[infinitary-recovery]";
// i18n-exempt: generic GitHub Actions same-attempt allocation-recovery annotation format
const ALLOCATION_RECOVERY_NOTICE =
  /^infinitary-recovered:\s*([0-9]+->[0-9]+(?:\s*,\s*[0-9]+->[0-9]+)*)$/;
// i18n-exempt: matches GitHub's own annotation for an unplaced hosted runner, never drawn
const HOSTED_RUNNER_NOT_ACQUIRED = "The job was not acquired by Runner of type hosted";

// i18n-exempt: matches GitHub's own annotation for a check its concurrency group cancelled, never drawn
const REPLACED_BY_NEWER_RUN = "Canceling since a higher priority waiting request for ";

/**
 * How long after a cancel GitHub's own word that a newer run replaced the check
 * keeps it pending while no newer run is listed. A held batch
 * read a replaced check as cancelled for about two and a half minutes (INF-17475).
 * The bound is needed because the newer run can belong to another version or event, which never
 * decides this check: past it the check counts as cancelled.
 */
export const REPLACED_RUN_WAIT_MS = 10 * 60_000;

type RunRepository = { id?: number; full_name?: string };

type BranchRequest = {
  number: number;
  head: { ref: string; sha?: string; repo?: RunRepository | null };
  state?: string;
  merged_at?: string | null;
};

/** The events whose runs are a pull request's own checks (INF-1891). */
const REQUEST_EVENTS = new Set(["pull_request", "pull_request_target"]);

function repositoryMatch(
  run: RunRepository | null | undefined,
  request: RunRepository | null | undefined,
) {
  if (run?.id !== undefined && request?.id !== undefined) return run.id === request.id;
  if (run?.full_name && request?.full_name)
    return run.full_name.toLowerCase() === request.full_name.toLowerCase();
  return undefined;
}

/** A version's checks, statuses and workflow runs as the three REST reads list them, already read. */
export type VersionFacts = {
  checkRuns: CheckRunJson[];
  statuses: StatusJson[];
  workflows: SuiteRunJson[];
};

type CheckReads = {
  place: string;
  repoPath: string;
  source: string;
  read: (path: string) => Promise<unknown>;
  pages: <T>(
    path: string,
    itemsOf: (page: unknown) => T[],
  ) => Promise<{ items: T[]; complete: boolean }>;
  /** When the app first read a pull request at a version, this reading included; absent, no run is waited for. */
  firstRead?: (version: string, now: number) => Promise<number>;
};

export class GitHubChecks {
  constructor(private readonly options: CheckReads) {}

  /** `known` stands in for the version's three REST lists; every other read is still made. */
  async read(change: ForgeChange, movedPast?: string, known?: VersionFacts) {
    const head = movedPast ?? change.headSha;
    const sha = encodeURIComponent(head);
    // A batch's own pull request waits by its batch's record instead (`Batches.follow`).
    const firstRead =
      change.number !== undefined && !change.branch.startsWith(BATCH_BRANCH_PREFIX)
        ? await this.options.firstRead?.(`${change.number} ${head}`, Date.now())
        : undefined;
    const runs = known
      ? { items: known.checkRuns, complete: true }
      : await this.options.pages<CheckRunJson>(
          `${this.options.repoPath}/commits/${sha}/check-runs`,
          (page) => (page as { check_runs?: CheckRunJson[] }).check_runs ?? [],
        );
    const statuses = known
      ? { items: known.statuses, complete: true }
      : await this.options.pages<StatusJson>(
          `${this.options.repoPath}/commits/${sha}/status`,
          (page) => (page as { statuses?: StatusJson[] }).statuses ?? [],
        );
    // Waiting jobs can have no check yet. Read the workflow runs once for
    // both that gap and the checks a later run decides. Preserve a refused side list's
    // reason with the partial facts; existing sign-in/transient boundaries stay intact.
    let workflowRuns: { total_count?: number; workflow_runs?: SuiteRunJson[] } | null = null;
    let problem: string | undefined;
    // i18n-exempt: served to the crew in a check reading, as the reasons below are
    const unattributed = `${this.options.place} did not identify the pull request for some workflow runs.`;
    let scoped: SuiteRunJson[] = [];
    try {
      workflowRuns = known
        ? { workflow_runs: known.workflows }
        : ((await this.options.read(
            `${this.options.repoPath}/actions/runs?head_sha=${sha}&per_page=100`,
          )) as { total_count?: number; workflow_runs?: SuiteRunJson[] });
      const ownership = await this.scopeWorkflows(change, head, workflowRuns.workflow_runs ?? []);
      scoped = ownership.runs;
      if (ownership.ambiguous) problem = unattributed;
    } catch (caught) {
      // F25: a passing network error is not a lasting refusal, with or without cancellations.
      if (
        isSignInForgeFailure(caught) ||
        isTransientForgeFailure(caught) ||
        allowanceResetOf(caught) !== undefined
      )
        throw caught;
      const why = caught instanceof Error ? caught.message : String(caught);
      // i18n-exempt: the forge gateway diagnostic retained verbatim for tool reads
      problem =
        caught instanceof ForgeError && caught.failure === "permission"
          ? `${this.options.place} refused access to the remaining checks. ${why}`
          : `${this.options.place} could not provide all check runs: ${why}`;
    }
    const workflows = workflowRuns?.workflow_runs ?? [];
    const listedSuites = new Set(workflows.map((run) => run.check_suite_id));
    const scopedSuites = new Set(scoped.map((run) => run.check_suite_id));
    const jobs = runs.items.filter((job) => {
      if (job.check_suite && listedSuites.has(job.check_suite.id))
        return scopedSuites.has(job.check_suite.id);
      if (change.number === undefined) return true;
      if (job.pull_requests?.length)
        return job.pull_requests.some((pull) => pull.number === change.number);
      if (job.app?.slug !== "github-actions") return true;
      problem ??= unattributed;
      return false;
    });
    const recovered =
      change.branch.startsWith(BATCH_BRANCH_PREFIX) && change.number !== undefined
        ? await this.readAllocationRecovery(jobs, scoped)
        : new Map<number, ForgeCheckState>();
    let rules: Promise<BranchCheckRules> | undefined;
    const rulesOf = (base: string) => {
      rules ??= readBranchCheckRules(this.options.repoPath, base, this.options.pages);
      return rules;
    };
    let required: Promise<string[] | undefined> | undefined;
    const requiredNames = () => {
      required ??= this.requiredNames(change, rulesOf);
      return required;
    };
    const read: ForgeCheck[] = [
      ...(await this.withoutSupersededRuns(jobs, scoped, recovered, requiredNames)),
      ...inPostedOrder(statuses.items).map((status) => {
        const state = STATUS_STATES[status.state] ?? ("pending" as const);
        // A status starts when it was first posted; a settled one finished at its last change.
        return {
          name: status.context,
          state,
          ...checkTimes(status.created_at, state === "pending" ? null : status.updated_at),
          ...(status.description ? { detail: status.description } : {}),
          ...(status.target_url ? { link: status.target_url } : {}),
        };
      }),
    ];
    read.push(...jobless(scoped, runs.items));
    if (change.number !== undefined && change.base)
      read.push(
        ...(await this.unreported(
          change.number,
          change.base,
          await requiredNames(),
          await rulesOf(change.base),
          [...runs.items.map((run) => run.name), ...statuses.items.map((status) => status.context)],
        )),
      );
    for (const run of scoped) {
      // A later run that passed decides an unfinished one, as it sets aside a
      // job that never started: GitHub can leave a run it created during an
      // outage queued with no job for good, refusing to cancel or delete it
      // (INF-16066). Only a pass stands behind the drop: a later run cancelled
      // before any job holds no check that would hold the version in its place.
      if (run.status !== "completed" && !laterRuns(run, scoped).some(passed)) {
        read.push({
          name: `${run.name ?? "workflow"} (run ${run.run_number})`,
          state: "pending",
          summary: true,
          run: run.id,
          workflow: run.workflow_id,
          ...(run.name ? { workflowName: run.name } : {}),
          event: run.event,
          ...(QUEUED_RUN.has(run.status)
            ? queuedSince(run.run_started_at ?? run.created_at)
            : checkTimes(run.run_started_at, null)),
        });
      }
    }
    const complete =
      !problem &&
      runs.complete &&
      statuses.complete &&
      workflowRuns !== null &&
      (workflowRuns.total_count ?? workflows.length) <= workflows.length;
    return {
      items:
        firstRead !== undefined && complete
          ? await this.withAwaitedRuns(read, scoped, head, firstRead)
          : read,
      ...(problem ? { problem } : {}),
      complete,
    };
  }

  /**
   * The reading of a pull request version nothing holds but runs GitHub may
   * not have created yet (docs/forge.md, "A test run not created yet"): while
   * the version is young, each workflow the newest other `pull_request`
   * version ran and this one has no run of reads as pending. The other
   * version is asked for only then, so a reading already waiting or failed
   * costs no read more. An empty reading is left empty, since it is pending
   * by itself and only a declaration ends it. One where a required check has
   * not reported gets the rows too: that check alone arms no watch, and the
   * rows keep one standing until the run is there.
   */
  private async withAwaitedRuns(
    items: ForgeCheck[],
    scoped: SuiteRunJson[],
    head: string,
    firstRead: number,
  ): Promise<ForgeCheck[]> {
    if (!mayStillRegister(firstRead, Date.now())) return items;
    const reported = items.filter((item) => item.expected !== true);
    const passes =
      checkSnapshotSummary({ headSha: head, items: reported, absenceDeclared: false }).overall ===
      "green";
    if (!passes && !(reported.length < items.length && noCheckRan(reported))) return items;
    const recent = await this.known<{ workflow_runs?: (SuiteRunJson & { head_sha?: string })[] }>(
      "actions/runs?event=pull_request&per_page=30",
    );
    const others = (recent?.workflow_runs ?? []).filter((run) => run.head_sha !== head);
    const usual = others
      .filter((run) => run.head_sha === others[0]?.head_sha)
      // A run that ended before any job leaves no row, yet it was created.
      .filter(
        (run) =>
          !scoped.some((own) => own.workflow_id === run.workflow_id && own.event === run.event),
      )
      .map(
        (run): HostWorkflow => ({
          workflow: run.workflow_id,
          event: run.event,
          name: run.name ?? "workflow",
        }),
      );
    return awaitingWorkflows(items, usual, firstRead, Date.now());
  }

  /**
   * What the base branch's rules wait for that has not reported at this
   * version (#1939), each held without a watch (`ForgeCheck.expected`): a
   * check a `required_status_checks` rule or the branch's own protection
   * names (`required`, or the rule sets alone where GitHub does not say what
   * the branch protects) with no check run or status of that name, and a tool
   * a `code_scanning` rule waits on with no check run of its name while GitHub
   * reads the pull request blocked, since a passing scan leaves its check and a
   * scan's merge protection shows only in that state. GitHub's page shows the
   * first as expected and waiting for its status, as when Actions is off and
   * its workflow never runs.
   */
  private async unreported(
    number: number,
    base: string,
    required: string[] | undefined,
    rules: BranchCheckRules,
    reported: string[],
  ) {
    const seen = new Set(reported);
    const held: ForgeCheck[] = [];
    for (const context of required ?? rules.required)
      if (!seen.has(context)) {
        seen.add(context);
        held.push({
          name: context,
          state: "neutral",
          manual: true,
          expected: true,
          // i18n-exempt: served to the crew in a check reading
          detail: `A rule on ${base} requires this check, and no check run or status of this name has reported at this version.`,
        });
      }
    const scans = rules.codeScanning.filter((tool) => !seen.has(tool));
    if (scans.length === 0) return held;
    const pull = (await this.options.read(`${this.options.repoPath}/pulls/${number}`)) as {
      mergeable_state?: string;
    } | null;
    if (pull?.mergeable_state !== "blocked") return held;
    for (const tool of scans)
      held.push({
        name: tool,
        state: "neutral",
        manual: true,
        expected: true,
        // i18n-exempt: served to the crew in a check reading
        detail: `A code scanning rule on ${base} waits for ${tool}'s results, ${this.options.place} reads the pull request blocked, and no check run of this name has reported at this version.`,
      });
    return held;
  }

  /**
   * Cancel the workflow runs still queued or running at the closed change's version on its own
   * branch of its own repository, which a push to it or its pull request started, through
   * `cancel`, which settles quietly for a run GitHub says finished meanwhile. The branch, not the
   * pull request link, decides: GitHub lists a run's pull requests only while they are open.
   * Every run is tried before a refusal throws.
   */
  async cancel(change: ForgeChange, cancel: (run: number) => Promise<void>): Promise<void> {
    const listed = (await this.options.read(
      `${this.options.repoPath}/actions/runs?head_sha=${encodeURIComponent(change.headSha)}&per_page=100`,
    )) as { workflow_runs?: SuiteRunJson[] } | null;
    const source = this.options.source.toLowerCase();
    const runs = (listed?.workflow_runs ?? []).filter(
      (run) =>
        CANCELLED_EVENTS.has(run.event) &&
        run.head_branch === change.branch &&
        (!run.head_repository?.full_name || run.head_repository.full_name.toLowerCase() === source),
    );
    const refused: string[] = [];
    for (const run of runs) {
      if (run.status === "completed" || run.id === undefined) continue;
      try {
        await cancel(run.id);
      } catch (caught) {
        if (isSignInForgeFailure(caught)) throw caught;
        refused.push(caught instanceof Error ? caught.message : String(caught));
      }
    }
    if (refused.length)
      throw new ForgeError(
        "refused",
        // i18n-exempt: the host's own refusal, kept beside the Activity line that names it
        `${this.options.place} did not cancel ${refused.length} of the runs: ${refused.join("; ")}`,
      );
  }

  /**
   * A pull request's checks are the runs GitHub started for it (INF-1891, the
   * captain: "for merge we only care about the PR checks"): a `pull_request`
   * or `pull_request_target` run of this request, never a run a person or a
   * tool started on the branch by hand, or a schedule. A batch's branch is one
   * the app itself pushed, so the run its push started counts as much as its
   * request's (docs/forge.md, "Batches of your own"). A branch's own checks,
   * read with no number, keep every run at its version but a closed, unmerged
   * pull request's (`withoutClosedRequests`). GitHub can omit the PR links
   * even for same-repository Actions runs.
   */
  private async scopeWorkflows(change: ForgeChange, head: string, runs: SuiteRunJson[]) {
    if (change.number === undefined)
      return { runs: await this.withoutClosedRequests(head, runs), ambiguous: false };
    const { source } = this.options;
    const sameSource = (repo: string | undefined) => repo?.toLowerCase() === source.toLowerCase();
    const [owner] = source.split("/");
    const batch = change.branch.startsWith(BATCH_BRANCH_PREFIX);
    const matched: SuiteRunJson[] = [];
    const unlinked: SuiteRunJson[] = [];
    let ambiguous = false;
    for (const run of runs) {
      if (run.event === "push" && batch) {
        if (
          run.head_branch === change.branch &&
          (!run.head_repository || sameSource(run.head_repository.full_name))
        )
          matched.push(run);
        continue;
      }
      if (run.event !== "pull_request" && run.event !== "pull_request_target") continue;
      const linked = run.pull_requests ?? [];
      if (linked.length && !linked.some((pull) => pull.number === change.number)) continue;
      const runSource = run.head_repository?.full_name;
      if (
        (run.head_branch && run.head_branch !== change.branch) ||
        (runSource && !sameSource(runSource))
      )
        continue;
      if (linked.length === 1) {
        matched.push(run);
        continue;
      }
      if (run.head_branch !== change.branch || !sameSource(runSource)) {
        ambiguous = true;
        continue;
      }
      if (!linked.length) {
        unlinked.push(run);
        continue;
      }
      // GitHub links requests by SHA or branch, so some links name a different source.
      const candidates = linked.filter(
        ({ head }) =>
          (!head?.ref || head.ref === change.branch) &&
          repositoryMatch(run.head_repository, head?.repo) !== false,
      );
      if (
        candidates.length === 1 &&
        candidates[0]?.number === change.number &&
        candidates[0].head?.ref === change.branch &&
        repositoryMatch(run.head_repository, candidates[0].head.repo) === true
      )
        matched.push(run);
      else ambiguous = true;
    }
    if (unlinked.length) {
      const branch = encodeURIComponent(`${owner}:${change.branch}`);
      const requests = (await this.options.read(
        `${this.options.repoPath}/pulls?head=${branch}&state=all&per_page=100`,
      )) as BranchRequest[];
      // Include closed requests at this commit: a source branch can target two bases.
      const candidates = requests.filter(
        (pull) =>
          (pull.head.sha === undefined || pull.head.sha === head) &&
          pull.head.ref === change.branch &&
          (!pull.head.repo?.full_name || sameSource(pull.head.repo.full_name)),
      );
      if (
        requests.length < 100 &&
        candidates.length === 1 &&
        candidates[0]?.number === change.number &&
        candidates[0].head.sha === head &&
        sameSource(candidates[0].head.repo?.full_name)
      )
        matched.push(...unlinked);
      else ambiguous = true;
    }
    return { runs: matched, ambiguous };
  }

  /**
   * A branch's own checks leave out the runs a pull request closed without a
   * merge started at this version (INF-11140): a crewmate's mistaken pull
   * request, once closed, must not hold its batched branch red after the
   * branch's own push run passed. GitHub links a run only to its open pull
   * requests, so a request run with no link is looked up by its source
   * branch, and drops only when every request from that source at this
   * version reads closed with no merge. An open or merged one, none at this
   * version, or a list GitHub refuses or cuts short keeps the run as read; a
   * passing hiccup or a refused sign-in fails the reading instead.
   */
  private async withoutClosedRequests(head: string, runs: SuiteRunJson[]) {
    const [owner] = this.options.source.split("/");
    const sourceOf = (run: SuiteRunJson) =>
      `${run.head_repository?.full_name?.split("/")[0] ?? owner}:${run.head_branch}`;
    const unlinked = runs.filter(
      (run) => REQUEST_EVENTS.has(run.event) && run.head_branch && !run.pull_requests?.length,
    );
    const requests = new Map<string, BranchRequest[] | undefined>();
    for (const source of new Set(unlinked.map(sourceOf)))
      requests.set(source, await this.requestsFrom(source));
    const closed = new Set(
      unlinked.filter((run) => {
        const atHead = (requests.get(sourceOf(run)) ?? []).filter(
          (pull) =>
            pull.head.ref === run.head_branch &&
            pull.head.sha === head &&
            repositoryMatch(run.head_repository, pull.head.repo) !== false,
        );
        return (
          atHead.length > 0 &&
          atHead.every((pull) => pull.state === "closed" && pull.merged_at === null)
        );
      }),
    );
    return closed.size ? runs.filter((run) => !closed.has(run)) : runs;
  }

  /** Every pull request from `owner:branch`, whatever its state; undefined when unproven. */
  private async requestsFrom(source: string): Promise<BranchRequest[] | undefined> {
    let listed: unknown;
    try {
      listed = await this.options.read(
        `${this.options.repoPath}/pulls?head=${encodeURIComponent(source)}&state=all&per_page=100`,
      );
    } catch (caught) {
      if (
        isSignInForgeFailure(caught) ||
        isTransientForgeFailure(caught) ||
        allowanceResetOf(caught) !== undefined
      )
        throw caught;
      return undefined;
    }
    return Array.isArray(listed) && listed.length < 100 ? (listed as BranchRequest[]) : undefined;
  }

  /**
   * Same-attempt hosted-runner allocation recovery (docs/forge.md, "A held batch").
   * Any project's same-repository batch pull request workflow can retry an unplaced
   * hosted job in the same attempt and declare each replacement from a passing job
   * whose name contains `[infinitary-recovery]` via an annotation
   * `infinitary-recovered: <originalId>-><replacementId>[,...]`.
   */
  private async readAllocationRecovery(jobs: CheckRunJson[], workflows: SuiteRunJson[]) {
    const states = new Map<number, ForgeCheckState>();
    const repo = this.options.repoPath.slice("/repos/".length).toLowerCase();
    for (const run of workflows) {
      if (
        run.event !== "pull_request" ||
        !run.id ||
        !run.run_attempt ||
        run.head_repository?.full_name?.toLowerCase() !== repo
      )
        continue;
      const suite = jobs.filter(
        (job) => job.check_suite?.id === run.check_suite_id && job.app?.slug === "github-actions",
      );
      const cancelled = suite.filter((job) => job.id && job.conclusion === "cancelled");
      if (!cancelled.length) continue;
      const completed = run.status === "completed";
      if (completed && run.conclusion !== "success" && run.conclusion !== "failure") continue;
      const proofChecks = completed
        ? suite.filter(
            (job) =>
              job.id &&
              job.status === "completed" &&
              job.conclusion === "success" &&
              job.name.includes(ALLOCATION_RECOVERY_MARKER),
          )
        : [];
      if (completed && !proofChecks.length) continue;
      const attempt = await this.options.pages<ActionsJob>(
        `${this.options.repoPath}/actions/runs/${run.id}/attempts/${run.run_attempt}/jobs`,
        (page) => (page as { jobs?: ActionsJob[] }).jobs ?? [],
      );
      if (!attempt.complete) continue;
      const current = attempt.items.filter(
        (job) => job.run_id === run.id && job.run_attempt === run.run_attempt,
      );
      const byId = new Map(current.map((job) => [job.id, job]));
      const replacements = new Map<number, number>();
      if (completed) {
        for (const proofCheck of proofChecks) {
          const proof = proofCheck.id === undefined ? undefined : byId.get(proofCheck.id);
          if (
            proof?.status !== "completed" ||
            proof.conclusion !== "success" ||
            !proof.name.includes(ALLOCATION_RECOVERY_MARKER)
          )
            continue;
          const notices = await this.options.pages<{ message?: string }>(
            `${this.options.repoPath}/check-runs/${proof.id}/annotations`,
            (page) => (Array.isArray(page) ? page : []),
          );
          if (!notices.complete) continue;
          for (const { message } of notices.items) {
            const match = ALLOCATION_RECOVERY_NOTICE.exec(message?.trim() ?? "");
            if (!match?.[1]) continue;
            for (const pair of match[1].split(",")) {
              const [origRaw, repRaw] = pair.trim().split("->");
              const originalId = Number(origRaw);
              const replacementId = Number(repRaw);
              const replacement = byId.get(replacementId);
              if (
                replacement &&
                replacement.id !== originalId &&
                replacement.id !== proof.id &&
                !replacement.name.includes(ALLOCATION_RECOVERY_MARKER) &&
                replacement.status === "completed" &&
                replacement.conclusion === "success"
              )
                replacements.set(originalId, replacement.id);
            }
          }
        }
      }
      for (const candidate of cancelled) {
        const original = candidate.id === undefined ? undefined : byId.get(candidate.id);
        if (original?.name !== candidate.name || !neverStarted(original)) continue;
        const passed = completed && replacements.has(original.id);
        if (completed && !passed) continue;
        const annotations = await this.options.pages<{ message?: string }>(
          `${this.options.repoPath}/check-runs/${original.id}/annotations`,
          (page) => (Array.isArray(page) ? page : []),
        );
        if (
          annotations.complete &&
          annotations.items.some(({ message }) => message?.startsWith(HOSTED_RUNNER_NOT_ACQUIRED))
        )
          states.set(original.id, passed ? "success" : "pending");
      }
    }
    return states;
  }

  /**
   * A later run of the same workflow, started by the same event at this
   * version, decides each check of the same name an earlier run left,
   * whatever that earlier check read: a duplicate the later run cancelled
   * (captain F26), or a failed request retried by a new one (INF-4584), as a
   * rerun's newest attempt decides inside one run. While the later run has
   * not created that check it reads pending; finished without one, the
   * earlier check counts as it reads, except a cancelled job that never
   * started once a later run passed: GitHub names a matrix job it cancelled
   * before expanding by its unexpanded template, which no later run makes
   * (INF-12323). A job cancelled after it started, such as one past its
   * timeout-minutes, which GitHub reads cancelled, still holds. One GitHub
   * says a newer run replaced reads pending while that run is not listed
   * yet (`awaitsNewerRun`). A failed job its workflow lets fail holds nothing
   * once its run ended in success (`failureAllowed`). A check the app cannot
   * place in a workflow run counts as it reads, facts preserved.
   */
  private async withoutSupersededRuns(
    runs: CheckRunJson[],
    workflowRuns: SuiteRunJson[],
    recovered: Map<number, ForgeCheckState>,
    requiredNames: () => Promise<string[] | undefined>,
  ): Promise<ForgeCheck[]> {
    const read = runs.map((run) => {
      const workflow = workflowRuns.find((item) => item.check_suite_id === run.check_suite?.id);
      // GitHub sets a check run's `started_at` when it creates it, so a
      // check its CI has not started keeps that time as when it was queued.
      return {
        run,
        check: {
          name: run.name,
          state: (run.id === undefined ? undefined : recovered.get(run.id)) ?? runState(run),
          status: run.status,
          conclusion: run.conclusion,
          ...(QUEUED_RUN.has(run.status)
            ? queuedSince(run.started_at)
            : checkTimes(run.started_at, run.completed_at)),
          ...(workflow
            ? {
                run: workflow.id,
                workflow: workflow.workflow_id,
                ...(workflow.name ? { workflowName: workflow.name } : {}),
                event: workflow.event,
              }
            : {}),
        },
      };
    });
    const bySuite = new Map(workflowRuns.map((run) => [run.check_suite_id, run]));
    const origin = (run: CheckRunJson) =>
      run.check_suite ? bySuite.get(run.check_suite.id) : undefined;
    const unstarted = new Map<number, Promise<Set<number>>>();
    const annotations = new Map<number, Promise<string[]>>();
    const messagesOf = (id: number) => {
      const known = annotations.get(id) ?? this.annotationsOf(id);
      annotations.set(id, known);
      return known;
    };
    const asRead = async (
      run: CheckRunJson,
      check: ForgeCheck,
      from: SuiteRunJson,
      later: SuiteRunJson[],
    ): Promise<ForgeCheck[]> => {
      if (
        check.state === "cancelled" &&
        (await this.awaitsNewerRun(run, from, later, runs, messagesOf))
      )
        return [{ name: check.name, state: "pending" }];
      if (check.state === "failure" && (await this.failureAllowed(run, from, requiredNames)))
        return [{ ...check, state: "neutral", failureAllowed: true }];
      return [check];
    };
    const kept = await Promise.all(
      read.map(async ({ run, check }): Promise<ForgeCheck[]> => {
        const from = origin(run);
        if (!from) return [check];
        const later = laterRuns(from, workflowRuns);
        if (later.length === 0) return asRead(run, check, from, later);
        const decided = runs.some((other) => {
          const next = origin(other);
          return other.name === run.name && next !== undefined && later.includes(next);
        });
        if (decided) return [];
        // The later run holds no check of this name yet: pending until it
        // does, and as it read if the later run finished without one. A run
        // that passed must stand behind the drop: a later run cancelled before
        // any job holds no check that would read red in its place.
        const unfinished = later.filter((next) => next.status !== "completed");
        if (unfinished.length > 0)
          return [
            unfinished.every((next) => QUEUED_RUN.has(next.status))
              ? {
                  name: check.name,
                  state: "pending",
                  ...queuedSince(
                    unfinished[unfinished.length - 1]?.run_started_at ??
                      unfinished[unfinished.length - 1]?.created_at,
                  ),
                }
              : { name: check.name, state: "pending" },
          ];
        if (
          check.state === "cancelled" &&
          run.id !== undefined &&
          from.id !== undefined &&
          later.some(passed)
        ) {
          let jobs = unstarted.get(from.id);
          if (!jobs) {
            jobs = this.unstartedJobs(from.id);
            unstarted.set(from.id, jobs);
          }
          if ((await jobs).has(run.id)) return [];
        }
        return asRead(run, check, from, later);
      }),
    );
    return kept.flat();
  }

  /**
   * Whether a cancelled check still waits for a newer run GitHub has not
   * listed: GitHub annotates each check its concurrency group cancelled for a
   * newer request, even before a reading lists that run (INF-17475). A person's
   * cancel and a time limit carry other words. GitHub annotates no job still
   * waiting for the jobs it needs, such as an unexpanded matrix, so that one
   * takes the word of the run's other cancelled checks. A run that did not end
   * cancelled was not replaced: a group of its own jobs cancelled one of them.
   */
  private async awaitsNewerRun(
    run: CheckRunJson,
    from: SuiteRunJson,
    later: SuiteRunJson[],
    runs: CheckRunJson[],
    messagesOf: (id: number) => Promise<string[]>,
  ): Promise<boolean> {
    if (run.id === undefined) return false;
    if (from.status === "completed" && from.conclusion !== "cancelled") return false;
    // The newest listed run may itself be replaced, before it made any job to annotate.
    const newest = later.reduce<SuiteRunJson | undefined>(
      (last, next) => (last && last.run_number > next.run_number ? last : next),
      undefined,
    );
    if (newest && newest.conclusion !== "cancelled") return false;
    const ended = Math.max(
      Date.parse(run.completed_at ?? "") || 0,
      Date.parse(newest?.updated_at ?? "") || 0,
    );
    if (Date.now() - ended >= REPLACED_RUN_WAIT_MS) return false;
    const replaced = (messages: string[]) =>
      messages.some((message) => message.startsWith(REPLACED_BY_NEWER_RUN));
    const own = await messagesOf(run.id);
    if (own.length > 0) return replaced(own);
    for (const other of runs)
      if (
        other.id !== undefined &&
        other.id !== run.id &&
        other.conclusion === "cancelled" &&
        other.check_suite?.id === from.check_suite_id &&
        replaced(await messagesOf(other.id))
      )
        return true;
    return false;
  }

  /**
   * Whether a failed check is a job its workflow lets fail
   * (`continue-on-error`). GitHub's check and job both read `failure` and
   * name no such setting; only the run says so, by ending in success with
   * the job failed. A run still going has not said it yet. A token's own
   * check, such as a test report's, can sit in a run's check suite without
   * being one of its jobs, so the run's success says nothing about it. One a
   * rule requires still holds: GitHub refuses the merge for it, or, to a
   * sign-in the rule exempts, would let it through (docs/forge.md, "A merge
   * past the branch rules").
   */
  private async failureAllowed(
    check: CheckRunJson,
    run: SuiteRunJson,
    requiredNames: () => Promise<string[] | undefined>,
  ): Promise<boolean> {
    if (check.id === undefined || run.id === undefined || !passed(run)) return false;
    // A job shares its check's id. Asked for one at a time, never from the run's
    // list: GitHub answered 502 to 5 of 24 lists of about 90 jobs.
    const job = await this.known<ActionsJob>(`actions/jobs/${check.id}`);
    if (job?.run_id !== run.id) return false;
    const required = await requiredNames();
    return required !== undefined && !required.includes(check.name);
  }

  /**
   * The checks the branch a pull request goes into requires, by name, from its
   * rule sets and its branch protection, or undefined where GitHub does not
   * say. The branch itself names what its protection requires to anyone who
   * can read it; the protection's own address answers only an administrator.
   * A change that names no base, as a batch's does, has it read from the pull
   * request.
   */
  private async requiredNames(
    change: ForgeChange,
    rulesOf: (base: string) => Promise<BranchCheckRules>,
  ): Promise<string[] | undefined> {
    if (change.number === undefined) return [];
    const base =
      change.base ??
      (await this.known<{ base?: { ref?: string } }>(`pulls/${change.number}`))?.base?.ref;
    if (!base) return undefined;
    const branch = await this.known<{
      protection?: { required_status_checks?: { contexts?: string[] } };
    }>(`branches/${base.split("/").map(encodeURIComponent).join("/")}`);
    if (!branch) return undefined;
    const { required } = await rulesOf(base);
    return [...required, ...(branch.protection?.required_status_checks?.contexts ?? [])];
  }

  /** One read of the repository's, or undefined where GitHub knows no such thing or refuses it. */
  private async known<T>(path: string): Promise<T | undefined> {
    try {
      return (await this.options.read(`${this.options.repoPath}/${path}`)) as T;
    } catch (caught) {
      if (
        isSignInForgeFailure(caught) ||
        isTransientForgeFailure(caught) ||
        allowanceResetOf(caught) !== undefined
      )
        throw caught;
      return undefined;
    }
  }

  /**
   * GitHub's annotations on a check. A list GitHub refuses says nothing, so
   * the check counts as it reads; a passing hiccup or a refused sign-in
   * fails the reading instead.
   */
  private async annotationsOf(check: number): Promise<string[]> {
    try {
      const listed = await this.options.pages<{ message?: string }>(
        `${this.options.repoPath}/check-runs/${check}/annotations`,
        (page) => (Array.isArray(page) ? page : []),
      );
      return listed.items.map(({ message }) => message?.trim() ?? "");
    } catch (caught) {
      if (
        isSignInForgeFailure(caught) ||
        isTransientForgeFailure(caught) ||
        allowanceResetOf(caught) !== undefined
      )
        throw caught;
      return [];
    }
  }

  /**
   * The jobs of a workflow run's latest attempt that GitHub cancelled before
   * a runner took them, as allocation recovery reads them. A job's id is its
   * check's id. A list GitHub refuses or cuts short proves no job unstarted,
   * so the checks count as they read; a passing hiccup or a refused sign-in
   * fails the reading instead.
   */
  private async unstartedJobs(run: number): Promise<Set<number>> {
    let listed: { items: ActionsJob[]; complete: boolean };
    try {
      listed = await this.options.pages<ActionsJob>(
        `${this.options.repoPath}/actions/runs/${run}/jobs`,
        (page) => (page as { jobs?: ActionsJob[] }).jobs ?? [],
      );
    } catch (caught) {
      if (
        isSignInForgeFailure(caught) ||
        isTransientForgeFailure(caught) ||
        allowanceResetOf(caught) !== undefined
      )
        throw caught;
      return new Set();
    }
    if (!listed.complete) return new Set();
    return new Set(
      listed.items.filter((job) => job.run_id === run && neverStarted(job)).map((job) => job.id),
    );
  }
}

/**
 * A workflow run that ended before any job of its own, so no check run
 * carries it (#1939): one that failed to start, such as a workflow file
 * GitHub cannot run, or one waiting for a maintainer to approve it, as a
 * first-time contributor's fork run does. Each reads as its run with that
 * conclusion, unless a later run of the same workflow and event at this
 * version decides it, as `withoutSupersededRuns` lets a later run decide
 * its checks. Any other jobless finish is left as before: a run cancelled
 * or skipped before a job holds nothing GitHub shows as failed.
 */
function jobless(scoped: SuiteRunJson[], checks: CheckRunJson[]): ForgeCheck[] {
  const withJobs = new Set(checks.flatMap((check) => check.check_suite?.id ?? []));
  return scoped.flatMap((run): ForgeCheck[] => {
    if (run.status !== "completed" || withJobs.has(run.check_suite_id)) return [];
    if (run.conclusion !== "startup_failure" && run.conclusion !== "action_required") return [];
    if (laterRuns(run, scoped).length > 0) return [];
    return [
      {
        name: `${run.name ?? "workflow"} (run ${run.run_number})`,
        state: run.conclusion,
        summary: true,
        status: run.status,
        conclusion: run.conclusion,
        ...(run.id !== undefined ? { run: run.id } : {}),
        workflow: run.workflow_id,
        ...(run.name ? { workflowName: run.name } : {}),
        event: run.event,
        ...checkTimes(run.run_started_at, null),
      },
    ];
  });
}

/** The runs of `run`'s workflow that the same event started after it at this version. */
function laterRuns(run: SuiteRunJson, runs: SuiteRunJson[]): SuiteRunJson[] {
  return runs.filter(
    (next) =>
      next.workflow_id === run.workflow_id &&
      next.event === run.event &&
      next.run_number > run.run_number,
  );
}

function passed(run: SuiteRunJson): boolean {
  return run.status === "completed" && run.conclusion === "success";
}

/**
 * The statuses of a check run or workflow run waiting for a machine: a run
 * a concurrency group holds reads `pending`, its job and check run too, and
 * one waiting for a runner reads `queued`. `waiting` (an environment's
 * approval) and `requested` wait for a person or GitHub, not a machine, and
 * read as running.
 */
const QUEUED_RUN = new Set(["queued", "pending"]);

/**
 * A check its CI has not started: queued since the host's time, where it
 * gives one. A workflow run's `run_started_at` is that time: GitHub resets it
 * on a re-run, while `created_at` stays at the first attempt.
 */
function queuedSince(at: string | null | undefined): { queued: true; queuedAt?: number } {
  const { startedAt } = checkTimes(at, null);
  return { queued: true, ...(startedAt !== undefined ? { queuedAt: startedAt } : {}) };
}

function runState(run: { status: string; conclusion: string | null }): ForgeCheckState {
  if (run.status !== "completed") return "pending";
  return RUN_CONCLUSIONS[run.conclusion ?? ""] ?? "pending";
}

const RUN_CONCLUSIONS: Record<string, ForgeCheckState> = {
  success: "success",
  failure: "failure",
  cancelled: "cancelled",
  timed_out: "timed_out",
  action_required: "action_required",
  startup_failure: "startup_failure",
  stale: "stale",
  skipped: "skipped",
  neutral: "neutral",
};

const STATUS_STATES: Record<string, ForgeCheckState> = {
  success: "success",
  failure: "failure",
  error: "error",
  pending: "pending",
};

/**
 * Statuses oldest first, as REST lists them, and by name within one second.
 * GraphQL answers them in an order of its own and names no id to sort by, and
 * a reading whose order moved would count as a changed one (`observeChecks`).
 */
function inPostedOrder(statuses: readonly StatusJson[]): StatusJson[] {
  const key = (status: StatusJson) =>
    status.created_at ? `${status.created_at} ${status.context}` : "";
  return [...statuses].sort((a, b) => {
    const [left, right] = [key(a), key(b)];
    return left < right ? -1 : left > right ? 1 : 0;
  });
}
