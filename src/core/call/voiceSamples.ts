import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { GPT_LIVE_MODEL, type LiveVoicePick } from "@shared/liveVoice";
import { LIVE_VOICE_SAMPLE_BYTES, type LiveVoiceSample } from "@shared/liveVoiceSample";
import type { LiveVoiceSessionStyle } from "@shared/liveVoiceStyle";
import { SAMPLE_LINE, SAMPLE_SETUP, SAMPLE_WORDS } from "../prompts/liveVoiceCall";
import { sha256, writePrivateFile } from "../secrets/custody";
import {
  type LiveVoiceModels,
  type LiveVoiceModelsOptions,
  NoVoice,
  SILENT_TRY_MS,
  type StyledVoice,
} from "./liveVoiceModels";
import type { VoiceClosed, VoiceEvents } from "./voiceSession";

/** The usage purpose a sample's tokens land under (docs/usage.md). */
export const LIVE_VOICE_SAMPLE_PURPOSE = "live-voice-sample";

/**
 * A sample shorter than this is a session cut off in its first words, since
 * the line takes about four seconds: keeping it would play a stump for good.
 */
export const SAMPLE_LEAST_BYTES = 24_000 * 2;

export type SampleTimes = {
  /** How long a sample may take from its press, both tries together. */
  limitMs: number;
  /** How long the first try may go without a sound (`SILENT_TRY_MS`). */
  silentMs: number;
  /** How long a voice that never says its turn ended is quiet after the line's last words. */
  quietMs: number;
  /** The same for a voice whose words did not end as the line does. */
  unsureMs: number;
  /** How long a sample's session stays open for its tokens once the turn ended. */
  tokensMs: number;
  /** The longest it stays open for a turn still going. */
  turnMs: number;
};

const TIMES: SampleTimes = {
  limitMs: 20_000,
  silentMs: SILENT_TRY_MS,
  quietMs: 1_500,
  unsureMs: 3_000,
  tokensMs: 250,
  turnMs: 8_000,
};

/** What says the voice has sent all its speech: a realtime reply's end and Gemini's. */
const SPOKEN = new Set([
  "response.done",
  "serverContent.generationComplete",
  "serverContent.turnComplete",
]);
/** What says the turn is over, tokens included; Gemini's comes as its speech would have finished playing. */
const OVER = new Set(["response.done", "serverContent.turnComplete"]);

const letters = (text: string) => text.toLowerCase().replace(/[^a-z]+/g, "");
const LAST_WORDS = letters(SAMPLE_LINE.split(" ").slice(-2).join(" "));

const failed = (
  reason: Extract<LiveVoiceSample, { outcome: "unreachable" }>["reason"],
): LiveVoiceSample => ({ outcome: "unreachable", reason });

const heard = (pcm: Buffer): LiveVoiceSample => ({
  outcome: "heard",
  audio: pcm.toString("base64"),
});

/** What one session came to: its whole sample and the style it read it in, silence, or why it read none. */
type Read = { pcm: Buffer; style: LiveVoiceSessionStyle } | "silent" | LiveVoiceSample;

/**
 * Hear it (docs/live-voice/hear-it.md): reads a sample in one short session
 * and keeps it, so a voice and pace is paid for once: "make sure to cache it
 * so we don't repeatedly cost the user" (the captain, on the plan). One
 * sample is read at a time, and pressing again for the one being read joins
 * it rather than opening a second session.
 */
export class VoiceSamples {
  private reading: { name: string; sample: Promise<LiveVoiceSample> } | undefined;
  /** The last session, until its tokens came and it closed: the next opens after it. */
  private closing: Promise<void> = Promise.resolve();
  /** Samples whose file could not be written, so this run of the app still pays once. */
  private readonly unwritten = new Map<string, Buffer>();
  private readonly times: SampleTimes;

  constructor(
    private readonly options: {
      voices: Pick<LiveVoiceModels, "sampleStyle" | "openSample" | "refresh">;
      /** `AppPaths.voiceSamplesDir`. */
      dir: string;
      recordUsage: LiveVoiceModelsOptions["recordUsage"];
      times?: Partial<SampleTimes>;
    },
  ) {
    this.times = { ...TIMES, ...options.times };
  }

  /** The kept sample of the voice and pace saved for the pick, or a new one read now and kept. */
  async hear(pick: LiveVoicePick): Promise<LiveVoiceSample> {
    const until = Date.now() + this.times.limitMs;
    const { voices } = this.options;
    // The list of voices is read when Settings opens, which may be before this run of the app.
    if (voices.sampleStyle(pick) === "unavailable") {
      if ((await within(voices.refresh(), until)) === LATE) return failed("timeout");
    }
    const style = voices.sampleStyle(pick);
    if (style === "approve") return { outcome: "approve" };
    if (style === "unavailable") return failed("no-account");
    // From here to `reading` nothing waits, so two presses at once cannot both open a session.
    const name = sampleName(pick, style);
    if (this.reading?.name === name) return this.reading.sample;
    if (this.reading) {
      const kept = await this.kept(name);
      return kept ? heard(kept) : { outcome: "busy" };
    }
    const sample = this.keptOrRead(pick, style, name, until).finally(() => {
      this.reading = undefined;
    });
    this.reading = { name, sample };
    return sample;
  }

  private async keptOrRead(
    pick: LiveVoicePick,
    style: LiveVoiceSessionStyle,
    name: string,
    until: number,
  ): Promise<LiveVoiceSample> {
    const kept = await this.kept(name);
    return kept ? heard(kept) : this.read(pick, style, until);
  }

  private path(name: string): string {
    return join(this.options.dir, `${name}.pcm`);
  }

  private async kept(name: string): Promise<Buffer | undefined> {
    let pcm: Buffer | undefined;
    try {
      pcm = await readFile(this.path(name));
    } catch {
      pcm = this.unwritten.get(name);
    }
    return pcm && playable(pcm) ? pcm : undefined;
  }

  private async read(
    pick: LiveVoicePick,
    asked: LiveVoiceSessionStyle,
    until: number,
  ): Promise<LiveVoiceSample> {
    let read = await this.session(pick, asked, until, this.times.silentMs);
    // A silent try says nothing about the voice: GPT-Live passes over about one opening in ten.
    if (read === "silent") read = await this.session(pick, asked, until, this.times.limitMs);
    if (read === "silent") return failed("timeout");
    if (!("pcm" in read)) return read;
    // Kept as it was read: at Standard, where the provider refused the style asked for.
    const name = sampleName(pick, read.style);
    try {
      await writePrivateFile(this.path(name), read.pcm);
    } catch {
      this.unwritten.set(name, read.pcm);
    }
    return heard(read.pcm);
  }

  /** One session, answered as soon as its speech is whole and closed once its tokens came. */
  private async session(
    pick: LiveVoicePick,
    asked: LiveVoiceSessionStyle,
    until: number,
    silentMs: number,
  ): Promise<Read> {
    if ((await within(this.closing, until)) === LATE) return failed("timeout");
    const { times } = this;
    const pieces: Buffer[] = [];
    let bytes = 0;
    let words = "";
    let spoken = false;
    // Set inside callbacks, so typed as a union TypeScript does not narrow away.
    let ended = undefined as VoiceClosed | undefined;
    let opened: StyledVoice | undefined;
    const answered = signal<"whole" | "ended" | "silent" | "late">();
    const over = signal<void>();
    let quiet: NodeJS.Timeout | undefined;
    const listen = () => {
      clearTimeout(quiet);
      if (bytes === 0 || saysItEnded(pick)) return;
      const last = letters(words).endsWith(LAST_WORDS);
      quiet = setTimeout(() => answered.resolve("whole"), last ? times.quietMs : times.unsureMs);
    };
    const events: VoiceEvents = {
      audio: (pcm) => {
        if (bytes >= LIVE_VOICE_SAMPLE_BYTES) return;
        const piece = pcm.subarray(0, LIVE_VOICE_SAMPLE_BYTES - bytes);
        pieces.push(piece);
        bytes += piece.length;
        if (bytes >= LIVE_VOICE_SAMPLE_BYTES) answered.resolve("whole");
        listen();
      },
      said: (text) => {
        words += text;
        listen();
      },
      // Gemini and Nova say with this that their reply was broken off.
      cut: () => answered.resolve("ended"),
      heard: () => {},
      work: () => {},
      usage: (usage) => {
        if (opened)
          this.options.recordUsage({
            taskId: LIVE_VOICE_SAMPLE_PURPOSE,
            ...(opened.accountId ? { accountId: opened.accountId } : {}),
            model: opened.model,
            usage,
          });
      },
      provider: ({ type, status }) => {
        // The adapter names the event before it passes on the audio and tokens the same message carries.
        setImmediate(() => {
          if (SPOKEN.has(type)) {
            spoken = true;
            const whole = type !== "response.done" || status === "completed";
            answered.resolve(whole ? "whole" : "ended");
          }
          if (OVER.has(type)) over.resolve();
          if (type === "error" && bytes === 0) answered.resolve("ended");
        });
      },
      closed: (how) => {
        ended = how;
        answered.resolve("ended");
        over.resolve();
      },
    };
    try {
      const opening = this.options.voices.openSample(pick, asked, SAMPLE_SETUP, events);
      const got = await within(opening, until);
      if (got === LATE) {
        // It may still open: it is closed then with no words sent, and the next session waits for that.
        this.closing = opening.then(
          ({ session }) => session.close(),
          () => {},
        );
        return failed("timeout");
      }
      opened = got;
    } catch (error) {
      if (!(error instanceof NoVoice)) return failed("network");
      if (typeof error.why === "string") return failed("no-account");
      return error.why.outcome === "passed" ? failed("network") : error.why;
    }
    const { session, style } = opened;
    session.sendText?.(SAMPLE_WORDS);
    const silent = setTimeout(() => {
      if (bytes === 0) answered.resolve("silent");
    }, silentMs);
    const late = setTimeout(() => answered.resolve("late"), Math.max(0, until - Date.now()));
    const how = await answered.promise;
    clearTimeout(silent);
    clearTimeout(late);
    clearTimeout(quiet);
    this.closing = this.close(session, {
      // A turn still being spoken reports its tokens only at its end.
      turnMs: how === "whole" && (spoken || bytes >= LIVE_VOICE_SAMPLE_BYTES) ? times.turnMs : 0,
      over: over.promise,
    });
    if (how === "silent") return "silent";
    if (how === "late") return failed("timeout");
    if (ended === "provider-refused") return { outcome: "refused" };
    if (ended === "provider-limited") return failed("limited");
    const pcm = Buffer.concat(pieces);
    return how === "whole" && playable(pcm) ? { pcm, style } : failed("network");
  }

  private async close(
    session: StyledVoice["session"],
    { turnMs, over }: { turnMs: number; over: Promise<void> },
  ): Promise<void> {
    let timer: NodeJS.Timeout | undefined;
    const enough = new Promise<void>((resolve) => {
      timer = setTimeout(resolve, turnMs);
    });
    await Promise.race([over, enough]);
    clearTimeout(timer);
    await new Promise<void>((resolve) => setTimeout(resolve, this.times.tokensMs));
    session.close();
  }
}

const LATE = Symbol("late");

/** What `work` comes to, or `LATE` once `until` has passed; the work itself goes on. */
async function within<T>(work: Promise<T>, until: number): Promise<T | typeof LATE> {
  const left = until - Date.now();
  if (left <= 0) return LATE;
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<typeof LATE>((resolve) => {
    timer = setTimeout(() => resolve(LATE), left);
  });
  try {
    return await Promise.race([work, late]);
  } finally {
    clearTimeout(timer);
  }
}

/** A promise with what settles it, which later calls leave as it is. */
function signal<T>(): { promise: Promise<T>; resolve(value: T): void } {
  let resolve: (value: T) => void = () => {};
  const promise = new Promise<T>((settle) => {
    resolve = settle;
  });
  return { promise, resolve };
}

/** Whether the voice says its turn ended, so a stall partway never passes for the end; GPT-Live and Nova say nothing. */
function saysItEnded(pick: LiveVoicePick): boolean {
  return pick.source !== "bedrock" && pick.model !== GPT_LIVE_MODEL;
}

/** Whether a sample is one a window can play whole: 16-bit pieces, no stump, nothing past the longest. */
function playable(pcm: Buffer): boolean {
  return (
    pcm.length % 2 === 0 &&
    pcm.length >= SAMPLE_LEAST_BYTES &&
    pcm.length <= LIVE_VOICE_SAMPLE_BYTES
  );
}

/**
 * The file a sample is kept in: the provider, the model, its voice and the
 * pace, and the words it reads, so a build that reads others keeps new
 * samples. The wait before a voice answers is not heard in one.
 */
export function sampleName(pick: LiveVoicePick, style: LiveVoiceSessionStyle): string {
  return sha256(
    JSON.stringify([pick.source, pick.model, style.speaker ?? null, style.pace, SAMPLE_WORDS]),
  );
}
