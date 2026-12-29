import { beforeEach, expect, test } from "vitest";
import { commands } from "vitest/browser";

/**
 * A phone's card page and the code a body brings (docs/live-prototype-security.md, "Code and binary files on a card").
 * INF-17658's plan, section 3, has every surface draw such a card: a body whose code cannot be read offers Retry, which
 * Android's app can show only when the page says so, and a library runs however much other script the body carries. The
 * phone's own card page (`cardHost.ts`) mounts each body in this page beside a stand-in for the phone's native code.
 */

const LIBRARY = `var Harbour = { tide: "High tide at noon" };`;

const mount = (name: string, more = "") =>
  window.phoneCard.mount({
    body:
      `<p role="status">Waiting</p><script src="app-frame://code/${name}"></script>${more}` +
      `<script>document.querySelector("[role=status]").textContent = Harbour.tide;</script>`,
    theme: "dark",
    fill: [],
    readOnly: false,
    actions: [],
    width: "wide",
  });

const hex = async (text: string) =>
  Array.from(
    new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text))),
    (byte) => byte.toString(16).padStart(2, "0"),
  ).join("");

const status = () =>
  commands.evaluateInFrame(
    { title: "Card body" },
    (() => document.querySelector("[role=status]")?.textContent ?? "").toString(),
  );

let told: string[];
let reachable: boolean;

beforeEach(async () => {
  told = [];
  reachable = true;
  document.body.replaceChildren();
  window.webkit = {
    messageHandlers: {
      cardHost: {
        postMessage: async (message) => {
          const { type } = message as { type: string };
          told.push(type);
          if (type !== "library") return null;
          if (!reachable) throw new Error("The computer is out of reach.");
          return { size: LIBRARY.length, data: btoa(LIBRARY) };
        },
      },
    },
  };
  await import("../../ios/Infinitary/CardRuntime/cardHost");
});

test("a body whose library cannot be read says so to the phone and draws nothing, then draws once it can", async () => {
  const name = `t1-${(await hex(LIBRARY)).slice(0, 32)}.js`;
  reachable = false;
  await expect(mount(name)).rejects.toThrow();
  expect(told.filter((type) => type === "unread")).toEqual(["unread"]);
  expect(document.querySelector("iframe")).toBeNull();

  told = [];
  reachable = true;
  await mount(name);
  await expect.poll(status).toBe("High tide at noon");
  expect(told).not.toContain("unread");
});

test("a library runs in a body whose own scripts pass a quarter of a megabyte together", async () => {
  const name = `t1-${(await hex(LIBRARY)).slice(0, 32)}.js`;
  // An app part the body names by reference does not count toward a body's size, so its scripts can come to this.
  const parts = Array.from(
    { length: 6 },
    (_, part) => `<script>/* part ${part} ${"tide ".repeat(10_000)} */</script>`,
  ).join("");
  await mount(name, parts);
  await expect.poll(status).toBe("High tide at noon");
});
