import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import {
  createServer,
  request as httpRequest,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from "node:http";
import { createServer as createHttpsServer } from "node:https";
import type { AddressInfo, Socket } from "node:net";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { sdkBundledClaudeClient, writeMockClaudeClient } from "../../../tests/e2e/mockClaudeClient";
import { answerText, type StubApi, startStubApi } from "../../../tests/helpers/anthropicDialect";
import { codingSpec } from "../../../tests/helpers/codingSession";
import { collectorTlsFixture } from "../../../tests/helpers/collectorTlsFixture";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { seatSpec } from "../../../tests/helpers/seatSession";
import { questionSessionSpec } from "../session/questionSession";
import type { SessionEvent, SessionSpec } from "../session/session";
import { SessionRecordStore } from "../storage/sessionRecordStore";
import type { ClaudeCallCost } from "./claudeCallUsage";
import { runClaude } from "./claudeCli";
import { ClaudeCostReports } from "./claudeCostReports";
import { claudePersonSetupDeps } from "./claudeNetwork";
import { resetStoreLeasesForTest } from "./claudeStoreLease";
import { askClaudeUsage, CLAUDE_USAGE_READ } from "./claudeUsageRead";
import { createClaudeSessionFactory } from "./session";

/**
 * Every Claude client the app starts uses the proxy and certificate
 * authority in the person's own Claude Code settings
 * (infinitary-labs/infinitary-apps#1821: a turn went straight to the
 * provider and nothing said so).
 *
 * The client is the real one, boxed by the e2e stub. Its provider is a name
 * that never resolves (`.invalid`, RFC 2606), served over HTTPS under an
 * authority no computer trusts and reachable only through the stand-in
 * proxy, which asks for a password: a turn that finishes went through the
 * proxy and trusted the authority, and one that skips either goes nowhere.
 */
vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 });

const PROVIDER = "provider.invalid";
const PASSWORD = "proxy-password-5e1d";
const SIGN_IN = `dev:${PASSWORD}`;
const MODEL = "claude-haiku-4-5";

let api: StubApi;
let proxy: Awaited<ReturnType<typeof startProxy>>;

/** A company proxy: CONNECT for the provider, plain requests recorded and refused, both signed in. */
async function startProxy(upstream: string) {
  const tls = collectorTlsFixture(scratchDir("infinitary-claude-network-ca-"), PROVIDER);
  const targets: string[] = [];
  const sockets = new Set<Socket>();
  const provider = createHttpsServer(
    { key: tls.serverKey, cert: tls.serverCert, ALPNProtocols: ["http/1.1"] },
    (req: IncomingMessage, res: ServerResponse) => {
      const out = httpRequest(
        new URL(req.url ?? "/", upstream),
        { method: req.method, headers: { ...req.headers, host: new URL(upstream).host } },
        (back) => {
          res.writeHead(back.statusCode ?? 502, back.headers);
          back.pipe(res);
        },
      );
      out.on("error", () => res.destroy());
      req.pipe(out);
    },
  );
  const signedIn = (req: IncomingMessage) =>
    req.headers["proxy-authorization"] === `Basic ${Buffer.from(SIGN_IN).toString("base64")}`;
  const server: Server = createServer((req, res) => {
    targets.push(new URL(req.url ?? "/", "http://no-target").host);
    res.writeHead(403).end();
  });
  server.on("connection", (socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
    socket.on("error", () => socket.destroy());
  });
  server.on("connect", (req, socket: Socket) => {
    targets.push(req.url ?? "");
    if (!signedIn(req)) socket.end("HTTP/1.1 407 Proxy Authentication Required\r\n\r\n");
    else if (req.url !== `${PROVIDER}:443`) socket.end("HTTP/1.1 403 Forbidden\r\n\r\n");
    else {
      socket.write("HTTP/1.1 200 Connection Established\r\n\r\n");
      provider.emit("connection", socket);
    }
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const at = `127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    /** The keys as a person writes them in their settings file's `env`. */
    settings: {
      HTTPS_PROXY: `http://${SIGN_IN}@${at}`,
      HTTP_PROXY: `http://${SIGN_IN}@${at}`,
      NODE_EXTRA_CA_CERTS: tls.caPath,
    },
    targets,
    close: async () => {
      for (const socket of sockets) socket.destroy();
      await new Promise((resolve) => server.close(resolve));
    },
  };
}

beforeAll(async () => {
  api = await startStubApi((body) => (body.system ?? []).length > 0);
  // The client's own report names each call by the provider's request id.
  api.answer((request, res) => {
    res.setHeader("request-id", `req_network_${request.n}`);
    answerText(request, res, "Aye.");
  });
  proxy = await startProxy(api.url);
});

afterAll(async () => {
  await proxy.close();
  await api.close();
});

const stores: SessionRecordStore[] = [];

afterEach(async () => {
  vi.unstubAllEnvs();
  resetStoreLeasesForTest();
  await Promise.all(stores.splice(0).map((store) => store.flushed()));
});

/** A throwaway HOME whose own Claude Code settings file holds `env`. */
function homeWith(env: Record<string, string> | undefined): string {
  const home = scratchDir("infinitary-claude-network-home-");
  const own = join(home, ".claude");
  mkdirSync(own, { recursive: true });
  if (env) writeFileSync(join(own, "settings.json"), JSON.stringify({ env }));
  vi.stubEnv("HOME", home);
  vi.stubEnv("USERPROFILE", home);
  vi.stubEnv("CLAUDE_CONFIG_DIR", own);
  return home;
}

type Role = "crewmate" | "first mate" | "question";

function specFor(role: Role, home: string): SessionSpec {
  const binding = { backend: "claude" as const, accountId: "acct_claude_network" };
  const model = { provider: "anthropic-claude", id: MODEL };
  const cwd = join(home, "work");
  mkdirSync(cwd);
  if (role === "crewmate") return codingSpec({ binding, cwd, model });
  if (role === "first mate")
    return seatSpec({ cwd, sessionsDir: join(home, "record"), binding, model, tools: [] });
  return questionSessionSpec({ homeDir: cwd, binding, model, instruction: "Answer aye." });
}

/** One turn of `role`, wired as the home and a computer that runs work wire it. */
async function turn(
  role: Role,
  env: Record<string, string> | undefined,
  address = `https://${PROVIDER}`,
) {
  const home = homeWith(env);
  const started = join(home, "client-arguments");
  const client = join(home, "client");
  writeFileSync(
    client,
    `#!/bin/sh\nprintf '%s\\n' "$@" >> '${started}'\nexec '${sdkBundledClaudeClient()}' "$@"\n`,
  );
  chmodSync(client, 0o755);
  const stub = writeMockClaudeClient(home, { turns: { baseUrl: address, maxRetries: 0, client } });
  const launch = { PATH: process.env.PATH ?? "", HOME: home, INFINITARY_CLAUDE_CLI: stub };
  const logs: string[] = [];
  const priced: ClaudeCallCost[] = [];
  const receiver = new ClaudeCostReports();
  const factory = createClaudeSessionFactory({
    configDir: join(home, ".claude"),
    env: () => launch,
    clock: { now: () => Date.now(), register: () => () => {} },
    log: (line) => logs.push(line),
    records: (dir) => {
      const store = new SessionRecordStore(dir);
      stores.push(store);
      return store;
    },
    ...claudePersonSetupDeps(),
    costReportingAllowed: async () => true,
    costReports: {
      subscribe: (id, report) =>
        receiver.subscribe(id, (cost) => {
          priced.push(cost);
          report(cost);
        }),
    },
  });
  const reached = api.requests.length;
  const through = proxy.targets.length;
  const events: SessionEvent[] = [];
  const session = await factory.open(specFor(role, home));
  session.subscribe((event) => events.push(event));
  const failure = await session.prompt("Say aye.").then(
    () => undefined,
    (error: unknown) => String(error),
  );
  // The client flushes its reports as it exits.
  session.dispose();
  await session.closed();
  return {
    reached: api.requests.length - reached,
    through: proxy.targets.slice(through),
    arguments: existsSync(started) ? readFileSync(started, "utf8") : "",
    said: JSON.stringify({ logs, events, failure }),
    priced,
  };
}

describe("the proxy and certificate authority in the person's own Claude Code settings", () => {
  it.each<Role>(["crewmate", "first mate", "question"])(
    "carry a %s's turn, with the proxy's password in no log or event",
    async (role) => {
      const ran = await turn(role, proxy.settings);
      expect(ran.reached, ran.said).toBe(1);
      expect(ran.through).toContain(`${PROVIDER}:443`);
      expect(ran.arguments).toContain("--setting-sources");
      expect(ran.arguments).not.toContain(PASSWORD);
      expect(ran.said).not.toContain(PASSWORD);
    },
  );

  // The client quotes a proxy address it cannot parse whole.
  it.each<[Role, string, string]>([
    ["crewmate", "", SIGN_IN],
    ["question", "", SIGN_IN],
    // It drops a control character before it quotes the address.
    ["crewmate", " with a tab in it", SIGN_IN.replace("password", "pass\tword")],
    ["question", " with a C1 control in it", SIGN_IN.replace("password", "pass\u009bword")],
  ])(
    "keep the password of an address the client cannot parse out of a %s's logs and events%s",
    async (role, _with, signIn) => {
      const ran = await turn(role, { HTTPS_PROXY: `http://${signIn}@bad host:1` });
      expect(ran.said).toContain("Invalid proxy URL in HTTPS_PROXY");
      expect(ran.said).not.toContain(PASSWORD);
    },
  );

  it("keep that password out of what a sign-in or status run hands back", async () => {
    const home = homeWith({ HTTPS_PROXY: `http://${SIGN_IN}@bad host:1` });
    const client = join(home, "client");
    // The real client's own words (measured on 2.1.234); run bare, its
    // sign-in status asks the computer's Keychain.
    writeFileSync(
      client,
      `#!/bin/sh\nprintf 'Invalid proxy URL in HTTPS_PROXY: "%s" cannot be parsed as a URL.' "$HTTPS_PROXY" >&2\nexit 1\n`,
    );
    chmodSync(client, 0o755);
    vi.stubEnv("INFINITARY_CLAUDE_CLI", client);
    const ran = await runClaude(["auth", "status"], join(home, ".claude"));
    expect(ran.stderr).toBe(
      'Invalid proxy URL in HTTPS_PROXY: "[proxy address]" cannot be parsed as a URL.',
    );
  });

  it("leave a crewmate's usage reports to the app's own receiver, which no proxy reaches", async () => {
    const ran = await turn("crewmate", { ...proxy.settings, NO_PROXY: "git.example.com" });
    expect(ran.priced.length, "the turn was priced from the client's own report").toBe(1);
    expect(new Set(ran.through)).toEqual(new Set([`${PROVIDER}:443`]));
  });

  it("change nothing for a person who set neither", async () => {
    const ran = await turn("crewmate", { DISABLE_TELEMETRY: "1" }, api.url);
    expect(ran.reached, ran.said).toBe(1);
    expect(ran.through).toEqual([]);
  });

  it("reach the client's sign-in, status and allowance runs", async () => {
    const home = homeWith(proxy.settings);
    const seen = join(home, "seen");
    const client = join(home, "client");
    writeFileSync(
      client,
      `#!/bin/sh\nprintf '%s|%s' "$HTTPS_PROXY" "$NODE_EXTRA_CA_CERTS" > '${seen}'\n`,
    );
    chmodSync(client, 0o755);
    vi.stubEnv("INFINITARY_CLAUDE_CLI", client);
    const expected = `${proxy.settings.HTTPS_PROXY}|${proxy.settings.NODE_EXTRA_CA_CERTS}`;
    await runClaude(["auth", "status"], join(home, ".claude"));
    expect(readFileSync(seen, "utf8")).toBe(expected);
    let idle: NodeJS.ProcessEnv | undefined;
    await askClaudeUsage({
      configDir: join(home, ".claude"),
      factory: ({ options }) => {
        idle = options.env;
        return { [CLAUDE_USAGE_READ]: async () => ({}) as never, close: () => {} };
      },
    });
    expect(`${idle?.HTTPS_PROXY}|${idle?.NODE_EXTRA_CA_CERTS}`).toBe(expected);
  });
});
