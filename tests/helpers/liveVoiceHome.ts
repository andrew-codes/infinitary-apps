import type { VoiceStandIn } from "../../src/core/call/voiceStandIn";
import type { AccountRecord } from "../../src/core/pi/accountVault";
import { openDatabase } from "../../src/core/storage/db";
import { SettingsStore } from "../../src/core/storage/settingsStore";
import { GROK_VOICE_MODEL, LIVE_VOICE_APPROVAL_VERSION } from "../../src/shared/liveVoice";
import { seedAccountAuth, seedAccountRegistry, seedAccountStore } from "../e2e/accountFixtures";
import { MOCK_MODEL_ID, MOCK_PROVIDER_ID } from "../e2e/mockModels";

/** A Grok subscription sign-in, on, whose session token is a made-up one, for the registry the caller seeds. */
export function seedGrokSubscription(userDataDir: string): AccountRecord {
  seedAccountStore(userDataDir, "xai", "acct-grok");
  seedAccountAuth(userDataDir, "xai", "acct-grok", {
    xai: {
      type: "oauth",
      access: "grok-session-made-up-for-tests",
      refresh: "r",
      expires: Date.now() + 30 * 24 * 60 * 60 * 1000,
    },
  });
  return {
    id: "acct-grok",
    providerId: "xai",
    kind: "subscription_oauth",
    label: "Personal",
    enabled: true,
    createdAt: Date.parse("2026-08-01T00:00:00Z"),
  };
}

/**
 * A first mate's computer where a person signed in to Grok and picked Grok
 * Voice, as Settings leaves it after the approval screen and test call
 * (docs/live-voice.md, "Settings"); the voice itself is the test's
 * `VoiceStandIn`. The first mate is kept on the mock provider: left to
 * choose, it takes the subscription and sends its turns to the real xAI.
 */
export function seedGrokVoicePicked(userDataDir: string): void {
  seedAccountRegistry(userDataDir, [seedGrokSubscription(userDataDir)]);
  const db = openDatabase(userDataDir);
  const settings = new SettingsStore(db);
  settings.setLiveVoice({
    version: 1,
    pick: { source: "xai", model: GROK_VOICE_MODEL },
    approvals: { xai: LIVE_VOICE_APPROVAL_VERSION },
  });
  settings.setFirstmateModel({ provider: MOCK_PROVIDER_ID, id: MOCK_MODEL_ID });
  db.close();
}

/**
 * The card note's own title line (`cardNoteText` in `src/core/prompts/liveVoiceCall.ts`):
 * a call in a window that runs moves also gets the cards list, which names every open
 * card, so a title alone in the instructions no longer says which card is in front.
 */
export const cardInFront = (title: string): string => `Title: "${title}"`;

/**
 * The handle the cards list in the voice's newest instructions gives the card
 * titled `title`, as a real voice reads it there; empty until the list names it.
 * The list reaches the voice in an update after the call's tools do.
 */
export const cardHandle = (voice: VoiceStandIn, title: string): string =>
  (voice.instructions() ?? "")
    .split("\n")
    .find((one) => one.includes(` "${title}" (`))
    ?.split(" ")[0] ?? "";

/** The result the app gave the voice for one press, once given. */
export const resultOf = (voice: VoiceStandIn, callId: string): string | undefined =>
  voice.received.flatMap((message) => {
    const item = message.item as { type?: string; call_id?: string; output?: string } | undefined;
    return message.type === "conversation.item.create" &&
      item?.type === "function_call_output" &&
      item.call_id === callId
      ? [item.output ?? ""]
      : [];
  })[0];
