import { spawn } from "node:child_process";
import { createServer, type IncomingHttpHeaders, type Server } from "node:http";
import type { AddressInfo } from "node:net";

/** One exchange as one side saw it. */
export type Exchange = {
  method: string;
  url: string;
  headers: IncomingHttpHeaders;
  body: Buffer;
  status: number;
  replyHeaders: IncomingHttpHeaders;
  reply: Buffer;
};

export type GitHttpHost = {
  origin: string;
  /** Every exchange the host had, in order, refused ones included. */
  seen: Exchange[];
  /** The folder whose bare repositories it serves, by path below it. */
  setRoot: (root: string) => void;
  /** Git LFS objects it keeps, by oid. */
  lfsObjects: Map<string, Buffer>;
  /**
   * Paths it answers with a 301, as GitHub answers a renamed repository:
   * a request below a key goes to its value, relative or on another host,
   * with the rest of the path and the query kept.
   */
  redirects: Map<string, string>;
  /** The repositories it answers 404 for, as GitHub hides one the sign-in may not open; none until set. */
  hides: (hidden: (pathname: string, authorization: string | undefined) => boolean) => void;
  close: () => Promise<void>;
};

export function readAll(stream: NodeJS.ReadableStream): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    stream.on("data", (chunk: Buffer) => chunks.push(chunk));
    stream.on("end", () => resolve(Buffer.concat(chunks)));
    stream.on("error", reject);
  });
}

/** This process's environment without a git route or git settings of its own. */
export function cleanGitEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [name, value] of Object.entries(process.env))
    if (!name.startsWith("GIT_") && !name.startsWith("INFINITARY_")) env[name] = value;
  return env;
}

/**
 * A stand-in code host on a local port, for the app's git endpoint
 * (`docs/forge.md`, "Crew git through the app"): real `git http-backend`
 * over the bare repositories below its root, behind a sign-in asked for the
 * way GitHub asks, a 401 with a Basic challenge, and a Git LFS server whose
 * batch reply carries the request's own Authorization header as GitLab's
 * does without a project LFS token. `signedIn` says whether a request's
 * Authorization header is the sign-in it accepts.
 */
export async function startGitHttpHost(
  signedIn: (authorization: string | undefined) => boolean,
): Promise<GitHttpHost> {
  let root = "";
  let origin = "";
  const seen: Exchange[] = [];
  const lfsObjects = new Map<string, Buffer>();
  const redirects = new Map<string, string>();
  let hidden: Parameters<GitHttpHost["hides"]>[0] = () => false;
  const server: Server = createServer(async (req, res) => {
    const body = await readAll(req);
    const record = (status: number, replyHeaders: Record<string, string>, reply: Buffer) => {
      seen.push({
        method: req.method ?? "",
        url: req.url ?? "",
        headers: req.headers,
        body,
        status,
        replyHeaders,
        reply,
      });
      res.writeHead(status, replyHeaders);
      res.end(reply);
    };
    const url = new URL(req.url ?? "/", origin);
    // GitHub sends a public repository's old name on before it asks for a sign-in.
    for (const [from, to] of redirects)
      if (url.pathname.startsWith(from)) {
        const location = `${to}${url.pathname.slice(from.length)}${url.search}`;
        record(301, { location }, Buffer.alloc(0));
        return;
      }
    if (!signedIn(req.headers.authorization)) {
      record(401, { "www-authenticate": 'Basic realm="GitHub"' }, Buffer.alloc(0));
      return;
    }
    if (hidden(url.pathname, req.headers.authorization)) {
      record(404, { "content-type": "text/plain" }, Buffer.from("Repository not found.\n"));
      return;
    }
    if (url.pathname.endsWith("/info/lfs/objects/batch")) {
      const ask = JSON.parse(body.toString("utf8")) as {
        operation: string;
        objects: { oid: string; size: number }[];
      };
      const objects = ask.objects.map((object) => ({
        ...object,
        authenticated: true,
        actions:
          ask.operation === "upload" && lfsObjects.has(object.oid)
            ? undefined
            : {
                [ask.operation]: {
                  href: `${origin}/lfs-objects/${object.oid}`,
                  header: { Authorization: req.headers.authorization },
                },
              },
      }));
      record(
        200,
        { "content-type": "application/vnd.git-lfs+json" },
        Buffer.from(JSON.stringify({ transfer: "basic", objects })),
      );
      return;
    }
    if (url.pathname.includes("/info/lfs/locks")) {
      record(
        200,
        { "content-type": "application/vnd.git-lfs+json" },
        Buffer.from('{"ours":[],"theirs":[]}'),
      );
      return;
    }
    const object = /^\/lfs-objects\/([0-9a-f]{64})$/.exec(url.pathname)?.[1];
    if (object) {
      if (req.method === "PUT") {
        lfsObjects.set(object, body);
        record(200, {}, Buffer.alloc(0));
      } else {
        const kept = lfsObjects.get(object);
        record(
          kept ? 200 : 404,
          { "content-type": "application/octet-stream" },
          kept ?? Buffer.alloc(0),
        );
      }
      return;
    }
    const cgi = spawn("git", ["http-backend"], {
      env: {
        ...cleanGitEnv(),
        GIT_PROJECT_ROOT: root,
        GIT_HTTP_EXPORT_ALL: "1",
        PATH_INFO: url.pathname,
        QUERY_STRING: url.search.slice(1),
        REQUEST_METHOD: req.method ?? "GET",
        CONTENT_TYPE: req.headers["content-type"] ?? "",
        CONTENT_LENGTH: String(body.length),
        // http-backend lets a push in only for a user the server named.
        REMOTE_USER: "person",
        REMOTE_ADDR: "127.0.0.1",
        GIT_PROTOCOL: String(req.headers["git-protocol"] ?? ""),
        HTTP_CONTENT_ENCODING: String(req.headers["content-encoding"] ?? ""),
      },
    });
    // http-backend reads no body for a GET and may exit before this write
    // lands on a busy machine, which fails the write with EPIPE; its reply
    // on stdout is still the whole answer.
    cgi.stdin.on("error", (error: NodeJS.ErrnoException) => {
      if (error.code !== "EPIPE") throw error;
    });
    cgi.stdin.end(body);
    const out = await readAll(cgi.stdout);
    let split = out.indexOf("\r\n\r\n");
    let gap = 4;
    if (split < 0) {
      split = out.indexOf("\n\n");
      gap = 2;
    }
    const headers: Record<string, string> = {};
    let status = 200;
    for (const line of out.subarray(0, split).toString("latin1").split(/\r?\n/)) {
      const colon = line.indexOf(":");
      const name = line.slice(0, colon).trim().toLowerCase();
      const value = line.slice(colon + 1).trim();
      if (name === "status") status = Number.parseInt(value, 10);
      else if (name) headers[name] = value;
    }
    // http-backend stamps its replies with the clock; two runs must match.
    delete headers.expires;
    delete headers.pragma;
    record(status, headers, out.subarray(split + gap));
  });
  server.keepAliveTimeout = 0;
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    origin,
    seen,
    lfsObjects,
    redirects,
    setRoot: (next) => {
      root = next;
    },
    hides: (next) => {
      hidden = next;
    },
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}
