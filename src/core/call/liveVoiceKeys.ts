import { randomUUID } from "node:crypto";
import * as m from "@shared/i18n/messages.generated";
import type { SecretConsumer } from "@shared/secrets";
import type { IntegrationKeys } from "../integrations/secrets";
import { QuotaTransportError, readBoundedBody } from "../quota/http";
import type { SecretBroker } from "../secrets/brokers";
import { canonical, sha256 } from "../secrets/custody";
import type { KeyPlace } from "../secrets/keyPlaces";
import type { SettingsStore } from "../storage/settingsStore";

/**
 * The Gemini key a person gives Live voice (docs/live-voice.md, "A Gemini
 * key"): kept in Secrets as a hidden entry of the `live-voice` consumer and
 * spent only through this broker, which sends it to Google's own address
 * for one of two requests: the list of live models, and a one-session token
 * for each session a call opens. The key never leaves Secrets; the token opens one
 * session and expires. A computer without Secrets offers no Gemini model.
 */

export const LIVE_VOICE_BROKER = "live-voice";
const LIVE_VOICE_CONSUMER = "live-voice" satisfies SecretConsumer;

/** Google's Generative Language API, or a stand-in's in a development run. */
export const GEMINI_API_URL = "https://generativelanguage.googleapis.com";

/** A token opens its session within two minutes and holds it for at most thirty. */
const NEW_SESSION_MS = 2 * 60_000;
/** How long a one-session token holds; a call moves to a new session before then. */
export const TOKEN_LIFE_MS = 30 * 60_000;

/** The largest answer read from Google: a model list runs to tens of kilobytes. */
const MAX_REPLY_BYTES = 2 * 1024 * 1024;

/** A live model in Google's list; `leftOut` marks one Live voice does not offer. */
export type GeminiLiveModel = { model: string; name: string; leftOut?: true };

/** What one keyed request came to; the key never appears in it. */
export type KeyedOutcome<T> =
  | { ok: true; value: T }
  | {
      ok: false;
      why: "no-key" | "rejected" | "region" | "limited" | "unreachable" | "failed" | "unavailable";
    };

type Operation = "models" | "token";

export type LiveVoiceKeysDeps = {
  secrets: Pick<
    IntegrationKeys,
    "shown" | "keepHidden" | "forgetHidden" | "registerBroker" | "registerPlace" | "use"
  >;
  settings: Pick<SettingsStore, "getLiveVoiceKey" | "readLiveVoiceKeys" | "setLiveVoiceKey">;
  /** Google's address, which the key is sent to alone. */
  url: string;
  fetch?: typeof fetch;
  now?: () => number;
  /** A kept secret given here, or its Replace, changed the key. */
  given?: () => void;
};

export type LiveVoiceKeys = {
  /** Whether a key is kept; false on a computer without Secrets. */
  has(): boolean;
  /** Whether this computer can keep a key at all. */
  available(): boolean;
  set(key: string): Promise<void>;
  remove(): Promise<void>;
  /** The live models the key reaches, from Google's own list, the ones left out marked. */
  models(): Promise<KeyedOutcome<GeminiLiveModel[]>>;
  /** A one-session token for one session of a call. */
  token(): Promise<KeyedOutcome<string>>;
};

export function liveVoiceKeys(deps: LiveVoiceKeysDeps): LiveVoiceKeys {
  const pending = new Map<string, Operation>();
  deps.secrets.registerBroker(broker(deps, pending));
  deps.secrets.registerPlace?.(voicePlace(deps));
  const use = async <T>(operation: Operation): Promise<KeyedOutcome<T>> => {
    if (!deps.secrets.shown()) return { ok: false, why: "unavailable" };
    if (!deps.settings.getLiveVoiceKey()) return { ok: false, why: "no-key" };
    const call = randomUUID();
    pending.set(call, operation);
    try {
      const used = await deps.secrets.use({
        id: call,
        reason:
          operation === "models" ? m.settingsLiveVoiceUseModels() : m.settingsLiveVoiceUseToken(),
        broker: LIVE_VOICE_BROKER,
        input: { operation, call },
      });
      if (used.state !== "completed" || !used.result || typeof used.result !== "object")
        return { ok: false, why: "failed" };
      return used.result as KeyedOutcome<T>;
    } finally {
      pending.delete(call);
    }
  };
  return {
    has: () => deps.secrets.shown() && Boolean(deps.settings.getLiveVoiceKey()),
    available: () => deps.secrets.shown(),
    async set(key) {
      const value = key.trim();
      // i18n-exempt: the form sends no empty key, so only a hand-made call meets this
      if (!value) throw new Error("a live voice key cannot be empty");
      const ref = await deps.secrets.keepHidden({
        label: m.settingsLiveVoiceKeyLabel(),
        value: Buffer.from(value, "utf8"),
        consumer: LIVE_VOICE_CONSUMER,
      });
      if (!ref) throw new Error(m.settingsLiveVoiceKeyNotKept());
      const replaced = deps.settings.getLiveVoiceKey();
      deps.settings.setLiveVoiceKey(ref);
      if (replaced && replaced !== ref)
        await deps.secrets.forgetHidden(replaced).catch(() => false);
    },
    async remove() {
      const ref = deps.settings.getLiveVoiceKey();
      if (!ref) return;
      deps.settings.setLiveVoiceKey(undefined);
      await deps.secrets.forgetHidden(ref).catch(() => false);
    },
    models: () => use<GeminiLiveModel[]>("models"),
    token: () => use<string>("token"),
  };
}

/** A kept secret given as the Gemini key (docs/secrets.md, "The other places a key goes"), tried with Google's own list. */
function voicePlace(deps: LiveVoiceKeysDeps): KeyPlace {
  const kept = () => deps.settings.getLiveVoiceKey();
  return {
    id: "live-voice",
    // i18n-exempt: served to the asking agent, which reads English
    takes: "nothing more: it is the Gemini key calls are voiced with",
    find: () => ({
      name: m.settingsLiveVoiceHeading(),
      field: m.settingsLiveVoiceKeyLabel(),
      sentTo: [new URL(deps.url).origin],
      adds: false,
      replaces: Boolean(kept()),
      at: () => ({ url: deps.url, key: kept() ?? null }),
      async give({ value, keep }) {
        const listed = await run(deps, "models", value.toString("utf8"));
        // i18n-exempt: never shown; a give that throws says only that the service did not take the key
        if (!listed.ok) throw new Error("Google did not take the key.");
        const ref = await keep(m.settingsLiveVoiceKeyLabel(), LIVE_VOICE_CONSUMER);
        const replaced = kept();
        deps.settings.setLiveVoiceKey(ref);
        if (replaced) await deps.secrets.forgetHidden(replaced).catch(() => false);
        deps.given?.();
      },
    }),
    holding: (refs) => (refs.includes(kept() ?? "") ? [m.settingsLiveVoiceHeading()] : []),
    replaced(refs) {
      if (refs.includes(kept() ?? "")) deps.given?.();
    },
  };
}

// i18n-exempt: Google's own words in an answer, matched and never shown
const REGION_REFUSED = "User location is not supported";

/**
 * A refusal read as one of the fixed outcomes; Google's own words never
 * travel. A 400 may refuse the key itself or the network the request came
 * from, and only its body tells the two apart.
 */
function failureOf(
  status: number,
  body: string,
): Exclude<KeyedOutcome<never>, { ok: true }>["why"] {
  if (status === 401 || status === 403) return "rejected";
  if (status === 429) return "limited";
  if (status === 400 && body.includes("API_KEY_INVALID")) return "rejected";
  if (status === 400 && body.includes(REGION_REFUSED)) return "region";
  return "failed";
}

/**
 * Words in a live model's ID by which Google names a model made for one job
 * other than a conversation, or one needing a field the call setup never
 * sends. Google's list has no field that tells them apart, and on Google's
 * own address each closes the app's test call with code 1007: transcribe and
 * robotics models refuse its audio replies at setup, translate models accept
 * the setup and refuse the typed card note every call sends next, and an
 * extended-thinking model refuses a setup with no thinking level.
 */
const NOT_A_CALL = ["transcribe", "translate", "robotics", "extended-thinking"];

/**
 * Gemini versions Live voice no longer offers. Google still lists their live
 * models and they pass the test call, but in the call replay they did what
 * was asked about 7 times in 10, where a call needs 9
 * (docs/live-voice.md, "Settings"). This names what is left out, never what
 * is offered, so a newer model Google lists shows with no change to the app.
 */
const REMOVED_VERSIONS = ["2.5", "3.1"];

/**
 * Every Gemini live voice known to hold a call, by Google's own name for it:
 * what Settings lists when Google lists only voices left out. It is words
 * alone and decides nothing about what is offered, so a newer model still
 * shows before it is named here.
 */
// i18n-exempt: products' own names
export const GEMINI_CALL_VOICES = ["Gemini 3.8 Live", "Gemini 4 Live"] as const;

const holdsWord = (model: string, words: readonly string[]) =>
  words.some((word) => `-${model}-`.includes(`-${word}-`));

/** Whether a Gemini live model is one Live voice no longer offers, which a pick saved earlier may still name. */
export function geminiVoiceRemoved(model: string): boolean {
  return holdsWord(model, REMOVED_VERSIONS);
}

/** The live models in Google's list, those that take a bidirectional session, with `NOT_A_CALL`'s and the removed versions' marked as left out. */
export function geminiLiveModels(body: unknown): GeminiLiveModel[] {
  const models = (body as { models?: unknown[] } | undefined)?.models ?? [];
  return models.flatMap((entry) => {
    const row = entry as {
      name?: unknown;
      displayName?: unknown;
      supportedGenerationMethods?: unknown;
    };
    if (typeof row.name !== "string" || !Array.isArray(row.supportedGenerationMethods)) return [];
    if (!row.supportedGenerationMethods.includes("bidiGenerateContent")) return [];
    const model = row.name.replace(/^models\//, "");
    const leftOut = holdsWord(model, NOT_A_CALL) || geminiVoiceRemoved(model);
    return [
      {
        model,
        name: typeof row.displayName === "string" && row.displayName ? row.displayName : model,
        ...(leftOut ? { leftOut } : {}),
      },
    ];
  });
}

async function run(
  deps: LiveVoiceKeysDeps,
  operation: Operation,
  key: string,
): Promise<KeyedOutcome<GeminiLiveModel[] | string>> {
  const send = deps.fetch ?? fetch;
  const now = (deps.now ?? Date.now)();
  let response: Response;
  let text: string;
  try {
    response =
      operation === "models"
        ? await send(`${deps.url}/v1beta/models?pageSize=1000`, {
            headers: { "x-goog-api-key": key },
            redirect: "error",
            signal: AbortSignal.timeout(15_000),
          })
        : await send(`${deps.url}/v1beta/auth_tokens`, {
            method: "POST",
            headers: { "x-goog-api-key": key, "Content-Type": "application/json" },
            body: JSON.stringify({
              uses: 1,
              expireTime: new Date(now + TOKEN_LIFE_MS).toISOString(),
              newSessionExpireTime: new Date(now + NEW_SESSION_MS).toISOString(),
            }),
            redirect: "error",
            signal: AbortSignal.timeout(15_000),
          });
    text = new TextDecoder().decode(await readBoundedBody(response, MAX_REPLY_BYTES, undefined));
  } catch (error) {
    const oversized = error instanceof QuotaTransportError && error.failure === "oversized";
    return { ok: false, why: oversized ? "failed" : "unreachable" };
  }
  if (!response.ok) return { ok: false, why: failureOf(response.status, text) };
  try {
    const body = JSON.parse(text) as unknown;
    if (operation === "models") return { ok: true, value: geminiLiveModels(body) };
    const token = (body as { name?: unknown }).name;
    return typeof token === "string" && token
      ? { ok: true, value: token }
      : { ok: false, why: "failed" };
  } catch {
    return { ok: false, why: "failed" };
  }
}

/** One keyed request to Google, its key applied inside Secrets; the journal keeps only its digest. */
function broker(deps: LiveVoiceKeysDeps, pending: Map<string, Operation>): SecretBroker {
  return {
    id: LIVE_VOICE_BROKER,
    signIn: true,
    keeps: { consumer: LIVE_VOICE_CONSUMER, named: () => deps.settings.readLiveVoiceKeys() },
    async prepare(input) {
      const asked = input && typeof input === "object" && !Array.isArray(input) ? input : undefined;
      const call = asked?.call;
      const operation = typeof call === "string" ? pending.get(call) : undefined;
      if (!operation || asked?.operation !== operation) return undefined;
      const ref = deps.settings.getLiveVoiceKey();
      if (!ref) return undefined;
      return {
        facts: {
          broker: LIVE_VOICE_BROKER,
          label: m.settingsLiveVoiceHeading(),
          destination: new URL(deps.url).origin,
          operation:
            operation === "models" ? m.settingsLiveVoiceUseModels() : m.settingsLiveVoiceUseToken(),
          inputDigest: sha256(canonical({ operation })),
          read: true,
          result: m.settingsLiveVoiceUseResult(),
          secrets: { key: ref },
        },
        async run(values) {
          const key = values.key;
          // i18n-exempt: never shown; a failed run ends the use, and the list or call says why.
          if (!key) throw new Error("Credential unavailable.");
          return run(deps, operation, key.toString("utf8"));
        },
      };
    },
  };
}
