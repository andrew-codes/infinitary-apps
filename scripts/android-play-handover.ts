/**
 * The Play handover check (docs/android.md, "Releases on Google Play"), run by android.yml's checks job:
 *
 *   node scripts/android-play-handover.ts
 *
 * The release's Play jobs let Gradle Play Publisher upload the bundle and the listing into an edit it leaves open
 * (play.commit false), and `scripts/android-release.ts commit` commits that edit asking Play to refuse while Google
 * reviews earlier changes. This runs the real plugin tasks and the real commit command against a stand-in for the
 * Android Publisher API on this machine, so a plugin upgrade that commits the edit itself, or keeps its id elsewhere,
 * fails here before any upload. It sends nothing to Google: the plugin and the command reach Play's host through a
 * proxy that answers for it, and the service account's key and token are made up here.
 */
import { execFileSync, spawn } from "node:child_process";
import { generateKeyPairSync } from "node:crypto";
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { connect, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { TLSSocket } from "node:tls";
import { pathToFileURL } from "node:url";
import { gunzipSync } from "node:zlib";

// The check imports nothing from the release script and runs it as the workflow does, so what it asserts is typed here:
// the app's package (android/app/build.gradle.kts) and the value every commit must send.
const PLAY_HOST = "androidpublisher.googleapis.com";
const API = "/androidpublisher/v3/applications/com.getinfinitary.app";
const IN_REVIEW_BEHAVIOR = "ERROR_IF_IN_REVIEW";
const VERSION_CODE = 4242;

export type PlayRequest = { method: string; path: string; query: URLSearchParams };

/** The answer a stand-in Play gives one call, by the Android Publisher API's reference; undefined for a call it does not know. */
function answer(request: PlayRequest, body: string, edits: string[]): { status: number; json?: unknown; location?: string } | undefined {
  const { method, path, query } = request;
  const api = path.startsWith("/upload") ? path.slice("/upload".length) : path;
  if (!api.startsWith(API)) return undefined;
  const rest = api.slice(API.length);
  if (method === "POST" && rest === "/edits") {
    edits.push(`handover-${edits.length + 1}`);
    return { status: 200, json: { id: edits.at(-1), expiryTimeSeconds: "4102444800" } };
  }
  const edit = /^\/edits\/([\w-]+)(.*)$/.exec(rest);
  if (!edit || !edits.includes(edit[1]!)) return undefined;
  const [, id, part = ""] = edit;
  const sent = body ? (JSON.parse(body) as unknown) : {};
  if (part === "" && method === "GET") return { status: 200, json: { id } };
  if (part === "" && method === "DELETE") return { status: 204 };
  if (part === ":validate" || part === ":commit") return { status: 200, json: { id } };
  if (part === "/details") return { status: 200, json: method === "GET" ? { defaultLanguage: "en-US" } : sent };
  if (part === "/listings" && method === "GET") return { status: 200, json: { listings: [] } };
  if (/^\/listings\/[\w-]+$/.test(part)) return { status: 200, json: method === "GET" ? {} : sent };
  if (/^\/listings\/[\w-]+\/\w+$/.test(part)) {
    if (method === "GET") return { status: 200, json: { images: [] } };
    if (method === "DELETE") return { status: 200, json: { deleted: [] } };
    return { status: 200, json: { image: { id: "1" } } };
  }
  if (part === "/tracks" && method === "GET") return { status: 200, json: { tracks: [] } };
  const track = /^\/tracks\/(\w+)$/.exec(part)?.[1];
  if (track) return { status: 200, json: method === "GET" ? { track, releases: [] } : sent };
  if (part === "/bundles" && method === "POST" && query.get("uploadType") === "resumable" && !query.has("upload_id")) {
    return { status: 200, location: `https://${PLAY_HOST}${path}?${query}&upload_id=1` };
  }
  if (part === "/bundles") return { status: 200, json: { versionCode: VERSION_CODE, sha1: "0", sha256: "0" } };
  return undefined;
}

/** A stand-in Play behind an HTTPS proxy on this machine, which also hands out the made-up service account's token. */
export async function startPlay(certificate: { key: string; cert: string }) {
  const requests: PlayRequest[] = [];
  const unknown: string[] = [];
  const edits: string[] = [];
  const play = createServer((request: IncomingMessage, response: ServerResponse) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => {
      const url = new URL(request.url ?? "/", `https://${PLAY_HOST}`);
      const call = { method: request.method ?? "GET", path: url.pathname, query: url.searchParams };
      requests.push(call);
      // Google's Java client gzips the bodies it sends.
      const raw = Buffer.concat(chunks);
      const body = (request.headers["content-encoding"] === "gzip" ? gunzipSync(raw) : raw).toString("utf8");
      const isJson = /json/.test(request.headers["content-type"] ?? "");
      let reply: ReturnType<typeof answer>;
      try {
        reply = answer(call, isJson ? body : "", edits);
      } catch (error) {
        unknown.push(`${call.method} ${call.path} (${error instanceof Error ? error.message : String(error)})`);
        reply = undefined;
      }
      if (!reply) {
        if (!unknown.some((line) => line.startsWith(`${call.method} ${call.path}`))) unknown.push(`${call.method} ${call.path}`);
        response.writeHead(404, { "Content-Type": "application/json" });
        return response.end(JSON.stringify({ error: { code: 404, message: "The stand-in Play does not know this call.", errors: [{ reason: "notFound" }] } }));
      }
      response.writeHead(reply.status, {
        ...(reply.json === undefined ? {} : { "Content-Type": "application/json" }),
        ...(reply.location ? { Location: reply.location } : {}),
      });
      response.end(reply.json === undefined ? undefined : JSON.stringify(reply.json));
    });
  });
  const proxy = createServer((request, response) => {
    if (request.method === "POST" && request.url === "/token") {
      request.resume();
      response.writeHead(200, { "Content-Type": "application/json" });
      return response.end(JSON.stringify({ access_token: "handover-token", expires_in: 3600, token_type: "Bearer" }));
    }
    response.writeHead(404).end();
  });
  // Play's host is answered here; Gradle's own downloads pass through unread, and no other Google API is reached.
  proxy.on("connect", (request: IncomingMessage, socket, head: Buffer) => {
    const [host = "", port = "443"] = (request.url ?? "").split(":");
    if (host === PLAY_HOST) {
      socket.write("HTTP/1.1 200 Connection Established\r\n\r\n");
      const tls = new TLSSocket(socket, { isServer: true, key: certificate.key, cert: certificate.cert });
      if (head.length > 0) tls.unshift(head);
      play.emit("connection", tls);
      return;
    }
    if (host.endsWith(".googleapis.com")) {
      socket.end("HTTP/1.1 403 Forbidden\r\n\r\n");
      return;
    }
    const upstream = connect(Number(port), host, () => {
      socket.write("HTTP/1.1 200 Connection Established\r\n\r\n");
      if (head.length > 0) upstream.write(head);
      upstream.pipe(socket);
      socket.pipe(upstream);
    });
    upstream.on("error", () => socket.destroy());
    socket.on("error", () => upstream.destroy());
  });
  await new Promise<void>((done) => proxy.listen(0, "127.0.0.1", done));
  return {
    port: (proxy.address() as AddressInfo).port,
    requests,
    unknown,
    edits,
    stop: () => new Promise<void>((done) => proxy.close(() => done())),
  };
}

/** A certificate for Play's host and a trust store that adds it to the JDK's, for the plugin. */
export function makeCertificate(work: string) {
  execFileSync("openssl", [
    "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1", "-subj", `/CN=${PLAY_HOST}`,
    "-addext", `subjectAltName=DNS:${PLAY_HOST}`, "-keyout", join(work, "play.key"), "-out", join(work, "play.pem"),
  ], { stdio: "pipe" });
  const javaHome = process.env.JAVA_HOME;
  if (!javaHome) throw new Error("JAVA_HOME names no JDK, whose trust store the plugin's must extend.");
  const trust = join(work, "trust.p12");
  copyFileSync(join(javaHome, "lib", "security", "cacerts"), trust);
  // The copy keeps the JDK's read-only mode, which keytool cannot write to.
  chmodSync(trust, 0o600);
  execFileSync(join(javaHome, "bin", "keytool"), [
    "-importcert", "-noprompt", "-alias", "handover-play", "-file", join(work, "play.pem"),
    "-keystore", trust, "-storepass", "changeit",
  ], { stdio: "pipe" });
  return {
    key: readFileSync(join(work, "play.key"), "utf8"),
    cert: readFileSync(join(work, "play.pem"), "utf8"),
    pem: join(work, "play.pem"),
    trust,
  };
}

/** A made-up service account whose token the stand-in on `port` hands out. */
export function makeAccount(port: number): string {
  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  return JSON.stringify({
    type: "service_account",
    project_id: "handover",
    private_key_id: "handover",
    private_key: privateKey.export({ type: "pkcs8", format: "pem" }),
    client_email: "handover@handover.iam.gserviceaccount.com",
    client_id: "1",
    token_uri: `http://127.0.0.1:${port}/token`,
  });
}

const commits = (requests: PlayRequest[]) => requests.filter((request) => request.path.endsWith(":commit"));

async function main() {
  const root = resolve(import.meta.dirname, "..");
  const work = mkdtempSync(join(process.env.RUNNER_TEMP ?? tmpdir(), "play-handover-"));
  const playFolder = join(root, "android", "app", "src", "main", "play");
  if (existsSync(playFolder)) throw new Error(`${playFolder} already exists; the check writes its own listing there.`);
  const failures: string[] = [];
  const certificate = makeCertificate(work);
  const play = await startPlay(certificate);
  const account = makeAccount(play.port);
  const proxy = `http://127.0.0.1:${play.port}`;
  // The stand-in answers on this process's event loop, so every child runs without blocking it.
  const run = (command: string, args: string[], options: { cwd: string; env: NodeJS.ProcessEnv }) =>
    new Promise<number | null>((done, fail) => {
      spawn(command, args, { ...options, stdio: "inherit" }).on("error", fail).on("close", done);
    });
  const gradle = async (task: string, ...extra: string[]) => {
    const status = await run("./gradlew", [
      "--no-daemon", "--stacktrace",
      `-Dhttps.proxyHost=127.0.0.1`, `-Dhttps.proxyPort=${play.port}`,
      `-Djavax.net.ssl.trustStore=${certificate.trust}`, "-Djavax.net.ssl.trustStorePassword=changeit",
      task, `-Pinfinitary.versionCode=${VERSION_CODE}`, "-Pinfinitary.versionName=0.0.0", ...extra,
    ], { cwd: join(root, "android"), env: { ...process.env, ANDROID_PUBLISHER_CREDENTIALS: account } });
    if (status !== 0) throw new Error(`./gradlew ${task} failed against the stand-in Play.`);
  };
  const commit = async (what: string) => {
    const status = await run(process.execPath, [join(root, "scripts", "android-release.ts"), "commit", what], {
      cwd: root,
      env: {
        ...process.env,
        ANDROID_PUBLISHER_CREDENTIALS: account,
        NODE_USE_ENV_PROXY: "1",
        HTTPS_PROXY: proxy,
        NO_PROXY: "127.0.0.1,localhost",
        NODE_EXTRA_CA_CERTS: certificate.pem,
      },
    });
    if (status !== 0) throw new Error(`android-release.ts commit ${what} failed against the stand-in Play.`);
  };
  const scenario = async (what: string, publish: () => Promise<void>, expected: (requests: PlayRequest[]) => string[]) => {
    const before = play.requests.length;
    const opened = play.edits.length;
    await publish();
    const byPlugin = play.requests.slice(before);
    const edit = play.edits.at(-1);
    // A new edit for each task also shows the command forgot the last one, which the plugin would otherwise reopen.
    if (play.edits.length !== opened + 1 || !edit) {
      failures.push(`${what}: the plugin opened ${play.edits.length - opened} new edits, not one.`);
      return;
    }
    if (commits(byPlugin).length > 0) failures.push(`${what}: the plugin committed its edit itself.`);
    failures.push(...expected(byPlugin).map((line) => `${what}: ${line}`));
    await commit(what);
    const sent = commits(play.requests.slice(before + byPlugin.length));
    const wanted = `${API}/edits/${edit}:commit`;
    if (sent.length !== 1 || sent[0]!.path !== wanted || sent[0]!.query.get("changesInReviewBehavior") !== IN_REVIEW_BEHAVIOR) {
      failures.push(`${what}: the command sent ${sent.map((request) => `${request.path}?${request.query}`).join(", ") || "no commit"}, not one commit of ${wanted} with changesInReviewBehavior=${IN_REVIEW_BEHAVIOR}.`);
      return;
    }
    console.log(`${what}: the plugin left edit ${edit} open and the command committed it with ${IN_REVIEW_BEHAVIOR}.`);
  };
  try {
    const listing = join(playFolder, "listings", "en-US");
    mkdirSync(listing, { recursive: true });
    writeFileSync(join(listing, "title.txt"), "Infinitary\n");
    writeFileSync(join(listing, "short-description.txt"), "The handover check's listing.\n");
    writeFileSync(join(listing, "full-description.txt"), "The handover check's listing, sent only to a stand-in for Play.\n");
    await scenario("listing", () => gradle(":app:publishListing"), (requests) =>
      requests.some((request) => request.method !== "GET" && request.path === `${API}/edits/${play.edits.at(-1)}/listings/en-US`)
        ? [] : ["the plugin sent no en-US listing."]);
    // The upload job has no listing folder.
    rmSync(playFolder, { recursive: true, force: true });
    const bundles = join(work, "bundle");
    mkdirSync(bundles);
    writeFileSync(join(bundles, "app-release.aab"), "a stand-in bundle");
    await scenario("upload", () => gradle(":app:publishReleaseBundle", "--artifact-dir", bundles), (requests) => {
      const edit = play.edits.at(-1);
      return [
        ...(requests.some((request) => request.path === `/upload${API}/edits/${edit}/bundles`) ? [] : ["the plugin uploaded no bundle."]),
        ...(requests.some((request) => request.method !== "GET" && request.path === `${API}/edits/${edit}/tracks/internal`)
          ? [] : ["the plugin put nothing on the internal track."]),
      ];
    });
  } finally {
    rmSync(playFolder, { recursive: true, force: true });
    await play.stop();
    rmSync(work, { recursive: true, force: true });
  }
  if (play.unknown.length > 0) failures.push(`The stand-in Play does not know ${[...new Set(play.unknown)].join(", ")}.`);
  if (failures.length > 0) throw new Error(failures.join("\n"));
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : "The Play handover check failed.");
    process.exitCode = 1;
  });
}
