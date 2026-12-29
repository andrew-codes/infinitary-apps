import { expect, test } from "vitest";
import { commands } from "vitest/browser";

/**
 * Outside request #660 (the captain's answer: plain http opens to names on the Private sites list): the phone's own
 * card page (`cardHost.ts`) hands the list the phone heard to the body's bridge at mount and on each change, so the
 * body links a listed name's plain http address and unlinks it when the name leaves the list, as the Mac does, and
 * a press on it reaches native code, which opens it after checking only its scheme. A written-out address stays
 * words either way. The page runs as the phone's web view holds it, beside a stand-in for
 * the phone's native code.
 */

const LISTED = "http://macbook:8300/";
const WRITTEN_OUT = "http://192.168.1.20:8300/";

/** The phone's answer to the page's ask for its scripts' hashes, as CardBody.kt and CardWebView.swift give it. */
async function scriptHash(script: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(script));
  return `sha256-${btoa(String.fromCharCode(...new Uint8Array(digest)))}`;
}

/** Each address the body's bridge linked, by its href. */
const linked = () =>
  commands.evaluateInFrame(
    { title: "Card body" },
    (() =>
      [...document.querySelectorAll("a[data-inf-address]")].map((link) =>
        link.getAttribute("href"),
      )).toString(),
  );

test("the phone's card page links a listed name's plain http address, opens it on a press, and unlinks it when the list drops it", async () => {
  const opened: string[] = [];
  window.webkit = {
    messageHandlers: {
      cardHost: {
        postMessage: async (message) => {
          const asked = message as { type: string; scripts?: string[]; href?: string };
          if (asked.type === "link" && asked.href) opened.push(asked.href);
          return asked.type === "hash" ? Promise.all((asked.scripts ?? []).map(scriptHash)) : null;
        },
      },
    },
  };
  await import("../../ios/Infinitary/CardRuntime/cardHost");
  void window.phoneCard.mount({
    body: `<p>The preview is at ${LISTED} on your MacBook, or ${WRITTEN_OUT} on your network, or http://localhost:5173/ there.</p>`,
    theme: "dark",
    fill: [],
    readOnly: false,
    actions: [],
    width: "wide",
    privateSites: ["macbook"],
  });
  await expect.poll(linked).toEqual([LISTED, "http://localhost:5173/"]);
  await commands.clickInFrame("Card body", `a[href="${LISTED}"]`, { x: 0.5, y: 0.5 });
  await expect.poll(() => opened).toEqual([LISTED]);

  window.phoneCard.privateSites([]);
  await expect.poll(linked).toEqual(["http://localhost:5173/"]);

  window.phoneCard.privateSites(["macbook", "192.168.1.20"]);
  await expect.poll(linked).toEqual([LISTED, "http://localhost:5173/"]);
});
