import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { builtinProviders } from "@earendil-works/pi-ai/providers/all";
import { ModelRuntime } from "@earendil-works/pi-coding-agent";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { catalogRefreshesSettled, createModelRuntime, onlyComputerKeyServed } from "./modelRuntime";

/**
 * Formal verification (bounded check, from the ask this change answers):
 * Rule: "An account's model list holds only models of providers the person
 * signed in to or defined in models.json, whatever provider key is set in
 * the app's environment."
 *
 * Every provider the installed Pi builds in, with every variable its key auth
 * reads set at once and with each provider's own set alone, runs through the
 * app's real runtime for each state of the sign-in store and of models.json.
 *
 * Rule: "A provider Pi builds in and the app does not offer counts as served
 * only by a key set on the computer exactly when no sign-in to it is stored
 * and models.json was read and does not define it." Every such provider runs
 * through each way the person's own can serve nothing for one start. What
 * that answer does to a first mate's saved model is not checked here: named
 * cases in core.boot.test.ts and firstmateAgent.flagship.test.ts cover it.
 */

/** Offered by Infinitary, so models.json naming one with no key of its own still signs nothing in (INF-6893). */
const OFFERED = ["github-copilot", "kimi-coding", "opencode-go", "openrouter", "xai"];
/**
 * Never in this runtime's list: Bedrock is served only by its own account's
 * runtime (bedrock.ts), Codex takes no pasted key, and Typesafe has no model
 * that chats.
 */
const NEVER_LISTED = ["amazon-bedrock", "openai-codex", "typesafe"];
const PASTED = { type: "api_key", key: "pasted-by-the-person" };
/** What Pi stores of a browser sign-in, still good so no check asks its provider. */
const BROWSER = {
  type: "oauth",
  access: "from-the-browser",
  refresh: "from-the-browser",
  expires: Date.parse("2100-01-01T00:00:00Z"),
};
const PROXY = { baseUrl: "https://proxy.example.com/v1" };

/** The variables each provider's own key auth reads, taken from the installed Pi. */
async function variablesByProvider(credentialsFile: string): Promise<Map<string, string[]>> {
  const read = new Map<string, string[]>();
  for (const provider of builtinProviders()) {
    const names = new Set<string>();
    // A second pass answers each name, so one read only past another is seen too.
    for (const answers of [false, true])
      await provider.auth.apiKey
        ?.resolve({
          ctx: {
            env: async (name) => {
              names.add(name);
              return answers && name !== "GOOGLE_CLOUD_API_KEY" ? credentialsFile : undefined;
            },
            fileExists: async () => answers,
          },
          signal: new AbortController().signal,
        })
        .catch(() => undefined);
    read.set(provider.id, [...names]);
  }
  return read;
}

describe("a provider key set on the computer", () => {
  const before = new Map<string, string | undefined>();
  let dir: string;
  let variables: Map<string, string[]>;

  function set(name: string, value: string | undefined): void {
    if (!before.has(name)) before.set(name, process.env[name]);
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }

  /** Sets these providers' variables and unsets every other provider's. */
  function setKeysOf(providers: readonly string[]): void {
    const wanted = new Set(providers.flatMap((id) => variables.get(id) ?? []));
    for (const name of new Set([...variables.values()].flat()))
      set(
        name,
        !wanted.has(name)
          ? undefined
          : name === "GOOGLE_APPLICATION_CREDENTIALS"
            ? join(dir, "computer-credentials.json")
            : `${name}-set-on-the-computer`,
      );
  }

  beforeEach(async () => {
    dir = scratchDir("infinitary-computer-keys-bounded-");
    writeFileSync(join(dir, "computer-credentials.json"), "{}");
    variables = await variablesByProvider(join(dir, "computer-credentials.json"));
    set("PI_OFFLINE", "1");
    setKeysOf([...variables.keys()]);
  });

  afterEach(async () => {
    await catalogRefreshesSettled();
    for (const [name, value] of before) set(name, value);
    before.clear();
  });

  let stores = 0;
  function storeWith(signedIn: Record<string, unknown>, defined?: Record<string, unknown>) {
    stores += 1;
    const authPath = join(dir, `auth-${stores}.json`);
    const modelsPath = join(dir, `models-${stores}.json`);
    writeFileSync(authPath, JSON.stringify(signedIn), { mode: 0o600 });
    if (defined) writeFileSync(modelsPath, JSON.stringify({ providers: defined }));
    return { authPath, modelsPath, modelsStorePath: join(dir, `store-${stores}.json`) };
  }

  const listed = (runtime: Pick<ModelRuntime, "getAvailableSnapshot">) =>
    [...new Set(runtime.getAvailableSnapshot().map((model) => model.provider))].sort();
  const lists = async (signedIn: Record<string, unknown>, defined?: Record<string, unknown>) =>
    listed(await createModelRuntime(storeWith(signedIn, defined)));
  const listable = () => [...variables.keys()].filter((id) => !NEVER_LISTED.includes(id));

  it("would list every provider that chats on the computer's keys, were Pi left to itself", async () => {
    const pi = await ModelRuntime.create({ ...storeWith({}), allowModelNetwork: false });
    expect(listed(pi)).toEqual([...listable(), "amazon-bedrock"].sort());
    expect(listable()).toEqual(expect.arrayContaining(["anthropic", "google", "openai"]));
  });

  it("lists nothing for an empty store, and only its own provider's models for each pasted key", async () => {
    expect(await lists({})).toEqual([]);
    for (const id of listable()) expect(await lists({ [id]: PASTED }), id).toEqual([id]);
    for (const id of NEVER_LISTED) expect(await lists({ [id]: PASTED }), id).toEqual([]);
  }, 30_000);

  it("lists only its own provider's models for each browser sign-in", async () => {
    const browser = builtinProviders()
      .filter((provider) => provider.auth.oauth)
      .map((provider) => provider.id);
    expect(browser).toEqual(expect.arrayContaining(["github-copilot", "openai-codex", "xai"]));
    for (const id of browser) expect(await lists({ [id]: BROWSER }), id).toEqual([id]);
  }, 30_000);

  it("adds nothing to a Grok account from any one provider's keys alone", async () => {
    for (const id of variables.keys()) {
      setKeysOf([id]);
      expect(await lists({ xai: PASTED }), id).toEqual(["xai"]);
    }
  }, 30_000);

  it("adds only the provider models.json defines, with a key of its own there or the computer's", async () => {
    for (const id of listable().filter((each) => each !== "xai")) {
      const added = [id, "xai"].sort();
      expect(await lists({ xai: PASTED }, { [id]: { ...PROXY, apiKey: "own" } }), id).toEqual(
        added,
      );
      expect(await lists({ xai: PASTED }, { [id]: PROXY }), id).toEqual(
        OFFERED.includes(id) ? ["xai"] : added,
      );
    }
    const custom = {
      ...PROXY,
      api: "openai-completions",
      apiKey: "$OPENAI_API_KEY",
      models: [{ id: "team-model" }],
    };
    expect(await lists({ xai: PASTED }, { "team-proxy": custom })).toEqual(["team-proxy", "xai"]);
  }, 30_000);

  it("follows models.json as a definition comes and goes", async () => {
    const store = storeWith({ xai: PASTED });
    const runtime = await createModelRuntime(store);
    const define = async (providers: Record<string, unknown>) => {
      writeFileSync(store.modelsPath, JSON.stringify({ providers }));
      await runtime.refresh({ allowNetwork: false });
      return listed(runtime);
    };
    for (const id of listable().filter((each) => each !== "xai" && !OFFERED.includes(each))) {
      expect(await define({ [id]: PROXY }), id).toEqual([id, "xai"].sort());
      expect(await define({}), id).toEqual(["xai"]);
    }
  }, 30_000);

  it("takes a provider for the computer key's alone only when nothing of the person's names it", async () => {
    const unoffered = [...variables.keys()].filter(
      (id) => !OFFERED.includes(id) && !["amazon-bedrock", "openai-codex"].includes(id),
    );
    expect(unoffered).toEqual(expect.arrayContaining(["anthropic", "google", "openai"]));
    // Each turn puts every provider in the next of three states, beside others in the other two.
    for (const turn of [0, 1, 2]) {
      const inState = (state: number, entry: unknown) =>
        Object.fromEntries(
          unoffered.filter((_, at) => (at + turn) % 3 === state).map((id) => [id, entry]),
        );
      const defined = inState(1, { ...PROXY, apiKey: "$A_VARIABLE_UNSET_FOR_THIS_START" });
      const signedIn = inState(2, { type: "api_key", key: "!exit 1" });
      const runtime = await createModelRuntime(storeWith({ xai: PASTED, ...signedIn }, defined));
      expect(unoffered.filter((id) => onlyComputerKeyServed(runtime, id))).toEqual(
        Object.keys(inState(0, undefined)),
      );
      expect(onlyComputerKeyServed(runtime, "team-proxy")).toBe(false);
    }
    const unreadable = storeWith({ xai: PASTED });
    writeFileSync(unreadable.modelsPath, '{ "providers": { "openai": ');
    const runtime = await createModelRuntime(unreadable);
    expect(unoffered.filter((id) => onlyComputerKeyServed(runtime, id))).toEqual([]);
  }, 30_000);

  // Google Vertex AI signs in with a project and place and no key, so a key
  // from the environment must not answer for that sign-in.
  it("answers a sign-in that stores no key from its own settings", async () => {
    const env = {
      GOOGLE_CLOUD_PROJECT: "the-persons-project",
      GOOGLE_CLOUD_LOCATION: "global",
      GOOGLE_APPLICATION_CREDENTIALS: join(dir, "computer-credentials.json"),
    };
    const runtime = await createModelRuntime(
      storeWith({ "google-vertex": { type: "api_key", env } }),
    );
    expect(listed(runtime)).toEqual(["google-vertex"]);
    expect((await runtime.getAuth("google-vertex"))?.auth.apiKey).toBeUndefined();
  });
});
