/**
 * Works out the frame bridge's fingerprint, the SHA-256 of FRAME_BRIDGE_SCRIPT, from the sources each named version of
 * the project holds (scripts/phone-worked-out.ts).
 *
 *   node scripts/frame-bridge-value.ts <commit or tree>...
 *
 * Prints one line of JSON, each version's fingerprint in the form FRAME_BRIDGE_SHA256 pins it. The modules are read
 * from git, never from the working copy, in a process of their own, since each version's modules differ.
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { registerHooks, stripTypeScriptTypes } from "node:module";
import { posix } from "node:path";

/** The module that builds the bridge's script and pins its fingerprint. */
const FRAME_SCRIPT = "src/shared/plugins/frameScript.ts";
/** Built, never committed. The script holds none of its words: one that did would not match its pin. */
const COMPILED_MESSAGES = "src/shared/i18n/messages.generated.ts";
const SCHEME = "version://";

const git = (...args: string[]) =>
  execFileSync("git", args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"] });

const versions = process.argv.slice(2);
const held = versions.map(
  (version) => new Set(git("ls-tree", "-r", "-z", "--name-only", "--full-tree", version, "--", "src/shared").split("\0")),
);
const here = new URL("../", import.meta.url);

registerHooks({
  resolve(specifier, context, next) {
    const from = context.parentURL?.startsWith(SCHEME) ? new URL(context.parentURL) : undefined;
    if (!from) return next(specifier, context);
    const path = specifier.startsWith("@shared/")
      ? `src/shared/${specifier.slice("@shared/".length)}`
      : specifier.startsWith(".") && posix.join(posix.dirname(from.pathname.slice(1)), specifier);
    // A package is this checkout's own; its version decides nothing the script's text holds.
    if (!path) return next(specifier, { ...context, parentURL: new URL(FRAME_SCRIPT, here).href });
    const files = held[Number(from.host.slice(1))]!;
    const file = [path, `${path}.ts`, `${path}/index.ts`].find((each) => files.has(each));
    if (file) return { url: `${SCHEME}${from.host}/${file}`, shortCircuit: true };
    if (path === COMPILED_MESSAGES) return next(new URL(COMPILED_MESSAGES, here).href, context);
    throw new Error(`${from.pathname} imports ${specifier}, which its version does not hold`);
  },
  load(url, context, next) {
    if (!url.startsWith(SCHEME)) return next(url, context);
    const { host, pathname } = new URL(url);
    const text = git("show", `${versions[Number(host.slice(1))]!}:${pathname.slice(1)}`);
    const source = pathname.endsWith(".json") ? `export default ${text}` : stripTypeScriptTypes(text);
    return { format: "module", source, shortCircuit: true };
  },
});

const values: string[] = [];
for (const at of versions.keys()) {
  const { FRAME_BRIDGE_SCRIPT } = (await import(`${SCHEME}v${at}/${FRAME_SCRIPT}`)) as { FRAME_BRIDGE_SCRIPT?: unknown };
  if (typeof FRAME_BRIDGE_SCRIPT !== "string") throw new Error(`${versions[at]!} exports no bridge script`);
  values.push(`sha256-${createHash("sha256").update(FRAME_BRIDGE_SCRIPT).digest("base64")}`);
}
console.log(JSON.stringify(values));
