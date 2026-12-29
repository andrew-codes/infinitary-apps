/**
 * The sign-ins the call replay holds Grok Voice and Nova Sonic on
 * (docs/live-voice.md, "The call replay"). Neither takes a key from the
 * environment: Grok Voice talks on a Grok subscription sign-in and Nova Sonic
 * on an Amazon Bedrock account's AWS profile, so the replay reads the app's
 * own account store, read-only, and reaches only the account its command line
 * names. A replay spends on no sign-in nobody named, and each voice opens as a
 * call opens it (`openHomeCalls`): Grok on its sign-in's own runtime, Nova on
 * the AWS profile that account names.
 *
 * This module imports the app core, so the replay loads it through the Vite
 * module runner; vitest imports it directly.
 */

import { BEDROCK_PROVIDER_ID } from "../../src/shared/providers.ts";
import { LIVE_VOICE_GROK_PROVIDER } from "../../src/shared/liveVoice.ts";
import type { LiveVoiceModelsOptions, VoiceAccount } from "../../src/core/call/liveVoiceModels.ts";
import { type BedrockVoicePlace, bedrockVoicePlace, type ConnectNova } from "../../src/core/pi/bedrockVoice.ts";
import { appPathsFor } from "../../src/core/paths.ts";
import { AccountVault } from "../../src/core/pi/accountVault.ts";
import { PiAccountBackend } from "../../src/core/pi/piAccountBackend.ts";
import { readOnlyVault } from "../evals/readOnlyVault.ts";

/** What the replay may do with the account store: read accounts and bind a named one's runtime. */
export type SignInStore = Pick<AccountVault, "list" | "get" | "runtimeFor">;

/** The two kinds of sign-in a replayed voice can need. */
export type SignInKind = "grok" | "bedrock";

const PROVIDERS: Record<SignInKind, string> = {
  grok: LIVE_VOICE_GROK_PROVIDER,
  bedrock: BEDROCK_PROVIDER_ID,
};

/** The flag that names each kind's account, for the refusals. */
export const SIGN_IN_FLAGS: Record<SignInKind, string> = {
  grok: "--grok-account",
  bedrock: "--bedrock-account",
};

/** The app's account store at `userData`, as the evaluations open it: read-only. */
export function accountStore(userData: string): SignInStore {
  const paths = appPathsFor(userData);
  return readOnlyVault(
    AccountVault.create(paths, { pi: new PiAccountBackend({ modelsPath: paths.modelsPath }) }),
  );
}

/** The kind's own accounts: a Grok one only as a subscription sign-in, which Grok Voice needs. */
function ofKind(store: SignInStore, kind: SignInKind) {
  return store
    .list(PROVIDERS[kind])
    .filter((account) => kind !== "grok" || account.kind === "subscription_oauth");
}

export type SignInChoice = { kind: SignInKind; id: string; label: string; enabled: boolean };

/** The accounts a replay may name, by id and label; this reads no credential and binds no runtime. */
export function signInChoices(store: SignInStore): SignInChoice[] {
  return (["grok", "bedrock"] as const).flatMap((kind) =>
    ofKind(store, kind).map((account) => ({
      kind,
      id: account.id,
      label: account.label,
      enabled: account.enabled,
    })),
  );
}

/**
 * The account named for `kind`, refused unless it is that kind's own and on,
 * before anything reads its sign-in.
 */
export function namedSignIn(store: SignInStore, kind: SignInKind, id: string): VoiceAccount {
  const account = ofKind(store, kind).find((entry) => entry.id === id);
  if (!account)
    throw new Error(
      `${SIGN_IN_FLAGS[kind]} ${id} names no ${kind === "grok" ? "Grok subscription sign-in" : "Amazon Bedrock account"}; --accounts lists them`,
    );
  if (!account.enabled) throw new Error(`${SIGN_IN_FLAGS[kind]} ${id} names an account that is off`);
  return { id: account.id, enabled: true, kind: account.kind };
}

/**
 * What `LiveVoiceModels` reaches Grok Voice and Nova Sonic through, limited
 * to the named accounts: an unnamed kind lists no account, so its voices
 * cannot open. `kept` hears the Grok sign-in's token before the session
 * sends it, so the replay can keep it out of what it writes.
 */
export function signInReach(
  store: SignInStore,
  named: Partial<Record<SignInKind, string>>,
  connect: (place: BedrockVoicePlace, model: string) => ConnectNova,
  kept: (token: string) => void = () => {},
): Pick<LiveVoiceModelsOptions, "grokAccounts" | "bindGrok" | "bedrock"> {
  const grok = named.grok ? namedSignIn(store, "grok", named.grok) : undefined;
  const bedrock = named.bedrock ? namedSignIn(store, "bedrock", named.bedrock) : undefined;
  const runtime = (account: VoiceAccount | undefined, accountId: string) => {
    if (account?.id !== accountId) return Promise.reject(new Error("401 not a named sign-in"));
    return store.runtimeFor(accountId);
  };
  return {
    grokAccounts: () => (grok ? [grok] : []),
    bindGrok: async (accountId) => {
      const bound = await runtime(grok, accountId);
      const token = (await bound.getAuth(LIVE_VOICE_GROK_PROVIDER))?.auth.apiKey;
      if (typeof token === "string" && token) kept(token);
      return bound;
    },
    bedrock: {
      accounts: () => (bedrock ? [bedrock] : []),
      place: async (accountId) =>
        bedrockVoicePlace(
          (await (await runtime(bedrock, accountId)).getAuth(BEDROCK_PROVIDER_ID))?.env,
        ),
      connect,
    },
  };
}
