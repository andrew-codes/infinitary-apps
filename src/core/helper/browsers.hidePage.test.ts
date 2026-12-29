import { describe, expect, it } from "vitest";
import { workComputerBrowsers } from "../../../tests/helpers/workComputerBrowsers";
import { HIDDEN_PAGE_WORDS } from "../browser/crewmateCommands";

/**
 * Hiding the page at Return control on a computer that runs work
 * (docs/task-browser.md, "Hiding the page"). Intent: piece 2 of INF-4121's
 * approved plan, "A browser on another computer is offered the tick only when
 * that computer has this change", which that computer's own fact says.
 */
describe("hiding the page of a browser on a computer that runs work", () => {
  it("is offered at the home while the captain holds it, and hides the page from its crewmate there", async () => {
    const { home, computer, page, handle } = await workComputerBrowsers({
      url: "https://keys.example/tokens",
      changes: ["return-hides-page"],
    });
    page.pageTitle = "Backup words violet harbor";
    expect(home.fact("t1")).not.toHaveProperty("canHide");
    expect(await home.takeControl("t1", handle)).toEqual({ ok: true });
    expect(home.fact("t1")).toMatchObject({ control: "captain", canHide: true });
    expect(await home.returnControl("t1", handle, { hidePage: true })).toEqual({ ok: true });
    const look = await computer.browsers.forTask("t1").inspect({});
    expect(look.text).toContain(HIDDEN_PAGE_WORDS);
    expect(JSON.stringify(look)).not.toContain("violet");
  });
});
