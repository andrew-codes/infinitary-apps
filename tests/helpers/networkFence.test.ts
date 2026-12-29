import { execFile, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer as createHttpServer } from "node:http";
import type { AddressInfo } from "node:net";
import { createServer } from "node:net";
import { join } from "node:path";
import { chromium } from "@playwright/test";
import { describe, expect, it } from "vitest";
import { chromiumLaunchOptions } from "./browserChromiumTemp";
import { CHROMIUM_HOST_RULES, fenceEnv, LIVE_LANES, liveSwitch, unfenced } from "./closedRun";

/**
 * INF-16544: a test run answers only this computer. The cases are the
 * services the app asks with a made-up sign-in (the rows of the deleted
 * tests/e2e-provider-addresses.bounded.test.ts, each provider's own host),
 * and the starters list and managed policy two journey workers asked for
 * real. Each runs in a child that takes the fence as every process a run
 * starts does: through `NODE_OPTIONS`.
 */

const HOSTS = [
  "chatgpt.com",
  "api.x.ai",
  "grok.com",
  "api.anthropic.com",
  "api.kimi.com",
  "api.individual.githubcopilot.com",
  "api.github.com",
  "openrouter.ai",
  "opencode.ai",
  "generativelanguage.googleapis.com",
  "pi.dev",
  "infinitary.app",
];

function inChild(script: string, env: NodeJS.ProcessEnv = fenceEnv({})): unknown {
  const run = spawnSync(process.execPath, ["-e", script], {
    env: { ...env, PATH: process.env.PATH },
    encoding: "utf8",
    timeout: 30_000,
  });
  if (run.status !== 0) throw new Error(`child failed: ${run.stderr}`);
  return JSON.parse(run.stdout);
}

// The servers a case listens on answer from this process, which a blocking spawn would stall.
function inChildAsync(script: string): Promise<unknown> {
  return new Promise((resolve, reject) => {
    execFile(
      process.execPath,
      ["-e", script],
      { env: { ...fenceEnv({}), PATH: process.env.PATH }, timeout: 30_000 },
      (error, stdout, stderr) =>
        error ? reject(new Error(stderr || String(error))) : resolve(JSON.parse(stdout)),
    );
  });
}

const settle = (call: string) =>
  `(async () => { let out; try { out = { ok: await (${call}) }; } catch (e) { out = { code: e.code ?? e.cause?.code, message: String(e.message) + String(e.cause?.message ?? "") }; } console.log(JSON.stringify(out)); })()`;

describe("the network fence", () => {
  it.each(HOSTS)("fails a fetch to %s as a name that does not exist", (host) => {
    const result = inChild(settle(`fetch("https://${host}/")`)) as {
      code: string;
      message: string;
    };
    expect(result.code).toBe("ENOTFOUND");
    expect(result.message).toContain("network fence");
  });

  it.each(HOSTS)("finds no name for %s", (host) => {
    const result = inChild(settle(`require("node:dns").promises.lookup("${host}")`)) as {
      code: string;
    };
    expect(result.code).toBe("ENOTFOUND");
  });

  it("refuses a direct connection to an address that is not this computer's", () => {
    const result = inChild(
      settle(
        `new Promise((resolve, reject) => require("node:net").connect(443, "93.184.216.34").once("connect", resolve).once("error", reject))`,
      ),
    ) as { code: string };
    expect(result.code).toBe("ECONNREFUSED");
  });

  it.skipIf(process.platform === "win32")(
    "lets a connection to loopback and a local socket through",
    async () => {
      const server = createServer((socket) => socket.end("hello"));
      await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
      const port = (server.address() as { port: number }).port;
      // A Mac's socket path holds 103 characters, which the run's own temporary folder can exceed.
      const folder = mkdtempSync(join("/tmp", "fence-"));
      const path = join(folder, "l.sock");
      const unix = createServer((socket) => socket.end("hello"));
      await new Promise<void>((resolve) => unix.listen(path, resolve));
      try {
        const read = (target: string) =>
          settle(
            `new Promise((resolve, reject) => { const s = ${target}; let t = ""; s.on("data", (d) => (t += d)).on("end", () => resolve(t)).on("error", reject); })`,
          );
        const net = 'require("node:net")';
        const byPort = await inChildAsync(read(`${net}.connect(${port}, "localhost")`));
        const byPath = await inChildAsync(read(`${net}.connect(${JSON.stringify(path)})`));
        expect(byPort).toEqual({ ok: "hello" });
        expect(byPath).toEqual({ ok: "hello" });
      } finally {
        server.close();
        unix.close();
        rmSync(folder, { recursive: true, force: true });
      }
    },
  );

  // INF-16544: src/core/pi/bedrockConnection.integration.test.ts reaches its stand-in by a name its
  // own resolver answers, so a name goes through its lookup and only an answer outside is refused.
  it.each([
    ["127.0.0.1", { ok: "hello" }],
    ["93.184.216.34", { code: "ECONNREFUSED" }],
  ])("checks the address a caller's own lookup answers: %s", async (answer, expected) => {
    const server = createServer((socket) => socket.end("hello"));
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const port = (server.address() as { port: number }).port;
    try {
      const lookup = `(name, options, done) => options.all ? done(null, [{ address: ${JSON.stringify(answer)}, family: 4 }]) : done(null, ${JSON.stringify(answer)}, 4)`;
      const result = await inChildAsync(
        settle(
          `new Promise((resolve, reject) => { const s = require("node:net").connect({ host: "gateway.example.test", port: ${answer === "127.0.0.1" ? port : 443}, lookup: ${lookup} }); let t = ""; s.on("data", (d) => (t += d)).on("end", () => resolve(t)).on("error", reject); })`,
        ),
      );
      expect(result).toMatchObject(expected);
    } finally {
      server.close();
    }
  });

  it("sends git's reads of a code host to a proxy nothing answers", () => {
    const run = spawnSync("git", ["ls-remote", "https://github.com/infinitary/none.git"], {
      env: { ...process.env, ...fenceEnv({}), GIT_TERMINAL_PROMPT: "0" },
      encoding: "utf8",
      timeout: 30_000,
    });
    expect(run.status).not.toBe(0);
    expect(run.stderr).toMatch(/127\.0\.0\.1 port 9|proxy/i);
  });

  // INF-16183: the task browser's fake airline is served at aurora.localhost. Chromium on
  // Linux reads the run's dead `all_proxy` and on a Mac does not, so another name fails at
  // the proxy on one and at the resolver on the other.
  it("lets Chromium open this computer's *.localhost pages and no other name", async () => {
    const server = createHttpServer((_request, response) => response.end("aurora"));
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address() as AddressInfo;
    const browser = await chromium.launch(
      chromiumLaunchOptions({
        headless: true,
        args: [`--host-resolver-rules=${CHROMIUM_HOST_RULES}`],
      }),
    );
    try {
      const page = await browser.newPage();
      await page.goto(`http://aurora.localhost:${port}/`);
      expect(await page.textContent("body")).toBe("aurora");
      await expect(page.goto("http://infinitary.app/")).rejects.toThrow(
        /ERR_NAME_NOT_RESOLVED|ERR_PROXY_CONNECTION_FAILED/,
      );
    } finally {
      await browser.close();
      server.close();
    }
  }, 15_000);

  it.each(LIVE_LANES)("leaves a run under %s unfenced", (lane) => {
    expect(fenceEnv({ [lane]: "1" })).toEqual({});
  });

  it("answers a live test's switch only when it is on and on the list", () => {
    const listed = LIVE_LANES[0];
    expect(liveSwitch(listed, {})).toBe(false);
    expect(liveSwitch(listed, { [listed]: "0" })).toBe(false);
    expect(liveSwitch(listed, { [listed]: "1" })).toBe(true);
    expect(liveSwitch("INFINITARY_UNLISTED_LIVE", {})).toBe(false);
    expect(() => liveSwitch("INFINITARY_UNLISTED_LIVE", { INFINITARY_UNLISTED_LIVE: "1" })).toThrow(
      /INFINITARY_UNLISTED_LIVE is not in LIVE_LANES \(tests\/helpers\/closedRun\.ts\)/,
    );
  });

  // INF-16809: Homebrew's style cops, the one test that names a reach, fetch gems through curl.
  it("gives a test that names a reach its environment as the person's own was", () => {
    const own = {
      PATH: "/usr/bin",
      NODE_OPTIONS: "--max-old-space-size=512",
      all_proxy: "http://proxy.corp:8080",
    };
    const fenced = { ...own, ...fenceEnv(own), all_proxy: own.all_proxy };
    expect(unfenced(fenced)).toEqual(own);
  });

  it("keeps the person's own NODE_OPTIONS beside the fence", () => {
    const env = fenceEnv({ NODE_OPTIONS: "--max-old-space-size=512" });
    expect(env.NODE_OPTIONS).toMatch(/^--max-old-space-size=512 --require ".*networkFence\.cjs"$/);
  });
});
