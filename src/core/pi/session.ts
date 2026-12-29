import { access } from "node:fs/promises";
import { join } from "node:path";
import { stageRunbookSkills } from "../runbooks/runbooks";
import { ShellCalls } from "../session/shellCalls";
import { clampThinkingLevel } from "./reasoning";

export { clampThinkingLevel } from "./reasoning";

import {
  createAgentSession,
  type EditToolInput,
  type FindToolInput,
  type GrepToolInput,
  type LsToolInput,
  onSavedEntry,
  type ReadToolInput,
  SessionManager,
  SettingsManager,
  type ToolDefinition,
  type WriteToolInput,
} from "@earendil-works/pi-coding-agent";
import type { CrewSpeed } from "@shared/crewSpeed";
import { isCustomApiProvider } from "@shared/customApi";
import type { BashOutcome } from "../jobs/jobManager";
import { requestTimeoutErrorMessage } from "../session/bounds";
import { digestsFrom, personalPluginSource, personalResources } from "../session/personalResources";
import { projectSkillNames } from "../session/projectResources";
import {
  admits,
  LOCAL_MACHINE_ID,
  type ModelSession,
  type SessionFactory,
  type SessionSpec,
  type TaskShell,
} from "../session/session";
import { stagePluginTrees } from "../session/stagedPlugins";
import { claimStagingFolder } from "../session/stagingFolders";
import { leaveSavedEntry } from "../storage/savedPictures";
import { createWebSearchTool, runCodexSearch, servesCodexSearch } from "./codexSearch";
import { PI_CONTROL_PROFILE } from "./controlProfile";
import { type PersistentState, persistentRuntime } from "./crewPersistent";
import { speedRuntime } from "./crewSpeed";

export { PI_CONTROL_PROFILE } from "./controlProfile";

import { createEventBashTool, type EventBashInput } from "./bashTool";
import { fencedPiReadTools } from "./fencedTools";
import { insidePiTools } from "./insideTools";
import { LOCAL_CONTEXT_RESERVE } from "./ollamaStream";
import { PiOneShotSession } from "./oneShotSession";
import { gatePiCalls } from "./piGate";
import { createCrewmateResourceLoader } from "./piResourceLoader";
import { sentRequests } from "./requestClock";
import { observeRequests } from "./requestObserver";
import { PiRollingSession, recordContract } from "./rollingSession";
import { servedPaidRuntime } from "./servedPaid";
import { ServedPrefix } from "./servedPrefix";
import { endSpentRetries } from "./spentRetry";
import { guardSummaries } from "./summaryLimit";
import { piToolsOf } from "./toolSpec";
import type { ModelRuntime } from "./types";
import { answerUnansweredCalls } from "./unansweredCalls";

export {
  holdingRecoverableAttempt,
  ROOM_CUT_TEXT,
  rewriteTimedOutTurn,
  stripFailedThinking,
} from "./failedTurns";
export { refuseUnreadablePictures, toImageContents } from "./promptImages";
export { FIRSTMATE_CONTRACT_ENTRY, NO_HISTORY_ROOM_TEXT, PAST_WINDOW_TEXT } from "./rollingSession";

/** Every session's pictures stay in its file (docs/architecture.md, "Pictures in an open conversation"). */
onSavedEntry(leaveSavedEntry);

/**
 * Pi's implementation of the one session contract (`src/core/session/`):
 * the only place a Pi session is built from a `SessionSpec`. It serves the
 * three roles' shapes: the seat's rolling session and the adapted decision
 * model's one-shot question with no built-ins, and the crewmate's rolling
 * session with Pi's coding set.
 *
 * Every Pi session shares one construction discipline: the app-scoped
 * agentDir, a hand-built resource loader whose system prompt is the spec's
 * base prompt served byte for byte (with the captain's served text appended
 * after it), and the spec's tools generated as Pi custom tools. With no
 * built-ins, Pi's own are off structurally (`noTools: "builtin"`); the
 * coding set is Pi's own tools beside the spec's, with the host's
 * event-driven bash in place of Pi's blocking one when the factory has it,
 * and its loader also serves the working copy's own AGENTS.md (or
 * CLAUDE.md) and skills. The spec says the rest: the request bounds clamp
 * the model's output and Pi's retries and cap a rolling prompt's model
 * turns, the thinking level is the spec's, and a rolling record is stamped
 * with the spec's contract. The watched time bounds are not Pi's to keep:
 * the one watcher on the host's clock (`session/bounds.ts`) holds a session
 * to them and cuts a turn with `abort(failure)`. It sits behind
 * `src/core/pi/` like every other Pi touchpoint.
 */

export type PiSessionDeps = {
  /** The app-scoped Pi agentDir, never ~/.pi/agent. */
  agentDir: string;
  speedCapabilities?: (
    accountId: string | undefined,
    modelId: string,
  ) => readonly CrewSpeed[] | undefined | Promise<readonly CrewSpeed[] | undefined>;
  /** Whether an account's own list here names Persistent for a model now (`ServedModels.persistent`). */
  persistentOffered?: (
    accountId: string | undefined,
    modelId: string,
  ) => boolean | Promise<boolean>;
  /** Keeps what a reply to a faster crew request served, where replies are the provider's availability. */
  onServedSpeed?: (accountId: string, modelId: string, speed: CrewSpeed) => void;
  /** Hears a request the provider charges for and served (`servedPaidRuntime`). */
  onServedPaid?: (accountId: string, startedAt: number) => void;
  /**
   * The event-driven bash runner (R2), keyed by the spec's owner. Present,
   * the coding set's bash shadows Pi's blocking builtin: long commands
   * become background jobs whose exit arrives as the owner's next turn.
   * Absent (tests), stock bash stands.
   */
  runBash?: (input: {
    ownerId: string;
    command: string;
    cwd: string;
    background?: boolean;
    /** What the session's shell carries beyond the host's environment (`SessionSpec.shell`). */
    shell?: TaskShell;
    /** The job the command became exited (`JobManager.run`). */
    jobEnded?: (end: { jobId: string; exitCode: number | null; durationMs: number }) => void;
  }) => Promise<BashOutcome>;
  /** A summary request's provider timeout; `SUMMARY_TIMEOUT_MS` unless a test shortens it. */
  summaryTimeoutMs?: number;
};

/** Pi's coding set: the full toolset a crewmate gets - its worktree is the isolation. */
export const PI_CODING_BUILTINS = ["read", "bash", "edit", "write", "grep", "find", "ls"] as const;

/**
 * A call of one of the coding builtins, typed by the arguments Pi's own
 * definitions take - bash by the event-driven one that replaces Pi's.
 */
export type PiCodingBuiltinCall = {
  [N in (typeof PI_CODING_BUILTINS)[number]]: {
    name: N;
    args: {
      read: ReadToolInput;
      bash: EventBashInput;
      edit: EditToolInput;
      write: WriteToolInput;
      grep: GrepToolInput;
      find: FindToolInput;
      ls: LsToolInput;
    }[N];
  };
}[(typeof PI_CODING_BUILTINS)[number]];

/**
 * Pi's retry.provider.timeoutMs, forwarded to the provider SDK as the
 * request timeout of a rolling session. On a continuously streaming
 * reasoning loop this may be idle-based (the 2026-09-03 hang ran 60 minutes
 * against Pi's 5-minute httpIdleTimeoutMs default) - the spec's watched
 * request bound, on the host's clock, is the one that actually fires. A
 * summary request is sent with its own (`SUMMARY_TIMEOUT_MS`).
 */
export const PI_PROVIDER_TIMEOUT_MS = 180_000;

/**
 * The provider timeout for a local model (the dev local seat): five
 * minutes, the longest one inference is ever allowed, since a cold local
 * model can take minutes to answer at all.
 */
const LOCAL_PROVIDER_TIMEOUT_MS = 300_000;

function requestCutOf(spec: Pick<SessionSpec, "bounds">): { requestCut?: string } {
  const ms = spec.bounds?.watched?.requestTimeoutMs ?? 0;
  return ms > 0 ? { requestCut: requestTimeoutErrorMessage(ms) } : {};
}

/** Pi derives the request's output budget from model.maxTokens: a copy with the cap bounds every assistant message. */
function boundedModel<M extends { maxTokens?: number }>(
  model: M,
  maxOutput: number | undefined,
): M {
  // The catalog object itself is shared and never mutated.
  return maxOutput !== undefined &&
    typeof model.maxTokens === "number" &&
    model.maxTokens > maxOutput
    ? { ...model, maxTokens: maxOutput }
    : model;
}

function modelOf(spec: SessionSpec, runtime: ModelRuntime) {
  if (!spec.model) throw new Error("A Pi session needs a model.");
  const model = runtime.getModel(spec.model.provider, spec.model.id);
  if (!model) {
    throw new Error(`Unknown model ${spec.model.provider}/${spec.model.id}`);
  }
  return boundedModel(model, spec.bounds?.request?.maxOutputTokens);
}

async function openOneShot(
  deps: PiSessionDeps,
  spec: SessionSpec,
  runtime: ModelRuntime,
): Promise<ModelSession> {
  const request = spec.bounds?.request;
  const sessionManager = SessionManager.inMemory(spec.cwd);
  const custom = Boolean(spec.model && isCustomApiProvider(spec.model.provider));
  const settingsManager = SettingsManager.inMemory({
    ...(custom ? { cacheWarming: "off" as const } : {}),
    // One bounded call: nothing rolls, so nothing compacts. The retries are
    // the spec's: an answer that has to be fought for is one the caller is
    // better off abstaining from.
    compaction: { enabled: false },
    retry: {
      enabled: !custom,
      ...(request?.retries !== undefined ? { maxRetries: request.retries } : {}),
    },
  });

  const resourceLoader = createCrewmateResourceLoader(
    spec.instructions.base,
    () => spec.instructions.served?.text,
  );
  await resourceLoader.reload();

  const observed = observeRequests(runtime);
  const { session } = await createAgentSession({
    cwd: spec.cwd,
    agentDir: deps.agentDir,
    modelRuntime: observed.runtime,
    model: modelOf(spec, runtime),
    thinkingLevel: spec.thinking.level,
    resourceLoader,
    sessionManager,
    settingsManager,
    noTools: "builtin",
    customTools: piToolsOf(spec.tools),
  });
  sentRequests.set(session, observed.requests);
  endSpentRetries(session);
  return new PiOneShotSession(session, spec.owner);
}

/**
 * The conversation `record` resumes, or a new one. Pi's `SessionManager.open`
 * starts an empty conversation at a path with no file, under the old name,
 * so a lost file is read here, on the computer that holds it: it opens a new
 * file, whose other name tells the crew the recorded conversation could not
 * be reopened (`CrewSessions.openCrewmate`), which then serves the notice and
 * the brief.
 */
async function recordedSession(
  record: Extract<SessionSpec["shape"], { turns: "rolling" }>["record"],
  cwd: string,
): Promise<SessionManager> {
  const sessionFile = record.resume?.backend === "pi" ? record.resume.sessionFile : undefined;
  const saved =
    sessionFile !== undefined &&
    (await access(sessionFile).then(
      () => true,
      () => false,
    ));
  if (!sessionFile || !saved) return SessionManager.create(cwd, record.dir);
  const sessionManager = SessionManager.open(sessionFile, record.dir, cwd);
  // A quit in the middle of a tool call leaves it unanswered (INF-3089).
  answerUnansweredCalls(sessionManager);
  return sessionManager;
}

async function openRolling(
  deps: PiSessionDeps,
  spec: SessionSpec,
  record: Extract<SessionSpec["shape"], { turns: "rolling" }>["record"],
  binding: Extract<SessionSpec["binding"], { backend: "pi" }>,
): Promise<ModelSession> {
  const local = binding.local === true;
  const custom = Boolean(spec.model && isCustomApiProvider(spec.model.provider));
  const request = spec.bounds?.request;
  const sessionManager = await recordedSession(record, spec.cwd);

  const settingsManager = SettingsManager.inMemory({
    ...(custom ? { cacheWarming: "off" as const } : {}),
    compaction: {
      enabled: true,
      ...(local ? { reserveTokens: LOCAL_CONTEXT_RESERVE, keepRecentTokens: 4096 } : {}),
    },
    retry: {
      enabled: !custom,
      ...(request?.retries !== undefined ? { maxRetries: request.retries } : {}),
      provider: {
        timeoutMs: local ? LOCAL_PROVIDER_TIMEOUT_MS : PI_PROVIDER_TIMEOUT_MS,
      },
    },
    defaultThinkingLevel: spec.thinking.level,
  });

  // The served instructions are read through this holder at every rebuild,
  // so a re-serve only swaps what it holds (`serveInstructions`).
  const instructions = { current: spec.instructions.served };
  const resourceLoader = createCrewmateResourceLoader(
    spec.instructions.base,
    () => instructions.current?.text,
  );
  await resourceLoader.reload();

  const summaryBudget: { maxTokens: number | undefined } = { maxTokens: undefined };
  const observed = observeRequests(binding.runtime, () => summaryBudget.maxTokens);
  // A local model keeps its own bounded summaries and terminal failures.
  const summaries = local ? undefined : guardSummaries(observed.runtime, deps.summaryTimeoutMs);
  const { session } = await createAgentSession({
    cwd: spec.cwd,
    agentDir: deps.agentDir,
    modelRuntime: summaries?.runtime ?? observed.runtime,
    model: modelOf(spec, binding.runtime),
    thinkingLevel: spec.thinking.level,
    resourceLoader,
    sessionManager,
    settingsManager,
    // The built-ins stay off structurally; the session's whole surface is
    // the spec's tools (they are enabled without a `tools` allowlist).
    noTools: "builtin",
    customTools: piToolsOf(spec.tools),
  });
  sentRequests.set(session, observed.requests);
  // Resume can restore a previous medium/high from the JSONL; pin the
  // spec's level again so a grok-4.6 rebind cannot inherit an unbounded
  // effort. A per-turn session raises it for one turn only (WI-13).
  session.setThinkingLevel(spec.thinking.level);
  recordContract(sessionManager, record.stamp, instructions.current?.sha);

  endSpentRetries(session);
  return new PiRollingSession(session, {
    owner: spec.owner,
    maxModelTurns: request?.maxModelTurns ?? 0,
    servedPrefix: new ServedPrefix(),
    local,
    perTurn: spec.thinking.perTurn === true,
    compaction: spec.compaction,
    ...(spec.onRequestTokens ? { onRequestTokens: spec.onRequestTokens } : {}),
    summaryBudget,
    stripFailed: spec.bounds?.watched !== undefined,
    stamp: record.stamp,
    instructions,
    ...(summaries ? { summaries } : {}),
    ...requestCutOf(spec),
  });
}

/** A line about the person's plugins for a developer, as the Claude sessions' log keeps it. */
const notePlugins = (line: string) => console.warn(`[pi-session] ${line}`);

/**
 * A rolling session with Pi's coding set: the spec's tools beside Pi's own
 * (a tool of the spec's that shares a builtin's name replaces it, and the
 * host's bash replaces Pi's when the factory has one), in the spec's
 * record dir. With no model the spec defers to Pi, which reopens a resumed
 * session on the model and effort its record names; a model is served at
 * the spec's effort, clamped to what the model offers.
 */
async function openCoding(
  deps: PiSessionDeps,
  spec: SessionSpec,
  record: Extract<SessionSpec["shape"], { turns: "rolling" }>["record"],
  binding: Extract<SessionSpec["binding"], { backend: "pi" }>,
  staged: string | undefined,
  ownTools: readonly ToolDefinition[] = [],
  persistent?: PersistentState,
): Promise<ModelSession> {
  const request = spec.bounds?.request;
  const sessionManager = await recordedSession(record, spec.cwd);

  const custom = Boolean(spec.model && isCustomApiProvider(spec.model.provider));
  const settingsManager = SettingsManager.inMemory({
    ...(custom ? { cacheWarming: "off" as const } : {}),
    compaction: { enabled: true },
    retry: {
      enabled: !custom,
      ...(request?.retries !== undefined ? { maxRetries: request.retries } : {}),
    },
  });

  // The working copy's own AGENTS.md (or CLAUDE.md) and skills, from its
  // root alone (FI3-789).
  const projectNames = spec.personalResources ? await projectSkillNames(spec) : undefined;
  const read = projectNames
    ? personalResources(spec.personalRoot, projectNames.names, await personalPluginSource(spec))
    : undefined;
  // A plugin is served from its own files alone, staged beside the record;
  // with nowhere to stage them, or a stage that fails, no plugin is served.
  const personal = read && {
    ...read,
    plugins: staged
      ? await stagePluginTrees(read.plugins, join(staged, "plugin-files"), notePlugins).catch(
          (error: unknown) => {
            // i18n-exempt: a line in the app's own log, for a developer.
            notePlugins(`the plugin skills were not staged: ${String(error)}`);
            return [];
          },
        )
      : [],
  };
  const runbookSkills =
    spec.runbookSkills && staged
      ? await stageRunbookSkills(spec.runbookSkills, join(staged, "runbook-skills"))
      : [];
  const resourceLoader = createCrewmateResourceLoader(spec.instructions.base, undefined, {
    runbookSkills,
    cwd: spec.cwd,
    ...(spec.noRepositorySkills ? { noRepositorySkills: true as const } : {}),
    ...(spec.projectFilesSkipped ? { projectFilesSkipped: spec.projectFilesSkipped } : {}),
    ...(personal ? { personal } : {}),
  });
  await resourceLoader.reload();

  const runBash = deps.runBash;
  const inside = spec.shell?.inside;
  // Pi's own call events start and end each command; the bash runner adds
  // its exit code, or the job it became and that job's end.
  const shellCalls = new ShellCalls({ workingCopy: spec.cwd });
  // A fenced session has only reads confined to its working copy: none of
  // Pi's own set, and no shell.
  const customTools: ToolDefinition[] = [
    ...piToolsOf(spec.tools),
    ...ownTools,
    ...(spec.fenced ? fencedPiReadTools(spec.cwd) : []),
    ...(inside && !spec.fenced
      ? insidePiTools(spec.cwd, inside, () =>
          resourceLoader.getSkills().skills.map(({ baseDir }) => baseDir),
        )
      : []),
    ...(runBash && !spec.fenced
      ? [
          createEventBashTool(async (input, callId) => {
            await inside?.give();
            const outcome = await runBash({
              ownerId: spec.owner,
              command: input.command,
              cwd: spec.cwd,
              ...(input.background !== undefined ? { background: input.background } : {}),
              ...(spec.shell ? { shell: spec.shell } : {}),
              jobEnded: (end) => shellCalls.jobEnded(callId, end),
            });
            shellCalls.answered(
              callId,
              outcome.kind === "done" ? { exitCode: outcome.exitCode } : { jobId: outcome.jobId },
            );
            return outcome;
          }, spec.load),
        ]
      : []),
  ];
  const runtime = binding.runtime;
  const routedModel = spec.model ? runtime.getModel(spec.model.provider, spec.model.id) : undefined;
  const level = spec.thinking.level;
  const reasoning = routedModel
    ? clampThinkingLevel(
        routedModel,
        runtime,
        level === "off" ? undefined : level,
        spec.thinking.quick === true,
      )
    : undefined;
  // A custom tool sharing a builtin's name replaces it (R2: the event-driven
  // bash shadows Pi's blocking bash), so the builtin never competes.
  const customNames = new Set(customTools.map((tool) => tool.name));
  const builtins = spec.fenced ? [] : PI_CODING_BUILTINS.filter((name) => !customNames.has(name));
  const summaryBudget: { maxTokens: number | undefined } = { maxTokens: undefined };
  const observed = observeRequests(runtime, () => summaryBudget.maxTokens);
  const summaries = guardSummaries(observed.runtime, deps.summaryTimeoutMs);
  const { session } = await createAgentSession({
    cwd: spec.cwd,
    agentDir: deps.agentDir,
    modelRuntime: summaries.runtime,
    ...(routedModel ? { model: routedModel } : {}),
    // Model's own sends no level, as off does for a model Pi marks non-reasoning.
    ...(reasoning
      ? { thinkingLevel: reasoning.level === "default" ? "off" : reasoning.level }
      : {}),
    resourceLoader,
    sessionManager,
    settingsManager,
    // The allowlist gates custom tools too: every custom tool must be named
    // here or it is silently disabled.
    tools: [...builtins, ...customTools.map((tool) => tool.name)],
    customTools,
  });
  sentRequests.set(session, observed.requests);
  gatePiCalls(session, spec);

  if (personal && projectNames)
    sessionManager.appendCustomEntry(
      "personal-resources",
      digestsFrom(personal.digests, projectNames.partial),
    );
  endSpentRetries(session);
  return new PiRollingSession(session, {
    owner: spec.owner,
    maxModelTurns: request?.maxModelTurns ?? 0,
    servedPrefix: new ServedPrefix(),
    local: false,
    perTurn: spec.thinking.perTurn === true,
    compaction: spec.compaction,
    summaries,
    ...requestCutOf(spec),
    summaryBudget,
    stripFailed: spec.bounds?.watched !== undefined,
    stamp: record.stamp,
    instructions: { current: undefined },
    ...(reasoning ? { reasoning } : {}),
    ...(persistent
      ? { persistent: { state: persistent, opens: spec.persistent?.opens === true } }
      : {}),
    shellCalls,
  });
}

/**
 * Pi's session factory. Its exact call shape into Pi is pinned by the
 * crewmate's, the seat's and the classifier's realSession contract tests;
 * change them together.
 */
export function createPiSessionFactory(deps: PiSessionDeps): SessionFactory {
  const factory: SessionFactory = {
    backend: "pi",
    controlProfile: PI_CONTROL_PROFILE,
    open: async (spec) => {
      if (spec.machine !== LOCAL_MACHINE_ID) {
        throw new Error(`A Pi session cannot run on machine ${spec.machine}.`);
      }
      const originalBinding = spec.binding;
      // A Codex crewmate's web search runs on its own account's runtime as
      // it came, so the crewmate's speed choice never rides the search.
      const searchModel = servesCodexSearch(spec) ? spec.model : undefined;
      const searchTools =
        searchModel && originalBinding.backend === "pi"
          ? [
              createWebSearchTool((query, signal) =>
                runCodexSearch(
                  {
                    open: factory.open,
                    runtime: originalBinding.runtime,
                    ...(originalBinding.accountId ? { accountId: originalBinding.accountId } : {}),
                    machine: spec.machine,
                    owner: spec.owner,
                    model: searchModel,
                    cwd: spec.cwd,
                  },
                  query,
                  signal,
                ),
              ),
            ]
          : [];
      const persistent: PersistentState | undefined = spec.persistent ? {} : undefined;
      if (originalBinding.backend === "pi") {
        const { accountId } = originalBinding;
        const { onServedPaid } = deps;
        const fast = speedRuntime(
          accountId && onServedPaid
            ? servedPaidRuntime(originalBinding.runtime, (at) => onServedPaid(accountId, at))
            : originalBinding.runtime,
          spec,
          deps.speedCapabilities ?? (() => undefined),
          deps.onServedSpeed,
        );
        spec = {
          ...spec,
          binding: {
            ...originalBinding,
            runtime: persistent
              ? persistentRuntime(fast, spec, persistent, deps.persistentOffered ?? (() => false))
              : fast,
          },
        };
      }
      const binding = spec.binding;
      if (binding.backend !== "pi") {
        throw new Error(`A Pi session cannot serve a ${binding.backend} binding.`);
      }
      if (!admits(PI_CONTROL_PROFILE, spec.needs)) {
        throw new Error("A Pi session cannot steer the way this session needs.");
      }
      if (spec.builtins === "coding") {
        if (spec.shape.turns !== "rolling") {
          throw new Error("A Pi session serves the coding built-ins on a rolling session only.");
        }
        // The runbook skills and the person's plugins are staged in this
        // session's own folder beside its record, held until it closes
        // (INF-2054): Pi reads them where it was told they are for as long
        // as it runs.
        const staging =
          spec.runbookSkills || spec.personalResources
            ? await claimStagingFolder(spec.shape.record.dir)
            : undefined;
        try {
          const session = await openCoding(
            deps,
            spec,
            spec.shape.record,
            binding,
            staging?.dir,
            searchTools,
            persistent,
          );
          if (staging) void session.closed().then(staging.release, staging.release);
          return session;
        } catch (caught) {
          staging?.release();
          throw caught;
        }
      }
      return spec.shape.turns === "rolling"
        ? openRolling(deps, spec, spec.shape.record, binding)
        : openOneShot(deps, spec, binding.runtime);
    },
  };
  return factory;
}
