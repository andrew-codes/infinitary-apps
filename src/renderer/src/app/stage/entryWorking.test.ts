import type { TaskView } from "@shared/tasks";
import { describe, expect, it } from "vitest";
import { cardWorkingSign, entryCrewmateWorking, entryWorking } from "./entryWorking";

/**
 * The docked request's thread shows its crewmate working while it answers a
 * reply written beside the page (INF-4578), not the line saying it has not
 * answered yet.
 */
describe("entryWorking", () => {
  it("reads a browser view's working from its task's crewmate", () => {
    const browserView = { author: "host" as const, browserTaskId: "t1" };
    expect(entryWorking(browserView, false, { t1: "running" })).toBe(true);
    expect(entryWorking(browserView, false, { t1: "idle" })).toBe(false);
  });

  it("reads a crewmate's card from its own task and a first mate card from the first mate", () => {
    expect(entryWorking({ author: "crewmate", taskId: "t2" }, false, { t2: "starting" })).toBe(
      true,
    );
    expect(entryWorking({ author: "firstmate", taskId: "t2" }, true, { t2: "idle" })).toBe(true);
  });

  /**
   * INF-7111, the captain: "this card thread was not showing the "working"
   * state, while i think first mate was the one working on it". The app's
   * own card the first mate answers reads the first mate, not its task.
   */
  it("reads an app card the first mate answers from the first mate", () => {
    const approval = { author: "host" as const, taskId: "t3", answeredBy: "firstmate" as const };
    expect(entryWorking(approval, true, { t3: "idle" })).toBe(true);
    expect(entryWorking(approval, false, { t3: "running" })).toBe(false);
  });
});

/**
 * INF-9455, the captain's ask ("the selected row in the list view right now has
 * crewmate working, but it's not clear from the list. let's use an orange dot
 * on the left to indicate that?") and choice 1: a list row lights only while a
 * crewmate's turn runs on that card's task or held view, never for first-mate rows.
 */
describe("entryCrewmateWorking", () => {
  it("lights a crewmate-answered card while its task is starting or running", () => {
    expect(entryCrewmateWorking({ author: "crewmate", taskId: "t1" }, { t1: "starting" })).toBe(
      true,
    );
    expect(entryCrewmateWorking({ author: "crewmate", taskId: "t1" }, { t1: "running" })).toBe(
      true,
    );
    expect(entryCrewmateWorking({ author: "crewmate", taskId: "t1" }, { t1: "idle" })).toBe(false);
    expect(entryCrewmateWorking({ author: "crewmate", taskId: "t1" }, {})).toBe(false);
    expect(
      entryCrewmateWorking(
        { author: "host", taskId: "t2", answeredBy: "crewmate" },
        { t2: "running" },
      ),
    ).toBe(true);
  });

  it("never lights a first-mate card or an app card the first mate answers", () => {
    expect(entryCrewmateWorking({ author: "firstmate", taskId: "t1" }, { t1: "running" })).toBe(
      false,
    );
    expect(
      entryCrewmateWorking(
        { author: "host", taskId: "t1", answeredBy: "firstmate" },
        { t1: "running" },
      ),
    ).toBe(false);
  });

  it("lights a task's held views (browser, crewmate tab and record) while its crewmate works", () => {
    expect(entryCrewmateWorking({ author: "host", browserTaskId: "t1" }, { t1: "running" })).toBe(
      true,
    );
    expect(entryCrewmateWorking({ author: "host", crewmateTaskId: "t2" }, { t2: "starting" })).toBe(
      true,
    );
    expect(entryCrewmateWorking({ author: "host", recordTaskId: "t3" }, { t3: "running" })).toBe(
      true,
    );
    expect(entryCrewmateWorking({ author: "host", recordTaskId: "t3" }, { t3: "idle" })).toBe(
      false,
    );
  });
});

/**
 * INF-16612, the captain: "the card shows nothing, uh, that tells me the
 * crewmate is working. Um, because I haven't replied to the card, so there's
 * no thread where we show that spinner". The rule: while a crewmate's turn
 * runs on a card that crewmate answers and the captain can reply to, the card
 * shows working in exactly one place it can draw; with no turn running it
 * shows none, and a first mate card with no thread shows none (the
 * composer's mark says so). Bounded check: every author, answerer, reply
 * mark, task activity, first mate state, thread home, fold, message count
 * and replyable state, run through `entryWorking` and `cardWorkingSign`.
 */
describe("cardWorkingSign", () => {
  const authors = ["crewmate", "firstmate", "host"] as const;
  const answerers = [undefined, "crewmate", "firstmate"] as const;
  const replies = [undefined, false] as const;
  const activities: TaskView["activity"][] = [null, "starting", "running", "idle", "interrupted"];
  const homes = ["none", "beside", "in-place"] as const;

  it("shows a running crewmate turn once on its card, and nothing otherwise", () => {
    let cases = 0;
    for (const author of authors)
      for (const answeredBy of answerers)
        for (const reply of replies)
          for (const activity of activities)
            for (const firstmateBusy of [false, true])
              for (const home of homes)
                for (const collapsed of [false, true])
                  for (const messages of [0, 1, 3])
                    for (const replyable of [false, true]) {
                      // A folded thread has no home; an open one is not folded.
                      if (collapsed && home !== "none") continue;
                      cases += 1;
                      const card = {
                        author,
                        taskId: "t1",
                        ...(answeredBy ? { answeredBy } : {}),
                        ...(reply === false ? { replies: false as const } : {}),
                      };
                      const working = entryWorking(card, firstmateBusy, { t1: activity });
                      const sign = cardWorkingSign(
                        card,
                        { replyable, home, collapsed, messages },
                        working,
                      );
                      const at = JSON.stringify({
                        card,
                        activity,
                        firstmateBusy,
                        home,
                        collapsed,
                        messages,
                        replyable,
                      });
                      const crewmateAnswers =
                        reply !== false &&
                        author !== "firstmate" &&
                        answeredBy !== "firstmate" &&
                        (author === "crewmate" || answeredBy === "crewmate");
                      const crewTurn = activity === "starting" || activity === "running";
                      if (crewmateAnswers && replyable)
                        expect(sign !== undefined, at).toBe(crewTurn);
                      if (crewmateAnswers && !crewTurn) expect(sign, at).toBeUndefined();
                      if (!replyable) expect(sign, at).toBeUndefined();
                      if (!crewmateAnswers && home === "none" && !(collapsed && messages > 0))
                        expect(sign, at).toBeUndefined();
                      // Each sign names a place this card draws now.
                      if (sign === "thread") expect(home, at).not.toBe("none");
                      if (sign === "latest-line") expect(collapsed && messages > 0, at).toBe(true);
                      if (sign === "before-thread")
                        expect(home === "none" && crewmateAnswers, at).toBe(true);
                    }
    expect(cases).toBe(3 * 3 * 2 * 5 * 2 * (3 * 2 * 3 * 2 - 2 * 3 * 2));
  });
});
