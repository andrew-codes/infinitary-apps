import type { CardAction } from "@shared/cards";
import { expect, test } from "vitest";
import { page, userEvent } from "vitest/browser";
import { fakeBridge } from "./bridge";
import { seededHome, subscribed } from "./freshHome";
import { answerStack, bodyDrawn, inCardBody, stageAtRest } from "./stack";
import { openSize, openWindow } from "./window";

// Intent: outside issue #1505, reproduced by INF-13501: a long answer in a card question's
// Something else field was cut at 500 characters mid-word with nothing shown, and the
// default sent the cut words. The field now keeps every character, shows its count from
// 400, and past 500 holds the default, its click putting focus back in the field.
// Fixture: the reproduction's card and its 782-character answer, whose 500th character
// falls mid-word.

const TITLE = "Choose how the weekly summary is written";
const ACTIONS: CardAction[] = [
  { id: "later", label: "Not now", variant: "secondary" },
  { id: "go", label: "Write it", variant: "primary", default: true },
];
const BODY =
  `<p>The weekly summary goes to the team every Friday.</p>` +
  `<fieldset><legend>How should the summary read?</legend>` +
  `<label><input type="radio" name="tone" value="short" required data-inf-recommended> A short list</label>` +
  `<label><input type="radio" name="tone" value="long" required> A long letter</label>` +
  `<label><input type="radio" name="tone" value="other" data-inf-write-in> Something else</label>` +
  `</fieldset>`;
const LONG =
  "Please do write it as a short letter rather than a list, but keep it skimmable: open with one sentence that says whether the week went to plan, then give each project its own short paragraph with what shipped, what slipped and why, and who is waiting on whom. Name people only when they need to act. Leave out the numbers from the build dashboard unless something broke, and if it did, say what broke, when it was fixed and whether anyone outside the team noticed. End with the three things we most need help with next week, each with an owner and a date. Keep the whole thing under four hundred words, use plain language with no acronyms we have not spelled out before, and send me a draft on Thursday afternoon so I can check the tone before it goes to everyone on Friday morning.";
// The same answer shortened by hand to its first 431 characters, ending on a whole word.
const SHORTENED = LONG.slice(0, 431);

const readField = () =>
  inCardBody(TITLE, () => {
    const field = document.querySelector<HTMLTextAreaElement>("textarea[data-inf-write-in-field]");
    const count = document.querySelector<HTMLElement>("[data-inf-write-in-count]");
    return {
      value: field?.value ?? "",
      invalid: field?.getAttribute("aria-invalid") ?? null,
      focused: document.activeElement === field,
      describedByCount: Boolean(count?.id) && field?.getAttribute("aria-describedby") === count?.id,
      count: count && !count.hidden ? count.textContent : null,
      band: count?.getAttribute("data-inf-band") ?? null,
    };
  });

async function pasteIntoField(text: string): Promise<void> {
  const field = page.frameLocator(page.elementLocator(await bodyDrawn(TITLE))).getByRole("textbox");
  await field.click();
  await userEvent.keyboard("{ControlOrMeta>}a{/ControlOrMeta}{Backspace}");
  const source = document.createElement("textarea");
  source.value = text;
  document.body.append(source);
  source.select();
  await userEvent.copy();
  source.remove();
  await field.click();
  await userEvent.paste();
}

test("a long Something else answer is kept whole, counted and held until it fits", async () => {
  const home = subscribed(
    await seededHome({ cardId: "card-write-in-limit", title: TITLE, body: BODY, actions: ACTIONS }),
  );
  const bridge = fakeBridge(home);
  answerStack(bridge, home);
  bridge.answer("inf:cards:act", {});
  await openSize();
  await openWindow(bridge);
  const frame = page.frameLocator(page.elementLocator(await bodyDrawn(TITLE)));
  await stageAtRest();
  const writeIt = page.getByRole("button", { name: "Write it", exact: true });

  await frame.getByRole("radio", { name: "Something else" }).click();
  await userEvent.keyboard("A short letter");
  await expect
    .poll(readField)
    .toMatchObject({ value: "A short letter", count: null, invalid: null });

  await pasteIntoField(LONG);
  await expect.poll(readField).toEqual({
    value: LONG,
    invalid: "true",
    focused: true,
    describedByCount: true,
    count: "782 / 500",
    band: "over",
  });
  await expect.element(writeIt).toHaveAttribute("aria-disabled", "true");

  // The held default sends nothing and puts focus back in the field.
  await frame.getByRole("radio", { name: "A long letter" }).click();
  await frame.getByRole("radio", { name: "Something else" }).click();
  (document.activeElement as HTMLElement | null)?.blur();
  // Playwright never clicks an aria-disabled button, so the held press goes to the element itself.
  (writeIt.element() as HTMLElement).click();
  await expect.poll(async () => (await readField()).focused).toBe(true);
  expect(bridge.requests("inf:cards:act")).toEqual([]);

  await pasteIntoField(SHORTENED);
  await expect
    .poll(readField)
    .toMatchObject({ value: SHORTENED, count: "431 / 500", band: "near", invalid: null });
  await expect.element(writeIt).not.toHaveAttribute("aria-disabled");
  await writeIt.click();
  await expect.poll(() => bridge.requests("inf:cards:act").length).toBe(1);
  const value = bridge.requests("inf:cards:act")[0]?.[3] as {
    answers?: { name: string; written?: string }[];
  };
  expect(value.answers?.find((answer) => answer.name === "tone")?.written).toBe(SHORTENED);
});
