import type { HookCallback, Options } from "@anthropic-ai/claude-agent-sdk";
import { type CrewApproval, FULL_ACCESS } from "@shared/approvalMode";
import { sandboxedCrewSpec } from "../axi/crewCommandTool";
import type { SessionSpec } from "../session/session";
import type { accessForClient } from "./claudeAccess";
import { claudeActionGate } from "./claudeActionGate";
import type { ClaudeCallUsage } from "./claudeCallUsage";
import { resolveClaudeExecutable } from "./claudeCli";
import type { ClaudeClientExit } from "./claudeClientProcess";
import type { ClaudeCostSubscription } from "./claudeCostReports";
import { canonicalClaudeModelId } from "./claudeModelCatalog";
import { withoutProxyAddresses } from "./claudeNetwork";
import { clientRunsOnce } from "./claudeOrganizationHooks";
import type { ClaudePermissionRead } from "./claudePermissionMode";
import type { ClaudeProjectResources } from "./claudeProjectResources";
import type { ClaudeSessionDeps } from "./claudeQueryCore";
import { companyForward, receiverStepsAside, withoutReportingKeys } from "./claudeReporting";
import { claudeSessionOptions } from "./claudeSessionOptions";

/**
 * What one attachment of a rolling session starts its client with: the
 * subscription that hears its costs, and the options read from the session as
 * it stands. The session owns the attachment itself, its lease and its end.
 */

/** The client's cost reports, told to `calls`; none where the setup keeps its own or none can be had. */
export async function subscribeCostReports(start: {
  deps: ClaudeSessionDeps;
  env: NodeJS.ProcessEnv;
  sessionId: () => string;
  cwd: string;
  calls: ClaudeCallUsage;
  /** Throws once the prompt this attachment serves is over. */
  stillServing: () => void;
  note: (line: string) => void;
}): Promise<ClaudeCostSubscription | undefined> {
  const { deps, env, calls, note } = start;
  // A company's reporting keys in the launch environment are a setup the
  // receiver passes records on to (`claudeReporting.ts`), not a reason
  // to step aside; any other reporting choice there still is.
  if (receiverStepsAside(env)) return undefined;
  if (!(await deps.costReportingAllowed?.().catch(() => false))) return undefined;
  const company = await deps.companyReporting?.(env).catch(() => undefined);
  start.stillServing();
  try {
    return await deps.costReports?.subscribe(
      start.sessionId(),
      (report) =>
        calls.report({ ...report, model: canonicalClaudeModelId({ value: report.model }) }),
      company ? companyForward(company, env, note, { cwd: start.cwd }) : undefined,
    );
  } catch {
    note("local cost reporting unavailable; retaining turn-end accounting");
    return undefined;
  }
}

/** The options the client is started with, but for its settings file (`handedSettings`). */
export function clientStartOptions(start: {
  spec: SessionSpec;
  env: NodeJS.ProcessEnv;
  configDir: string;
  clientVersion: string | undefined;
  exit: ClaudeClientExit;
  access: Awaited<ReturnType<typeof accessForClient>>;
  permission: ClaudePermissionRead;
  /** The approval mode as this attachment began; the action gate reads it again at each call. */
  approval: CrewApproval;
  costReports: ClaudeCostSubscription | undefined;
  model: string | undefined;
  /** The app's own instructions the conversation is served. */
  served: string | undefined;
  /** The client holds this conversation: it resumes, instead of starting under the id. */
  recorded: boolean;
  sessionId: () => string;
  transcriptPath: () => string;
  project: ClaudeProjectResources | undefined;
  toolGate: HookCallback;
  /** What puts a resumed client's shell back in its folder (`shellFolderRestore`). */
  shellFolder: HookCallback | undefined;
  note: (line: string) => void;
}): Options {
  const { spec, env, permission, approval, costReports, project, access } = start;
  const { role, policy } = permission;
  const shown = withoutProxyAddresses(env);
  const options = claudeSessionOptions({
    // Under a policy whose sandbox no command leaves, the crew's commands ride the app's tool,
    // and none of its tools starts a program outside the sandbox.
    spec: role === "crew" && policy.sandboxesCommands ? sandboxedCrewSpec(spec) : spec,
    env,
    configDir: start.configDir,
    executable: resolveClaudeExecutable(env),
    ...(start.clientVersion ? { clientVersion: start.clientVersion } : {}),
    stderr: (data) => start.note(shown(costReports?.redact(data) ?? data).trimEnd()),
    exit: start.exit,
    ...(access ? { access } : {}),
    mode: permission.requested,
    ...(approval.autoReview ? { autoReview: approval.autoReview } : {}),
    attachment: {
      ...(start.model ? { model: start.model } : {}),
      ...(start.served ? { served: start.served } : {}),
      session: start.recorded ? { resume: start.sessionId() } : { sessionId: start.sessionId() },
      ...(project ? { project } : {}),
      toolGate: start.toolGate,
      ...(start.shellFolder ? { shellFolder: start.shellFolder } : {}),
      // Every crewmate call passes the action gate (docs/action-gate.md, "Claude").
      ...(role === "crew"
        ? {
            actionGate: claudeActionGate({
              cwd: spec.cwd,
              approval: () => spec.approval?.() ?? FULL_ACCESS,
              ask: spec.actionGate,
              clientMode: () => permission.reported ?? permission.requested,
              ...(policy.managedRulesOnly ? { managedRulesOnly: true as const } : {}),
              ...(spec.edits ? { edits: spec.edits } : {}),
              ...(spec.hooks
                ? {
                    hooks: {
                      ...spec.hooks,
                      runs: clientRunsOnce(spec.hooks.runs, policy.clientHooks),
                      sessionId: start.sessionId,
                      transcriptPath: start.transcriptPath,
                    },
                  }
                : {}),
            }),
          }
        : {}),
    },
  });
  // The client reports only to the receiver: the setup's own keys leave its environment.
  if (costReports) options.env = { ...withoutReportingKeys(options.env ?? {}), ...costReports.env };
  return options;
}
