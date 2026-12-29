import { existsSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { expect } from "@playwright/test";
import { STARTER_SLOTS } from "../../src/shared/modelSlots";
import { OPENCODE_GO_PROVIDER_ID } from "../../src/shared/providers";
import { seedAccountAuth, seedAccountRegistry, seedAccountStore } from "./accountFixtures";
import { type LaunchedApp, launchApp } from "./launch";
import { mainProcessSettled } from "./mainProcess";
import { MOCK_KEY_PROVIDER_ID, mockProviderOverrideModelsJson } from "./mockModels";
import { type MockProviderServer, type Scenario, startMockProvider } from "./mockProvider";
import { starterFor } from "./starters";

/**
 * An app with an OpenCode Go account whose monthly allowance is used up until
 * weeks from now, against stand-ins for both of OpenCode's sides: its usage
 * reading, in the shape its docs give (opencode.ai/docs/go, "Usage"), and its
 * model requests, which it serves or refuses with the bodies its public
 * repository answers with. Nothing here reaches OpenCode.
 * @journey-area src/core/quota/creditsSwitch.ts
 */

export const OPENCODE_GO_ACCOUNT = "acct_opencode_go";
export const OPENCODE_GO_NAME = "OpenCode Go · Personal";
const OPENROUTER_ACCOUNT = "acct_openrouter_fallback";
/** The model hard tasks start on with OpenCode Go. */
const HIGH_MODEL = starterFor(OPENCODE_GO_PROVIDER_ID, "high");
export const HIGH_KEY = `${OPENCODE_GO_PROVIDER_ID}/${HIGH_MODEL}`;
/** The model work falls to while OpenCode Go serves none, one level down. */
export const FALLBACK_KEY = `${MOCK_KEY_PROVIDER_ID}/~openai/gpt-luna-latest`;

const HOUR = 3_600_000;

const REFUSALS = {
  "Use balance off": {
    status: 429,
    error: { type: "GoUsageLimitError", message: "Go usage limit exceeded" },
  },
  "balance spent": {
    status: 402,
    error: { type: "CreditsError", message: "Your OpenCode Go limit is used up." },
  },
} as const;

/** OpenCode's side: what it answers next, and every model request it heard. */
export class OpenCode {
  readonly resetsAt = Date.now() + 20 * 24 * HOUR;
  answer: "serves" | keyof typeof REFUSALS = "serves";
  /** The usage readings taken so far. */
  reads = 0;
  private mock: MockProviderServer | undefined;
  private readonly usage: Server = createServer();
  private usageUrl = "";

  /** `scenarios` are the journey's own, asked after OpenCode's refusals. */
  async start(scenarios: readonly Scenario[] = []): Promise<void> {
    const refusing: Scenario =
      () =>
      ({ body }) =>
        modelOf(body) === HIGH_MODEL && this.answer !== "serves"
          ? { refusal: REFUSALS[this.answer] }
          : undefined;
    this.mock = await startMockProvider({ scenarios: [refusing, ...scenarios] });
    this.usage.on("request", (_request, response) => {
      this.reads += 1;
      const meter = (percent: number, resetsAt: number) => ({
        status: percent >= 100 ? "rate-limited" : "ok",
        percent,
        resetsAt: new Date(resetsAt).toISOString(),
      });
      response.writeHead(200, { "content-type": "application/json" });
      response.end(
        JSON.stringify({
          usage: {
            rolling: meter(12, Date.now() + 3 * HOUR),
            weekly: meter(61, Date.now() + 70 * HOUR),
            monthly: meter(100, this.resetsAt),
          },
        }),
      );
    });
    await new Promise<void>((resolve) => this.usage.listen(0, "127.0.0.1", resolve));
    this.usageUrl = `http://127.0.0.1:${(this.usage.address() as AddressInfo).port}/usage`;
  }

  /** How many model requests OpenCode heard, the app's own short questions included. */
  asked(): number {
    const own = new Set(Object.keys(STARTER_SLOTS[OPENCODE_GO_PROVIDER_ID] ?? {}));
    return (this.mock?.allRequestBodies() ?? []).filter((body) => own.has(modelOf(body) ?? ""))
      .length;
  }

  /** How many of them were for the model hard tasks start on, the only one refused here. */
  askedForWork(): number {
    return (this.mock?.allRequestBodies() ?? []).filter((body) => modelOf(body) === HIGH_MODEL)
      .length;
  }

  /**
   * The app, its first mate on OpenRouter beside the OpenCode Go account, or,
   * with `alone`, on the OpenCode Go account as its only one. A folder used
   * before is that app started again.
   */
  async launch(userDataDir: string, alone = false): Promise<LaunchedApp> {
    if (!this.mock) throw new Error("Start OpenCode's stand-in first");
    const again = existsSync(join(userDataDir, "accounts", "registry.json"));
    if (!again) seed(userDataDir, alone);
    const launched = await launchApp({
      userDataDir,
      reuseMockProvider: this.mock,
      modelsJson: (port) =>
        JSON.stringify({
          providers: {
            ...JSON.parse(mockProviderOverrideModelsJson(port)).providers,
            ...JSON.parse(mockProviderOverrideModelsJson(port, OPENCODE_GO_PROVIDER_ID)).providers,
          },
        }),
      env: { INFINITARY_OPENCODE_GO_USAGE_URL: this.usageUrl },
    });
    if (!again) await seat(launched, alone ? HIGH_KEY : FALLBACK_KEY);
    await mainProcessSettled(launched.app);
    return launched;
  }

  async stop(): Promise<void> {
    await new Promise<void>((resolve) => this.usage.close(() => resolve()));
    await this.mock?.close();
  }
}

function modelOf(body: string): string | undefined {
  return /"model":"([^"]+)"/.exec(body)?.[1];
}

function seed(userDataDir: string, alone: boolean): void {
  const accounts = [
    { id: OPENCODE_GO_ACCOUNT, providerId: OPENCODE_GO_PROVIDER_ID },
    ...(alone ? [] : [{ id: OPENROUTER_ACCOUNT, providerId: MOCK_KEY_PROVIDER_ID }]),
  ];
  for (const { id, providerId } of accounts) {
    seedAccountStore(userDataDir, providerId, id);
    seedAccountAuth(userDataDir, providerId, id, {
      [providerId]: { type: "api_key", key: `stand-in-key-${id}` },
    });
  }
  seedAccountRegistry(
    userDataDir,
    accounts.map((account, index) => ({
      ...account,
      kind: "api_key",
      label: "Personal",
      enabled: true,
      createdAt: Date.parse("2026-11-20T00:00:00Z") + index,
    })),
  );
}

/** Puts the first mate on `key` as its picker does, giving it the medium level when it has none. */
async function seat({ page }: LaunchedApp, key: string): Promise<void> {
  const slotted = () =>
    page.evaluate(async (wanted) => {
      const view = await window.infinitary.models.slots();
      return view.models.find((model) => `${model.provider}/${model.id}` === wanted)?.slots ?? null;
    }, key);
  await expect.poll(slotted, { timeout: 30_000 }).not.toBeNull();
  if (key === FALLBACK_KEY) {
    await page.evaluate(
      (wanted) => window.infinitary.models.setSlotMembership(wanted, "medium", true),
      key,
    );
    await expect.poll(slotted).toEqual(["medium"]);
  }
  await page.evaluate((wanted) => {
    const [provider, ...rest] = wanted.split("/");
    return window.infinitary.settings.setFirstmateModel({
      provider: provider as string,
      id: rest.join("/"),
    });
  }, key);
  await page.evaluate(() => window.infinitary.quota.refresh());
}
