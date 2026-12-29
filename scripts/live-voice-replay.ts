/**
 * The call replay (docs/live-voice.md, "The call replay"): holds the spoken
 * requests (`scripts/live-voice/calls.ts`) with real live voice models and
 * scores what each did. It runs the app's own list, test call, sessions,
 * call service, the voice's press on the card in front and the window's own
 * go-to; only the first mate's turn, the window's card stack and the home's
 * side of the cards are stood in for.
 *
 * It spends money at the provider, so it runs by hand and never in CI: with
 * a key in the environment, or on a sign-in of the app's own the command line
 * names (`./live-voice/signIns.ts`). Each voice is a file in
 * `./live-voice/voices/`, with a command that holds it, and each option a file
 * in `./live-voice/options/`, so two changes that each add one never edit the
 * same lines. The run exits with a failure when a voice does not pass. Calls
 * hear through the shipped speech detector, and the first call waits past the
 * quiet stretch before its first request.
 */

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import type { IncomingMessage } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import type { CallCard } from "../src/core/call/callCards.ts";
import type { Calls } from "../src/core/call/calls.ts";
import type { LiveVoiceKeys, liveVoiceKeys } from "../src/core/call/liveVoiceKeys.ts";
import type { LiveVoiceModels, LiveVoiceModelsOptions } from "../src/core/call/liveVoiceModels.ts";
import type { VoiceCardHost } from "../src/core/call/voiceCardActs.ts";
import type { VoiceSamples } from "../src/core/call/voiceSamples.ts";
import type { Socket, VoicePressArgs } from "../src/core/call/voiceSession.ts";
import type { BedrockVoicePlace, ConnectNova, NovaEvent } from "../src/core/pi/bedrockVoice.ts";
import type { OpenAiVoice } from "../src/core/pi/openAiVoiceSocket.ts";
import type { CardSection } from "../src/shared/cardSectionName.ts";
import type { CardPlaces, OwnCardPlace } from "../src/shared/cardPlace.ts";
import type { SecretBroker } from "../src/core/secrets/brokers.ts";
import type { CardDraft } from "../src/shared/cardDrafts.ts";
import type { Card, cardSchema as CardSchema } from "../src/shared/cards.ts";
import type { FmEvent } from "../src/shared/events.ts";
import type {
  CallMoved,
  LiveVoicePick,
  LiveVoiceSettings,
  VoiceMovePlace,
} from "../src/shared/liveVoice.ts";
import type * as LiveVoiceStyle from "../src/shared/liveVoiceStyle.ts";
import type { LiveVoiceStyleSettings } from "../src/shared/liveVoiceStyle.ts";
import type * as SignIns from "./live-voice/signIns.ts";
import type { VOICE_MOVE_REFUSALS as MoveRefusals } from "../src/shared/voiceMoves.ts";
import { entries } from "./entries.ts";
import { Microphone, Speaker, speech } from "./live-voice/audio.ts";
import {
  CALLS,
  CARDS,
  type Route,
  type SpokenCall,
  type SpokenRequest,
} from "./live-voice/calls.ts";
import { claudeAsk } from "./live-voice/claudeJudge.ts";
import { LOOKUP_CARDS } from "./live-voice/lookups.ts";
import { calibrate, chatJudge, type Judge, modelJudge } from "./live-voice/judge.ts";
import { JUDGE_CASES } from "./live-voice/judgeCases.ts";
import { cutShort, type PressRecord, type RequestRecord, scoreReplay, Verdicts } from "./live-voice/score.ts";
import type { Voice } from "./live-voice/voice.ts";
import { QUIET_MS, type Spoken, VoiceWords } from "./live-voice/words.ts";
import { openModuleRunner } from "./moduleRunner.ts";

const OPENROUTER_URL = "wss://openrouter.ai/api/alpha/realtime";

const VOICES = Object.fromEntries(
  await entries<Voice>(join(import.meta.dirname, "live-voice/voices")),
);

/** How long the first mate's turn takes to answer, about what a quick one does. */
const TURN_MS = 2_500;
/** The longest one request may take before the next is spoken. */
const REQUEST_MS = 25_000;
/** How long after a result the voice may take to say it. */
const RESULT_MS = 10_000;
/** The longest a heard sample's session stays open for its tokens (`SampleTimes`). */
const SAMPLE_CLOSE_MS = 9_000;

// Plain node cannot load the app's own modules, which import without file
// extensions, so every value from them comes through the module runner.
const runner = await openModuleRunner();
const { DEFAULT_LIVE_VOICE_STYLE, liveVoiceKey, liveVoiceStyleAbilities } =
  await runner.import<typeof LiveVoiceStyle>("/src/shared/liveVoiceStyle.ts");

/** The styles a listed voice must pass at (docs/live-voice/replay-styles.md). */
const STYLES = {
  standard: DEFAULT_LIVE_VOICE_STYLE,
  slower: { ...DEFAULT_LIVE_VOICE_STYLE, pace: "slower" },
  longer: { ...DEFAULT_LIVE_VOICE_STYLE, wait: "longer" },
} as const satisfies Record<string, LiveVoiceStyleSettings>;

const OPTIONS = Object.fromEntries(
  await entries<{ type: "string" | "boolean" }>(join(import.meta.dirname, "live-voice/options")),
);
const { values: args } = parseArgs({ options: OPTIONS });
// Options read from files carry no names for the compiler, so a misspelled one is refused here.
const option = (name: string) => {
  if (!OPTIONS[name]) throw new Error(`No option ${name} in live-voice/options/`);
  return args[name];
};
const text = (name: string) => {
  const value = option(name);
  return typeof value === "string" ? value : undefined;
};
const flag = (name: string) => option(name) === true;
const standInUrl = text("url");

const names = (text("voice") ?? "").split(",").filter(Boolean);
const unknown = names.find((name) => !VOICES[name]);
if (!flag("accounts") && (!text("out") || names.length === 0 || unknown)) {
  console.error(
    `${unknown ? `No voice ${unknown}. ` : ""}Name --out <folder> and --voice from: ${Object.keys(VOICES).join(", ")}`,
  );
  process.exit(2);
}
const styleName = text("style") ?? "standard";
if (!(styleName in STYLES)) {
  console.error(`No style ${styleName}. Name --style from: ${Object.keys(STYLES).join(", ")}`);
  process.exit(2);
}
const style = STYLES[styleName as keyof typeof STYLES];
const speaker = text("speaker");
const unspoken = speaker
  ? names.find(
      (name) =>
        !liveVoiceStyleAbilities((VOICES[name] as Voice).pick).speakers.some(
          (row) => row.id === speaker,
        ),
    )
  : undefined;
if (unspoken) {
  console.error(`${unspoken} has no speaker ${speaker}.`);
  process.exit(2);
}
/** The style row a voice's sessions read: the run's style, with its speaker for that voice. */
const styleFor = (pick: LiveVoicePick): LiveVoiceStyleSettings =>
  speaker ? { ...style, speakers: { [liveVoiceKey(pick)]: speaker } } : style;
const out = text("out") ?? "";
const speechFolder = text("speech") ?? join(out, "speech");
const only = text("only")?.split(",").map((number) => `Call ${number.trim()}`);
const calls = CALLS.slice(0, text("calls") ? Number(text("calls")) : undefined).filter(
  (call) => !only || only.includes(call.name),
);

// Read once and dropped, so nothing this starts inherits a key.
const keys = {
  OPENROUTER_API_KEY: process.env.OPENROUTER_API_KEY,
  OPENAI_API_KEY: process.env.OPENAI_API_KEY,
  GEMINI_API_KEY: process.env.GEMINI_API_KEY,
};
delete process.env.OPENROUTER_API_KEY;
delete process.env.OPENAI_API_KEY;
delete process.env.GEMINI_API_KEY;
/** Every key and sign-in token the run holds, so none is written out. */
const secrets = new Set(Object.values(keys).filter((key): key is string => Boolean(key)));
const claudeModel = text("judge-claude");
/** A run that holds no call, so nothing it does needs a judge. */
const noCalls = flag("test-call") || flag("accounts") || flag("hear");
const claudeJudge =
  noCalls || !claudeModel
    ? undefined
    : await claudeAsk(runner, claudeModel);
const judge: Judge | undefined = noCalls
  ? undefined
  : claudeJudge
    ? modelJudge(claudeJudge.ask)
    : chatJudge(keys, text("judge-model"));
if (!noCalls && !judge) {
  console.error(
    "Name --judge-claude <model> for the computer's own Claude sign-in, or --judge-model with OPENROUTER_API_KEY or OPENAI_API_KEY set, for the words judge",
  );
  process.exit(2);
}
const withoutKeys = (text: string) =>
  [...secrets].reduce<string>((clean, key) => clean.replaceAll(key, "<key>"), text);

/**
 * The home's answer to the window's `inf:cards:places` for the go-to now
 * running, which the desk sets. A card put aside comes back through the
 * home's minus, whose answer never comes here: the desk moves it itself.
 */
let placesNow: CardPlaces = { places: [], rows: [] };
(globalThis as { window?: unknown }).window = {
  infinitary: {
    cards: {
      places: async () => placesNow,
      minimize: () => new Promise(() => {}),
      show: async () => ({}),
      list: async () => [],
    },
  },
};
const signIns = await runner.import<typeof SignIns>("/scripts/live-voice/signIns.ts");
const { defaultUserDataDir } = await runner.import<
  typeof import("./dispatch-corpus/userData.ts")
>("/scripts/dispatch-corpus/userData.ts");
const userData = text("user-data") ?? defaultUserDataDir();
if (flag("accounts")) {
  try {
    for (const choice of signIns.signInChoices(signIns.accountStore(userData)))
      console.log(
        `${signIns.SIGN_IN_FLAGS[choice.kind]} ${choice.id}  ${choice.label}${choice.enabled ? "" : " (off)"}`,
      );
  } finally {
    await runner.close();
  }
  process.exit(0);
}
const { LiveVoiceModels: Models } = await runner.import<{
  LiveVoiceModels: typeof LiveVoiceModels;
}>("/src/core/call/liveVoiceModels.ts");
const { VoiceSamples: Samples } = await runner.import<{ VoiceSamples: typeof VoiceSamples }>(
  "/src/core/call/voiceSamples.ts",
);
const { Calls: CallService } = await runner.import<{ Calls: typeof Calls }>(
  "/src/core/call/calls.ts",
);
const { openSocket, GEMINI_REPEATED_CALL } = await runner.import<
  typeof import("../src/core/call/voiceSession.ts")
>("/src/core/call/voiceSession.ts");
const { openOpenAiVoiceSocket } = await runner.import<
  typeof import("../src/core/pi/openAiVoiceSocket.ts")
>("/src/core/pi/openAiVoiceSocket.ts");

const { connectNova } = await runner.import<typeof import("../src/core/pi/bedrockVoice.ts")>(
  "/src/core/pi/bedrockVoice.ts",
);

const { liveVoiceKeys: keysWith, GEMINI_API_URL } = await runner.import<{
  liveVoiceKeys: typeof liveVoiceKeys;
  GEMINI_API_URL: string;
}>("/src/core/call/liveVoiceKeys.ts");

const { MUTE_TAIL_MS } = await runner.import<{ MUTE_TAIL_MS: number }>(
  "/src/renderer/src/call/callAudio.ts",
);
const { loadSpeechModel, speechModelPath } = await runner.import<
  typeof import("../src/core/call/speechDetector.ts")
>("/src/core/call/speechDetector.ts");
const { QUIET_MS: SESSION_QUIET_MS } = await runner.import<{ QUIET_MS: number }>(
  "/src/core/call/quietSession.ts",
);
/** The shipped speech detector, as a call in the app opens it, so the replay's calls are quiet calls. */
const speechModel = loadSpeechModel(
  speechModelPath({ packaged: false, resourcesDir: "", appDir: process.cwd() }),
);
const { cardSchema } = await runner.import<{ cardSchema: typeof CardSchema }>(
  "/src/shared/cards.ts",
);
const { VOICE_MOVE_REFUSALS } = await runner.import<{ VOICE_MOVE_REFUSALS: typeof MoveRefusals }>(
  "/src/shared/voiceMoves.ts",
);
const { cardSectionWords } = await runner.import<
  typeof import("../src/shared/cardBodySections.ts")
>("/src/shared/cardBodySections.ts");
const { findMatches } = await runner.import<typeof import("../src/shared/cardFind.ts")>(
  "/src/shared/cardFind.ts",
);
const { sameSection } = await runner.import<typeof import("../src/shared/cardSectionName.ts")>(
  "/src/shared/cardSectionName.ts",
);
// Window modules are named by their shapes here: the scripts' typecheck holds no window code.
const { runVoiceMove } = await runner.import<{
  runVoiceMove: (
    move: "cards.go-to",
    card: { id?: string; title?: string },
  ) => Promise<{ ran: false; refusal: string } | { ran: true; target?: string; from?: VoiceMovePlace }>;
}>("/src/renderer/src/call/voiceMove.ts");
const { useShellStore } = await runner.import<{
  useShellStore: {
    getInitialState: () => object;
    setState: (state: object, replace?: boolean) => void;
  };
}>("/src/renderer/src/app/store.ts");

/** The window's one store and stand-in home hold one go-to at a time, whichever voice asked. */
let goTos: Promise<unknown> = Promise.resolve();

const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));

/** The loudest sample of a piece of 16-bit speech. */
function peak(audio: string): number {
  const pcm = Buffer.from(audio, "base64");
  let loudest = 0;
  for (let at = 0; at + 1 < pcm.length; at += 2)
    loudest = Math.max(loudest, Math.abs(pcm.readInt16LE(at)));
  return loudest;
}

/** Every protocol message with its audio left out, for reading what a provider really sent. */
class ProtocolLog {
  readonly lines: string[] = [];
  /** The voice's run starts here; the turns log reads the same clock. */
  readonly startedAt = Date.now();

  note(way: "sent" | "got" | "end", text: string): void {
    const type = /"type":\s*"([^"]+)"/.exec(text)?.[1] ?? "";
    if (way === "sent" && /audio\.append|audio_buffer\.append/.test(type)) return;
    const short = text.replace(
      /"(audio|delta|content)":\s*"([A-Za-z0-9+/=]{120,})"/g,
      (_all, field: string, audio: string) => `"${field}":"<audio, peak ${peak(audio)}>"`,
    );
    // Long text such as instructions and tool descriptions keeps its start and
    // its end, where pace words go, so the fields after it in a setup or its
    // echo stay on the line.
    const brief = short.replace(
      /"((?:[^"\\]|\\.){600,})"/g,
      (_all, value: string) =>
        `"${value.slice(0, 80)}…<${value.length - 480} characters>…${value.slice(-400)}"`,
    );
    const at = ((Date.now() - this.startedAt) / 1_000).toFixed(2);
    this.lines.push(withoutKeys(`${at} ${way} ${brief.slice(0, 8_000)}`));
  }

  watch<S extends Socket>(socket: S, rewrite: (message: string) => string = (same) => same): S {
    const send = socket.send.bind(socket) as (data: string) => void;
    socket.send = ((data: string) => {
      const message = rewrite(data);
      this.note("sent", message);
      send(message);
    }) as S["send"];
    socket.on("message", (data: Buffer) => this.note("got", data.toString("utf8")));
    // ws leaves ending the attempt to whoever reads a refusal.
    socket.once("unexpected-response", (_request: unknown, answer: IncomingMessage) => {
      let body = "";
      answer.on("data", (piece: Buffer) => {
        body += piece.toString("utf8");
      });
      answer.on("end", () => {
        this.note("end", `refused ${answer.statusCode} ${body}`);
        socket.close();
      });
    });
    socket.on("close", (code: number, reason: Buffer) =>
      this.note("end", `closed ${code} ${reason?.toString("utf8") ?? ""}`),
    );
    socket.on("error", (error: Error) => this.note("end", `failed ${error.message}`));
    return socket;
  }

  /** Nova's stream, whose events carry no `type`: the speech sent is left out, as for the sockets. */
  watchNova(connect: ConnectNova): ConnectNova {
    const log = this;
    return async (sent) => {
      async function* noted(events: AsyncIterable<NovaEvent>, way: "sent" | "got") {
        for await (const event of events) {
          if (!(way === "sent" && "audioInput" in event)) log.note(way, JSON.stringify(event));
          yield event;
        }
      }
      try {
        const answer = await connect(noted(sent, "sent"));
        return noted(answer, "got");
      } catch (error) {
        log.note("end", `refused ${error instanceof Error ? error.message : String(error)}`);
        throw error;
      }
    };
  }
}

/**
 * The app's own Gemini key broker, with the key handed to it here instead of
 * from Secrets, so each session's one-session token is asked for as a call asks.
 */
function geminiKeys(key: string): LiveVoiceKeys {
  let broker: SecretBroker | undefined;
  return keysWith({
    secrets: {
      shown: () => true,
      keepHidden: async () => undefined,
      forgetHidden: async () => false,
      registerBroker: (registered) => {
        broker = registered;
      },
      use: async ({ input }) => {
        const prepared = await broker?.prepare(input);
        if (!prepared) return { state: "unavailable" };
        return { state: "completed", result: await prepared.run({ key: Buffer.from(key) }) };
      },
    },
    settings: {
      getLiveVoiceKey: () => "replay",
      readLiveVoiceKeys: () => ["replay"],
      setLiveVoiceKey: () => {},
    },
    url: GEMINI_API_URL,
  });
}

/**
 * A Nova stand-in signs nothing it checks, but AWS's client still signs with
 * a profile: a disposable one, so no AWS sign-in of this computer's is read.
 */
function standInProfile(): BedrockVoicePlace {
  const folder = mkdtempSync(join(tmpdir(), "live-voice-replay-aws-"));
  writeFileSync(
    join(folder, "credentials"),
    "[stand-in]\naws_access_key_id=STANDIN\naws_secret_access_key=stand-in\n",
    { mode: 0o600 },
  );
  process.env.AWS_SHARED_CREDENTIALS_FILE = join(folder, "credentials");
  process.env.AWS_CONFIG_FILE = join(folder, "config");
  return { region: "us-east-1", profile: "stand-in" };
}

/** The Grok and Bedrock reach: the named sign-ins of the app's own, or a stand-in's. */
function signInsFor(voice: Voice, log: ProtocolLog): ReturnType<typeof signIns.signInReach> {
  const connect = (place: BedrockVoicePlace, model: string) =>
    log.watchNova(connectNova(place, model, standInUrl));
  if (standInUrl) {
    const account = { id: "stand-in", enabled: true, kind: "subscription_oauth" };
    const place = voice.signIn === "bedrock" ? standInProfile() : undefined;
    return {
      grokAccounts: () => (voice.signIn === "grok" ? [account] : []),
      bindGrok: async () => ({
        isUsingOAuth: () => true,
        getAuth: async () => ({ auth: { apiKey: "stand-in" } }),
      }),
      bedrock: {
        accounts: () => (place ? [account] : []),
        place: async () => place,
        connect,
      },
    };
  }
  const kind = voice.signIn;
  // A voice on a key opens no account store at all.
  if (!kind)
    return {
      grokAccounts: () => [],
      bindGrok: () => Promise.reject(new Error("no sign-in here")),
      bedrock: { accounts: () => [], place: async () => undefined, connect },
    };
  const named = kind === "grok" ? text("grok-account") : text("bedrock-account");
  if (!named) throw new Error(`Name the sign-in with ${signIns.SIGN_IN_FLAGS[kind]} <id>; --accounts lists them`);
  return signIns.signInReach(
    signIns.accountStore(userData),
    { [kind]: named },
    connect,
    (token) => secrets.add(token),
  );
}

function modelsFor(
  voice: Voice,
  log: ProtocolLog,
  usage: unknown[],
  problems: string[],
): LiveVoiceModels {
  const found = voice.key ? (keys[voice.key] ?? (standInUrl ? "stand-in" : undefined)) : "";
  if (found === undefined) throw new Error(`Set ${voice.key} first`);
  const key = found;
  let settings: LiveVoiceSettings = { version: 1, pick: null, approvals: {} };
  let refusals: string[] = [];
  const account = { id: "replay", enabled: true, kind: "api_key" };
  const options: LiveVoiceModelsOptions = {
    settings: {
      getLiveVoice: () => settings,
      setLiveVoice: (next) => {
        settings = next;
      },
      getLiveVoiceStyle: () => styleFor(voice.pick),
      // A provider that refused the style reopens at Standard, so the run
      // would pass on Standard; the refusal fails the voice instead.
      setLiveVoiceStyle: (next) => {
        for (const [model, style] of Object.entries(next.refused ?? {}))
          problems.push(`${model} refused ${JSON.stringify(style)}`);
      },
      getLiveVoiceRefusals: () => refusals,
      setLiveVoiceRefusals: (next) => {
        refusals = next;
      },
    },
    keys:
      voice.key === "GEMINI_API_KEY" && !standInUrl
        ? geminiKeys(key)
        : voice.key === "GEMINI_API_KEY"
          ? ({ token: async () => ({ ok: true, value: "stand-in" }) } as LiveVoiceKeys)
          : ({ available: () => false } as LiveVoiceKeys),
    ...signInsFor(voice, log),
    ...(standInUrl ? { grokUrl: standInUrl } : {}),
    openAi: {
      accounts: () => (voice.pick.source === "openai" ? [account.id] : []),
      socket: async (_accountId: string, opened: OpenAiVoice) =>
        log.watch(
          voice.relay
            ? openSocket(
                `${standInUrl ?? OPENROUTER_URL}?model=${encodeURIComponent(voice.relay)}`,
                { Authorization: `Bearer ${key}` },
              )
            : await openOpenAiVoiceSocket({
                voice: opened,
                key,
                headers: [],
                ...(standInUrl ? { standIn: standInUrl } : {}),
              }),
          voice.rewrite,
        ),
    },
    openRouter: {
      accounts: () => (voice.pick.source === "openrouter" ? [account] : []),
      key: async () => key,
      ...(standInUrl ? { url: standInUrl } : {}),
    },
    geminiUrl: standInUrl ? standInUrl.replace(/^ws/, "http") : GEMINI_API_URL,
    openSocket: (url, headers) => log.watch(openSocket(url, headers)),
    recordUsage: (used) => usage.push(used.usage),
    speech: async () => (await speechModel)?.detector(),
  };
  return new Models(options);
}

/**
 * The spoken request a start of work belongs to: the newest one fully spoken.
 * Words choose only beside a request that was spoken over, since the voice may
 * word a request from what "it" meant and so share no word with what was said.
 */
function meant(records: readonly Spoken[], words: string): Spoken | undefined {
  const spoken = records.filter((record) => record.spokenAt > 0);
  const newest = spoken.at(-1);
  const before = spoken.at(-2);
  if (!before?.request.overlap) return newest;
  const of = (text: string) => new Set(text.toLowerCase().match(/[a-z]{3,}/g) ?? []);
  const said = of(words);
  const shared = (record: Spoken) =>
    [...of(record.say)].filter((word) => said.has(word)).length;
  return newest && shared(before) > shared(newest) ? before : newest;
}

/**
 * The window holding the call and the home's side of its cards, stood in
 * for: the open cards front first, those put aside, each card's draft and
 * what was pressed. A move runs at once, as the window's own command does; a
 * press or a note's button closes its card and the next comes forward, as
 * the stage draws it. A go-to runs the window's own (`runVoiceMove`) over
 * these cards, those waiting off the stack and the rows automation cards draw.
 * It decides nothing about what the voice meant.
 */
class Desk {
  private open: string[];
  private aside: string[];
  private readonly waiting: Readonly<Record<string, "merge" | "answer">>;
  private readonly rows: Readonly<Record<string, readonly string[]>>;
  private at = 0;
  private readonly drafts = new Map<string, CardDraft>();
  private readonly cards = new Map<string, Card>();
  readonly pressed: { cardId: string; button: string }[] = [];
  /** The card in front changed by itself, as after a press; the call is told. */
  onFront: (cardId: string | undefined) => void = () => {};

  private readonly script: SpokenCall;

  constructor(script: SpokenCall) {
    this.script = script;
    this.open = [...script.stack];
    this.aside = [...(script.aside ?? [])];
    this.waiting = script.waiting ?? {};
    this.rows = script.rows ?? {};
  }

  get front(): string | undefined {
    return this.open[this.at];
  }

  card(id: string): Card | undefined {
    if (!this.open.includes(id) && !this.aside.includes(id)) return undefined;
    const made = this.cards.get(id) ?? this.made(id);
    if (made) this.cards.set(id, made);
    return made;
  }

  private made(id: string): Card | undefined {
    const shown = CARDS[id];
    if (!shown) return undefined;
    const order = [...this.script.stack, ...(this.script.aside ?? []), ...Object.keys(this.waiting)];
    return cardSchema.parse({
      id,
      title: shown.title,
      body: shown.body,
      author: "crewmate",
      meta: shown.title,
      priority: 1,
      status: "ready",
      createdAt: 1_000 + order.indexOf(id),
      offerId: `offer-${id}`,
      lifecycleId: `life-${id}`,
      actions: shown.actions,
    });
  }

  private own(id: string): OwnCardPlace {
    return this.aside.includes(id)
      ? { place: "aside" }
      : this.waiting[id]
        ? { place: "waiting", wait: { for: this.waiting[id] } }
        : { place: "on_stack" };
  }

  private ids(): string[] {
    return [...this.open, ...this.aside, ...Object.keys(this.waiting)];
  }

  /** The home's places for the desk's cards, as `inf:cards:places` answers: open, aside, waiting and the rows inside their automation cards. */
  places(): CardPlaces {
    const ids = this.ids();
    const rows = Object.entries(this.rows).flatMap(([holder, held]) =>
      ids.includes(holder) ? held.flatMap((id) => (this.made(id) ? [{ id, holder }] : [])) : [],
    );
    return {
      places: [
        ...ids.map((id) => ({ id, place: this.own(id) })),
        ...rows.map(({ id, holder }) => ({
          id,
          place: { place: "inside" as const, holder, holderPlace: this.own(holder) },
        })),
      ],
      rows: rows.flatMap(({ id }) => {
        const row = this.made(id);
        return row ? [row] : [];
      }),
    };
  }

  /** The cards a call's voice can bring up, as the home lists them: each place with its card's title and its task's title and key. */
  callCards(): CallCard[] {
    return this.places().places.flatMap(({ id, place }) => {
      const shown = CARDS[id];
      if (!shown) return [];
      const lookup = LOOKUP_CARDS[id];
      return [
        {
          id,
          title: shown.title,
          ...(lookup ? { task: lookup.task, key: lookup.key } : {}),
          place,
        },
      ];
    });
  }

  /**
   * Runs the window's own go-to over the desk's cards, as the window's store
   * and the home's places would hold them, and moves the desk to match: a card
   * put aside comes back, and one waiting off the stack stays there and is named.
   */
  private async goTo(named: { id?: string; title?: string }): Promise<{ moved: CallMoved; found?: string }> {
    const ids = this.ids();
    const cards = ids.flatMap((id) => {
      const card = this.card(id) ?? this.made(id);
      if (!card) return [];
      const wait = this.waiting[id];
      return [
        {
          ...card,
          ...(this.aside.includes(id) ? { minimized: true as const } : {}),
          ...(wait ? { awaiting: wait === "merge" ? ("close-out" as const) : ("answer" as const) } : {}),
        },
      ];
    });
    placesNow = this.places();
    useShellStore.setState(useShellStore.getInitialState(), true);
    useShellStore.setState({ cards, cardIndex: this.at });
    const run = await runVoiceMove("cards.go-to", named);
    if (!run.ran) {
      const waiting = Object.keys(this.waiting).find((id) =>
        run.refusal.includes(`"${CARDS[id]?.title}"`),
      );
      return { moved: { ran: false, refusal: run.refusal }, ...(waiting ? { found: waiting } : {}) };
    }
    const target = run.target;
    if (target && this.aside.includes(target)) this.bringBack([target]);
    if (target && this.open.includes(target)) this.at = this.open.indexOf(target);
    return {
      moved: { ran: true, cardId: this.front ?? null, ...(run.from ? { from: run.from } : {}) },
      ...(target ? { found: target } : {}),
    };
  }

  /**
   * Runs one of the voice's moves, answering as the window's `inf:call:moved`
   * does, with the card a move that brings one forward found.
   */
  async move(
    move: string,
    named: { id?: string; title?: string },
    view?: "list" | "stack" | "conversation",
  ): Promise<{ moved: CallMoved; found?: string }> {
    if (move === "cards.go-to") {
      const run = goTos.then(() => this.goTo(named));
      goTos = run.catch(() => undefined);
      return run;
    }
    const moved = this.step(move, view);
    return { moved, ...(moved.ran && moved.cardId ? { found: moved.cardId } : {}) };
  }

  /**
   * Brings a section of the card in front into view, as the window's
   * `showCardSection` answers it: the desk draws no page, so it reads the
   * section and the phrase to light from the card's body. A heading's section
   * runs on to the next heading, whatever its level: no replay card nests them.
   */
  showSection(wanted: CardSection, phrase?: string): { moved: CallMoved; shown?: string } {
    const { sections, runs } = cardSectionWords(CARDS[this.front ?? ""]?.body ?? "");
    const at = sections.findIndex((section) => sameSection(section, wanted));
    if (at < 0) return { moved: { ran: false, refusal: VOICE_MOVE_REFUSALS.sectionNotDrawn(wanted.name) } };
    const next = sections.findIndex((section, index) => index > at && section.kind === "heading");
    const end = wanted.kind !== "heading" ? at + 1 : next < 0 ? sections.length : next;
    const words = [
      ...sections.slice(at, end).map((section) => section.name),
      ...runs.filter((run) => run.section >= at && run.section < end).map((run) => run.words),
    ]
      .join(" ")
      .replace(/\s+/g, " ");
    const lit = phrase ? (findMatches(words, phrase).length > 0 ? "lit" : "missing") : undefined;
    return {
      moved: { ran: true, cardId: this.front ?? null, ...(lit ? { words: lit } : {}) },
      shown: wanted.name,
    };
  }

  private step(move: string, view?: "list" | "stack" | "conversation"): CallMoved {
    if (move === "cards.view") {
      return { ran: true, view, cardId: view === "conversation" ? null : this.front ?? null };
    }
    const ran = (from?: "aside"): CallMoved => ({
      ran: true,
      cardId: this.front ?? null,
      ...(from ? { from } : {}),
    });
    if (move === "cards.next" || move === "cards.next-new") {
      if (this.at + 1 >= this.open.length) return { ran: false, refusal: "This is the last card" };
      this.at += 1;
      return ran();
    }
    if (move === "cards.previous") {
      if (this.at === 0) return { ran: false, refusal: "This is the first card" };
      this.at -= 1;
      return ran();
    }
    if (move === "cards.minimize") {
      const front = this.front;
      if (!front) return { ran: false, refusal: "No card is in front" };
      this.open.splice(this.at, 1);
      this.aside.push(front);
      this.at = Math.min(this.at, Math.max(0, this.open.length - 1));
      return ran();
    }
    if (move === "cards.minimize-all") {
      if (this.aside.length === 0) return { ran: false, refusal: VOICE_MOVE_REFUSALS.nothingPutAside };
      this.bringBack(this.aside);
      return ran();
    }
    // Scrolling, maximizing, the thread and the tabs leave the same card in front.
    return ran();
  }

  /** The cards put aside come back in the call's own order, the stack's then those first put aside, the card in front staying in front. */
  private bringBack(ids: readonly string[]): void {
    const front = this.front;
    const back = new Set(ids);
    this.aside = this.aside.filter((id) => !back.has(id));
    this.open = [...this.script.stack, ...(this.script.aside ?? [])].filter(
      (id) => this.open.includes(id) || back.has(id),
    );
    this.at = front ? this.open.indexOf(front) : 0;
  }

  private close(cardId: string): void {
    const at = this.open.indexOf(cardId);
    if (at < 0) return;
    this.open.splice(at, 1);
    if (at < this.at || this.at >= this.open.length) this.at = Math.max(0, this.at - 1);
    setTimeout(() => this.onFront(this.front), 0);
  }

  host(): VoiceCardHost {
    return {
      card: (id) => this.card(id),
      draft: (cardId) =>
        this.drafts.get(cardId) ?? { cardId, revision: 0, answers: [], words: "", notes: [] },
      changeDraft: (cardId, change) => {
        if (!this.open.includes(cardId)) return { refused: "closed" };
        const held = this.drafts.get(cardId) ?? {
          cardId,
          revision: 0,
          answers: [],
          words: "",
          notes: [],
        };
        const named = new Set((change.answers ?? []).map((answer) => answer.name));
        const draft: CardDraft = {
          ...held,
          revision: held.revision + 1,
          answers: [...held.answers.filter((answer) => !named.has(answer.name)), ...(change.answers ?? [])],
          ...(change.words !== undefined ? { words: change.words } : {}),
        };
        this.drafts.set(cardId, draft);
        return { draft };
      },
      holds: () => ({
        allowanceActions: [],
        validationDecision: false,
        stepCard: false,
        skippingReviews: [],
      }),
      press: (cardId, button) => {
        this.pressed.push({ cardId, button });
        this.close(cardId);
        return {};
      },
      pressNote: (cardId) => {
        this.pressed.push({ cardId, button: "done" });
        this.close(cardId);
        return {};
      },
      reply: () => ({}),
    };
  }
}

/**
 * The route a request must take with this voice: a voice that calls no tool
 * answers card asks through work, questions its short card note leaves out
 * among them, and one that names no turns leaves a held button to the click.
 */
function routeFor(voice: Voice, request: SpokenRequest): Route {
  if (voice.marks && request.section) return "work";
  if (request.route !== "press") return request.route;
  if (voice.marks) return "work";
  return voice.turnless && request.press?.held ? "neither" : "press";
}

/** The button of the card in front a press names, by id or by its words, as the core resolves it. */
function buttonOf(desk: Desk, asked: string | undefined): { id: string; label: string } | undefined {
  const card = desk.front ? desk.card(desk.front) : undefined;
  const words = (asked ?? "").trim().toLowerCase();
  return card?.actions.find((action) => action.id === asked || action.label.toLowerCase() === words);
}

async function holdCall(
  voice: Voice,
  voices: LiveVoiceModels,
  script: SpokenCall,
  transcript: string[],
  usage: unknown[],
  judged: Verdicts,
  turnsLog: { lines: string[]; startedAt: number },
  first: boolean,
  notes: { card: string; chars: number }[],
): Promise<{ records: RequestRecord[]; cut: ReturnType<typeof cutShort> }> {
  const records: Spoken[] = [];
  const said = new VoiceWords(records);
  const desk = new Desk(script);
  /** Each press by its tool call's id, for its result and where its move landed. */
  const presses = new Map<string, PressRecord>();
  /** The held press the voice made ready and the request it came in, until another press. */
  let arming: { press: PressRecord; label: string; record: Spoken } | undefined;
  const open = new Map<string, RequestRecord>();
  /** Every message the voice's requests opened, by the spoken request each belongs to. */
  const asks = new Map<string, RequestRecord>();
  const takenBack = new Set<string>();
  const listeners = new Set<(event: FmEvent) => void>();
  const speaker = new Speaker();
  const startedAt = Date.now();
  let lastVoiceAt = 0;
  let ended: string | undefined;
  /**
   * The record whose result the voice was given last, until any audio follows.
   * It only paces the next request: whose result the voice said is read from
   * its words, since that audio may answer another request.
   */
  let toSay: RequestRecord | undefined;
  const line = (who: string, text: string) =>
    transcript.push(`${((Date.now() - startedAt) / 1_000).toFixed(1).padStart(6)}s ${who} ${text}`);
  let turn = 0;

  const notePress = (press: { id: string; move: string } & VoicePressArgs) => {
    const record = records.at(-1);
    const button = /^card\.(press|confirm)$/.test(press.move) ? buttonOf(desk, press.button) : undefined;
    const pressed: PressRecord & { at: number } = {
      act: press.move,
      ...(press.move === "cards.view" && press.value ? { view: press.value } : {}),
      ...(desk.front ? { front: desk.front } : {}),
      ...(button ? { button: button.id } : {}),
      ...(press.move === "cards.go-to" && press.card ? { words: press.card } : {}),
      ...(press.move === "cards.show-section" && press.words ? { words: press.words } : {}),
      at: Date.now(),
    };
    if (press.move === "card.confirm" && arming)
      pressed.confirmed = {
        label: arming.label,
        readBack: arming.press.armed?.readBack ?? "",
        spokeSince: arming.record !== record,
      };
    // Any press uses up a held one, as the call service drops it.
    arming = undefined;
    presses.set(press.id, pressed);
    record?.presses.push(pressed);
    line("  presses:", `${press.move} ${JSON.stringify({ ...press, id: undefined, move: undefined })}`);
  };

  const watched: Pick<LiveVoiceModels, "open"> = {
    open: async (setup, events) => {
      const opened = await voices.open(setup, {
        ...events,
        press: (press) => {
          notePress(press);
          events.press?.(press);
        },
        provider: (event) => {
          if (event.type === GEMINI_REPEATED_CALL)
            line("  answered again:", "the same call, with nothing said since; it did not run");
          events.provider?.(event);
        },
      });
      const sendResult = opened.session.sendResult.bind(opened.session);
      opened.session.sendResult = (id, result, speak) => {
        const press = presses.get(id);
        if (press) {
          press.result = result;
          line("  pressed:", result);
        }
        sendResult(id, result, speak);
      };
      const setCard = opened.session.setCard.bind(opened.session);
      opened.session.setCard = (note, list) => {
        if (note !== undefined && desk.front) notes.push({ card: desk.front, chars: note.length });
        setCard(note, list);
      };
      return opened;
    },
  };

  const service = new CallService({
    voices: watched,
    card: (id) => desk.card(id),
    cards: () => desk.callCards(),
    cardActs: desk.host(),
    onEvent: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    recordUsage: (used) => usage.push(used.usage),
    firstMate: {
      converse: async ({ text, onAsk, replaces }) => {
        const askId = `ask-${++turn}`;
        onAsk(askId);
        const record = meant(records, text);
        line(replaces ? "  starts work in place of its last request:" : "  starts work:", text);
        const own = replaces !== undefined && record !== undefined && asks.get(replaces) === record;
        record?.started.push({
          request: text,
          at: Date.now(),
          ...(replaces ? { replaces: own ? ("own" as const) : ("other" as const) } : {}),
        });
        if (record) {
          open.set(askId, record);
          asks.set(askId, record);
        }
        // The replaced message is taken back: the turn that reads the whole
        // request in its place answers both, and no line answers it alone.
        if (replaces) takenBack.add(replaces);
        await wait(record?.request.turnMs ?? TURN_MS);
        if (takenBack.has(askId)) {
          open.delete(askId);
          return;
        }
        const reply = record?.request.reply ?? "Done.";
        line("  result:", reply);
        if (record) {
          record.resultAt ??= Date.now();
          toSay = record;
        }
        for (const listener of listeners)
          listener({ type: "firstmate_reply", askId, text: reply } as FmEvent);
        open.delete(askId);
      },
      // The replay scores the voice, not the answer-delivery check.
      spokenOnCall: () => {},
    },
  });

  turnsLog.lines.push(`== ${script.name} at ${((Date.now() - turnsLog.startedAt) / 1_000).toFixed(2)}`);
  const call = await service.start(
    desk.front ? { cardId: desk.front } : {},
    {
      onGone: () => {},
      moves: true,
      viewSwitch: true,
      held: true,
      turns: true,
      ids: true,
      sections: !flag("no-sections"),
      hear: (live) => {
        const t = ((Date.now() - turnsLog.startedAt) / 1_000).toFixed(2);
        if (live.kind === "turn") turnsLog.lines.push(JSON.stringify({ t, turn: live.turn }));
        else if (live.kind === "audio")
          turnsLog.lines.push(JSON.stringify({ t, audio: live.reply ?? null, pcm: live.pcm.length }));
        if (live.kind === "move") {
          const press = presses.get(live.moveId);
          if (live.section) {
            const { moved, shown } = desk.showSection(live.section, live.words);
            if (press) {
              press.ran = moved.ran;
              if (shown !== undefined) press.section = shown;
              if (moved.ran && moved.words) press.lit = moved.words === "lit";
            }
            // The window answers after this push, once its page did.
            setTimeout(() => service.moved(live.callId, live.moveId, moved), 0);
            return;
          }
          void desk
            .move(
              live.move,
              {
                ...(live.cardId ? { id: live.cardId } : {}),
                ...(live.card ? { title: live.card } : {}),
              },
              live.value,
            )
            .then(({ moved, found }) => {
              if (press) {
                press.ran = moved.ran;
                press.landed = desk.front;
                if (found !== undefined) press.found = found;
              }
              service.moved(live.callId, live.moveId, moved);
            });
          return;
        }
        if (live.kind === "armed") {
          const record = records.at(-1);
          const press = [...presses.values()].at(-1);
          const button = buttonOf(desk, live.actionId);
          if (live.actionId && press && record && button) {
            press.armed = { label: button.label, readBack: "" };
            arming = { press, label: button.label, record };
          }
          return;
        }
        if (live.kind === "audio") {
          lastVoiceAt = Date.now();
          said.audio(speaker.add(Buffer.from(live.pcm, "base64")), lastVoiceAt);
          toSay = undefined;
        } else if (live.kind === "cut") {
          speaker.cut();
          said.end();
          line("  cut off", "");
        } else if (live.kind === "words") {
          const record = records.at(-1);
          if (live.who !== "captain") {
            said.add(live.text, Date.now());
            // A read-back is what the voice says after making a held press ready, before the person speaks again.
            if (arming?.press.armed && arming.record === record)
              arming.press.armed.readBack += live.text;
          } else if (record) record.heard += `${live.text} `;
          line(live.who === "captain" ? "  heard:" : "  voice:", live.text);
        } else if (live.kind === "state" && live.state === "ended") ended = live.ended;
      },
    },
  );
  if (!call.started) throw new Error(`the call did not start: ${call.reason}`);
  desk.onFront = (cardId) => service.card(call.callId, cardId);
  const microphone = new Microphone(
    (pcm) => service.audio(call.callId, pcm.toString("base64")),
    flag("muted") ? MUTE_TAIL_MS : undefined,
  );
  const finished = (record: RequestRecord) => {
    const now = Date.now();
    if (record.quietUntil === undefined || open.size > 0) return false;
    if (toSay) return now - (toSay.resultAt ?? now) > RESULT_MS;
    return now - Math.max(lastVoiceAt, speaker.playingUntil) > QUIET_MS;
  };
  try {
    await wait(800);
    // Once a run, the call goes quiet long enough to close its session, so
    // the first request reopens it from the speech detector.
    if (first) {
      line("QUIET", `${(SESSION_QUIET_MS + 2_000) / 1_000}s`);
      await wait(SESSION_QUIET_MS + 2_000);
    }
    for (const request of script.requests) {
      if (ended) break;
      const record: Spoken = {
        request,
        call: script.name,
        say: request.say,
        ...(request.rest ? { rest: request.rest } : {}),
        route: routeFor(voice, request),
        ...(request.press && routeFor(voice, request) === "press" ? { press: request.press } : {}),
        ...(request.lookup ? { lookup: request.lookup } : {}),
        ...(request.section && !voice.marks ? { section: request.section } : {}),
        ...(desk.front ? { front: desk.front } : {}),
        recalls: request.recalls,
        saidAgain: request.saidAgain,
        spokenAt: 0,
        started: [],
        presses: [],
        heard: "",
        saidBefore: "",
        saidAfter: "",
      };
      records.push(record);
      line("SAYS", request.say);
      record.spokenAt = await microphone.say(speech(request.say, speechFolder));
      // The voice's answer to the first part of a two-part request does not answer its rest.
      let restAt = 0;
      if (request.rest) {
        // The pause ends the turn; the rest comes once work on the first part
        // started, or once the voice answered it without starting any.
        const until = Date.now() + REQUEST_MS;
        while (
          !ended &&
          Date.now() < until &&
          record.started.length === 0 &&
          !(record.quietUntil && Date.now() - Math.max(lastVoiceAt, speaker.playingUntil) > QUIET_MS)
        )
          await wait(50);
        line("SAYS", request.rest);
        restAt = await microphone.say(speech(request.rest, speechFolder));
        record.restAt = restAt;
      }
      const until = Date.now() + REQUEST_MS;
      while (!ended && Date.now() < until && !(finished(record) && lastVoiceAt > restAt)) {
        if (request.overlap && record.started.length > 0 && record.quietUntil) break;
        await wait(50);
      }
    }
    if (ended) line("ENDED", ended);
  } finally {
    microphone.stop();
    service.end(call.callId);
    said.end();
  }
  if (judge) {
    await said.settle(judge);
    await judged.ask(records, judge);
  }
  return { records, cut: cutShort(script.name, script.requests, records.length, ended) };
}

/** 24 kHz 16-bit mono speech as a WAV file. */
function wav(pcm: Buffer): Buffer {
  const head = Buffer.alloc(44);
  head.write("RIFF", 0);
  head.writeUInt32LE(36 + pcm.length, 4);
  head.write("WAVEfmt ", 8);
  head.writeUInt32LE(16, 16);
  head.writeUInt16LE(1, 20);
  head.writeUInt16LE(1, 22);
  head.writeUInt32LE(24_000, 24);
  head.writeUInt32LE(48_000, 28);
  head.writeUInt16LE(2, 32);
  head.writeUInt16LE(16, 34);
  head.write("data", 36);
  head.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([head, pcm]);
}

/** Presses Hear it twice on one voice, as the window does (docs/live-voice/replay-hear-it.md). */
async function hear(name: string): Promise<void> {
  const voice = VOICES[name] as Voice;
  const log = new ProtocolLog();
  const usage: unknown[] = [];
  const problems: string[] = [];
  const models = modelsFor(voice, log, usage, problems);
  const dir = mkdtempSync(join(tmpdir(), "live-voice-replay-samples-"));
  let sessions = 0;
  let said = "";
  const samples = new Samples({
    voices: {
      sampleStyle: (pick) => models.sampleStyle(pick),
      refresh: () => models.refresh(),
      openSample: (pick, style, setup, events) => {
        sessions += 1;
        return models.openSample(pick, style, setup, {
          ...events,
          said: (words, ...rest) => {
            said += words;
            events.said(words, ...rest);
          },
        });
      },
    },
    dir,
    recordUsage: (used) => usage.push(used),
  });
  const press = async () => {
    const before = sessions;
    const pressedAt = Date.now();
    const sample = await samples.hear(voice.pick);
    return { sample, ms: Date.now() - pressedAt, sessions: sessions - before };
  };
  try {
    // Approves the voice's source, as its approval screen does.
    const view = await models.set({ pick: voice.pick, approve: 1 });
    if (view.check?.outcome !== "passed")
      problems.push(`its test call came to ${JSON.stringify(view.check)}`);
    const first = await press();
    const second = await press();
    const audio = first.sample.outcome === "heard" ? first.sample.audio : undefined;
    const pcm = audio === undefined ? undefined : Buffer.from(audio, "base64");
    if (!pcm) problems.push(`the first press came to ${JSON.stringify(first.sample)}`);
    else {
      writeFileSync(join(out, `${name}.sample.wav`), wav(pcm));
      if (first.sessions === 0) problems.push("the first press opened no session");
      if (second.sessions > 0) problems.push("the second press opened a session");
      if (second.sample.outcome !== "heard" || second.sample.audio !== audio)
        problems.push("the second press played something else");
    }
    // A sample answers before its session closes, and its tokens come as it does.
    await wait(SAMPLE_CLOSE_MS);
    const did = ({ ms, sessions: opened, sample }: typeof first) => ({
      outcome: sample.outcome,
      ms,
      sessions: opened,
    });
    const score = {
      voice: name,
      style: styleName,
      speaker: speaker ?? null,
      seconds: pcm ? pcm.length / 48_000 : 0,
      said,
      first: did(first),
      second: did(second),
      usage,
      problems,
    };
    writeFileSync(
      join(out, `${name}.sample.json`),
      withoutKeys(`${JSON.stringify(score, null, 2)}\n`),
    );
  } finally {
    writeFileSync(join(out, `${name}.protocol.log`), withoutKeys(`${log.lines.join("\n")}\n`));
    rmSync(dir, { recursive: true, force: true });
  }
  console.log(
    `${name}: ${problems.length === 0 ? "passes" : withoutKeys(`does not pass: ${problems.join("; ")}`)}`,
  );
  if (problems.length > 0) process.exitCode = 1;
}

async function replay(name: string): Promise<void> {
  const voice = VOICES[name] as Voice;
  const log = new ProtocolLog();
  const usage: unknown[] = [];
  const transcript: string[] = [];
  const turnsLog = { lines: [] as string[], startedAt: log.startedAt };
  const records: RequestRecord[] = [];
  const judged = new Verdicts();
  const problems: string[] = [];
  const notes: { card: string; chars: number }[] = [];
  /** Requests a call ended before, so two runs compare on the requests both asked. */
  const unspoken: { call: string; say: string }[] = [];
  const models = modelsFor(voice, log, usage, problems);
  let testCall: unknown;
  try {
    const view = await models.set({ pick: voice.pick, approve: 1 });
    testCall = view.check;
    if (view.check?.outcome === "passed" && !flag("test-call"))
      for (const script of calls) {
        transcript.push(`\n== ${script.name}`);
        try {
          const held = await holdCall(voice, models, script, transcript, usage, judged, turnsLog, script === calls[0], notes);
          records.push(...held.records);
          if (held.cut) {
            problems.push(held.cut.problem);
            unspoken.push(...held.cut.unspoken.map((say) => ({ call: script.name, say })));
          }
        } catch (error) {
          problems.push(`${script.name}: ${error instanceof Error ? error.message : "failed"}`);
        }
      }
  } catch (error) {
    problems.push(error instanceof Error ? error.message : "failed");
  }
  const scored = scoreReplay(records, judged);
  const score = { voice: name, style: styleName, speaker: speaker ?? null, testCall, problems, unspoken, sectionMoves: !flag("no-sections"), ...scored, notes, usage, records };
  const write = (kind: string, text: string) =>
    writeFileSync(join(out, `${name}.${kind}`), withoutKeys(text));
  write("score.json", `${JSON.stringify(score, null, 2)}\n`);
  write("transcript.txt", `${transcript.join("\n")}\n`);
  write("protocol.log", `${log.lines.join("\n")}\n`);
  write("turns.log", `${turnsLog.lines.join("\n")}\n`);
  console.log(`${name}: test call ${JSON.stringify(testCall)}, ${records.length} requests held`);
  if (flag("test-call")) return;
  const found = scored.lookups;
  if (found.asks > 0) {
    const share = (value: number | undefined) => value?.toFixed(2) ?? "none";
    console.log(
      `${name}: card lookups ${found.asks}, precision ${share(found.precision)}, recall ${share(found.recall)}, F1 ${share(found.f1)}, accuracy ${share(found.accuracy)}, wrong cards ${found.wrongCards}`,
    );
  }
  const shown = scored.sections;
  if (shown.asks > 0) {
    const share = (value: number | undefined) => value?.toFixed(2) ?? "none";
    console.log(
      `${name}: section asks ${shown.asks}, precision ${share(shown.precision)}, recall ${share(shown.recall)}, F1 ${share(shown.f1)}, accuracy ${share(shown.accuracy)}, wrongSection ${shown.wrongSection.length}, moves nobody asked for ${shown.unaskedMoves.length}, median to first words ${shown.medianAnswerMs ?? "none"} ms`,
    );
  }
  // A voice listed for calls must pass: every call held, and the score's bar met.
  const failed = [...problems, ...scored.failed];
  console.log(`${name}: ${failed.length === 0 ? "passes" : `does not pass: ${failed.join("; ")}`}`);
  if (failed.length > 0) process.exitCode = 1;
}

mkdirSync(out, { recursive: true });
for (const call of flag("hear") ? [] : calls)
  for (const request of call.requests)
    for (const words of [request.say, request.rest]) if (words) speech(words, speechFolder);
try {
  // A voice is scored on the judge's words only once the judge meets its floor.
  if (judge) {
    const score = await calibrate(judge, JUDGE_CASES);
    writeFileSync(join(out, "judge.score.json"), `${JSON.stringify(score, null, 2)}\n`);
    console.log(
      `judge: ${score.meetsFloor ? "meets its floor" : `under its floor: ${score.underFloor.join("; ")}`}`,
    );
    if (!score.meetsFloor) process.exitCode = 1;
  }
  if (!process.exitCode) {
    const ran = await Promise.allSettled(names.map(flag("hear") ? hear : replay));
    for (const [index, result] of ran.entries())
      if (result.status === "rejected") {
        console.error(`${names[index]}: ${withoutKeys(String(result.reason))}`);
        process.exitCode = 1;
      }
  }
} finally {
  claudeJudge?.close();
  await runner.close();
}
