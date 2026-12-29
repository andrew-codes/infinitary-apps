import { expect } from "@playwright/test";
import { COMPUTER } from "../../src/shared/deviceNames";
import { chooseWhereFirstMateLives } from "./firstLaunch";
import { type LaunchedApp, launchApp } from "./launch";

/**
 * A second app on this Mac, with its own data, joins the first with the link
 * its Devices tab makes and controls the first mate there (docs/view.md), as
 * another of the captain's Macs would.
 */
export async function joinAsView(
  home: LaunchedApp,
  env: Record<string, string>,
): Promise<LaunchedApp> {
  const invite = await home.page.evaluate(() => window.infinitary.devices.invite({ kind: "mac" }));
  const view = await launchApp({ env });
  const { page } = view;
  await expect(page.locator('[data-first-run-gate="open"]')).toBeVisible();
  await chooseWhereFirstMateLives(page, "running");
  await page.locator("[data-join-chip]").click();
  await page.getByLabel(`The link from your other ${COMPUTER.one}`).fill(invite.link);
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByRole("button", { name: "Control it from here" }).click();
  await expect(page.locator("[data-remote-control]")).toHaveAttribute("data-freshness", "live");
  return view;
}
