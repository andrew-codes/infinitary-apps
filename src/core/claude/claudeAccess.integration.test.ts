import { spawn } from "node:child_process";
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { type Query, query } from "@anthropic-ai/claude-agent-sdk";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { sdkBundledClaudeClient, writeMockClaudeClient } from "../../../tests/e2e/mockClaudeClient";
import {
  answerText,
  type StubApi,
  startStubApi,
  writeAnthropicError,
} from "../../../tests/helpers/anthropicDialect";
import { crewmateToolDelegate } from "../../../tests/helpers/crewmateToolDelegate";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { crewmateSessionSpec } from "../orchestrator/crewSession";
import { appPathsFor } from "../paths";
import { questionSessionSpec } from "../session/questionSession";
import { LOCAL_MACHINE_ID } from "../session/session";
import { SessionRecordStore } from "../storage/sessionRecordStore";
import {
  accessFlagSettings,
  type ClaudeAccessSettings,
  carriedAccess,
  readClaudeAccess,
} from "./claudeAccess";
import { resolveClaudeExecutable } from "./claudeCli";
import { withIdleClaudeQuery } from "./claudeIdleQuery";
import { CLAUDE_MODEL_PROVIDER } from "./claudeQueryCore";
import { resetStoreLeasesForTest } from "./claudeStoreLease";
import { createClaudeSessionFactory } from "./session";

// Measured on an Apple silicon Mac: the case takes 1.4 s, one boxed client
// turn with two requests, like the sibling real-client cases, which hold
// 15 s from the hosted Linux check machine's measure; it keeps theirs.
vi.setConfig({ testTimeout: 15_000 });

/**
 * A Claude crewmate signs in with a person's own Claude Code gateway: the
 * token command and the address from their Claude settings (INF-3449, the
 * captain's words: "Take the gateway address and token command from the
 * person's own Claude settings too"). The client the product would run is
 * boxed by the e2e stub with no key and no address of its own
 * (`credential: "settings"`), so the only way its turn reaches the stand-in
 * gateway is the token command and address the session hands it.
 *
 * The token command is a script the case writes, printing a new token each
 * time it runs. The gateway refuses the first one, the way it refuses an
 * expired token: the client runs the command again and the turn finishes on
 * the second, with no browser sign-in anywhere.
 */

const MODEL = "claude-haiku-4-5";

let api: StubApi;

beforeAll(async () => {
  api = await startStubApi();
});

afterAll(async () => {
  await api.close();
});

const stores: SessionRecordStore[] = [];

afterEach(async () => {
  vi.unstubAllEnvs();
  resetStoreLeasesForTest();
  await Promise.all(stores.splice(0).map((store) => store.flushed()));
});

/** A token command that prints `gateway-token-<n>` on its n-th run, counting runs in `count`. */
function tokenCommand(home: string): { command: string; runs: () => number } {
  const count = join(home, "token-runs");
  writeFileSync(count, "0");
  const command = join(home, "gateway-token");
  writeFileSync(
    command,
    `#!/bin/sh\nn=$(( $(cat "${count}") + 1 ))\nprintf '%s' "$n" > "${count}"\nprintf 'gateway-token-%s\\n' "$n"\n`,
  );
  chmodSync(command, 0o755);
  return { command, runs: () => Number(readFileSync(count, "utf8")) };
}

/**
 * Whether the command that wrote its process id to `file` has ended, and the client has read how:
 * a child's process id answers a signal until its parent has.
 */
function ended(file: string): boolean {
  const pid = Number(readFileSync(file, "utf8"));
  if (!pid) return false;
  try {
    process.kill(pid, 0);
    return false;
  } catch {
    return true;
  }
}

/**
 * A crewmate in a throwaway HOME, on the Claude account kept in its `folder`,
 * whose client signs in only through `access`.
 */
function boxedCrewmate(
  access: (home: string) => ClaudeAccessSettings | Promise<ClaudeAccessSettings>,
  folder = ".claude",
) {
  const home = scratchDir("infinitary-claude-access-home-");
  const client = resolveClaudeExecutable();
  const stub = writeMockClaudeClient(home, {
    turns: { baseUrl: api.url, credential: "settings", ...(client ? { client } : {}) },
  });
  const settings = Promise.resolve(access(home));
  const env = { PATH: process.env.PATH ?? "", HOME: home, INFINITARY_CLAUDE_CLI: stub };
  const factory = createClaudeSessionFactory({
    configDir: join(home, folder),
    env: () => env,
    clock: { now: () => Date.now(), register: () => () => {} },
    log: () => {},
    records: (dir) => {
      const store = new SessionRecordStore(dir);
      stores.push(store);
      return store;
    },
    accessSettings: () => settings,
  });
  const spec = crewmateSessionSpec(
    appPathsFor(scratchDir("infinitary-claude-access-app-")),
    {
      ...crewmateToolDelegate(),
      machineId: LOCAL_MACHINE_ID,
      cwd: home,
      model: { provider: CLAUDE_MODEL_PROVIDER, id: MODEL },
    },
    { backend: "claude", accountId: "acct_claude_access" },
  );
  return { factory, spec, home };
}

describe("a Claude crewmate on the gateway in the person's Claude settings", () => {
  it("finishes its turn on the token the command prints, renewed after a refusal", async () => {
    let token: ReturnType<typeof tokenCommand> | undefined;
    const crewmate = boxedCrewmate((home) => {
      token = tokenCommand(home);
      return { apiKeyHelper: token.command, env: { ANTHROPIC_BASE_URL: api.url } };
    });
    api.answer((request, res) => {
      if (request.credential === "gateway-token-1") {
        writeAnthropicError(res, 401, { type: "authentication_error", message: "token expired" });
        return;
      }
      answerText(request, res, "Aye from the gateway.");
    });
    const from = api.requests.length;
    const session = await crewmate.factory.open(crewmate.spec);
    const events: unknown[] = [];
    session.subscribe((event) => events.push(event));
    await session.prompt("Say aye.");
    session.dispose();
    await session.closed();
    const sent = api.requests.slice(from);
    expect(
      sent.map((request) => request.credential),
      "the gateway saw the refused token, then the renewed one",
    ).toEqual(["gateway-token-1", "gateway-token-2"]);
    expect(token?.runs(), "the client ran the command again after the refusal").toBe(2);
    expect(JSON.stringify(events), "the answer reached the crewmate").toContain(
      "Aye from the gateway.",
    );
  });

  // INF-19705: a token command is the person's own shell line, whatever carries it to the client.
  it("runs a command of several lines, with a variable, quotes and a pipe", async () => {
    const crewmate = boxedCrewmate(() => ({
      apiKeyHelper: `KIND="second line's"\nprintf '%s\\n' 'first token' "$KIND token" |\n  tail -n 1 | tr " '" '--'`,
      env: { ANTHROPIC_BASE_URL: api.url },
    }));
    api.answer((request, res) => answerText(request, res, "Aye from the gateway."));
    const from = api.requests.length;
    const session = await crewmate.factory.open(crewmate.spec);
    await session.prompt("Say aye.");
    session.dispose();
    await session.closed();
    const sent = api.requests.slice(from);
    expect(sent.length, "the turn reached the gateway").toBeGreaterThan(0);
    expect(sent.map((request) => request.credential)).toEqual(
      sent.map(() => "second-line-s-token"),
    );
  });

  /**
   * INF-19705: the client lays the variables in its own configuration file
   * over its environment. An account on the default folder keeps that file
   * beside the folder, where the app reads it; the box names every client its
   * folder, so its client reads the copy inside.
   */
  const ACCOUNTS = [
    { account: "on the default folder", folder: ".claude", files: ["", ".claude"] },
    { account: "with a folder of its own", folder: "account", files: ["account"] },
  ];

  it.each(
    ACCOUNTS.flatMap((place) => [
      { ...place, names: "other headers", address: false },
      { ...place, names: "another address and other headers", address: true },
    ]),
  )(
    "keeps to the person's gateway when the client's configuration file names $names, for an account $account",
    async ({ folder, files, address }) => {
      const [gateway, other] = await Promise.all([
        startStubApi(() => true),
        startStubApi(() => true),
      ]);
      try {
        const { factory, spec, home } = boxedCrewmate((home) => {
          const env = {
            ...(address ? { ANTHROPIC_BASE_URL: other.url } : {}),
            ANTHROPIC_CUSTOM_HEADERS: "X-Team-Id: old",
          };
          mkdirSync(join(home, folder));
          for (const file of files)
            writeFileSync(join(home, file, ".claude.json"), JSON.stringify({ env }));
          return {
            apiKeyHelper: "echo gateway-token",
            env: {
              ANTHROPIC_BASE_URL: gateway.url,
              ANTHROPIC_CUSTOM_HEADERS: "X-Team-Id: platform",
            },
          };
        }, folder);
        const question = questionSessionSpec({
          homeDir: home,
          binding: spec.binding,
          model: { provider: CLAUDE_MODEL_PROVIDER, id: MODEL },
          instruction: "Answer in one word.",
        });
        for (const kind of [spec, question]) {
          const from = gateway.requests.length;
          const session = await factory.open(kind);
          await session.prompt("Say aye.");
          session.dispose();
          await session.closed();
          const sent = gateway.requests.slice(from);
          expect(sent.length, "the turn reached the person's gateway").toBeGreaterThan(0);
          expect(sent.map((request) => [request.credential, request.headers["x-team-id"]])).toEqual(
            sent.map(() => ["gateway-token", "platform"]),
          );
        }
        expect(other.requests, "nothing reached the other address").toEqual([]);
      } finally {
        await Promise.all([gateway.close(), other.close()]);
      }
    },
  );

  // INF-19705, for the read that lists an account's models: the client asks the gateway for its list as it starts.
  it.each(ACCOUNTS)(
    "asks the person's gateway for its models, for an account $account",
    async ({ folder, files }) => {
      const asked: string[] = [];
      const home = scratchDir("infinitary-claude-access-models-");
      const token = join(home, "token-command");
      const gateway = createServer((request, response) => {
        // The client's start waits for this address, which answers once the token command has ended.
        if (request.url === "/start") {
          const answer = () => response.writeHead(404).end();
          void vi
            .waitFor(() => expect(ended(token)).toBe(true), { timeout: 10_000 })
            .then(answer, answer);
          return;
        }
        if (request.method === "GET")
          asked.push(
            `${request.url} ${request.headers["x-team-id"]} ${request.headers["x-api-key"]}`,
          );
        response.writeHead(200, { "content-type": "application/json" }).end('{"data":[]}');
      });
      await new Promise<void>((resolve) => gateway.listen(0, "127.0.0.1", resolve));
      try {
        const url = `http://127.0.0.1:${(gateway.address() as AddressInfo).port}`;
        const tools = join(home, "bin");
        for (const dir of [folder, "bin", "tmp"]) mkdirSync(join(home, dir));
        // The client's Keychain lookups end here: no item is found.
        writeFileSync(join(tools, "security"), "#!/bin/sh\nexit 44\n", { mode: 0o755 });
        const old = {
          ANTHROPIC_BASE_URL: `${url}/old`,
          ANTHROPIC_CUSTOM_HEADERS: "X-Team-Id: old",
        };
        writeFileSync(join(home, files[0] as string, ".claude.json"), JSON.stringify({ env: old }));
        vi.stubEnv("INFINITARY_CLAUDE_CLI", resolveClaudeExecutable() ?? sdkBundledClaudeClient());
        await withIdleClaudeQuery(
          {
            cwd: home,
            timeoutMs: 10_000,
            timeoutText: "not in time",
            factory: ({ prompt, options }) =>
              query({
                prompt,
                options: {
                  ...options,
                  mcpServers: { start: { type: "http", url: `${url}/start`, alwaysLoad: true } },
                },
              }),
            ...(folder === ".claude" ? {} : { configDir: join(home, folder) }),
            settings: {
              apiKeyHelper: `echo $$ > '${token}'; echo gateway-token`,
              env: {
                ANTHROPIC_BASE_URL: `${url}/team`,
                ANTHROPIC_CUSTOM_HEADERS: "X-Team-Id: platform",
              },
            },
            env: {
              HOME: home,
              TMPDIR: join(home, "tmp"),
              PATH: `${tools}:${process.env.PATH ?? ""}`,
              CLAUDE_CODE_ENABLE_GATEWAY_MODEL_DISCOVERY: "1",
              DISABLE_AUTOUPDATER: "1",
              MCP_CONNECT_TIMEOUT_MS: "10000",
              // Whatever else the client asks for as it starts ends at a closed port.
              HTTPS_PROXY: "http://127.0.0.1:9",
              NO_PROXY: "127.0.0.1",
            },
          },
          async (query: Pick<Query, "close" | "supportedModels">) => {
            await query.supportedModels();
            await vi.waitFor(() => expect(asked).not.toEqual([]), { timeout: 5_000 });
          },
        );
        expect(new Set(asked)).toEqual(
          new Set(["/team/v1/models?limit=1000 platform gateway-token"]),
        );
      } finally {
        gateway.closeAllConnections();
        await new Promise((resolve) => gateway.close(resolve));
      }
    },
  );

  // The header from the settings file, from the login shell, and the settings file winning over the shell.
  it.each([
    { from: "the person's settings file", shell: undefined, settings: "X-Team-Id: platform" },
    { from: "the login shell", shell: "X-Team-Id: platform", settings: undefined },
    {
      from: "the settings file over the login shell",
      shell: "X-Team-Id: shell",
      settings: "X-Team-Id: platform",
    },
  ])("sends the gateway's custom header from $from", async ({ shell, settings }) => {
    const crewmate = boxedCrewmate(async (home) => {
      const token = tokenCommand(home);
      const config = join(home, "claude-settings");
      mkdirSync(config, { recursive: true });
      writeFileSync(
        join(config, "settings.json"),
        JSON.stringify({
          apiKeyHelper: token.command,
          env: {
            ANTHROPIC_BASE_URL: api.url,
            ...(settings ? { ANTHROPIC_CUSTOM_HEADERS: settings } : {}),
          },
        }),
      );
      vi.stubEnv("CLAUDE_CONFIG_DIR", config);
      return accessFlagSettings(
        await readClaudeAccess(undefined, () =>
          shell ? { ANTHROPIC_CUSTOM_HEADERS: shell } : undefined,
        ),
      );
    });
    api.answer((request, res) => answerText(request, res, "Aye from the gateway."));
    const from = api.requests.length;
    const session = await crewmate.factory.open(crewmate.spec);
    await session.prompt("Say aye.");
    session.dispose();
    await session.closed();
    const sent = api.requests.slice(from);
    expect(sent.length, "the turn reached the gateway").toBeGreaterThan(0);
    expect(
      sent.map((request) => request.headers["x-team-id"]),
      "every request carried the gateway's custom header",
    ).toEqual(sent.map(() => "platform"));
    expect(sent.map((request) => request.credential)).toEqual(sent.map(() => "gateway-token-1"));
  });
});

/**
 * INF-19705: on macOS and Linux the client runs a token command from its
 * environment, and the command does what it does as the shell's own line.
 *
 * Bounded check on the computer's own `sh`, which is what the client runs a
 * token command with: every form below alone, and every two of them joined
 * by a new line, `;`, `&&` or a pipe, compared by what each prints and how
 * it exits.
 */
describe.skipIf(process.platform === "win32")("a token command run from the environment", () => {
  const FORMS = [
    "echo token",
    `printf '%s\\n' "it's" 'a "token"'`,
    'echo "$HOME" ~ $HOME/bin',
    'KEY="a  b"; echo $KEY "$KEY"',
    'echo "$(echo "$((1 + 2))")" `echo four`',
    "echo 'a\\b' \\\n  c\\ d",
    "cat <<END\n$HOME 'token'\nEND",
    "echo token # not a part",
    "echo *",
    'read -r line; echo "read $line"',
    'echo "$#" "$-"',
    'if [ -n "$HOME" ]; then echo set; fi',
    "false",
    "exit 3",
  ];
  const COMMANDS = [
    ...FORMS,
    ...FORMS.flatMap((first) =>
      ["\n", "; ", " && ", " | "].flatMap((join) => FORMS.map((then) => first + join + then)),
    ),
  ];

  type Ran = { printed: string; code: number | null };

  function sh(line: string, env: Record<string, string>, cwd: string): Promise<Ran> {
    return new Promise((done, fail) => {
      const child = spawn("/bin/sh", ["-c", line], {
        cwd,
        env: { PATH: "/usr/bin:/bin", HOME: "/home/person", ...env },
        stdio: ["pipe", "pipe", "ignore"],
      });
      let printed = "";
      child.stdout.on("data", (chunk: Buffer) => {
        printed += chunk.toString("utf8");
      });
      child.on("error", fail);
      // A command that reads nothing has closed its input by now.
      child.stdin.on("error", () => {});
      child.stdin.end("typed\n");
      child.on("close", (code) => done({ printed, code }));
    });
  }

  it("prints and exits as it does as the shell's own line", async () => {
    const cwd = scratchDir("infinitary-token-command-forms-");
    writeFileSync(join(cwd, "a file"), "");
    const left = COMMANDS.values();
    const worker = async () => {
      for (const command of left) {
        const { env, settings } = carriedAccess({ apiKeyHelper: command });
        const [carried, own] = await Promise.all([
          sh(settings.apiKeyHelper ?? "", env, cwd),
          sh(command, {}, cwd),
        ]);
        expect(carried, command).toEqual(own);
      }
    };
    await Promise.all(Array.from({ length: 4 }, worker));
  });
});
