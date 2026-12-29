import { mkdtempSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { POLICY_DENIED } from "../../src/core/devices/bonjourCodes";
import { shellWord } from "../../src/core/devices/shellWord";
import { scratchDir } from "./scratchDirs";

/**
 * A stand-in for macOS's dns-sd (`INFINITARY_DNS_SD`, docs/devices.md, "Macs
 * nearby"), so a test never listens on the Mac's own network: `-B`
 * announces each Mac given as dns-sd prints it, and `-L <name>` answers
 * that Mac's name on this network; both then wait until stopped, or until
 * their `-t` seconds run out. With
 * `denied`, the browse answers what dns-sd says when macOS has not let the
 * app use the local network, and announces nothing. Each run adds its
 * process id to `pids` and its arguments to `args` beside the script before it
 * prints anything; `-R` (this Mac announcing itself to a phone) prints nothing and waits.
 * With `untilStopped`, every run waits until stopped whatever `-t` it was
 * given, so a test tells a run the app stopped from one whose time ran out.
 */
export function standInDnsSd(
  macs: readonly { name: string; at: string }[],
  options: { denied?: boolean; untilStopped?: boolean; inDir?: string } = {},
): string {
  // `inDir` is for a run's own setup, before any worker exists to clean a scratch directory up.
  const folder = options.inDir
    ? mkdtempSync(join(options.inDir, "dns-sd-"))
    : scratchDir("infinitary-dns-sd-");
  const path = join(folder, "dns-sd");
  const announced = options.denied
    ? [`12:00:00.000  Error code ${POLICY_DENIED}`]
    : macs.map(
        (mac) =>
          `12:00:00.000  Add        2  14 local.               _ssh._tcp.           ${mac.name}`,
      );
  const browse = [
    "Browsing for _ssh._tcp.local.",
    "Timestamp     A/R    Flags  if Domain               Service Type         Instance Name",
    ...announced,
  ];
  const lookups = macs.map(
    (mac) =>
      `  ${shellWord(mac.name)}) printf '%s\\n' ${shellWord(
        `12:00:00.000  ${mac.name.replaceAll(" ", "\\032")}._ssh._tcp.local. can be reached at ${mac.at}.:22 (interface 14)`,
      )} ;;`,
  );
  writeFileSync(
    path,
    [
      "#!/bin/sh",
      // Each run says who it is beside the script, so a test can tell it ended,
      // before it prints anything: the app may stop a run once it has heard it.
      `echo $$ >> ${shellWord(join(dirname(path), "pids"))}`,
      // The arguments it was started with, one run to a line, so a test can see what was asked.
      `echo "$@" >> ${shellWord(join(dirname(path), "args"))}`,
      // `-t <seconds>` ends a run cleanly after that long, as dns-sd's does.
      "t=120",
      options.untilStopped
        ? 'if [ "$1" = "-t" ]; then shift 2; fi'
        : 'if [ "$1" = "-t" ]; then t="$2"; shift 2; fi',
      'case "$1" in',
      "-B)",
      ...browse.map((line) => `  printf '%s\\n' ${shellWord(line)}`),
      "  ;;",
      "-L)",
      '  case "$2" in',
      ...lookups,
      "  esac",
      "  ;;",
      "esac",
      'exec sleep "$t"',
      "",
    ].join("\n"),
    { mode: 0o755 },
  );
  return path;
}

/**
 * A stand-in for dns-sd that hears homes announcing Infinitary
 * (`_infinitary._tcp`, docs/devices.md, "Finding the home again"), so a test
 * moves a home's address without this Mac's own network: `-B` for that
 * service lists the names `announce` last wrote, read again on every run,
 * and `-L <name>` answers the address it named; any other service, and every
 * run before `announce`, hears nothing. Each run ends once its `-t` seconds
 * ran out, as dns-sd's does.
 */
export function standInHomeAnnouncements(): {
  program: string;
  announce: (homes: readonly { name: string; at: string }[]) => void;
} {
  const dir = scratchDir("infinitary-dns-sd-homes-");
  const path = join(dir, "dns-sd");
  const names = join(dir, "names");
  writeFileSync(names, "");
  writeFileSync(
    path,
    [
      "#!/bin/sh",
      "t=120",
      'if [ "$1" = "-t" ]; then t="$2"; shift 2; fi',
      `d=${shellWord(dir)}`,
      'case "$1" in',
      "-B)",
      '  if [ "$2" = "_infinitary._tcp" ]; then',
      '    while IFS= read -r name; do [ -n "$name" ] && printf \'12:00:00.000  Add        2  14 local.               _infinitary._tcp.    %s\\n\' "$name"; done < "$d/names"',
      "  fi",
      "  ;;",
      "-L)",
      '  if [ "$3" = "_infinitary._tcp" ] && [ -f "$d/at-$2" ]; then',
      '    printf \'12:00:00.000  %s._infinitary._tcp.local. can be reached at %s (interface 14)\\n\' "$2" "$(cat "$d/at-$2")"',
      "  fi",
      "  ;;",
      "esac",
      'exec sleep "$t"',
      "",
    ].join("\n"),
    { mode: 0o755 },
  );
  return {
    program: path,
    announce: (homes) => {
      for (const home of homes) writeFileSync(join(dir, `at-${home.name}`), home.at);
      writeFileSync(names, homes.map((home) => `${home.name}\n`).join(""));
    },
  };
}
