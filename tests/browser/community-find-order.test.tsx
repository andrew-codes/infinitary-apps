import type { Listing } from "@shared/listings";
import { expect, test } from "vitest";
import { page, userEvent } from "vitest/browser";
import { fakeBridge } from "./bridge";
import { afterNextFrame, held, shown } from "./devicesTab";
import { freshHome } from "./freshHome";
import { foundIn, type SharedList } from "./sharedList";
import { openSize, openWindow } from "./window";

/**
 * Settings, Community's Find while answers arrive out of order (INF-19239's
 * approved plan, "With thousands shared"): every key asks the first mate's
 * computer, so a slow answer to an earlier key can come after a later one's.
 */

const item = (kind: Listing["kind"], id: string, name: string): Listing => ({
  id,
  kind,
  name,
  description: `What ${id} is for.`,
  author: "ana-r",
  repository: "https://github.com/ana-r/desk",
  repositoryId: 123_456_789,
  folder: id,
  license: "MIT",
  versions: [{ version: "1.0.0", commit: "a".repeat(40), listedOn: "2026-12-20" }],
});
const SHARED: SharedList = {
  state: "ready",
  readAt: Date.now(),
  listings: [
    item("runbook", "standup-notes", "Standup notes"),
    item("panel", "tokyo-clock", "Tokyo clock"),
  ],
  added: [],
  blocked: [],
};
const ids = () =>
  [...document.querySelectorAll<HTMLElement>("[data-shared-item]")].map(
    (one) => one.dataset.sharedItem,
  );

test("Find draws what was typed last, whichever answer comes last", async () => {
  const bridge = fakeBridge(freshHome());
  const late = held<void>();
  bridge.answer("inf:settings:listings:find", async (ask) => {
    if (ask.words === "notes") await late.promise;
    return foundIn(SHARED, ask);
  });
  await openSize();
  await openWindow(bridge);
  await userEvent.click(page.getByRole("button", { name: "Settings", exact: true }));
  await userEvent.click(page.getByRole("tab", { name: "Community", exact: true }));
  await expect.poll(ids).toEqual(["standup-notes", "tokyo-clock"]);
  const find = await shown("[data-community-find]");
  await userEvent.fill(find, "notes");
  await userEvent.fill(find, "tokyo");
  await expect.poll(ids).toEqual(["tokyo-clock"]);
  late.resolve();
  await late.promise;
  await afterNextFrame();
  await afterNextFrame();
  expect(ids()).toEqual(["tokyo-clock"]);
});
