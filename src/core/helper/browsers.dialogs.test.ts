import { describe, expect, it } from "vitest";
import { flush } from "../../../tests/helpers/taskBrowserStandIn";
import { workComputerBrowsers } from "../../../tests/helpers/workComputerBrowsers";
import { asAView } from "../askedFromAView";

/**
 * A page's dialog on a computer that runs work, heard and answered at the
 * home (docs/task-browser.md, "A page's dialog" and "On another computer").
 * Intent: INF-14662, the captain's own OK on a site's confirm, from every
 * window that can hold a task's browser; the home says with each take and
 * input whether the captain's window shows a dialog, and a computer without
 * `browser-page-dialogs` is sent nothing of it.
 */

const wired = (changes: string[]) =>
  workComputerBrowsers({ url: "https://dmca.example/preview", changes });

describe("a page's dialog on a computer that runs work", () => {
  it("waits for the captain's OK at the home, which that computer's page gets", async () => {
    const { home, page, handle } = await wired(["browser-page-dialogs"]);
    expect(await home.takeControl("t1", handle)).toEqual({ ok: true });
    const confirm = page.dialog("confirm", "Pay now?");
    await flush();
    expect(home.fact("t1")).toMatchObject({
      dialog: { id: 1, kind: "confirm", site: "dmca.example", message: "Pay now?" },
    });
    expect(await home.captainInput("t1", { kind: "dialog", id: 1, accept: true })).toEqual({
      ok: true,
    });
    expect(await confirm.answer).toEqual({ accept: true });
  });

  it("waits for a paired view with the change, and is Cancel for one without it", async () => {
    const { home, page, handle } = await wired(["browser-page-dialogs"]);
    await asAView(() => home.takeControl("t1", handle), {
      view: "laptop",
      changes: ["browser-page-dialogs"],
    });
    const shown = page.dialog("confirm", "Pay now?");
    await flush();
    expect(home.fact("t1")).toMatchObject({ dialog: { id: 1 } });
    await asAView(() => home.captainInput("t1", { kind: "dialog", id: 1, accept: false }), {
      view: "laptop",
      changes: ["browser-page-dialogs"],
    });
    expect(await shown.answer).toEqual({ accept: false });
    await asAView(() => home.takeControl("t1", handle), { view: "laptop", changes: [] });
    expect(await page.dialog("confirm", "Pay now?").answer).toEqual({ accept: false });
  });

  it("sends nothing of it to a computer without the change, whose page has Cancel", async () => {
    const { home, page, handle } = await wired([]);
    expect(await home.takeControl("t1", handle)).toEqual({ ok: true });
    expect(await page.dialog("confirm", "Pay now?").answer).toEqual({ accept: false });
    expect(await home.captainInput("t1", { kind: "dialog", id: 1, accept: true })).toEqual({
      ok: false,
      text: "The page no longer shows that dialog.",
    });
  });
});
