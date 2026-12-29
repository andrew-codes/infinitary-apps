/**
 * Which of the phone's card and panel hosts differ since a change's last pass only by what merged code made of them
 * (docs/testing/worked-out-phone-values.md): the captain's approved "keep an iPhone pass over worked-out values",
 * from the question why a change left out of a batch takes so long to rejoin.
 *
 * A host is a bundle its build writes from its sources, so it is worked out when no file that can change it holds an edit
 * the change made since the pass. One line of those files is worked out too: FRAME_BRIDGE_SHA256, the fingerprint of the
 * script the same file builds, which a rebuild pins again once main's edit and the change's meet. It counts as worked
 * out only when both versions pin exactly what their own sources give, computed again here.
 */
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const FRAME_SCRIPT = "src/shared/plugins/frameScript.ts";
const PIN = /^export const FRAME_BRIDGE_SHA256 = "(sha256-[\w+/=]+)";$/gm;
/** A file's whole zero-context diff when its one edit gives the pin another value in place. */
const ONLY_PIN = new RegExp(`^${["diff --git .+", "index [0-9a-f]+\\.\\.[0-9a-f]+ 100644", "--- .+", "\\+\\+\\+ .+", "@@ .+",
  `-${PIN.source.slice(1, -1)}`, `\\+${PIN.source.slice(1, -1)}`].join("\n")}\n*$`);

/**
 * What can change a host: the app's code, the card runtime and the folders they import from, the packages, the compiler's settings and the
 * generators. Whole folders count, since the modules recorded for a host (phone-card-modules.ts) are the ones left in
 * its bundle: one that only re-exports, or whose constant was folded away, is not among them. Any script counts too,
 * so a generator's new import needs no entry here.
 */
const HOST_INPUTS = /^(?:(?:src|ios\/Infinitary\/CardRuntime|resources|packaging|\.claude\/skills)\/.+|pnpm-lock\.yaml|pnpm-workspace\.yaml|patches\/.+|scripts\/.+\.[cm]?[jt]s|(?:.+\/)?(?:tsconfig[^/]*\.json|\.npmrc))$/;

/** A version of the change, by commits or trees, as affected-phone.ts names one. */
type Version = { point: string; head: string };
/** The fingerprint each named version's own sources give, in their order. */
export type BridgeValues = (versions: readonly string[]) => readonly string[];

/** Each version is worked out in a process of its own, with none of this one's sign-ins: it runs that version's code. */
export const bridgeValues = (root: string): BridgeValues => (versions) =>
  JSON.parse(execFileSync(process.execPath,
    [fileURLToPath(new URL("./frame-bridge-value.ts", import.meta.url)), ...versions],
    { cwd: root, encoding: "utf8", env: { PATH: process.env.PATH }, stdio: ["ignore", "pipe", "pipe"] })) as string[];

/**
 * The files of `since`, the change's edits since its pass (editsSince), that are worked out: `hosts`, the hosts among
 * them, when no other edit could change a host, and with them frameScript.ts when its pin is its only edit. Empty when
 * one could; throws when a version cannot be read, so the caller counts every file.
 */
export function workedOutHosts(
  git: (args: string[]) => string, pass: Version, now: Version,
  since: { files: readonly string[]; diff: (files: readonly string[]) => string },
  hosts: readonly string[], values: BridgeValues,
): string[] {
  if (!hosts.length) return [];
  const text = (version: string, path: string) => git(["show", `${version}:${path}`]);
  // Only package.json's commands are left out: every other field can change what a bundler makes of a module.
  const settings = (version: string) => JSON.stringify({ ...JSON.parse(text(version, "package.json")), scripts: undefined });
  const packages = () => [pass, now].some(({ point, head }) => settings(point) !== settings(head));
  const onlyPin = () => {
    if (!ONLY_PIN.test(since.diff([FRAME_SCRIPT]))) return false;
    const heads = [pass.head, now.head];
    const pins = heads.map((head) => [...text(head, FRAME_SCRIPT).matchAll(PIN)].map((match) => match[1]).join(" "));
    const worked = values(heads);
    return pins.every((pin, at) => pin === worked[at]);
  };

  const pinned = since.files.includes(FRAME_SCRIPT);
  const own = since.files.filter((path) => path !== FRAME_SCRIPT);
  if (own.some((path) => path === "package.json" ? packages() : HOST_INPUTS.test(path)) || (pinned && !onlyPin())) return [];
  return pinned ? [...hosts, FRAME_SCRIPT] : [...hosts];
}
