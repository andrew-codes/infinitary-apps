import { expect, test } from "vitest";
import { userEvent } from "vitest/browser";
import { fakeBridge } from "./bridge";
import { chooseAtWelcome, shown, unansweredOf } from "./devicesTab";
import { freshHome } from "./freshHome";
import { openSize, openWindow } from "./window";

/**
 * A refused Join by its address keeps what was typed (INF-1827's accepted
 * plan: "one warning line per refusal with the address kept"), so the person
 * corrects it instead of typing it again.
 */
test("a refused join by its address leaves the typed address and port in their fields", async () => {
  const bridge = fakeBridge(freshHome());
  bridge.answer("inf:devices:nearby", { state: "off", user: null, macs: [] });
  bridge.answer("inf:devices:join-at", { refused: "not-open" });
  await openSize();
  await openWindow(bridge);
  await chooseAtWelcome("running");
  await userEvent.click(await shown("[data-join-address-chip]"));
  await userEvent.fill(await shown("#join-address"), "kun@studio");
  await userEvent.fill(await shown("#join-port"), "2222");
  await userEvent.keyboard("{Enter}");

  await shown('[data-join-refused="not-open"]');
  expect(bridge.requests("inf:devices:join-at")).toEqual([["ssh://kun@studio:2222", {}]]);
  expect(((await shown("#join-address")) as HTMLInputElement).value).toBe("kun@studio");
  expect(((await shown("#join-port")) as HTMLInputElement).value).toBe("2222");
  expect(unansweredOf(bridge)).toEqual([]);
});
