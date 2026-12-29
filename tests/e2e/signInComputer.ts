import { readFileSync } from "node:fs";
import { userInfo } from "node:os";
import { join } from "node:path";
import { expect, type Page } from "@playwright/test";
import type { ClaudeAuthBackendOptions } from "../../src/core/claude/claudeAuth";
import type { ClaudeModelRow } from "../../src/core/claude/claudeModelCatalog";
import { startComputerAccounts } from "../../src/core/helper/accounts";
import { joinHome } from "../../src/core/helper/join";
import { startSignIns } from "../../src/core/helper/signIns";
import type { HostKeychain } from "../../src/core/host";
import { configureGitRoute } from "../../src/core/hostEnv";
import { catalogRefreshesSettled } from "../../src/core/pi/modelRuntime";
import type { QuotaHttp } from "../../src/core/quota/http";
import { OPENCODE_GO_USAGE_URL } from "../../src/core/quota/providers/opencodeGo";
import { CLAUDE_CLIENT_MISSING_TEXT } from "../../src/shared/claudeClient";
import { deviceSetupTitle } from "../../src/shared/deviceSetup";
import { signInPlace } from "../../src/shared/signIns";
import { scratchDir } from "../helpers/scratchDirs";
import { showComputerAccounts } from "./deviceFixtures";
import { type GitHubStub, seedGitHubSignIn } from "./githubStub";
import { FIRST_CONTACT_TIMEOUT_MS } from "./helperContact";
import { type HelperRun, startHelper } from "./helperRun";
import { builtAppDir, type LaunchedApp, launchApp } from "./launch";
import * as openCodeGoThere from "./openCodeGoThere";
import { expectNoCard, shownCard } from "./stack";

/**
 * The home and a computer joined to it that runs work, for the journeys that
 * sign that computer in to its own accounts: `device-sign-ins.spec.ts` and
 * `device-custom-api.spec.ts`. The home is the built app. The computer is the
 * helper as the work mode composes it, in the test's own process, joined as
 * another macOS user on this Mac. Its providers are stand-ins answered here,
 * so nothing reaches the network and nobody signs in to anything real.
 */

const HELPER = join(process.cwd(), "resources", "git-credential-infinitary");
/** Another macOS user on this Mac, as the computer says it runs as. */
const BUILDER = { name: "builder", uid: (process.getuid?.() ?? userInfo().uid) + 1000 };
/** How the home names that computer in its sign-ins ("Builder"). */
export const PLACE = signInPlace({ name: "Mac mini", user: BUILDER.name, onThisMac: true });

function token(claims: Record<string, unknown>): string {
  const part = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  return `${part({ alg: "none" })}.${part(claims)}.sig`;
}
const CODEX_ACCESS = token({ "https://api.openai.com/auth": { chatgpt_account_id: "acct-e2e" } });

/**
 * Grok's and Codex's sign-in endpoints as Pi asks them in this process,
 * answered here; nothing else leaves this Mac.
 */
function standInProviders(): () => void {
  const real = globalThis.fetch;
  let grokPending = 1;
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = input instanceof Request ? input.url : String(input);
    // The local GitHub stand-in, which the computer in this process asks too.
    if (url.startsWith("http://127.0.0.1:")) return real(input, init);
    const json = (status: number, value: unknown) =>
      new Response(JSON.stringify(value), {
        status,
        headers: { "content-type": "application/json" },
      });
    if (url === "https://auth.x.ai/oauth2/device/code")
      return json(200, {
        device_code: "e2e-device",
        user_code: "WXYZ-7731",
        verification_uri: "https://accounts.x.ai/device",
        expires_in: 600,
        interval: 1,
      });
    if (url === "https://auth.x.ai/oauth2/token")
      return grokPending-- > 0
        ? json(400, { error: "authorization_pending" })
        : json(200, { access_token: "e2e-grok", refresh_token: "e2e-grok-r", expires_in: 3600 });
    // GitHub Enterprise on the person's own server, which only the computer asks.
    if (url === "https://github.example.com/api/v3/user") {
      const auth = new Headers(init?.headers).get("authorization");
      return auth === `Bearer ${COMPUTER_ENTERPRISE}` || auth === `token ${COMPUTER_ENTERPRISE}`
        ? json(200, { login: "mona" })
        : json(401, { message: "Bad credentials" });
    }
    if (url === "https://auth.openai.com/oauth/token")
      return json(200, {
        access_token: CODEX_ACCESS,
        refresh_token: "e2e-codex-r",
        expires_in: 3600,
      });
    return json(404, {});
  }) as typeof fetch;
  return () => {
    globalThis.fetch = real;
  };
}

/** A key the person made on their GitHub Enterprise server for the computer. */
export const COMPUTER_ENTERPRISE = "ghp_e2e_enterprise_7731";
/** The access in the Claude login Claude Code keeps on the computer. */
export const COMPUTER_CLAUDE = "e2e-claude-access-7731";

/** The share of Codex's session the stand-in reads as used; its row shows the rest left. */
export const CODEX_USED = 12;
/** The share of Claude's session used, for the computer's own login alone. */
export const CLAUDE_USED = 27;

/**
 * Whether Claude's session reads as used up there, with extra usage on and
 * `CLAUDE_CREDITS_USED` of it spent: a test sets it, and each test starts without it.
 */
export const claudeUsage = { spent: false };
/** The share of Claude's extra usage spent while `claudeUsage.spent` holds. */
export const CLAUDE_CREDITS_USED = 10;

/** The allowance's stand-in readings, `CODEX_USED` and `CLAUDE_USED`, or Claude spent. */
const allowance: QuotaHttp = async (url, init) => {
  if (url === "https://chatgpt.com/backend-api/wham/usage")
    return {
      status: 200,
      json: {
        plan_type: "plus",
        rate_limit: {
          primary_window: {
            used_percent: CODEX_USED,
            limit_window_seconds: 18_000,
            reset_after_seconds: 3_600,
          },
        },
      },
    };
  if (url === "https://api.anthropic.com/api/oauth/usage")
    return init.headers?.Authorization === `Bearer ${COMPUTER_CLAUDE}`
      ? {
          status: 200,
          json: {
            five_hour: {
              utilization: claudeUsage.spent ? 100 : CLAUDE_USED,
              resets_at: new Date(Date.now() + 2 * 3_600_000).toISOString(),
            },
            ...(claudeUsage.spent
              ? { extra_usage: { is_enabled: true, utilization: CLAUDE_CREDITS_USED } }
              : {}),
          },
        }
      : { status: 401 };
  if (url === OPENCODE_GO_USAGE_URL) return openCodeGoThere.monthSpent();
  return { status: 404 };
};

let restoreFetch: (() => void) | undefined;
const runs: HelperRun[] = [];
const apps: LaunchedApp[] = [];

/**
 * Stops each computer and closes each home `homeAndComputer` started, then
 * the GitHub stand-in they asked. A spec registers it with its own
 * `test.afterEach`: a module loads once in a worker, so a hook it registered
 * would reach only the first file.
 */
export async function closeHomeAndComputer(github?: GitHubStub): Promise<void> {
  claudeUsage.spent = false;
  await Promise.all(runs.splice(0).map((run) => run.stop()));
  await catalogRefreshesSettled();
  for (const app of apps.splice(0)) await app.close();
  restoreFetch?.();
  restoreFetch = undefined;
  // Every address the GitHub stand-in pointed this process at goes with it,
  // so a later test's own server is never sent to a stand-in that closed.
  for (const name of Object.keys(github?.env ?? {})) delete process.env[name];
  await github?.close();
  // The computer in this process pointed its git at its own endpoint.
  configureGitRoute(undefined);
}

/**
 * The home, and a computer joined to it as another user on this Mac, running.
 * @journey-area src/core/devices/
 */
export async function homeAndComputer(
  options: {
    claude?: ClaudeAuthBackendOptions;
    github?: GitHubStub;
    keychain?: HostKeychain;
    /** GitHub CLI on that computer, by its path; none otherwise, so the one on this Mac is never found. */
    githubCli?: string;
    /** That computer runs the built app's own version, as a move of the first mate needs. */
    sameVersion?: true;
    /** Lays out that computer's data folder before it starts, such as its saved accounts. */
    prepare?: (dataDir: string) => void;
    /** What Claude's client there lists, read in each account's folder; none otherwise. */
    claudeList?: { read: (configDir: string) => Promise<ClaudeModelRow[]>; version: string };
    /** The contract changes that computer says it takes, as an older version lists fewer; every one otherwise. */
    changes?: readonly string[];
  } = {},
) {
  process.env.PI_OFFLINE = "1";
  // The computer in this process finds GitHub CLI only where the test put one.
  process.env.INFINITARY_GITHUB_CLI = options.githubCli ?? "none";
  // Codex's own callback page would listen on this Mac; the pasted code is the path here.
  process.env.PI_OAUTH_CALLBACK_HOST = "203.0.113.1";
  restoreFetch = standInProviders();
  // The computer in this process asks the same GitHub stand-in the home does.
  if (options.github) Object.assign(process.env, options.github.env);
  const userDataDir = scratchDir("infinitary-e2e-");
  if (options.github) seedGitHubSignIn(userDataDir);
  const app = await launchApp({
    withMockProvider: true,
    userDataDir,
    ...(options.github ? { env: options.github.env } : {}),
  });
  apps.push(app);
  const { page } = app;
  const invite = await page.evaluate(() => window.infinitary.devices.invite({ kind: "work" }));
  const dataDir = scratchDir("infinitary-e2e-computer-");
  const joined = await joinHome({
    text: invite.link,
    dataDir,
    io: { say: () => {}, ask: async () => "yes" },
    device: { name: "Mac mini", user: BUILDER },
    timeoutMs: 5_000,
  });
  if (!joined.ok) throw new Error(joined.reason);
  options.prepare?.(dataDir);
  const started = startHelper({
    dataDir,
    say: () => {},
    retryMs: [50],
    log: () => {},
    // Every git it starts reaches GitHub through its own endpoint, with its own sign-in.
    gitHelper: HELPER,
    ...(options.changes ? { changes: options.changes } : {}),
    ...(options.sameVersion
      ? {
          appVersion: JSON.parse(readFileSync(join(builtAppDir(), "package.json"), "utf8")).version,
        }
      : {}),
    // Its saved passwords, where Claude Code keeps its login there.
    ...(options.keychain ? { keychain: options.keychain } : {}),
    signIns: (start) =>
      startSignIns({
        ...start,
        accounts: (accountsOptions) =>
          startComputerAccounts({
            ...accountsOptions,
            http: allowance,
            clock: false,
            // No Claude Code on that computer, unless the test puts its script there.
            claude: options.claude ?? { available: () => false },
            // Its model list is never this Mac's own client's: the script answers
            // none, so a Claude account there lists Claude's shipped catalog.
            claudeList: options.claudeList
              ? {
                  read: options.claudeList.read,
                  clientVersion: async () => options.claudeList?.version,
                }
              : {
                  read: async () => {
                    throw new Error(CLAUDE_CLIENT_MISSING_TEXT);
                  },
                },
          }),
      }),
  });
  if (!started.ok) throw new Error(started.reason);
  runs.push(started.run);
  await expect
    .poll(() => started.run.state().contact, { timeout: FIRST_CONTACT_TIMEOUT_MS })
    .toBe("in-reach");
  // The join raises the computer's setup card (device-setup.spec.ts is its
  // journey); this spec's subject is the sign-in itself, so Not now.
  const setup = deviceSetupTitle(
    signInPlace({ name: "Mac mini", user: BUILDER.name, onThisMac: true }),
  );
  await expect(shownCard(page, setup)).toBeVisible();
  await page.getByRole("button", { name: "Not now", exact: true }).click();
  await expectNoCard(page, setup);
  return { app, page, deviceId: joined.grant.deviceId, dataDir };
}

/**
 * Opens Settings -> Intelligence, on that computer's own tab when one is named.
 * @journey-area src/renderer/src/settings/DeviceSignIns.tsx
 */
export async function openIntelligence(page: Page, deviceId?: string) {
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByRole("tab", { name: "Intelligence", exact: true }).click();
  if (deviceId) await showComputerAccounts(page, deviceId);
}
