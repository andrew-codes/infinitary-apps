import { createHash } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { basename, extname, join } from "node:path";
import { contributesUpstream, contributionOriginMatches } from "@shared/contributions";
import { HERE } from "@shared/deviceNames";
import { forgeOf } from "@shared/forge";
import { said } from "@shared/i18n/said";
import { cutText } from "@shared/textCut";
import { appTool } from "../axi/appToolWords";
import {
  type DownloadArtifactInput,
  type Forge,
  ForgeError,
  type ForgeRepo,
  type ReadWorkflowInput,
  type WorkflowArtifact,
  type WorkflowJobLine,
  type WorkflowJobList,
  type WorkflowRun,
} from "../forge";
import { type JobLog, KeptJobLogs } from "../forge/jobLogs";
import { type ForgeWorkflows, WORKFLOW_ARTIFACT_MAX_BYTES } from "../forge/workflows";
import { zipFile } from "../forge/zipFile";
import { isUnder, packedBytes, type ZipEntry, zipEntries, zipOf } from "../forge/zipParts";
import { evidenceDirectory, writeEvidenceFile } from "../tasks/evidenceFile";
import { sha256OfFile } from "../tasks/handoverFiles";
import { TaskService } from "../tasks/taskService";
import { ArtifactFolderError, writeArtifact } from "../workspace/artifacts";
import type { RepoRegistry } from "../workspace/repoRegistry";
import { publicationPlace, publicationRepo } from "./publicationRepo";
import {
  failedRunJobs,
  RUN_WATCH_LIMIT,
  type RunReading,
  recordRunChecks,
  recordRunFailures,
  runFinished,
  watchReadingOf,
} from "./runWatch";
import { ROUND_REST_MS } from "./watchGate";
import type { WatchedPlace } from "./watchRound";

/**
 * Writes an artifact, or a selection of its files (`part`), into the
 * working copy of a task that runs on another computer, there
 * (`PlacedCopies.writeArtifact`, docs/helper.md "Its working copies");
 * throws `EEXIST` when a file is already there. Answers the path there.
 */
export type ArtifactElsewhere = (
  taskId: string,
  deviceId: string,
  artifact: { runId: number; artifactId: number; bytes: Uint8Array; part?: string },
) => Promise<string>;

/** The short read stops naming jobs past this, and says how many it left out. */
const SHORT_READ_MAX_CHARS = 20_000;

/** Task-scoped, read-only host evidence. It never changes CI state or spends a repair. */
export class WorkflowEvidenceService {
  private readonly jobLogs = new KeptJobLogs();

  constructor(
    private readonly options: {
      tasks: TaskService;
      repos: RepoRegistry;
      forgeFor: (repo: ForgeRepo | undefined, fallbackDir?: string) => Forge;
      /** A task on a computer that runs work keeps its working copy there. */
      writeElsewhere?: ArtifactElsewhere;
      /** Whether that computer writes a selection of an artifact's files: one on the home's contract major. */
      partsElsewhere?: (deviceId: string) => boolean;
      evidenceDir?: (taskId: string) => string;
      tempDir?: (taskId: string) => string;
      fileElsewhere?: (
        taskId: string,
        deviceId: string,
        name: string,
        file: string,
      ) => Promise<string>;
      filesElsewhere?: (deviceId: string) => boolean;
      now?: () => number;
    },
  ) {}

  /**
   * A run's short read when no job is named, otherwise one job's log lines.
   * github_read still lists runs by version; this read lists that run's jobs.
   */
  async read(taskId: string, input: ReadWorkflowInput): Promise<string> {
    return this.answer(async () => {
      const context = this.context(taskId);
      const runId = integer(input.runId, "runId");
      if (input.save && (!input.jobId || input.offset !== undefined || input.limit !== undefined))
        throw new ForgeError(
          "refused",
          "save takes jobId and saves that job's whole log, without offset or limit.",
        );
      if (input.jobId === undefined) {
        const { run, workflows } = await this.resolveRun(context, runId);
        const list = await workflows.jobs(runId);
        return `${formatShortRunRead(run, list)}\n${this.observe(taskId, { run, list })}`;
      }
      const jobId = integer(input.jobId, "jobId");
      const offset = integer(input.offset ?? 1, "offset");
      const limit = integer(input.limit ?? 200, "limit", 1, 500);
      if (input.save) this.refuseUnlessFilesReach(context.deviceId);
      // Read on every page, kept log or not: it proves this sign-in still
      // reads the run, and GitHub does not count an unchanged answer.
      const { run, workflows, logsOf } = await this.resolveRun(context, runId);
      const { job, text } = await this.jobLog(workflows, logsOf, run, jobId);
      const lines = text.split(/\r?\n/);
      if (input.save) {
        const saved = await this.saveLog(taskId, context.deviceId, runId, jobId, text);
        return JSON.stringify({ run, job, ...saved, totalLines: lines.length }, null, 2);
      }
      const selected: string[] = [];
      let chars = 0;
      let clipped = false;
      for (const line of lines.slice(offset - 1, offset - 1 + limit)) {
        const bounded = cutText(line, 2000);
        if (chars + bounded.length > 20_000) break;
        selected.push(bounded);
        chars += bounded.length;
        clipped ||= bounded.length !== line.length;
      }
      const nextOffset =
        offset - 1 + selected.length < lines.length ? offset + selected.length : null;
      return JSON.stringify(
        {
          run,
          job,
          offset,
          nextOffset,
          totalLines: lines.length,
          longLinesClipped: clipped,
          lines: selected,
        },
        null,
        2,
      );
    });
  }

  /** A job's log, from the kept ones where nothing can have changed it since. */
  private jobLog(
    workflows: ForgeWorkflows,
    logsOf: string | undefined,
    run: WorkflowRun,
    jobId: number,
  ): Promise<JobLog> {
    const download = () => workflows.jobLog(run.id, jobId);
    if (logsOf === undefined) return download();
    const job = [logsOf, run.id, jobId];
    if (workflows.rerunKeepsJobIds) {
      // The job's number alone would answer a rerun with the log before it, so
      // the key holds the attempt and its end, and a run still going is not kept.
      if (run.conclusion === null || run.finishedAt === undefined) return download();
      job.push(run.attempt, run.finishedAt);
    }
    return this.jobLogs.of(job.join("\n"), download);
  }

  /** Saves a job's whole log into task evidence; the same log saved again answers the file already there. */
  private async saveLog(
    taskId: string,
    deviceId: string | undefined,
    runId: number,
    jobId: number,
    text: string,
  ): Promise<{ path: string; bytes: number; sha256: string }> {
    const content = Buffer.from(text);
    const sha256 = createHash("sha256").update(content).digest("hex");
    // The digest keeps an unfinished job's later, longer log beside its earlier one.
    const name = `workflow-${runId}-job-${jobId}-${sha256.slice(0, 12)}.txt`;
    try {
      return await this.saveEvidence(
        taskId,
        deviceId,
        name,
        (async function* () {
          yield content;
        })(),
      );
    } catch (caught) {
      if ((caught as NodeJS.ErrnoException).code !== "EEXIST" || deviceId) throw caught;
      const path = join(this.options.evidenceDir?.(taskId) ?? "", name);
      if ((await sha256OfFile(path)) !== sha256)
        throw new ForgeError(
          "refused",
          `${path} is already there and was changed since it was saved; it was not overwritten. Move it away to save the log again.`,
        );
      return { path, bytes: content.byteLength, sha256 };
    }
  }

  private refuseUnlessFilesReach(deviceId: string | undefined): void {
    if (
      !this.options.evidenceDir ||
      !this.options.tempDir ||
      (deviceId && (!this.options.filesElsewhere?.(deviceId) || !this.options.fileElsewhere))
    )
      throw new ForgeError(
        "unsupported",
        "The computers running this task need an update before saving a file into task evidence. Nothing was downloaded.",
      );
  }

  /** Writes one file into the task's evidence folder, on the computer the task runs on. */
  private async saveEvidence(
    taskId: string,
    deviceId: string | undefined,
    name: string,
    chunks: AsyncIterable<Uint8Array>,
  ): Promise<{ path: string; bytes: number; sha256: string }> {
    const { evidenceDir, tempDir, fileElsewhere } = this.options;
    if (!evidenceDir || !tempDir) throw new Error("This service was given no evidence folder.");
    if (!deviceId || !fileElsewhere)
      return await writeEvidenceFile(evidenceDir(taskId), name, chunks);
    const temp = tempDir(taskId);
    await evidenceDirectory(temp);
    const staging = await mkdtemp(join(temp, "workflow-"));
    try {
      const saved = await writeEvidenceFile(staging, name, chunks);
      const path = await fileElsewhere(taskId, deviceId, basename(saved.path), saved.path);
      return { ...saved, path };
    } finally {
      await rm(staging, { recursive: true, force: true });
    }
  }

  /** The supervisor reads through the same project/sign-in context, without gateway calls or CI facts. */
  async readWatched(taskId: string, runId: number): Promise<RunReading> {
    const { run, workflows } = await this.resolveRun(this.context(taskId), runId);
    return { run, list: await workflows.jobs(runId) };
  }

  /** The newer run that took a cancelled run's place, through the same project and sign-in. */
  async newerRun(taskId: string, runId: number): Promise<WorkflowRun | undefined> {
    return this.context(taskId).workflows.newerRun(runId);
  }

  /** Where the task's runs are read (`WatchRound`); undefined when `readWatched` would refuse it. */
  runPlace(taskId: string): WatchedPlace | undefined {
    try {
      const { forge, project, fork } = this.context(taskId);
      return { forge, project, ...(fork ? { fork } : {}) };
    } catch {
      return undefined;
    }
  }

  /** An accepted start has an exact run number; arm before the host queues its new attempt. */
  watchStarted(taskId: string, runId: number): string {
    integer(runId, "runId");
    const task = this.options.tasks.get(taskId);
    if (!task || TaskService.isClosed(task)) return "The task is closed; no watch was started.";
    const watches = task.delivery?.runWatches ?? [];
    const existing = watches.find((w) => w.runId === runId);
    if (!existing && watches.length >= RUN_WATCH_LIMIT)
      return `The task already watches 5 runs; this run is not watched. No wake will come for it. Read it with ${appTool("read_workflow")} once a slot is free.`;
    const now = (this.options.now ?? Date.now)();
    const watch = existing ?? {
      runId,
      name: `Run ${runId}`,
      attempt: 1,
      since: now,
      nextAt: now + ROUND_REST_MS,
      failureSeen: false,
    };
    if (!existing) {
      this.options.tasks.delivery.recordChangeEvidence(taskId, { runWatches: [...watches, watch] });
      // A new watch's name is its run's number until a reading names it.
      this.options.tasks.note(
        taskId,
        said("recordNoteCrewRunWatchStartedUnnamed", { run: String(runId) }),
        { news: false },
      );
    }
    return `The app watches run ${runId} for up to 3 hours, not counting time it waits in its CI's queue behind another run of the project and never past 24 hours, and wakes you once on its first failed job and once when it ends. End your turn and wait; never sleep or loop on reads.`;
  }

  private observe(taskId: string, { run, list }: RunReading): string {
    const task = this.options.tasks.get(taskId);
    if (!task || TaskService.isClosed(task)) return "The task is closed; no watch was started.";
    recordRunFailures(this.options.tasks, taskId, { run, list });
    const watches = task.delivery?.runWatches ?? [];
    const existing = watches.find((w) => w.runId === run.id);
    const now = (this.options.now ?? Date.now)();
    if (runFinished(run)) {
      if (existing) {
        recordRunChecks(this.options.tasks, taskId, run, now);
        this.options.tasks.delivery.recordChangeEvidence(taskId, {
          runWatches: watches.filter((w) => w.runId !== run.id),
        });
        this.options.tasks.note(
          taskId,
          said("recordNoteCrewRunWatchStoppedRead", { name: run.name, run: String(run.id) }),
          { news: false },
        );
      }
      return "The run has ended; no wake will come for this reading.";
    }
    if (!existing && watches.length >= RUN_WATCH_LIMIT) {
      return "The task already watches 5 runs; this run is not watched. No wake will come for it until a slot is free and you read it again.";
    }
    recordRunChecks(this.options.tasks, taskId, run, now);
    const reading = watchReadingOf(existing, { run, list }, now);
    const watch = {
      ...(existing ?? { since: now }),
      runId: run.id,
      name: run.name,
      attempt: run.attempt,
      nextAt: now + ROUND_REST_MS,
      ...(reading ? { reading } : {}),
      // A crewmate reading the failure itself already knows: suppress that early wake only.
      failureSeen: existing?.failureSeen === true || failedRunJobs(list).length > 0,
    };
    this.options.tasks.delivery.recordChangeEvidence(taskId, {
      runWatches: [...watches.filter((w) => w.runId !== run.id), watch],
    });
    if (!existing)
      this.options.tasks.note(
        taskId,
        said("recordNoteCrewRunWatchStarted", { name: run.name, run: String(run.id) }),
        { news: false },
      );
    return "The app watches this run for up to 3 hours, not counting time it waits in its CI's queue behind another run of the project and never past 24 hours, and wakes you once on its first failed job and once when it ends. A failure you already read sends no early wake. End your turn and wait; never sleep or loop on reads.";
  }

  async download(taskId: string, input: DownloadArtifactInput): Promise<string> {
    return this.answer(async () => {
      const context = this.context(taskId);
      const { cwd, deviceId } = context;
      const runId = integer(input.runId, "runId");
      const artifactId = integer(input.artifactId, "artifactId");
      if (input.file !== undefined) {
        if (
          !input.file ||
          input.list !== undefined ||
          input.files !== undefined ||
          input.offset !== undefined
        )
          throw new ForgeError(
            "refused",
            "Use file alone to name one exact file, without list, files or offset.",
          );
        this.refuseUnlessFilesReach(deviceId);
        if (!context.workflows.archive)
          throw new ForgeError(
            "unsupported",
            "This project's host cannot read a single file from an artifact.",
          );
        const { run, workflows } = await this.resolveRun(context, runId);
        if (!workflows.archive)
          throw new ForgeError(
            "unsupported",
            "The fork's host cannot read a single file from an artifact.",
          );
        const { artifact, archive } = await workflows.archive(runId, artifactId);
        const entries = await zipEntries(archive, WORKFLOW_ARTIFACT_MAX_BYTES);
        const matches = entries.filter(
          (entry) => entry.name === input.file && !entry.name.endsWith("/"),
        );
        const entry = matches[0];
        if (matches.length !== 1 || !entry)
          throw new ForgeError(
            "not-found",
            "file must name exactly one file in the artifact; list it with list true to see its paths.",
          );
        const extension = extname(entry.name).slice(1);
        const name = `workflow-${runId}-${artifactId}-${createHash("sha256").update(entry.name).digest("hex").slice(0, 16)}.${/^[a-zA-Z0-9]{1,16}$/.test(extension) ? extension : "bin"}`;
        const saved = await this.saveEvidence(taskId, deviceId, name, zipFile(archive, entry));
        return JSON.stringify(
          { run, artifact, ...saved, extracted: true, member: entry.name },
          null,
          2,
        );
      }
      const paths = input.files === undefined ? undefined : selection(input.files);
      if (input.list || paths) {
        if (!input.list && deviceId && !this.options.partsElsewhere?.(deviceId))
          throw new ForgeError(
            "unsupported",
            "The computer this task runs on needs an update before it can save selected files. Nothing was downloaded.",
          );
        if (!context.workflows.archive)
          throw new ForgeError(
            "unsupported",
            "This project's host cannot list an artifact's files or save selected ones.",
          );
        const { run, workflows } = await this.resolveRun(context, runId);
        if (!workflows.archive)
          throw new ForgeError(
            "unsupported",
            "The fork's host cannot list an artifact's files or save selected ones.",
          );
        const { artifact, archive } = await workflows.archive(runId, artifactId);
        const entries = await zipEntries(archive, WORKFLOW_ARTIFACT_MAX_BYTES);
        if (input.list) {
          const offset = integer(input.offset ?? 1, "offset");
          return formatListing(run, artifact, archive.size, entries, paths, offset);
        }
        const chosen = entries.filter((entry) => paths?.some((path) => isUnder(entry.name, path)));
        if (chosen.length === 0)
          throw new ForgeError(
            "not-found",
            "None of the named files is in the artifact; list it with list true to see its paths.",
          );
        const bytes = await zipOf(archive, chosen, WORKFLOW_ARTIFACT_MAX_BYTES);
        const sha256 = createHash("sha256").update(bytes).digest("hex");
        const part = sha256.slice(0, 12);
        const path = await this.write(taskId, cwd, deviceId, { runId, artifactId, bytes, part });
        return JSON.stringify(
          {
            run,
            artifact,
            path,
            bytes: bytes.byteLength,
            sha256,
            extracted: false,
            selected: {
              files: chosen.filter((entry) => !entry.name.endsWith("/")).length,
              size: chosen.reduce((sum, entry) => sum + entry.size, 0),
              paths: (paths ?? []).map((path) => ({
                path,
                files: chosen.filter(
                  (entry) => !entry.name.endsWith("/") && isUnder(entry.name, path),
                ).length,
              })),
            },
          },
          null,
          2,
        );
      }
      const { run, workflows } = await this.resolveRun(context, runId);
      const { artifact, bytes } = await workflows.download(runId, artifactId);
      const relativePath = await this.write(taskId, cwd, deviceId, { runId, artifactId, bytes });
      return JSON.stringify(
        {
          run,
          artifact,
          path: relativePath,
          bytes: bytes.byteLength,
          sha256: createHash("sha256").update(bytes).digest("hex"),
          extracted: false,
        },
        null,
        2,
      );
    });
  }

  /** Writes the archive, or a selection of it, into the task's working copy, wherever that is. */
  private async write(
    taskId: string,
    cwd: string | null | undefined,
    deviceId: string | undefined,
    artifact: { runId: number; artifactId: number; bytes: Uint8Array; part?: string },
  ): Promise<string> {
    try {
      if (deviceId) return await this.elsewhere(taskId, deviceId, artifact);
      return await writeArtifact(
        cwd as string,
        artifact.runId,
        artifact.artifactId,
        artifact.bytes,
        artifact.part,
      );
    } catch (caught) {
      if (caught instanceof ArtifactFolderError) throw new ForgeError("refused", caught.message);
      throw caught;
    }
  }

  /**
   * The task's forge and where its working copy is: this Mac's folder, or
   * the computer that runs work holding it there, when its record names one
   * (docs/helper.md, "Its working copies"). Both upstream and prepared
   * fork reads use the project's existing forge host and sign-in.
   */
  private context(taskId: string) {
    const task = this.options.tasks.get(taskId);
    if (!task) throw new ForgeError("not-found", "The task is no longer available.");
    const repo = task.repoId ? this.options.repos.get(task.repoId) : undefined;
    if (!repo) throw new ForgeError("not-found", "The task's project is no longer registered.");
    const deviceId = task.deviceId ?? undefined;
    if (!task.worktreeDir && !deviceId)
      throw new ForgeError("refused", "The task has no working copy for workflow evidence.");
    const destination = publicationRepo(task, repo);
    // A prepared origin may outlive a Settings address change, but the current host's
    // sign-in must never be used to read the old origin's repository path on another host.
    if (task.delivery?.publicationOrigin) {
      const host = destination.host;
      const where = forgeOf(
        destination.origin,
        host?.name ? [{ host: host.name, kind: host.kind }] : [],
      );
      if (!host || where.host !== host.name || where.kind !== host.kind)
        throw new ForgeError(
          "refused",
          "The task's saved project address no longer matches the project's host.",
        );
    }
    const dir = task.worktreeDir || repo.path;
    const forge = this.options.forgeFor(destination, dir);
    if (!forge.workflows)
      throw new ForgeError(
        "unsupported",
        forge.noRunsWords ?? "This project's host has no workflow log or artifact reader.",
      );
    const route = task.delivery?.contribution;
    const fork = route?.fork;
    // Bitbucket build numbers are local to a repository, not unique across the host.
    // A missing run is an unambiguous fallback only for GitHub and GitLab run IDs.
    const forkSource =
      (forge.kind === "github" || forge.kind === "gitlab") &&
      route &&
      fork &&
      contributesUpstream(route) &&
      forgeOf(destination.origin).host === forge.host &&
      contributionOriginMatches(route.upstream, destination.origin, forge.kind) &&
      contributionOriginMatches(fork, fork.origin, forge.kind) &&
      forgeOf(fork.origin).host === forge.host
        ? () =>
            runSourceOf(
              this.options.forgeFor(
                { ...destination, origin: fork.origin, contribution: undefined },
                dir,
              ),
              fork.origin,
            )
        : undefined;
    return {
      workflows: forge.workflows,
      logsOf: logsOf(forge, destination.origin),
      forkSource,
      cwd: task.worktreeDir,
      deviceId,
      forge,
      project: publicationPlace(task, repo),
      fork: forkSource ? fork?.origin : undefined,
    };
  }

  /** Resolve the run before any dependent read; job/artifact refusals never trigger a repository switch. */
  private async resolveRun(
    context: RunSource & { forkSource?: () => RunSource | undefined },
    runId: number,
  ): Promise<RunSource & { run: WorkflowRun }> {
    const { workflows, logsOf, forkSource } = context;
    try {
      return { workflows, logsOf, run: await workflows.run(runId) };
    } catch (error) {
      if (!(error instanceof ForgeError) || error.failure !== "not-found") throw error;
      const fork = forkSource?.();
      if (!fork) throw error;
      return { ...fork, run: await fork.workflows.run(runId) };
    }
  }

  private elsewhere(
    taskId: string,
    deviceId: string,
    artifact: { runId: number; artifactId: number; bytes: Uint8Array; part?: string },
  ): Promise<string> {
    const write = this.options.writeElsewhere;
    if (!write)
      throw new ForgeError(
        "unsupported",
        `${HERE.This} cannot reach the computer this task runs on.`,
      );
    return write(taskId, deviceId, artifact);
  }

  private async answer(run: () => Promise<string>): Promise<string> {
    try {
      return await run();
    } catch (caught) {
      if (caught instanceof ForgeError)
        return `Cannot read workflow evidence (${caught.failure}): ${caught.message}`;
      if ((caught as NodeJS.ErrnoException).code === "EEXIST")
        return "Cannot download artifact: the destination already exists; it was not overwritten.";
      // File/fetch errors are not a channel for sign-in material or signed URLs.
      return "Cannot read workflow evidence: the working copy or download is unavailable.";
    }
  }
}

/** One repository's workflow reads, and whose kept job logs they answer from. */
type RunSource = {
  workflows: ForgeWorkflows;
  /** The sign-in and the repository a kept log belongs to; none is kept without both. */
  logsOf: string | undefined;
};

function runSourceOf(forge: Forge, origin: string | null | undefined): RunSource | undefined {
  return forge.workflows && { workflows: forge.workflows, logsOf: logsOf(forge, origin) };
}

function logsOf(forge: Forge, origin: string | null | undefined): string | undefined {
  const signIn = forge.signInStamp?.();
  return signIn && origin ? `${signIn}\n${origin}` : undefined;
}

function selection(files: unknown): string[] {
  if (
    !Array.isArray(files) ||
    files.length === 0 ||
    files.some((file) => typeof file !== "string" || file.length === 0)
  )
    throw new ForgeError("refused", "files must name at least one path inside the archive.");
  return [...new Set(files as string[])];
}

/**
 * The archive's files by path, from `offset`, as many as the answer holds:
 * a header naming the artifact and how many files there are, one line per
 * file with what saving it reads and its unpacked size, then where the next
 * page starts. Folders' own entries are left out; a selection takes them
 * with their files.
 */
function formatListing(
  run: WorkflowRun,
  artifact: WorkflowArtifact,
  archiveBytes: number,
  entries: ZipEntry[],
  paths: string[] | undefined,
  offset: number,
): string {
  const files = entries
    .filter((entry) => !entry.name.endsWith("/"))
    .filter((entry) => !paths || paths.some((path) => isUnder(entry.name, path)))
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  const header = [
    `${artifact.name} (artifact ${artifact.id}) from ${run.name} run ${run.id}, version ${run.headSha}`,
    `archive: ${archiveBytes} bytes; files${paths ? " under the named paths" : ""}: ${files.length}, ${packedBytes(files)} bytes packed`,
    "each line: packed bytes (what saving it reads), unpacked bytes, path",
  ];
  const room = SHORT_READ_MAX_CHARS - header.join("\n").length - 40;
  const lines: string[] = [];
  let used = 0;
  for (const entry of files.slice(offset - 1)) {
    const line = `${entry.end - entry.start} ${entry.size} ${oneLine(entry.name)}`;
    if (lines.length > 0 && used + line.length + 1 > room) break;
    lines.push(line);
    used += line.length + 1;
  }
  const next = offset - 1 + lines.length;
  const shown =
    lines.length === 0 ? `no files from ${offset}` : `files ${offset}-${next} of ${files.length}`;
  return [
    ...header,
    shown,
    ...lines,
    ...(next < files.length ? [`nextOffset: ${next + 1}`] : []),
  ].join("\n");
}

function formatShortRunRead(run: WorkflowRun, list: WorkflowJobList): string {
  const header = [
    run.name,
    `state: ${stateOf(run.status, run.conclusion)}`,
    `version: ${run.headSha}`,
    `attempt: ${run.attempt}`,
    `link: ${run.url}`,
  ];
  const room = SHORT_READ_MAX_CHARS - header.join("\n").length - 1;
  const lines: string[] = [];
  let used = 0;
  for (const job of list.jobs) {
    const line = jobLine(job);
    if (lines.length > 0 && used + line.length + 1 > room) break;
    lines.push(line);
    used += line.length + 1;
  }
  return [...header, jobsHeader(list, lines.length), ...lines].join("\n");
}

function jobsHeader(list: WorkflowJobList, shown: number): string {
  const known = list.total ?? list.jobs.length;
  const leftOut = known - shown;
  const unknownMore = list.total === null && !list.complete;
  if (leftOut > 0 && unknownMore) return `jobs: ${shown} shown, at least ${leftOut} left out`;
  if (leftOut > 0) return `jobs: ${shown} shown, ${leftOut} left out`;
  if (unknownMore) return `jobs: ${shown} shown, more left out`;
  return `jobs: ${list.jobs.length}`;
}

function jobLine(job: WorkflowJobLine): string {
  const where = job.failedAt ? ` — failed at "${quoted(job.failedAt)}"` : "";
  return `${job.id} ${oneLine(job.name)} — ${stateOf(job.status, job.conclusion)}${where}`;
}

function stateOf(status: string, conclusion: string | null): string {
  if (!conclusion || conclusion === status) return status;
  return `${status}, ${conclusion}`;
}

function oneLine(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

function quoted(value: string): string {
  return cutText(oneLine(value).replace(/"/g, "'"), 120);
}

function integer(
  value: number | undefined,
  name: string,
  min = 1,
  max = Number.MAX_SAFE_INTEGER,
): number {
  if (value === undefined || !Number.isSafeInteger(value) || value < min || value > max) {
    throw new ForgeError("refused", `${name} must be an integer from ${min} to ${max}.`);
  }
  return value;
}
