import { execFileSync } from "node:child_process";
import { appendFileSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import {
  ANDROID_JOB_BUDGET_MS,
  ANDROID_PARTS,
  onDefault,
  androidPath,
  dealAndroidJobs,
  journeyReach,
  readAndroidPartTimes,
} from "./android-test-plan.ts";
import { ANDROID_CATALOG, androidSource, androidWordsFile, androidWordsReach } from "./android-words.ts";
import { catalogHosts, HOST_MODULES } from "./phone-card-modules.ts";
import { isPhoneFile, phoneChange, writtenPhoneFiles } from "./phone-files.ts";
import { commentOnly } from "./source-comments.ts";

/**
 * The Android check's chooser (docs/testing.md, "The Android check on request"). The phone's generated files are not
 * committed, so a choice that reads them writes both versions' first (scripts/phone-files.ts), which needs the
 * project's packages installed.
 *
 *   node scripts/affected-android.ts --base <ref> [--affected] [--parts "<part> ..."]   (android.yml's request job)
 *     Chooses the emulator journey parts, every part unless --affected or --parts narrows them, and deals each
 *     emulator shape's parts into jobs of about 10 recorded minutes; writes `jobs=<JSON>` to $GITHUB_OUTPUT and the choice to the step summary.
 *   node scripts/affected-android.ts --batch --base <ref>   (batch-checks.yml's android-paths job)
 *     Writes `android=true|false`: whether the batch changes the Android app, a phone generator or the check itself.
 */

const git = (...args: string[]) =>
  execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 256 * 1024 * 1024 });

/** Where the change left base; undefined when unreadable. */
function leftAt(base: string): string | undefined {
  try {
    return git("merge-base", base, "HEAD").trim();
  } catch {
    return undefined;
  }
}

/** A change's paths, and the phone files whose written text it changes, with the trees those are compared in. */
interface Change { paths: string[]; phone?: ReturnType<typeof phoneChange> }

/** `paths` with the phone files that differ since `from` in place of any the two versions hold in git. */
function withPhoneFiles(from: string, paths: readonly string[]): Change | undefined {
  try {
    const phone = phoneChange(process.cwd(), from);
    return { paths: [...paths.filter((path) => !isPhoneFile(path)), ...phone.paths], phone };
  } catch (error) {
    console.error(`Could not write the phone files to compare: ${String(error)}`);
    return undefined;
  }
}

/** Every path the change touches since where it left base, a rename counted at both ends; undefined when unreadable. */
function changedSince(from: string | undefined): string[] | undefined {
  if (from === undefined) return undefined;
  try {
    return git("diff", "--name-only", "--no-renames", from, "HEAD").split("\n").filter(Boolean);
  } catch {
    return undefined;
  }
}

/** The two versions `path` is read from: git holds no phone file, so those are in the trees phoneChange made. */
function sides(from: string, change: Change, path: string): [string, string] {
  return isPhoneFile(path) && change.phone ? [change.phone.before, change.phone.after] : [from, "HEAD"];
}

/**
 * The parts each changed words file reaches (scripts/android-words.ts), read from the checked-out head; a file whose
 * change cannot be placed is left out and keeps its own reach.
 */
function wordsReached(from: string, change: Change): Map<string, string[]> {
  const placed = new Map<string, string[]>();
  const changed = change.paths.filter(androidWordsFile);
  if (changed.length === 0) return placed;
  const read = (path: string) => { try { return readFileSync(path, "utf8"); } catch { return undefined; } };
  const sources = new Map<string, string>();
  try {
    const held = git("ls-files", "-z", "--", "android/").split("\0");
    for (const path of new Set([...held, ...writtenPhoneFiles(process.cwd())].filter(androidSource))) {
      const text = read(path);
      if (text !== undefined) sources.set(path, text);
    }
  } catch {
    return placed;
  }
  let hostModules: Record<string, string[]> | undefined;
  try { hostModules = JSON.parse(read(HOST_MODULES) ?? "null") ?? undefined; } catch { /* The catalog file keeps its own reach. */ }
  const hosts = catalogHosts(ANDROID_CATALOG, hostModules, read);
  for (const path of changed) {
    let diff: string | undefined;
    const [before, after] = sides(from, change, path);
    try { diff = git("diff", "-U0", "--no-renames", before, after, "--", path); } catch { /* It keeps its own reach. */ }
    const reach = androidWordsReach(diff, read(path), sources, path, hosts);
    if (reach) placed.set(path, reach);
  }
  return placed;
}

/**
 * INF-17036: the changed Kotlin files whose change since `from` touches only comments, which build the same app and
 * tests and so reach no part; a side that cannot be read keeps its file.
 */
function commentOnlySince(from: string, change: Change): string[] {
  const show = (commit: string, path: string) => { try { return git("show", `${commit}:${path}`); } catch { return undefined; } };
  return change.paths.filter((path) => {
    const [before, after] = sides(from, change, path);
    return commentOnly(path, show(before, path), show(after, path));
  });
}

/** Whether a batch's change needs the Android check; an unreadable change does. */
export function batchRunsAndroid(paths: readonly string[] | undefined): boolean {
  return paths === undefined || paths.some(androidPath);
}

/** The parts a request names, refusing any the plan does not have. */
export function namedParts(text: string): string[] {
  const names = text.split(/\s+/).filter(Boolean);
  const known = new Set<string>(ANDROID_PARTS.map((part) => part.name));
  const unknown = names.filter((name) => !known.has(name));
  if (unknown.length > 0) throw new Error(`No Android part is named ${unknown.join(", ")}; the parts are ${[...known].join(", ")}`);
  return ANDROID_PARTS.map((part) => part.name).filter((name) => names.includes(name));
}

function output(lines: string[], summary: string[]): void {
  for (const line of summary) console.log(line);
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `${lines.join("\n")}\n`);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${summary.join("\n\n")}\n`);
}

function main(): void {
  const { values } = parseArgs({
    options: {
      base: { type: "string" },
      batch: { type: "boolean", default: false },
      affected: { type: "boolean", default: false },
      parts: { type: "string", default: "" },
    },
  });
  if (!values.base) throw new Error("usage: node scripts/affected-android.ts --base <ref> [--batch | --affected | --parts <names>]");
  if (values.batch) {
    const from = leftAt(values.base);
    const held = changedSince(from);
    // Writing both versions' phone files takes about two minutes, and can only add a reason to run.
    const paths = held === undefined || batchRunsAndroid(held.filter((path) => !isPhoneFile(path)))
      ? held?.filter((path) => !isPhoneFile(path))
      : withPhoneFiles(from!, held)?.paths;
    const runs = batchRunsAndroid(paths);
    output([`android=${runs}`], [
      paths === undefined
        ? `Could not read the batch's change since ${values.base}; the Android check runs.`
        : runs
          ? "The batch changes the Android app, a phone generator or the Android check; its JVM tests and pictures run."
          : "The batch changes nothing the Android check reads; it skips.",
    ]);
    return;
  }
  const summary: string[] = [];
  let parts: string[];
  if (values.parts.trim() !== "") {
    parts = namedParts(values.parts);
    summary.push(`The request names ${parts.join(", ")}.`);
  } else if (values.affected) {
    const from = leftAt(values.base);
    const held = changedSince(from);
    const change = from && held ? withPhoneFiles(from, held) : undefined;
    const quiet = from && change ? commentOnlySince(from, change) : [];
    const paths = change?.paths.filter((path) => !quiet.includes(path));
    const reach = journeyReach(paths, ANDROID_PARTS, from && change && paths ? wordsReached(from, { ...change, paths }) : undefined);
    parts = reach.parts;
    summary.push(parts.length ? `The change reaches ${parts.join(", ")}.` : "The change reaches no journey part.", ...reach.why);
    if (quiet.length) summary.push(`These files change only comments, so they reach no part: ${quiet.join(", ")}.`);
  } else {
    parts = onDefault().map((part) => part.name);
    summary.push("The request runs every journey part.");
  }
  const jobs = dealAndroidJobs(parts, readAndroidPartTimes()).map((job) => ({
    number: job.number,
    device: job.device,
    parts: job.parts.join(" "),
    classes: job.parts.map((name) => ANDROID_PARTS.find((part) => part.name === name)!.test).join(","),
  }));
  summary.push(
    jobs.length
      ? `Dealt into ${jobs.length} job${jobs.length === 1 ? "" : "s"} of at most ${ANDROID_JOB_BUDGET_MS / 60_000} recorded minutes, one emulator shape each: ${jobs.map((job) => `job ${job.number} (${job.device}): ${job.parts}`).join("; ")}.`
      : "No emulator job runs.",
  );
  output([`jobs=${JSON.stringify(jobs)}`, `count=${jobs.length}`], summary);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
