import { createHash } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { parseArgs } from "node:util";
import { gzipSync } from "node:zlib";
import { build, type Plugin } from "vite";
import { inlineCatalogPlugin } from "./generate-messages.ts";
import { REPO_ROOT } from "./moduleRunner.ts";

/**
 * Builds the page a shared card's link opens (docs/card-links.md, "The page's bundle"): the page, the card frame's
 * first page, their scripts and styles, the design system's typefaces and the headers each must be served with, as one
 * folder; then, for a release, that folder as `share-page-<version>.tar.gz` and its checksum, which the share service's
 * repository serves.
 *
 *   node scripts/build-share-page.ts --out <folder> [--archive <folder> --version <version>] [--page-origin ...] [--frame-origin ...]
 *     [--service ...] [--turnstile-script ...] [--turnstile-site ...]
 *
 * Without options it builds the published page's addresses. A test build names its own local addresses.
 */

/** Where the published page and the card's frame live; two addresses, so the card shares nothing with the page. */
export const SHARE_PAGE_ORIGIN = "https://share.getinfinitary.com";
export const SHARE_FRAME_ORIGIN = "https://share-frame.getinfinitary.com";
export const TURNSTILE_SCRIPT = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
/**
 * The public site key of the Turnstile widget made for `SHARE_FRAME_ORIGIN`'s host alone, where `check.html` runs it
 * (docs/card-links.md, "The bot check, limits and Report"). Cloudflare refuses the widget on any other host, so a
 * build for other addresses passes its own key. The widget's secret key is kept only by the share service, never here.
 */
export const TURNSTILE_SITE = "0x4AAAAAAG0qJH7x1JTiMl-k";

export type SharePageOptions = {
  out: string;
  pageOrigin: string;
  frameOrigin: string;
  /** The share service's address; empty for the page's own. */
  service: string;
  turnstileScript: string;
  turnstileSite: string;
};

function originOf(address: string): string {
  return new URL(address).origin;
}

/** The headers each part of the bundle is served with, in the `_headers` form Cloudflare's static assets read. */
export function shareHeaders(options: SharePageOptions): string {
  const service = options.service ? originOf(options.service) : options.pageOrigin;
  const live = service.replace(/^http/, "ws");
  const turnstile = originOf(options.turnstileScript);
  const page = [
    "default-src 'none'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "font-src 'self'",
    "img-src 'self' data: blob:",
    `connect-src 'self' ${service} ${live}`,
    // Only the frame's first page: a card that navigates its frame anywhere else is refused by this page's policy.
    `frame-src ${options.frameOrigin}/frame.html ${options.frameOrigin}/check.html`,
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'",
  ].join("; ");
  // The frame's own policy is the outer bound; the card's document narrows it to the scripts it names by hash.
  const frame = [
    "default-src 'none'",
    "script-src 'unsafe-inline'",
    "style-src 'unsafe-inline'",
    "font-src data:",
    "img-src data: blob:",
    "media-src data: blob:",
    "base-uri 'none'",
    "form-action 'none'",
    `frame-ancestors ${options.pageOrigin}`,
  ].join("; ");
  // The bot check alone, at the frame's address: Turnstile's script and frames, and nothing of the page's.
  const check = [
    "default-src 'none'",
    `script-src 'unsafe-inline' ${turnstile}`,
    `frame-src ${turnstile}`,
    `connect-src ${turnstile}`,
    `img-src ${turnstile} data:`,
    "style-src 'unsafe-inline'",
    "base-uri 'none'",
    "form-action 'none'",
    `frame-ancestors ${options.pageOrigin}`,
  ].join("; ");
  return [
    "/*",
    "  X-Robots-Tag: noindex, nofollow, noarchive",
    "  Referrer-Policy: no-referrer",
    "  X-Content-Type-Options: nosniff",
    // No Cross-Origin-Opener-Policy: it makes a first visit swap processes, and WebKit can drop the visit midway and
    // leave the page blank (WebKit bug 325840). Every link here opens with noopener, and the page takes messages only
    // from its own frames, so an opener gets a window it can only point elsewhere, as it can any link it opens.
    "/c/*",
    `  Content-Security-Policy: ${page}`,
    "  Cache-Control: no-store",
    "/frame.html",
    `  Content-Security-Policy: ${frame}`,
    "  Cross-Origin-Resource-Policy: same-origin",
    // A resource hint's connection is outside every policy above; the page also takes hints out of the card.
    "  X-DNS-Prefetch-Control: off",
    "  Connection-Allowlist: ()",
    "/check.html",
    `  Content-Security-Policy: ${check}`,
    "/assets/*",
    "  Cache-Control: public, max-age=31536000, immutable",
    "/fonts/*",
    "  Cache-Control: public, max-age=31536000, immutable",
    "",
  ].join("\n");
}

/** Writes the page's addresses into its pages, where they read them. */
function addresses(options: SharePageOptions): Plugin {
  const values: Record<string, string> = {
    INF_PAGE_ORIGIN: options.pageOrigin,
    INF_SERVICE: options.service,
    INF_FRAME_ORIGIN: options.frameOrigin,
    INF_TURNSTILE_SCRIPT: options.turnstileScript,
    INF_TURNSTILE_SITE: options.turnstileSite,
  };
  return {
    name: "share-page-addresses",
    transformIndexHtml(html) {
      return html.replace(/%(INF_[A-Z_]+)%/g, (whole, name: string) => {
        const value = values[name];
        if (value === undefined) throw new Error(`The share page names ${whole}, which the build does not fill`);
        return value.replaceAll("&", "&amp;").replaceAll('"', "&quot;");
      });
    },
  };
}

export async function buildSharePage(options: SharePageOptions, observers: readonly Plugin[] = []): Promise<void> {
  const root = join(REPO_ROOT, "src/share-page");
  rmSync(options.out, { recursive: true, force: true });
  await build({
    configFile: false,
    root,
    // The page opens at /c/<id>, so everything it loads is named from the address's root.
    base: "/",
    logLevel: "warn",
    // The page speaks the reader's language from its first draw, so each retained message includes every language.
    plugins: [inlineCatalogPlugin(REPO_ROOT), addresses(options), ...observers],
    resolve: { alias: { "@shared": join(REPO_ROOT, "src/shared") } },
    build: {
      outDir: options.out,
      emptyOutDir: true,
      target: ["chrome111", "edge111", "firefox114", "safari16.4"],
      modulePreload: false,
      // Every asset stays a file of its own: the page's policy reads fonts only from its own address (font-src 'self'),
      // so a small typeface inlined as a data: address would be refused.
      assetsInlineLimit: 0,
      reportCompressedSize: false,
      rollupOptions: {
        input: {
          index: join(root, "index.html"),
          frame: join(root, "frame.html"),
          check: join(root, "check.html"),
        },
      },
    },
  });
  // The card's frame carries the typefaces inside its document; the page reads them from here to put them there.
  const fonts = join(REPO_ROOT, "src/renderer/src/design/assets/fonts");
  mkdirSync(join(options.out, "fonts"), { recursive: true });
  for (const name of readdirSync(fonts).filter((file) => file.endsWith(".woff2")))
    writeFileSync(join(options.out, "fonts", name), readFileSync(join(fonts, name)));
  writeFileSync(join(options.out, "_headers"), shareHeaders(options));
}

function files(folder: string): string[] {
  return readdirSync(folder, { recursive: true, encoding: "utf8" })
    .filter((name) => statSync(join(folder, name)).isFile())
    .map((name) => name.split("\\").join("/"))
    .sort();
}

/**
 * The folder as a gzipped tar of plain files, the same bytes for the same files on any computer: names in order, no
 * owner, a fixed time and mode, so the checksum names the page's contents alone.
 */
export function archive(folder: string): Buffer {
  const blocks: Buffer[] = [];
  const field = (header: Buffer, at: number, length: number, value: string) => header.write(value, at, length, "ascii");
  for (const name of files(folder)) {
    const bytes = readFileSync(join(folder, name));
    if (Buffer.byteLength(name) > 100) throw new Error(`${name} is too long a name for the page's archive`);
    const header = Buffer.alloc(512);
    field(header, 0, 100, name);
    field(header, 100, 8, "0000644\0");
    field(header, 108, 8, "0000000\0");
    field(header, 116, 8, "0000000\0");
    field(header, 124, 12, `${bytes.length.toString(8).padStart(11, "0")}\0`);
    field(header, 136, 12, "00000000000\0");
    field(header, 148, 8, "        ");
    field(header, 156, 1, "0");
    field(header, 257, 8, "ustar\u000000");
    let sum = 0;
    for (const byte of header) sum += byte;
    field(header, 148, 8, `${sum.toString(8).padStart(6, "0")}\0 `);
    blocks.push(header, bytes, Buffer.alloc((512 - (bytes.length % 512)) % 512));
  }
  blocks.push(Buffer.alloc(1024));
  return gzipSync(Buffer.concat(blocks), { level: 9 });
}

/** Writes `share-page-<version>.tar.gz` and its `.sha256`, in the form `shasum -a 256` writes, beside the folder. */
export function writeArchive(folder: string, into: string, version: string): { name: string; sha256: string } {
  const name = `share-page-${version}.tar.gz`;
  const bytes = archive(folder);
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  mkdirSync(into, { recursive: true });
  writeFileSync(join(into, name), bytes);
  writeFileSync(join(into, `${name}.sha256`), `${sha256}  ${name}\n`);
  return { name, sha256 };
}

if (import.meta.main) {
  const { values } = parseArgs({
    options: {
      out: { type: "string", default: join(REPO_ROOT, "out/share-page") },
      archive: { type: "string" },
      version: { type: "string" },
      "page-origin": { type: "string", default: SHARE_PAGE_ORIGIN },
      "frame-origin": { type: "string", default: SHARE_FRAME_ORIGIN },
      service: { type: "string", default: "" },
      "turnstile-script": { type: "string", default: TURNSTILE_SCRIPT },
      "turnstile-site": { type: "string", default: TURNSTILE_SITE },
    },
  });
  const options: SharePageOptions = {
    out: values.out,
    pageOrigin: originOf(values["page-origin"]),
    frameOrigin: originOf(values["frame-origin"]),
    service: values.service,
    turnstileScript: values["turnstile-script"],
    turnstileSite: values["turnstile-site"],
  };
  await buildSharePage(options);
  console.log(`Built the share page in ${relative(process.cwd(), options.out) || "."}`);
  if (values.archive) {
    const version = values.version ?? (JSON.parse(readFileSync(join(REPO_ROOT, "package.json"), "utf8")).version as string);
    const written = writeArchive(options.out, values.archive, version);
    console.log(`${written.sha256}  ${written.name}`);
  }
}
