import { FRAME_LINK_HREF_MAX } from "@shared/linkify";
import { FRAME_BRIDGE_VERSION } from "@shared/plugins/bridge";
import { frameCsp } from "@shared/plugins/containment";
import { buildFrameDocument } from "@shared/plugins/frameDocument";
import { expect, test } from "vitest";

/**
 * A card body reads the same wherever its loading pauses (INF-17315, a bug
 * found under issue #699): every word shows, and each address, task key and
 * knowledge reference links whole. The bridge once rewrote links while the
 * browser was still reading the body, so a pause between a too-long link's tag
 * and its words lost the words, and a pause inside an address linked only its
 * first part. A too-long link stays a link until the body is read, so a press
 * on it in a pause must open nothing (issue #699).
 *
 * The real bridge and frame document load in a same-origin frame, not a
 * card's sandboxed one: only there can the page hand the browser the body
 * piece by piece and choose where it pauses.
 */

const TOO_LONG = `https://e.test/${"a".repeat(FRAME_LINK_HREF_MAX)}`;

const BODY = [
  "<p>Open https://openrouter.ai/settings/keys and sign in, as f-k3m9p2 says.</p>",
  "<p>INF-1234 follows INF-12, tracked at https://acme.atlassian.net/browse/INF-12.</p>",
  `<p><a href="${TOO_LONG}">Open the <b>long</b> report</a> or <a href="https://example.com/short">the short one</a>.</p>`,
].join("\n");

/** The body as it reads once loaded, with INF-12 the one recorded task and f-k3m9p2 the one entry. */
const LOADED = {
  words: [
    "Open https://openrouter.ai/settings/keys and sign in, as f-k3m9p2 says.",
    "INF-1234 follows INF-12, tracked at https://acme.atlassian.net/browse/INF-12.",
    "Open the long report or the short one.",
  ],
  links: [
    "https://openrouter.ai/settings/keys: https://openrouter.ai/settings/keys",
    "f-k3m9p2: f-k3m9p2",
    "INF-12: INF",
    "INF-12: -12",
    "https://acme.atlassian.net/browse/INF-12: https://acme.atlassian.net/browse/INF-12",
    "https://example.com/short: the short one",
  ],
  opened: [] as string[],
};

const SOURCE = buildFrameDocument({ csp: frameCsp([]), theme: "dark", style: "", html: BODY });
const START = SOURCE.indexOf(BODY);

/**
 * Every place loading can pause: before each character from the body's first
 * on, and once all are read but the browser does not yet know it. The long
 * address's repeated letters count once, since the browser adds nothing to
 * the page until the tag they are in ends.
 */
const LETTERS = SOURCE.indexOf("aaaa", START);
const PAUSES = Array.from({ length: SOURCE.length + 1 }, (_, at) => at).filter(
  (at) => at >= START && (at <= LETTERS || at >= LETTERS + FRAME_LINK_HREF_MAX),
);

/** Loads the body, pausing at each of `pauses` to press the too-long link, and answers what it reads as once loaded. */
async function load(pauses: number[]): Promise<typeof LOADED> {
  const frame = document.createElement("iframe");
  document.body.append(frame);
  const body = frame.contentDocument as Document;
  const view = frame.contentWindow as Window;
  const said = (type: string) =>
    new Promise<void>((resolve) => {
      const hear = (event: MessageEvent) => {
        if (event.source !== view || event.data.type !== type) return;
        removeEventListener("message", hear);
        resolve();
      };
      addEventListener("message", hear);
    });
  const send = (message: object) => view.postMessage({ fm: FRAME_BRIDGE_VERSION, ...message }, "*");
  // A pause lasts until the frame answers, so all it does between two pieces is done.
  const pause = () => {
    const answered = said("pong");
    send({ type: "ping", seq: 1 });
    return answered;
  };

  const opened: string[] = [];
  const hearOpened = (event: MessageEvent) => {
    if (event.source === view && event.data.type === "link") opened.push(event.data.href);
  };
  addEventListener("message", hearOpened);

  const ready = said("ready");
  body.open();
  body.write(SOURCE.slice(0, START));
  await ready;
  send({ type: "keys", pictures: true, escape: false, addresses: true });
  send({ type: "tasks", keys: ["INF-12"] });
  send({ type: "entries", entries: [{ id: "f-k3m9p2", label: "Sign in first", tone: "ok" }] });
  // The frame knows what to link before the body starts, as when the host answers ahead of a slow body.
  await pause();
  let written = START;
  for (const at of pauses) {
    body.write(SOURCE.slice(written, at));
    written = at;
    await pause();
    // The next pause's answer comes after anything this press posts.
    for (const link of body.querySelectorAll("a"))
      if (link.href.length > FRAME_LINK_HREF_MAX) link.click();
  }
  const loaded = new Promise((resolve) => view.addEventListener("load", resolve, { once: true }));
  body.write(SOURCE.slice(written));
  body.close();
  await loaded;
  await pause();
  const read = {
    words: (body.body.textContent ?? "").trim().split("\n"),
    links: [...body.querySelectorAll("a")].map((link) => {
      const { infTask, infEntry } = link.dataset;
      return `${link.getAttribute("href") ?? infTask ?? infEntry}: ${link.textContent}`;
    }),
    opened,
  };
  removeEventListener("message", hearOpened);
  frame.remove();
  return read;
}

test("a card body shows every word, links each address whole and opens no too-long link wherever its loading pauses", async () => {
  const misread: object[] = [];
  for (const pauses of [[], ...PAUSES.map((at) => [at]), PAUSES]) {
    const read = await load(pauses);
    if (JSON.stringify(read) === JSON.stringify(LOADED)) continue;
    const at = pauses.length === 1 ? (pauses[0] as number) : null;
    misread.push({
      paused: at === null ? `${pauses.length} times` : SOURCE.slice(START, at).slice(-40),
      ...read,
    });
  }
  expect(misread).toEqual([]);
});
