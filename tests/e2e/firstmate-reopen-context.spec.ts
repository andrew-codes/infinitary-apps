import { writeFileSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import { inSeatCommands } from "../../src/core/axi/appToolWords";
import { DELIVERY_CHANGES, DELIVERY_COMPLETE } from "../../src/core/orchestrator/contextDelivery";
import { scratchDir } from "../helpers/scratchDirs";
import { askFirstmate } from "./lastTurn";
import { type LaunchedApp, launchApp } from "./launch";
import { MOCK_MODEL_ID, MOCK_PROVIDER_ID, mockModelsJson } from "./mockModels";
import { type MockProviderServer, startMockProvider } from "./mockProvider";
import { latestServedTurn, providerMessages, servedContext } from "./providerRequest";

/**
 * INF-16813's approved plan, part 2: "Reopening the same conversation no
 * longer sends the whole context again." The captain's words on that plan:
 * "this is compacting way too fast". A model change at an idle moment lets
 * go of the first mate's session and opens the same conversation file on the
 * other model, as an account change or Retry does; that reopen carries only
 * what changed. An app restart still sends the whole context, since the new
 * process cannot vouch for what the conversation read.
 */

const NEXT_MODEL = "mock-next";

/** The context delivery line and model of the request that carried these words. */
async function servedFor(
  page: Page,
  provider: MockProviderServer,
  words: string,
): Promise<{ delivery: unknown; model: unknown; history: string[] }> {
  const before = provider.requestBodies().length;
  await askFirstmate(page, words);
  const body = provider
    .requestBodies()
    .slice(before)
    .find((one) =>
      latestServedTurn(one)?.segments.some(
        (segment) => segment.kind === "user" && segment.body.includes(words),
      ),
    );
  if (!body) throw new Error(`No request carried "${words}"`);
  return {
    delivery: servedContext(body)?.delivery,
    model: (JSON.parse(body) as { model?: unknown }).model,
    history: providerMessages(body)
      .filter((message) => message.role === "user")
      .map((message) => message.text),
  };
}

test("the first mate's context carries only changes across a reopen of the same conversation, and is whole after a restart", async () => {
  const userDataDir = scratchDir("infinitary-reopen-context-");
  const provider = await startMockProvider();
  const modelsJson = (port: number) => {
    const config = JSON.parse(mockModelsJson(port));
    config.providers[MOCK_PROVIDER_ID].models.push({
      id: NEXT_MODEL,
      name: "Next mock model",
      input: ["text", "image"],
    });
    return JSON.stringify(config);
  };
  const seen: { step: string; delivery: unknown; model: unknown; userMessages: number }[] = [];
  const record = async (page: Page, step: string, words: string) => {
    const served = await servedFor(page, provider, words);
    seen.push({
      step,
      delivery: served.delivery,
      model: served.model,
      userMessages: served.history.length,
    });
    return served;
  };
  const firstWords = "hello, first mate";
  let launched: LaunchedApp | undefined;
  try {
    launched = await launchApp({ reuseMockProvider: provider, userDataDir, modelsJson });
    const page = launched.page;
    await page.evaluate(
      ({ provider, id }) => window.infinitary.settings.setFirstmateModel({ provider, id }),
      { provider: MOCK_PROVIDER_ID, id: MOCK_MODEL_ID },
    );
    expect((await record(page, "first", firstWords)).delivery).toBe(
      inSeatCommands(DELIVERY_COMPLETE),
    );
    expect((await record(page, "second", "anything new?")).delivery).toBe(DELIVERY_CHANGES);

    await page.evaluate(
      ({ provider, id }) => window.infinitary.settings.setFirstmateModel({ provider, id }),
      { provider: MOCK_PROVIDER_ID, id: NEXT_MODEL },
    );
    const reopened = await record(page, "after the reopen", "still with me after the switch?");
    expect(reopened.model).toBe(NEXT_MODEL);
    expect(reopened.delivery).toBe(DELIVERY_CHANGES);
    // The changes rest on the conversation the session reopened: its first
    // message, with the complete context it carried, is still in what the model reads.
    const opening = reopened.history.find((text) => text.includes(firstWords));
    expect(opening).toBeDefined();
    expect(opening).toContain(inSeatCommands(DELIVERY_COMPLETE));

    await launched.close();
    launched = undefined;
    launched = await launchApp({ reuseMockProvider: provider, userDataDir, modelsJson });
    const restarted = await record(launched.page, "after the restart", "back after the restart?");
    expect(restarted.delivery).toBe(inSeatCommands(DELIVERY_COMPLETE));
  } finally {
    writeFileSync(test.info().outputPath("served.json"), JSON.stringify(seen, null, 2));
    await launched?.close();
    await provider.close();
  }
});
