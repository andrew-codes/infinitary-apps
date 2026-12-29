import { checkTimes, ForgeError } from "../../forge";
import {
  type ForgeWorkflows,
  mayBeReplaced,
  replacementOf,
  WORKFLOW_JOB_PAGES,
  WORKFLOW_JOBS_PER_PAGE,
  WORKFLOW_LOG_MAX_BYTES,
  type WorkflowArtifact,
  type WorkflowJob,
  type WorkflowJobLine,
  type WorkflowJobList,
  type WorkflowRun,
} from "../../workflows";
import { plainLog } from "../gitlab/workflows";
import type { BitbucketClient } from "./client";

/**
 * Bitbucket Pipelines as the crewmate's evidence tools read them
 * (`docs/forge.md`, "Workflow logs and artifacts"): a run is a pipeline, by
 * its build number, the number Bitbucket shows on its page; a job is one of
 * its steps, by the step's place in the pipeline, counting from 1, since
 * Bitbucket names a step by a UUID alone. Bitbucket offers no download of a
 * pipeline's artifacts through its API, so `download` answers that plainly.
 */

type StateJson = {
  name?: string;
  result?: { name?: string } | null;
} | null;

type PipelineJson = {
  uuid?: string;
  build_number?: number;
  run_number?: number;
  state?: StateJson;
  target?: {
    type?: string;
    ref_type?: string;
    ref_name?: string;
    /** A pull request's pipeline names its branch here, not in `ref_name`. */
    source?: string;
    commit?: { hash?: string } | null;
    selector?: { type?: string; pattern?: string } | null;
  } | null;
  /** What started it: `pipeline_trigger_manual` when someone asked for it, `pipeline_trigger_push` on a push. */
  trigger?: { type?: string } | null;
  created_on?: string | null;
  completed_on?: string | null;
};

type StepJson = {
  uuid?: string;
  name?: string | null;
  state?: StateJson;
};

/**
 * The repository's newest pipelines, every branch's among them, read to find
 * a replacement. Real pages of 100 pass `API_RESPONSE_MAX_BYTES`, and of 50
 * take about half of it.
 */
const NEWEST_PIPELINES = 50;

/** Bitbucket's states, in lower case, of a step no runner has taken yet. */
const WAITING_STEPS = new Set(["pending", "ready"]);

const RESULTS: Record<string, string> = {
  SUCCESSFUL: "success",
  FAILED: "failure",
  ERROR: "failure",
  STOPPED: "cancelled",
  EXPIRED: "cancelled",
  NOT_RUN: "skipped",
};

export class BitbucketWorkflows implements ForgeWorkflows {
  readonly rerunKeepsJobIds = true;

  constructor(
    private readonly client: BitbucketClient,
    private readonly repositoryPath: () => string,
    private readonly webPath: () => string,
    private readonly defaultBranch: () => Promise<string>,
  ) {}

  async run(id: number): Promise<WorkflowRun> {
    return this.runOf(await this.pipeline(id), id);
  }

  async newerRun(id: number): Promise<WorkflowRun | undefined> {
    const cancelled = await this.pipeline(id);
    const own = workflowOf(cancelled);
    if (own === undefined) return undefined;
    const branch = cancelled.target?.ref_type === "branch" ? cancelled.target.ref_name : undefined;
    const byHand = cancelled.trigger?.type === "pipeline_trigger_manual";
    if (branch && !(await mayBeReplaced({ branch, byHand }, this.defaultBranch))) return undefined;
    const read = await this.client.get<{ values?: PipelineJson[] } | null>(
      `${this.repositoryPath()}/pipelines?sort=-created_on&pagelen=${NEWEST_PIPELINES}`,
    );
    // i18n-exempt: only the app's log reads it, since the run watch then tells the cancel
    if (!Array.isArray(read?.values)) throw unreadable(this.client.place, "its pipelines");
    const newer = replacementOf(
      { id, endedAt: checkTimes(null, cancelled.completed_on).finishedAt },
      read.values.filter((pipeline) => workflowOf(pipeline) === own),
      (pipeline) => ({
        id: pipeline.build_number,
        createdAt: checkTimes(pipeline.created_on, null).startedAt,
      }),
    );
    return newer?.build_number === undefined ? undefined : this.runOf(newer, newer.build_number);
  }

  private runOf(pipeline: PipelineJson, id: number): WorkflowRun {
    const state = stateOf(pipeline.state);
    return {
      id,
      // i18n-exempt: served to the crewmate in read_workflow's answer
      name: pipeline.target?.selector?.pattern
        ? `pipeline #${id} (${pipeline.target.selector.pattern})`
        : `pipeline #${id}`,
      headSha: pipeline.target?.commit?.hash ?? "",
      branch: pipeline.target?.ref_name ?? null,
      attempt:
        Number.isSafeInteger(pipeline.run_number) && (pipeline.run_number ?? 0) > 0
          ? (pipeline.run_number as number)
          : 1,
      status: state.status,
      conclusion: state.conclusion,
      url: `${this.webPath()}/pipelines/results/${id}`,
      ...checkTimes(pipeline.created_on, state.conclusion ? pipeline.completed_on : null),
    };
  }

  /**
   * Whether a pipeline that has not finished waits with no step running:
   * each unfinished step `pending` or `ready`, such as one a
   * `concurrency-group` holds, or one waiting for a runner. Answers when
   * Bitbucket created it; undefined once a step runs, the pipeline
   * finished, or its steps were not all read.
   */
  async waiting(id: number): Promise<{ queuedAt?: number } | undefined> {
    const pipeline = await this.pipeline(id);
    if (stateOf(pipeline.state).status === "completed") return undefined;
    const { steps, complete } = await this.steps(pipeline, id);
    if (!complete) return undefined;
    const states = steps.map((step) => stateOf(step.state).status);
    if (!states.some((state) => WAITING_STEPS.has(state))) return undefined;
    if (!states.every((state) => state === "completed" || WAITING_STEPS.has(state)))
      return undefined;
    // A rerun keeps the pipeline's first `created_on` and names no time of its
    // own, so it names no queued time rather than one from the first attempt.
    if ((pipeline.run_number ?? 1) > 1) return {};
    const { startedAt } = checkTimes(pipeline.created_on, null);
    return startedAt !== undefined ? { queuedAt: startedAt } : {};
  }

  /** The pipeline's steps in order, each numbered by its place, 100 a page, up to ten pages. */
  async jobs(runId: number): Promise<WorkflowJobList> {
    const pipeline = await this.pipeline(runId);
    const { steps, complete } = await this.steps(pipeline, runId);
    return {
      jobs: steps.map((step, index) => lineOf(step, index + 1)),
      total: complete ? steps.length : null,
      complete,
    };
  }

  async jobLog(runId: number, jobId: number): Promise<{ job: WorkflowJob; text: string }> {
    const pipeline = await this.pipeline(runId);
    const { steps } = await this.steps(pipeline, runId);
    const step = steps[jobId - 1];
    if (!Number.isSafeInteger(jobId) || jobId < 1 || !step?.uuid) {
      throw new ForgeError(
        "not-found",
        `Pipeline #${runId} has ${steps.length} step${steps.length === 1 ? "" : "s"}; a step is named by its place, from 1.`,
      );
    }
    const bytes = await this.client.download(
      `${this.pipelinePath(pipeline)}/steps/${encodeURIComponent(step.uuid)}/log`,
      WORKFLOW_LOG_MAX_BYTES,
      // i18n-exempt: served to the crewmate in read_workflow's answer
      "step log",
    );
    const state = stateOf(step.state);
    return {
      job: {
        id: jobId,
        runId,
        headSha: pipeline.target?.commit?.hash ?? "",
        attempt: 1,
        // i18n-exempt: served to the crewmate in read_workflow's answer
        name: step.name || `step ${jobId}`,
        status: state.status,
        conclusion: state.conclusion,
        steps: [],
      },
      text: plainLog(new TextDecoder().decode(bytes)),
    };
  }

  async download(): Promise<{ artifact: WorkflowArtifact; bytes: Uint8Array }> {
    throw new ForgeError(
      "unsupported",
      `${this.client.place} offers no download of a pipeline's artifacts through its API. Read the step's log instead.`,
    );
  }

  private async pipeline(id: number): Promise<PipelineJson> {
    const pipeline = await this.client.get<PipelineJson | null>(
      `${this.repositoryPath()}/pipelines/${id}`,
    );
    if (!pipeline || pipeline.build_number !== id || typeof pipeline.uuid !== "string") {
      // i18n-exempt: served to the crewmate in read_workflow's answer
      throw unreadable(this.client.place, `pipeline #${id}`);
    }
    return pipeline;
  }

  private pipelinePath(pipeline: PipelineJson): string {
    return `${this.repositoryPath()}/pipelines/${encodeURIComponent(pipeline.uuid ?? "")}`;
  }

  private async steps(
    pipeline: PipelineJson,
    runId: number,
  ): Promise<{ steps: StepJson[]; complete: boolean }> {
    const steps: StepJson[] = [];
    let link: string | undefined =
      `${this.pipelinePath(pipeline)}/steps?pagelen=${WORKFLOW_JOBS_PER_PAGE}`;
    for (let page = 0; link && page < WORKFLOW_JOB_PAGES; page++) {
      const read: { values?: StepJson[]; next?: string } | null = await this.client.get(link);
      if (!Array.isArray(read?.values)) {
        // i18n-exempt: served to the crewmate in read_workflow's answer
        throw unreadable(this.client.place, `pipeline #${runId}'s steps`);
      }
      steps.push(...read.values);
      link = typeof read.next === "string" && read.next ? read.next : undefined;
    }
    return { steps, complete: link === undefined };
  }
}

/**
 * What two pipelines share when they are runs of one workflow on one branch:
 * the kind of target, its branch and the section of `bitbucket-pipelines.yml`
 * that chose the steps. Undefined for one that names no branch.
 */
function workflowOf(pipeline: PipelineJson): string | undefined {
  const target = pipeline.target;
  const branch = target?.ref_name ?? target?.source;
  if (!target || !branch) return undefined;
  const { type, ref_type, selector } = target;
  return JSON.stringify([type, ref_type, branch, selector?.type, selector?.pattern]);
}

/**
 * A pipeline's or step's state in the shared words: `completed` with its
 * result once Bitbucket gave one, otherwise its state in lower case
 * (`pending`, `in_progress`) and no conclusion.
 */
function stateOf(state: StateJson | undefined): { status: string; conclusion: string | null } {
  const name = typeof state?.name === "string" ? state.name : "";
  const result = typeof state?.result?.name === "string" ? state.result.name : "";
  if (name === "COMPLETED" || result) {
    return { status: "completed", conclusion: RESULTS[result] ?? (result.toLowerCase() || null) };
  }
  return { status: name ? name.toLowerCase() : "unknown", conclusion: null };
}

function lineOf(step: StepJson, id: number): WorkflowJobLine {
  const state = stateOf(step.state);
  return {
    id,
    // i18n-exempt: served to the crewmate in read_workflow's answer
    name: step.name || `step ${id}`,
    status: state.status,
    conclusion: state.conclusion,
    failedAt: null,
  };
}

function unreadable(place: string, what: string): ForgeError {
  return new ForgeError("transient", `${place}'s answer about ${what} could not be read.`);
}
