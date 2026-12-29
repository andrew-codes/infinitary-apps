import { createHash } from "node:crypto";
import { frameCsp } from "@shared/plugins/containment";
import { guardFrameScripts } from "@shared/plugins/frameBodyGuard";
import { FRAME_BRIDGE_SCRIPT } from "@shared/plugins/frameScript";
import { CLASSIC_WEBRTC_GUARD, MODULE_WEBRTC_GUARD } from "@shared/plugins/frameWebRtc";
import { describe, expect, it } from "vitest";
import { FrameMountRegistry } from "./frameMounts";

/**
 * Formal verification (property test), INF-14701's rule: "every script a
 * card's frame lets run opens with the WebRTC guard, and every script the
 * card's author wrote to run still runs, behind the guard". A card's own
 * script could otherwise run any pinned text again in a frame it makes,
 * where nothing deleted `RTCPeerConnection` first. So for any card markup:
 * the frame pins exactly the author's runnable inline scripts, each with
 * its guard written in, and nothing else beside the bridge, which opens
 * with the guard too; and the served markup carries each of those scripts
 * guarded, where it was, with every other byte as the author wrote it.
 *
 * Why a property test: card markup is unbounded text, too many cases to run
 * every one, and the rule is about the values the host serves, not an
 * order of events a spec check would explore. The expected markup and pins
 * are built by the generator from what it put in each script (the HTML
 * standard's script types, written out below), never by the code under test.
 */

const SEED = 0x14701;
const RUNS = 600;

/** A small fixed-seed generator (mulberry32), so every run tries the same cases. */
function random(seed: number) {
  let state = seed >>> 0;
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const int = (below: number) => Math.floor(next() * below);
  const pick = <T>(items: readonly T[]): T => items[int(items.length)] as T;
  return { int, pick };
}

type Random = ReturnType<typeof random>;

const sha256 = (text: string) =>
  `sha256-${createHash("sha256").update(text, "utf8").digest("base64")}`;

/** Attributes a browser runs as a classic script (HTML standard, "prepare the script element"). */
const CLASSIC_ATTRIBUTES = [
  "",
  ' type=""',
  ' type="text/javascript"',
  " type=' TEXT/JavaScript '",
  ' type="application/ecmascript"',
  " type=text/x-javascript",
  ' language="javascript"',
  ' language=""',
  ' language="JavaScript1.2"',
  ' type="text/livescript" language="vbscript"',
  ' type="" language="vbscript"',
] as const;

/** Attributes a browser runs as a module. */
const MODULE_ATTRIBUTES = [' type="module"', " type=Module", ' type=" module "'] as const;

/** Attributes that make a data block, which no browser runs. */
const DATA_ATTRIBUTES = [
  ' type="application/json"',
  ' type="importmap"',
  ' type="speculationrules"',
  ' type="text/plain"',
  ' type="text/javascript; charset=utf-8"',
  ' type="text/babel"',
  ' language="vbscript"',
  ' type="text/plain" type=""',
] as const;

/** Attributes that ride beside the type, as a card's author writes them. */
const OTHER_ATTRIBUTES = ["", ' id="chart"', ' data-note="a>b"', " defer", ' class="x" nonce="n"'];

/** Words around the scripts, with characters of every UTF-16 width before them. */
const WORDS = [
  "<p>The harbour opens at six.</p>",
  "<p>潮汐 😀 Ünïcode</p>",
  '<div data-x="<script>not()</script>">quoted</div>',
  "<!-- <script>commented()</script> -->",
  "<textarea><script>shown()</script></textarea>",
  "<title><script>titled()</script></title>",
  "<input value='</script>'>",
  "",
] as const;

/** A script's own text: [what the author wrote, what the guarded text reads, before line endings]. */
type Text = { raw: string; guarded: string };

/** Lines a script carries after its opening, CRLF and lone CR included. */
const BODIES = [
  "draw();",
  "x = 1;\r\ny = 2;\r",
  'const close = "</p></div>";',
  "/* a */ document.title = 'tide'",
  "\n\n  run()\n",
  "'use strict'.length;",
  "label: { break label; }",
] as const;

function classicText(r: Random): Text {
  const body = r.pick(BODIES);
  // A leading directive keeps its place, and the guard follows it; anything else gets the guard first.
  const opening = r.pick([
    { raw: "", guarded: CLASSIC_WEBRTC_GUARD },
    { raw: '"use strict";', guarded: `"use strict";${CLASSIC_WEBRTC_GUARD}` },
    { raw: "'use strict' ;", guarded: `'use strict' ;${CLASSIC_WEBRTC_GUARD}` },
    { raw: '"use strict"\n', guarded: `"use strict";${CLASSIC_WEBRTC_GUARD}\n` },
    { raw: "'use strict'\r\n", guarded: `'use strict';${CLASSIC_WEBRTC_GUARD}\r\n` },
    {
      raw: '  // tide\n/* chart */ "use strict";',
      guarded: `  // tide\n/* chart */ "use strict";${CLASSIC_WEBRTC_GUARD}`,
    },
    // Not a directive: the string is part of a longer expression, or not the directive's spelling.
    { raw: '"use strict" + ', guarded: `${CLASSIC_WEBRTC_GUARD}"use strict" + ` },
    { raw: '"use  strict";', guarded: `${CLASSIC_WEBRTC_GUARD}"use  strict";` },
  ]);
  return { raw: opening.raw + body, guarded: opening.guarded + body };
}

function moduleText(r: Random): Text {
  const raw = r.pick([
    "function globalThis() {}\nrun();",
    '"use strict";\nimport.meta.url;',
    r.pick(BODIES),
    "export const tide = 6;",
  ]);
  return { raw, guarded: MODULE_WEBRTC_GUARD + raw };
}

type Part = { markup: string; served: string; pins: string[] };

const normalized = (text: string) => text.replace(/\r\n?/g, "\n");

/** One script, with the markup the frame should serve for it and the texts it should pin. */
function scriptPart(r: Random): Part {
  const tag = r.pick(["script", "script", "SCRIPT"]);
  const other = r.pick(OTHER_ATTRIBUTES);
  const wrap = (attributes: string, text: string) =>
    `<${tag}${attributes}${other}>${text}</${tag}>`;
  switch (r.int(7)) {
    case 0:
    case 1: {
      const attributes = r.pick(CLASSIC_ATTRIBUTES);
      const text = classicText(r);
      return {
        markup: wrap(attributes, text.raw),
        served: wrap(attributes, text.guarded),
        pins: [normalized(text.guarded)],
      };
    }
    case 2: {
      const attributes = r.pick(MODULE_ATTRIBUTES);
      const text = moduleText(r);
      return {
        markup: wrap(attributes, text.raw),
        served: wrap(attributes, text.guarded),
        pins: [normalized(text.guarded)],
      };
    }
    case 3: {
      // A data block is the card's to read: served as written, never pinned.
      const text = r.pick([
        '{"rows":[1,2]}',
        'new RTCPeerConnection({iceServers:[{urls:"stun:x"}]})',
      ]);
      const markup = wrap(r.pick(DATA_ATTRIBUTES), text);
      return { markup, served: markup, pins: [] };
    }
    case 4: {
      // A script with src loads nothing under the frame's policy, and an empty one runs nothing.
      const markup = r.pick([
        `<${tag}${r.pick(CLASSIC_ATTRIBUTES)} src="https://example.com/x.js"${other}></${tag}>`,
        `<script src="x.js">inline()</script>`,
        wrap(r.pick([...CLASSIC_ATTRIBUTES, ...MODULE_ATTRIBUTES]), ""),
      ]);
      return { markup, served: markup, pins: [] };
    }
    case 5: {
      // An SVG script runs as a classic one; its text is its markup with character references decoded.
      const decoded = r.int(2) === 0;
      const raw = decoded ? "if (1 &lt; 2) draw();" : "draw();";
      const text = decoded ? "if (1 < 2) draw();" : raw;
      return {
        markup: `<svg viewBox="0 0 10 10"><script>${raw}</script></svg>`,
        served: `<svg viewBox="0 0 10 10"><script>${CLASSIC_WEBRTC_GUARD}${raw}</script></svg>`,
        pins: [CLASSIC_WEBRTC_GUARD + text],
      };
    }
    default: {
      // A template's script runs once a body's script puts a copy of it in the page.
      const text = classicText(r);
      return {
        markup: `<template><p>row</p><script>${text.raw}</script></template>`,
        served: `<template><p>row</p><script>${text.guarded}</script></template>`,
        pins: [normalized(text.guarded)],
      };
    }
  }
}

function cardMarkup(r: Random): Part {
  const parts: Part[] = [];
  const count = r.int(6);
  for (let index = 0; index < count; index += 1) {
    const words = r.pick(WORDS);
    parts.push({ markup: words, served: words, pins: [] }, scriptPart(r));
  }
  const tail = r.pick(WORDS);
  parts.push({ markup: tail, served: tail, pins: [] });
  return {
    markup: parts.map((part) => part.markup).join(""),
    served: parts.map((part) => part.served).join(""),
    pins: parts.flatMap((part) => part.pins),
  };
}

/** The rule's own reading of a guarded text: the guard comes first, or right after a `"use strict"` directive. */
function opensWithGuard(text: string): boolean {
  if (text.startsWith(CLASSIC_WEBRTC_GUARD) || text.startsWith(MODULE_WEBRTC_GUARD)) return true;
  const directive =
    /^(?:\s|\/\/[^\n]*|\/\*[\s\S]*?\*\/)*(["'])use strict\1[ \t]*;/.exec(text)?.[0] ?? null;
  return directive !== null && text.slice(directive.length).startsWith(CLASSIC_WEBRTC_GUARD);
}

describe("every script a card's frame lets run opens with the WebRTC guard", () => {
  it("the bridge, the one script the host adds to every frame, opens with it", () => {
    expect(opensWithGuard(FRAME_BRIDGE_SCRIPT)).toBe(true);
  });

  it(`across ${RUNS} generated card bodies (seed ${SEED})`, () => {
    const r = random(SEED);
    let pinned = 0;
    for (let run = 0; run < RUNS; run += 1) {
      const card = cardMarkup(r);
      const guarded = guardFrameScripts(card.markup);
      // The phone's card view serves and pins exactly these (ios/Infinitary/CardRuntime/cardHost.ts).
      expect(guarded, card.markup).toEqual({
        html: card.served,
        scripts: card.pins,
        webAssembly: false,
      });
      for (const text of guarded.scripts) expect(opensWithGuard(text), text).toBe(true);
      // The desktop's card mount serves the same markup and pins the same texts, beside the bridge.
      const mounts = new FrameMountRegistry({ newId: () => "card" });
      mounts.mount({
        title: "Card",
        theme: "dark",
        style: "",
        template: { html: card.markup },
        kind: "card",
      });
      const served = mounts.cardDocument("card");
      expect(served?.csp, card.markup).toBe(frameCsp([...new Set(card.pins.map(sha256))]));
      expect(served?.body, card.markup).toContain(card.served);
      pinned += card.pins.length;
    }
    // The generator reached runnable scripts, not only data blocks and words.
    expect(pinned).toBeGreaterThan(RUNS);
  });
});
