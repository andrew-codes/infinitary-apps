/**
 * The Android app's Google Play releases (part android-release of INF-10335's approved plan;
 * docs/android.md, "Releases on Google Play"). android-release.yml runs each command:
 *
 *   resolve        the request's version, version code, source commit and mode
 *   check-bundle   the signed bundle's own facts, before Play sees it
 *   check-listing  the listing under packaging/play-store/ against Play's limits
 *   internal       Play's internal track holds the uploaded build
 *   commit         Play commits the edit Gradle Play Publisher left open (the upload or the listing)
 *   move           a build already on the internal track goes to the closed test or production
 *   tag            the source of a build Play confirmed is tagged android-v<version>
 *
 * Gradle Play Publisher uploads the bundle and the listing into an edit it leaves open; this script
 * commits that edit, reads and moves through the Android Publisher API with the service account in ANDROID_PUBLISHER_CREDENTIALS. Plain Node
 * type stripping, no install.
 */
import { execFileSync } from "node:child_process";
import { createSign } from "node:crypto";
import { appendFileSync, existsSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

import { releaseVersion, tagRelease } from "./phone-release.ts";

export const ANDROID_PACKAGE = "com.getinfinitary.app";
type Environment = Record<string, string | undefined>;

/** What a request asks: a new build to the internal track, one built for a first upload by hand, or a move. */
export type Mode = "upload" | "hand" | "closed" | "production";

/** Play's track for each move: the closed test is Play's default closed track, `alpha`. */
export const MOVE_TRACKS = { closed: "alpha", production: "production" } as const;

/** Play refuses a version code above this (developer.android.com, "Version your app"). */
const LARGEST_VERSION_CODE = 2_100_000_000;

export function resolveRequest(env: Environment) {
  if (env.GITHUB_EVENT_NAME !== "workflow_dispatch" || env.GITHUB_REF !== "refs/heads/main") {
    throw new Error("Android releases and moves must be requested from main.");
  }
  const source = env.GITHUB_SHA ?? "";
  if (!/^[a-f0-9]{40}$/.test(source)) throw new Error("Missing exact source commit.");
  const version = releaseVersion(env.ANDROID_VERSION ?? "");
  const move = env.MOVE ?? "none";
  if (move === "none") {
    // A rerun would upload the same version code again after an upload whose outcome is unknown.
    // The bundle job runs this again itself, because rerunning failed jobs keeps resolve's outputs.
    if (env.GITHUB_RUN_ATTEMPT !== "1") {
      throw new Error("An Android release cannot be rerun. Start a new request; Play keeps whatever the earlier one uploaded.");
    }
    const run = env.GITHUB_RUN_NUMBER ?? "";
    if (!/^[1-9]\d*$/.test(run) || Number(run) > LARGEST_VERSION_CODE) throw new Error("Missing valid workflow run number.");
    if (env.BUILD) throw new Error("A build number names a build to move; leave it empty to upload a new build.");
    return { version, version_code: run, source_commit: source, mode: (env.HAND_UPLOAD === "true" ? "hand" : "upload") as Mode };
  }
  if (move !== "closed" && move !== "production") throw new Error("Move to closed or production, or choose none to upload.");
  if (env.HAND_UPLOAD === "true") throw new Error("A move sends a build Play already holds; it uploads nothing by hand.");
  const build = env.BUILD ?? "";
  if (!/^[1-9]\d*$/.test(build) || Number(build) > LARGEST_VERSION_CODE) {
    throw new Error("Name the version code of the internal-track build to move, the run number of its upload.");
  }
  return { version, version_code: build, source_commit: source, mode: move as Mode };
}

/**
 * What keeps a bundle from going to Play, from its entries (`unzip -Z1`) and jarsigner's verdict.
 * The paths are where AGP writes R8's mapping and the merged Baseline Profile in a bundle.
 */
export function bundleFindings(entries: readonly string[], jarsigner: string): string[] {
  const findings: string[] = [];
  if (!/^jar verified\.$/m.test(jarsigner) || /jar is unsigned/.test(jarsigner)) {
    findings.push("The bundle is not signed with an upload key that jarsigner verifies.");
  }
  if (!entries.includes("BUNDLE-METADATA/com.android.tools.build.profiles/baseline.prof")) {
    findings.push("The bundle carries no Baseline Profile.");
  }
  // AGP writes this mapping whether or not R8 minifies, so it proves only that Play can read crash reports.
  if (!entries.includes("BUNDLE-METADATA/com.android.tools.build.obfuscation/proguard.map")) {
    findings.push("The bundle carries no R8 mapping, which Play needs to read its crash reports.");
  }
  if (!entries.includes("base/manifest/AndroidManifest.xml")) findings.push("The bundle has no base module.");
  return findings;
}

function checkBundle(path: string): string {
  const entries = execFileSync("unzip", ["-Z1", path], { encoding: "utf8" }).split("\n").filter(Boolean);
  let jarsigner: string;
  try {
    jarsigner = execFileSync("jarsigner", ["-verify", path], { encoding: "utf8" });
  } catch (error) {
    jarsigner = String((error as { stdout?: string }).stdout ?? "");
  }
  const findings = bundleFindings(entries, jarsigner);
  if (findings.length > 0) throw new Error(findings.join(" "));
  return `The bundle is signed and carries its R8 mapping and Baseline Profile (${entries.length} entries).`;
}

/** Play's listing limits (support.google.com/googleplay/android-developer/answer/9859152). */
export const LISTING_LIMITS = { "title.txt": 30, "short-description.txt": 80, "full-description.txt": 4000 } as const;

/** Play folder, Android locale and catalog tag (packaging/play-store/README.md). */
export const LISTING_LANGUAGES = [
  ["en-US", "en-US", "en"], ["ar", "ar", "ar"], ["cs-CZ", "cs-CZ", "cs"], ["de-DE", "de-DE", "de"],
  ["es-ES", "es-ES", "es"], ["fr-FR", "fr-FR", "fr"], ["ja-JP", "ja-JP", "ja"],
  ["ko-KR", "ko-KR", "ko"], ["pl-PL", "pl-PL", "pl"], ["pt-BR", "pt-BR", "pt-BR"],
  ["ru-RU", "ru-RU", "ru"], ["vi", "vi", "vi"], ["zh-CN", "zh-Hans-CN", "zh-Hans"],
  ["zh-TW", "zh-Hant-TW", "zh-Hant"],
] as const;
export const LISTING_LOCALES = LISTING_LANGUAGES.map(([locale]) => locale);

const PNG = "\x89PNG\r\n\x1a\n";

/** A PNG's width, height and whether it keeps an alpha channel, from its IHDR chunk. */
export function pngFacts(bytes: Buffer): { width: number; height: number; alpha: boolean } {
  if (bytes.subarray(0, 8).toString("latin1") !== PNG || bytes.subarray(12, 16).toString("latin1") !== "IHDR") {
    throw new Error("Not a PNG.");
  }
  const colorType = bytes[25];
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20), alpha: colorType === 4 || colorType === 6 };
}

export const PLAY_SCREENSHOTS = {
  "phone-screenshots": 8,
  "foldable-screenshots": 3,
  "ten-inch-screenshots": 4,
} as const;

const FOLD_ASPECTS = [[1, 1], [4, 3], [10, 16]] as const;

function pictures(listings: string, locale: string, folder: string): string[] {
  const path = join(listings, locale, "graphics", folder);
  return existsSync(path) ? readdirSync(path).filter((name) => name.endsWith(".png")).map((name) => join(path, name)) : [];
}

function screenshotFacts(path: string, folder: keyof typeof PLAY_SCREENSHOTS) {
  const size = statSync(path).size;
  if (size > 8_000_000) throw new Error("a screenshot must be at most 8 MB");
  const facts = pngFacts(readFileSync(path));
  const [short, long] = [Math.min(facts.width, facts.height), Math.max(facts.width, facts.height)];
  if (facts.alpha || short < 960 || long > 3840 || (folder !== "foldable-screenshots" && long * 10 > short * 23)) {
    throw new Error(`${facts.width} by ${facts.height}${facts.alpha ? " with alpha" : ""}; use sides of 960 to 3,840 pixels without alpha and a supported aspect ratio`);
  }
  return facts;
}

function screenshotFindings(listings: string, locale: string, required: boolean): string[] {
  const findings: string[] = [];
  for (const [folder, count] of Object.entries(PLAY_SCREENSHOTS) as [keyof typeof PLAY_SCREENSHOTS, number][]) {
    const paths = pictures(listings, locale, folder);
    if (required && paths.length !== count) findings.push(`${locale} has ${paths.length} ${folder}; the listing needs ${count}.`);
    const ratios = new Set<string>();
    for (const path of paths) {
      try {
        const { width, height } = screenshotFacts(path, folder);
        if (folder === "foldable-screenshots") {
          const aspect = FOLD_ASPECTS.find(([w, h]) => width * h === height * w);
          if (!aspect) throw new Error(`${width} by ${height}; use 1:1, 4:3 landscape or 10:16 portrait`);
          ratios.add(aspect.join(":"));
        }
      } catch (error) {
        findings.push(`${path}: ${(error as Error).message}.`);
      }
    }
    if (required && folder === "foldable-screenshots" && paths.length === count && ratios.size !== FOLD_ASPECTS.length) {
      findings.push(`${locale} needs a 1:1 inner, 4:3 inner landscape and 10:16 outer portrait foldable screenshot.`);
    }
  }
  return findings;
}

export function listingFindings(root: string, { forMove }: { forMove: boolean }): string[] {
  const findings: string[] = [];
  const listings = join(root, "listings");
  for (const locale of LISTING_LOCALES) {
    for (const [file, limit] of Object.entries(LISTING_LIMITS)) {
      const path = join(listings, locale, file);
      if (!existsSync(path)) {
        findings.push(`${locale} has no ${file}.`);
        continue;
      }
      const words = readFileSync(path, "utf8").trim();
      // Play limits characters, not UTF-8 bytes.
      const length = [...words].length;
      if (length === 0 || length > limit) findings.push(`${locale}'s ${file} has ${length} characters; Play takes 1 to ${limit}.`);
    }
  }
  const picture = (folder: string) => pictures(listings, "en-US", folder);
  const [icon] = picture("icon");
  if (!icon) findings.push("The listing has no icon.");
  else {
    const facts = pngFacts(readFileSync(icon));
    if (facts.width !== 512 || facts.height !== 512) findings.push(`The icon is ${facts.width} by ${facts.height}; Play takes 512 by 512.`);
  }
  const [feature] = picture("feature-graphic");
  if (!feature) findings.push("The listing has no feature graphic.");
  else {
    const facts = pngFacts(readFileSync(feature));
    if (facts.width !== 1024 || facts.height !== 500 || facts.alpha) {
      findings.push(`The feature graphic is ${facts.width} by ${facts.height}${facts.alpha ? " with alpha" : ""}; Play takes 1024 by 500 without alpha.`);
    }
  }
  for (const locale of LISTING_LOCALES) findings.push(...screenshotFindings(listings, locale, forMove));
  return findings;
}

type ServiceAccount = { client_email: string; private_key: string; token_uri?: string };

/** A short-lived Android Publisher token for the service account, by Google's signed-assertion grant. */
export async function playToken(credentials: string, request: typeof fetch = fetch, now = Date.now): Promise<string> {
  let account: ServiceAccount;
  try {
    account = JSON.parse(credentials) as ServiceAccount;
  } catch {
    throw new Error("ANDROID_PUBLISHER_CREDENTIALS is not a service account's JSON key.");
  }
  if (!account.client_email || !account.private_key) throw new Error("ANDROID_PUBLISHER_CREDENTIALS is not a service account's JSON key.");
  const audience = account.token_uri ?? "https://oauth2.googleapis.com/token";
  const issued = Math.floor(now() / 1000);
  const part = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const unsigned = `${part({ alg: "RS256", typ: "JWT" })}.${part({
    iss: account.client_email,
    scope: "https://www.googleapis.com/auth/androidpublisher",
    aud: audience,
    iat: issued,
    exp: issued + 600,
  })}`;
  const signature = createSign("RSA-SHA256").update(unsigned).sign(account.private_key).toString("base64url");
  const response = await request(audience, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: `${unsigned}.${signature}` }),
    signal: AbortSignal.timeout(30_000),
  });
  const answer = (await response.json().catch(() => null)) as { access_token?: string } | null;
  if (!response.ok || !answer?.access_token) throw new Error(`Google refused the service account's token request with HTTP ${response.status}.`);
  return answer.access_token;
}

export type PlayCall = (method: string, path: string, body?: unknown) => Promise<unknown>;

/** Play's refusal of one call, with its HTTP status and the reason Play gave. */
export class PlayRefusal extends Error {
  readonly status: number;
  readonly reason: string;
  constructor(status: number, reason: string, what: string) {
    super(`Play answered HTTP ${status} to ${what}${reason ? `: ${reason}` : ""}.`);
    this.status = status;
    this.reason = reason;
  }
}

/** Calls under one app's Android Publisher API; Play's answer about what was asked fails the call. */
export function playCaller(token: string, request: typeof fetch = fetch): PlayCall {
  return async (method, path, body) => {
    const response = await request(`https://androidpublisher.googleapis.com/androidpublisher/v3/applications/${ANDROID_PACKAGE}${path}`, {
      method,
      headers: { Authorization: `Bearer ${token}`, ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(60_000),
    });
    const text = await response.text();
    if (!response.ok) {
      const reason = (() => {
        try {
          return (JSON.parse(text) as { error?: { message?: string } }).error?.message ?? "";
        } catch {
          return "";
        }
      })();
      throw new PlayRefusal(response.status, reason, `${method} ${path}`);
    }
    return text ? JSON.parse(text) : null;
  };
}

type Release = { name?: string; versionCodes?: string[]; status?: string };
type Track = { track?: string; releases?: Release[] };

/** Reads one track inside a throwaway edit, which is deleted again: a read never commits. */
async function readTrack(call: PlayCall, track: string): Promise<Track> {
  const edit = (await call("POST", "/edits", {})) as { id: string };
  try {
    return (await call("GET", `/edits/${edit.id}/tracks/${track}`)) as Track;
  } finally {
    await call("DELETE", `/edits/${edit.id}`);
  }
}

function holds(track: Track, versionCode: string): Release | undefined {
  return track.releases?.find((release) => release.versionCodes?.includes(versionCode));
}

/** Play's internal track holds the build in a release that reached testers (status completed). */
export async function confirmInternal(call: PlayCall, versionCode: string): Promise<string> {
  const release = holds(await readTrack(call, "internal"), versionCode);
  if (!release) throw new Error(`Play's internal track holds no release with version code ${versionCode}.`);
  if (release.status !== "completed") throw new Error(`Play's internal release of version code ${versionCode} is ${release.status ?? "without a status"}, not completed.`);
  return `Play's internal track holds version code ${versionCode} (${release.name ?? "unnamed"}), completed.`;
}

/**
 * Every commit asks Play to refuse it while Google reviews earlier changes: without this, Play cancels that review
 * and sends everything for review again (edits.commit, changesInReviewBehavior). The refusal leaves the review running.
 */
export const IN_REVIEW_BEHAVIOR = "ERROR_IF_IN_REVIEW";

/**
 * Where Gradle Play Publisher keeps the id of the edit it opened, from the repository root. android/app/build.gradle.kts
 * sets play.commit false, so the plugin leaves that edit open here and `commit` commits it: the plugin's own commit
 * cannot name changesInReviewBehavior (it sets only changesNotSentForReview, up to its 4.1.2).
 */
export const PUBLISHER_EDIT_FILE = `android/app/build/gpp/${ANDROID_PACKAGE}.txt`;

/**
 * Commits an open edit with IN_REVIEW_BEHAVIOR; a refused commit deletes the edit, so Play keeps nothing of it.
 * `what` names the edit's change for the refusal's message.
 */
export async function commitEdit(call: PlayCall, editId: string, what: string): Promise<void> {
  const commit = `/edits/${editId}:commit?changesInReviewBehavior=${IN_REVIEW_BEHAVIOR}`;
  try {
    try {
      await call("POST", commit);
    } catch (error) {
      // Gradle Play Publisher's rule, kept from before its commit moved here: Play refuses to send some changes for
      // review by itself and names this parameter, which leaves them for Send for review in Play Console.
      if (!(error instanceof PlayRefusal && error.status === 400 && error.reason.includes("changesNotSentForReview"))) throw error;
      await call("POST", `${commit}&changesNotSentForReview=true`);
    }
  } catch (error) {
    await call("DELETE", `/edits/${editId}`).catch(() => undefined);
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(
      `Play did not commit ${what}, and kept nothing of it. ${reason} The commit never cancels a review Google is running (${IN_REVIEW_BEHAVIOR}): if Google is reviewing earlier changes, start a new request once it decides.`,
    );
  }
}

/** The id of the edit Gradle Play Publisher left open, from its edit file. */
export function openEdit(file: string): string {
  const id = existsSync(file) ? readFileSync(file, "utf8").trim() : "";
  if (!/^[\w-]+$/.test(id)) {
    throw new Error(`Gradle Play Publisher left no open edit in ${file}, so nothing was committed; android/app/build.gradle.kts must set play.commit to false.`);
  }
  return id;
}

/**
 * Sends a build the internal track holds to the closed test or production, in one committed edit
 * that replaces the target track's releases with this one. Only a build testers already had moves.
 */
export async function moveBuild(call: PlayCall, mode: "closed" | "production", versionCode: string, version: string): Promise<string> {
  const target = MOVE_TRACKS[mode];
  const edit = (await call("POST", "/edits", {})) as { id: string };
  try {
    const internal = (await call("GET", `/edits/${edit.id}/tracks/internal`)) as Track;
    if (holds(internal, versionCode)?.status !== "completed") {
      throw new Error(`Play's internal track holds no completed release with version code ${versionCode}; only a build testers already had moves.`);
    }
    await call("PUT", `/edits/${edit.id}/tracks/${target}`, {
      track: target,
      releases: [{ name: version, versionCodes: [versionCode], status: "completed" }],
    });
  } catch (error) {
    await call("DELETE", `/edits/${edit.id}`).catch(() => undefined);
    throw error;
  }
  await commitEdit(call, edit.id, `the move of version code ${versionCode} to the ${target} track`);
  return `Play's ${target} track now offers version code ${versionCode} (${version}); Play reviews it before people get it.`;
}

async function main() {
  const env = process.env;
  const command = process.argv[2];
  const say = (line: string) => {
    console.log(line);
    if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, `${line}\n`);
  };
  if (command === "resolve") {
    const lines = Object.entries(resolveRequest(env)).map(([key, value]) => `${key}=${value}`).join("\n") + "\n";
    if (env.GITHUB_OUTPUT) appendFileSync(env.GITHUB_OUTPUT, lines); else process.stdout.write(lines);
    return;
  }
  if (command === "check-bundle") return say(checkBundle(resolve(process.argv[3] ?? "")));
  if (command === "check-listing") {
    const findings = listingFindings(resolve(process.argv[3] ?? "packaging/play-store"), { forMove: process.argv[4] === "--move" });
    if (findings.length > 0) throw new Error(findings.join("\n"));
    return say("The listing has every language within Play's limits and its pictures at Play's sizes.");
  }
  if (command === "tag") {
    // tagRelease reads PHONE_VERSION; the Android tags keep their own prefix.
    return say(await tagRelease({ ...env, PHONE_VERSION: env.ANDROID_VERSION }, fetch, "android-v"));
  }
  if (command === "commit") {
    const what = { upload: "the upload", listing: "the listing" }[process.argv[3] ?? ""];
    if (!what) throw new Error("Commit the upload or the listing.");
    const file = resolve(PUBLISHER_EDIT_FILE);
    const id = openEdit(file);
    try {
      await commitEdit(playCaller(await playToken(env.ANDROID_PUBLISHER_CREDENTIALS ?? "")), id, what);
    } finally {
      // The plugin reopens an edit its folder still names, so a later publish task opens a new one only without it.
      rmSync(dirname(file), { recursive: true, force: true });
    }
    return say(`Play committed ${what} in edit ${id}.`);
  }
  const versionCode = env.VERSION_CODE ?? "";
  if (!/^[1-9]\d*$/.test(versionCode)) throw new Error("Missing VERSION_CODE.");
  const call = playCaller(await playToken(env.ANDROID_PUBLISHER_CREDENTIALS ?? ""));
  if (command === "internal") {
    say(await confirmInternal(call, versionCode));
    // Play offers no API for the pre-launch report, so the summary says where it is read.
    return say(`Play's pre-launch report for version code ${versionCode} is in Play Console, Test and release, Pre-launch report; it appears within about an hour of the upload.`);
  }
  if (command === "move") {
    const mode = env.MODE;
    if (mode !== "closed" && mode !== "production") throw new Error("Set MODE to closed or production.");
    return say(await moveBuild(call, mode, versionCode, releaseVersion(env.ANDROID_VERSION ?? "")));
  }
  throw new Error("Use resolve, check-bundle, check-listing, commit, internal, move or tag.");
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : "The Android release failed.");
    process.exitCode = 1;
  });
}
