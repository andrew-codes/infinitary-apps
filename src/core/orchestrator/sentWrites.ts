import { appTool } from "../axi/appToolWords";
import {
  type ApiRoute,
  type Forge,
  type ForgeApi,
  type ForgeApiResponse,
  isRerunPath,
} from "../forge";
import { type ApiDialect, apiDialectAt } from "../forge/api";
import type { GithubGatewayService, Target } from "./githubGateway";

/** An accepted start or rerun whose run the watch could not take up. */
function watchNotStarted(): string {
  return `The write was accepted, but its run watch could not start. Find the run with ${appTool("github_read")}, then call ${appTool("read_workflow")} with runId alone. Do not repeat the write.`;
}
function noRunNumber(): string {
  return `The write was accepted, but it supplied no run number to watch. Find the run with ${appTool("github_read")}, then call ${appTool("read_workflow")} with runId alone. Do not repeat the write.`;
}

/** The reading after a rerun may race GitHub queuing the job, so it tries a few times. */
const REREAD_ATTEMPTS = 3;
const REREAD_DELAY_MS = 2000;

/**
 * What a write the host accepted leaves on its task (`GithubGatewayService.write`):
 * the comment it sent, kept so its own words never wake it, and the run it
 * started or reran, watched from its exact number and its reservation dated,
 * each read going as part of the start (`HostCallShare.admit`'s `kept`).
 */
export class SentWrites {
  constructor(
    private readonly options: Pick<
      ConstructorParameters<typeof GithubGatewayService>[0],
      "tasks" | "readChecks" | "now" | "watchRun" | "sleep"
    >,
    private readonly host: {
      /** One read a check's start needs, kept calls included (`GithubGatewayService.send`). */
      send: (
        taskId: string,
        api: ForgeApi,
        method: "GET",
        path: string,
      ) => Promise<ForgeApiResponse>;
    },
  ) {}

  /**
   * The workflow's dispatched runs before a GitHub dispatch that will not
   * return its run's number (no `"return_run_details": true`), so the run
   * it starts can still be watched (INF-1428): afterwards, the one run of
   * that workflow on that ref missing here is its run. It never takes the
   * last call the host has left, which is the dispatch's; a failed read only
   * means no run is found.
   */
  async dispatchBaseline(
    taskId: string,
    target: Target,
    route: ApiRoute,
    parsed: unknown,
  ): Promise<DispatchBaseline | undefined> {
    if (!this.options.watchRun || !route.own || target.via !== "project") return undefined;
    if (route.method !== "POST" || !isDispatch(target.forge, restOf(route))) return undefined;
    const body = objectOf(parsed);
    if (body.return_run_details === true) return undefined;
    if ((target.api.calls?.left(route.method, route.path) ?? 2) < 2) return undefined;
    const ref = typeof body.ref === "string" ? body.ref.replace(/^refs\/(heads|tags)\//, "") : "";
    try {
      const runs = await this.dispatchedRuns(taskId, target.api, route);
      return runs ? { ids: new Set(runs.map((run) => run.id)), ref } : undefined;
    } catch {
      return undefined;
    }
  }

  /** The newest dispatched runs of a dispatch route's workflow, or undefined when unreadable. */
  private async dispatchedRuns(
    taskId: string,
    api: ForgeApi,
    route: ApiRoute,
  ): Promise<{ id: number; ref: string }[] | undefined> {
    const path = `${route.path.split("?")[0]?.replace(/\/dispatches$/, "/runs")}?event=workflow_dispatch&per_page=20`;
    const response = await this.host.send(taskId, api, "GET", path);
    if (response.status >= 300) return undefined;
    const runs = responseObject(response).workflow_runs;
    if (!Array.isArray(runs)) return undefined;
    return runs.flatMap((run) => {
      const { id, head_branch: ref } = objectOf(run);
      return typeof id === "number" && Number.isSafeInteger(id)
        ? [{ id, ref: typeof ref === "string" ? ref : "" }]
        : [];
    });
  }

  /**
   * The run a dispatch with no run number started (INF-1428): the one
   * dispatched run of its workflow, on its ref, that was not there before
   * it was sent. Reread a few times while GitHub queues it; two new runs
   * are someone else's race, and the app never guesses between them.
   */
  private async findDispatchedRun(
    taskId: string,
    api: ForgeApi,
    route: ApiRoute,
    before: DispatchBaseline,
  ): Promise<number | undefined> {
    const sleep = this.options.sleep ?? ((ms) => new Promise<void>((done) => setTimeout(done, ms)));
    for (let attempt = 1; attempt <= REREAD_ATTEMPTS; attempt++) {
      await sleep(REREAD_DELAY_MS);
      let runs: { id: number; ref: string }[] | undefined;
      try {
        runs = await this.dispatchedRuns(taskId, api, route);
      } catch {
        return undefined;
      }
      if (!runs) return undefined;
      const fresh = runs.filter(
        (run) => !before.ids.has(run.id) && (!before.ref || run.ref === before.ref),
      );
      if (fresh.length > 1) return undefined;
      if (fresh[0]) return fresh[0].id;
    }
    return undefined;
  }

  /**
   * A comment, reply or review this task's crewmate sent, on whichever
   * project it went to, is kept on the task, so the comment reading never
   * wakes it about its own words, which appear under the same sign-in as the
   * person's own (docs/forge.md, "Comments on a pull request").
   */
  private noteSentComment(
    taskId: string,
    forge: Forge,
    rest: string,
    response: ForgeApiResponse,
  ): void {
    const kind = apiDialectAt(forge.kind, forge.host);
    const write = kind ? KIND_REST[kind].commentWrite : undefined;
    if (!write?.test((rest.split("?")[0] ?? "").replace(/\/+$/, ""))) return;
    let id: unknown;
    try {
      id = responseObject(response).id;
    } catch {
      return;
    }
    if (typeof id !== "number") return;
    const sent = this.options.tasks.get(taskId)?.delivery?.sentComments ?? [];
    if (!sent.includes(id))
      this.options.tasks.delivery.recordChangeEvidence(taskId, { sentComments: [...sent, id] });
  }

  /** Watch only exact run identities from successful own-project writes, never guess by version. */
  async afterWrite(
    taskId: string,
    target: Target,
    route: ApiRoute,
    response: ForgeApiResponse,
    dispatched?: DispatchBaseline,
  ): Promise<string> {
    if (response.status < 300 && route.method === "POST")
      this.noteSentComment(
        taskId,
        target.forge,
        route.rest.split("/").map(decodeURIComponent).join("/"),
        response,
      );
    if (response.status >= 300 || !route.own || target.via !== "project") return "";
    const notes: string[] = [];
    const rest = route.rest.split("/").map(decodeURIComponent).join("/");
    const dispatch = isDispatch(target.forge, rest);
    const pipeline = isPipelineStart(target.forge, rest);
    const started = startsRun(target.forge, route);
    // A reservation bound to a workflow run is dated only by that run's rerun (INF-688).
    const bound = route.rerun
      ? this.options.tasks.get(taskId)?.delivery?.ciRepair?.rerun?.runId
      : undefined;
    let runId: unknown;
    let unread = false;
    if (started && (this.options.watchRun || bound !== undefined)) {
      try {
        const body = responseObject(response);
        if (dispatch) runId = body.workflow_run_id;
        else if (pipeline)
          runId =
            body[
              KIND_REST[apiDialectAt(target.forge.kind, target.forge.host) ?? "github"]
                .startedRun ?? "id"
            ];
        else {
          const run = rest.match(/^(?:actions\/runs|pipelines)\/(\d+)\//);
          if (run) runId = Number(run[1]);
          else if (
            KIND_REST[apiDialectAt(target.forge.kind, target.forge.host) ?? "github"].retryNamesRun
          )
            runId = objectOf(body.pipeline).id;
          else {
            // GitHub's job rerun is empty: the job itself supplies the parent run number.
            const jobPath = route.path.split("?")[0]?.replace(/\/[^/]+$/, "");
            if (jobPath) {
              const job = await this.host.send(taskId, target.api, "GET", jobPath);
              if (job.status < 300) runId = responseObject(job).run_id;
            }
          }
        }
      } catch {
        unread = true;
      }
    }
    let found = false;
    if (dispatch && !isRunNumber(runId) && dispatched && this.options.watchRun) {
      runId = await this.findDispatchedRun(taskId, target.api, route, dispatched);
      found = isRunNumber(runId);
      if (found) unread = false;
    }
    const known = isRunNumber(runId);
    if (this.options.watchRun && started) {
      let note = unread ? watchNotStarted() : noRunNumber();
      if (known) {
        try {
          note = `${found ? `The dispatch returned no run number; run ${runId} is the one new dispatched run of that workflow on that ref since it was sent. ` : ""}${this.options.watchRun(taskId, runId as number)}`;
        } catch {
          note = watchNotStarted();
        }
      }
      notes.push(note);
    }
    if (route.rerun) {
      this.spendRerun(taskId, known ? (runId as number) : undefined);
      // A rerun of a check still unfinished at its watch's bound, such as a
      // stuck one cancelled first, reads as the same check running: it is a
      // new run, so the notice about the old one no longer covers it.
      if (this.options.tasks.get(taskId)?.delivery?.ciToldRunning)
        this.options.tasks.delivery.recordChangeEvidence(taskId, { ciToldRunning: undefined });
      // Non-PR reruns have no check reading to make; preserve the PR seam when a change exists.
      if (this.options.tasks.get(taskId)?.delivery?.prNumber || !this.options.watchRun)
        notes.push(await this.armWatch(taskId));
    }
    return notes.length ? `\n\n${notes.join("\n\n")}` : "";
  }

  /**
   * Date the task's one reservation when this rerun is the one it reserved:
   * a rerun of the run it names (INF-688), or else a rerun at the change's
   * current head.
   */
  private spendRerun(taskId: string, runId: number | undefined): void {
    const delivery = this.options.tasks.get(taskId)?.delivery;
    const ledger = structuredClone(delivery?.ciRepair);
    // Reservation is diagnosis bookkeeping, not permission to use the host's API.
    // Do not invent one, spend an old head's or another run's, or rewrite a prior receipt.
    const reserved = ledger?.rerun;
    if (
      !ledger ||
      !reserved ||
      reserved.startedAt !== undefined ||
      (reserved.runId !== undefined
        ? reserved.runId !== runId
        : reserved.headSha !== delivery?.headSha)
    )
      return;
    reserved.startedAt = this.options.now();
    this.options.tasks.delivery.recordChangeEvidence(
      taskId,
      { ciRepair: ledger },
      { kind: "ci", text: "Failed-job rerun started", actor: "crewmate" },
    );
  }

  /** Read the checks until the rerun shows as running, which arms the host's watch. */
  private async armWatch(taskId: string): Promise<string> {
    const sleep = this.options.sleep ?? ((ms) => new Promise<void>((done) => setTimeout(done, ms)));
    let reading = "";
    for (let attempt = 1; attempt <= REREAD_ATTEMPTS; attempt++) {
      reading = await this.options.readChecks(taskId);
      if (this.options.tasks.get(taskId)?.delivery?.ciWatch) return reading;
      if (attempt < REREAD_ATTEMPTS) await sleep(REREAD_DELAY_MS);
    }
    return `${reading}\nThe rerun was accepted, but the checks did not read as running yet; read them again with ${appTool("check_change")} once.`;
  }
}

function isDispatch(forge: Forge, rest: string): boolean {
  return forge.kind === "github" && /^actions\/workflows\/[^/]+\/dispatches$/.test(rest);
}

function isPipelineStart(forge: Forge, rest: string): boolean {
  const kind = apiDialectAt(forge.kind, forge.host);
  return kind !== undefined && KIND_REST[kind].startsPipeline === rest.replace(/\/+$/, "");
}

/**
 * Each kind's own REST paths the gateway reads: where a change is opened,
 * where a pipeline starts and which field of its answer is the run's number,
 * whether a retry answers with its run, which write sends a comment on a
 * change, and how a project is named by an id rather than its path.
 */
export const KIND_REST: Record<
  ApiDialect,
  {
    opensChange: string;
    /** The call that rewrites a change's description: its path, method and the fields that carry it. */
    description: { path: RegExp; method: "PATCH" | "PUT"; fields: string[] };
    startsPipeline?: string;
    /** The field of a pipeline start's answer that is the run's number; `id` when absent. */
    startedRun?: string;
    retryNamesRun: boolean;
    /** A write that sends a comment, a reply or a review on a change, kept so its own words never wake it. */
    commentWrite?: RegExp;
    numberedProject?: { path: RegExp; hint: string };
  }
> = {
  github: {
    opensChange: "pulls",
    // GitHub's issues route is an alias for a pull request's description.
    description: { path: /^(?:pulls|issues)\/(\d+)$/, method: "PATCH", fields: ["body"] },
    retryNamesRun: false,
    commentWrite:
      /^(?:issues\/\d+\/comments|pulls\/\d+\/comments(?:\/\d+\/replies)?|pulls\/\d+\/reviews)$/,
  },
  gitlab: {
    opensChange: "merge_requests",
    // GitLab's issues are their own, never a merge request's description.
    description: { path: /^merge_requests\/(\d+)$/, method: "PUT", fields: ["description"] },
    startsPipeline: "pipeline",
    retryNamesRun: true,
    numberedProject: {
      path: /^\/projects\/\d+(?:\/|$)/,
      hint: "name it by its URL-encoded path instead",
    },
  },
  bitbucket: {
    opensChange: "pullrequests",
    // Bitbucket keeps a pull request's description in `description` and its `summary`.
    description: {
      path: /^pullrequests\/(\d+)$/,
      method: "PUT",
      fields: ["description", "summary"],
    },
    // Bitbucket offers no rerun: a run is a new pipeline, numbered by its build number.
    startsPipeline: "pipelines",
    startedRun: "build_number",
    retryNamesRun: false,
    commentWrite: /^pullrequests\/\d+\/comments$/,
    numberedProject: {
      path: /^\/repositories\/(?:%7B|\{)/i,
      // i18n-exempt: served to the crewmate in the kept ask's answer
      hint: "name it by its workspace and repository slugs instead of an id in braces",
    },
  },
  // Data Center runs no pipelines of its own; its paths name their API first.
  "bitbucket-data-center": {
    opensChange: "api/pull-requests",
    description: { path: /^api\/pull-requests\/(\d+)$/, method: "PUT", fields: ["description"] },
    retryNamesRun: false,
    commentWrite: /^api\/pull-requests\/\d+\/comments$/,
  },
};

/**
 * A start or rerun of a run on the task's own project: a workflow dispatch
 * or a run or job rerun on GitHub, a pipeline start, a pipeline or job
 * retry or a manual job's play on GitLab. A task that only answers sends
 * these at once (INF-729).
 */
export function startsRun(forge: Forge, route: ApiRoute): boolean {
  return route.own && startsAnyRun(forge, route);
}

/**
 * A start or rerun on whichever project its path names, as an account's call
 * has no project of its own. It says only that the call goes in the hour's
 * last tenth (`HostCallShare.admit`); consent asks `startsRun`.
 */
export function startsAnyRun(forge: Forge, route: ApiRoute): boolean {
  if (route.method !== "POST") return false;
  const rest = restOf(route);
  return (
    isDispatch(forge, rest) ||
    isPipelineStart(forge, rest) ||
    isRerunPath(apiDialectAt(forge.kind, forge.host), rest)
  );
}

function restOf(route: ApiRoute): string {
  return route.rest.split("/").map(decodeURIComponent).join("/");
}

function isRunNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

/** A workflow's dispatched runs before a dispatch, and the ref it names (`dispatchBaseline`). */
type DispatchBaseline = { ids: Set<number>; ref: string };

function objectOf(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function responseObject(response: ForgeApiResponse): Record<string, unknown> {
  return response.body ? objectOf(JSON.parse(response.body)) : {};
}
