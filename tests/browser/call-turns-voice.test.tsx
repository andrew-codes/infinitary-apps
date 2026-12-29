import { expect, test } from "vitest";
import { inSight, line, openFollowing, shared, text, turnOf, words } from "./callTurnLine";

/**
 * Intent: INF-15922's approved plan, "Open turns: one bubble and one line
 * per exchange", rules 4 and 6 (docs/live-voice/the-words.md). Fixture: a
 * voice's reply longer than its line, as the page holding the call tells how
 * much of it was heard. Failure: words not heard yet show, the newest word
 * heard is out of sight, or a cut reply shows more than was heard.
 */

test("the voice's words follow its sound with their newest in sight, and keep the last one heard when cut", async () => {
  const reply =
    "All calm here. Three tasks are running, two are done since breakfast, and nothing at all waits on you but the release card and the plan for the new message box";
  const bridge = await openFollowing();
  const voice = { reply: "r1", text: reply };
  const asked = [words("How are you today?")];
  const tell = (said: string, ended?: "cut") =>
    bridge.push(
      "inf:call:shared",
      shared(turnOf({ words: asked, voice: { ...voice, ...(ended ? { ended } : {}) } }), said),
    );
  tell("All calm");
  await expect.poll(() => text("firstmate")).toBe("All calm");
  const heard = reply.slice(0, reply.indexOf(" and the plan"));
  tell(heard);
  await expect.poll(() => text("firstmate")).toBe(heard);
  await expect.poll(() => line("firstmate")?.hasAttribute("data-cut-start")).toBe(true);
  expect(inSight(line("firstmate") as HTMLElement, "last")).toBe(true);
  tell(heard, "cut");
  await expect.poll(() => line("firstmate")?.classList.contains("arriving")).toBe(false);
  expect(text("firstmate")).toBe(heard);
  expect(inSight(line("firstmate") as HTMLElement, "first")).toBe(true);
});
