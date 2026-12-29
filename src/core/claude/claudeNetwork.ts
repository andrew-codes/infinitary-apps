import { hostPlatform } from "../platform";
import {
  accessFlagSettings,
  type ResolveClaudeSettings,
  readClaudeAccess,
  resolveSettings,
} from "./claudeAccess";
import type { ClaudeSessionDeps } from "./claudeQueryCore";

/**
 * The proxy and certificate authority a person set in the `env` of their own
 * Claude Code settings (docs/claude-client.md, "A proxy and certificate
 * authority"). Without them a client the app starts would go straight to the
 * provider on a network whose traffic the person sends through a proxy.
 *
 * They reach a client as its environment. An organization's managed settings
 * still win, since the client lays them over its environment.
 */

const PROXY_KEYS = ["HTTPS_PROXY", "https_proxy", "HTTP_PROXY", "http_proxy"] as const;
const NO_PROXY_KEYS = ["NO_PROXY", "no_proxy"] as const;
const NETWORK_KEYS: ReadonlySet<string> = new Set([
  ...PROXY_KEYS,
  ...NO_PROXY_KEYS,
  "NODE_EXTRA_CA_CERTS",
]);

/** The network keys the person's settings hold, in the file's order, values as written. */
export type ClaudeNetwork = Readonly<Record<string, string>>;

/** A settings file that cannot be read sets nothing, as in Claude Code. */
export async function readClaudeNetwork(
  resolve: ResolveClaudeSettings = resolveSettings,
): Promise<ClaudeNetwork> {
  const network: Record<string, string> = {};
  const resolved = await resolve({ settingSources: ["user"] }).catch(() => undefined);
  for (const tier of resolved?.sources ?? []) {
    if (tier.source !== "user") continue;
    for (const [key, value] of Object.entries(tier.settings?.env ?? {}))
      if (NETWORK_KEYS.has(key) && typeof value === "string") network[key] = value;
  }
  return network;
}

/** Servers on this computer, such as one a crewmate's command starts, are out of a proxy's reach. */
const LOOPBACK = ["127.0.0.1", "localhost", "::1"];

function withLoopback(list: string): string {
  const entries = list.split(/[\s,]+/).filter(Boolean);
  // A lone `*` means no proxy at all, and only when nothing stands beside it.
  if (entries.length === 1 && entries[0] === "*") return list;
  const missing = LOOPBACK.filter((host) => !entries.includes(host));
  return [...entries, ...missing].join(",");
}

/**
 * The environment with the person's network keys over it, as Claude Code lays
 * its settings file over the environment it started in: an empty value there
 * turns one off. With any proxy key among them, loopback stays direct.
 */
export function withClaudeNetwork(
  env: NodeJS.ProcessEnv,
  network: ClaudeNetwork,
  platform: NodeJS.Platform = hostPlatform(),
): NodeJS.ProcessEnv {
  const out = { ...env };
  const set = (key: string, value: string) => {
    // Windows reads one variable whatever its case, and Node starts a child
    // with only the first spelling, so an older one would win.
    if (platform === "win32")
      for (const name of Object.keys(out))
        if (name.toUpperCase() === key.toUpperCase()) delete out[name];
    out[key] = value;
  };
  for (const [key, value] of Object.entries(network)) set(key, value);
  if (![...PROXY_KEYS, ...NO_PROXY_KEYS].some((key) => network[key] !== undefined)) return out;
  // The client takes the first spelling that is not empty, so filling an
  // empty one would hide the other's list.
  const spelled = Object.keys(out).filter(
    (key) =>
      out[key]?.trim() &&
      (platform === "win32"
        ? key.toUpperCase() === "NO_PROXY"
        : /^(?:NO_PROXY|no_proxy)$/.test(key)),
  );
  for (const key of spelled) out[key] = withLoopback(out[key] ?? "");
  if (spelled.length === 0)
    for (const key of platform === "win32" ? ["NO_PROXY"] : NO_PROXY_KEYS)
      set(key, withLoopback(""));
  return out;
}

/**
 * What a client wrote, without the proxy addresses it was started with: one
 * the client cannot parse is quoted whole on its error stream, and that
 * stream reaches logs and a failed sign-in's words.
 */
export function withoutProxyAddresses(env: NodeJS.ProcessEnv): (text: string) => string {
  const written = new Set<string>();
  for (const [name, value] of Object.entries(env)) {
    const address = value?.trim();
    if (!address || !/^https?_proxy$/i.test(name)) continue;
    // The client drops control characters before it quotes an address.
    for (const form of [address, address.replace(/\p{Cc}/gu, "").trim()]) {
      if (!form) continue;
      written.add(form);
      written.add(JSON.stringify(form).slice(1, -1));
    }
  }
  // The longest first: an address can begin with another.
  const longestFirst = [...written].sort((a, b) => b.length - a.length);
  // i18n-exempt: it stands inside the client's own English words.
  const placeholder = "[proxy address]";
  return (text) =>
    longestFirst.reduce((said, address) => said.replaceAll(address, placeholder), text);
}

/** What each Claude session reads of the person's own setup as its client starts, here and on a computer that runs work. */
export function claudePersonSetupDeps(): Required<
  Pick<ClaudeSessionDeps, "accessSettings" | "network">
> {
  return {
    accessSettings: async () => accessFlagSettings(await readClaudeAccess()),
    network: () => readClaudeNetwork(),
  };
}
