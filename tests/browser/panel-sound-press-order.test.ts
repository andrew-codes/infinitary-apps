import { afterEach, expect, test } from "vitest";
import { bootPanel } from "../../src/renderer/src/frameRealm/runtime";
import { FrameController } from "../../src/renderer/src/plugins/frames/frameController";
import { ReadExecutor } from "../../src/renderer/src/plugins/reads/executor";
import type { FrameBridgeApi, HostMessage } from "../../src/shared/plugins/bridge";
import {
  PANEL_CONFIG_ID,
  PANEL_ROOT_ID,
  type PanelDocumentConfig,
  scriptSafeJson,
} from "../../src/shared/plugins/frameDocument";
import { FRAME_BRIDGE_SCRIPT } from "../../src/shared/plugins/frameScript";

/**
 * The captain's ask: a panel pressed in once may start sound on every later
 * load, after a restart too (docs/live-prototype-security.md, "Sound").
 * INF-17019: a panel's page born after the window's launch press never heard
 * of it and stayed silent. The rule: a pressed panel's own code never runs
 * before the window's press for its page has arrived there, whenever the page
 * boots.
 *
 * Chromium hands a frame's process the window's press and messages in the
 * order the window sent them, so one queue carries both here, one item at a
 * time into a frame running the app's own bridge, and the page boots at every
 * point of it.
 */

const PRESS = "press";

const CONFIG: PanelDocumentConfig = {
  id: "alarm",
  reads: [],
  sql: [],
  sound: true,
  module: "app-frame://panel-alarm/panel.mjs",
};

let frame: HTMLIFrameElement;

afterEach(() => frame.remove());

/** Draws the panel's page, and returns what the window sends it once it said `ready`. */
async function pageBorn(): Promise<(HostMessage | typeof PRESS)[]> {
  const sent: (HostMessage | typeof PRESS)[] = [];
  const controller = new FrameController(
    {
      pluginId: "alarm",
      reads: [],
      actions: [],
      onAction: () => {},
      state: { collapsed: false },
      onReady: () => sent.push(PRESS),
    },
    "dark",
    {
      executor: new ReadExecutor({
        read: () => Promise.reject(new Error("this panel reads nothing")),
        onEvent: () => () => {},
        onPush: () => () => {},
      }),
      fetch: () => Promise.reject(new Error("this panel fetches nothing")),
    },
    { post: (message) => sent.push(message) },
  );
  frame = document.createElement("iframe");
  frame.srcdoc = `<!doctype html><script>${FRAME_BRIDGE_SCRIPT}</script><div id="${PANEL_ROOT_ID}"></div><script type="application/json" id="${PANEL_CONFIG_ID}">${scriptSafeJson(CONFIG)}</script>`;
  const loaded = new Promise((done) => frame.addEventListener("load", done, { once: true }));
  const ready = new Promise<void>((done) => {
    window.addEventListener("message", function heard(event) {
      if (event.source !== frame.contentWindow || event.data?.type !== "ready") return;
      window.removeEventListener("message", heard);
      controller.receive(event.data);
      done();
    });
  });
  document.body.append(frame);
  await Promise.all([loaded, ready]);
  controller.dispose();
  return sent;
}

/** Hands the page one message, and returns once its bridge has taken it. */
async function deliver(message: HostMessage): Promise<void> {
  const page = frame.contentWindow as Window;
  const taken = new Promise((done) => page.addEventListener("message", done, { once: true }));
  page.postMessage(message, "*");
  await taken;
}

test("INF-17019: a pressed panel's code runs only once the window's press is there, whenever its page boots", async () => {
  const points = (await pageBorn()).length;
  // The press, the theme and the state at least.
  expect(points).toBeGreaterThanOrEqual(3);
  const loads: string[] = [];
  for (let bootsAfter = 0; bootsAfter <= points; bootsAfter++) {
    frame.remove();
    const sent = await pageBorn();
    let pressed = false;
    let booted: Promise<void> | undefined;
    const boot = () => {
      const page = frame.contentWindow as Window & { inf: FrameBridgeApi };
      booted = bootPanel(page.document, page.inf, async () => {
        loads.push(`booted after ${bootsAfter}: ${pressed ? "press first" : "no press yet"}`);
        return { default: () => null };
      });
    };
    for (const [index, item] of sent.entries()) {
      if (index === bootsAfter) boot();
      if (item === PRESS) pressed = true;
      else await deliver(item);
    }
    if (bootsAfter === sent.length) boot();
    await booted;
  }
  expect(loads).toEqual(
    Array.from({ length: points + 1 }, (_, after) => `booted after ${after}: press first`),
  );
});
