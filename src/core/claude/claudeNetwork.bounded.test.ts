import { expect, it } from "vitest";
import { readClaudeNetwork, withClaudeNetwork } from "./claudeNetwork";

/**
 * Bounded check of the fix for infinitary-labs/infinitary-apps#1821: a Claude
 * client gets the proxy setup Claude Code itself would have with the same
 * settings file over the same environment, loopback stays direct when that
 * file sets a proxy or a no-proxy list, and no other variable changes.
 *
 * Every pair of an app environment and a settings file, each of the four
 * keys below left out or set to one of the values people write, on macOS and
 * on Windows. The expected answers are the client's own reading, typed here:
 * settings over environment, the lowercase spelling first, an empty value as
 * unset, a lone `*` as no proxy at all, and on Windows one variable whatever
 * its case.
 */

const PROXY = [undefined, "", "http://dev:pw@proxy.example.com:8080"] as const;
const LIST = [undefined, "", "*", "git.example.com, .corp.example.com"] as const;
const SETUP = /^(?:https|no)_proxy$/i;
const KEYS = ["HTTPS_PROXY", "https_proxy", "NO_PROXY", "no_proxy"] as const;

function setups(tag: string): Record<string, string>[] {
  const out: Record<string, string>[] = [];
  for (const upper of PROXY)
    for (const lower of PROXY)
      for (const listUpper of LIST)
        for (const listLower of LIST) {
          const values = [upper, lower, listUpper, listLower];
          out.push(
            Object.fromEntries(
              KEYS.flatMap((key, at) => {
                const value = values[at];
                if (value === undefined) return [];
                // Which side a value came from shows in the value itself.
                return [[key, value.replace("example", `${tag}.example`)]];
              }),
            ),
          );
        }
  return out;
}

/** The client's reading of one environment, as Claude Code merges and reads it. */
function reading(layers: Record<string, string | undefined>[], windows: boolean) {
  const seen = new Map<string, string>();
  for (const layer of layers)
    for (const [key, value] of Object.entries(layer))
      if (value !== undefined) seen.set(windows ? key.toUpperCase() : key, value);
  const first = (upper: string, lower: string) => seen.get(lower) || seen.get(upper) || "";
  return {
    proxy: first("HTTPS_PROXY", "https_proxy"),
    direct: first("NO_PROXY", "no_proxy")
      .split(/[\s,]+/)
      .filter(Boolean),
  };
}

it("gives the client the settings file's setup over the environment's, with loopback direct when the file sets one and no other variable changed", () => {
  const OTHER = { PATH: "/usr/bin", ANTHROPIC_CUSTOM_HEADERS: "x-team: 1" };
  let cases = 0;
  for (const platform of ["darwin", "win32"] as const) {
    const windows = platform === "win32";
    for (const launch of setups("app").filter((env) => !windows || oneSpelling(env)))
      for (const network of setups("person")) {
        cases += 1;
        const where = () => JSON.stringify({ platform, launch, network });
        const base = { ...OTHER, ...launch };
        const env = withClaudeNetwork(base, network, platform);
        if (Object.keys(network).length === 0) {
          if (JSON.stringify(env) !== JSON.stringify(base)) expect(env, where()).toEqual(base);
          continue;
        }
        // A Windows child starts with one spelling, so two would leave the older to win.
        if (windows && !oneSpelling(env)) expect.fail(`two spellings: ${where()}`);
        const got = reading([env], windows);
        const wanted = reading([launch, network], windows);
        if (got.proxy !== wanted.proxy) expect(got.proxy, where()).toBe(wanted.proxy);
        const every = wanted.direct.length === 1 && wanted.direct[0] === "*";
        const direct = every ? ["*"] : [...wanted.direct, "127.0.0.1", "localhost", "::1"];
        if (got.direct.join() !== direct.join()) expect(got.direct, where()).toEqual(direct);
        const rest = Object.entries(env).filter(([key]) => !SETUP.test(key));
        if (JSON.stringify(rest) !== JSON.stringify(Object.entries(OTHER)))
          expect(Object.fromEntries(rest), where()).toEqual(OTHER);
      }
  }
  // 144 app environments on macOS; on Windows the 5 x 7 with one spelling of each key.
  expect(cases).toBe((144 + 35) * 144);
});

function oneSpelling(env: NodeJS.ProcessEnv): boolean {
  const names = Object.keys(env).map((key) => key.toUpperCase());
  return new Set(names).size === names.length;
}

it("reads the network keys of the person's own settings and nothing else of any tier", async () => {
  const env = {
    HTTPS_PROXY: "http://proxy.example.com:8080",
    https_proxy: "http://proxy.example.com:8080",
    HTTP_PROXY: "http://proxy.example.com:8080",
    http_proxy: "http://proxy.example.com:8080",
    NO_PROXY: "git.example.com",
    no_proxy: "git.example.com",
    NODE_EXTRA_CA_CERTS: "/etc/company/ca.pem",
  };
  const network = await readClaudeNetwork(async (options) => {
    expect(options).toEqual({ settingSources: ["user"] });
    return {
      effective: {},
      provenance: {},
      sources: [
        {
          source: "user",
          settings: {
            env: { ...env, ANTHROPIC_API_KEY: "sk-made-up", NODE_OPTIONS: "--require ./x.js" },
            hooks: {},
            permissions: { allow: ["Bash"] },
          },
        },
        { source: "managed", settings: { env: { HTTPS_PROXY: "http://managed.example.com" } } },
      ],
    } as Awaited<ReturnType<NonNullable<Parameters<typeof readClaudeNetwork>[0]>>>;
  });
  expect(network).toEqual(env);
});
