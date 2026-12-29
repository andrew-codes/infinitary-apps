import { createHash, randomBytes } from "node:crypto";
import type { BrowserFrameServer } from "@core/browsers/homeBrowserDoor";
import { BROWSER_FRAME_PATH, browserFrameBase, inBrowserFrames } from "@shared/browserFrames";
import { admitSwipes, withSwipes } from "@shared/browserSwipes";
import { APP_FRAME_SCHEME } from "@shared/csp";
import {
  CARD_MOUNT_HOST_PREFIX,
  type FrameMountAnswer,
  type FrameMountRequest,
  PANEL_MOUNT_HOST_PREFIX,
} from "@shared/plugins/frameDocument";
import { answerFrameRequest, type FrameHosts, type FrameRequestDetails } from "./frameProtocol";

/**
 * The desktop's frame hosts, served to paired browsers by the browser door
 * (docs/browser-door.md, "Frames"): each browser loads them under
 * `/frame/<key>/<host>/` with the key the home keeps for it while it is
 * paired, and reaches only the mounts it made itself.
 *
 * Documents, policies and import maps are the desktop's own, with each
 * `app-frame:` address moved to the browser's base. Module bytes are never
 * changed, so their integrity pins hold: an import map maps each scheme
 * address the modules name, one by one, to the base instead.
 */
export class BrowserFrames implements BrowserFrameServer {
  private readonly keys = new Map<string, string>();
  private readonly mounts = new Map<string, Set<string>>();

  /** `hosts` is read per request: the app makes them after the connection, which serves these, starts. */
  constructor(private readonly hostsNow: () => FrameHosts | null) {}

  private get hosts(): FrameHosts {
    const hosts = this.hostsNow();
    if (!hosts) throw new Error("The window's frame hosts are not made yet.");
    return hosts;
  }

  keyOf(browserId: string): string {
    let key = this.keys.get(browserId);
    if (!key) {
      key = randomBytes(24).toString("base64url");
      this.keys.set(browserId, key);
    }
    return key;
  }

  async mount(browserId: string, request: FrameMountRequest): Promise<FrameMountAnswer> {
    const mount =
      request.kind === "panel"
        ? await this.hosts.mounts.mountPanel(request)
        : request.kind === "card"
          ? await this.hosts.mounts.mountCard(request)
          : this.hosts.mounts.mount(request);
    if ("mountId" in mount) {
      const held = this.mounts.get(browserId) ?? new Set<string>();
      held.add(mount.mountId);
      this.mounts.set(browserId, held);
    }
    return mount;
  }

  unmount(browserId: string, mountId: string): void {
    if (this.mounts.get(browserId)?.delete(mountId)) this.hosts.mounts.unmount(mountId);
  }

  /** A browser removed from the list: its key opens nothing, and its frames go. */
  forget(browserId: string): void {
    this.keys.delete(browserId);
    for (const mountId of this.mounts.get(browserId) ?? []) this.hosts.mounts.unmount(mountId);
    this.mounts.delete(browserId);
  }

  /**
   * The answer to a door path under `/frame/`, at `origin`, or null for a
   * key no paired browser holds. A mount's host answers only the browser
   * that made it.
   */
  async answer(
    path: string,
    origin: string,
    details: FrameRequestDetails = {},
  ): Promise<Response | null> {
    if (!path.startsWith(BROWSER_FRAME_PATH)) return null;
    const rest = path.slice(BROWSER_FRAME_PATH.length);
    const slash = rest.indexOf("/");
    if (slash < 0) return null;
    const key = rest.slice(0, slash);
    const browserId = [...this.keys].find(([, held]) => held === key)?.[0];
    if (!browserId) return null;
    if (!this.hostsNow()) return null;
    const target = rest.slice(slash + 1);
    const mountId = mountOf(target);
    if (mountId !== null && !this.mounts.get(browserId)?.has(mountId))
      return new Response(null, { status: 404 });
    const answered = await answerFrameRequest(
      `${APP_FRAME_SCHEME}://${target}`,
      this.hosts,
      undefined,
      details,
    );
    return inBrowser(answered, browserFrameBase(origin, key));
  }
}

/** The mount a frame address names by its host, or null for a host every mount shares. */
function mountOf(target: string): string | null {
  const host = target.split(/[/?#]/, 1)[0] ?? "";
  if (host === "mount") return target.split("/")[1] ?? "";
  if (host.startsWith(CARD_MOUNT_HOST_PREFIX)) return host.slice(CARD_MOUNT_HOST_PREFIX.length);
  if (host.startsWith(PANEL_MOUNT_HOST_PREFIX)) return host.slice(PANEL_MOUNT_HOST_PREFIX.length);
  return null;
}

const INLINE_SCRIPT = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;
const IMPORT_MAP = /<script\b[^>]*\btype="importmap"[^>]*>([\s\S]*?)<\/script>/i;

function scriptHash(script: string): string {
  return `sha256-${createHash("sha256").update(script, "utf8").digest("base64")}`;
}

/**
 * A served frame document at the browser's base, with the new hash of each
 * inline script that named the scheme in place of its old one, in its own
 * policy here and, through `hashes`, in the policy it is served with. Its
 * import map keeps the scheme's addresses as keys, which the modules import,
 * with every value and integrity address at the base.
 */
export function documentInBrowser(
  html: string,
  base: string,
): { html: string; hashes: Map<string, string> } {
  const mapped = html.replace(IMPORT_MAP, (whole, json: string) => {
    let map: { imports?: Record<string, string>; integrity?: Record<string, string> };
    try {
      map = JSON.parse(json);
    } catch {
      return whole;
    }
    // One entry for each module: a browser applies a prefix entry (`app-frame://`) only to
    // schemes of its own, such as http, and the integrity pins name every module a frame may load.
    const imports: Record<string, string> = {};
    const integrity: Record<string, string> = {};
    for (const [at, pin] of Object.entries(map.integrity ?? {})) {
      const here = inBrowserFrames(at, base);
      imports[at] = here;
      integrity[here] = pin;
    }
    for (const [from, to] of Object.entries(map.imports ?? {}))
      imports[from] = inBrowserFrames(to, base);
    // Written between markers, so the text rewrite below leaves its keys as they are.
    return whole.replace(
      json,
      () => `\u0000${scriptSafe(JSON.stringify({ imports, integrity }))}\u0000`,
    );
  });
  const rewritten = mapped
    .split("\u0000")
    .map((part, index) => (index % 2 === 1 ? part : inBrowserFrames(part, base)))
    .join("");
  const before = inlineScripts(html);
  const after = inlineScripts(rewritten);
  const hashes = new Map<string, string>();
  before.forEach((script, index) => {
    const now = after[index];
    if (now !== undefined && now !== script) hashes.set(scriptHash(script), scriptHash(now));
  });
  return { html: withHashes(rewritten, hashes), hashes };
}

/** JSON inside a script element: no `<` can close it. */
function scriptSafe(json: string): string {
  return json.replaceAll("<", "\\u003c");
}

function inlineScripts(html: string): string[] {
  return [...html.matchAll(INLINE_SCRIPT)]
    .filter((match) => !/\bsrc=/i.test(match[1] ?? ""))
    .map((match) => match[2] ?? "");
}

function withHashes(text: string, hashes: ReadonlyMap<string, string>): string {
  let out = text;
  for (const [before, after] of hashes) out = out.replaceAll(`'${before}'`, `'${after}'`);
  return out;
}

/**
 * The scheme's answer as a browser takes it. A document's policy also
 * sandboxes it, so opened on its own outside its frame it still has no
 * origin. Every answer may be read by the frames' opaque origin, and none
 * by any other page as its own.
 */
async function inBrowser(answer: Response, base: string): Promise<Response> {
  const headers = new Headers(answer.headers);
  headers.set("access-control-allow-origin", "*");
  headers.set("cross-origin-resource-policy", "cross-origin");
  headers.set("x-content-type-options", "nosniff");
  const type = headers.get("content-type") ?? "";
  if (!type.startsWith("text/html"))
    return new Response(answer.body, { status: answer.status, headers });
  const { html, hashes } = documentInBrowser(withSwipes(await answer.text()), base);
  const policy = headers.get("content-security-policy");
  if (policy)
    headers.set(
      "content-security-policy",
      `${withHashes(inBrowserFrames(admitSwipes(policy), base), hashes)}; sandbox allow-scripts`,
    );
  headers.delete("content-length");
  return new Response(html, { status: answer.status, headers });
}
