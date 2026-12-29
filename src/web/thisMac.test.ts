import { thisMacSchema } from "@shared/devices";
import { PROTOCOL_VERSION } from "@shared/protocolVersion";
import { describe, expect, it } from "vitest";
import type { DoorWelcome } from "./doorLink";
import { BROWSER_NEVER_SAYS, browserThisMac } from "./thisMac";

// Every change's name, from its file, since the page's code reads no core module that lists the folder.
const CHANGES = Object.keys(import.meta.glob("../shared/contract-changes/*.md"))
  .map((path) => path.replace(/^.*\/|\.md$/g, ""))
  .filter((name) => name !== "README" && !/^major-\d+$/.test(name));

/**
 * From the careful review of the browser door (its
 * browser-page-reads-as-older-first-mate finding) and the approved plan's
 * words, that a browser gets the desktop window itself: the page said nothing
 * of what the first mate's computer takes, so the window hid Point at, a
 * choice's files and more as if that computer were older.
 */
const WELCOME: DoorWelcome = {
  name: "Mac mini",
  access: "full",
  version: PROTOCOL_VERSION,
  changes: CHANGES,
  catchUp: "reload",
  frameKey: null,
};
const said = (welcome: DoorWelcome | null) =>
  browserThisMac({
    browserId: "browser-1",
    host: "localhost:47113",
    hostname: "localhost",
    contact: "in-reach",
    welcome,
    controlOff: true,
    heardAt: 1,
    caughtUp: 0,
    linkBack: 1,
    signIn: "return-1",
  });

describe("the first mate's computer in a paired browser", () => {
  it("says every field a computer's window may, or names it as left out", () => {
    const view = thisMacSchema.options.find((option) => option.shape.role.value === "view");
    // A home of today's version welcomes a page in full, and a page left open across an update reads only.
    const page = { ...said(WELCOME), ...said({ ...WELCOME, access: "read" }) };
    const undecided = Object.keys(view?.shape ?? {}).filter(
      (field) => !(field in page) && !(field in BROWSER_NEVER_SAYS),
    );
    expect(undecided).toEqual([]);
    expect(Object.keys(BROWSER_NEVER_SAYS).filter((field) => field in page)).toEqual([]);
  });

  it("offers what a card and Settings offer in the app, once welcomed", () => {
    expect(said(WELCOME)).toMatchObject({
      cardAnnotations: true,
      notePlaces: true,
      choiceAttachments: true,
      crewmateFiles: true,
      cardDrafts: true,
      reviewModelMenu: true,
      xIntegration: true,
      homeUsageTaskSort: true,
    });
    expect(said(null)).not.toHaveProperty("cardAnnotations");
    expect(thisMacSchema.safeParse(said(WELCOME)).success).toBe(true);
  });
});
