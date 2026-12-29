import { type BrowsersView, browserViewSchema } from "@shared/browsers";
import { expect, it } from "vitest";
import { connectClient } from "../../../tests/helpers/connectionClient";
import { home } from "../../../tests/helpers/connectionHome";
import type { CoreDispatch } from "../dispatcher";

// The Tailscale device a browser is open from (docs/browser-door.md, "At the
// built-in Tailscale device"; `browser-door-tailnet`), from the approved plan
// for opening the first mate in a browser: a view from before reads the
// browsers list strictly, so it is answered and pushed the list without it.
it("leaves the Tailscale device out of the browsers list for a view without the change", async () => {
  const { tailscaleCaller, ...said } = {
    id: "browser-4b7d1e2a-9c3f-4e6a-8d21-5f0c7b9a3e14",
    name: "Safari on an iPad",
    pairedAt: 1_766_242_800_000,
    connected: true,
    tailscaleCaller: "alex-ipad",
  };
  const view: BrowsersView = {
    browsers: [{ ...said, tailscaleCaller }],
    tailscale: { state: "ready", name: "infinitary-studio.tail4f2a9c.ts.net" },
    allowed: true,
  };
  const at = await home({
    dispatch: (async (channel) => {
      if (channel === "inf:browsers:list") return view;
      throw new Error("Unexpected request");
    }) as CoreDispatch,
  });
  const grant = await at.join();
  const older = await connectClient(grant, { changes: [] });
  const current = await connectClient(grant, { changes: ["browser-door-tailnet"] });
  const olderBrowser = browserViewSchema.omit({ tailscaleCaller: true });
  const read = (answer: unknown) =>
    (answer as BrowsersView).browsers.map((browser) => olderBrowser.parse(browser));
  expect(read(await older.invoke("inf:browsers:list", []))).toEqual([said]);
  expect(await current.invoke("inf:browsers:list", [])).toEqual(view);
  at.events.emit("inf:browsers", view);
  const pushed = await older.push((push) => push.channel === "inf:browsers");
  expect(read(pushed.payload)).toEqual([said]);
  expect((await current.push((push) => push.channel === "inf:browsers")).payload).toEqual(view);
  await older.close();
  await current.close();
});
