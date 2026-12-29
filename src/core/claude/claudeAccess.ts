import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { ResolvedSettings, ResolveSettingsOptions } from "@anthropic-ai/claude-agent-sdk";
import type { ClaudeAccessSource } from "@shared/claudeAccess";
import { loginPathCapture } from "../hostEnv";
import { hostPlatform } from "../platform";
import { refusePolicyPrefix } from "./claudeCrewShell";
import { type ClaudeModePolicy, claudeModePolicy } from "./claudePermissionMode";
import { claudeConfigFile, defaultClaudeConfigDir } from "./claudeQuota";

/**
 * Claude access that is not a Claude subscription sign-in: a token command
 * (Claude Code's `apiKeyHelper`) and the address it is sent to (the
 * `ANTHROPIC_BASE_URL` of a settings file's `env`), set up for Claude Code
 * by an organization or by the person (docs/claude-client.md, "Access a
 * company set up").
 *
 * They are read with the client library's own settings reader, the same
 * merge the client runs at start, so the organization's tier is the
 * installed file and its drop-in folder, a device-management profile and
 * the Windows registry - but not what an administrator's `policyHelper`
 * program computes, which the reader does not run, nor the server-managed
 * policy, which the reader reads only when handed it (the policy read
 * before each client start hands it the account's own copy,
 * `readServerManagedCache`) - and the person's own tier is their user
 * settings file. Only the person's settings file is asked for
 * (`settingSources: ["user"]`); a project's settings stay unread.
 *
 * Infinitary never runs the command and never sees what it prints. The
 * organization's tier needs nothing from the app: the client reads it in
 * every session whatever `settingSources` says. Of the person's own
 * settings only these two keys, and the custom headers a gateway asks for
 * (`ANTHROPIC_CUSTOM_HEADERS`, such as a team id), reach a session
 * (`accessSettings`), in the client's environment (`carriedAccess`). The
 * only other parts of that file read are a company's usage reporting setup,
 * which the app's receiver passes on (`claudeReporting.ts`), the Amazon
 * Bedrock address, region and profile the Bedrock sign-in starts from
 * (`readClaudeBedrockSetup`), and the proxy and certificate authority a
 * client's environment carries (`claudeNetwork.ts`); everything else stays
 * out. The headers may also come from the person's login shell, where the
 * settings file's own win, as they do in the client.
 */

/** The organization's access, or the person's own, as a fact the row and the store stamp read. */
export type ClaudeAccess = {
  source: ClaudeAccessSource;
  /**
   * Which command and address are in use, as a digest compared for
   * equality alone: a different one is a changed sign-in, which ends a
   * refusal recorded under the old one. Never what the command prints.
   */
  digest: string;
};

/** The keys of the person's own settings a session is handed, when they set any. */
export type ClaudeAccessSettings = {
  apiKeyHelper?: string;
  env?: { ANTHROPIC_BASE_URL?: string; ANTHROPIC_CUSTOM_HEADERS?: string };
};

/** Those settings for one client start (`accessForClient`). */
export type ClientClaudeAccess = ClaudeAccessSettings & {
  /** The client's own configuration file may set another address or headers, over its environment's. */
  overridden?: true;
};

export type ClaudeAccessRead = {
  /** Present when a token command is set: the client signs in with it, ahead of a subscription. */
  access?: ClaudeAccess;
  /** The person's own token command, address and gateway headers, as `carriedAccess` hands them over. */
  settings?: ClaudeAccessSettings;
  /**
   * Who set the address requests go to when no tier sets a token command:
   * the subscription sign-in still serves, through that address.
   */
  gateway?: ClaudeAccessSource;
};

/** The settings reader's shape; production is the client library's own. */
export type ResolveClaudeSettings = (options: ResolveSettingsOptions) => Promise<ResolvedSettings>;

/**
 * The client library's own reader, loaded when first asked for: loading the
 * library sets a process-wide environment variable, which a module that
 * only imports the Claude sign-in must not do.
 */
export const resolveSettings: ResolveClaudeSettings = async (options) =>
  (await import("@anthropic-ai/claude-agent-sdk")).resolveSettings(options);

/** The development fixture stands in only for the server-managed policy payload. */
export function resolvePlacedClaudePolicyFixture(path: string): ResolveClaudeSettings {
  return async (options) => {
    const serverManagedSettings: ResolveSettingsOptions["serverManagedSettings"] = JSON.parse(
      await readFile(path, "utf8"),
    );
    return resolveSettings({ ...options, serverManagedSettings });
  };
}

type ServerManagedSettings = NonNullable<ResolveSettingsOptions["serverManagedSettings"]>;

/**
 * The server-managed policy a client of this account applies at start: its
 * own copy of the organization's policy, `remote-settings.json` in its
 * configuration folder. The client library's reader leaves that file
 * unread, since it reads it only in a client that has checked its account
 * may receive a policy, so the app hands it over as the server-managed
 * payload. The client writes the file only for such an account and deletes
 * it at sign-in and sign-out, so a file present stands for that check. A
 * missing or unreadable file, or one that is not a JSON object, is no
 * policy, as the client reads it.
 */
async function readServerManagedCache(
  configDir: string,
): Promise<ServerManagedSettings | undefined> {
  const text = await readFile(join(configDir, "remote-settings.json"), "utf8").catch(
    () => undefined,
  );
  if (text === undefined) return undefined;
  try {
    const parsed: unknown = JSON.parse(text.replace(/^\uFEFF/, ""));
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return undefined;
    return parsed as ServerManagedSettings;
  } catch {
    return undefined;
  }
}

/** How Claude Code reads a setting that turns something on. */
const BEDROCK_ON = /^(?:1|true|yes|on)$/i;

/**
 * The Amazon Bedrock setup Claude Code's settings name (`readClaudeBedrockSetup`):
 * values the Bedrock sign-in starts with, never a key.
 */
export type BedrockClaudeSetup = {
  source: ClaudeAccessSource;
  address?: string;
  region?: string;
  profile?: string;
  skipAuth?: boolean;
};

/**
 * Why a Claude crewmate's turn stopped under a policy that turns permission
 * bypass off where the client, asked for auto mode or for ask-first mode
 * under a policy that turns auto mode off too, runs in no mode its action
 * gate can work in (`ClaudeSessionMode.notePermissionMode`): served to
 * the first mate in the task's failure, so it names the ways that can work.
 */
export const CLAUDE_BYPASS_WITHHELD_TEXT =
  // i18n-exempt: served to the first mate, which words it for the captain.
  "A Claude Code policy on this computer or in its Claude organization turns permission bypass off, and the client would not run in its auto mode either, so each of this crewmate's commands and edits would wait for a yes Infinitary cannot give. Its turn stopped. It can go on once an administrator of that policy allows permission bypass or auto mode, or on a model that is not Claude";

/**
 * Why a Claude crewmate's turn stopped when a policy the read before its
 * client started did not hold turned bypass off in that client, and the
 * client would not move to auto mode (`ClaudeRollingSession.bypassTurnedOff`):
 * served to the first mate in the task's failure. The crewmate's retry
 * starts a client asked for the mode that policy allows.
 */
export const CLAUDE_BYPASS_TURNED_OFF_TEXT =
  // i18n-exempt: served to the first mate, which words it for the captain.
  "A Claude Code policy in this computer's Claude organization turned permission bypass off after this crewmate's Claude client started, and the client would not move to its auto mode, so its turn stopped. Its next turn starts a client that asks for the mode that policy allows";

/**
 * The shared admission check for home and placed Claude work, for the
 * account whose configuration folder is `configDir`. A failed read is not a
 * safe setting.
 */
export async function assertClaudeWorkSettings(
  resolve: ResolveClaudeSettings = resolveSettings,
  configDir?: string,
): Promise<void> {
  await readClaudeWorkSettings(resolve, configDir);
}

/**
 * The admission check, and what the same read of the managed tier says
 * about the permission modes the client accepts (`claudePermissionMode.ts`),
 * read before each client starts, with the server-managed policy that
 * client applies from its account's configuration folder `configDir`
 * (`readServerManagedCache`).
 */
export async function readClaudeWorkSettings(
  resolve: ResolveClaudeSettings = resolveSettings,
  configDir?: string,
): Promise<ClaudeModePolicy> {
  const serverManagedSettings = configDir ? await readServerManagedCache(configDir) : undefined;
  const settings = await resolve({
    settingSources: [],
    ...(serverManagedSettings ? { serverManagedSettings } : {}),
  }).catch(() => undefined);
  if (!settings || !Array.isArray(settings.sources) || settings.effective.policyHelper)
    throw new Error(
      "Infinitary could not confirm this computer’s Claude settings. Claude work did not start.",
    );
  for (const source of settings.sources) {
    if (source.source !== "managed") continue;
    const enabled = source.settings?.env?.CLAUDE_CODE_USE_BEDROCK;
    if (BEDROCK_ON.test(String(enabled).trim()))
      throw new Error(
        "This computer’s Claude settings send work to Amazon Bedrock. Connect Amazon Bedrock in Infinitary to use it here.",
      );
  }
  return claudeModePolicy(settings.effective);
}

/**
 * The policy a conversation's client starts under, `bypassOff` once that
 * client refused the bypass mode. A policy that would keep a contained task's
 * commands out of its container refuses the start (`refusePolicyPrefix`).
 */
export async function sessionPolicy(
  deps: { resolveWorkSettings?: ResolveClaudeSettings },
  configDir: string,
  shell: Parameters<typeof refusePolicyPrefix>[0],
  bypassRefused: boolean,
): Promise<ClaudeModePolicy> {
  const read = await readClaudeWorkSettings(deps.resolveWorkSettings, configDir);
  refusePolicyPrefix(shell, read);
  return bypassRefused ? { ...read, bypassOff: true } : read;
}

type TierKeys = { command?: string; address?: string; headers?: string };

function tierKeys(settings: unknown): TierKeys {
  if (!settings || typeof settings !== "object") return {};
  const record = settings as Record<string, unknown>;
  const command = typeof record.apiKeyHelper === "string" ? record.apiKeyHelper.trim() : "";
  const env = (record.env && typeof record.env === "object" ? record.env : {}) as Record<
    string,
    unknown
  >;
  const raw = env.ANTHROPIC_BASE_URL;
  const address = typeof raw === "string" ? raw.trim() : "";
  const headers =
    typeof env.ANTHROPIC_CUSTOM_HEADERS === "string" ? env.ANTHROPIC_CUSTOM_HEADERS : "";
  return {
    ...(command ? { command } : {}),
    ...(address ? { address } : {}),
    ...(headers.trim() ? { headers } : {}),
  };
}

/**
 * What the client would sign in with, from the organization's tier and the
 * person's own. The organization's command wins over the person's, as it
 * does in the client. A reader that fails reads as no such access: the
 * account then reads its subscription sign-in as before.
 */
export async function readClaudeAccess(
  resolve: ResolveClaudeSettings = resolveSettings,
  shell: () => Readonly<Record<string, string>> | undefined = () => loginPathCapture()?.claudeKeys,
): Promise<ClaudeAccessRead> {
  const shellHeaders = shell()?.ANTHROPIC_CUSTOM_HEADERS ?? "";
  let resolved: ResolvedSettings;
  try {
    resolved = await resolve({ settingSources: ["user"] });
  } catch {
    return shellHeaders.trim()
      ? { settings: { env: { ANTHROPIC_CUSTOM_HEADERS: shellHeaders } } }
      : {};
  }
  let organization: TierKeys = {};
  let own: TierKeys = shellHeaders.trim() ? { headers: shellHeaders } : {};
  // Sources run low to high precedence: a later tier of the same kind wins.
  for (const tier of resolved.sources) {
    if (tier.source === "managed") {
      organization = { ...organization, ...tierKeys(tier.settings) };
    }
    if (tier.source === "user") own = { ...own, ...tierKeys(tier.settings) };
  }
  const env = {
    ...(own.address ? { ANTHROPIC_BASE_URL: own.address } : {}),
    ...(own.headers ? { ANTHROPIC_CUSTOM_HEADERS: own.headers } : {}),
  };
  const settings: ClaudeAccessSettings = {
    ...(own.command ? { apiKeyHelper: own.command } : {}),
    ...(Object.keys(env).length > 0 ? { env } : {}),
  };
  const command = organization.command ?? own.command;
  const source: ClaudeAccessSource | undefined = organization.command
    ? "organization"
    : own.command
      ? "claude-settings"
      : undefined;
  const address = organization.address ?? own.address ?? "";
  const gateway: ClaudeAccessSource | undefined = organization.address
    ? "organization"
    : own.address
      ? "claude-settings"
      : undefined;
  return {
    ...(source && command
      ? { access: { source, digest: accessDigest(source, command, address) } }
      : gateway
        ? { gateway }
        : {}),
    ...(Object.keys(settings).length > 0 ? { settings } : {}),
  };
}

function accessDigest(source: ClaudeAccessSource, command: string, address: string): string {
  return createHash("sha256")
    .update(`${source}\0${command}\0${address}`)
    .digest("hex")
    .slice(0, 16);
}

/**
 * What a session is handed of the person's access settings: their token
 * command, address and gateway headers, and nothing else.
 */
export function accessFlagSettings(read: ClaudeAccessRead | undefined): ClaudeAccessSettings {
  return read?.settings ?? {};
}

/**
 * The person's access settings for the client `env` starts. The client's own
 * configuration file can hold environment variables too, which it lays over
 * the environment it was started with and under its flag settings. A file
 * that is there and cannot be read counts as setting others: the token and
 * the headers go only where the person's settings send them.
 */
export async function accessForClient(
  access: ClaudeAccessSettings | undefined,
  env: NodeJS.ProcessEnv,
): Promise<ClientClaudeAccess | undefined> {
  if (!access?.env) return access;
  const file = await claudeConfigFile(env.CLAUDE_CONFIG_DIR ?? defaultClaudeConfigDir(env), env);
  let set: Record<string, unknown> | null | undefined;
  try {
    set = JSON.parse(await readFile(file, "utf8"))?.env;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return access;
    return { ...access, overridden: true };
  }
  const overridden = Object.entries(access.env).some(
    ([name, value]) => set?.[name] !== undefined && set[name] !== value,
  );
  return overridden ? { ...access, overridden } : access;
}

/**
 * Holds the person's token command in the environment of a client on macOS
 * or Linux. The app's crew shell (`resources/axi-bin/infinitary-crew-shell`)
 * runs a crewmate's own commands without it; with a shell prefix of the
 * person's own in its place, they keep it.
 */
export const CLAUDE_TOKEN_COMMAND_ENV = "INFINITARY_CLAUDE_TOKEN_COMMAND";

/**
 * The token command such a client is set: it runs one through `sh -c` in its
 * own environment, where `eval` reads the person's command as `-c` would.
 */
// i18n-exempt: a shell line the client runs, never shown to a person.
const TOKEN_COMMAND_FROM_ENV = `eval "$${CLAUDE_TOKEN_COMMAND_ENV}"`;

/**
 * How each client start carries the person's access settings: the token
 * command, address and gateway headers in the client's environment, with one
 * flag setting that runs the command from there. On Windows that setting is
 * the command itself: `cmd.exe` expands variables once, so those a command
 * names would stay as written if it came out of another. Where the client's
 * own configuration file would replace the address or a header, both are flag
 * settings too, which puts that start's flag settings in a file
 * (`handedSettings`). The client lays its organization's tier over all of
 * them, so where that tier sets any of these, its own wins.
 */
export function carriedAccess(access: ClientClaudeAccess = {}): {
  env: NonNullable<ClaudeAccessSettings["env"]> & { [CLAUDE_TOKEN_COMMAND_ENV]?: string };
  settings: ClaudeAccessSettings;
} {
  const { apiKeyHelper: command, env } = access;
  const settings = access.overridden && env ? { env } : {};
  if (command === undefined) return { env: { ...env }, settings };
  if (hostPlatform() === "win32")
    return { env: { ...env }, settings: { ...settings, apiKeyHelper: command } };
  return {
    env: { ...env, [CLAUDE_TOKEN_COMMAND_ENV]: command },
    settings: { ...settings, apiKeyHelper: TOKEN_COMMAND_FROM_ENV },
  };
}

/** What one tier's `env` names for Amazon Bedrock, and nothing else of it: never a key. */
function bedrockKeys(settings: unknown) {
  const env =
    settings && typeof settings === "object" && "env" in settings
      ? ((settings as { env?: unknown }).env as Record<string, unknown> | undefined)
      : undefined;
  if (!env || typeof env !== "object") return {};
  const text = (name: string) => {
    const value = env[name];
    return typeof value === "string" && value.trim() ? value.trim() : undefined;
  };
  const on = (name: string) =>
    env[name] === undefined ? undefined : BEDROCK_ON.test(String(env[name]).trim());
  return {
    enabled: on("CLAUDE_CODE_USE_BEDROCK"),
    address: text("ANTHROPIC_BEDROCK_BASE_URL"),
    region: text("AWS_REGION"),
    profile: text("AWS_PROFILE"),
    skipAuth: on("CLAUDE_CODE_SKIP_BEDROCK_AUTH"),
  };
}

/**
 * The Amazon Bedrock setup Claude Code's settings name, which the Bedrock
 * sign-in starts from (docs/subscriptions-tab.md, "Amazon Bedrock"): read
 * only when a tier turns Bedrock on, from the organization's tier and the
 * person's own settings file, the organization's winning. Only the address,
 * region, profile and whether requests go without a key are read; a key
 * such as `AWS_BEARER_TOKEN_BEDROCK` never is. A reader that fails reads as
 * no setup.
 */
export async function readClaudeBedrockSetup(
  resolve: ResolveClaudeSettings = resolveSettings,
): Promise<BedrockClaudeSetup | undefined> {
  let resolved: ResolvedSettings;
  try {
    resolved = await resolve({ settingSources: ["user"] });
  } catch {
    return;
  }
  let organization: ReturnType<typeof bedrockKeys> = {};
  let own: ReturnType<typeof bedrockKeys> = {};
  for (const tier of resolved.sources ?? []) {
    const keys = bedrockKeys(tier.settings);
    const defined = Object.fromEntries(Object.entries(keys).filter(([, v]) => v !== undefined));
    if (tier.source === "managed") organization = { ...organization, ...defined };
    if (tier.source === "user") own = { ...own, ...defined };
  }
  const merged = { ...own, ...organization };
  if (!merged.enabled) return;
  // Named the organization's only when no value it fills came from the person's own file.
  const ownValue = (["address", "region", "profile", "skipAuth"] as const).some(
    (key) => merged[key] !== undefined && organization[key] === undefined,
  );
  return {
    source: organization.enabled && !ownValue ? "organization" : "claude-settings",
    ...(merged.address ? { address: merged.address } : {}),
    ...(merged.region ? { region: merged.region } : {}),
    ...(merged.profile ? { profile: merged.profile } : {}),
    ...(merged.skipAuth ? { skipAuth: true } : {}),
  };
}
