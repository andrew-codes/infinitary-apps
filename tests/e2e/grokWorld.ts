import { join } from "node:path";
import type { Page } from "@playwright/test";
import { seedAccountAuth, seedAccountRegistry, seedAccountStore } from "./accountFixtures";
import { MOCK_PROVIDER_ID, mockModelsJson } from "./mockModels";
import { seedQuotaFixture } from "./quotaFixtures";
import { starterFor } from "./starters";

/** The stand-in xAI models the review model menus are read against. */
export const GROK = starterFor("xai", "medium");
export const HEAVY = `${GROK}-heavy`;
export const MINI = `${GROK}-mini`;
export const GROK_NAME = "Grok 5";
export const HEAVY_NAME = "Grok 5 Heavy";
export const MINI_NAME = "Grok 5 Mini";

/** One xAI key and its three models, served by the stand-in provider, the Mini's allowance used up. */
export function xaiWorld(dir: string) {
  process.env.PI_OFFLINE = "1";
  seedAccountStore(dir, "xai", "acct_crew");
  seedAccountAuth(dir, "xai", "acct_crew", { xai: { type: "api_key", key: "disposable-key" } });
  seedAccountRegistry(dir, [
    {
      id: "acct_crew",
      providerId: "xai",
      kind: "api_key",
      label: "Crew",
      enabled: true,
      createdAt: 1,
    },
  ]);
  const quota = join(dir, "quota");
  const generatedAt = new Date().toISOString();
  seedQuotaFixture(
    quota,
    { generatedAt, providers: [] },
    {
      generatedAt,
      models: [
        { provider: "grok", id: GROK, label: GROK_NAME, effectivePercentRemaining: 80 },
        { provider: "grok", id: HEAVY, label: HEAVY_NAME, effectivePercentRemaining: 80 },
        { provider: "grok", id: MINI, label: MINI_NAME, effectivePercentRemaining: 0 },
      ],
    },
  );
  return {
    modelsJson: (port: number) => {
      const config = JSON.parse(mockModelsJson(port));
      config.providers.xai = {
        ...config.providers[MOCK_PROVIDER_ID],
        models: [
          { id: GROK, name: GROK_NAME, input: ["text", "image"] },
          { id: HEAVY, name: HEAVY_NAME, input: ["text", "image"] },
          { id: MINI, name: MINI_NAME, input: ["text", "image"] },
        ],
      };
      return JSON.stringify(config);
    },
    quotaDir: quota,
  };
}

/** Settings places Grok at Normal, Heavy at Hard and On demand, and the Mini at Hard. */
export async function placeModels(page: Page): Promise<void> {
  await page.evaluate(
    async ([grok, heavy, mini]) => {
      await window.infinitary.models.setSlotMembership(grok, "medium", true);
      await window.infinitary.models.setSlotMembership(heavy, "high", true);
      await window.infinitary.models.setSlotMembership(heavy, "premium", true);
      await window.infinitary.models.setSlotMembership(mini, "high", true);
    },
    [`xai/${GROK}`, `xai/${HEAVY}`, `xai/${MINI}`] as const,
  );
}
