import type { HostPageEvents } from "@core/host";
import { expect, it } from "vitest";
import { holdReady } from "./pageHold";
import {
  AskGrants,
  type AskPermission,
  type ProtocolPage,
  protocolCommands,
  protocolMessage,
  protocolState,
} from "./pageProtocol";

/**
 * Allow once lasts while the captain holds the browser, so the crewmate never
 * drives a page with the camera on (docs/task-browser.md, "A site's asks").
 * The page's guard ends what it kept, which tests/browser/page-guard-captures.test.ts
 * owns, so the host lets the engine open a device only for a call that guard
 * asked about, once, and releases every document that got one.
 */

const SITE = "https://call.example";
const BOTH: AskPermission[] = ["camera", "microphone"];

/** One page, its guard in, on an engine that answers every command at once, its captain allowing every ask. */
async function heldPage() {
  const sent: { method: string; source: string }[] = [];
  const grants = new AskGrants();
  const page = {
    sendTo: async (method: string, params?: Record<string, unknown>) => {
      sent.push({ method, source: String(params?.source ?? params?.expression ?? "") });
      return { identifier: "1" };
    },
    events: { onAsk: async () => true } as unknown as HostPageEvents,
    grants,
    alive: () => true,
  } as unknown as ProtocolPage;
  const state = protocolState(page, { width: 800, height: 600 });
  await holdReady(page, state, undefined);
  const told = (payload: string, executionContextId = 7): void => {
    protocolMessage(page, state, "Runtime.bindingCalled", {
      name: state.pickerBinding,
      payload,
      executionContextId,
    });
  };
  const releases = (): number =>
    sent.filter(({ source }) => source.includes('("hold", false')).length;
  return { grants, commands: protocolCommands(page, state), told, releases, sent };
}

const answered = (sent: { method: string }[]) =>
  expect.poll(() => sent.some(({ method }) => method === "Runtime.evaluate")).toBe(true);

it("lets the engine open a device once for each call the page's guard asked about", async () => {
  const { grants, told, sent } = await heldPage();
  expect(grants.takeCapture(SITE, BOTH)).toBe(false);
  told(`ask 1 camera-microphone ${SITE}`);
  await answered(sent);
  expect(grants.takeCapture("https://other.example", BOTH)).toBe(false);
  expect(grants.takeCapture(SITE, BOTH)).toBe(true);
  // The site still holds the permission, and a call no guard asked about opens nothing.
  expect(grants.granted("camera-microphone", SITE)).toBe(true);
  expect(grants.takeCapture(SITE, BOTH)).toBe(false);
});

it("lets no device open for a call that ended, asked for less, or came before the return", async () => {
  const { grants, commands, told, sent } = await heldPage();
  told(`ask 1 camera ${SITE}`);
  await answered(sent);
  expect(grants.takeCapture(SITE, BOTH)).toBe(false);
  told("done 1");
  await expect.poll(() => grants.takeCapture(SITE, ["camera"])).toBe(false);
  sent.length = 0;
  told(`ask 2 camera ${SITE}`);
  await answered(sent);
  await commands.revokeAsks();
  expect(grants.takeCapture(SITE, ["camera"])).toBe(false);
});

it("releases a document that got a device even where the captain's hold never reached it", async () => {
  const { commands, told, releases, sent } = await heldPage();
  told(`ask 1 microphone ${SITE}`);
  await answered(sent);
  await commands.revokeAsks();
  expect(releases()).toBe(1);
  await commands.revokeAsks();
  expect(releases()).toBe(1);
});

it("keeps two frames' asks of the same number apart, each with its own devices", async () => {
  const { grants, told, sent } = await heldPage();
  const bothAsk = async (): Promise<void> => {
    sent.length = 0;
    told(`ask 1 camera-microphone ${SITE}`, 7);
    told(`ask 1 camera ${SITE}`, 8);
    await expect
      .poll(() => sent.filter(({ method }) => method === "Runtime.evaluate").length)
      .toBe(2);
  };
  await bothAsk();
  told("done 1", 7);
  await expect.poll(() => grants.takeCapture(SITE, BOTH)).toBe(false);
  expect(grants.takeCapture(SITE, ["camera"])).toBe(true);
  told("done 1", 8);
  // The site now holds both permissions, so the first frame's call is let run first.
  await bothAsk();
  expect(grants.takeCapture(SITE, ["camera"])).toBe(true);
  expect(grants.takeCapture(SITE, BOTH)).toBe(true);
});
