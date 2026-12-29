import { expect, test } from "vitest";
import { commands, userEvent } from "vitest/browser";
import { openCrewOnComputers } from "./crewOrbit";

/**
 * docs/crew-orbits.md: "Every crew glyph on the page remains
 * keyboard-inspectable". The camera can leave a crewmate outside the room the
 * panels, the top bar and the message box leave, so Tab to one while browsing
 * the crew moves the scene until it stands inside.
 */

const target = (id: string) => {
  const button = document.querySelector<HTMLElement>(`[data-crew-model-name="${id}"]`);
  if (!button) throw new Error(`The stage has no button for ${id}`);
  return button;
};

/** The room's top and bottom, as the stage outlines the room while it is browsed. */
function room() {
  const edge = (side: string) =>
    Number.parseFloat(
      document.documentElement.style.getPropertyValue(`--crew-outline-${side}`) || "NaN",
    );
  return { top: edge("top"), bottom: innerHeight - edge("bottom") };
}

/** How far a crewmate's button stands above or below the room, px; 0 when it is whole inside. */
function outside(id: string): number {
  const box = target(id).getBoundingClientRect();
  const { top, bottom } = room();
  return Math.max(0, top - box.top, box.bottom - bottom);
}

const COMPUTERS = ["computer-1", "computer-2", "computer-3", "computer-4", "computer-5"];
/** Seats alternate right and left of the first mate, top to bottom, so the fifth is the right side's lowest. */
const LOWEST = "computer-5";

test("Tab to a crewmate the camera left outside the room brings it into the room", async () => {
  await commands.emulateReducedMotion("reduce");
  await openCrewOnComputers(COMPUTERS.length, COMPUTERS);
  await expect
    .poll(() => document.querySelectorAll("[data-computer-cluster]").length, { timeout: 30_000 })
    .toBe(COMPUTERS.length);
  await expect.poll(() => outside(LOWEST)).toBe(0);

  window.dispatchEvent(new Event("inf:browse-crew"));
  expect(document.documentElement.hasAttribute("data-crew-browsing")).toBe(true);
  // At full size the scene is taller than the smallest window's room, so
  // moved down as far as it goes it leaves its lowest crewmate below the room.
  for (let press = 0; press < 8; press++) await userEvent.keyboard("=");
  for (let press = 0; press < 8; press++) await userEvent.keyboard("{ArrowUp}");
  await expect.poll(() => outside(LOWEST)).toBeGreaterThan(10);

  for (let press = 0; press < COMPUTERS.length; press++) {
    if (document.activeElement === target(LOWEST)) break;
    await userEvent.keyboard("{Tab}");
  }
  expect(document.activeElement).toBe(target(LOWEST));
  await expect.poll(() => outside(LOWEST)).toBeLessThan(1);
});
