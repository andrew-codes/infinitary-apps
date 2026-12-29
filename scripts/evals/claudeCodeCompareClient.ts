import { lstatSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { type Options, query } from "@anthropic-ai/claude-agent-sdk";
import type { ClaudeQueryFactory } from "../../src/core/claude/claudeQueryCore.ts";

const COMMIT = "Commit your change on a new branch when you are done.";
export const plainWords = (words: string) => `${words}\n\n${COMMIT}`;

/**
 * What a person's claude.ai account syncs into the account folder stays out of every seat, on both
 * sides, whichever settings sources that seat reads. The client documents only the skills one;
 * 2.1.356 also reads the plugins one, and moves nothing in the folder for either.
 */
const CLAUDE_AI_SYNC_OFF = { syncClaudeAiSkills: false, syncClaudeAiPlugins: false };

/** An Infinitary seat is the production session with claude.ai syncing off, and nothing else changed. */
export const infinitaryClaudeQuery: ClaudeQueryFactory = ({ prompt, options }) => {
  if (typeof options.settings === "string")
    throw new Error("An Infinitary seat's settings must be inline to turn claude.ai syncing off");
  return query({ prompt, options: { ...options, settings: { ...options.settings, ...CLAUDE_AI_SYNC_OFF } } });
};

/** Whitelist the transport options; forwarding the app's options would also forward its prompt and tools. */
export function plainClaudeOptions(from: Options): Options {
  const env = { ...from.env };
  for (const key of [
    "CLAUDE_CODE_ENTRYPOINT", "CLAUDE_CODE_DISABLE_TERMINAL_TITLE", "CLAUDE_CODE_MAX_OUTPUT_TOKENS",
    "ANTHROPIC_BASE_URL",
  ]) delete env[key];
  return {
    cwd: from.cwd,
    pathToClaudeCodeExecutable: from.pathToClaudeCodeExecutable,
    spawnClaudeCodeProcess: from.spawnClaudeCodeProcess,
    sessionId: from.sessionId,
    resume: from.resume,
    model: from.model,
    effort: "xhigh",
    maxTurns: from.maxTurns,
    includePartialMessages: true,
    extraArgs: { "replay-user-messages": null },
    permissionMode: from.permissionMode,
    allowDangerouslySkipPermissions: from.allowDangerouslySkipPermissions,
    systemPrompt: { type: "preset", preset: "claude_code" },
    settingSources: ["project"],
    settings: CLAUDE_AI_SYNC_OFF,
    strictMcpConfig: true,
    env,
    stderr: from.stderr,
  };
}

const REFUSED = "Plain Claude requires a disposable account folder and workspace ancestors without personal configuration";

function refuseInstructions(root: string, names: string[]) {
  for (const name of names) {
    const path = join(root, name);
    if (lstatSync(path, { throwIfNoEntry: false })) throw new Error(`${REFUSED}; found ${path}`);
  }
}

/**
 * What the client writes into every account's `plugins/` with no plugin installed: the plugin
 * directory's catalog, and the record its built-in AGENTS.md loader keeps that a session's usage rows
 * were queued, with leftovers of that record's interrupted writes. The record is written after the
 * instructions load and loads nothing itself. Anything else there but what claude.ai synced, or a link
 * in their place, may be an installed plugin, so it is refused.
 */
const DIRECTORY_CACHE = "plugin-directory-cache-v2.json";
const LOADER_RECORD = /^cc-plugin-agents-md_builtin-[0-9a-f]+\.json(\.tmp\.[0-9a-f]+)?$/;
/**
 * Where the client keeps what claude.ai synced, in `skills/` and in `plugins/`. Its content is not
 * read here: every seat keeps it out, and 2.1.356 loads nothing a person puts there by hand.
 */
const SYNCED = "synced";

function refuseSkills(folder: string) {
  const skills = join(folder, "skills");
  const kind = lstatSync(skills, { throwIfNoEntry: false });
  if (!kind) return;
  const refuse = (path: string) =>
    new Error(`${REFUSED}; found ${path}, and skills/ may hold only the ${SYNCED}/ folder claude.ai syncs`);
  if (!kind.isDirectory()) throw refuse(skills);
  for (const name of readdirSync(skills)) {
    const path = join(skills, name);
    if (name !== SYNCED || !lstatSync(path).isDirectory()) throw refuse(path);
  }
}

function refusePlugins(folder: string) {
  const plugins = join(folder, "plugins");
  const kind = lstatSync(plugins, { throwIfNoEntry: false });
  if (!kind) return;
  const refuse = (path: string) =>
    new Error(
      `${REFUSED}; found ${path}, and plugins/ may hold only the client's own ${DIRECTORY_CACHE} and store/cc-plugin-agents-md_builtin-*.json, and the ${SYNCED}/ folder claude.ai syncs`,
    );
  if (!kind.isDirectory()) throw refuse(plugins);
  for (const name of readdirSync(plugins)) {
    const path = join(plugins, name);
    const entry = lstatSync(path);
    if (name === DIRECTORY_CACHE && entry.isFile()) continue;
    if (name === SYNCED && entry.isDirectory()) continue;
    if (name !== "store" || !entry.isDirectory()) throw refuse(path);
    for (const record of readdirSync(path)) {
      if (!LOADER_RECORD.test(record) || !lstatSync(join(path, record)).isFile())
        throw refuse(join(path, record));
    }
  }
}

export function refusePlainAccount(folder: string): void {
  // The native client loads account memory independently of settings sources; Claude Code 2.1.346
  // also loads the account folder's rules/, and its AGENTS.md when the working copy has no CLAUDE.md.
  refuseInstructions(folder, ["CLAUDE.md", "CLAUDE.local.md", "AGENTS.md", "rules", "settings.json", "settings.local.json", "agents", "commands"]);
  refuseSkills(folder);
  refusePlugins(folder);
}

export const plainClaudeQuery: ClaudeQueryFactory = ({ prompt, options }) => {
  const plain = plainClaudeOptions(options);
  const home = plain.env?.HOME ?? plain.env?.USERPROFILE;
  if (!home || !plain.cwd) throw new Error("Plain Claude requires an isolated home and working copy");
  refusePlainAccount(plain.env?.CLAUDE_CONFIG_DIR ?? join(home, ".claude"));
  for (let dir = dirname(resolve(plain.cwd)); ; dir = dirname(dir)) {
    // Claude Code 2.1.346 also loads an ancestor's .claude/rules/, and its AGENTS.md and
    // .claude/AGENTS.md when the working copy has no CLAUDE.md.
    refuseInstructions(dir, ["CLAUDE.md", "CLAUDE.local.md", "AGENTS.md", ".claude/CLAUDE.md", ".claude/AGENTS.md", ".claude/rules"]);
    if (dirname(dir) === dir) break;
  }
  return query({ prompt, options: plain });
};

/**
 * A paired seat's client, and the stop its session does not offer between turns: told only to finish,
 * Claude Code 2.1.356 stays while a background command runs and takes a paid turn when it ends.
 */
export function stoppableClient(query: ClaudeQueryFactory): { query: ClaudeQueryFactory; stop: () => void } {
  let open: ReturnType<ClaudeQueryFactory> | undefined;
  return {
    query: (params) => {
      open = query(params);
      return open;
    },
    stop: () => open?.close(),
  };
}
