/**
 * The release order between the phone and the desktop app (INF-1649; docs/alpha.md,
 * "The phone goes first"). The captain's words: "alpha desktop builds wait for phone
 * build is on testflight. stable desktop releases wait for phone builds are live in
 * app store (which we haven't done yet, so enforce this only once the first ios app
 * release is live in app store)".
 *
 * A desktop release waits for a phone build that keeps changing things on it: one
 * whose contract the release's view floor reaches (`contractAccess` with a view,
 * src/shared/contractFeatures.ts). An alpha waits for such a build on TestFlight, as Apple
 * confirmed it to ios-release.yml's availability job; a stable waits for such a
 * build live in the App Store, and waits for nothing until Apple shows a version
 * of Infinitary was ever released there. Once one was, a stable always waits,
 * also while no version is live (INF-1649 review R7, the captain's "Once the app
 * has been released, stable releases always need a compatible live phone version"). A major that kept views leaves the TestFlight build
 * already there enough; a major that broke views makes the phone build go first.
 *
 * The Android app goes first the same way (part android-release of the approved
 * Android plan; docs/android.md, "Releases on Google Play"). An alpha waits for
 * such a build that an android-release.yml run confirmed on Play's internal track,
 * once any build ever reached it. A stable waits until every build Play has
 * published on its production track is such a build, whatever moved it there:
 * the workflow's move, or Play Console, where a move leaves alone the AI labels
 * set on the listing's pictures, which the Android Publisher API has no field for.
 * Each build's contract is its upload run's commit, the version code being that
 * run's number.
 *
 * release.yml's phone job runs it from the workflow's own commit, in a clone with
 * main and the release's source commit, and reads each contract from git. Play's
 * service account lives only in the main-only android-release environment, so the
 * release's Play job reads the production track (`play`) and hands the phone job
 * the releases Play listed in PLAY_PRODUCTION (`handPlayReleases`); the phone job
 * holds no Play credential. Plain Node type stripping, no install.
 *
 *   CHANNEL=alpha|stable SOURCE_COMMIT=<sha> GH_TOKEN=... GITHUB_REPOSITORY=owner/name
 *   [DRY_RUN=true] [APP_STORE_CONNECT_*] [PLAY_PRODUCTION=<the Play job's output>] node scripts/phone-order.ts
 *   ANDROID_PUBLISHER_CREDENTIALS=<service account JSON> node scripts/phone-order.ts play
 *
 * A rehearsal says what a live release would wait for, and never fails on it.
 */
import { appendFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { ANDROID_PACKAGE, playToken } from "./android-release.ts";
import { legacyJobName, splitLevel } from "./ci-job-names.mjs";
import { versionSourceAt } from "./phone-contract-flag.ts";
import { type PhoneReleaseArchive, readPhoneReleaseArchive } from "./phone-release-archive.ts";
import { type AppleRead, appleReader, findPhoneApp } from "./phone-release.ts";

/** What one commit's contract says: its major, and its view floor (absent before INF-1649). */
export type Contract = { major: number; floor: number | null };

/** Reads a commit's version file (`versionSourceAt`): `PROTOCOL_VERSION`'s major and `VIEW_FLOOR`. */
export function contractOf(versionSource: string): Contract {
  const version = /export const PROTOCOL_VERSION = "(\d+)\.\d+\.\d+";/.exec(versionSource);
  if (!version) throw new Error("This commit's contract version file names no PROTOCOL_VERSION.");
  const floor = /export const VIEW_FLOOR = (\d+);/.exec(versionSource);
  return { major: Number(version[1]), floor: floor ? Number(floor[1]) : null };
}

/**
 * Whether a phone built on one contract changes things on a desktop app built on
 * another: the version rule for a view, as `contractAccess` applies it
 * (src/shared/contractFeatures.ts; tests/phone-order.test.ts holds the two together). The
 * desktop decides: one built before the floor answers any other major only its
 * reads, whatever the phone's hello says.
 */
export function phoneChanges(phone: Contract, desktop: Contract): boolean {
  if (phone.major === desktop.major) return true;
  if (desktop.floor === null) return false;
  if (phone.major < desktop.major) return phone.major >= desktop.floor;
  return phone.floor !== null && phone.floor <= desktop.major;
}

export type Run = {
  id: number;
  run_number: number;
  head_sha: string;
  display_title: string;
  status: string;
  conclusion: string | null;
};
type Job = { name: string; status: string; conclusion: string | null };

/** A phone build: its build number, as Apple shows it, and the commit it was built from. */
export type PhoneBuild = { build: string; source: string };

/**
 * The phone builds Apple confirmed on TestFlight, newest first, from
 * ios-release.yml's runs: a release run whose availability job passed, or a
 * status check of an earlier run's build (`check build <run>.<attempt>`) that
 * passed. The build number is the release run's number and attempt
 * (scripts/release-phone.sh), so the build's commit is that run's. A build
 * Apple once confirmed stays one: the captain's "A past success is enough"
 * (INF-1649 review R2), so nothing asks Apple whether it is still there.
 * The run's own state is not read: its external testing job still runs after
 * availability passed, for ten minutes or more while Apple prepares the build
 * (INF-1784), and an alpha dispatched then must find the build.
 */
export async function testFlightBuilds(
  runs: readonly Run[],
  jobsOf: (run: Run) => Promise<readonly Job[]>,
  offset = 0,
): Promise<PhoneBuild[]> {
  const builds: PhoneBuild[] = [];
  for (const run of runs) {
    const jobs = await jobsOf(run);
    if (!jobs.some((job) => legacyJobName(job.name) === "availability" && job.conclusion === "success")) continue;
    const checked = /check build (\d+)\.(\d+)$/.exec(run.display_title);
    if (!checked) {
      builds.push({ build: `${run.run_number + offset}.1`, source: run.head_sha });
      continue;
    }
    const built = runs.find((candidate) => releaseRun(candidate) && String(candidate.run_number + offset) === checked[1]);
    if (built) builds.push({ build: `${checked[1]}.${checked[2]}`, source: built.head_sha });
  }
  return builds;
}

/** The android-release.yml job that phoneOrder reads, by its purpose (docs/testing.md, "CI job names"). */
export const PLAY_INTERNAL_JOB = "Confirm the build on Play's internal track";

const passed = (jobs: readonly Job[], purpose: string) =>
  jobs.some((job) => splitLevel(job.name)?.purpose === purpose && job.conclusion === "success");

/**
 * The Android builds android-release.yml confirmed on Play's internal track,
 * newest first: an upload run whose internal job passed. A build's version code
 * is its upload run's number (scripts/android-release.ts), and its commit that
 * run's. As on TestFlight, a build once confirmed stays one.
 */
export async function playInternalBuilds(
  runs: readonly Run[],
  jobsOf: (run: Run) => Promise<readonly Job[]>,
): Promise<PhoneBuild[]> {
  const builds: PhoneBuild[] = [];
  for (const run of runs) {
    if (/ — move build \d+ to \w+$/.test(run.display_title)) continue;
    if (passed(await jobsOf(run), PLAY_INTERNAL_JOB)) builds.push({ build: String(run.run_number), source: run.head_sha });
  }
  return builds;
}

/**
 * One release Play's production track lists, as the Android Publisher API's
 * applications.tracks.releases.list answers it: its name, the version codes of
 * its builds and its place in Play's review and rollout.
 */
export type PlayRelease = {
  releaseName?: string;
  track?: string;
  activeArtifacts?: { versionCode?: number }[];
  releaseLifecycleState?: string;
};

/**
 * Play's state of a release people get from it: "Available to users on the
 * track. This includes fully- or partially-rolled out releases and any halted
 * release that can be resumed" (applications.tracks.releases). A draft, one not
 * sent for review, one in review, one approved but not yet published and one
 * Play rejected reach nobody.
 */
export const PLAY_PUBLISHED = "RELEASE_LIFECYCLE_STATE_PUBLISHED";

/**
 * The Android builds Play has published on its production track, highest
 * version code first, each with the commit of the upload run its version code
 * names, or null when no upload run is listed. A staged rollout publishes the
 * new build beside the one it replaces, and both reach phones, so every
 * published build counts, as the App Store's live build does for the iPhone.
 */
export function playLiveBuilds(
  releases: readonly PlayRelease[],
  runs: readonly Run[],
): { build: string; source: string | null }[] {
  const codes = new Set<number>();
  for (const release of releases) {
    if (release.releaseLifecycleState !== PLAY_PUBLISHED) continue;
    for (const artifact of release.activeArtifacts ?? [])
      if (Number.isInteger(artifact.versionCode)) codes.add(artifact.versionCode as number);
  }
  return [...codes].sort((a, b) => b - a).map((code) => {
    const upload = runs.find((run) => run.run_number === code && !/ — move build /.test(run.display_title));
    return { build: String(code), source: upload?.head_sha ?? null };
  });
}

/** A status check proves availability, but the original release run owns its source. */
function releaseRun(run: Run): boolean {
  return !/check build \d+\.\d+$/.test(run.display_title);
}

/** Apple's states of a version that was released: live, replaced by a newer one, or removed from sale. */
const RELEASED_STATES = new Set([
  "READY_FOR_SALE",
  "READY_FOR_DISTRIBUTION",
  "REPLACED_WITH_NEW_VERSION",
  "REMOVED_FROM_SALE",
  "DEVELOPER_REMOVED_FROM_SALE",
]);

/**
 * What the App Store shows of Infinitary: whether any version was ever released
 * there, and the phone build live now, or null while none is. Apple's version
 * states: READY_FOR_SALE (appStoreState) and READY_FOR_DISTRIBUTION
 * (appVersionState) are live; a replaced or removed version was released.
 */
export async function storeRelease(
  read: AppleRead,
  app: string,
): Promise<{ released: boolean; live: string | null }> {
  const answer = await read(
    `/v1/apps/${app}/appStoreVersions?filter[platform]=IOS&include=build&limit=200`,
  );
  if (answer.links?.next) throw new Error("Apple's App Store version listing is incomplete.");
  const live = answer.data.find(
    (version) =>
      version.attributes?.appStoreState === "READY_FOR_SALE" ||
      version.attributes?.appVersionState === "READY_FOR_DISTRIBUTION",
  );
  const released = answer.data.some(
    (version) =>
      RELEASED_STATES.has(String(version.attributes?.appStoreState ?? "")) ||
      RELEASED_STATES.has(String(version.attributes?.appVersionState ?? "")),
  );
  if (!live) return { released, live: null };
  const buildId = live.relationships?.build?.data?.id;
  const build = answer.included?.find((part) => part.type === "builds" && part.id === buildId);
  const number = build?.attributes?.version;
  if (typeof number !== "string")
    throw new Error("Apple lists a live App Store version without its build.");
  return { released: true, live: number };
}

function contractAt(commit: string): Contract {
  return contractOf(versionSourceAt(commit, process.cwd()) ?? "");
}

/** How a read waits out GitHub or Play not answering: the pause between tries, and how long one read waits. */
export type Patience = { pauseMs: number; patienceMs: number };

/**
 * The release's keyless downloads' patience (scripts/fetch-without-credential.sh):
 * 30 seconds between tries, for up to 30 minutes a read, since GitHub has answered
 * server errors for over twenty minutes during its own incidents (INF-3224).
 * Play's production track is read with the same patience.
 */
export const GITHUB_PATIENCE: Patience = { pauseMs: 30_000, patienceMs: 30 * 60_000 };

/** A server error, a timeout or a request to slow down: none of them is an answer about what was read. */
const notAnswering = (status: number) => status >= 500 || status === 408 || status === 429;

/** An answer about what was read, which no waiting changes. */
class Refusal extends Error {}

function answerOf<T>(service: string, text: string, path: string): T {
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new Refusal(`${service}'s answer for ${path} is not JSON.`);
  }
}

type Waiting = {
  request?: typeof fetch;
  patience?: Patience;
  pause?: (ms: number) => Promise<void>;
  now?: () => number;
  log?: (line: string) => void;
};

/**
 * One read of a service's API. Only an answer about what was read fails it: a
 * refusal, such as a 401 or a 404, fails at once, and so does an answer that is
 * not JSON. A server error (HTTP 5xx, 408 or 429) or a lost connection says
 * nothing about the phone builds: GitHub answered one 502 to an old phone run's
 * job list and an alpha failed, though a build that fit was on TestFlight. Those
 * are tried again, each wait named in the log, until the read's patience runs
 * out; each job's time limit leaves room for it (release.yml's phone and Play jobs).
 * An answer with no content (HTTP 204) reads as noContent, for a service that
 * answers an empty list that way; without one it is not JSON.
 */
async function readPatiently<T>(
  service: string,
  url: string,
  path: string,
  headers: Record<string, string>,
  noContent: T | undefined,
  {
    request = fetch,
    patience = GITHUB_PATIENCE,
    pause = (ms: number) => new Promise<void>((done) => setTimeout(done, ms)),
    now = Date.now,
    log = (line: string) => console.log(line),
  }: Waiting,
): Promise<T> {
  const started = now();
  for (;;) {
    let gave: string;
    try {
      const response = await request(url, { headers });
      const text = await response.text();
      if (response.ok) return response.status === 204 && noContent !== undefined ? noContent : answerOf<T>(service, text, path);
      if (!notAnswering(response.status)) throw new Refusal(`${service} answered ${response.status} for ${path}.`);
      gave = `HTTP ${response.status}`;
    } catch (error) {
      if (error instanceof Refusal) throw error;
      gave = `no answer (${error instanceof Error ? error.message : String(error)})`;
    }
    const elapsed = now() - started;
    const waited = Math.round(elapsed / 1000);
    if (elapsed >= patience.patienceMs)
      throw new Error(`${service} still gave ${gave} for ${path} after ${waited}s of waiting; it is not answering, so the phone builds are unread.`);
    log(`${service} gave ${gave} for ${path} after ${waited}s; it is not answering, so the read is tried again in ${patience.pauseMs / 1000}s.`);
    await pause(patience.pauseMs);
  }
}

/** One read of GitHub's API, waiting out GitHub not answering (readPatiently). */
export function readGitHub<T>(path: string, token: string, waiting: Waiting = {}): Promise<T> {
  return readPatiently<T>(
    "GitHub",
    `https://api.github.com${path}`,
    path,
    { authorization: `Bearer ${token}`, accept: "application/vnd.github+json" },
    undefined,
    waiting,
  );
}

/**
 * The releases one of Play's tracks lists now (applications.tracks.releases.list),
 * read with the service account's token and waiting out Play not answering
 * (readPatiently). The list needs no edit, so the read changes nothing on Play
 * and spoils no edit an upload or a move has open. Play lists at most 20 and
 * leaves out obsolete ones, which a newer release replaced. A track that lists
 * no release, such as production before the app's first public release, Play
 * answers with HTTP 204 and no body at all.
 */
export async function readPlayReleases(token: string, track: string, waiting: Waiting = {}): Promise<PlayRelease[]> {
  const path = `/tracks/${track}/releases`;
  const answer = await readPatiently<{ releases?: PlayRelease[] }>(
    "Play",
    `https://androidpublisher.googleapis.com/androidpublisher/v3/applications/${ANDROID_PACKAGE}${path}`,
    path,
    { authorization: `Bearer ${token}` },
    { releases: [] },
    waiting,
  );
  return answer.releases ?? [];
}

/**
 * Play's releases as the Play job's output, which `handedPlayReleases` reads back
 * in the phone job. GitHub's runner drops a job output that holds a masked value,
 * with a warning alone, and it masks each line of a multi-line secret on its own.
 * The service account's key is a JSON file whose first and last lines are a lone
 * brace, so plain JSON never reaches the phone job (release run 51734310535).
 * Base64 has no brace. The runner masks each line's base64 too, which is "ew=="
 * or "fQ==" for a lone brace: a list's never holds those, as its text ends in a bracket.
 */
export function handPlayReleases(releases: readonly PlayRelease[]): string {
  return Buffer.from(JSON.stringify(releases)).toString("base64");
}

/** The releases the Play job handed on. A dropped output arrives empty, which says nothing about Play, so it is refused. */
export function handedPlayReleases(handed: string | undefined): PlayRelease[] {
  if (!handed)
    throw new Error("Play's production track was not read; release.yml's Play job, which runs only in a stable from main, says why.");
  return JSON.parse(Buffer.from(handed, "base64").toString("utf8")) as PlayRelease[];
}

function github<T>(path: string, env: NodeJS.ProcessEnv): Promise<T> {
  return readGitHub<T>(path, env.GH_TOKEN ?? "");
}

/**
 * Every ios-release.yml run, newest first, read page by page to the last: a
 * build checked long after its run, or live in the App Store for a while, may
 * be past the first page.
 */
export async function phoneRuns(
  list: (page: number) => Promise<{ total_count: number; workflow_runs: Run[] }>,
): Promise<Run[]> {
  const runs: Run[] = [];
  for (let page = 1; ; page++) {
    const listed = await list(page);
    runs.push(...listed.workflow_runs);
    if (listed.workflow_runs.length === 0 || runs.length >= listed.total_count) return runs;
  }
}

function listPhoneRuns(repo: string, env: NodeJS.ProcessEnv, workflow = "ios-release.yml") {
  return phoneRuns((page) =>
    github<{ total_count: number; workflow_runs: Run[] }>(
      `/repos/${repo}/actions/workflows/${workflow}/runs?branch=main&event=workflow_dispatch&per_page=100&page=${page}`,
      env,
    ),
  );
}

async function jobsOf(run: Run, repo: string, env: NodeJS.ProcessEnv): Promise<Job[]> {
  const answer = await github<{ jobs: Job[] }>(
    `/repos/${repo}/actions/runs/${run.id}/jobs?filter=latest&per_page=100`, env,
  );
  return answer.jobs;
}

/** Pin the old project's run counter and the actual source contract of each release attempt. */
async function archivePhoneRuns(repo: string, env: NodeJS.ProcessEnv): Promise<PhoneReleaseArchive> {
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) throw new Error("Name the old release repository as owner/name.");
  const latest = await github<{ workflow_runs: Run[] }>(
    `/repos/${repo}/actions/workflows/ios-release.yml/runs?per_page=1`, env,
  );
  const lastRun = latest.workflow_runs[0]?.run_number;
  if (!lastRun) throw new Error("The old phone workflow has no run counter to pin.");
  const runs = await listPhoneRuns(repo, env);
  if (runs.some((run) => run.status !== "completed" || run.run_number > lastRun))
    throw new Error("Pause the old phone workflow and let its requests finish before pinning it.");
  const confirmed = new Set((await testFlightBuilds(runs, (run) => jobsOf(run, repo, env))).map(({ build }) => build));
  return {
    repository: repo,
    lastRun,
    builds: runs.filter(releaseRun).map((run) => {
      const build = `${run.run_number}.1`;
      return { build, contract: contractAt(run.head_sha), confirmed: confirmed.has(build) };
    }),
  };
}

/** release.yml's Play job (`play`): it says what Play's production track lists and hands it to the phone job. */
export async function playJob(env: NodeJS.ProcessEnv, request: typeof fetch = fetch): Promise<void> {
  const token = await playToken(env.ANDROID_PUBLISHER_CREDENTIALS ?? "", request);
  const releases = await readPlayReleases(token, "production", { request });
  const listed = releases.map((release) =>
    `${release.releaseName ?? "unnamed"} (${(release.activeArtifacts ?? []).map((artifact) => artifact.versionCode).join(", ")}; ${release.releaseLifecycleState ?? "no state"})`,
  );
  const line = `Play's production track lists ${listed.length === 0 ? "no release" : listed.join(", ")}.`;
  console.log(line);
  if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, `${line}\n`);
  if (env.GITHUB_OUTPUT) appendFileSync(env.GITHUB_OUTPUT, `releases=${handPlayReleases(releases)}\n`);
}

async function main() {
  const env = process.env;
  if (process.argv[2] === "archive") {
    const archive = await archivePhoneRuns(process.argv[3] ?? "", env);
    console.log(JSON.stringify(archive, null, 2));
    return;
  }
  if (process.argv[2] === "play") return playJob(env);
  const channel = env.CHANNEL;
  const source = env.SOURCE_COMMIT ?? "";
  const repo = env.GITHUB_REPOSITORY ?? "";
  const rehearsal = env.DRY_RUN === "true";
  if (channel !== "alpha" && channel !== "stable") throw new Error("Set CHANNEL to alpha or stable.");
  if (!/^[a-f0-9]{40}$/.test(source)) throw new Error("Set SOURCE_COMMIT to the release's commit.");
  const desktop = contractAt(source);
  const say = (line: string) => {
    console.log(line);
    if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, `${line}\n`);
  };
  const refuse = (line: string) => {
    if (rehearsal) return say(`A live ${channel} would wait: ${line}`);
    console.log(`::error title=Waiting for the phone::${line}`);
    process.exitCode = 1;
  };

  await iphoneOrder(channel, desktop, repo, env, say, refuse);
  await androidOrder(channel, desktop, repo, env, say, refuse);
}

type Say = (line: string) => void;

async function iphoneOrder(channel: "alpha" | "stable", desktop: Contract, repo: string, env: NodeJS.ProcessEnv, say: Say, refuse: Say) {
  if (channel === "alpha") {
    const archive = readPhoneReleaseArchive(repo);
    const runs = await listPhoneRuns(repo, env);
    const builds = await testFlightBuilds(runs, (run) => jobsOf(run, repo, env), archive?.lastRun);
    const fits = builds.find((build) => phoneChanges(contractAt(build.source), desktop))
      ?? archive?.builds.find((build) => build.confirmed && phoneChanges(build.contract, desktop));
    if (fits)
      return say(
        `The phone build ${fits.build} on TestFlight keeps changing things on contract ${desktop.major}.`,
      );
    return refuse(
      `no phone build on TestFlight changes things on contract ${desktop.major} (view floor ${desktop.floor ?? desktop.major}). Run ios-release.yml from main and wait for its availability job before this alpha.`,
    );
  }

  const read = appleReader(env);
  const { released, live } = await storeRelease(read, await findPhoneApp(read));
  if (!released)
    return say("No version of Infinitary was released in the App Store yet, so this stable waits for no phone.");
  if (live === null)
    return refuse(
      `no version of Infinitary is live in the App Store, though one was released before. Release a phone build that changes things on contract ${desktop.major} to the App Store before this stable.`,
    );
  const archive = readPhoneReleaseArchive(repo);
  const run = Number(live.split(".")[0]);
  const built = run <= (archive?.lastRun ?? 0)
    ? archive?.builds.find((build) => build.build === live)?.contract
    : await listPhoneRuns(repo, env).then((runs) => {
      const match = runs.find((candidate) => releaseRun(candidate) && candidate.run_number + (archive?.lastRun ?? 0) === run);
      return match ? contractAt(match.head_sha) : null;
    });
  if (!built)
    return refuse(`the App Store's live phone build ${live} has no ios-release.yml run to read its contract from.`);
  if (phoneChanges(built, desktop))
    return say(`The phone build ${live} live in the App Store keeps changing things on contract ${desktop.major}.`);
  return refuse(
    `the phone build ${live} live in the App Store does not change things on contract ${desktop.major}. Release a phone build that does to the App Store before this stable.`,
  );
}

async function androidOrder(channel: "alpha" | "stable", desktop: Contract, repo: string, env: NodeJS.ProcessEnv, say: Say, refuse: Say) {
  const runs = await listPhoneRuns(repo, env, "android-release.yml");
  const jobs = (run: Run) => jobsOf(run, repo, env);
  if (channel === "alpha") {
    const builds = await playInternalBuilds(runs, jobs);
    if (builds.length === 0)
      return say("No Android build reached Play's internal track yet, so this alpha waits for no Android build.");
    const fits = builds.find((build) => phoneChanges(contractAt(build.source), desktop));
    if (fits)
      return say(`The Android build ${fits.build} on Play's internal track keeps changing things on contract ${desktop.major}.`);
    return refuse(
      `no Android build on Play's internal track changes things on contract ${desktop.major} (view floor ${desktop.floor ?? desktop.major}). Run android-release.yml from main and wait for its internal track job before this alpha.`,
    );
  }
  const order = androidStableOrder(
    handedPlayReleases(env.PLAY_PRODUCTION),
    runs,
    (source) => phoneChanges(contractAt(source), desktop),
    desktop.major,
  );
  return order.waits ? refuse(order.line) : say(order.line);
}

/**
 * What a stable waits for on Android: every build Play has published on its
 * production track (playLiveBuilds) must keep changing things on the stable's
 * contract, which `changes` answers from the build's commit; while Play
 * publishes none, it waits for no Android build. `line` says why, as a refusal
 * or as the job's line.
 */
export function androidStableOrder(
  releases: readonly PlayRelease[],
  runs: readonly Run[],
  changes: (source: string) => boolean,
  major: number,
): { waits: boolean; line: string } {
  const live = playLiveBuilds(releases, runs);
  if (live.length === 0)
    return { waits: false, line: "Play's production track publishes no Android build yet, so this stable waits for no Android build." };
  const unread = live.find((build) => build.source === null);
  if (unread)
    return {
      waits: true,
      line: `the Android build ${unread.build} published on Play's production track has no android-release.yml upload run to read its contract from.`,
    };
  const behind = live.find((build) => !changes(build.source as string));
  if (behind)
    return {
      waits: true,
      line: `the Android build ${behind.build} published on Play's production track does not change things on contract ${major}. Publish an Android build that does to production and complete its rollout before this stable.`,
    };
  const builds = live.map((build) => build.build);
  return {
    waits: false,
    line: builds.length === 1
      ? `The Android build ${builds[0]} published on Play's production track keeps changing things on contract ${major}.`
      : `The Android builds ${builds.slice(0, -1).join(", ")} and ${builds.at(-1)} published on Play's production track keep changing things on contract ${major}.`,
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((error: unknown) => {
    const words = error instanceof Error ? error.message : "The phone order could not be read.";
    // A rehearsal publishes nothing, so what it could not read is said, never a failure.
    if (process.env.DRY_RUN === "true") return console.log(`A live release could not read the phone: ${words}`);
    console.error(words);
    process.exitCode = 1;
  });
}
