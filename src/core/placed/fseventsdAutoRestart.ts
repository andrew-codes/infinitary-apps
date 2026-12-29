import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { lstat, open, readFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { APP_IDENTITIES, OWN_IDENTITY } from "@shared/codeNames";
import { releaseRequirementFor } from "@shared/releaseRequirement";
import {
  FSEVENTSD_AUTO_RESTART_BYTES,
  type FseventsdAutomatic,
  type FseventsdReading,
  fseventsdAutomaticSchema,
} from "@shared/resources";
import { hostEnv } from "../hostEnv";
import { loadBinProgram } from "../loadBin";
import { hostPlatform } from "../platform";
import { FSEVENTSD_PATH } from "./fseventsdReading";
import { footprintOver, quote } from "./fseventsdShell";

/**
 * One job per Mac, whichever build or data folder turned it on, so its label
 * carries no development suffix (docs/fseventsd.md, "Automatic restart").
 */
export const AUTO_RESTART_LABEL = `${APP_IDENTITIES[OWN_IDENTITY].bundleId}.fseventsd-restart`;

/**
 * Every folder on these paths is writable only by root on macOS, so nothing
 * the account runs can change what the job runs or where it writes.
 */
export const autoRestartPaths = {
  helper: `/Library/PrivilegedHelperTools/${AUTO_RESTART_LABEL}`,
  script: `/Library/PrivilegedHelperTools/${AUTO_RESTART_LABEL}.sh`,
  plist: `/Library/LaunchDaemons/${AUTO_RESTART_LABEL}.plist`,
  log: `/Library/Logs/${AUTO_RESTART_LABEL}.log`,
};

export const jobTools = {
  pgrep: "/usr/bin/pgrep",
  ps: "/bin/ps",
  top: "/usr/bin/top",
  sample: "/usr/bin/sample",
  signal: "/bin/kill",
  date: "/bin/date",
  log: autoRestartPaths.log,
  sampleDirectory: "/private/var/tmp/infinitary-fseventsd.XXXXXXXX",
  limit: FSEVENTSD_AUTO_RESTART_BYTES,
};

/** Seconds between two restart attempts, the plan's "at most once a day". */
const ATTEMPT_GAP_SECONDS = 86_400;
const INTERVAL_SECONDS = 300;

/**
 * The root job's whole program. It reads no argument, environment value or
 * file the account can write: only the system's own process tables and its
 * own root-owned log, whose last line spaces attempts a day apart. A failed
 * sample is logged too, so a daemon that cannot be sampled is retried a day
 * later instead of every five minutes.
 */
export function fseventsdJobScript(tools = jobTools): string {
  // i18n-exempt: a machine-readable program for the system shell.
  return [
    "#!/bin/sh",
    "export LC_ALL=C TZ=UTC PATH=/usr/bin:/bin:/usr/sbin:/sbin",
    "umask 022",
    `log=${quote(tools.log)}`,
    // A link in place of the log would make root append to whatever it names.
    `[ ! -L "$log" ] || exit 1`,
    `now=$(${quote(tools.date)} +%s) || exit 1`,
    `last=$(/usr/bin/tail -n 1 "$log" 2>/dev/null | /usr/bin/cut -f 1)`,
    `case "$last" in ''|*[!0-9]*) last=0 ;; esac`,
    `[ $((now - last)) -ge ${ATTEMPT_GAP_SECONDS} ] || exit 0`,
    `pid=$(${quote(tools.pgrep)} -x fseventsd) || exit 0`,
    `case "$pid" in ''|*[!0-9]*) exit 0 ;; esac`,
    `row() { ${quote(tools.ps)} -ww -p "$pid" -o lstart=,ppid=,uid=,comm= | /usr/bin/awk '{$1=$1; print}'; }`,
    `born=$(row)`,
    `case "$born" in *${quote(` 1 0 ${FSEVENTSD_PATH}`)}) ;; *) exit 0 ;; esac`,
    footprintOver(tools.top, '"$pid"', tools.limit),
    `footprint >/dev/null || exit 0`,
    `dir=$(/usr/bin/mktemp -d ${quote(tools.sampleDirectory)}) || exit 1`,
    `if ! { ${quote(tools.sample)} "$pid" 10 10 -file "$dir/fseventsd.sample.txt" >/dev/null 2>&1 && [ -s "$dir/fseventsd.sample.txt" ]; }; then printf '%s\\tfailed\\t%s\\t0\\n' "$now" "$pid" >> "$log"; exit 1; fi`,
    `bytes=$(footprint) && [ "$(row)" = "$born" ] || exit 0`,
    `${quote(tools.signal)} -TERM "$pid" || exit 1`,
    `printf '%s\\trestarted\\t%s\\t%s\\n' "$now" "$pid" "$bytes" >> "$log"`,
    "",
  ].join("\n");
}

/** The program the release signs and ships in the app's `load-bin` (scripts/fseventsd-restart.c). */
export const FSEVENTSD_HELPER_NAME = "infinitary-fseventsd-restart";

/**
 * This build's own helper. In a checkout only the person's local identity
 * signs it, so macOS names the entry an unidentified developer's.
 */
export function fseventsdHelperPath(app: Parameters<typeof loadBinProgram>[0]): string {
  return loadBinProgram(app, FSEVENTSD_HELPER_NAME);
}

/**
 * launchd runs the signed helper, which hands the script to the system shell:
 * macOS names the Login Items entry after the program a job runs, and with
 * the app's bundle id beside it lists the entry under Infinitary.
 */
export function fseventsdJobPlist(
  paths: Pick<typeof autoRestartPaths, "helper" | "script"> = autoRestartPaths,
): string {
  // i18n-exempt: a launchd property list.
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>${AUTO_RESTART_LABEL}</string>
  <key>ProgramArguments</key>
  <array>
    <string>${paths.helper}</string>
    <string>${paths.script}</string>
  </array>
  <key>AssociatedBundleIdentifiers</key>
  <array>
    <string>${APP_IDENTITIES[OWN_IDENTITY].bundleId}</string>
  </array>
  <key>StartInterval</key>
  <integer>${INTERVAL_SECONDS}</integer>
  <key>ProcessType</key>
  <string>Background</string>
</dict>
</plist>
`;
}

/** The app's own copy of the helper and its SHA-256, which the install holds root's copy to. */
export type FseventsdHelper = { source: string; sha256: string };

export async function shippedHelper(source: string): Promise<FseventsdHelper> {
  return {
    source,
    sha256: createHash("sha256")
      .update(await readFile(source))
      .digest("hex"),
  };
}

/**
 * The administrator step that turns the job on: every file is written whole
 * from this build's fixed text, or copied from the app's helper and checked
 * against the digest read when the command was built, owned by root and
 * writable by nobody else, then launchd loads the job again. A helper that
 * changed in between stops the step before anything is replaced.
 */
export function autoRestartInstall(helper: FseventsdHelper, paths = autoRestartPaths): string {
  const { script, plist, log } = paths;
  const copied = quote(`${paths.helper}.new`);
  const owned = (file: string, mode: string) =>
    `/usr/sbin/chown root:wheel ${quote(`${file}.new`)}; /bin/chmod ${mode} ${quote(`${file}.new`)}; /bin/mv -f ${quote(`${file}.new`)} ${quote(file)}`;
  // i18n-exempt: a machine-readable command for the system shell.
  const steps = [
    "set -e",
    "umask 022",
    "/bin/mkdir -p /Library/PrivilegedHelperTools",
    `/bin/rm -f ${copied} ${quote(`${script}.new`)} ${quote(`${plist}.new`)}`,
    // -X leaves the download's quarantine and other attributes behind.
    `/bin/cp -X ${quote(helper.source)} ${copied}`,
    `[ "$(/usr/bin/shasum -a 256 ${copied} | /usr/bin/cut -d ' ' -f 1)" = ${quote(helper.sha256)} ]`,
    owned(paths.helper, "755"),
    `printf %s ${quote(fseventsdJobScript())} > ${quote(`${script}.new`)}`,
    owned(script, "755"),
    `printf %s ${quote(fseventsdJobPlist(paths))} > ${quote(`${plist}.new`)}`,
    owned(plist, "644"),
    `if [ -L ${quote(log)} ] || [ ! -f ${quote(log)} ]; then /bin/rm -f ${quote(log)}; : > ${quote(log)}; fi`,
    `/usr/sbin/chown root:wheel ${quote(log)}; /bin/chmod 644 ${quote(log)}`,
    `/bin/launchctl bootout system/${AUTO_RESTART_LABEL} 2>/dev/null || :`,
    `/bin/launchctl bootstrap system ${quote(plist)}`,
  ].join("; ");
  return `/bin/sh -c ${quote(steps)}`;
}

/**
 * The restart's own receipt is the answer, and whether the job is on shows in
 * the next reading. The job has no run at load: its first look comes one
 * interval later, after the copy this restart stopped has exited.
 */
export function withAutomaticRestart(restart: string, install: string): string {
  // i18n-exempt: a machine-readable command for the system shell.
  return `/bin/sh -c ${quote(`r=$(${restart}); ${install} >/dev/null 2>&1 || :; printf %s "$r"`)}`;
}

/** What turns the job off, run as root; the log stays. */
export function autoRestartOff(paths = autoRestartPaths): string {
  // i18n-exempt: a machine-readable command for the system shell.
  return `/bin/sh -c ${quote(`/bin/launchctl bootout system/${AUTO_RESTART_LABEL}; /bin/rm -f ${paths.plist} ${paths.script} ${paths.helper}`)}`;
}

/** The one administrator line that turns the job off, for Terminal. */
export function autoRestartOffLine(paths = autoRestartPaths): string {
  return `/usr/bin/sudo ${autoRestartOff(paths)}`;
}

async function rootOwned(file: string, expected?: string | Buffer): Promise<boolean> {
  const stat = await lstat(file);
  if (!stat.isFile() || stat.uid !== 0 || (stat.mode & 0o022) !== 0) return false;
  if (expected === undefined) return true;
  return typeof expected === "string"
    ? (await readFile(file, "utf8")) === expected
    : (await readFile(file)).equals(expected);
}

/** The log's last line, `<seconds>\t<restarted|failed>\t<pid>\t<bytes>`. */
export function lastLogLine(text: string): FseventsdAutomatic["last"] {
  const line = text.trimEnd().split("\n").at(-1) ?? "";
  const fields = /^(\d+)\t(restarted|failed)\t(\d+)\t(\d+)$/.exec(line);
  if (!fields) return undefined;
  const parsed = fseventsdAutomaticSchema.shape.last.safeParse({
    at: Number(fields[1]) * 1000,
    result: fields[2],
    pid: Number(fields[3]),
    footprintBytes: Number(fields[4]),
  });
  return parsed.success ? parsed.data : undefined;
}

async function logTail(file: string): Promise<string> {
  if (!(await rootOwned(file))) return "";
  const handle = await open(file, "r");
  try {
    const { size } = await handle.stat();
    const length = Math.min(size, 4096);
    const buffer = Buffer.alloc(length);
    await handle.read(buffer, 0, length, size - length);
    return buffer.toString("utf8");
  } finally {
    await handle.close();
  }
}

const exec = promisify(execFile);

/**
 * Whether launchd holds the job: files in place can still be unloaded by a
 * failed bootstrap, a bootout, or the person switching it off in Login Items.
 * Reading the system domain needs no administrator rights.
 */
async function jobLoaded(): Promise<boolean> {
  return exec("/bin/launchctl", ["print", `system/${AUTO_RESTART_LABEL}`], {
    env: hostEnv({ LC_ALL: "C" }),
    timeout: 3_500,
    maxBuffer: 1024 * 1024,
  }).then(
    () => true,
    () => false,
  );
}

/**
 * Whether a release of Infinitary signed this program. Every release signs it
 * with a fresh timestamp, so a copy an earlier release installed differs from
 * this build's in its bytes and still passes; codesign reads it without
 * administrator rights.
 */
async function releaseSigned(file: string): Promise<boolean> {
  return exec(
    "/usr/bin/codesign",
    ["--verify", "--strict", `-R=${releaseRequirementFor(FSEVENTSD_HELPER_NAME)}`, file],
    { env: hostEnv({ LC_ALL: "C" }), timeout: 3_500 },
  ).then(
    () => true,
    () => false,
  );
}

/** Root's copy of the program: this build's own, or any a release signed. */
async function helperInPlace(file: string, helperSource: string, signed: typeof releaseSigned) {
  if (await rootOwned(file, await readFile(helperSource))) return true;
  return (await rootOwned(file)) && (await signed(file));
}

/**
 * Reads the job's state without administrator rights; undefined off macOS.
 * `helperSource` is this app's own helper, which a copy from a build signed
 * only on this computer must match byte for byte.
 */
export async function readAutoRestart(
  helperSource: string,
  paths = autoRestartPaths,
  loaded = jobLoaded,
  signed = releaseSigned,
): Promise<FseventsdAutomatic | undefined> {
  if (hostPlatform() !== "darwin") return undefined;
  const files = await Promise.all([
    helperInPlace(paths.helper, helperSource, signed),
    rootOwned(paths.script, fseventsdJobScript()),
    rootOwned(paths.plist, fseventsdJobPlist(paths)),
  ]).then(
    (owned) => owned.every(Boolean),
    () => false,
  );
  const on = files && (await loaded());
  const last = lastLogLine(await logTail(paths.log).catch(() => ""));
  return { on, ...(last ? { last } : {}) };
}

/** A reading of the daemon with the Mac's automatic restart beside it. */
export function withAutomatic(
  read: () => Promise<FseventsdReading | undefined>,
  automatic: () => Promise<FseventsdAutomatic | undefined>,
): () => Promise<FseventsdReading | undefined> {
  return async () => {
    const reading = await read();
    if (!reading) return reading;
    const state = await automatic().catch(() => undefined);
    return state ? { ...reading, automatic: state } : reading;
  };
}
