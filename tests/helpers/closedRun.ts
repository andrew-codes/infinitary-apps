import { existsSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { StandIns } from "../../src/core/standIns";
import { standInDnsSd } from "./dnsSdStandIn";

/**
 * The one owner of what a test run is closed to: every unit run, journey
 * worker and launched test app starts with no way to the network and none
 * to this computer's own settings, and a test that wants a reach names it.
 * `tests/helpers/vitestGlobalSetup.ts`, `tests/e2e/globalSetup.ts` and
 * `hermeticEnv` (`tests/e2e/launch.ts`) each call `closedRunEnv` and add
 * nothing of their own, so a setting one of them forgot cannot reach a real
 * service while another closes it (INF-16544).
 *
 * Two layers close it. The fence (`networkFence.cjs`, with Chromium's host
 * rules in the launcher and a dead proxy for git and curl) answers for any
 * address nobody listed. The stand-ins below answer for the settings the
 * app reads, so a journey that serves its own answer names that setting in
 * its `env`, which wins over these.
 */

/** A port nothing listens on (9, discard): a setting here is closed, never a service. */
export const CLOSED_ORIGIN = "http://127.0.0.1:9";

/**
 * The runs that talk to a real service on purpose, each named by the switch
 * its runner sets to `1`; a run under one is not fenced. Each is opt-in,
 * never in CI (docs/test-cohorts.md, "Live tests").
 */
export const LIVE_LANES = [
  "INFINITARY_ANTIGRAVITY_TOOLS_LIVE",
  "INFINITARY_CLAUDE_QUIET_LOOK_LIVE",
  "INFINITARY_CLAUDE_REATTACH_LIVE",
  "INFINITARY_CLAUDE_SEAT_LIVE",
  "INFINITARY_CLAUDE_REVIEWER_LOOK_LIVE",
  "INFINITARY_CLAUDE_TIMED_WAIT_LIVE",
  "INFINITARY_LIVE_PUSH_RELAY",
] as const;

export function liveLane(env: NodeJS.ProcessEnv): string | undefined {
  return LIVE_LANES.find((name) => env[name] === "1");
}

/**
 * Whether a live test's opt-in switch is on, for its `describe.runIf`. A
 * switch that is on but missing from `LIVE_LANES` leaves its run fenced,
 * where every request fails as refused; this throws instead, naming the list.
 */
export function liveSwitch(name: string, env: NodeJS.ProcessEnv = process.env): boolean {
  if (env[name] !== "1") return false;
  if (!(LIVE_LANES as readonly string[]).includes(name)) {
    throw new Error(
      `${name}=1 asks for a live run, but ${name} is not in LIVE_LANES (tests/helpers/closedRun.ts), so the run stays closed to the network. Add it there.`,
    );
  }
  return true;
}

/** Where a run's folder-bound stand-ins live; the caller owns and removes it. */
type Where = { dir: string };

/**
 * A StandIns key's closed value: the settings that hold it closed, or why
 * the key reaches nothing of this computer's or the network's. A key with
 * neither fails to compile, and `closedRun.test.ts` reads each one back
 * through `readStandIns`.
 */
type Closed = { env: (where: Where) => Record<string, string> } | { open: string };

const at = (path: string) => `${CLOSED_ORIGIN}${path}`;

const QUOTA_ENDPOINTS: Record<
  keyof NonNullable<StandIns["quotaEndpoints"]>,
  { name: string; path: string }
> = {
  claudeUsageUrl: { name: "CLAUDE_USAGE_URL", path: "/api/oauth/usage" },
  grokUsageUrl: {
    name: "GROK_USAGE_URL",
    path: "/grok_api_v2.GrokBuildBilling/GetGrokCreditsConfig",
  },
  grokKeyUrl: { name: "GROK_KEY_URL", path: "/v1/api-key" },
  kimiUsageUrl: { name: "KIMI_USAGE_URL", path: "/coding/v1/usages" },
  // INF-14077: GitHub's changed answer to a made-up Enterprise sign-in failed a journey.
  copilotUsageUrl: { name: "COPILOT_USAGE_URL", path: "/copilot_internal/user" },
  openCodeGoUsageUrl: { name: "OPENCODE_GO_USAGE_URL", path: "/inference/go/v1/usage" },
};

const setting = (name: string, value: string): Closed => ({
  env: () => ({ [`INFINITARY_${name}`]: value }),
});

export const CLOSED_STAND_INS: { [K in keyof StandIns]-?: Closed } = {
  isolatedResources: setting("MEMORY_PRESSURE", "normal"),
  diskFreeBytes: setting("DISK_FREE_GIB", "200"),
  quotaEndpoints: {
    env: () =>
      Object.fromEntries(
        Object.values(QUOTA_ENDPOINTS).map(({ name, path }) => [`INFINITARY_${name}`, at(path)]),
      ),
  },
  bedrockUrl: setting("BEDROCK_TEST_URL", CLOSED_ORIGIN),
  awsCli: { env: ({ dir }) => ({ INFINITARY_AWS_CLI: join(dir, "no-aws-cli") }) },
  policyDir: {
    env: ({ dir }) => ({ INFINITARY_MANAGED_POLICY_DIR: join(dir, "no-managed-policy") }),
  },
  startersUrl: setting("STARTERS_URL", at("/infinitary-starters.json")),
  listingsUrl: setting("LISTINGS_URL", at("/listings/index.json")),
  piCatalogUrl: setting("PI_CATALOG_URL", at("/pi-dev")),
  pushRelayUrl: setting("PUSH_RELAY_URL", at("/v1/push")),
  browserPushService: setting("BROWSER_PUSH_SERVICE", CLOSED_ORIGIN),
  shareServiceUrl: setting("SHARE_SERVICE_URL", CLOSED_ORIGIN),
  jevUrl: setting("JEV_URL", at("/jev")),
  geminiUrl: setting("GEMINI_DECISIONS_URL", at("/gemini-decisions")),
  openRouterDecisionsBaseUrl: setting("OPENROUTER_DECISIONS_BASE_URL", at("/openrouter-decisions")),
  openCodeGoDecisionsBaseUrl: setting(
    "OPENCODE_GO_DECISIONS_BASE_URL",
    at("/inference/go/systemone/v1"),
  ),
  grokVideoUrl: setting("GROK_VIDEO_URL", at("/v1")),
  liveVoiceGrokUrl: setting("LIVE_VOICE_GROK_URL", "ws://127.0.0.1:9/v1/realtime"),
  liveVoiceGeminiUrl: setting("LIVE_VOICE_GEMINI_URL", "http://127.0.0.1:9"),
  liveVoiceOpenAiUrl: setting("LIVE_VOICE_OPENAI_URL", "ws://127.0.0.1:9/v1"),
  // Macs nearby listen through a stand-in that finds none (docs/devices.md, "Macs nearby").
  dnsSd: {
    // A launch names its data folder before the app makes it (`hermeticEnv`), so
    // its stand-in goes in the worker's scratch folder, which the worker removes.
    env: ({ dir }) => ({
      INFINITARY_DNS_SD: standInDnsSd([], existsSync(dir) ? { inDir: dir } : {}),
    }),
  },
  privacyLog: setting("PRIVACY_LOG", "/usr/bin/true"),
  terminalOpener: setting("TERMINAL_OPENER", "/usr/bin/true"),
  inboxLinkDir: { env: ({ dir }) => ({ INFINITARY_INBOX_LINK_DIR: join(dir, "inbox-link") }) },

  fseventsdFixture: { open: "a fixture file a journey names; read only under isolatedResources" },
  fseventsdFixturePrompt: { open: "a switch on that fixture" },
  earlyLaunchMs: { open: "a period; reaches nothing" },
  inboxGraceMs: { open: "a period; reaches nothing" },
  reportHoldMs: { open: "a period; reaches nothing" },
  homeMoveOfferMs: { open: "a period; reaches nothing" },
  quotaFixtureDir: { open: "fixture files a journey names, read instead of the endpoints above" },
  placedClaudePolicy: {
    open: "a fixture file a journey names; an administrator's policy is held by policyDir",
  },
  claudePolicy: { open: "a fixture file a journey names" },
  managedClaudeSettings: { open: "a fixture file a journey names" },
  copyInside: { open: "a switch on where a task's files are kept; reaches nothing" },
  loopbackPort: { open: "the port a launch keeps its own connection to; the launcher names it" },
  browserDoorPort: {
    open: "the loopback port a journey's own browser door answers on; the journey names it",
  },
  addresses: { open: "addresses a picture shows; no connection is made to them" },
  joinsFromAnotherMac: { open: "a flag whose unset value, false, is the closed one" },
  comingSoonRuns: { open: "a switch on dormant code; reaches nothing" },
  antigravityMultiAccount: { open: "a switch on dormant code; reaches nothing" },
  networkName: { open: "a name a journey gives, never read from the network" },
  user: { open: "a name a journey gives" },
  ownSshPort: { open: "a loopback port a journey's own SSH server answers on" },
  publishedTap: { open: "the name of a package source; reads nothing" },
  ssh: { open: "the system's ssh, whose every address the fence and proxy hold to loopback" },
  integrationDir: { open: "a folder a journey names" },
  liveVoiceQuietMs: { open: "a period; reaches nothing" },
  releaseNotesDir: { open: "a folder a journey names" },
  taskChannelRefused: { open: "a switch on one failure; reaches nothing" },
};

/**
 * The settings an owner reads for itself (the task browser's and
 * `web_read`'s hosts, the search services, the git endpoint, programs of
 * the computer's own), closed the same way.
 */
const CLOSED_OWNER_READS = (where: Where): Record<string, string> => ({
  INFINITARY_TASK_BROWSER_HOSTS: "{}",
  INFINITARY_WEB_READ_HOSTS: "{}",
  INFINITARY_EXA_URL: at("/mcp?tools=web_search_exa"),
  INFINITARY_BRAVE_SEARCH_URL: at("/res/v1/web/search"),
  INFINITARY_EXA_SEARCH_URL: at("/search"),
  INFINITARY_GIT_UPSTREAM_URL: CLOSED_ORIGIN,
  INFINITARY_GITHUB_CLI: "none",
  INFINITARY_TAILSCALE_BIN: "none",
  // The browser door never reads or asks this computer's own Tailscale app (docs/browser-door.md).
  INFINITARY_TAILSCALE_APP_BIN: "none",
  INFINITARY_RUN_START_ENTRY: join(where.dir, "no-start-entry"),
});

const FENCE = fileURLToPath(new URL("./networkFence.cjs", import.meta.url));

/** `NODE_OPTIONS` text for a path: Node reads double quotes, and a backslash escapes. */
function requireOption(path: string): string {
  return `--require "${path.replaceAll("\\", "/")}"`;
}

/**
 * What holds the fence in every process a run starts: Node's own
 * (`--require`), and git's and curl's through a proxy nothing answers, with
 * this computer's own names exempt. A live lane gets none.
 */
export function fenceEnv(env: NodeJS.ProcessEnv): Record<string, string> {
  if (liveLane(env)) return {};
  const options = env.NODE_OPTIONS ?? "";
  const dead = at("");
  const skip = "127.0.0.1,localhost,::1";
  return {
    NODE_OPTIONS: options.includes(FENCE.replaceAll("\\", "/"))
      ? options
      : `${options} ${requireOption(FENCE)}`.trim(),
    // Only `all_proxy`, which curl and git read and Node's downloaders do not:
    // electron-builder's sends every request to `http_proxy` and `HTTPS_PROXY`
    // whatever `NO_PROXY` says, so a local mirror would reach the dead proxy.
    ALL_PROXY: dead,
    all_proxy: dead,
    NO_PROXY: skip,
    no_proxy: skip,
  };
}

/**
 * `env` without the fence, for a test that reaches a real service on purpose
 * and names it by calling this (Homebrew's style cops fetch their gems and
 * Homebrew's own package list).
 */
export function unfenced(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const fenced = fenceEnv({});
  const open: NodeJS.ProcessEnv = {};
  for (const [name, value] of Object.entries(env)) {
    if (name === "NODE_OPTIONS") {
      const rest = (value ?? "").replace(requireOption(FENCE), "").trim();
      if (rest) open[name] = rest;
    } else if (!(name in fenced) || value !== fenced[name]) open[name] = value;
  }
  return open;
}

/** The fence's script, for an entry that loads it itself (a packaged launch). */
export const NETWORK_FENCE = FENCE;

/**
 * Chromium's own resolver, which no Node setting reaches: every name but this
 * computer's fails. `*.localhost` is this computer's as the fence's own
 * `isLoopback` counts it; journeys serve sites such as `aurora.localhost`.
 */
export const CHROMIUM_HOST_RULES =
  "MAP * ~NOTFOUND , EXCLUDE 127.0.0.1 , EXCLUDE localhost , EXCLUDE *.localhost , EXCLUDE ::1";

/**
 * Everything a run's processes start with: the fence and every closed
 * setting. `dir` is a folder the caller owns for the stand-ins that stand
 * in a place (an administrator's policy folder, a start entry).
 */
export function closedRunEnv(
  where: Where,
  env: NodeJS.ProcessEnv = process.env,
): Record<string, string> {
  const settings: Record<string, string> = {};
  for (const closed of Object.values(CLOSED_STAND_INS)) {
    if ("env" in closed) Object.assign(settings, closed.env(where));
  }
  return { ...settings, ...CLOSED_OWNER_READS(where), ...fenceEnv(env) };
}

/**
 * Closes this process and every one it starts, keeping what the person who
 * started the run named: a setting already in the environment wins, as a
 * test's own stand-in does. The returned function undoes it at the run's end.
 */
export function closeRun(where: Where, env: NodeJS.ProcessEnv = process.env): () => void {
  const closed = closedRunEnv(where, env);
  const before = new Map<string, string | undefined>();
  for (const [name, value] of Object.entries(closed)) {
    // `NODE_OPTIONS` is built on the person's own, so it always replaces it.
    if (name !== "NODE_OPTIONS" && env[name] !== undefined) continue;
    before.set(name, env[name]);
    env[name] = value;
  }
  // This process's own `NODE_OPTIONS` came too late for it, and the fence goes in once.
  if (!liveLane(env)) createRequire(import.meta.url)(NETWORK_FENCE);
  const dnsSd = closed.INFINITARY_DNS_SD;
  const ownDnsSd = before.has("INFINITARY_DNS_SD");
  // A stand-in the person named replaces the one made here, which goes at once.
  if (dnsSd && !ownDnsSd) rmSync(dirname(dnsSd), { recursive: true, force: true });
  return () => {
    for (const [name, value] of before) {
      if (value === undefined) delete env[name];
      else env[name] = value;
    }
    if (dnsSd && ownDnsSd) rmSync(dirname(dnsSd), { recursive: true, force: true });
  };
}
