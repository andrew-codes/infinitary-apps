import { expect, test } from "vitest";
import { commands, page, userEvent } from "vitest/browser";
import { openCrewOnComputers } from "./crewOrbit";

/**
 * docs/crew-orbits.md: "Each page shows home and at most five other
 * computers", and "Previous computers and Next computers are Tab-reachable
 * controls". The commands in command search turn the page without these
 * buttons, so only this test presses them.
 */

/** The computers the stage names, home aside. */
const named = () =>
  [...document.querySelectorAll("[data-computer-cluster]")]
    .map((cluster) => cluster.getAttribute("data-computer-cluster"))
    .filter((id) => id !== "home");

test("the page buttons turn the crew's computers a page at a time and stop at each end", async () => {
  await commands.emulateReducedMotion("reduce");
  await openCrewOnComputers(6, ["computer-1", "computer-6"]);
  const pager = page.getByRole("navigation", { name: "Work computers" });
  const previous = pager.getByRole("button", { name: "Previous computers" });
  const next = pager.getByRole("button", { name: "Next computers" });

  await expect.element(pager).toHaveTextContent("1 / 2");
  await expect.poll(named).toEqual(["computer-1"]);
  await expect.element(previous).toBeDisabled();
  await expect.element(next).toBeEnabled();

  (next.element() as HTMLElement).focus();
  await userEvent.keyboard("{Enter}");
  await expect.element(pager).toHaveTextContent("2 / 2");
  await expect.poll(named).toEqual(["computer-6"]);
  await expect.element(next).toBeDisabled();

  await userEvent.click(previous);
  await expect.element(pager).toHaveTextContent("1 / 2");
  await expect.poll(named).toEqual(["computer-1"]);
});
