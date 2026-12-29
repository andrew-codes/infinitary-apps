import { OPENROUTER_PROVIDER_ID } from "@shared/budgetProviders";
import type { FmUsage } from "@shared/events";
import {
  GPT_LIVE_MODEL,
  GROK_VOICE_MODEL,
  GROK_VOICE_NAME,
  LIVE_VOICE_APPROVAL_VERSION,
  LIVE_VOICE_GROK_PROVIDER,
  LIVE_VOICE_SOURCES,
  type LiveVoiceCatalog,
  type LiveVoiceCatalogVoice,
  type LiveVoiceCheck,
  type LiveVoiceKeyState,
  type LiveVoiceLock,
  type LiveVoiceModel,
  type LiveVoicePick,
  type LiveVoiceSet,
  type LiveVoiceSettings,
  type LiveVoiceSource,
  type LiveVoiceStyleView,
  type LiveVoiceView,
  liveVoiceApproved,
  liveVoiceMoves,
  NOVA_VOICE_MODELS,
  OPENAI_VOICE_MODELS,
  OPENROUTER_GROK_VOICE_MODEL,
} from "@shared/liveVoice";
import {
  LIVE_VOICE_SPEEDS,
  type LiveVoiceSessionStyle,
  type LiveVoiceStyleSet,
  type LiveVoiceStyleSettings,
  liveVoiceKey,
  liveVoiceSessionStyle,
  liveVoiceStyleAbilities,
  nonStandard,
  STANDARD_SESSION_STYLE,
  sameSessionStyle,
} from "@shared/liveVoiceStyle";
import { BEDROCK_PROVIDER_ID } from "@shared/providers";
import type { BedrockVoiceMiss, BedrockVoicePlace, ConnectNova } from "../pi/bedrockVoice";
import type { OpenAiVoice } from "../pi/openAiVoiceSocket";
import type { ModelRuntime } from "../pi/types";
import {
  CALL_SETUP,
  pacedSetup,
  TEST_CALL_RESULT,
  TEST_CALL_WORDS,
} from "../prompts/liveVoiceCall";
import { requestHeaders } from "../quota/http";
import type { SettingsStore } from "../storage/settingsStore";
import { openGptLiveVoice } from "./gptLiveVoice";
import {
  GEMINI_CALL_VOICES,
  type GeminiLiveModel,
  geminiVoiceRemoved,
  type LiveVoiceKeys,
  TOKEN_LIFE_MS,
} from "./liveVoiceKeys";
import { openNovaVoice } from "./novaVoice";
import { openQuietVoice, type QuietTimes, type VoiceLimits } from "./quietSession";
import type { SpeechDetector } from "./speechDetector";
import {
  type Carry,
  GROK_REALTIME,
  OPENAI_REALTIME,
  type OpenSocket,
  openGeminiVoice,
  openRealtimeVoice,
  openSocket,
  REFUSED_SETUP,
  type SessionFields,
  type Socket,
  type VoiceClosed,
  type VoiceEvents,
  VoiceLimited,
  VoiceRefused,
  type VoiceSession,
  type VoiceSetup,
  VoiceUnreachable,
  XAI_REALTIME,
} from "./voiceSession";

/**
 * Live voice models (docs/live-voice.md): the list Settings shows, built
 * from this computer's Grok subscription sign-ins, the Gemini key kept for
 * Live voice, and its Amazon Bedrock, OpenAI and OpenRouter accounts; the
 * pick, kept only after its approval and one test call; and the session a
 * call opens on it.
 */

/** xAI's realtime address, or a stand-in's. */
export const XAI_REALTIME_URL = "wss://api.x.ai/v1/realtime";

/** OpenRouter's realtime address, or a stand-in's. */
export const OPENROUTER_REALTIME_URL = "wss://openrouter.ai/api/alpha/realtime";

/** Gemini Live's address for a one-session token, under Google's API host. */
export const GEMINI_LIVE_PATH =
  "/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContentConstrained";

/** How long a test call may take to speak and call work. */
export const TEST_CALL_MS = 20_000;

/**
 * How long a test call's first try may go with neither speech nor work. A
 * voice answers within a few seconds, and GPT-Live lets the opening words of
 * about one session in ten pass in silence for good.
 */
export const SILENT_TRY_MS = 8_000;

/** The usage purpose a test call's tokens land under (docs/usage.md). */
export const LIVE_VOICE_CHECK_PURPOSE = "live-voice-check";

/**
 * How long each voice's sessions may last and its handles resume, from each
 * provider's own pages (docs/live-voice.md, "A quiet call"). Nova Sonic moves
 * to a new stream itself before its eight minutes, and OpenAI names no limit
 * for GPT-Live.
 */
export function voiceLimits(pick: LiveVoicePick): VoiceLimits {
  switch (pick.source) {
    case "xai":
      // xAI drops a conversation after 30 quiet minutes; a few to spare.
      return { sessionMs: 120 * 60_000, resumeMs: 25 * 60_000 };
    case "openrouter":
      return { sessionMs: 30 * 60_000 };
    case "openai":
      return pick.model === GPT_LIVE_MODEL ? {} : { sessionMs: 60 * 60_000 };
    case "gemini":
      // A session holds as long as its one-session token. A handle resumes for
      // two hours after the session, one on Google's newest model.
      return { sessionMs: TOKEN_LIFE_MS, resumeMs: 50 * 60_000 };
    case "bedrock":
      return {};
  }
}

/** An account as the list reads it: what it signs in with, on or off, here. */
export type VoiceAccount = { id: string; enabled: boolean; kind: string; connected?: boolean };

export type LiveVoiceModelsOptions = {
  settings: Pick<
    SettingsStore,
    | "getLiveVoice"
    | "setLiveVoice"
    | "getLiveVoiceRefusals"
    | "setLiveVoiceRefusals"
    | "getLiveVoiceStyle"
    | "setLiveVoiceStyle"
  >;
  keys: LiveVoiceKeys;
  /** This computer's Grok accounts, read at each call. */
  grokAccounts(): VoiceAccount[];
  /** The account's own runtime, whose sign-in the session sends. */
  bindGrok(accountId: string): Promise<Pick<ModelRuntime, "getAuth" | "isUsingOAuth">>;
  /** xAI's realtime address, or a stand-in's. */
  grokUrl?: string;
  /** This computer's Amazon Bedrock accounts, and the stream Nova Sonic talks on. */
  bedrock: {
    accounts(): VoiceAccount[];
    /**
     * Where the account's own AWS sign-in opens one, or why it opens none
     * when its saved settings say (`bedrockVoiceMiss`).
     */
    place(accountId: string): Promise<BedrockVoicePlace | BedrockVoiceMiss | undefined>;
    connect(place: BedrockVoicePlace, model: string): ConnectNova;
  };
  /** The connections to OpenAI with a key, whose owner opens each voice so the key stays there. */
  openAi: {
    accounts(): string[];
    socket(accountId: string, voice: OpenAiVoice): Promise<Socket>;
    /** Why a connection to OpenAI's own host reaches no voice, if one is saved (`openAiVoiceMiss`). */
    miss?(): LiveVoiceLock | undefined;
    /** This computer's Codex subscription sign-ins, which OpenAI's voices do not take. */
    subscriptions?(): VoiceAccount[];
  };
  openRouter: {
    accounts(): VoiceAccount[];
    key(accountId: string): Promise<string | undefined>;
    /** OpenRouter's realtime address, or a stand-in's. */
    url?: string;
  };
  /** Google's API host, as `https://…`, whose WebSocket address the call opens. */
  geminiUrl: string;
  openSocket?: OpenSocket;
  recordUsage(input: {
    taskId: string;
    accountId?: string;
    model: { provider: string; id: string };
    usage: FmUsage;
  }): void;
  testCallMs?: number;
  silentTryMs?: number;
  /**
   * A speech detector for each call, which closes a quiet call's session and
   * reopens it on speech; without one a call keeps its session open.
   */
  speech?: () => Promise<SpeechDetector | undefined>;
  /** Tests shorten a quiet call's stretches. */
  quietTimes?: QuietTimes;
};

/** A session opened on the pick, and who pays for it. */
export type OpenedVoice = {
  session: VoiceSession;
  model: { provider: string; id: string };
  accountId?: string;
  /**
   * The provider names each of the captain's turns as it takes them
   * (`VoiceEvents.taken`), so a call can tell the captain's yes from late
   * words of an earlier turn. A voice without it leaves buttons held for the
   * click to the click (docs/live-voice.md, "Buttons held for the click").
   */
  namesTurns?: true;
  /** It calls no tool, so it presses nothing (`talks`, `liveVoiceMoves`). */
  talks?: true;
};

/** A session and how it sounds: Standard where the provider refused the style asked for. */
export type StyledVoice = OpenedVoice & { style: LiveVoiceSessionStyle };

/** Why no session opened; `cause` keeps the provider's own answer for the call's trace (`failureOf`). */
export class NoVoice extends Error {
  constructor(
    readonly why: "no-model" | "unavailable" | LiveVoiceCheck,
    options?: ErrorOptions,
  ) {
    super(
      typeof why === "string"
        ? why
        : "reason" in why
          ? `${why.outcome} ${why.reason}`
          : why.outcome,
      options,
    );
  }
}

/** A voice that confirms held buttons is one whose provider names each turn. */
const namesTurns = (pick: LiveVoicePick): Pick<OpenedVoice, "namesTurns"> =>
  liveVoiceMoves(pick) === "full" ? { namesTurns: true } : {};

const inUse = (account: VoiceAccount) => account.enabled && account.connected !== false;

/**
 * The pick a call may open. A saved pick on a Gemini version Live voice
 * stopped offering reads as none: Google would still open it, and
 * "unavailable" has a phone say its sign-in or key is gone. The pick itself
 * stays saved, so Settings can name it.
 */
function callablePick({ pick }: LiveVoiceSettings): LiveVoicePick | null {
  return pick?.source === "gemini" && geminiVoiceRemoved(pick.model) ? null : pick;
}

const refusalKey = (pick: LiveVoicePick) => `${pick.source}/${pick.model}`;

/** Why accounts that exist offer nothing: none at all, one known signed out, or every one off. */
function accountLock(accounts: readonly VoiceAccount[]): LiveVoiceLock {
  if (accounts.length === 0) return "no-account";
  return accounts.some((account) => account.enabled && account.connected === false)
    ? "signed-out"
    : "paused";
}

/** The voices a source offers whatever the person's sign-ins, from the app's own constants. */
const NAMED_VOICES: Record<
  Exclude<LiveVoiceSource, "gemini">,
  readonly { model: string; name: string }[]
> = {
  xai: [{ model: GROK_VOICE_MODEL, name: GROK_VOICE_NAME }],
  openai: OPENAI_VOICE_MODELS,
  bedrock: NOVA_VOICE_MODELS,
  openrouter: [{ model: OPENROUTER_GROK_VOICE_MODEL, name: GROK_VOICE_NAME }],
};

/** Why Google's row offers nothing, for each way its list could not be read. */
const LIST_MISS: Record<
  Exclude<Awaited<ReturnType<LiveVoiceKeys["models"]>>, { ok: true }>["why"],
  LiveVoiceLock
> = {
  "no-key": "no-key",
  unavailable: "no-storage",
  rejected: "key-rejected",
  region: "list-region",
  limited: "list-limited",
  unreachable: "list-unreachable",
  failed: "list-failed",
};

export class LiveVoiceModels {
  /** Google's live models as its list was last read, the ones left out among them; none while no list is held. */
  private geminiModels: GeminiLiveModel[] | undefined;
  /** Why the newest read of that list failed. */
  private geminiMiss: LiveVoiceLock = "no-key";
  private geminiKey: LiveVoiceKeyState = "none";
  /** The Bedrock account Nova Sonic talks on, as its saved settings last read. */
  private bedrock: { accountId: string; place: BedrockVoicePlace } | undefined;
  /** Why no Bedrock account in use opens a stream, as its saved settings last read. */
  private bedrockMiss: BedrockVoiceMiss | undefined;
  /** The newest pick's test call and the model it tried, kept together until the next write. */
  private lastCheck: { check: LiveVoiceCheck; tried: LiveVoicePick } | undefined;
  private writes = 0;
  /** The calls open now that move to a new session for a change in how they sound. */
  private readonly restylable = new Set<VoiceSession>();

  constructor(private readonly options: LiveVoiceModelsOptions) {}

  /** Grok subscription sign-ins on this computer that are on and not known to be signed out. */
  private grokAccounts(): VoiceAccount[] {
    return this.options
      .grokAccounts()
      .filter((account) => inUse(account) && account.kind === "subscription_oauth");
  }

  private openRouterAccount(): VoiceAccount | undefined {
    return this.options.openRouter.accounts().find(inUse);
  }

  /** Reads again what the list needs from outside this process's memory; never throws. */
  async refresh(): Promise<void> {
    await Promise.all([this.refreshGemini(), this.refreshBedrock()]);
  }

  /** The first Bedrock account in use whose AWS sign-in opens a stream. */
  private async refreshBedrock(): Promise<void> {
    let found: typeof this.bedrock;
    let miss: BedrockVoiceMiss | undefined;
    for (const account of this.options.bedrock.accounts().filter(inUse)) {
      const place = await this.options.bedrock.place(account.id).catch(() => undefined);
      if (typeof place === "string") miss ??= place;
      if (!place || typeof place === "string") continue;
      found = { accountId: account.id, place };
      break;
    }
    this.bedrock = found;
    this.bedrockMiss = found ? undefined : miss;
  }

  /** Google's list of live models, read with the kept key. */
  private async refreshGemini(): Promise<void> {
    if (!this.options.keys.available()) {
      this.geminiKey = "unavailable";
      this.geminiModels = undefined;
      return;
    }
    if (!this.options.keys.has()) {
      this.geminiKey = "none";
      this.geminiModels = undefined;
      return;
    }
    const listed = await this.options.keys.models();
    if (listed.ok) {
      this.geminiKey = "kept";
      this.geminiModels = listed.value;
    } else {
      // Only Google's refusal of the key itself says rejected; anything else keeps the last list.
      this.geminiKey = listed.why === "rejected" ? "rejected" : "kept";
      if (listed.why === "rejected") this.geminiModels = undefined;
      this.geminiMiss = LIST_MISS[listed.why];
    }
  }

  models(): LiveVoiceModel[] {
    const refused = new Set(this.options.settings.getLiveVoiceRefusals());
    const mark = (row: LiveVoiceModel): LiveVoiceModel =>
      refused.has(refusalKey(row)) ? { ...row, refused: true } : row;
    return [
      ...(this.grokAccounts().length > 0
        ? [mark({ source: "xai", model: GROK_VOICE_MODEL, name: GROK_VOICE_NAME })]
        : []),
      ...(this.geminiModels ?? [])
        .filter((row) => !row.leftOut)
        .map((row) => mark({ source: "gemini", model: row.model, name: row.name })),
      ...(this.options.openAi.accounts().length > 0
        ? OPENAI_VOICE_MODELS.map((row) => mark({ source: "openai", ...row }))
        : []),
      ...(this.bedrock ? NOVA_VOICE_MODELS.map((row) => mark({ source: "bedrock", ...row })) : []),
      ...(this.openRouterAccount()
        ? [
            mark({
              source: "openrouter",
              model: OPENROUTER_GROK_VOICE_MODEL,
              name: GROK_VOICE_NAME,
            }),
          ]
        : []),
    ];
  }

  /**
   * Every source, ready with the voices `models` lists or locked with the
   * reason its sign-ins and keys give (docs/live-voice.md, "Settings").
   */
  catalog(): LiveVoiceCatalog[] {
    const listed = this.models();
    return LIVE_VOICE_SOURCES.map((source): LiveVoiceCatalog => {
      const voices = listed
        .filter((row) => row.source === source)
        .map(({ model, name, refused }) => ({
          model,
          name,
          moves: liveVoiceMoves({ source, model }),
          ...(refused ? { refused } : {}),
        }));
      const reason =
        voices.length || (source === "gemini" && this.geminiKey === "kept" && this.geminiModels)
          ? undefined
          : this.lock(source);
      if (!reason) return { source, state: "ready", voices };
      const named: LiveVoiceCatalogVoice[] =
        source === "gemini"
          ? []
          : NAMED_VOICES[source].map(({ model, name }) => ({
              model,
              name,
              moves: liveVoiceMoves({ source, model }),
            }));
      return { source, state: "locked", reason, voices: named };
    });
  }

  /** Why a source with no voice offers none. */
  private lock(source: LiveVoiceSource): LiveVoiceLock {
    switch (source) {
      case "xai": {
        const all = this.options.grokAccounts();
        const subscriptions = all.filter((account) => account.kind === "subscription_oauth");
        if (subscriptions.length) return accountLock(subscriptions);
        return all.length ? "key-only" : "no-account";
      }
      case "gemini":
        if (this.geminiKey === "kept") return this.geminiMiss;
        return this.geminiKey === "unavailable"
          ? "no-storage"
          : this.geminiKey === "rejected"
            ? "key-rejected"
            : "no-key";
      case "openai": {
        const miss = this.options.openAi.miss?.();
        if (miss) return miss;
        return this.options.openAi.subscriptions?.().length ? "other-plan" : "no-account";
      }
      case "bedrock": {
        const all = this.options.bedrock.accounts();
        if (all.some(inUse)) return this.bedrockMiss ?? "signed-out";
        return accountLock(all);
      }
      case "openrouter":
        return accountLock(this.options.openRouter.accounts());
    }
  }

  private reachable(pick: LiveVoicePick): boolean {
    return this.models().some((row) => row.source === pick.source && row.model === pick.model);
  }

  view(): LiveVoiceView {
    const settings = this.options.settings.getLiveVoice();
    const pick = callablePick(settings);
    return {
      pick: settings.pick,
      state: !pick
        ? "none"
        : this.reachable(pick) && liveVoiceApproved(settings, pick.source)
          ? "ready"
          : "unavailable",
      models: this.models(),
      geminiKey: this.geminiKey,
      approvals: settings.approvals,
      approvalVersion: LIVE_VOICE_APPROVAL_VERSION,
      sources: this.catalog(),
      ...this.geminiLeftOut(),
      style: this.styleView(pick),
      ...(this.lastCheck ? { check: this.lastCheck.check, tried: this.lastCheck.tried } : {}),
    };
  }

  /** What Google's list held when every live voice in it is one left out. */
  private geminiLeftOut(): Pick<LiveVoiceView, "geminiLeftOut"> {
    const { geminiModels } = this;
    if (!geminiModels?.length || geminiModels.some((row) => !row.leftOut)) return {};
    return {
      geminiLeftOut: {
        names: geminiModels.map((row) => row.name),
        supported: [...GEMINI_CALL_VOICES],
      },
    };
  }

  /** How it sounds for the view: the shared pace and wait, and what the pick takes. */
  private styleView(pick: LiveVoicePick | null): LiveVoiceStyleView {
    const saved = this.options.settings.getLiveVoiceStyle();
    if (!pick) return { pace: saved.pace, wait: saved.wait };
    const abilities = liveVoiceStyleAbilities(pick);
    const style = liveVoiceSessionStyle(saved, pick, abilities);
    const refused = saved.refused?.[liveVoiceKey(pick)];
    const turnedDown = refused && sameSessionStyle(refused, style) ? nonStandard(refused) : [];
    return {
      pace: saved.pace,
      wait: saved.wait,
      pick: {
        ...pick,
        speakers: [...abilities.speakers],
        standard: abilities.standard,
        speaker: style.speaker ?? null,
        pace: abilities.pace,
        wait: abilities.wait,
        sample: true,
        ...(turnedDown.length ? { refused: turnedDown } : {}),
      },
    };
  }

  /**
   * A change to how calls sound, from Settings or the first mate. It writes
   * only the style row, so the pick, its approvals and the provider a call
   * reaches stay as they were; a call open now moves to it at its next pause.
   * Choosing any setting clears the refusals it touches, so the next session
   * tries it again.
   */
  setStyle(sent: LiveVoiceStyleSet): LiveVoiceView {
    const saved = this.options.settings.getLiveVoiceStyle();
    const next: LiveVoiceStyleSettings = { ...saved, speakers: { ...saved.speakers } };
    if (sent.pace) next.pace = sent.pace;
    if (sent.wait) next.wait = sent.wait;
    const refused = { ...saved.refused };
    if (sent.speaker) {
      const { speaker, ...pick } = sent.speaker;
      const key = liveVoiceKey(pick);
      const abilities = liveVoiceStyleAbilities(pick);
      if (speaker !== null && !abilities.speakers.some((row) => row.id === speaker))
        // i18n-exempt: a refusal the first mate reads; Settings offers only listed speakers
        throw new Error(`${speaker} is not one of ${pick.model}'s voices`);
      if (speaker === null || speaker === abilities.standard) delete next.speakers[key];
      else next.speakers[key] = speaker;
      delete refused[key];
    }
    // Pace and wait are every model's, so choosing either clears every model's refusal.
    const paced = sent.pace !== undefined || sent.wait !== undefined;
    const { refused: _was, ...rest } = next;
    const written: LiveVoiceStyleSettings =
      !paced && Object.keys(refused).length ? { ...rest, refused } : rest;
    this.options.settings.setLiveVoiceStyle(written);
    for (const session of this.restylable) session.restyle?.();
    return this.view();
  }

  /** Keeps the style a provider refused for its model, which that model's calls open without. */
  private markStyleRefused(pick: LiveVoicePick, style: LiveVoiceSessionStyle): void {
    const saved = this.options.settings.getLiveVoiceStyle();
    this.options.settings.setLiveVoiceStyle({
      ...saved,
      refused: { ...saved.refused, [liveVoiceKey(pick)]: style },
    });
  }

  /**
   * A write from Settings. A new pick asks its model one test call first and
   * is saved only once the model spoke and called work; an approval the
   * screen just gave is saved with it. A later write the person makes while
   * the test call is out wins.
   */
  async set(sent: LiveVoiceSet): Promise<LiveVoiceView> {
    const write = ++this.writes;
    const before = this.options.settings.getLiveVoice();
    const approvals =
      sent.pick && sent.approve
        ? {
            ...before.approvals,
            [sent.pick.source]: Math.min(sent.approve, LIVE_VOICE_APPROVAL_VERSION),
          }
        : before.approvals;
    const next: LiveVoiceSettings = { version: 1, pick: sent.pick, approvals };
    this.lastCheck = undefined;
    const changed =
      sent.pick &&
      (before.pick?.source !== sent.pick.source || before.pick.model !== sent.pick.model);
    if (sent.pick && changed) {
      // i18n-exempt: Settings opens the approval screen first, so only a hand-made call meets this
      if (!liveVoiceApproved(next, sent.pick.source)) throw new Error("approve this model first");
      const check = await this.testCall(sent.pick);
      if (write !== this.writes) return this.view();
      this.lastCheck = { check, tried: sent.pick };
      this.markRefusal(sent.pick, check.outcome === "refused");
      if (check.outcome !== "passed") return this.view();
    }
    // A pick that passed saves itself and the approval onto the row as it stands now.
    const now = this.options.settings.getLiveVoice();
    this.options.settings.setLiveVoice({
      version: 1,
      pick: sent.pick,
      approvals: { ...now.approvals, ...approvals },
    });
    return this.view();
  }

  private markRefusal(pick: LiveVoicePick, refused: boolean): void {
    const key = refusalKey(pick);
    const saved = this.options.settings.getLiveVoiceRefusals().filter((entry) => entry !== key);
    this.options.settings.setLiveVoiceRefusals(refused ? [...saved, key] : saved);
  }

  /** The Gemini key from Settings' form; the list is read again with it. */
  async setKey(key: string): Promise<LiveVoiceView> {
    await this.options.keys.set(key);
    // With no voice to offer, the replaced key's list would stand as this key's if this key's
    // first read fails, and hide why it did.
    if (!this.geminiModels?.some((row) => !row.leftOut)) this.geminiModels = undefined;
    await this.refreshGemini();
    return this.view();
  }

  /** The key changed in Secrets, not through Settings' form: the list is read again with it. */
  keyGiven(): Promise<void> {
    return this.refreshGemini();
  }

  async removeKey(): Promise<LiveVoiceView> {
    await this.options.keys.remove();
    await this.refreshGemini();
    return this.view();
  }

  /**
   * Opens a session on the pick for a call. Throws `NoVoice` when there is
   * no pick, its source is not approved, or its sign-in or key is gone.
   */
  async open(setup: VoiceSetup, events: VoiceEvents): Promise<OpenedVoice> {
    const settings = this.options.settings.getLiveVoice();
    const pick = callablePick(settings);
    if (!pick) throw new NoVoice("no-model");
    if (!liveVoiceApproved(settings, pick.source)) throw new NoVoice("unavailable");
    const detector = await this.options.speech?.().catch(() => undefined);
    if (!detector) return this.openOn(pick, setup, events);
    let first: OpenedVoice | undefined;
    const session = await openQuietVoice({
      open: async (carry, sessionEvents) => {
        const opened = await this.openOn(pick, setup, sessionEvents, carry);
        first ??= opened;
        return opened.session;
      },
      limits: voiceLimits(pick),
      detector,
      events,
      ...(this.options.quietTimes ? { times: this.options.quietTimes } : {}),
    });
    if (!first) throw new NoVoice({ outcome: "unreachable", reason: "network" });
    return { ...first, session: this.restyled(session) };
  }

  /**
   * How a sample of the pick would sound if it opened now, or why none may
   * open: its source's approval screen comes first, and a voice no sign-in
   * reaches is not asked.
   */
  sampleStyle(pick: LiveVoicePick): LiveVoiceSessionStyle | "approve" | "unavailable" {
    if (!liveVoiceApproved(this.options.settings.getLiveVoice(), pick.source)) return "approve";
    return this.reachable(pick) ? this.askedStyle(pick) : "unavailable";
  }

  /**
   * Opens one session that reads a sample (`VoiceSamples`), in the style its
   * press asked for: the settings may have changed since.
   */
  async openSample(
    pick: LiveVoicePick,
    style: LiveVoiceSessionStyle,
    setup: VoiceSetup,
    events: VoiceEvents,
  ): Promise<StyledVoice> {
    if (typeof this.sampleStyle(pick) === "string") throw new NoVoice("unavailable");
    return this.openOn(pick, setup, events, undefined, style);
  }

  /** The style saved for the pick, or Standard while its provider's refusal of that style stands. */
  private askedStyle(pick: LiveVoicePick): LiveVoiceSessionStyle {
    const saved = this.options.settings.getLiveVoiceStyle();
    const style = liveVoiceSessionStyle(saved, pick, liveVoiceStyleAbilities(pick));
    const refused = saved.refused?.[liveVoiceKey(pick)];
    return refused && sameSessionStyle(refused, style) ? STANDARD_SESSION_STYLE : style;
  }

  /** The call's session, told of a change in how it sounds until it closes. */
  private restyled(session: VoiceSession): VoiceSession {
    this.restylable.add(session);
    return {
      ...session,
      close: () => {
        this.restylable.delete(session);
        session.close();
      },
    };
  }

  /**
   * Opens one session on the pick, in the style saved for it now unless one
   * is named, so each session of a quiet call takes the newest. A provider that refuses a setup
   * with a setting away from Standard gets one more at Standard, and the
   * style it refused is kept, so its calls open at Standard until the person
   * changes it. A test call opens at Standard, since it checks the model.
   */
  private async openOn(
    pick: LiveVoicePick,
    setup: VoiceSetup,
    events: VoiceEvents,
    carry?: Carry,
    asked = this.askedStyle(pick),
  ): Promise<StyledVoice> {
    try {
      return await this.openStyled(pick, setup, events, carry, asked);
    } catch (error) {
      const turnedDown =
        error instanceof NoVoice &&
        typeof error.why !== "string" &&
        error.why.outcome === "refused" &&
        nonStandard(asked).length > 0;
      if (!turnedDown) throw error;
      const opened = await this.openStyled(pick, setup, events, carry, STANDARD_SESSION_STYLE);
      this.markStyleRefused(pick, asked);
      return opened;
    }
  }

  /** One session in one style: each setting in the field its provider takes, else in words. */
  private async openStyled(
    pick: LiveVoicePick,
    plain: VoiceSetup,
    events: VoiceEvents,
    carry: Carry | undefined,
    style: LiveVoiceSessionStyle,
  ): Promise<StyledVoice> {
    const abilities = liveVoiceStyleAbilities(pick);
    const setup = abilities.pace === "words" ? pacedSetup(plain, style.pace) : plain;
    const fields: SessionFields = {
      ...(style.speaker ? { speaker: style.speaker } : {}),
      ...(abilities.pace === "field" && style.pace !== "standard"
        ? { speed: LIVE_VOICE_SPEEDS[style.pace] }
        : {}),
      ...(style.wait === "longer" ? { longerWait: true } : {}),
    };
    return { ...(await this.openAt(pick, setup, events, carry, fields)), style };
  }

  private openAt(
    pick: LiveVoicePick,
    setup: VoiceSetup,
    events: VoiceEvents,
    carry: Carry | undefined,
    fields: SessionFields,
  ): Promise<OpenedVoice> {
    switch (pick.source) {
      case "xai":
        return this.openGrok(pick.model, setup, events, carry, fields);
      case "gemini":
        return this.openGemini(pick.model, setup, events, carry, fields);
      case "bedrock":
        return this.openNova(pick.model, setup, events, carry, fields);
      case "openai":
        return this.openOpenAi(pick.model, setup, events, carry, fields);
      case "openrouter":
        return this.openOpenRouter(pick.model, setup, events, carry, fields);
    }
  }

  private async openNova(
    model: string,
    setup: VoiceSetup,
    events: VoiceEvents,
    carry: Carry | undefined,
    fields: SessionFields,
  ): Promise<OpenedVoice> {
    await this.refreshBedrock();
    const held = this.bedrock;
    if (!held) throw new NoVoice({ outcome: "unreachable", reason: "no-account" });
    const session = await this.guard(() =>
      openNovaVoice({
        connect: this.options.bedrock.connect(held.place, model),
        setup,
        events,
        ...(carry ? { carry } : {}),
        fields,
      }),
    );
    return {
      session,
      model: { provider: BEDROCK_PROVIDER_ID, id: model },
      accountId: held.accountId,
    };
  }

  private async openOpenAi(
    model: string,
    setup: VoiceSetup,
    events: VoiceEvents,
    carry: Carry | undefined,
    fields: SessionFields,
  ): Promise<OpenedVoice> {
    const accountId = this.options.openAi.accounts()[0];
    if (!accountId) throw new NoVoice({ outcome: "unreachable", reason: "no-account" });
    const open = (voice: OpenAiVoice) => this.options.openAi.socket(accountId, voice);
    const session = await this.guard(async () =>
      model === GPT_LIVE_MODEL
        ? openGptLiveVoice({
            socket: await open({ protocol: "live" }),
            model,
            setup,
            events,
            ...(carry ? { carry } : {}),
            fields,
          })
        : openRealtimeVoice({
            socket: await open({ protocol: "realtime", model }),
            dialect: OPENAI_REALTIME,
            setup,
            events,
            ...(carry ? { carry } : {}),
            fields,
          }),
    );
    return {
      session,
      model: { provider: "openai", id: model },
      accountId,
      ...namesTurns({ source: "openai", model }),
      ...(liveVoiceMoves({ source: "openai", model }) === "talks" ? { talks: true } : {}),
    };
  }

  private async openOpenRouter(
    model: string,
    setup: VoiceSetup,
    events: VoiceEvents,
    carry: Carry | undefined,
    fields: SessionFields,
  ): Promise<OpenedVoice> {
    const account = this.openRouterAccount();
    if (!account) throw new NoVoice({ outcome: "unreachable", reason: "no-account" });
    const key = await this.options.openRouter.key(account.id).catch(() => undefined);
    if (!key) throw new NoVoice({ outcome: "unreachable", reason: "sign-in" });
    const url = `${this.options.openRouter.url ?? OPENROUTER_REALTIME_URL}?model=${encodeURIComponent(model)}`;
    const session = await this.guard(() =>
      openRealtimeVoice({
        socket: (this.options.openSocket ?? openSocket)(
          url,
          requestHeaders({ apiKey: key, headers: {}, usingOAuth: false }),
        ),
        dialect: GROK_REALTIME,
        setup,
        events,
        ...(carry ? { carry } : {}),
        fields,
      }),
    );
    return {
      session,
      model: { provider: OPENROUTER_PROVIDER_ID, id: model },
      accountId: account.id,
      ...namesTurns({ source: "openrouter", model }),
    };
  }

  private async openGrok(
    model: string,
    setup: VoiceSetup,
    events: VoiceEvents,
    carry: Carry | undefined,
    fields: SessionFields,
  ): Promise<OpenedVoice> {
    const account = this.grokAccounts()[0];
    if (!account) throw new NoVoice({ outcome: "unreachable", reason: "no-account" });
    const runtime = await this.options.bindGrok(account.id);
    if (!runtime.isUsingOAuth(LIVE_VOICE_GROK_PROVIDER))
      throw new NoVoice({ outcome: "unreachable", reason: "sign-in" });
    const auth = (await runtime.getAuth(LIVE_VOICE_GROK_PROVIDER))?.auth;
    if (typeof auth?.apiKey !== "string" || !auth.apiKey)
      throw new NoVoice({ outcome: "unreachable", reason: "sign-in" });
    const headers = requestHeaders({
      apiKey: auth.apiKey,
      headers: Object.fromEntries(
        Object.entries(auth.headers ?? {}).flatMap(([key, value]) =>
          typeof value === "string" ? [[key, value] as const] : [],
        ),
      ),
      usingOAuth: true,
    });
    const resume = carry?.resume ? `&conversation_id=${encodeURIComponent(carry.resume)}` : "";
    const url = `${this.options.grokUrl ?? XAI_REALTIME_URL}?model=${encodeURIComponent(model)}${resume}`;
    const session = await this.guard(() =>
      openRealtimeVoice({
        socket: (this.options.openSocket ?? openSocket)(url, headers),
        dialect: XAI_REALTIME,
        setup,
        events,
        ...(carry ? { carry } : {}),
        fields,
      }),
    );
    return {
      session,
      model: { provider: LIVE_VOICE_GROK_PROVIDER, id: model },
      accountId: account.id,
      ...namesTurns({ source: "xai", model }),
    };
  }

  private async openGemini(
    model: string,
    setup: VoiceSetup,
    events: VoiceEvents,
    carry: Carry | undefined,
    fields: SessionFields,
  ): Promise<OpenedVoice> {
    const token = await this.options.keys.token();
    if (!token.ok) {
      if (token.why === "rejected") this.geminiKey = "rejected";
      throw new NoVoice(
        token.why === "no-key" || token.why === "unavailable"
          ? "unavailable"
          : {
              outcome: "unreachable",
              reason:
                token.why === "rejected"
                  ? "sign-in"
                  : token.why === "limited"
                    ? "limited"
                    : "network",
            },
      );
    }
    const session = await this.guard(() =>
      openGeminiVoice({
        url: `${this.options.geminiUrl.replace(/^http/, "ws")}${GEMINI_LIVE_PATH}`,
        model,
        token: token.value,
        setup,
        events,
        ...(carry ? { carry } : {}),
        fields,
        ...(this.options.openSocket ? { open: this.options.openSocket } : {}),
      }),
    );
    return { session, model: { provider: "google", id: model } };
  }

  /** A failed setup, read as one of the fixed outcomes. */
  private async guard(open: () => Promise<VoiceSession>): Promise<VoiceSession> {
    try {
      return await open();
    } catch (error) {
      if (error instanceof VoiceLimited)
        throw new NoVoice({ outcome: "unreachable", reason: "limited" }, { cause: error });
      // Any other close during setup may be a provider ending a session for
      // quota or an expired token, so it says nothing about the model.
      if (error instanceof VoiceRefused)
        throw new NoVoice({ outcome: "unreachable", reason: "network" }, { cause: error });
      const words = error instanceof Error ? error.message : "";
      // A provider that does not know the model or its request says so before any call.
      if (
        (error instanceof VoiceUnreachable && words === REFUSED_SETUP) ||
        /\b(400|404)\b/.test(words)
      )
        throw new NoVoice({ outcome: "refused" }, { cause: error });
      throw new NoVoice(
        {
          outcome: "unreachable",
          reason: /\b(401|403)\b/.test(words)
            ? "sign-in"
            : /\b(402|429)\b/.test(words)
              ? "limited"
              : words === "timeout"
                ? "timeout"
                : "network",
        },
        { cause: error },
      );
    }
  }

  /**
   * One test call with fixed words: the model passes once it both spoke and
   * called work. A silent first try says nothing about the model, so it gets
   * one more. It carries nothing of the person's; its tokens land under
   * `live-voice-check`.
   */
  async testCall(pick: LiveVoicePick): Promise<LiveVoiceCheck> {
    const limit = this.options.testCallMs ?? TEST_CALL_MS;
    const first = await this.tryTestCall(pick, limit, this.options.silentTryMs ?? SILENT_TRY_MS);
    const check = first === "silent" ? await this.tryTestCall(pick, limit, limit) : first;
    return check === "silent" ? { outcome: "unreachable", reason: "timeout" } : check;
  }

  /** One session; `silent` when `silentMs` went by with neither speech nor work. */
  private async tryTestCall(
    pick: LiveVoicePick,
    limitMs: number,
    silentMs: number,
  ): Promise<LiveVoiceCheck | "silent"> {
    let spoke = false;
    let worked = false;
    // Set inside `closed`, so typed as a union TypeScript does not narrow away.
    let ended = undefined as VoiceClosed | undefined;
    let settle: () => void = () => {};
    const done = new Promise<void>((resolve) => {
      settle = resolve;
    });
    let session: VoiceSession | undefined;
    let opened: OpenedVoice | undefined;
    const events: VoiceEvents = {
      audio: () => {
        spoke = true;
        if (worked) settle();
      },
      cut: () => {},
      heard: () => {},
      said: () => {},
      work: (call) => {
        worked = true;
        session?.sendResult(call.id, TEST_CALL_RESULT, true);
        if (spoke) settle();
      },
      usage: (usage) => {
        if (opened)
          this.options.recordUsage({
            taskId: LIVE_VOICE_CHECK_PURPOSE,
            ...(opened.accountId ? { accountId: opened.accountId } : {}),
            model: opened.model,
            usage,
          });
      },
      closed: (how) => {
        ended = how;
        settle();
      },
    };
    try {
      opened = await this.openOn(
        pick,
        { ...CALL_SETUP, typed: TEST_CALL_WORDS },
        events,
        undefined,
        STANDARD_SESSION_STYLE,
      );
    } catch (error) {
      return error instanceof NoVoice && typeof error.why !== "string"
        ? error.why
        : { outcome: "unreachable", reason: "network" };
    }
    session = opened.session;
    session.setCard(undefined);
    session.sendText?.(TEST_CALL_WORDS);
    let silent = false;
    const runOut = () => {
      silent = !spoke && !worked;
      settle();
    };
    const timer = setTimeout(runOut, limitMs);
    const quiet = setTimeout(() => {
      if (!spoke && !worked) runOut();
    }, silentMs);
    await done;
    clearTimeout(timer);
    clearTimeout(quiet);
    session.close();
    if (spoke && worked) return { outcome: "passed" };
    // Unlike any other close, a refusal of what the call sent is about the model, so it marks it.
    if (ended === "provider-refused") return { outcome: "refused" };
    // A limit is the account's, even after the model spoke, so it marks nothing.
    if (ended === "provider-limited") return { outcome: "unreachable", reason: "limited" };
    if (silent) return "silent";
    // A call that ended with neither speech nor work says nothing about the
    // model, so it marks nothing.
    if (!spoke && !worked) return { outcome: "unreachable", reason: "network" };
    return { outcome: "refused" };
  }
}
