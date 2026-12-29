import { expect, test } from "@playwright/test";
import { FIRSTMATE_FAILURE_TITLE } from "../../src/core/orchestrator/hostCards";
import { waitForFirstmateIdle } from "./crew";
import { launchApp } from "./launch";
import { MOCK_PROVIDER_ID, mockModelsJson } from "./mockModels";
import { promptInput } from "./prompt";
import {
  REFUSED_MODEL,
  REFUSED_MODEL_MARKER,
  REFUSED_MODEL_WORDS,
  refusedModel,
  SERVED_MODEL,
} from "./scenarios/refusedModel";
import { expectNoCard, shownCard, shownCardFrame, shownEntry } from "./stack";

/**
 * An account whose plan does not serve the first mate's model (the captain's
 * report of one Codex account, and their pick "Ask first: one press, and the
 * model never changes unseen"; docs/inbox.md, "Stuck at its provider"): the
 * real app asks three times, stops, and moves to the account's other model
 * on the press alone, which answers what was asked.
 */
test("a model the account refuses stops after three tries, and one press answers the messages on another", async () => {
  const launched = await launchApp({
    withMockProvider: true,
    scenarios: [refusedModel],
    modelsJson: (port) => {
      const config = JSON.parse(mockModelsJson(port));
      Object.assign(config.providers[MOCK_PROVIDER_ID], {
        name: "Codex",
        models: [REFUSED_MODEL, SERVED_MODEL].map((model) => ({
          ...model,
          input: ["text", "image"],
        })),
      });
      return JSON.stringify(config);
    },
  });
  const { page } = launched;
  const firstmateModel = () => page.evaluate(() => window.infinitary.settings.getFirstmateModel());
  /** The messages each request on `model` carried, one entry a request. */
  const asked = (model: string) =>
    (launched.mockProvider?.requestBodies() ?? []).filter(
      (body) =>
        body.includes(REFUSED_MODEL_MARKER) &&
        (JSON.parse(body) as { model?: string }).model === model,
    );
  try {
    await page.evaluate((model) => window.infinitary.settings.setFirstmateModel(model), {
      provider: MOCK_PROVIDER_ID,
      id: REFUSED_MODEL.id,
    });
    await waitForFirstmateIdle(page);
    for (const [at, words] of ["which tasks are open?", "are you there?", "hello?"].entries()) {
      await promptInput(page).fill(`${REFUSED_MODEL_MARKER}: ${words}`);
      await promptInput(page).press("Enter");
      await expect.poll(() => asked(REFUSED_MODEL.id).length).toBe(at + 1);
      await expect(shownCard(page, FIRSTMATE_FAILURE_TITLE)).toBeVisible();
    }
    const move = shownEntry(page).getByRole("button", { name: `Move to ${SERVED_MODEL.id}` });
    await expect(move).toBeVisible();
    await expect(shownCardFrame(page).locator("body")).toContainText(REFUSED_MODEL_WORDS);
    expect(await firstmateModel()).toMatchObject({ id: REFUSED_MODEL.id });
    await move.click();
    await expect.poll(() => asked(SERVED_MODEL.id).length).toBeGreaterThan(0);
    const answered = asked(SERVED_MODEL.id)[0];
    for (const words of ["which tasks are open?", "are you there?", "hello?"])
      expect(answered).toContain(words);
    expect(await firstmateModel()).toMatchObject({ id: SERVED_MODEL.id });
    expect(asked(REFUSED_MODEL.id)).toHaveLength(3);
    await expectNoCard(page, FIRSTMATE_FAILURE_TITLE);
  } finally {
    await launched.close();
  }
});
