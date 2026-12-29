import { FRAME_BRIDGE_VERSION } from "@shared/plugins/bridge";
import { frameCsp } from "@shared/plugins/containment";
import { buildFrameDocument } from "@shared/plugins/frameDocument";
import { WEBKIT_HIGHLIGHT_DELAY_MS } from "@shared/plugins/framePressScript";
import { expect, test } from "vitest";
import { commands, userEvent } from "vitest/browser";
import { cardStylesheet } from "../../src/renderer/src/cards/prototypeSrcdoc";

/**
 * INF-16998's approved plan: every marked Before and After pair opens as one
 * picture split by a line, a still tap opens the viewer on After, and a
 * shorter picture's "ends here" words show only where they fit. The line
 * follows a hover and stays where the pointer left it, and moves by the keys
 * and a sideways finger. Through the
 * real bridge script and card stylesheet in a sandboxed frame, with the
 * browser's own touch input; the test plays the host as FrameController does
 * and records every `image` message the frame posts.
 *
 * The body's own inline script, between a pair's pictures, stands where the
 * parser stops mid-body: the frame then runs its pending work, as it does
 * when a large card arrives in pieces, while only part of the pair is parsed.
 */

const FRAME = "compare-pair-card";

/** A still picture of `w` by `h` pixels, named by its alt. */
const picture = (alt: string, w: number, h: number, fill: string) =>
  `<img alt="${alt}" src="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='${w}' height='${h}'%3E%3Crect width='${w}' height='${h}' fill='%23${fill}'/%3E%3C/svg%3E">`;

const PAUSE = "window.paused = (window.paused || 0) + 1;";

const BODY = `
  <figure id="split" data-inf-compare>${picture("Split before", 400, 200, "2a8fbd")}<script>${PAUSE}</script>${picture("Split after", 400, 200, "bd8f2a")}</figure>
  <table id="rows" data-inf-compare><thead><tr><th>Before</th><th>After</th></tr></thead><tbody>
    <tr><td>${picture("Row one before", 400, 200, "2a8fbd")}</td><td>${picture("Row one after", 400, 200, "bd8f2a")}</td></tr>
    <script>${PAUSE}</script>
    <tr><td>${picture("Row two before", 400, 200, "2a8fbd")}</td><td>${picture("Row two after", 400, 200, "bd8f2a")}</td></tr>
  </tbody></table>
  <figure id="thin" data-inf-compare>${picture("Thin before", 400, 200, "2a8fbd")}${picture("Thin after", 400, 190, "bd8f2a")}</figure>
  <figure id="wide" data-inf-compare>${picture("Wide before", 400, 200, "2a8fbd")}${picture("Wide after", 400, 100, "bd8f2a")}</figure>`;

/**
 * The card's own script swallows every click the browser sends, as an
 * iPhone's or iPad's WebKit sends none for a press held past its press
 * moment; a click the bridge makes for the press is not trusted and passes.
 */
const SCRIPT = `window.addEventListener("click", function (event) {
  if (event.isTrusted) { event.preventDefault(); event.stopImmediatePropagation(); }
}, true);`;

type Heard = { type: string; index?: number; pictures?: { alt: string }[] };

async function scriptHash(script: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(script));
  return `sha256-${btoa(String.fromCharCode(...new Uint8Array(digest)))}`;
}

function inFrame<T, A>(read: (argument: A) => T, argument: A): Promise<Awaited<T>> {
  return commands.evaluateInFrame(FRAME, read.toString(), argument) as Promise<Awaited<T>>;
}

/**
 * Draws the card with no mouse resting on it, and with its own
 * click-swallowing script unless the test needs the browser's clicks.
 */
async function mounted(script = SCRIPT): Promise<Heard[]> {
  await commands.parkMouse();
  const heard: Heard[] = [];
  const frame = document.createElement("iframe");
  frame.name = FRAME;
  frame.setAttribute("sandbox", "allow-scripts");
  frame.style.cssText = "width:600px;height:1600px;border:0";
  addEventListener("message", (event) => {
    if (event.source !== frame.contentWindow) return;
    const data = event.data as Heard & { document?: unknown };
    heard.push(data);
    if (data.type === "ready") {
      const post = (message: object) =>
        frame.contentWindow?.postMessage({ fm: FRAME_BRIDGE_VERSION, ...message }, "*");
      post({ type: "keys", pictures: true, escape: false });
      post({ type: "initialize", document: data.document });
    }
  });
  frame.srcdoc = buildFrameDocument({
    csp: frameCsp([await scriptHash(PAUSE), await scriptHash(script)]),
    theme: "dark",
    style: cardStylesheet(),
    html: BODY,
    script,
  });
  document.body.replaceChildren(frame);
  await expect
    .poll(() => inFrame(() => document.querySelectorAll(".inf-compare").length, null))
    .toBe(5);
  return heard;
}

const SPLIT = "#split .inf-compare-stage";
const WIDE = "#wide .inf-compare-stage";

/** Where the line of the pair `stage` finds stands, as a screen reader hears it. */
const lineAt = (stage: string) =>
  inFrame((selector) => {
    const element = document.querySelector(selector);
    return {
      now: element?.getAttribute("aria-valuenow"),
      text: element?.getAttribute("aria-valuetext"),
    };
  }, stage);
const line = (before: number) => ({
  now: String(before),
  text: `Before ${before}%, After ${100 - before}%`,
});

/** The After or Before picture each `image` message asked the viewer to open. */
const viewed = (heard: Heard[]) =>
  heard
    .filter((message) => message.type === "image")
    .map((message) => message.pictures?.[message.index ?? -1]?.alt);

test("a pair the parser stopped inside still opens as one picture, and its table loses its header only once every row is drawn", async () => {
  await mounted();
  const read = await inFrame(
    () => ({
      paused: (window as unknown as { paused: number }).paused,
      split: document.querySelectorAll("#split .inf-compare-stage").length,
      rows: document.querySelectorAll("#rows [data-inf-compare-cell] .inf-compare-stage").length,
      head: (document.querySelector("#rows thead") as HTMLElement).hidden,
    }),
    null,
  );
  expect(read).toEqual({ paused: 2, split: 1, rows: 2, head: true });
});

test("a shorter picture's end words show only where the gap holds them whole", async () => {
  await mounted();
  const ends = await inFrame(
    () =>
      ["thin", "wide"].map((id) => {
        const stage = document.querySelector(`#${id} .inf-compare-stage`) as HTMLElement;
        const note = document.querySelector(
          `#${id} [data-inf-compare-side="after"] .inf-compare-ends`,
        ) as HTMLElement;
        const box = note.getBoundingClientRect();
        const room = stage.getBoundingClientRect();
        return { id, shown: !note.hidden, inside: box.bottom <= room.bottom && box.height > 0 };
      }),
    null,
  );
  // 400 by 190 under 400 by 200 leaves a 10 px gap, too thin for a line of words;
  // 400 by 100 leaves 100 px.
  expect(ends).toEqual([
    { id: "thin", shown: false, inside: false },
    { id: "wide", shown: true, inside: true },
  ]);
});

test("a finger held still on a pair past WebKit's press moment opens the viewer on After", async () => {
  const heard = await mounted();
  await commands.holdTouchInFrame(
    FRAME,
    "#split .inf-compare-stage",
    WEBKIT_HIGHLIGHT_DELAY_MS + 180,
  );
  await expect.poll(() => viewed(heard)).toEqual(["Split after"]);
});

test("a hover moves the line with no press and leaves it there, a press that moves it is no click, and a still click opens After", async () => {
  const heard = await mounted("");
  await commands.mousePathInFrame(FRAME, SPLIT, [
    { x: 0.5, y: 0.5 },
    { x: 0.3, y: 0.5 },
    { x: 0.2, y: 0.5 },
  ]);
  await expect.poll(() => lineAt(SPLIT)).toEqual(line(20));
  await commands.mousePathInFrame(FRAME, SPLIT, [
    { x: 0.2, y: -0.4 },
    { x: 0.9, y: -0.4 },
  ]);
  await new Promise((done) => setTimeout(done, 300));
  expect(await lineAt(SPLIT)).toEqual(line(20));
  expect(await lineAt(WIDE)).toEqual(line(50));
  await commands.mousePathInFrame(
    FRAME,
    SPLIT,
    [
      { x: 0.5, y: 0.5 },
      { x: 0.6, y: 0.5 },
      { x: 0.8, y: 0.5 },
    ],
    true,
  );
  await expect.poll(() => lineAt(SPLIT)).toEqual(line(80));
  await new Promise((done) => setTimeout(done, 300));
  expect(viewed(heard)).toEqual([]);
  await commands.mousePathInFrame(FRAME, SPLIT, [{ x: 0.5, y: 0.5 }], true);
  await expect.poll(() => viewed(heard)).toEqual(["Split after"]);
});

test("arrows move the line 10%, Shift and an arrow 2%, Home shows all After and End all Before", async () => {
  await mounted("");
  await inFrame((selector) => document.querySelector<HTMLElement>(selector)?.focus(), SPLIT);
  for (const [keys, before] of [
    ["{Home}", 0],
    ["{ArrowRight}", 10],
    ["{Shift>}{ArrowRight}{/Shift}", 12],
    ["{End}", 100],
    ["{ArrowLeft}", 90],
  ] as const) {
    await userEvent.keyboard(keys);
    await expect.poll(() => lineAt(SPLIT)).toEqual(line(before));
  }
});

test("a sideways finger moves the line, an up-down one leaves it, and a still tap opens After", async () => {
  const heard = await mounted("");
  await commands.touchPathInFrame(FRAME, WIDE, [
    { x: 0.5, y: 0.5 },
    { x: 0.55, y: 0.5 },
    { x: 0.65, y: 0.5 },
    { x: 0.75, y: 0.5 },
  ]);
  await expect.poll(() => lineAt(WIDE)).toEqual(line(75));
  await commands.touchPathInFrame(FRAME, WIDE, [
    { x: 0.3, y: 0.7 },
    { x: 0.3, y: 0.5 },
    { x: 0.3, y: 0.3 },
  ]);
  await new Promise((done) => setTimeout(done, 300));
  expect(await lineAt(WIDE)).toEqual(line(75));
  expect(viewed(heard)).toEqual([]);
  await commands.touchPathInFrame(FRAME, WIDE, [{ x: 0.4, y: 0.5 }]);
  await expect.poll(() => viewed(heard)).toEqual(["Wide after"]);
  expect(await lineAt(WIDE)).toEqual(line(75));
});
