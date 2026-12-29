import {
  type CanUseTool,
  type HookCallback,
  type Options,
  SYSTEM_PROMPT_DYNAMIC_BOUNDARY,
} from "@anthropic-ai/claude-agent-sdk";
import type { AutoReviewRules } from "@shared/approvalMode";
import { appCommandForTool } from "../axi/appToolRegistry";
import { seatCommandWords } from "../axi/seatRegistry";
import { hostPlatform } from "../platform";
import { compactionNow, SESSION_COMPACTION } from "../session/compaction";
import type { SessionCompaction, SessionSpec } from "../session/session";
import type { BoundTool } from "../session/tools";
import { CLAUDE_SEAT_TOOL_SERVER } from "../storage/sessionReader";
import { type ClientClaudeAccess, carriedAccess } from "./claudeAccess";
import { claudeEnvFor, compareVersions } from "./claudeCli";
import { type ClaudeClientExit, claudeClientSpawn } from "./claudeClientProcess";
import {
  CLAUDE_REMOVED_CLIENT_TOOLS,
  CLAUDE_WEB_SEARCH_TOOL,
  claudeKeptClientSkills,
  claudeSkillHooksGate,
  claudeWebSearchGate,
  claudeWebSearchResults,
} from "./claudeClientTools";
import { CLAUDE_FENCED_TOOLS, claudeFenceHook } from "./claudeFence";
import { type ClaudeRequestedMode, claudeAutoAskRefusal } from "./claudePermissionMode";
import {
  type ClaudeProjectResources,
  claudeProjectInstructionsText,
  stagedSkillPlugins,
} from "./claudeProjectResources";
import { claudeToolNameHint, claudeToolServer } from "./claudeTaskTools";
import {
  CLAUDE_FIRSTMATE_MCP_OUTPUT_TOKENS,
  CLAUDE_FIRSTMATE_TOOL_RESULT_CHARACTERS,
} from "./claudeToolResults";
import { claudeCodingReasoning } from "./reasoning";

/**
 * The exact options a Claude session's query hands the SDK, and the client
 * settings and environment they carry: the backend's one Claude touchpoint
 * for both session shapes (`claudeRollingSession.ts`,
 * `claudeOneShotSession.ts`), pure and built from the spec alone.
 */

/**
 * Anthropic's legacy extended-thinking floor. A fixed thinking budget
 * must fit below `max_tokens`; newer adaptive models may still think
 * when asked to disable it.
 */
const CLAUDE_THINKING_FLOOR_TOKENS = 1024;

/**
 * The client's documented switch for its auto memory, set on every session
 * (FI3-795). Left on, the client keeps notes per project in the person's
 * Claude folder (`projects/<the working copy's main checkout>/memory/`),
 * serves their index to every session started there and, in the coding
 * preset, tells the model to write more, whatever `settingSources` says:
 * measured on the installed 2.1.288 and the SDK's 2.1.234, the crewmate, the
 * seat and the question were each served a planted index. Those notes are
 * the person's own Claude setup, and the project's own knowledge lives in
 * its committed instructions (`claudeAutoMemory.integration.test.ts`).
 *
 * The client's documented switch for its terminal title is set beside it:
 * it also skips the background request in which the client asks a small
 * model to name the session from its first words. Left on, every session
 * the app starts - the seat, a crewmate, the reply check - spent one more
 * request at its first turn on a title nothing reads (measured on the SDK's
 * own 2.1.234: two requests for a first prompt of a few words without it,
 * one with it).
 * `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC` skips the same request, so the
 * boxed client the tests and the local scoreboard run, which sets it, never
 * shows the difference; the seat's and the classifier's option tests hold
 * the switch itself.
 */
export const CLAUDE_SESSION_ENV = {
  CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1",
  CLAUDE_CODE_DISABLE_TERMINAL_TITLE: "1",
} as const;

/**
 * The client's documented attribution setting, handed to every coding
 * session as flag settings (the captain, 2026-10-15: "disable commit and PR
 * author attribution for all claude crewmates in infinitary (it's a claude
 * setting)"). Left to its default the client has the model end each commit
 * message with a `Co-Authored-By` trailer and each pull request description
 * with a "Generated with Claude Code" line; empty text hides both
 * (`claudeAttribution.integration.test.ts`). Flag settings are the app's
 * own layer, so the person's own Claude settings stay unread, but for the
 * token command, address and gateway headers a session is handed
 * (`claudeAccess.ts`) and the proxy and certificate authority in its
 * environment (`claudeNetwork.ts`).
 */
export const CLAUDE_CODING_SETTINGS = { attribution: { commit: "", pr: "" } } as const;

/**
 * The longest time limit a coding session's command may ask for (the
 * captain, 2026-11-04, INF-2490 and INF-2225's lost runs: "change highest to
 * 3 days, not 24 which is too much"). The client counts a command's limit
 * from its start, so a heavy run waiting in its computer's line
 * (docs/heavy-runs.md) spends its limit while it waits; left to its default
 * the client stops a background command after 2 hours at most.
 */
export const CLAUDE_COMMAND_TIME_CEILING_MS = 3 * 24 * 60 * 60 * 1000;

/**
 * The client's documented ceiling on a command's time limit, handed to
 * every coding session over any value the host's shell has. The client
 * honors a command's own limit up to it, so a heavy run started with a
 * 3-day limit is not stopped at the 30-minute background default
 * (`claudeCommandTimeLimit.integration.test.ts`). The default itself,
 * `BASH_DEFAULT_TIMEOUT_MS`, stays the client's own: it is also the
 * 2-minute limit of every ordinary command started without one.
 */
export const CLAUDE_CODING_ENV = {
  BASH_MAX_TIMEOUT_MS: String(CLAUDE_COMMAND_TIME_CEILING_MS),
} as const;

/**
 * The client's documented time after which it moves a coding session's own
 * foreground shell command to its background, where the command goes on and
 * is announced when it ends, so no command holds the turn, and every message
 * to it, for longer (outside request #1246). A helper agent's command is
 * never moved by it.
 */
export const CLAUDE_TURN_FREED_ENV = {
  CLAUDE_CODE_AUTO_BACKGROUND_TIMEOUT_MS: "120000",
} as const;

/**
 * The first client whose move keeps the rest of a command's own time limit.
 * Measured on published clients: from it on, every one tried keeps an ask of
 * 40 minutes, 2 hours or 3 days. 2.1.353 and, back to 2.1.285, every one
 * tried leaves a moved command 30 minutes whatever it asked for, which
 * would stop a heavy run that asked for 3 days, and older ones never move a
 * loop (before 2.1.260) or a command that starts with `sleep` (before
 * 2.1.349).
 */
export const CLAUDE_TURN_FREED_FROM = "2.1.354";

/** Whether the app hands this client `CLAUDE_TURN_FREED_ENV`; one of unknown version is not. */
export function claudeFreesTurn(version: string | undefined): boolean {
  return version !== undefined && compareVersions(version, CLAUDE_TURN_FREED_FROM) >= 0;
}

/** Claude clamps this to its model window, then subtracts output room and a 13k buffer. */
const CLAUDE_COMPACTION_SETTINGS = claudeCompactionSettings(SESSION_COMPACTION);

/**
 * The client's own window for a rule: its point plus the first mate's 8,192
 * answer allowance and the client's 13,000 buffer. Price steps are Pi's to
 * read, so only the ceiling crosses; a rule with none (each model's limit)
 * leaves the client's window at the model's own.
 */
export function claudeCompactionSettings(compaction: SessionCompaction | undefined): {
  autoCompactEnabled: true;
  autoCompactWindow?: number;
} {
  const point = compaction?.maxContextTokens;
  return {
    autoCompactEnabled: true,
    ...(point === undefined ? {} : { autoCompactWindow: point + 8192 + 13_000 }),
  };
}

/** A person's client switches must not disable or enlarge the app's compaction budget. */
function claudeSessionEnv(base?: NodeJS.ProcessEnv, configDir?: string): NodeJS.ProcessEnv {
  const env = claudeEnvFor(base, configDir);
  for (const key of [
    "DISABLE_COMPACT",
    "DISABLE_AUTO_COMPACT",
    "CLAUDE_CODE_AUTO_COMPACT_WINDOW",
    "CLAUDE_AUTOCOMPACT_PCT_OVERRIDE",
    "CLAUDE_CODE_BLOCKING_LIMIT_OVERRIDE",
  ])
    delete env[key];
  return env;
}

/**
 * The client's switches that write a session's prompt cache for five
 * minutes instead of one hour, handed only to a one-shot question that asks
 * for it (`SessionSpec.promptCache`). The installed 2.1.346 honors either;
 * older clients, such as the SDK's bundled one, know only
 * `FORCE_PROMPT_CACHING_5M`, so both go. A client that knows neither writes
 * its own lifetime, as before (docs/claude-client.md, "The prompt cache's
 * lifetime").
 */
export const CLAUDE_FIVE_MINUTE_CACHE_ENV = {
  CLAUDE_CODE_PROMPT_CACHE_TTL: "5m",
  FORCE_PROMPT_CACHING_5M: "1",
} as const;

/** The client's own words a rolling session turns on: the idle signal the settle rule reads. */
export const CLAUDE_ROLLING_ENV = { CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS: "1" } as const;

export {
  CLAUDE_FIRSTMATE_MCP_OUTPUT_TOKENS,
  CLAUDE_FIRSTMATE_TOOL_RESULT_CHARACTERS,
} from "./claudeToolResults";

/**
 * The client's documented switch that keeps its per-turn extras off the
 * seat: without it the installed 2.1.283 tells a seat that ran a few tool
 * calls without a word that "the user hasn't heard from you"
 * (`silent_turn_reminder`), and counts down a token budget after every
 * request. The Firstmate's turn ends with brief output by contract, and its
 * captain speaks only through the app. What the switch cannot reach - the
 * start-of-session `environment`, `model`, `session_context` and `date` -
 * is the accepted exposure in docs/claude-client.md, and
 * `claudeToolSurface.test.ts` holds the set on the real client. A coding
 * session keeps the client's extras: they are its own coding aids.
 */
export const CLAUDE_SEAT_ENV = {
  CLAUDE_CODE_DISABLE_ATTACHMENTS: "1",
  MAX_MCP_OUTPUT_TOKENS: String(CLAUDE_FIRSTMATE_MCP_OUTPUT_TOKENS),
} as const;

/** The priority a steer rides; measured, see the module comment. */
export const CLAUDE_STEER_PRIORITY = "next" as const;

type ClaudeSessionOptionsInput = {
  spec: SessionSpec;
  /** The host environment; the client's own is derived from it. */
  env: NodeJS.ProcessEnv;
  /** The account's config folder, which the client's environment names (`claudeEnvFor`). */
  configDir?: string;
  executable: string | undefined;
  /** The client's version, where it was read (`claudeFreesTurn`). */
  clientVersion?: string;
  stderr: (data: string) => void;
  /**
   * Where the session learns when the client this query spawns has exited:
   * its stream can end before then (`claudeClientProcess.ts`).
   */
  exit?: ClaudeClientExit;
  /**
   * The person's own Claude Code token command, address and gateway headers,
   * the only keys of their settings a session is handed (`claudeAccess.ts`);
   * their usage reporting setup goes to the app's receiver instead
   * (`claudeReporting.ts`).
   */
  access?: ClientClaudeAccess;
  /**
   * The permission mode the client's policy allows this session to ask for
   * (`claudeRequestedMode`); bypass when left out.
   */
  mode?: ClaudeRequestedMode;
  /**
   * The administrator's review rules for the client's own auto-mode
   * reviewer (docs/managed-policy.md, "Approval modes"), passed as the flag
   * settings' `autoMode`, the shape the client reads them in; only a
   * session asking for auto mode carries them.
   */
  autoReview?: AutoReviewRules;
  /**
   * A rolling session's client attachment: the model it asks for (never
   * one the client swapped in), the captain's text served right now, and
   * whether it resumes the recorded session or starts one under the
   * session's id.
   */
  attachment?: {
    model?: string;
    served?: string;
    session: { resume: string } | { sessionId: string };
    /** A coding session's working copy: its instruction file and staged skills. */
    project?: ClaudeProjectResources;
    /** Asked before each tool call the client would run: the safe stop's gate (`stopSafely`). */
    toolGate?: HookCallback;
    /** A resume's shell folder put back before its first command (`shellFolderRestore`). */
    shellFolder?: HookCallback;
    /**
     * A crewmate's action gate (`claudeActionGate`, docs/action-gate.md):
     * its hook before every call, and its answer to the client's prompts.
     */
    actionGate?: { hook: HookCallback; canUseTool: CanUseTool; after?: HookCallback };
  };
};

/**
 * The allow rule for every tool on the app's own server. Bypass already lets
 * them run; under a Claude Code policy that turns bypass off
 * (`permissions.disableBypassPermissionsMode`) a session of the app's own
 * tools asks for ask-first mode, where only an allow rule lets a call run
 * without a yes nobody can give (docs/claude-client.md, "A policy that turns
 * bypass off"). A policy that accepts only its own rules
 * (`allowManagedPermissionRulesOnly`) ignores it, so such a session asks for
 * auto mode instead (`claudeRequestedMode`).
 */
export const CLAUDE_TOOL_SERVER_RULE = `mcp__${CLAUDE_SEAT_TOOL_SERVER}`;

/**
 * The review rules as the client's `autoMode` setting: each list the policy
 * set, and none it left empty, so the client's own defaults stay for those.
 */
export function autoModeSettings(rules: AutoReviewRules): { autoMode: Partial<AutoReviewRules> } {
  return {
    autoMode: Object.fromEntries(Object.entries(rules).filter(([, list]) => list.length > 0)),
  };
}

/**
 * The mode a session asks for, and what goes with it: bypass needs the
 * SDK's own acknowledgement and takes no prompt answerer: the SDK approves
 * a call a managed `ask` rule holds whenever bypass has one, so with none
 * the client refuses that call itself. A crewmate's prompts in auto and
 * ask-first mode are answered by its action gate (`gate`). A session of the
 * app's own tools in auto mode answers every prompt with a refusal that
 * says why (`claudeAutoAskRefusal`); in ask-first mode it passes nothing
 * more, and the client refuses a call no allow rule covers on its own.
 */
function permissionOptions(
  mode: ClaudeRequestedMode,
  gate: CanUseTool | undefined,
): Pick<Options, "permissionMode" | "allowDangerouslySkipPermissions" | "canUseTool"> {
  if (mode === "bypassPermissions")
    return { permissionMode: mode, allowDangerouslySkipPermissions: true };
  const answer = gate ?? (mode === "auto" ? claudeAutoAskRefusal() : undefined);
  return { permissionMode: mode, ...(answer ? { canUseTool: answer } : {}) };
}

/**
 * The app's in-process server for the spec's tools, served always-load, with
 * the result length the client serves whole when one is given.
 */
function toolServer(
  tools: readonly BoundTool[],
  wholeResultCharacters?: number,
): Options["mcpServers"] {
  return { [CLAUDE_SEAT_TOOL_SERVER]: claudeToolServer(tools, wholeResultCharacters) };
}

/**
 * The hooks a session's query carries: the safe stop's gate when it has one,
 * a resume's shell folder restore when it has one, and, for a session
 * serving the app's tools, the full name, or the command, back for a call
 * of one by its own name (`claudeToolNameHint`), and, while hooks are on
 * beside a staged skill, the gate that refuses a skill declaring hooks
 * (`claudeSkillHooksGate`), and the session's own summary instructions
 * before each fold (`claudeSummaryInstructions`). The client asks the app's
 * own hooks even with `disableAllHooks`: that switch turns off the hooks
 * settings, plugins and skills declare.
 */
/**
 * How long the client waits for the gate's callbacks, in seconds: a timer's
 * longest delay. A callback the client gives up on lets its call run, so the
 * gate's own wait - a person's hooks for up to 10 minutes each, a reviewer,
 * or the captain's yes - ends it, never the client's own 600-second default.
 */
const GATE_HOOK_TIMEOUT_SECONDS = 2_147_483;

/** The command each app tool the session holds runs as, by tool name: a crewmate's own, or the first mate's. */
function commandsByTool(spec: SessionSpec): ReadonlyMap<string, string> {
  return new Map(
    (spec.appCommands ?? []).flatMap(({ name }) => {
      if (spec.builtins !== "coding") {
        const words = seatCommandWords(name);
        return words ? [[name, words] as const] : [];
      }
      const entry = appCommandForTool(name);
      return entry ? [[name, `${entry.command} ${entry.verb}`] as const] : [];
    }),
  );
}

function sessionHooks(
  { tools, commands }: { tools: readonly BoundTool[]; commands?: ReadonlyMap<string, string> },
  toolGate?: HookCallback,
  fence?: HookCallback,
  shellFolder?: HookCallback,
  skillHooks?: HookCallback,
  searchGate?: HookCallback,
  actionGate?: HookCallback,
  afterGate?: HookCallback,
  summaryInstructions?: string,
): Pick<Options, "hooks"> {
  const gates = [
    ...(fence ? [fence] : []),
    ...(skillHooks ? [skillHooks] : []),
    ...(searchGate ? [searchGate] : []),
    ...(toolGate ? [toolGate] : []),
    ...(actionGate ? [actionGate] : []),
    ...(shellFolder ? [shellFolder] : []),
  ];
  const hooks: NonNullable<Options["hooks"]> = {
    ...(gates.length > 0
      ? { PreToolUse: [{ hooks: gates, timeout: GATE_HOOK_TIMEOUT_SECONDS }] }
      : {}),
    ...(tools.length > 0 || commands?.size
      ? { PostToolBatch: [{ hooks: [claudeToolNameHint(tools, commands)] }] }
      : {}),
    ...(afterGate
      ? { PostToolUse: [{ hooks: [afterGate], timeout: GATE_HOOK_TIMEOUT_SECONDS }] }
      : {}),
    ...(summaryInstructions
      ? { PreCompact: [{ hooks: [claudeSummaryInstructions(summaryInstructions)] }] }
      : {}),
  };
  return Object.keys(hooks).length > 0 ? { hooks } : {};
}

/**
 * A fold's own instructions. The client adds a PreCompact hook's
 * `systemMessage` to the end of its summary prompt, under "Additional
 * Instructions", on the automatic fold as on `/compact`. Instructions that
 * only the system prompt carries reach the fold too, but a model folding a
 * conversation near 300,000 tokens long follows the prompt's own nine
 * sections instead (docs/claude-client.md, "The first mate's summary").
 */
export function claudeSummaryInstructions(instructions: string): HookCallback {
  return async () => ({ systemMessage: instructions });
}

/**
 * The exact options a session's query hands the SDK, from its spec (and, for
 * a rolling session, its attachment) alone. Its call shape is the backend's
 * one Claude touchpoint, pinned by the seat's and the question's tests;
 * change them together.
 */
export function claudeSessionOptions(input: ClaudeSessionOptionsInput): Options {
  const { spec } = input;
  const access = carriedAccess(input.access);
  const request = spec.bounds?.request;
  const level = spec.thinking.level;
  const attachment = input.attachment;
  const opened = claudeCodingReasoning(spec).level;
  const codingEffort = opened === "default" ? undefined : opened;
  // The spec's output cap, in the client's own terms, and the one backend
  // rule it brings: a legacy thinking budget must fit below the cap, so a
  // cap at or under that floor requests thinking off.
  const maxOutput = request?.maxOutputTokens;
  const outputCap =
    maxOutput !== undefined ? { CLAUDE_CODE_MAX_OUTPUT_TOKENS: String(maxOutput) } : {};
  const thinks =
    level !== "off" && !(maxOutput !== undefined && maxOutput <= CLAUDE_THINKING_FLOOR_TOKENS);
  if (spec.shape.turns === "rolling") {
    if (!attachment) throw new Error("A rolling Claude session attaches with a session.");
    const coding = spec.builtins === "coding";
    const fenced = coding && spec.fenced === true;
    const project = attachment.project;
    // A fenced session stages no skill: a plugin can bring hooks and servers
    // of its own.
    const skillPlugins = coding && !fenced ? stagedSkillPlugins(project) : [];
    const staged = skillPlugins.length > 0;
    const toolsPlugin = coding && !fenced ? project?.toolsPlugin : undefined;
    // No hook a skill declares runs: the session turns every hook off when a
    // staged skill declares one, or when the tools plugin is missing, since
    // that switch also stops the plugin's own module (`claudeClientTools.ts`).
    const hooksOff = staged && (!toolsPlugin || project?.skillHooks !== false);
    return {
      cwd: spec.cwd,
      // The app spawns the client, so the session knows when it has exited;
      // on macOS and Linux, what it starts for a coding session is that
      // task's process root.
      spawnClaudeCodeProcess: claudeClientSpawn({
        stderr: input.stderr,
        ...(coding && hostPlatform() !== "win32" ? { owner: spec.owner } : {}),
        ...(input.exit ? { exit: input.exit } : {}),
      }),
      // The account's own login and nothing ambient, the person's own token
      // command, address and gateway headers, none of their Claude notes,
      // plus the session state events the settle rule reads, the output
      // bound, for the seat none of the client's per-turn extras, and for a
      // coding session the longest command time limit and, on a client that
      // keeps it, the time a command may hold the turn.
      env: {
        ...claudeSessionEnv(input.env, input.configDir),
        ...access.env,
        ...CLAUDE_SESSION_ENV,
        ...CLAUDE_ROLLING_ENV,
        ...(coding ? CLAUDE_CODING_ENV : CLAUDE_SEAT_ENV),
        ...(coding && claudeFreesTurn(input.clientVersion) ? CLAUDE_TURN_FREED_ENV : {}),
        ...outputCap,
        // The client keeps its scratch in `<CLAUDE_CODE_TMPDIR>/claude-<uid>`,
        // else in /tmp, and never removes it; it ignores TMPDIR.
        ...(spec.scratch !== undefined ? { CLAUDE_CODE_TMPDIR: spec.scratch } : {}),
      },
      // The person's own Claude configuration is not the app's: a session
      // imports no settings source on any machine. Of the person's own
      // settings only the token command, address and gateway headers reach
      // it (`carriedAccess`), a company's usage reporting setup is passed on
      // by the app's receiver (`claudeReporting.ts`), their proxy and
      // certificate authority come through `claudeNetwork.ts`, and an
      // organization's
      // managed settings reach the client whatever this says. Nor is a
      // project's configuration the app's: its settings
      // file would bring its hooks, permission rules and environment, so a
      // coding session is handed its working copy's instructions and skills
      // instead (`claudeProjectResources.ts`).
      settingSources: [],
      // With the coding set, the client's own coding prompt with the role's
      // appended, then the working copy's instruction file. The client's own
      // working-folder and git block goes in the first message instead, so
      // the prompt is the same bytes for every task of a setup and the next
      // one reads it from the cache. Without the coding set, the
      // byte-stable prompt is the cached static prefix and the captain's own
      // instructions follow the boundary (docs/sequences.md).
      systemPrompt: coding
        ? {
            type: "preset",
            preset: "claude_code",
            excludeDynamicSections: true,
            append: [
              spec.instructions.base,
              ...(project?.instructions
                ? [claudeProjectInstructionsText(project.instructions)]
                : []),
              ...(project?.skippedText ? [project.skippedText] : []),
              ...(project?.personalInstructions ? [project.personalInstructions] : []),
            ].join("\n\n"),
          }
        : [
            spec.instructions.base,
            SYSTEM_PROMPT_DYNAMIC_BOUNDARY,
            ...(attachment.served ? [attachment.served] : []),
          ],
      // With the coding set, the client serves its own tools (none named is
      // all of them). Without it, no built-in tool at all:
      // the session's whole surface is the spec's own typed tools
      // (docs/orchestrator-contract.md).
      // A fenced session gets only the client's reads, each confined to its
      // working copy by the fence hook (`claudeFenceHook`).
      // The rest of the coding set's client tools: the ones a crewmate never
      // gets are removed, and the tools plugin sends each one off the kept
      // list by name only (`claudeClientTools.ts`).
      ...(fenced ? { tools: [...CLAUDE_FENCED_TOOLS] } : coding ? {} : { tools: [] }),
      ...(coding && !fenced
        ? {
            // Off with Claude's row of the Web search list, or where the
            // app's routed `web_search` serves the session (docs/web-search.md).
            disallowedTools: [
              ...CLAUDE_REMOVED_CLIENT_TOOLS,
              ...(spec.providerSearch === false ? [CLAUDE_WEB_SEARCH_TOOL] : []),
            ],
            // Every staged project, personal, plugin and runbook skill plus the
            // two bundled client skills crewmates use, so every other bundled
            // skill and any new one stays off (`claudeClientTools.ts`); omitted
            // when a staged skill has no SDK-acceptable alias so the session
            // still starts and keeps its staged skills.
            ...(project?.keepAllSkills
              ? {}
              : { skills: claudeKeptClientSkills(project?.stagedSkills) }),
          }
        : {}),
      // The spec's tools, served always-load, when it has any; the seat's
      // whole band reaches it, since it has no tool to open a saved result.
      ...(spec.tools.length > 0
        ? {
            mcpServers: toolServer(
              spec.tools,
              coding ? undefined : CLAUDE_FIRSTMATE_TOOL_RESULT_CHARACTERS,
            ),
            allowedTools: [CLAUDE_TOOL_SERVER_RULE],
          }
        : {}),
      // Only the app's tool server: nothing of the person's mounts.
      strictMcpConfig: true,
      // The working copy's skills, listed as `project:<skill>`, and the
      // app's tools plugin; no hook a skill declares runs: the app's session
      // runs no project code of its own.
      ...(staged || toolsPlugin
        ? {
            plugins: [...skillPlugins, ...(toolsPlugin ? [toolsPlugin] : [])].map((path) => ({
              type: "local" as const,
              path,
            })),
          }
        : {}),
      // A coding session's commits and pull requests carry no attribution,
      // and no hook a skill declares runs. When the person set a token
      // command up for Claude Code, the setting that runs it rides along.
      settings: {
        ...access.settings,
        ...claudeCompactionSettings(compactionNow(spec.compaction) ?? SESSION_COMPACTION),
        ...(coding ? CLAUDE_CODING_SETTINGS : {}),
        ...(hooksOff ? { disableAllHooks: true } : {}),
        ...(input.mode === "auto" && input.autoReview ? autoModeSettings(input.autoReview) : {}),
      },
      // The app's tools are its own and typed, and a coding session works
      // alone in its own worktree - the isolation Pi's has (docs/architecture.md
      // section 4: social and a worktree, not a filesystem jail) - so there
      // is nothing to ask about, unless the client's policy forbids bypass
      // (docs/harness-policies.md).
      ...permissionOptions(input.mode ?? "bypassPermissions", attachment.actionGate?.canUseTool),
      includePartialMessages: true,
      // Set the coding level on the query itself: the per-turn update skips
      // it when the recorded effort already matches the requested level.
      ...(coding
        ? codingEffort
          ? { effort: codingEffort }
          : {}
        : level !== "off"
          ? { effort: level }
          : {}),
      ...(coding || thinks ? {} : { thinking: { type: "disabled" as const } }),
      ...(request?.maxModelTurns !== undefined ? { maxTurns: request.maxModelTurns } : {}),
      ...(attachment.model ? { model: attachment.model } : {}),
      ...sessionHooks(
        { tools: spec.tools, commands: commandsByTool(spec) },
        attachment.toolGate,
        fenced ? claudeFenceHook(spec.cwd) : undefined,
        attachment.shellFolder,
        staged && !hooksOff
          ? claudeSkillHooksGate(
              skillPlugins,
              project?.skillsPlugin ? { plugin: project.skillsPlugin, cwd: spec.cwd } : undefined,
            )
          : undefined,
        coding && !fenced && typeof spec.providerSearch === "function"
          ? claudeWebSearchGate(spec.providerSearch)
          : undefined,
        attachment.actionGate?.hook,
        attachment.actionGate?.after,
        spec.summaryInstructions,
      ),
      ...("resume" in attachment.session
        ? { resume: attachment.session.resume }
        : { sessionId: attachment.session.sessionId }),
      ...(input.executable ? { pathToClaudeCodeExecutable: input.executable } : {}),
      stderr: input.stderr,
      // The client acknowledges each pushed message, by its uuid, as a turn
      // takes it in.
      extraArgs: { "replay-user-messages": null },
    };
  }
  return {
    cwd: spec.cwd,
    // The app spawns the client, so the session knows when it has exited.
    spawnClaudeCodeProcess: claudeClientSpawn({
      stderr: input.stderr,
      ...(input.exit ? { exit: input.exit } : {}),
    }),
    // The account's own login and nothing ambient, the person's own token
    // command, address and gateway headers, none of their Claude notes, plus
    // the output bound.
    env: {
      ...claudeSessionEnv(input.env, input.configDir),
      ...access.env,
      ...CLAUDE_SESSION_ENV,
      // A one-shot without an explicit bound uses the client's allowance,
      // never an answer-only cap inherited from the shell (INF-1451).
      CLAUDE_CODE_MAX_OUTPUT_TOKENS: undefined,
      ...outputCap,
      ...(spec.promptCache === "5m" ? CLAUDE_FIVE_MINUTE_CACHE_ENV : {}),
    },
    settings: { ...access.settings, ...CLAUDE_COMPACTION_SETTINGS },
    // The person's own Claude configuration is not the app's, but for the
    // token command, address and gateway headers above and the proxy and
    // certificate authority in the environment (`claudeNetwork.ts`).
    settingSources: [],
    // The spec's instruction is the only system prompt the app supplies: no
    // preset (the client still adds its identity line).
    systemPrompt: spec.instructions.base,
    // No built-in tool: the model answers from what it was given, and can
    // reach only the spec's own tools, when it has any.
    tools: [],
    ...(spec.tools.length > 0
      ? {
          mcpServers: toolServer(spec.tools),
          allowedTools: [CLAUDE_TOOL_SERVER_RULE],
          ...permissionOptions(input.mode ?? "bypassPermissions", undefined),
        }
      : {}),
    ...sessionHooks({ tools: spec.tools }),
    // A search for the app: the client's WebSearch is its one tool, and each
    // search's pages are read off the tool's output (docs/web-search.md).
    ...(spec.clientSearch
      ? {
          tools: [CLAUDE_WEB_SEARCH_TOOL],
          allowedTools: [CLAUDE_WEB_SEARCH_TOOL],
          permissionMode: "bypassPermissions" as const,
          allowDangerouslySkipPermissions: true,
          hooks: {
            PostToolUse: [{ hooks: [claudeWebSearchResults(spec.clientSearch.onResult)] }],
          },
        }
      : {}),
    strictMcpConfig: true,
    ...(request?.maxModelTurns !== undefined ? { maxTurns: request.maxModelTurns } : {}),
    ...(level !== "off" ? { effort: level } : {}),
    // Request no extended thinking when an explicit cap leaves it no room.
    // Newer models may still think; the question preset supplies no cap.
    ...(thinks ? {} : { thinking: { type: "disabled" as const } }),
    // One bounded call leaves no transcript behind.
    persistSession: false,
    ...(spec.model ? { model: spec.model.id } : {}),
    ...(input.executable ? { pathToClaudeCodeExecutable: input.executable } : {}),
    stderr: input.stderr,
    // The request's typed stop rides its streamed `message_delta`: how an
    // answer the output cap cut short is known in time to stop the client's
    // own recovery from asking again.
    includePartialMessages: true,
  };
}
