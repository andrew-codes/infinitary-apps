import { FRAME_BRIDGE_VERSION } from "@shared/plugins/bridge";
import { frameCsp } from "@shared/plugins/containment";
import { buildFrameDocument } from "@shared/plugins/frameDocument";
import { afterEach, expect, test } from "vitest";
import { commands } from "vitest/browser";

/**
 * The approved plan for a card's camera and microphone (INF-17658), at the
 * bridge every frame runs: a card's code gets the web standard's own errors,
 * and nothing captured leaves a card without a press, so no card's words
 * reach another frame's code. Through the real bridge in sandboxed frames of
 * the browser's own; the test plays the window. No device opens.
 */

const drawn: HTMLIFrameElement[] = [];
afterEach(() => {
  for (const frame of drawn.splice(0)) frame.remove();
});

type Asked = { type: string; id: number; document: string; verb: string };

/** The card's own script, which hears what the bridge lets by. */
const SCRIPT = `window.heard = [];
addEventListener("message", function (event) { if (event.data && event.data.said) heard.push(event.data.said); }, true);`;
/** The script of a frame a card makes inside itself. */
const PART = `parent.postMessage({ said: "its own part" }, "*");`;

/** The content policy's hash of an inline script, as the host allows a card's own script. */
async function scriptHash(script: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(script));
  return `sha256-${btoa(String.fromCharCode(...new Uint8Array(digest)))}`;
}

async function card(name: string, offers = false): Promise<{ asks: Asked[] }> {
  const frame = document.createElement("iframe");
  frame.name = name;
  frame.setAttribute("sandbox", "allow-scripts");
  frame.srcdoc = buildFrameDocument({
    csp: frameCsp([await scriptHash(SCRIPT), await scriptHash(PART)]),
    theme: "dark",
    style: "",
    html: `<p>${name}</p>`,
    script: SCRIPT,
    language: "en",
  });
  const asks: Asked[] = [];
  const ready = new Promise<void>((resolve) => {
    addEventListener("message", (event) => {
      if (event.source !== frame.contentWindow) return;
      if (event.data.type === "request") asks.push(event.data);
      if (event.data.type === "ready") resolve();
    });
  });
  document.body.append(frame);
  drawn.push(frame);
  await ready;
  if (offers) tell(name, { type: "keys", pictures: false, escape: false, capture: true });
  return { asks };
}

const frameOf = (name: string) => drawn.find((frame) => frame.name === name)?.contentWindow;
const tell = (name: string, message: object) =>
  frameOf(name)?.postMessage({ fm: FRAME_BRIDGE_VERSION, ...message }, "*");

const inFrame = <T, A>(name: string, read: (argument: A) => T, argument: A) =>
  commands.evaluateInFrame(name, read.toString(), argument) as Promise<Awaited<T>>;

const askFor = (name: string, constraints: MediaStreamConstraints) =>
  inFrame(
    name,
    (asked: MediaStreamConstraints) =>
      navigator.mediaDevices.getUserMedia(asked).then(
        () => "opened",
        (error: Error) => error.name,
      ),
    constraints,
  );

test("a card that is offered no device is refused as a website is", async () => {
  await card("closed");
  expect(await askFor("closed", { audio: true })).toBe("NotAllowedError");
  expect(await askFor("closed", {})).toBe("TypeError");
});

test("an ask the window cannot read is the card's own TypeError, and any other refusal the person's", async () => {
  const { asks } = await card("open", true);
  for (const [at, code, name] of [
    [0, "bad_request", "TypeError"],
    [1, "too_many_in_flight", "NotAllowedError"],
  ] as const) {
    const answer = askFor("open", { audio: { deviceId: "x".repeat(300) } });
    await expect.poll(() => asks.length).toBe(at + 1);
    const asked = asks[at];
    tell("open", {
      type: "response",
      id: asked?.id,
      document: asked?.document,
      ok: false,
      error: { code, message: "refused" },
    });
    expect(await answer).toBe(name);
  }
});

test("no card hears another frame, and each still hears itself, its own frames and the window", async () => {
  await card("sender");
  await card("hearer");
  const heard = () =>
    inFrame("hearer", () => (window as unknown as { heard: string[] }).heard, null);
  await inFrame(
    "sender",
    () => {
      for (let at = 0; at < parent.length; at++)
        parent.frames[at]?.postMessage({ said: "another card" }, "*");
    },
    null,
  );
  await inFrame(
    "hearer",
    (part: string) => {
      postMessage({ said: "itself" }, "*");
      const child = document.createElement("iframe");
      child.srcdoc = `<script>${part}</script>`;
      document.body.append(child);
      dispatchEvent(new MessageEvent("message", { data: { said: "its own event" } }));
    },
    PART,
  );
  await expect.poll(heard).toContain("its own part");
  tell("hearer", { said: "the window" });
  await expect.poll(heard).toContain("the window");
  expect((await heard()).toSorted()).toEqual([
    "its own event",
    "its own part",
    "itself",
    "the window",
  ]);
});
