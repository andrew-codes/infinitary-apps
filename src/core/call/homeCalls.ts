import { OPENROUTER_PROVIDER_ID } from "@shared/budgetProviders";
import type { Card } from "@shared/cards";
import type { FmEvent } from "@shared/events";
import { LIVE_VOICE_GROK_PROVIDER } from "@shared/liveVoice";
import { BEDROCK_PROVIDER_ID, CODEX_PROVIDER_ID } from "@shared/providers";
import type { IntegrationKeys } from "../integrations/secrets";
import { appPathsFor } from "../paths";
import type { AccountVault } from "../pi/accountVault";
import { bedrockVoiceMiss, bedrockVoicePlace, connectNova } from "../pi/bedrockVoice";
import type { ModelRuntime } from "../pi/types";
import type { SessionBinding } from "../session/session";
import type { StandIns } from "../standIns";
import type { SettingsStore } from "../storage/settingsStore";
import { type CallFirstMate, Calls, type CallsOptions } from "./calls";
import { buildCallTraces, pruneCallTraces } from "./callTrace";
import { GEMINI_API_URL, liveVoiceKeys } from "./liveVoiceKeys";
import { LiveVoiceModels, type LiveVoiceModelsOptions } from "./liveVoiceModels";
import { MOVE_BY_MS, MOVE_LOOK_MS } from "./quietSession";
import { loadSpeechModel, type SpeechModel, speechModelPath } from "./speechDetector";
import type { VoiceCardHost } from "./voiceCardActs";
import { VoiceSamples } from "./voiceSamples";

/**
 * The live voice models list and calls, built at the home (docs/live-voice.md).
 * The Gemini key is a Secrets entry of its own; a Grok call uses the Grok
 * subscription sign-in's own runtime, as Grok pictures do; an OpenAI
 * connection opens its own voices, so its key stays with its owner.
 */
export function openHomeCalls(input: {
  build: {
    packaged: boolean;
    resourcesDir: string;
    appDir: string;
    userDataDir: string;
    version: string;
  };
  settings: SettingsStore;
  keys: IntegrationKeys;
  vault: Pick<
    AccountVault,
    "list" | "connectedSync" | "openAiVoiceAccounts" | "openAiVoiceSocket" | "openAiVoiceMiss"
  >;
  bindAccount(accountId: string, providerId: string): Promise<SessionBinding>;
  firstMate: () => CallFirstMate;
  card(cardId: string): Card | undefined;
  /** The cards a call's voice can bring up (`callCards.ts`). */
  cards?: CallsOptions["cards"];
  /** What the voice does on the card in front (`voiceCardActs.ts`). */
  cardActs?: VoiceCardHost;
  onEvent(listener: (event: FmEvent) => void): () => void;
  recordUsage: LiveVoiceModelsOptions["recordUsage"] & CallsOptions["recordUsage"];
  /** Stand-in addresses and times, honored only in development and journeys (`standIns.ts`). */
  standIns: Pick<
    StandIns,
    "liveVoiceGrokUrl" | "liveVoiceGeminiUrl" | "bedrockUrl" | "liveVoiceQuietMs"
  >;
}): { liveVoice: LiveVoiceModels; voiceSamples: VoiceSamples; calls: Calls } {
  const stand = input.standIns;
  const geminiUrl = stand.liveVoiceGeminiUrl ?? GEMINI_API_URL;
  const keys = liveVoiceKeys({
    secrets: input.keys,
    settings: input.settings,
    url: geminiUrl,
    given: () => void liveVoice.keyGiven().catch(() => undefined),
  });
  const accounts = (providerId: string) =>
    input.vault.list(providerId).map((account) => ({
      id: account.id,
      enabled: account.enabled,
      kind: account.kind,
      connected: input.vault.connectedSync(account.id) !== false,
    }));
  const runtime = async (accountId: string, providerId: string): Promise<ModelRuntime> => {
    const binding = await input.bindAccount(accountId, providerId);
    // i18n-exempt: never shown; the call reads it as an unreachable sign-in
    if (binding.backend !== "pi") throw new Error("401 not a sign-in of this provider");
    return binding.runtime;
  };
  // Loaded on the first call and kept: each call gets a detector of its own on it.
  let speech: Promise<SpeechModel | undefined> | undefined;
  const liveVoice = new LiveVoiceModels({
    settings: input.settings,
    keys,
    grokAccounts: () => accounts(LIVE_VOICE_GROK_PROVIDER),
    bindGrok: (accountId) => runtime(accountId, LIVE_VOICE_GROK_PROVIDER),
    bedrock: {
      accounts: () => accounts(BEDROCK_PROVIDER_ID),
      place: async (accountId) => {
        const env = (
          await (await runtime(accountId, BEDROCK_PROVIDER_ID)).getAuth(BEDROCK_PROVIDER_ID)
        )?.env;
        return bedrockVoicePlace(env) ?? bedrockVoiceMiss(env);
      },
      connect: (place, model) => connectNova(place, model, stand.bedrockUrl),
    },
    openAi: {
      accounts: () => input.vault.openAiVoiceAccounts(),
      socket: (accountId, voice) => input.vault.openAiVoiceSocket(accountId, voice),
      miss: () => input.vault.openAiVoiceMiss(),
      subscriptions: () => accounts(CODEX_PROVIDER_ID),
    },
    openRouter: {
      accounts: () => accounts(OPENROUTER_PROVIDER_ID),
      key: async (accountId) =>
        (await (await runtime(accountId, OPENROUTER_PROVIDER_ID)).getAuth(OPENROUTER_PROVIDER_ID))
          ?.auth.apiKey,
    },
    ...(stand.liveVoiceGrokUrl ? { grokUrl: stand.liveVoiceGrokUrl } : {}),
    ...(stand.liveVoiceQuietMs
      ? {
          quietTimes: {
            quietMs: stand.liveVoiceQuietMs,
            moveLookMs: MOVE_LOOK_MS,
            moveByMs: MOVE_BY_MS,
          },
        }
      : {}),
    geminiUrl,
    recordUsage: input.recordUsage,
    speech: async () => {
      speech ??= loadSpeechModel(speechModelPath(input.build));
      return (await speech)?.detector();
    },
  });
  const { callTracesDir: tracesDir, voiceSamplesDir } = appPathsFor(input.build.userDataDir);
  const voiceSamples = new VoiceSamples({
    voices: liveVoice,
    dir: voiceSamplesDir,
    recordUsage: input.recordUsage,
  });
  void pruneCallTraces(tracesDir);
  const calls = new Calls({
    voices: liveVoice,
    firstMate: {
      converse: (turn) => input.firstMate().converse(turn),
      spokenOnCall: (askIds) => input.firstMate().spokenOnCall(askIds),
    },
    card: input.card,
    ...(input.cards ? { cards: input.cards } : {}),
    ...(input.cardActs ? { cardActs: input.cardActs } : {}),
    onEvent: input.onEvent,
    recordUsage: input.recordUsage,
    traces: buildCallTraces(tracesDir, input.build.version),
  });
  return { liveVoice, voiceSamples, calls };
}
