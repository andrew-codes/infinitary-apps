import { createHash } from "node:crypto";
import { expect, it } from "vitest";
import { BROWSER_SWIPE_SCRIPT, BROWSER_SWIPE_SHA256, withSwipes } from "./browserSwipes";
import { FRAME_BRIDGE_SHA256 } from "./plugins/frameScript";

// The task's words: a phone's browser shows the iPhone app's screens, whose cards turn by a
// swipe anywhere on them (design skill PhoneView). A policy that names another hash would leave
// every card body in a paired browser without it.

it("pins the script by its own hash", () => {
  const hash = createHash("sha256").update(BROWSER_SWIPE_SCRIPT, "utf8").digest("base64");
  expect(BROWSER_SWIPE_SHA256).toBe(`sha256-${hash}`);
});

it("puts the script before the document's own and admits it beside the bridge", () => {
  const policy = `script-src '${FRAME_BRIDGE_SHA256}'`;
  const html = `<meta content="${policy}"><script>bridge</script><p>Body</p>`;
  expect(withSwipes(html)).toBe(
    `<meta content="${policy} '${BROWSER_SWIPE_SHA256}'"><script>${BROWSER_SWIPE_SCRIPT}</script><script>bridge</script><p>Body</p>`,
  );
});
