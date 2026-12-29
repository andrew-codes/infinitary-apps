import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import {
  createServer as createHttpServer,
  request as httpRequest,
  type IncomingHttpHeaders,
  type IncomingMessage,
  type OutgoingHttpHeaders,
  type Server,
  type ServerResponse,
} from "node:http";
import { request as httpsRequest } from "node:https";
import type { AddressInfo } from "node:net";
import { dirname } from "node:path";
import { pipeline } from "node:stream/promises";
import {
  brotliDecompressSync,
  createGunzip,
  createInflate,
  gunzipSync,
  inflateSync,
} from "node:zlib";
import { GIT_KEY_USER, GitKeys, type KeyOwner } from "./keys";
import { holdsSignIn, type IssuedLink, rewriteBatchReply, signInForms } from "./lfs";
import {
  advertisedHead,
  narrowPushAdvertisement,
  PktError,
  type PushOpening,
  readPushOpening,
  refusalReport,
  reportedUpdates,
} from "./pktLine";
import { type PushRights, pushVerdicts, type RepositoryFacts } from "./refRule";

/**
 * The app's git endpoint (`docs/forge.md`, "Crew git through the app"): a
 * git smart-HTTP server on this computer's loopback that crew git, and the
 * app's own, reach instead of a code host the app signs in to. Git sends
 * its requests here because each child's settings map the host onto
 * `/forge/<host>/` (`gitRouteParameters`), and sends a key the shipped
 * helper reads from the shell's key file. The endpoint passes git's and
 * Git LFS's own requests on to the host and the host's replies back, byte
 * for byte, and makes four edits only:
 *
 * 1. Every request: the key is taken out and the sign-in that serves this
 *    key's owner on this host is put in, in this process.
 * 2. Every request: the destination is the host; a redirect on the same
 *    host comes back through the endpoint, and one to another host is refused.
 * 3. Pushes: the push advertisement offers only the features
 *    `pktLine.ts` reads, every ref command is read before the pack, and a
 *    push naming a ref its key may not move reaches nothing (`refRule.ts`).
 * 4. Git LFS batch replies: same-host links come back through the endpoint (`lfs.ts`).
 *
 * Every other path on the host is refused: GitLab serves its API at
 * `/api/v4` and GitHub Enterprise at `/api/v3` on the same host as git. No
 * reply leaves holding the sign-in, and no log line or error names it.
 */

/** A sign-in the endpoint sends with; `key` names it (`@shared/forgeAccounts`) when one of several on its host. */
export type GitSignIn = { user: string; token: string; key?: string };

export type GitEndpointOptions = {
  /** The app's own folder for the keys; emptied at open and close. */
  keysDir: string;
  /** Where the branches each task created through the endpoint are kept across runs. */
  createdFile: string;
  /** The hosts git reaches through the endpoint: those with a sign-in here now. */
  hosts: () => readonly string[];
  /**
   * The one function that says which sign-in serves this key's owner on
   * this host; never "the host's only sign-in" (INF-14553 gives a task one
   * of several).
   */
  /**
   * The sign-in that serves this owner's request for this repository
   * (`signInServing`): its project's account alone, or none.
   */
  signInFor: (owner: KeyOwner, host: string, repository: string) => Promise<GitSignIn | undefined>;
  /** The branches a task owns anywhere on a host: its recorded branch and the ones it declared through the app. */
  ownedBranches: (taskId: string) => readonly string[] | Promise<readonly string[]>;
  /** The working branches of the app's projects in this repository, which only a merge moves. */
  workingBranches?: (
    host: string,
    repository: string,
  ) => readonly string[] | Promise<readonly string[]>;
  /** A refusal or failure, for the code-host health log; never holds the sign-in. */
  log: (line: string) => void;
  /** The host turned the sign-in away: its key, else the host's own sign-in. */
  onRejected?: (key: string) => void;
  /** Where a host's requests go: `https://<host>` unless a test names its own. */
  upstream?: (host: string) => { origin: string; ca?: string };
};

const LOOPBACK = "127.0.0.1";
/** The biggest reply the endpoint reads whole: an advertisement, an LFS batch reply. */
const READ_WHOLE_MAX = 64 * 1024 * 1024;
/** The opening of a push the endpoint reads before deciding: ref commands and push options. */
const PUSH_OPENING_MAX = 8 * 1024 * 1024;
/** A push's reply kept beside it to read which refs the host created. */
const REPORT_COPY_MAX = 4 * 1024 * 1024;
/** How long a repository's default branch, read for a push, is trusted. */
const HEAD_TTL_MS = 30_000;
const LINK_TTL_MS = 60 * 60_000;
const LINK_PREFIX = ".infinitary-lfs/";

// i18n-exempt: git's own replies and the health log, read by crewmates and in English
const FETCH_ONLY_LFS =
  "This key fetches only: it uploads no Git LFS objects and makes or removes no locks.";

/** Headers that belong to one connection and never cross the endpoint. */
const HOP = new Set([
  "connection",
  "keep-alive",
  "proxy-authenticate",
  "proxy-authorization",
  "proxy-connection",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
  "host",
]);

type Route =
  | { kind: "refs"; repository: string; service: "git-upload-pack" | "git-receive-pack" }
  | { kind: "upload-pack"; repository: string }
  | { kind: "receive-pack"; repository: string }
  | { kind: "lfs-batch"; repository: string }
  | { kind: "lfs-locks"; repository: string }
  | { kind: "link"; id: string };

const SEGMENT = /^[A-Za-z0-9._~-]+$/;

/** The path's shape, or undefined for a path that is not git's or Git LFS's. */
export function routeOf(method: string, rest: string, search: string): Route | undefined {
  if (rest.startsWith(LINK_PREFIX)) {
    const id = rest.slice(LINK_PREFIX.length);
    return /^[0-9a-f]{32}$/.test(id) && search === "" ? { kind: "link", id } : undefined;
  }
  const query = new URLSearchParams(search);
  const shapes: {
    suffix: RegExp;
    methods: string[];
    make: (repository: string) => Route | undefined;
  }[] = [
    {
      suffix: /\/info\/refs$/,
      methods: ["GET"],
      make: (repository) => {
        const service = query.get("service");
        return (service === "git-upload-pack" || service === "git-receive-pack") &&
          search === `?service=${service}`
          ? { kind: "refs", repository, service }
          : undefined;
      },
    },
    {
      suffix: /\/git-upload-pack$/,
      methods: ["POST"],
      make: (repository) => (search === "" ? { kind: "upload-pack", repository } : undefined),
    },
    {
      suffix: /\/git-receive-pack$/,
      methods: ["POST"],
      make: (repository) => (search === "" ? { kind: "receive-pack", repository } : undefined),
    },
    {
      suffix: /\/info\/lfs\/objects\/batch$/,
      methods: ["POST"],
      make: (repository) => (search === "" ? { kind: "lfs-batch", repository } : undefined),
    },
    {
      // The lock list takes its filters in the query (path, id, cursor, limit, refspec).
      suffix: /\/info\/lfs\/locks(?:\/verify|\/[A-Za-z0-9_-]+\/unlock)?$/,
      methods: ["GET", "POST"],
      make: (repository) => ({ kind: "lfs-locks", repository }),
    },
  ];
  for (const shape of shapes) {
    const match = shape.suffix.exec(`/${rest}`);
    if (!match || !shape.methods.includes(method)) continue;
    const repository = `/${rest}`.slice(1, match.index);
    const segments = repository.split("/");
    if (segments.length > 20) return undefined;
    if (!segments.every((segment) => SEGMENT.test(segment) && segment !== "." && segment !== ".."))
      return undefined;
    return shape.make(repository);
  }
  return undefined;
}

/** A repository's name as the endpoint keeps it: no `.git`, lower case. */
function repositoryKey(host: string, repository: string): string {
  return `${host}/${repository.replace(/\.git$/i, "")}`.toLowerCase();
}

function basicKey(header: string | undefined): string | undefined {
  if (!header?.toLowerCase().startsWith("basic ")) return undefined;
  const decoded = Buffer.from(header.slice(6).trim(), "base64").toString("utf8");
  const colon = decoded.indexOf(":");
  return colon >= 0 ? decoded.slice(colon + 1) : undefined;
}

function decode(body: Buffer, encoding: string | undefined): Buffer {
  switch ((encoding ?? "identity").trim().toLowerCase()) {
    case "identity":
    case "":
      return body;
    case "gzip":
    case "x-gzip":
      return gunzipSync(body);
    case "deflate":
      return inflateSync(body);
    case "br":
      return brotliDecompressSync(body);
    default:
      throw new Error(`an encoding the endpoint does not read: ${encoding}`);
  }
}

async function readWhole(stream: NodeJS.ReadableStream, max: number): Promise<Buffer | undefined> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of stream as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > max) return undefined;
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

type Created = Record<string, Record<string, string[]>>;

/**
 * The branches one task created through an endpoint, by repository
 * (`<host>/<repository>`, lowercase): what a move carries to the endpoint
 * where the task lands (`createdBy`, `carryCreated`).
 */
export type CreatedBranches = Readonly<Record<string, readonly string[]>>;

export class GitEndpoint {
  private readonly keys: GitKeys;
  private readonly links = new Map<
    string,
    IssuedLink & { owner: KeyOwner; host: string; repository: string; expires: number }
  >();
  private readonly heads = new Map<
    string,
    { facts: RepositoryFacts["defaultBranch"]; at: number }
  >();
  private created: Created;
  private closed = false;

  private constructor(
    private readonly options: GitEndpointOptions,
    /** `http://127.0.0.1:<port>`, the base every route parameter names. */
    readonly address: string,
    private readonly server: Server,
    keys: GitKeys,
  ) {
    this.keys = keys;
    this.created = this.readCreated();
  }

  static async open(options: GitEndpointOptions): Promise<GitEndpoint> {
    const keys = new GitKeys(options.keysDir);
    let endpoint: GitEndpoint | undefined;
    const server = createHttpServer((request, response) => {
      if (!endpoint) {
        request.resume();
        response.writeHead(503).end();
        return;
      }
      endpoint
        .handle(request, response)
        .catch((error: unknown) => endpoint?.failed(response, error));
    });
    // A clone of a large repository keeps one request open for a long time.
    server.requestTimeout = 0;
    server.headersTimeout = 60_000;
    try {
      await new Promise<void>((resolve, reject) => {
        server.once("error", reject);
        server.listen(0, LOOPBACK, () => {
          server.off("error", reject);
          resolve();
        });
      });
    } catch (error) {
      keys.close();
      throw error;
    }
    const { port } = server.address() as AddressInfo;
    endpoint = new GitEndpoint(options, `http://${LOOPBACK}:${port}`, server, keys);
    return endpoint;
  }

  /** A task's key file, which its shell names in `INFINITARY_GIT_KEY`. */
  taskKey(taskId: string): string {
    return this.keys.task(taskId);
  }

  /** The key every child that is no task's shell carries (`hostEnv`): it only fetches. */
  fetchKey(): string {
    return this.keys.fetchOnly();
  }

  /** A key for one operation of the app's own git, closed by `done`. */
  operationKey(
    refs: ReadonlySet<string> | "any",
    operation: string,
  ): { file: string; done: () => void } {
    return this.keys.operation(refs, operation);
  }

  /** The task closed: its key opens nothing, and the branches it created here are forgotten. */
  revoke(taskId: string): void {
    this.keys.revoke(taskId);
    if (this.created[taskId]) {
      delete this.created[taskId];
      this.writeCreated();
    }
  }

  /** The branches the task created through this endpoint, for a move to carry. */
  createdBy(taskId: string): CreatedBranches {
    return Object.fromEntries(
      Object.entries(this.created[taskId] ?? {}).map(([repo, branches]) => [repo, [...branches]]),
    );
  }

  /**
   * The branches the task created through another computer's endpoint
   * before it moved here: its pushes here may move them as if made here.
   * The push rule still refuses a default or working branch among them.
   */
  carryCreated(taskId: string, carried: CreatedBranches): void {
    const task = this.created[taskId] ?? {};
    let added = false;
    for (const [repo, branches] of Object.entries(carried)) {
      const kept = new Set(task[repo] ?? []);
      for (const branch of branches)
        if (typeof branch === "string" && branch && !kept.has(branch)) {
          kept.add(branch);
          added = true;
        }
      if (kept.size > 0) task[repo] = [...kept];
    }
    if (!added) return;
    this.created[taskId] = task;
    this.writeCreated();
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.keys.close();
    this.links.clear();
    this.server.close();
    this.server.closeAllConnections();
  }

  private upstreamOf(host: string): { origin: string; ca?: string } {
    return this.options.upstream?.(host) ?? { origin: `https://${host}` };
  }

  /** The base git is sent to for one host. */
  routeFor(host: string): string {
    return `${this.address}/forge/${host}/`;
  }

  private readCreated(): Created {
    try {
      if (!existsSync(this.options.createdFile)) return {};
      const parsed = JSON.parse(readFileSync(this.options.createdFile, "utf8")) as unknown;
      return parsed && typeof parsed === "object" ? (parsed as Created) : {};
    } catch {
      return {};
    }
  }

  private writeCreated(): void {
    try {
      mkdirSync(dirname(this.options.createdFile), { recursive: true, mode: 0o700 });
      const scratch = `${this.options.createdFile}.${randomBytes(4).toString("hex")}`;
      writeFileSync(scratch, JSON.stringify(this.created), { mode: 0o600 });
      renameSync(scratch, this.options.createdFile);
    } catch (error) {
      // i18n-exempt: git's own replies and the health log, read by crewmates and in English
      this.options.log(
        `git endpoint: could not keep the branches tasks created (${(error as Error).message})`,
      );
    }
  }

  private refuse(
    response: ServerResponse,
    status: number,
    words: string,
    extra: OutgoingHttpHeaders = {},
  ): void {
    if (response.headersSent) {
      response.destroy();
      return;
    }
    // Git prints a text/plain body's lines as "remote: ..." (`show_http_message`).
    // i18n-exempt: an HTTP header value
    response.writeHead(status, { "content-type": "text/plain; charset=utf-8", ...extra });
    response.end(`${words}\n`);
  }

  private failed(response: ServerResponse, error: unknown): void {
    const message = error instanceof Error ? error.message : String(error);
    // i18n-exempt: git's own replies and the health log, read by crewmates and in English
    this.options.log(`git endpoint: a request failed (${message})`);
    // i18n-exempt: git's own replies and the health log, read by crewmates and in English
    this.refuse(response, 502, `Infinitary's git route could not reach the host: ${message}`);
  }

  private async handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    // A web page could reach a loopback port too: it names another host
    // (a name rebound to this computer) or carries its origin. Git does neither.
    if (
      this.closed ||
      request.headers.host !== this.address.slice("http://".length) ||
      request.headers.origin !== undefined
    ) {
      request.resume();
      // i18n-exempt: git's own replies and the health log, read by crewmates and in English
      this.refuse(response, 403, "This is not a request git makes.");
      return;
    }
    const url = new URL(request.url ?? "/", this.address);
    const path = url.pathname;
    const match = /^\/forge\/([a-z0-9.-]+(?::\d+)?)\/(.*)$/.exec(path);
    const host = match?.[1];
    if (
      !host ||
      !match ||
      !this.options.hosts().includes(host) ||
      // An encoded path could name another route once the host decodes it;
      // a query is encoded by right (`git lfs locks --path`).
      (request.url ?? "").split("?")[0]?.includes("%")
    ) {
      request.resume();
      // i18n-exempt: git's own replies and the health log, read by crewmates and in English
      this.refuse(response, 404, "Infinitary's git route serves only hosts the app signs in to.");
      return;
    }
    const route = routeOf(request.method ?? "GET", match[2] ?? "", url.search);
    if (!route) {
      request.resume();
      // i18n-exempt: git's own replies and the health log, read by crewmates and in English
      this.options.log(
        `git endpoint: refused ${request.method} on ${host}: not a path git or Git LFS uses`,
      );
      // i18n-exempt: git's own replies and the health log, read by crewmates and in English
      this.refuse(
        response,
        403,
        "Infinitary's git route passes only git's and Git LFS's own requests.",
      );
      return;
    }
    const key = basicKey(request.headers.authorization);
    if (key === undefined) {
      request.resume();
      // Git takes a renamed repository's new address only from a redirect
      // on its first request, which carries no key; asked again with one,
      // it follows the redirect but keeps dialling the old address.
      const moved =
        route.kind === "refs"
          ? await this.movedWithoutSignIn(host, `/${match[2]}${url.search}`, request.headers)
          : undefined;
      if (moved) {
        response.writeHead(moved.status, { location: moved.location, "content-length": "0" });
        response.end();
        return;
      }
      // i18n-exempt: git's own replies and the health log, read by crewmates and in English
      this.refuse(response, 401, "Infinitary's git route needs the shell's key.", {
        // i18n-exempt: an HTTP header value
        "www-authenticate": 'Basic realm="Infinitary"',
      });
      return;
    }
    const owner = this.keys.owner(key);
    if (!owner) {
      request.resume();
      // i18n-exempt: git's own replies and the health log, read by crewmates and in English
      this.options.log(`git endpoint: refused a request on ${host}: its key opens nothing`);
      // i18n-exempt: git's own replies and the health log, read by crewmates and in English
      this.refuse(response, 403, "This key opens nothing: run git in the task's own shell.");
      return;
    }
    if (route.kind === "link") {
      await this.link(route.id, owner, host, request, response);
      return;
    }
    const signIn = await this.options.signInFor(owner, host, route.repository);
    if (!signIn) {
      request.resume();
      // i18n-exempt: git's own replies and the health log, read by crewmates and in English
      this.options.log(`git endpoint: no sign-in serves ${host} now`);
      // A refused sign-in, as git reads one, so the task waits for the
      // account its project uses (`forgeAuthRequired`); never another one.
      // i18n-exempt: git's own replies and the health log, read by crewmates and in English
      this.refuse(response, 401, `Infinitary has no sign-in to ${host} that serves this project.`, {
        // i18n-exempt: an HTTP header value
        "www-authenticate": 'Basic realm="Infinitary"',
      });
      return;
    }
    const target = `/${match[2]}${url.search}`;
    switch (route.kind) {
      case "receive-pack":
        await this.push(route.repository, host, signIn, owner, target, request, response);
        return;
      case "refs":
        if (route.service === "git-receive-pack") {
          await this.forward(host, signIn, target, request, response, { reply: "advertisement" });
          return;
        }
        await this.forward(host, signIn, target, request, response, {});
        return;
      case "lfs-batch": {
        // A key that only fetches asks only for downloads: an upload's links
        // may lead off the host, where the endpoint never sees them used.
        const body = owner.kind === "fetch" ? await this.downloadOnly(request) : undefined;
        if (typeof body === "string") {
          // i18n-exempt: git's own replies and the health log, read by crewmates and in English
          this.refuse(response, 403, body);
          return;
        }
        await this.forward(host, signIn, target, request, response, {
          reply: "lfs",
          owner,
          repository: route.repository,
          body,
        });
        return;
      }
      case "lfs-locks":
        if (owner.kind === "fetch" && request.method !== "GET") {
          request.resume();
          // i18n-exempt: git's own replies and the health log, read by crewmates and in English
          this.refuse(response, 403, FETCH_ONLY_LFS);
          return;
        }
        await this.forward(host, signIn, target, request, response, {});
        return;
      default:
        await this.forward(host, signIn, target, request, response, {});
    }
  }

  /** A Git LFS batch request's bytes when it asks only to download, or why it is refused. */
  private async downloadOnly(request: IncomingMessage): Promise<Buffer | string> {
    const whole = await readWhole(request, READ_WHOLE_MAX);
    if (!whole) return FETCH_ONLY_LFS;
    try {
      const asked = JSON.parse(whole.toString("utf8")) as { operation?: unknown };
      return asked.operation === "download" ? whole : FETCH_ONLY_LFS;
    } catch {
      return FETCH_ONLY_LFS;
    }
  }

  /**
   * The host's same-host redirect for a request asked without any sign-in,
   * as git would have met it straight from the host; undefined for any
   * other answer, whose body never reaches git.
   */
  private async movedWithoutSignIn(
    host: string,
    target: string,
    headers: IncomingHttpHeaders,
  ): Promise<{ status: number; location: string } | undefined> {
    try {
      const { request, reply } = this.send(
        host,
        "GET",
        target,
        this.outgoingHeaders(headers, undefined),
      );
      request.end();
      const answer = await reply;
      answer.resume();
      const status = answer.statusCode ?? 0;
      if (status < 300 || status >= 400) return undefined;
      const passed = this.replyHeaders(host, answer, []);
      return typeof passed === "string" || typeof passed.location !== "string"
        ? undefined
        : { status, location: passed.location };
    } catch {
      return undefined;
    }
  }

  /** Edits 1 and 2 on a request's headers: the sign-in in, the key out, the destination the host. */
  private outgoingHeaders(
    headers: IncomingHttpHeaders,
    signIn: GitSignIn | undefined,
    extra: Record<string, string> = {},
  ): OutgoingHttpHeaders {
    const out: OutgoingHttpHeaders = {};
    for (const [name, value] of Object.entries(headers)) {
      if (value === undefined || HOP.has(name) || name === "authorization") continue;
      out[name] = value;
    }
    if (signIn)
      // i18n-exempt: an HTTP header value
      out.authorization = `Basic ${Buffer.from(`${signIn.user}:${signIn.token}`).toString("base64")}`;
    return { ...out, ...extra };
  }

  private send(
    host: string,
    method: string,
    target: string,
    headers: OutgoingHttpHeaders,
  ): { request: ReturnType<typeof httpRequest>; reply: Promise<IncomingMessage> } {
    const upstream = this.upstreamOf(host);
    const url = new URL(target, upstream.origin);
    const make = url.protocol === "http:" ? httpRequest : httpsRequest;
    const outgoing = make(url, {
      method,
      headers: { ...headers, host: url.host },
      ...(upstream.ca ? { ca: upstream.ca } : {}),
    });
    const reply = new Promise<IncomingMessage>((resolve, reject) => {
      outgoing.once("response", resolve);
      outgoing.once("error", reject);
    });
    return { request: outgoing, reply };
  }

  /**
   * The reply's headers as git gets them: hop headers out, a same-host
   * redirect back through the endpoint. Undefined when the reply may not
   * reach git: a redirect to another host, or a header holding the sign-in.
   */
  private replyHeaders(
    host: string,
    reply: IncomingMessage,
    forms: readonly string[],
  ): OutgoingHttpHeaders | string {
    const out: OutgoingHttpHeaders = {};
    for (const [name, value] of Object.entries(reply.headers)) {
      if (value === undefined || HOP.has(name)) continue;
      const text = Array.isArray(value) ? value.join("\n") : String(value);
      // i18n-exempt: git's own replies and the health log, read by crewmates and in English
      if (holdsSignIn(text, forms))
        return `the host's reply carried the sign-in in its ${name} header`;
      out[name] = value;
    }
    const location = reply.headers.location;
    if (location && reply.statusCode && reply.statusCode >= 300 && reply.statusCode < 400) {
      const upstream = this.upstreamOf(host);
      const resolved = new URL(location, upstream.origin);
      if (resolved.origin !== new URL(upstream.origin).origin)
        // i18n-exempt: git's own replies and the health log, read by crewmates and in English
        return `the host redirected to another host (${resolved.host})`;
      out.location = `${this.address}/forge/${host}${resolved.pathname}${resolved.search}`;
    }
    return out;
  }

  private rejectedBy(host: string, reply: IncomingMessage, signIn: GitSignIn): void {
    if (reply.statusCode === 401) {
      // i18n-exempt: git's own replies and the health log, read by crewmates and in English
      this.options.log(`git endpoint: ${host} turned the sign-in away`);
      this.options.onRejected?.(signIn.key ?? host);
    }
  }

  private async forward(
    host: string,
    signIn: GitSignIn,
    target: string,
    request: IncomingMessage,
    response: ServerResponse,
    how: {
      reply?: "advertisement" | "lfs";
      owner?: KeyOwner;
      /** The repository an issued link's later request is served for, with `owner`. */
      repository?: string;
      body?: Buffer;
    },
  ): Promise<void> {
    const forms = signInForms(signIn.user, signIn.token);
    const { request: outgoing, reply } = this.send(
      host,
      request.method ?? "GET",
      target,
      this.outgoingHeaders(request.headers, signIn),
    );
    if (how.body) outgoing.end(how.body);
    else await pipeline(request, outgoing);
    const answer = await reply;
    this.rejectedBy(host, answer, signIn);
    const headers = this.replyHeaders(host, answer, forms);
    if (typeof headers === "string") {
      answer.resume();
      // i18n-exempt: git's own replies and the health log, read by crewmates and in English
      this.options.log(`git endpoint: refused a reply from ${host}: ${headers}`);
      // i18n-exempt: git's own replies and the health log, read by crewmates and in English
      this.refuse(response, 502, `Infinitary's git route refused the host's reply: ${headers}.`);
      return;
    }
    const ok = answer.statusCode === 200;
    if (how.reply === "advertisement" && ok) {
      const whole = await readWhole(answer, READ_WHOLE_MAX);
      // i18n-exempt: git's own replies and the health log, read by crewmates and in English
      if (!whole)
        return this.refuse(response, 502, "The host's push advertisement is too large to read.");
      let body: Buffer;
      try {
        body = narrowPushAdvertisement(
          decode(whole, answer.headers["content-encoding"] as string | undefined),
        );
      } catch (error) {
        // i18n-exempt: git's own replies and the health log, read by crewmates and in English
        this.options.log(
          `git endpoint: could not read ${host}'s push advertisement (${(error as Error).message})`,
        );
        // i18n-exempt: git's own replies and the health log, read by crewmates and in English
        return this.refuse(
          response,
          502,
          "Infinitary's git route could not read the host's push advertisement, so it pushes nothing.",
        );
      }
      delete headers["content-encoding"];
      headers["content-length"] = String(body.length);
      response.writeHead(200, headers);
      response.end(body);
      return;
    }
    if (how.reply === "lfs" && ok && how.owner) {
      const whole = await readWhole(answer, READ_WHOLE_MAX);
      // i18n-exempt: git's own replies and the health log, read by crewmates and in English
      if (!whole)
        return this.refuse(response, 502, "The host's Git LFS reply is too large to read.");
      let text: string;
      try {
        const reply = rewriteBatchReply(
          JSON.parse(
            decode(whole, answer.headers["content-encoding"] as string | undefined).toString(
              "utf8",
            ),
          ),
          // The links name the host as the endpoint reaches it, which a test's stand-in replaces.
          new URL(this.upstreamOf(host).origin).host,
          (link) => this.issue(link, how.owner as KeyOwner, host, how.repository ?? ""),
          { Authorization: request.headers.authorization ?? "" },
        );
        text = JSON.stringify(reply);
      } catch (error) {
        // i18n-exempt: git's own replies and the health log, read by crewmates and in English
        this.options.log(
          `git endpoint: could not read ${host}'s Git LFS reply (${(error as Error).message})`,
        );
        // i18n-exempt: git's own replies and the health log, read by crewmates and in English
        return this.refuse(
          response,
          502,
          "Infinitary's git route could not read the host's Git LFS reply.",
        );
      }
      if (holdsSignIn(text, forms)) {
        // i18n-exempt: git's own replies and the health log, read by crewmates and in English
        this.options.log(`git endpoint: refused ${host}'s Git LFS reply: it carried the sign-in`);
        // i18n-exempt: git's own replies and the health log, read by crewmates and in English
        return this.refuse(
          response,
          502,
          "Infinitary's git route refused the host's Git LFS reply: it carried the sign-in.",
        );
      }
      const body = Buffer.from(text, "utf8");
      delete headers["content-encoding"];
      headers["content-length"] = String(body.length);
      response.writeHead(200, headers);
      response.end(body);
      return;
    }
    response.writeHead(answer.statusCode ?? 502, answer.statusMessage, headers);
    await pipeline(answer, response);
  }

  private issue(link: IssuedLink, owner: KeyOwner, host: string, repository: string): string {
    const now = Date.now();
    for (const [id, kept] of this.links) if (kept.expires <= now) this.links.delete(id);
    const id = randomBytes(16).toString("hex");
    this.links.set(id, { ...link, owner, host, repository, expires: now + LINK_TTL_MS });
    return `${this.address}/forge/${host}/${LINK_PREFIX}${id}`;
  }

  /** A transfer link the endpoint issued: to the host's link, with the host's own headers, for the key it was issued to. */
  private async link(
    id: string,
    owner: KeyOwner,
    host: string,
    request: IncomingMessage,
    response: ServerResponse,
  ): Promise<void> {
    const kept = this.links.get(id);
    if (
      !kept ||
      kept.expires <= Date.now() ||
      kept.host !== host ||
      JSON.stringify(kept.owner) !== JSON.stringify(owner)
    ) {
      request.resume();
      // i18n-exempt: git's own replies and the health log, read by crewmates and in English
      this.refuse(
        response,
        404,
        "This Git LFS link is not one Infinitary gave this shell, or it ran out.",
      );
      return;
    }
    const hasAuth = Object.keys(kept.header).some((name) => name.toLowerCase() === "authorization");
    const signIn = hasAuth ? undefined : await this.options.signInFor(owner, host, kept.repository);
    const forms = signIn ? signInForms(signIn.user, signIn.token) : [];
    const headers = this.outgoingHeaders(request.headers, signIn, kept.header);
    const href = new URL(kept.href);
    const { request: outgoing, reply } = this.send(
      host,
      request.method ?? "GET",
      `${href.pathname}${href.search}`,
      headers,
    );
    await pipeline(request, outgoing);
    const answer = await reply;
    const replyHeaders = this.replyHeaders(host, answer, forms);
    if (typeof replyHeaders === "string") {
      answer.resume();
      // i18n-exempt: git's own replies and the health log, read by crewmates and in English
      return this.refuse(
        response,
        502,
        `Infinitary's git route refused the host's reply: ${replyHeaders}.`,
      );
    }
    response.writeHead(answer.statusCode ?? 502, answer.statusMessage, replyHeaders);
    await pipeline(answer, response);
  }

  private async rightsOf(owner: KeyOwner, host: string, repository: string): Promise<PushRights> {
    if (owner.kind === "fetch") return { kind: "fetch" };
    if (owner.kind === "app") return { kind: "app", refs: owner.refs };
    return {
      kind: "task",
      owned: new Set(await this.options.ownedBranches(owner.taskId)),
      createdHere: new Set(this.created[owner.taskId]?.[repositoryKey(host, repository)] ?? []),
    };
  }

  /** The repository's default branch, read from the host's fetch advertisement. */
  private async defaultBranch(
    host: string,
    signIn: GitSignIn,
    repository: string,
  ): Promise<string | null> {
    const key = repositoryKey(host, repository);
    const cached = this.heads.get(key);
    if (cached && Date.now() - cached.at < HEAD_TTL_MS) return cached.facts;
    let facts: string | null = null;
    try {
      const { request, reply } = this.send(
        host,
        "GET",
        `/${repository}/info/refs?service=git-upload-pack`,
        {
          // i18n-exempt: an HTTP header value
          authorization: `Basic ${Buffer.from(`${signIn.user}:${signIn.token}`).toString("base64")}`,
          // i18n-exempt: an HTTP header value
          "user-agent": "git/2 (Infinitary)",
          "accept-encoding": "identity",
        },
      );
      request.end();
      const answer = await reply;
      if (answer.statusCode === 200) {
        const whole = await readWhole(answer, READ_WHOLE_MAX);
        if (whole) {
          const { head, refs } = advertisedHead(
            decode(whole, answer.headers["content-encoding"] as string | undefined),
          );
          facts = head?.startsWith("refs/heads/")
            ? head.slice("refs/heads/".length)
            : refs === 0
              ? ""
              : null;
        }
      } else answer.resume();
    } catch {
      facts = null;
    }
    this.heads.set(key, { facts, at: Date.now() });
    return facts;
  }

  /** Reads the push's opening from the request, which may come gzip'd; the bytes read stay as git sent them. */
  private async opening(
    request: IncomingMessage,
  ): Promise<{ opening: PushOpening; raw: Buffer[]; rest: AsyncIterator<Buffer> } | string> {
    const raw: Buffer[] = [];
    let plain = Buffer.alloc(0);
    const encoding = String(request.headers["content-encoding"] ?? "identity").toLowerCase();
    const inflater =
      encoding === "gzip" ? createGunzip() : encoding === "deflate" ? createInflate() : undefined;
    // i18n-exempt: git's own replies and the health log, read by crewmates and in English
    if (!inflater && encoding !== "identity") return `a push body in ${encoding}`;
    if (inflater)
      inflater.on("data", (chunk: Buffer) => {
        plain = Buffer.concat([plain, chunk]);
      });
    inflater?.on("error", () => undefined);
    const iterator = (request as AsyncIterable<Buffer>)[Symbol.asyncIterator]();
    let size = 0;
    for (;;) {
      let opening: PushOpening | undefined;
      try {
        opening = readPushOpening(plain);
      } catch (error) {
        return error instanceof PktError ? error.message : String(error);
      }
      if (opening) return { opening, raw, rest: iterator };
      const next = await iterator.next();
      // i18n-exempt: git's own replies and the health log, read by crewmates and in English
      if (next.done) return "a push that ends before its ref commands";
      raw.push(next.value);
      size += next.value.length;
      // i18n-exempt: git's own replies and the health log, read by crewmates and in English
      if (size > PUSH_OPENING_MAX) return "ref commands longer than the endpoint reads";
      if (inflater) {
        inflater.write(next.value);
        await new Promise<void>((resolve) => inflater.flush(() => resolve()));
      } else plain = Buffer.concat([plain, next.value]);
    }
  }

  private async push(
    repository: string,
    host: string,
    signIn: GitSignIn,
    owner: KeyOwner,
    target: string,
    request: IncomingMessage,
    response: ServerResponse,
  ): Promise<void> {
    // i18n-exempt: git's own replies and the health log, read by crewmates and in English
    const who =
      owner.kind === "task"
        ? `task ${owner.taskId}`
        : owner.kind === "app"
          ? `the app's ${owner.operation}`
          : "a key that only fetches";
    const read = await this.opening(request);
    if (typeof read === "string") {
      request.resume();
      // i18n-exempt: git's own replies and the health log, read by crewmates and in English
      this.options.log(`git endpoint: refused a push by ${who} to ${host}/${repository}: ${read}`);
      // i18n-exempt: git's own replies and the health log, read by crewmates and in English
      this.refuse(response, 403, `Infinitary's git route pushes only what it can read: ${read}.`);
      return;
    }
    const { opening, raw, rest } = read;
    // Rights or working branches that cannot be read push nothing.
    const working = await Promise.resolve(this.options.workingBranches?.(host, repository) ?? [])
      .then((names) => new Set(names))
      .catch(() => undefined);
    const rights: PushRights = working
      ? await this.rightsOf(owner, host, repository).catch((): PushRights => ({ kind: "fetch" }))
      : { kind: "fetch" };
    const facts: RepositoryFacts = {
      defaultBranch:
        rights.kind === "task" && opening.commands.length > 0
          ? await this.defaultBranch(host, signIn, repository)
          : "",
      workingBranches: working ?? new Set(),
    };
    const verdicts = pushVerdicts(opening.commands, rights, facts);
    if (verdicts.some((verdict) => !verdict.allowed)) {
      // Git expects its whole request read before the answer.
      for (;;) if ((await rest.next()).done) break;
      // i18n-exempt: git's own replies and the health log, read by crewmates and in English
      for (const verdict of verdicts)
        this.options.log(
          `git endpoint: refused ${verdict.ref} in a push by ${who} to ${host}/${repository}: ${verdict.reason}`,
        );
      const reports =
        opening.capabilities.includes("report-status") ||
        opening.capabilities.includes("report-status-v2");
      if (!reports) {
        this.refuse(response, 403, verdicts.map((v) => `${v.ref}: ${v.reason}`).join("\n"));
        return;
      }
      const body = refusalReport(opening.capabilities, verdicts);
      response.writeHead(200, {
        "content-type": "application/x-git-receive-pack-result",
        "cache-control": "no-cache",
        "content-length": String(body.length),
      });
      response.end(body);
      return;
    }
    const forms = signInForms(signIn.user, signIn.token);
    const { request: outgoing, reply } = this.send(
      host,
      "POST",
      target,
      this.outgoingHeaders(request.headers, signIn),
    );
    const sent = (async () => {
      for (const chunk of raw)
        if (!outgoing.write(chunk)) await new Promise((resolve) => outgoing.once("drain", resolve));
      for (;;) {
        const next = await rest.next();
        if (next.done) break;
        if (!outgoing.write(next.value))
          await new Promise((resolve) => outgoing.once("drain", resolve));
      }
      outgoing.end();
    })();
    sent.catch(() => outgoing.destroy());
    const answer = await reply;
    this.rejectedBy(host, answer, signIn);
    const headers = this.replyHeaders(host, answer, forms);
    if (typeof headers === "string") {
      answer.resume();
      // i18n-exempt: git's own replies and the health log, read by crewmates and in English
      return this.refuse(
        response,
        502,
        `Infinitary's git route refused the host's reply: ${headers}.`,
      );
    }
    response.writeHead(answer.statusCode ?? 502, answer.statusMessage, headers);
    const copy: Buffer[] = [];
    let copied = 0;
    answer.on("data", (chunk: Buffer) => {
      copied += chunk.length;
      if (copied <= REPORT_COPY_MAX) copy.push(chunk);
    });
    await Promise.all([pipeline(answer, response), sent]);
    const creates = verdicts.filter((verdict) => verdict.creates).map((verdict) => verdict.ref);
    if (
      owner.kind !== "task" ||
      creates.length === 0 ||
      copied > REPORT_COPY_MAX ||
      answer.statusCode !== 200
    )
      return;
    let updated: string[] = [];
    try {
      updated = reportedUpdates(
        decode(Buffer.concat(copy), answer.headers["content-encoding"] as string | undefined),
        opening.capabilities.includes("side-band-64k") ||
          opening.capabilities.includes("side-band"),
      );
    } catch {
      return;
    }
    const made = creates
      .filter((ref) => updated.includes(ref))
      .map((ref) => ref.slice("refs/heads/".length));
    if (made.length === 0) return;
    const repo = repositoryKey(host, repository);
    const task = this.created[owner.taskId] ?? {};
    this.created[owner.taskId] = task;
    task[repo] = [...new Set([...(task[repo] ?? []), ...made])];
    this.writeCreated();
  }
}

export { GIT_KEY_USER };
