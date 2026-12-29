import { execFile, execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import {
  createServer,
  request as httpRequest,
  type IncomingHttpHeaders,
  type Server,
} from "node:http";
import type { AddressInfo } from "node:net";
import { delimiter, join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  cleanGitEnv,
  type Exchange,
  type GitHttpHost,
  readAll,
  startGitHttpHost,
} from "../../../../tests/helpers/gitHttpHost";
import { scratchDir } from "../../../../tests/helpers/scratchDirs";
import { gitOperationKey, gitRouteEnv, gitRouteParameters } from "../../hostEnv";
import { packWork, unpackWork } from "../../workspace/workMove";
import { operationRefs } from "./appOperation";
import { GitEndpoint } from "./gitEndpoint";
import { type GitRouteHandle, openGitRoute } from "./openGitRoute";

/**
 * The app's git endpoint with real git and Git LFS (`docs/forge.md`, "Crew
 * git through the app"; the approved plan's "Every git operation, for the
 * builder"): each operation crews run, run twice from the same starting
 * state, once straight to a local host with the sign-in and once through
 * the endpoint with only the task's key. The host and git must see the same
 * bytes apart from the plan's four edits:
 *
 * 1. the key out and the sign-in in (the host sees the sign-in either way);
 * 2. the host as destination;
 * 3. a push's advertisement offers only the features the endpoint reads,
 *    and the endpoint reads the repository's default branch before a push;
 * 4. Git LFS batch replies' same-host links and headers.
 *
 * Git reaches the host as a crewmate's shell does: by its `https://`
 * address, sent to the endpoint by the route `gitRouteParameters` gives
 * every child, with each git on this computer (the one on the search path,
 * and Apple's on a Mac).
 *
 * The host is `git http-backend` behind a local HTTP server that asks for a
 * sign-in the way GitHub does, standing where `git.example.test` stands.
 * The sign-in is made up.
 */

// Budget (docs/test-cohorts.md, "Budgets"): the Git LFS case with the key
// every child carries chains about ten git and git-lfs runs, 2.4 s at its
// fastest on a Mac; Git for Windows starts each one about twice as slowly.
vi.setConfig({ testTimeout: 15_000 });

const HOST = "git.example.test";
const PERSON = "person";
const SIGN_IN = "gho_made_up_sign_in_for_the_endpoint_test";
const HELPER = join(__dirname, "../../../../resources/git-credential-infinitary");
const BASIC = `Basic ${Buffer.from(`${PERSON}:${SIGN_IN}`).toString("base64")}`;
const TASK = "task-1";
const OWNED = "inf/task-branch";
/** The host's number for an account a project records and no sign-in holds. */
const SIGNED_OUT = "7310442";

/** Each git on this computer, by the folder that holds it ("" for the search path's). */
const GITS: { name: string; dir: string }[] = (() => {
  const found: { name: string; dir: string }[] = [];
  for (const dir of ["", ...(process.platform === "darwin" ? ["/usr/bin"] : [])]) {
    try {
      const version = execFileSync(dir ? join(dir, "git") : "git", ["--version"], {
        encoding: "utf8",
        env: cleanGitEnv(),
      }).trim();
      if (!found.some((git) => git.name === version)) found.push({ name: version, dir });
    } catch {
      // Apple's git is a stand-in that asks to install the developer tools when they are missing.
    }
  }
  return found;
})();
const PATH_GIT = GITS[0] as { name: string; dir: string };

/** Headers that differ by connection or clock, never by what was said. */
const PER_CONNECTION = new Set([
  "host",
  "connection",
  "keep-alive",
  "transfer-encoding",
  "content-length",
  "date",
]);

function said(headers: IncomingHttpHeaders): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(headers).filter(
      ([name]) => !PER_CONNECTION.has(name) && name !== "authorization",
    ),
  );
}

async function listen(server: Server): Promise<string> {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

/** A pass-through between git and what it reaches, keeping what git saw. */
async function recorder(): Promise<{
  origin: string;
  seen: Exchange[];
  setTarget: (origin: string) => void;
  server: Server;
}> {
  let target = "";
  const seen: Exchange[] = [];
  const server = createServer(async (req, res) => {
    const body = await readAll(req);
    const to = new URL(req.url ?? "/", target);
    const headers = { ...req.headers, host: to.host };
    delete headers.connection;
    const out = httpRequest(to, { method: req.method, headers });
    out.end(body);
    out.on("response", async (answer) => {
      const reply = await readAll(answer);
      seen.push({
        method: req.method ?? "",
        url: req.url ?? "",
        headers: req.headers,
        body,
        status: answer.statusCode ?? 0,
        replyHeaders: answer.headers,
        reply,
      });
      const replyHeaders = { ...answer.headers };
      delete replyHeaders["transfer-encoding"];
      delete replyHeaders.connection;
      replyHeaders["content-length"] = String(reply.length);
      res.writeHead(answer.statusCode ?? 502, replyHeaders);
      res.end(reply);
    });
  });
  server.keepAliveTimeout = 0;
  const origin = await listen(server);
  return { origin, seen, setTarget: (next) => (target = next), server };
}

let host: GitHttpHost;
let gitSide: Awaited<ReturnType<typeof recorder>>;
let route: GitRouteHandle;
let work: string;
let template: string;
const logs: string[] = [];
let owned: string[] = [OWNED];

function git(args: string[], cwd: string, env: NodeJS.ProcessEnv) {
  return new Promise<{ code: number; stdout: string; stderr: string }>((resolve) => {
    const child = execFile(
      "git",
      args,
      { cwd, env, timeout: 60_000, maxBuffer: 64 * 1024 * 1024 },
      (error, stdout, stderr) =>
        resolve({
          code: error ? Number((error as { code?: number }).code ?? 1) : 0,
          stdout,
          stderr,
        }),
    );
    child.stdin?.end();
  });
}

function gitSync(args: string[], cwd: string, env: NodeJS.ProcessEnv = baseEnv(work)) {
  return execFileSync("git", args, { cwd, env, encoding: "utf8" }).trim();
}

/** A fixed author and clock, so two runs make the same objects. */
function baseEnv(home: string): NodeJS.ProcessEnv {
  return {
    ...cleanGitEnv(),
    HOME: home,
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_CONFIG_GLOBAL: join(home, ".gitconfig"),
    GIT_TERMINAL_PROMPT: "0",
    GIT_AUTHOR_NAME: "Crew",
    GIT_AUTHOR_EMAIL: "crew@example.test",
    GIT_COMMITTER_NAME: "Crew",
    GIT_COMMITTER_EMAIL: "crew@example.test",
    GIT_AUTHOR_DATE: "2026-01-01T00:00:00Z",
    GIT_COMMITTER_DATE: "2026-01-01T00:00:00Z",
  };
}

/**
 * The crew route with the recorder standing between git and the endpoint:
 * `gitRouteParameters` as every child gets it, its endpoint address
 * replaced by the recorder's for the address git dials, and the endpoint's
 * own entries kept for the Git LFS links the endpoint hands out.
 */
function crewRoute(): string {
  const routed = gitRouteParameters();
  expect(routed.join(" ")).toContain(`insteadOf=https://${HOST}/`);
  return [
    ...routed.map((entry) => entry.replaceAll(route.endpoint.address, gitSide.origin)),
    ...routed.filter((entry) => entry.includes(`'credential.${route.endpoint.address}`)),
  ].join(" ");
}

/**
 * A run's own folder: the host's repositories and git's home and work,
 * copied from the template. Straight to the host, git signs in with the
 * person's own helper; through the endpoint, it has only the crew route and
 * the task's key.
 */
function prepare(name: string, through: "direct" | "endpoint", using = PATH_GIT) {
  const dir = join(work, name, through);
  cpSync(template, dir, { recursive: true });
  const home = join(dir, "home");
  const config = [
    "[pack]\n\tthreads = 1\n",
    '[protocol "file"]\n\tallow = always\n',
    "[init]\n\tdefaultBranch = main\n",
    ...(through === "direct"
      ? [
          `[credential]\n\thelper = "!f() { test \\"$1\\" = get && echo username=${PERSON} && echo password=${SIGN_IN}; }; f"\n`,
          `[url "${gitSide.origin}/"]\n\tinsteadOf = https://${HOST}/\n`,
        ]
      : []),
  ].join("");
  writeFileSync(join(home, ".gitconfig"), config);
  const env: NodeJS.ProcessEnv = {
    ...baseEnv(home),
    ...(using.dir ? { PATH: `${using.dir}${delimiter}${process.env.PATH ?? ""}` } : {}),
    ...(through === "endpoint"
      ? { INFINITARY_GIT_KEY: route.endpoint.taskKey(TASK), GIT_CONFIG_PARAMETERS: crewRoute() }
      : {}),
  };
  host.setRoot(join(dir, "host"));
  gitSide.setTarget(through === "direct" ? host.origin : route.endpoint.address);
  host.seen.length = 0;
  gitSide.seen.length = 0;
  const remote = `https://${HOST}/o/r.git`;
  return { dir, home, env, remote, client: join(dir, "client") };
}

/** What one run left: what the host and git saw, and the run's own output. */
type Run = { host: Exchange[]; git: Exchange[]; out: string };

async function both(
  name: string,
  operation: (run: ReturnType<typeof prepare>) => Promise<string>,
  using = PATH_GIT,
): Promise<{ direct: Run; endpoint: Run }> {
  const runs: Partial<Record<"direct" | "endpoint", Run>> = {};
  for (const through of ["direct", "endpoint"] as const) {
    const run = prepare(`${name} ${GITS.indexOf(using)}`, through, using);
    const out = await operation(run);
    runs[through] = {
      host: [...host.seen].filter((exchange) => exchange.status !== 401),
      git: [...gitSide.seen].filter((exchange) => exchange.status !== 401),
      // Git names the address it dialled, the endpoint's or the host's.
      out: out
        .replaceAll(`${gitSide.origin}/forge/${HOST}`, "<host>")
        .replaceAll(gitSide.origin, "<host>")
        .replaceAll(run.remote, "<remote>")
        .replaceAll(run.dir, "<dir>"),
    };
  }
  return runs as { direct: Run; endpoint: Run };
}

/** The endpoint's own read of a repository's default branch before a push (edit 3). */
function endpointsOwnRead(exchange: Exchange): boolean {
  return exchange.headers["user-agent"] === "git/2 (Infinitary)";
}

/** A push advertisement's packets, the first ref line's features apart. */
function advertisement(reply: Buffer): { lines: string[]; features: string[] } {
  const lines: string[] = [];
  let features: string[] = [];
  for (let at = 0; at < reply.length; ) {
    const length = Number.parseInt(reply.subarray(at, at + 4).toString("ascii"), 16);
    if (length === 0) {
      lines.push("0000");
      at += 4;
      continue;
    }
    const text = reply.subarray(at + 4, at + length).toString("utf8");
    const nul = text.indexOf("\0");
    if (nul >= 0 && features.length === 0) {
      features = text
        .slice(nul + 1)
        .trim()
        .split(" ");
      lines.push(text.slice(0, nul));
    } else lines.push(text);
    at += length;
  }
  return { lines, features };
}

/**
 * A fetch reply as git reads it: its packets, with each run of side-band
 * packets on one band joined into one. Upload-pack sends the pack in
 * packets as it reads them from pack-objects, so two runs on a busy machine
 * can split the same pack differently; git joins them again either way.
 */
function unframed(reply: Buffer): string[] {
  const parts: { kind: string; data: Buffer[] }[] = [];
  let at = 0;
  while (at < reply.length) {
    const length = Number.parseInt(reply.subarray(at, at + 4).toString("latin1"), 16);
    if (!Number.isInteger(length) || (length > 2 && length < 4)) {
      parts.push({ kind: "raw", data: [reply.subarray(at)] });
      break;
    }
    if (length < 4) {
      parts.push({ kind: `${length}`.padStart(4, "0"), data: [] });
      at += 4;
      continue;
    }
    const payload = reply.subarray(at + 4, at + length);
    const first = payload[0] ?? 0;
    const last = parts.at(-1);
    if (first >= 1 && first <= 3 && last?.kind === `band ${first}`)
      last.data.push(payload.subarray(1));
    else if (first >= 1 && first <= 3)
      parts.push({ kind: `band ${first}`, data: [payload.subarray(1)] });
    else parts.push({ kind: "line", data: [payload] });
    at += length;
  }
  return parts.map((part) => `${part.kind} ${Buffer.concat(part.data).toString("base64")}`);
}

/**
 * The same bytes both ways, apart from the four edits: the host saw the
 * same requests (and the sign-in, both times), and git saw the same replies,
 * a fetch's pack byte for byte as the host sent it in that run.
 */
function expectSameBytes({ direct, endpoint }: { direct: Run; endpoint: Run }) {
  const hostSaw = endpoint.host.filter((exchange) => !endpointsOwnRead(exchange));
  expect(hostSaw.map((e) => `${e.method} ${e.url}`)).toEqual(
    direct.host.map((e) => `${e.method} ${e.url}`),
  );
  for (const [index, exchange] of hostSaw.entries()) {
    const twin = direct.host[index] as Exchange;
    expect(exchange.headers.authorization).toBe(BASIC);
    expect(said(exchange.headers)).toEqual(said(twin.headers));
    expect(exchange.body.equals(twin.body), `${exchange.url}: request body`).toBe(true);
  }
  expect(endpoint.git.map((e) => `${e.method} ${e.url.replace(`/forge/${HOST}`, "")}`)).toEqual(
    direct.git.map((e) => `${e.method} ${e.url}`),
  );
  for (const [index, exchange] of endpoint.git.entries()) {
    const twin = direct.git[index] as Exchange;
    expect(exchange.status).toBe(twin.status);
    expect(said(exchange.headers)).toEqual(said(twin.headers));
    expect(exchange.body.equals(twin.body), `${exchange.url}: request body`).toBe(true);
    expect(said(exchange.replyHeaders)).toEqual(said(twin.replyHeaders));
    if (exchange.url.endsWith("?service=git-receive-pack")) {
      const routed = advertisement(exchange.reply);
      const straight = advertisement(twin.reply);
      expect(routed.lines).toEqual(straight.lines);
      expect(routed.features.every((word) => straight.features.includes(word))).toBe(true);
    } else if (exchange.url.endsWith("/git-upload-pack")) {
      const sent = hostSaw[index] as Exchange;
      expect(sent.url).toBe(exchange.url.replace(`/forge/${HOST}`, ""));
      expect(exchange.reply.equals(sent.reply), `${exchange.url}: reply as the host sent it`).toBe(
        true,
      );
      expect(unframed(exchange.reply), `${exchange.url}: reply`).toEqual(unframed(twin.reply));
    } else expect(exchange.reply.equals(twin.reply), `${exchange.url}: reply`).toBe(true);
    expect(exchange.reply.includes(SIGN_IN)).toBe(false);
  }
  expect(endpoint.out).toBe(direct.out);
}

beforeAll(async () => {
  work = scratchDir("infinitary-git-endpoint-");
  host = await startGitHttpHost((authorization) => authorization === BASIC);
  gitSide = await recorder();
  route = await openGitRoute({
    dir: join(work, "endpoint"),
    helper: HELPER,
    packaged: true,
    signIns: {
      gitSignIn: async (asked) => (asked === HOST ? { user: PERSON, token: SIGN_IN } : undefined),
      routedGitHosts: () => [HOST],
      noteGit: (line) => logs.push(line),
      rejected: () => {},
      // One sign-in on each host, kept under the host's own name; the
      // account SIGNED_OUT names is held by none.
      keyServing: ({ host: on, account }) => (account === SIGNED_OUT ? undefined : on),
      keyOn: (on) => on,
    },
    resetHosts: () => [HOST],
    upstream: () => ({ origin: host.origin }),
  });
  route.attach({
    ownedBranches: () => owned,
    workingBranches: () => ["release"],
    accountFor: (_owner, _host, repository) =>
      repository.startsWith("o/held") ? { account: SIGNED_OUT } : {},
  });

  // The starting state every run copies: a host repository with main,
  // release, another task's branch and a submodule, and a clone of it.
  template = join(work, "template");
  const home = join(template, "home");
  mkdirSync(home, { recursive: true });
  writeFileSync(
    join(home, ".gitconfig"),
    "[init]\n\tdefaultBranch = main\n[pack]\n\tthreads = 1\n",
  );
  const env = baseEnv(home);
  const seed = join(work, "seed");
  for (const [name, files] of [
    ["sub", { "sub.txt": "the submodule\n" }],
    ["r", { "a.txt": "one\n", "big.bin": Buffer.alloc(300_000, 7) }],
  ] as const) {
    const repo = join(seed, name);
    mkdirSync(repo, { recursive: true });
    gitSync(["init", "-q"], repo, env);
    for (const [file, content] of Object.entries(files)) writeFileSync(join(repo, file), content);
    gitSync(["add", "."], repo, env);
    gitSync(["commit", "-qm", "first"], repo, env);
    for (let n = 2; n <= 4; n += 1) {
      writeFileSync(join(repo, "a.txt"), `${n}\n`);
      gitSync(["add", "."], repo, env);
      gitSync(["commit", "-qm", `change ${n}`], repo, env);
    }
    const bare = join(template, "host", "o", `${name}.git`);
    gitSync(["clone", "-q", "--bare", repo, bare], work, env);
    gitSync(["config", "uploadpack.allowFilter", "true"], bare, env);
    gitSync(["config", "uploadpack.allowAnySHA1InWant", "true"], bare, env);
    gitSync(["config", "receive.advertisePushOptions", "true"], bare, env);
    gitSync(["config", "pack.threads", "1"], bare, env);
    gitSync(["branch", "release", "main"], bare, env);
    gitSync(["branch", "someone-else", "main~1"], bare, env);
    gitSync(["branch", OWNED, "main~1"], bare, env);
  }
  // The superproject names its submodule relative to itself, so both runs carry the same .gitmodules.
  const r = join(seed, "r");
  gitSync(
    [
      "-c",
      "protocol.file.allow=always",
      "submodule",
      "add",
      "-q",
      join(template, "host", "o", "sub.git"),
      "sub",
    ],
    r,
    env,
  );
  gitSync(["config", "-f", ".gitmodules", "submodule.sub.url", "../sub.git"], r, env);
  gitSync(["add", "."], r, env);
  gitSync(["commit", "-qm", "the submodule"], r, env);
  gitSync(["push", "-q", join(template, "host", "o", "r.git"), "main"], r, env);
  gitSync(
    ["clone", "-q", join(template, "host", "o", "r.git"), join(template, "client")],
    work,
    env,
  );
  gitSync(["checkout", "-q", "-b", OWNED, "origin/main"], join(template, "client"), env);
  writeFileSync(join(template, "client", "a.txt"), "the task's change\n");
  gitSync(["commit", "-qam", "the task's change"], join(template, "client"), env);
}, 60_000);

afterAll(async () => {
  route?.close();
  await host?.close();
  await new Promise<void>((resolve) => gitSide?.server.close(() => resolve()));
});

beforeEach(() => {
  logs.length = 0;
  owned = [OWNED];
});

/** Points the template clone's origin at the run's remote. */
async function inClient(run: ReturnType<typeof prepare>, args: string[]) {
  await git(["remote", "set-url", "origin", run.remote], run.client, run.env);
  return git(args, run.client, run.env);
}

const FETCHES: { name: string; run: (r: ReturnType<typeof prepare>) => Promise<string> }[] = [
  {
    name: "clone",
    run: async (r) => (await git(["clone", "-q", r.remote, "c"], r.dir, r.env)).stderr,
  },
  {
    name: "shallow clone and deepen",
    run: async (r) => {
      const clone = await git(["clone", "-q", "--depth", "1", r.remote, "c"], r.dir, r.env);
      const deepen = await git(["fetch", "-q", "--deepen", "2"], join(r.dir, "c"), r.env);
      return clone.stderr + deepen.stderr + String(clone.code + deepen.code);
    },
  },
  {
    name: "partial clone with a later blob fetch",
    run: async (r) => {
      const clone = await git(
        ["clone", "-q", "--filter=blob:none", "--no-checkout", r.remote, "c"],
        r.dir,
        r.env,
      );
      const checkout = await git(["checkout", "-q", "main"], join(r.dir, "c"), r.env);
      return clone.stderr + checkout.stderr + String(clone.code + checkout.code);
    },
  },
  {
    name: "fetch in protocol v0",
    run: async (r) => (await inClient(r, ["-c", "protocol.version=0", "fetch", "origin"])).stderr,
  },
  {
    name: "fetch in protocol v2",
    run: async (r) => (await inClient(r, ["-c", "protocol.version=2", "fetch", "origin"])).stderr,
  },
  { name: "ls-remote", run: async (r) => (await inClient(r, ["ls-remote", "origin"])).stdout },
  {
    name: "pull --rebase",
    run: async (r) => {
      const pull = await inClient(r, ["pull", "-q", "--rebase", "origin", "main"]);
      return pull.stderr + String(pull.code);
    },
  },
  {
    name: "clone with a submodule",
    run: async (r) => {
      const clone = await git(["clone", "-q", "--recurse-submodules", r.remote, "c"], r.dir, r.env);
      return clone.stderr + String(clone.code);
    },
  },
];

const EACH_GIT = <T extends object>(cases: T[]) =>
  GITS.flatMap((using) => cases.map((entry) => ({ ...entry, using, git: using.name })));

describe("crew fetches through the endpoint", () => {
  it.each(EACH_GIT(FETCHES))(
    "$name with $git: the host and git see the same bytes",
    async ({ name, run, using }) => {
      const runs = await both(name, run, using);
      expect(runs.direct.host.length).toBeGreaterThan(0);
      expectSameBytes(runs);
    },
  );
});

const PUSHES: { name: string; args: string[] }[] = [
  { name: "push a new branch", args: ["push", "origin", `${OWNED}:refs/heads/inf/task-new`] },
  { name: "push an update to its own branch", args: ["push", "origin", OWNED] },
  {
    name: "force with lease",
    args: ["push", "--force-with-lease", "origin", `+HEAD~1:refs/heads/${OWNED}`],
  },
  { name: "push options", args: ["push", "-o", "ci.skip", "origin", OWNED] },
  { name: "delete its own branch", args: ["push", "origin", "--delete", OWNED] },
];

describe("crew pushes of its own branches through the endpoint", () => {
  it.each(EACH_GIT(PUSHES))(
    "$name with $git: the host and git see the same bytes",
    async ({ name, args, using }) => {
      const runs = await both(
        name,
        async (r) => {
          const push = await inClient(r, args);
          const refs = await git(
            ["for-each-ref", "--format=%(refname) %(objectname)"],
            join(r.dir, "host", "o", "r.git"),
            r.env,
          );
          return `${push.code}\n${push.stderr}\n${refs.stdout}`;
        },
        using,
      );
      expect(runs.direct.host.some((e) => e.url.endsWith("/git-receive-pack"))).toBe(true);
      expectSameBytes(runs);
    },
  );

  it("lets a task update a branch it created through the endpoint, and no other task", async () => {
    const run = prepare("created here", "endpoint");
    owned = [];
    const made = await inClient(run, ["push", "origin", `${OWNED}:refs/heads/inf/made-here`]);
    expect(made.code).toBe(0);
    await git(["commit", "-q", "--allow-empty", "-m", "more"], run.client, run.env);
    const again = await inClient(run, ["push", "origin", `HEAD:refs/heads/inf/made-here`]);
    expect(again.code).toBe(0);
    const other = await git(
      ["push", "origin", "HEAD~1:refs/heads/inf/made-here", "--force"],
      run.client,
      {
        ...run.env,
        INFINITARY_GIT_KEY: route.endpoint.taskKey("task-2"),
      },
    );
    expect(other.stderr).toContain(
      "[remote rejected] HEAD~1 -> inf/made-here (refused: this task did not create or declare inf/made-here",
    );
  });
});

describe("a task that moved to another computer", () => {
  it("still updates and deletes a branch it created through the endpoint it left, which the move carried", async () => {
    const run = prepare("moved", "endpoint");
    owned = [];
    const made = await inClient(run, [
      "push",
      "origin",
      `${OWNED}:refs/heads/tmp/made-before-move`,
    ]);
    expect(made.code).toBe(0);
    // The move: the computer it leaves packs its work with what its endpoint
    // holds, and the one it lands on unpacks it into a copy of its own.
    const pack = join(run.dir, "move.pack");
    await packWork(run.client, OWNED, {}, pack, [], route.endpoint.createdBy(TASK));
    const there = join(run.dir, "there");
    gitSync(["clone", "-q", run.client, there], run.dir, run.env);
    gitSync(["checkout", "-q", "-B", OWNED, "HEAD"], there, run.env);
    const arrived = await unpackWork(there, pack, {});
    const landed = await GitEndpoint.open({
      keysDir: join(run.dir, "landed-keys"),
      createdFile: join(run.dir, "landed", "created.json"),
      hosts: () => [HOST],
      signInFor: async () => ({ user: PERSON, token: SIGN_IN }),
      ownedBranches: () => [],
      workingBranches: () => ["release"],
      log: (line) => logs.push(line),
      upstream: () => ({ origin: host.origin }),
    });
    try {
      gitSide.setTarget(landed.address);
      const env = { ...run.env, INFINITARY_GIT_KEY: landed.taskKey(TASK) };
      const remoteRefs = () =>
        gitSync(["for-each-ref", "--format=%(refname)"], join(run.dir, "host", "o", "r.git"));
      // As the defect stood: the endpoint where it lands knows nothing of the branch.
      const before = await git(
        ["push", "origin", "--delete", "tmp/made-before-move"],
        run.client,
        env,
      );
      expect(before.stderr).toContain(
        "refused: this task did not create or declare tmp/made-before-move",
      );
      // Every branch this task made through the endpoint it left, earlier cases' included.
      expect(arrived.created).toEqual(route.endpoint.createdBy(TASK));
      expect(arrived.created?.[`${HOST}/o/r`]).toContain("tmp/made-before-move");
      landed.carryCreated(TASK, arrived.created ?? {});
      await git(["commit", "-q", "--allow-empty", "-m", "after the move"], run.client, env);
      const update = await git(
        ["push", "origin", "HEAD:refs/heads/tmp/made-before-move"],
        run.client,
        env,
      );
      expect(update.code).toBe(0);
      expect(remoteRefs()).toContain("refs/heads/tmp/made-before-move");
      const other = await git(["push", "origin", "--delete", "tmp/made-before-move"], run.client, {
        ...env,
        INFINITARY_GIT_KEY: landed.taskKey("task-2"),
      });
      expect(other.stderr).toContain("refused: this task did not create or declare");
      const deleted = await git(
        ["push", "origin", "--delete", "tmp/made-before-move"],
        run.client,
        env,
      );
      expect(deleted.code).toBe(0);
      expect(remoteRefs()).not.toContain("refs/heads/tmp/made-before-move");
      // Kept across a restart of the endpoint where it landed.
      expect(JSON.parse(readFileSync(join(run.dir, "landed", "created.json"), "utf8"))).toEqual({
        [TASK]: arrived.created,
      });
    } finally {
      landed.close();
    }
  });
});

describe("pushes the endpoint refuses, per ref and before the host", () => {
  const cases = [
    {
      name: "the default branch",
      args: ["push", "origin", "HEAD:main"],
      rejected: [
        "[remote rejected] HEAD -> main (refused: main is the default branch; changes reach it through the merge card)",
      ],
    },
    {
      name: "a working branch",
      args: ["push", "origin", "HEAD:release"],
      rejected: [
        "[remote rejected] HEAD -> release (refused: release is a working branch; changes reach it through the merge card)",
      ],
    },
    {
      name: "a tag",
      args: ["push", "origin", "HEAD:refs/tags/v9"],
      rejected: [
        "[remote rejected] HEAD -> v9 (refused: a tag is made through a write the person approves, never a crewmate's push)",
      ],
    },
    {
      name: "another task's branch",
      args: ["push", "--force", "origin", "HEAD:someone-else"],
      rejected: [
        "[remote rejected] HEAD -> someone-else (refused: this task did not create or declare someone-else",
      ],
    },
    {
      name: "a multi-ref push with its own branch and main",
      args: ["push", "origin", OWNED, "HEAD:main"],
      rejected: [
        `[remote rejected] ${OWNED} -> ${OWNED} (not pushed: another ref in this push was refused)`,
        "[remote rejected] HEAD -> main (refused: main is the default branch",
      ],
    },
    {
      name: "an atomic push with its own branch and a tag",
      args: ["push", "--atomic", "origin", OWNED, "HEAD:refs/tags/v9"],
      rejected: [`[remote rejected] ${OWNED} -> ${OWNED}`, "[remote rejected] HEAD -> v9"],
    },
  ];
  it.each(cases)("$name", async ({ name, args, rejected }) => {
    const run = prepare(`refused ${name}`, "endpoint");
    const bare = join(run.dir, "host", "o", "r.git");
    const before = gitSync(["for-each-ref"], bare, run.env);
    const push = await inClient(run, args);
    expect(push.code).not.toBe(0);
    for (const line of rejected) expect(push.stderr).toContain(line);
    expect(host.seen.some((e) => e.url.endsWith("/git-receive-pack"))).toBe(false);
    expect(gitSync(["for-each-ref"], bare, run.env)).toBe(before);
    expect(logs.some((line) => line.startsWith("git endpoint: refused refs/"))).toBe(true);
    expect(logs.join("\n")).not.toContain(SIGN_IN);
  });
});

describe("the app's own git through the endpoint", () => {
  it("pushes the default branch with a key for that one push, which opens nothing after it", async () => {
    const run = prepare("app push", "endpoint");
    const args = ["push", "origin", "HEAD:main"];
    const key = gitOperationKey(operationRefs(args), "batch merge");
    expect(key).toBeDefined();
    const env = { ...run.env, ...key?.env };
    const keyText = readFileSync(String(key?.env.INFINITARY_GIT_KEY), "utf8").trim();
    const push = await inClient(run, args);
    expect(push.stderr).toContain("[remote rejected]");
    await git(["remote", "set-url", "origin", run.remote], run.client, env);
    const pushed = await git(args, run.client, env);
    expect(pushed.code).toBe(0);
    expect(gitSync(["rev-parse", "main"], join(run.dir, "host", "o", "r.git"), env)).toBe(
      gitSync(["rev-parse", "HEAD"], run.client, env),
    );
    key?.done();
    const after = await fetch(
      `${route.endpoint.address}/forge/${HOST}/o/r.git/info/refs?service=git-upload-pack`,
      {
        headers: {
          authorization: `Basic ${Buffer.from(`infinitary:${keyText}`).toString("base64")}`,
        },
      },
    );
    expect(after.status).toBe(403);
  });
});

describe("any other child's git through the endpoint", () => {
  // A Git LFS download in the app's checkout, a hook, a package manager's
  // git dependency: each runs with the key every child carries.
  it("fetches with the key every child carries, which pushes nothing", async () => {
    const run = prepare("child", "endpoint");
    const env = { ...run.env, INFINITARY_GIT_KEY: gitRouteEnv().INFINITARY_GIT_KEY };
    expect(env.INFINITARY_GIT_KEY).not.toBe(run.env.INFINITARY_GIT_KEY);
    const clone = await git(["clone", "-q", run.remote, "c"], run.dir, env);
    expect(clone.code, clone.stderr).toBe(0);
    await git(["remote", "set-url", "origin", run.remote], run.client, env);
    const push = await git(["push", "origin", OWNED], run.client, env);
    expect(push.stderr).toContain(
      `[remote rejected] ${OWNED} -> ${OWNED} (refused: this key fetches only, it pushes nothing)`,
    );
    expect(host.seen.some((e) => e.url.endsWith("/git-receive-pack"))).toBe(false);
  });
});

// The task's rule (docs/forge.md, "Several accounts on one host"): a
// project's request is sent with that project's account or not sent.
describe("a project whose account is signed out", () => {
  it("is refused with a sign-in git reads as one, and the host never hears of it", async () => {
    prepare("held", "endpoint");
    const key = readFileSync(route.endpoint.taskKey(TASK), "utf8").trim();
    const answer = await fetch(
      `${route.endpoint.address}/forge/${HOST}/o/held.git/info/refs?service=git-upload-pack`,
      {
        headers: { authorization: `Basic ${Buffer.from(`infinitary:${key}`).toString("base64")}` },
      },
    );
    expect(answer.status).toBe(401);
    expect(answer.headers.get("www-authenticate")).toMatch(/^Basic/);
    expect(await answer.text()).toContain(`no sign-in to ${HOST} that serves this project`);
    expect(host.seen).toEqual([]);
  });
});

describe("other paths on the host", () => {
  it("refuses an API path such as GitLab's, and the host never hears of it", async () => {
    prepare("api", "endpoint");
    const key = readFileSync(route.endpoint.taskKey(TASK), "utf8").trim();
    const answer = await fetch(`${route.endpoint.address}/forge/${HOST}/api/v4/user`, {
      headers: { authorization: `Basic ${Buffer.from(`infinitary:${key}`).toString("base64")}` },
    });
    expect(answer.status).toBe(403);
    expect(await answer.text()).toContain("passes only git's and Git LFS's own requests");
    expect(host.seen).toEqual([]);
  });
});

const hasLfs = (() => {
  try {
    execFileSync("git", ["lfs", "version"], { stdio: "ignore", env: cleanGitEnv() });
    return true;
  } catch {
    return false;
  }
})();

describe.runIf(hasLfs)("Git LFS through the endpoint", () => {
  it("pushes and pulls an LFS file, and no reply git-lfs sees holds the sign-in", async () => {
    host.lfsObjects.clear();
    const run = prepare("lfs", "endpoint");
    await git(["remote", "set-url", "origin", run.remote], run.client, run.env);
    for (const args of [
      ["lfs", "install"],
      ["lfs", "track", "*.psd"],
    ])
      expect((await git(args, run.client, run.env)).code).toBe(0);
    writeFileSync(join(run.client, "art.psd"), Buffer.alloc(50_000, 3));
    await git(["add", ".gitattributes", "art.psd"], run.client, run.env);
    await git(["commit", "-qm", "art"], run.client, run.env);
    const push = await git(["push", "origin", OWNED], run.client, run.env);
    expect(push.code, push.stderr).toBe(0);
    expect(host.lfsObjects.size).toBe(1);
    const batch = gitSide.seen.find((e) => e.url.endsWith("/info/lfs/objects/batch"));
    expect(batch?.reply.toString("utf8")).toContain(
      `${route.endpoint.address}/forge/${HOST}/.infinitary-lfs/`,
    );
    for (const exchange of gitSide.seen) {
      expect(exchange.reply.includes(SIGN_IN)).toBe(false);
      expect(exchange.reply.includes(BASIC.slice(6))).toBe(false);
    }
    const uploads = host.seen.filter((e) => e.url.startsWith("/lfs-objects/"));
    expect(uploads.map((e) => e.headers.authorization)).toEqual([BASIC]);

    const clone = await git(["clone", "-q", "--branch", OWNED, run.remote, "c"], run.dir, {
      ...run.env,
    });
    expect(clone.code, clone.stderr).toBe(0);
    expect(readFileSync(join(run.dir, "c", "art.psd")).equals(Buffer.alloc(50_000, 3))).toBe(true);
  });
});

describe.runIf(hasLfs)("Git LFS with the key every child carries", () => {
  it("downloads, but uploads no object and makes no lock", async () => {
    host.lfsObjects.clear();
    const run = prepare("child lfs", "endpoint");
    await git(["remote", "set-url", "origin", run.remote], run.client, run.env);
    expect((await git(["lfs", "install"], run.client, run.env)).code).toBe(0);
    await git(["lfs", "track", "*.psd"], run.client, run.env);
    writeFileSync(join(run.client, "art.psd"), Buffer.alloc(40_000, 5));
    await git(["add", ".gitattributes", "art.psd"], run.client, run.env);
    await git(["commit", "-qm", "art"], run.client, run.env);
    expect((await git(["push", "origin", OWNED], run.client, run.env)).code).toBe(0);
    expect(host.lfsObjects.size).toBe(1);
    host.seen.length = 0;

    const env = { ...run.env, INFINITARY_GIT_KEY: gitRouteEnv().INFINITARY_GIT_KEY };
    const clone = await git(["clone", "-q", "--branch", OWNED, run.remote, "c"], run.dir, env);
    expect(clone.code, clone.stderr).toBe(0);
    expect(readFileSync(join(run.dir, "c", "art.psd")).equals(Buffer.alloc(40_000, 5))).toBe(true);

    writeFileSync(join(run.client, "more.psd"), Buffer.alloc(30_000, 6));
    await git(["add", "more.psd"], run.client, env);
    await git(["commit", "-qm", "more art"], run.client, env);
    const upload = await git(["lfs", "push", "origin", OWNED], run.client, env);
    expect(upload.code).not.toBe(0);
    const lock = await git(["lfs", "lock", "art.psd"], run.client, env);
    expect(lock.code).not.toBe(0);
    // git-lfs shows the status, not the endpoint's words, so the words are read where git received them.
    const refused = gitSide.seen.filter((e) => e.status === 403);
    expect(refused.map((e) => `${e.method} ${e.url.replace(`/forge/${HOST}`, "")}`)).toEqual(
      expect.arrayContaining([
        "POST /o/r.git/info/lfs/objects/batch",
        "POST /o/r.git/info/lfs/locks",
      ]),
    );
    for (const exchange of refused)
      expect(exchange.reply.toString("utf8")).toContain("This key fetches only");
    expect(host.lfsObjects.size).toBe(1);
    expect(
      host.seen.filter(
        (e) => e.method === "PUT" || (e.method === "POST" && e.url.includes("/locks")),
      ),
    ).toEqual([]);
  });
});

describe.runIf(hasLfs)("Git LFS locks through the endpoint", () => {
  it("lists locks filtered by a path, whose query git-lfs percent-encodes", async () => {
    const run = prepare("lfs locks", "endpoint");
    await git(["remote", "set-url", "origin", run.remote], run.client, run.env);
    const locks = await git(["lfs", "locks", "--path", "art/one.psd"], run.client, run.env);
    expect(locks.code, locks.stderr).toBe(0);
    expect(host.seen.map((e) => `${e.method} ${e.url}`)).toEqual([
      "GET /o/r.git/info/lfs/locks?path=art%2Fone.psd&refspec=refs%2Fheads%2Fmain",
    ]);
  });
});

describe("redirects from the host", () => {
  it("follows a renamed repository's redirect on the same host back through the endpoint", async () => {
    const run = prepare("renamed", "endpoint");
    // Git dials the endpoint itself here: curl keeps a sign-in only for a redirect to the address it dialled.
    const env = { ...run.env, GIT_CONFIG_PARAMETERS: gitRouteParameters().join(" ") };
    host.redirects.set("/o/old-name.git/", "/o/r.git/");
    try {
      const listed = await git(["ls-remote", `https://${HOST}/o/old-name.git`], run.dir, env);
      expect(listed.code, listed.stderr).toBe(0);
      const main = gitSync(["rev-parse", "main"], join(run.dir, "host", "o", "r.git"), run.env);
      expect(listed.stdout).toContain(`${main}\trefs/heads/main`);
      const answered = host.seen.filter((e) => e.status !== 401);
      expect(answered[0]?.url).toBe("/o/old-name.git/info/refs?service=git-upload-pack");
      expect(answered[0]?.headers.authorization).toBeUndefined();
      expect(answered.slice(1).map((e) => e.url.split("/").slice(0, 3).join("/"))).toEqual(
        answered.slice(1).map(() => "/o/r.git"),
      );
      expect(answered.slice(1).every((e) => e.headers.authorization === BASIC)).toBe(true);
    } finally {
      host.redirects.clear();
    }
  });

  it("refuses a redirect to another host, which never gets the sign-in", async () => {
    const run = prepare("redirected away", "endpoint");
    const away = await recorder();
    away.setTarget(host.origin);
    host.redirects.set("/o/away.git/", `${away.origin}/o/r.git/`);
    try {
      const listed = await git(["ls-remote", `https://${HOST}/o/away.git`], run.dir, run.env);
      expect(listed.code).not.toBe(0);
      expect(away.seen).toEqual([]);
      expect(gitSide.seen.every((e) => e.status !== 301)).toBe(true);
      expect(logs.join("\n")).toContain("the host redirected to another host");
      expect(logs.join("\n")).not.toContain(SIGN_IN);
    } finally {
      host.redirects.clear();
      await new Promise<void>((resolve) => away.server.close(() => resolve()));
    }
  });
});

// The approved plan's set-proxy case: a proxy the person set for git or in
// the environment must not carry the crew's route to the loopback endpoint.
describe("a proxy set in git's settings and the environment", () => {
  it.each(EACH_GIT([{ name: "ls-remote and push" }]))(
    "$name with $git still reach the endpoint, and the proxy hears nothing",
    async ({ using }) => {
      const run = prepare(`proxy ${using.name}`, "endpoint", using);
      const proxied: string[] = [];
      const proxy = createServer((req, res) => {
        proxied.push(`${req.method} ${req.url}`);
        res.writeHead(502).end();
      });
      proxy.keepAliveTimeout = 0;
      const proxyAddress = await listen(proxy);
      try {
        writeFileSync(
          join(run.home, ".gitconfig"),
          `${readFileSync(join(run.home, ".gitconfig"), "utf8")}[http]\n\tproxy = ${proxyAddress}\n`,
        );
        const env = {
          ...run.env,
          GIT_CONFIG_PARAMETERS: gitRouteParameters().join(" "),
          http_proxy: proxyAddress,
          HTTP_PROXY: proxyAddress,
          https_proxy: proxyAddress,
          HTTPS_PROXY: proxyAddress,
          ALL_PROXY: proxyAddress,
          all_proxy: proxyAddress,
        };
        const listed = await git(["ls-remote", run.remote], run.dir, env);
        expect(listed.code, listed.stderr).toBe(0);
        const main = gitSync(["rev-parse", "main"], join(run.dir, "host", "o", "r.git"), run.env);
        expect(listed.stdout).toContain(`${main}\trefs/heads/main`);
        const clone = await git(["clone", "-q", run.remote, "c"], run.dir, env);
        expect(clone.code, clone.stderr).toBe(0);
        const copy = join(run.dir, "c");
        writeFileSync(join(copy, "a.txt"), "through a proxy setting\n");
        gitSync(["commit", "-qam", "through a proxy setting"], copy, run.env);
        const own = await git(["push", "origin", `HEAD:refs/heads/${OWNED}`], copy, env);
        expect(own.code, own.stderr).toBe(0);
        expect(proxied).toEqual([]);
      } finally {
        await new Promise<void>((resolve) => proxy.close(() => resolve()));
      }
    },
  );
});

describe("a SHA-256 repository through the endpoint", () => {
  it("clones it and pushes the task's own branch, and refuses its default branch", async () => {
    const run = prepare("sha256", "endpoint");
    const bare = join(run.dir, "host", "o", "sha.git");
    const seed = join(run.dir, "sha-seed");
    gitSync(["init", "-q", "--bare", "--object-format=sha256", bare], run.dir, run.env);
    gitSync(["init", "-q", "--object-format=sha256", seed], run.dir, run.env);
    writeFileSync(join(seed, "a.txt"), "one\n");
    gitSync(["add", "."], seed, run.env);
    gitSync(["commit", "-qm", "first"], seed, run.env);
    gitSync(["push", "-q", bare, "main"], seed, run.env);

    const clone = await git(["clone", "-q", `https://${HOST}/o/sha.git`, "sha"], run.dir, run.env);
    expect(clone.code, clone.stderr).toBe(0);
    const copy = join(run.dir, "sha");
    expect(gitSync(["rev-parse", "--show-object-format"], copy, run.env)).toBe("sha256");
    writeFileSync(join(copy, "a.txt"), "the task's change\n");
    gitSync(["commit", "-qam", "the task's change"], copy, run.env);
    const own = await git(["push", "origin", `HEAD:refs/heads/${OWNED}`], copy, run.env);
    expect(own.code, own.stderr).toBe(0);
    expect(gitSync(["rev-parse", OWNED], bare, run.env)).toBe(
      gitSync(["rev-parse", "HEAD"], copy, run.env),
    );
    const main = await git(["push", "origin", "HEAD:main"], copy, run.env);
    expect(main.stderr).toContain(
      "[remote rejected] HEAD -> main (refused: main is the default branch",
    );
  });
});

describe("what a crew process can read", () => {
  it("finds only the task's key: git's credential fill for the endpoint gives the key, never the sign-in", async () => {
    const run = prepare("credential fill", "endpoint");
    const fill = await new Promise<string>((resolve) => {
      const child = execFile(
        "git",
        ["credential", "fill"],
        { env: run.env, cwd: run.dir },
        (_e, stdout) => resolve(stdout),
      );
      child.stdin?.end(`url=${route.endpoint.address}/forge/${HOST}/o/r.git\n\n`);
    });
    const key = readFileSync(route.endpoint.taskKey(TASK), "utf8").trim();
    expect(fill).toContain(`password=${key}`);
    expect(fill).not.toContain(SIGN_IN);
    expect(existsSync(route.endpoint.taskKey(TASK))).toBe(true);
    expect(readFileSync(route.endpoint.taskKey(TASK), "utf8")).not.toContain(SIGN_IN);
  });
});
