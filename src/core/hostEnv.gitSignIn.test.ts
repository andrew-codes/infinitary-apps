import { execFile, execFileSync, spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:https";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { scratchDir } from "../../tests/helpers/scratchDirs";
import { type GitRouteHandle, openGitRoute } from "./forge/gitEndpoint/openGitRoute";
import {
  configureBundledGit,
  configureGitRoute,
  GIT_KEY_ENV,
  hostEnv,
  shellScriptEnv,
  withTaskGitKey,
  withTaskShell,
} from "./hostEnv";
import { resolveBundledGit } from "./workspace/bundledGit";

/**
 * Git that never prompts, and reaches a host the app signs in to only
 * through the app's git endpoint, which adds the app's own sign-in in the
 * app's process (docs/forge.md, "Crew git through the app"), proven with
 * real git against a local HTTPS host that asks for a sign-in the way
 * GitHub does: a 401 with a Basic challenge. The host is 127.0.0.1 on a
 * random port, standing where github.com stands in the app.
 *
 * - The endpoint answers the host with the git user name and the sign-in.
 * - A credential helper in the person's own git config (the keychain's,
 *   another program's sign-in) is never asked for that host.
 * - A host with no sign-in here gets nothing, and git fails at once rather
 *   than waiting on a prompt nobody sees.
 * - No child's environment, and nothing the shipped helper prints, holds
 *   the sign-in: only a key for the endpoint, the task's own or the
 *   fetch-only one other children carry. A git with no key gets nothing.
 */

const HELPER = join(__dirname, "../../resources/git-credential-infinitary");
const TOKEN = "gho_app_sign_in";

let tls: { key: string; cert: string };
let server: Server | undefined;
let route: GitRouteHandle | undefined;

beforeAll(() => {
  const dir = scratchDir("infinitary-git-tls-");
  execFileSync(
    "openssl",
    [
      "req",
      "-x509",
      "-newkey",
      "rsa:2048",
      "-nodes",
      "-keyout",
      join(dir, "key.pem"),
      "-out",
      join(dir, "cert.pem"),
      "-days",
      "1",
      "-subj",
      "/CN=127.0.0.1",
      "-addext",
      "subjectAltName=IP:127.0.0.1",
    ],
    { stdio: "ignore" },
  );
  tls = {
    key: readFileSync(join(dir, "key.pem"), "utf8"),
    cert: readFileSync(join(dir, "cert.pem"), "utf8"),
  };
});

afterEach(async () => {
  route?.close();
  route = undefined;
  await new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve()));
  server = undefined;
});

async function challengingHost(): Promise<{ port: number; auths: string[] }> {
  const auths: string[] = [];
  server = createServer(tls, (req, res) => {
    const auth = req.headers.authorization;
    if (auth) auths.push(Buffer.from(auth.replace(/^Basic /, ""), "base64").toString("utf8"));
    // Every attempt is refused, so git stops after the answer it was given.
    res.writeHead(401, { "WWW-Authenticate": 'Basic realm="GitHub"' });
    res.end();
  });
  const listening = server;
  await new Promise<void>((resolve) => listening.listen(0, "127.0.0.1", () => resolve()));
  return { port: (listening.address() as AddressInfo).port, auths };
}

/** The app's route over sign-ins held in this process, `signedIn` read at each spawn and request. */
async function setup(signedIn: Map<string, { user: string; token: string }>, port: number) {
  const home = scratchDir("infinitary-git-home-");
  // The person's own git config carries a helper that would answer with
  // another sign-in: the app must never let it speak for its host.
  const globalConfig = join(home, "gitconfig");
  writeFileSync(
    globalConfig,
    '[credential]\n\thelper = "!f() { echo username=someone-else; echo password=not-the-app; }; f"\n',
  );
  route = await openGitRoute({
    dir: join(home, "git-endpoint"),
    helper: HELPER,
    packaged: true,
    signIns: {
      gitSignIn: async (host) => signedIn.get(host),
      routedGitHosts: (hosts = []) => hosts.filter((host) => signedIn.has(host)),
      noteGit: () => {},
      rejected: () => {},
      // One sign-in on each host, kept under the host's own name.
      keyServing: ({ host: on }) => on,
      keyOn: (on) => on,
    },
    resetHosts: () => [`127.0.0.1:${port}`],
    upstream: (host) => ({ origin: `https://${host}`, ca: tls.cert }),
  });
  return { home, globalConfig };
}

function lsRemote(
  port: number,
  globalConfig: string,
  home: string,
  key: NodeJS.ProcessEnv = withTaskGitKey(undefined, "task-1")?.env ?? {},
) {
  return new Promise<{ code: number | null; stderr: string; env: NodeJS.ProcessEnv }>((resolve) => {
    const env = {
      // A host git reaches itself, unrouted, trusts the stand-in's certificate.
      ...hostEnv({
        HOME: home,
        GIT_CONFIG_GLOBAL: globalConfig,
        GIT_CONFIG_NOSYSTEM: "1",
        GIT_SSL_NO_VERIFY: "1",
      }),
      ...key,
    };
    const child = execFile(
      "git",
      ["ls-remote", `https://127.0.0.1:${port}/o/r.git`],
      { cwd: home, env, timeout: 20_000 },
      (error, _stdout, stderr) => {
        resolve({ code: error ? ((error as { code?: number }).code ?? 1) : 0, stderr, env });
      },
    );
    child.stdin?.end();
  });
}

/**
 * The same answers from the git on the search path and, where `pnpm
 * install` vendored it (a Mac), from the app's own git, which a crewmate's
 * shell finds first (git integration phase 2).
 */
const appGit = resolveBundledGit(
  { packaged: false, appDir: join(__dirname, "../.."), resourcesDir: "" },
  {},
);
const gits = [
  { name: "the git on the search path", bundled: undefined },
  ...(appGit ? [{ name: "the app's own git", bundled: appGit }] : []),
];

describe.each(gits)("$name under the app", ({ bundled }) => {
  beforeEach(() => configureBundledGit(bundled));
  afterEach(() => configureBundledGit(undefined));

  it("reaches the host with the app's own sign-in through the endpoint, never another helper's", async () => {
    const host = await challengingHost();
    const signedIn = new Map([
      [`127.0.0.1:${host.port}`, { user: "x-access-token", token: TOKEN }],
    ]);
    const { home, globalConfig } = await setup(signedIn, host.port);
    const result = await lsRemote(host.port, globalConfig, home);
    expect(result.code).not.toBe(0);
    expect(host.auths).toContain(`x-access-token:${TOKEN}`);
    expect(host.auths.join("\n")).not.toContain("not-the-app");
    // git named the endpoint's address, never a sign-in, and no child holds one.
    expect(JSON.stringify(result.env)).not.toContain(TOKEN);
    expect(result.env.GIT_ASKPASS).toBeUndefined();
    expect(result.stderr).not.toContain(TOKEN);
  });

  it("routes a host on the person's own server signed in after the route opened, with that host's own user name", async () => {
    const host = await challengingHost();
    const signedIn = new Map<string, { user: string; token: string }>();
    const { home, globalConfig } = await setup(signedIn, host.port);
    // The hosts are read at each spawn: a sign-in made since counts.
    signedIn.set(`127.0.0.1:${host.port}`, { user: "oauth2", token: "glpat_server_key" });
    const result = await lsRemote(host.port, globalConfig, home);
    expect(result.code).not.toBe(0);
    expect(host.auths).toContain("oauth2:glpat_server_key");
    expect(host.auths.join("\n")).not.toContain("not-the-app");
  });

  it("gives a host with no sign-in here nothing, and fails without waiting on a prompt", async () => {
    const host = await challengingHost();
    const { home, globalConfig } = await setup(new Map(), host.port);
    const result = await lsRemote(host.port, globalConfig, home);
    expect(result.code).not.toBe(0);
    expect(result.stderr).toMatch(/terminal prompts disabled/);
    expect(host.auths.join("\n")).not.toContain("not-the-app");
    expect(host.auths.join("\n")).not.toContain("gho_");
  });

  it("sends a git that carries no key nothing: the host is never asked with the sign-in", async () => {
    const host = await challengingHost();
    const signedIn = new Map([
      [`127.0.0.1:${host.port}`, { user: "x-access-token", token: TOKEN }],
    ]);
    const { home, globalConfig } = await setup(signedIn, host.port);
    const result = await lsRemote(host.port, globalConfig, home, { [GIT_KEY_ENV]: undefined });
    expect(result.code).not.toBe(0);
    expect(host.auths).toEqual([]);
  });
});

// INF-16298: the evaluation runner's `git ls-remote origin`, started from a
// crewmate's shell, failed for want of a user name under `hostEnv`, which
// keeps the shell's route settings and drops its key.
describe("a developer script started from a task's shell", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("reaches the host through the endpoint with the shell's own key", async () => {
    const host = await challengingHost();
    const signedIn = new Map([
      [`127.0.0.1:${host.port}`, { user: "x-access-token", token: TOKEN }],
    ]);
    const { home, globalConfig } = await setup(signedIn, host.port);
    const shell = withTaskShell(
      hostEnv({
        HOME: home,
        GIT_CONFIG_GLOBAL: globalConfig,
        GIT_CONFIG_NOSYSTEM: "1",
        GIT_SSL_NO_VERIFY: "1",
      }),
      withTaskGitKey(undefined, "task-1"),
    );
    // The script is a process the shell started: it holds the shell's
    // environment and opens no route of its own.
    for (const [name, value] of Object.entries(shell)) vi.stubEnv(name, value);
    configureGitRoute(undefined);
    const result = await new Promise<{ code: number | null; stderr: string }>((resolve) => {
      execFile(
        "git",
        ["ls-remote", `https://127.0.0.1:${host.port}/o/r.git`],
        { cwd: home, env: shellScriptEnv(), timeout: 20_000 },
        (error, _stdout, stderr) =>
          resolve({ code: error ? ((error as { code?: number }).code ?? 1) : 0, stderr }),
      ).stdin?.end();
    });
    expect(result.stderr).not.toMatch(/terminal prompts disabled/);
    expect(host.auths).toContain(`x-access-token:${TOKEN}`);
  });
});

describe("the shipped credential helper", () => {
  const ask = (env: NodeJS.ProcessEnv, action = "get") => {
    const run = spawnSync("sh", [HELPER, action], {
      env: { PATH: process.env.PATH, ...env },
      input: "protocol=http\nhost=127.0.0.1\n\n",
      encoding: "utf8",
    });
    // The helper leaves the request unread for any action but get, and can exit
    // before it is written; git ignores that EPIPE when it writes to a helper,
    // so this does too, and still needs the helper's own exit to be clean.
    if (run.error && (run.error as NodeJS.ErrnoException).code !== "EPIPE") throw run.error;
    expect(run.status).toBe(0);
    return run.stdout;
  };

  it("prints the task's own key from its file, and nothing for any other action or a missing file", () => {
    const dir = scratchDir("infinitary-git-key-");
    const file = join(dir, "key");
    const key = "0123456789abcdef".repeat(4);
    writeFileSync(file, key, { mode: 0o600 });
    expect(ask({ [GIT_KEY_ENV]: file })).toBe(`username=infinitary\npassword=${key}\n`);
    expect(ask({ [GIT_KEY_ENV]: file }, "store")).toBe("");
    expect(ask({ [GIT_KEY_ENV]: join(dir, "gone") })).toBe("");
    expect(ask({})).toBe("");
  });
});
