import { createHash } from "node:crypto";
import { cardLibraryNames, LIBRARY_LOADER_SCRIPT } from "@shared/plugins/frameBodyGuard";
import { CLASSIC_WEBRTC_GUARD } from "@shared/plugins/frameWebRtc";
import { describe, expect, it } from "vitest";
import { keptLibraryName } from "../../../tests/helpers/cardLibraryFixture";
import { pickFrom, seededRandom } from "../../../tests/helpers/seededRandom";
import { FrameMountRegistry } from "./frameMounts";

/**
 * Formal verification (property test), the rules of a card's own code and
 * binary files (INF-17658's plan, section 3: "WebAssembly only in a card that
 * names such a file", "only names in the card's own body are answered", "pins
 * its hash as for inline scripts"):
 *
 * 1. WebAssembly is allowed only in a card whose body names a kept binary
 *    file, and no other source of its policy changes for any body.
 * 2. The files a frame is given are exactly those its own body names.
 * 3. The code that runs is exactly the kept file's text behind the guard.
 *
 * Why a property test: a body and a library are unbounded text, too many
 * cases to run every one, and the rules are about the values the host serves,
 * not an order of events. Each expected value is what the generator wrote
 * into the body, never read back by the code under test.
 */

const SEED = 0x17696;
const RUNS = 500;

const sha256 = (text: string) =>
  `'sha256-${createHash("sha256").update(text, "utf8").digest("base64")}'`;

/** Openings a library may have, with where the guard goes: after a `"use strict"` directive, or first. */
const OPENINGS = [
  { raw: "", guarded: CLASSIC_WEBRTC_GUARD },
  { raw: '"use strict";', guarded: `"use strict";${CLASSIC_WEBRTC_GUARD}` },
  { raw: "/* tide 1.4 */\n", guarded: `${CLASSIC_WEBRTC_GUARD}/* tide 1.4 */\n` },
] as const;

/** Lines a bundler keeps, each a text a page's parser, a JSON block or a line ending rule could change. */
const LINES = [
  'var close = "</script><script>not()</script>";',
  "// <!-- <script> ]]>\r\nvar tide = 6;",
  'var words = "潮汐 😀 \u2028\u2029 \\u003c &amp; &lt;";',
  "var one = 1;\rvar two = 2;\n",
  "var pattern = /<\\/script/i;",
  'var nul = "\u0000\u0007";',
] as const;

const CODE_TAGS = [
  (src: string) => `<script src="${src}"></script>`,
  (src: string) => `<SCRIPT SRC='${src}'></SCRIPT>`,
  (src: string) => `<script type="text/javascript" id="lib" src="${src}">ignored()</script>`,
  (src: string) => `<figure><script src=${src}></script></figure>`,
] as const;

const BINARY_TAGS = [
  (src: string) => `<script type="application/octet-stream" src="${src}"></script>`,
  (src: string) => `<script src='${src}' type=" Application/Octet-Stream "></script>`,
  (src: string) => `<div><script type=application/octet-stream src=${src}></script></div>`,
] as const;

/** Markup that holds a kept file's address and names no file: words, other tags and near-miss addresses. */
const NEAR_MISSES = [
  (js: string, bin: string) => `<!-- <script src="app-frame://code/${js}"></script> ${bin} -->`,
  (_: string, bin: string) =>
    `<textarea><script type="application/octet-stream" src="app-frame://binary/${bin}"></script></textarea>`,
  (_: string, bin: string) =>
    `<p title='<script type="application/octet-stream" src="app-frame://binary/${bin}">'>app-frame://binary/${bin}</p>`,
  (_: string, bin: string) => `<script src="app-frame://binary/${bin}"></script>`,
  (js: string) => `<script type="application/octet-stream" src="app-frame://code/${js}"></script>`,
  (_: string, bin: string) =>
    `<script type="application/json" src="app-frame://binary/${bin}"></script>`,
  (_: string, bin: string) =>
    `<script type="application/octet-stream" src="app-frame://binary/${bin}?again"></script>`,
  (_: string, bin: string) =>
    `<script type="application/octet-stream" src="app-frame://binary/x/../${bin}"></script>`,
  (_: string, bin: string) =>
    `<script type="application/octet-stream" src="app-frame://binary/${bin.replace(/[0-9a-f]{32}/, (hex) => hex.toUpperCase().replace(/\d/g, "A"))}"></script>`,
  (js: string) =>
    `<script type="application/octet-stream" src="app-frame://binary/${js}"></script>`,
  (_: string, bin: string) => `<script src="app-frame://code/${bin}"></script>`,
  (js: string) => `<script type="module" src="app-frame://code/${js}"></script>`,
  (js: string) => `<script src="https://example.com/${js}"></script>`,
  (_: string, bin: string) => `<img src="app-frame://binary/${bin}" alt="">`,
] as const;

function policy(csp: string): Map<string, string> {
  return new Map(
    csp.split(";").map((part) => {
      const [name = "", ...sources] = part.trim().split(/\s+/);
      return [name, sources.join(" ")];
    }),
  );
}

/** The served scripts' texts and the data block before each, as the page's parser reads them. */
const BLOCK = /<script type="application\/json">([^<]*)<\/script><script>([^<]*)<\/script>/g;

describe("a card's own code and binary files", () => {
  it(`keeps its three rules across ${RUNS} generated bodies (seed ${SEED})`, async () => {
    const next = seededRandom(SEED);
    let engines = 0;
    let libraries = 0;
    let plain = 0;
    for (let run = 0; run < RUNS; run += 1) {
      const kept = new Map<string, Buffer>();
      const library = () => {
        const opening = pickFrom(next, OPENINGS);
        const lines = Array.from({ length: 1 + Math.floor(next() * 3) }, () =>
          pickFrom(next, LINES),
        );
        const rest = `${lines.join("\n")}\n// ${run}.${kept.size}`;
        const bytes = Buffer.from(opening.raw + rest, "utf8");
        const name = keptLibraryName("t1", bytes, "js");
        kept.set(name, bytes);
        return { name, runs: opening.guarded + rest };
      };
      const binary = () => keptLibraryName("t1", `engine ${run} ${next()}`, "bin");
      const parts: string[] = ["<p>Tide.</p>"];
      const code: { name: string; runs: string }[] = [];
      const named: string[] = [];
      for (let at = Math.floor(next() * 6); at > 0; at -= 1) {
        const kind = Math.floor(next() * 4);
        if (kind === 0) {
          const one = code.length > 0 && next() < 0.2 ? pickFrom(next, code) : library();
          code.push(one);
          parts.push(pickFrom(next, CODE_TAGS)(`app-frame://code/${one.name}`));
        } else if (kind === 1) {
          const name = named.length > 0 && next() < 0.2 ? pickFrom(next, named) : binary();
          named.push(name);
          parts.push(pickFrom(next, BINARY_TAGS)(`app-frame://binary/${name}`));
        } else {
          parts.push(pickFrom(next, NEAR_MISSES)(library().name, binary()));
        }
      }
      const html = parts.join("\n");
      const read: string[] = [];
      const mounts = new FrameMountRegistry({
        newId: () => "card",
        library: async (name) => {
          read.push(name);
          return kept.get(name) as Buffer;
        },
      });
      const page = { title: "Card", theme: "dark", style: "", kind: "card" } as const;
      await mounts.mountCard({ ...page, template: { html } });
      const served = mounts.cardDocument("card");
      const without = new FrameMountRegistry({ newId: () => "card" });
      without.mount({ ...page, template: { html: "<script></script>" } });
      const usual = policy(without.cardDocument("card")?.csp ?? "");
      const now = policy(served?.csp ?? "");

      // Rule 1: the policy is the usual card's, plus this body's hashes, plus WebAssembly for a named binary file.
      const pins = code.length > 0 ? [LIBRARY_LOADER_SCRIPT, ...code.map((one) => one.runs)] : [];
      const sources = new Set((now.get("script-src") ?? "").split(" "));
      expect(sources, html).toEqual(
        new Set([
          ...(usual.get("script-src") ?? "").split(" "),
          ...pins.map(sha256),
          ...(named.length > 0 ? ["'wasm-unsafe-eval'"] : []),
        ]),
      );
      now.delete("script-src");
      usual.delete("script-src");
      expect(now, html).toEqual(usual);

      // Rule 2: only the files the body names, each once, whatever addresses its words hold.
      expect(cardLibraryNames(html), html).toEqual({
        code: [...new Set(code.map((one) => one.name))],
        binary: [...new Set(named)],
      });
      expect(read, html).toEqual([...new Set(code.map((one) => one.name))]);

      // Rule 3: each library's place holds its exact text behind the guard, and the loader that runs it.
      const blocks = [...(served?.body ?? "").matchAll(BLOCK)];
      expect(
        blocks.map(([, text = ""]) => JSON.parse(text)),
        html,
      ).toEqual(code.map((one) => one.runs));
      for (const [, , loader] of blocks) expect(loader).toBe(LIBRARY_LOADER_SCRIPT);

      engines += named.length > 0 ? 1 : 0;
      libraries += code.length;
      plain += named.length === 0 && parts.length > 1 ? 1 : 0;
    }
    // The generator reached bodies with engines, with libraries, and with neither engine.
    expect(engines).toBeGreaterThan(RUNS / 5);
    expect(libraries).toBeGreaterThan(RUNS / 5);
    expect(plain).toBeGreaterThan(RUNS / 5);
  });
});
