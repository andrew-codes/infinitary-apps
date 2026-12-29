import { mkdtemp, readdir, readFile, rm, stat, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  buildCallTraces,
  callTraces,
  END_WORDS_CHARS,
  ERROR_LINES,
  pieceDb,
  pruneCallTraces,
} from "./callTrace";

/**
 * The call trace (INF-15549, from the captain's choice on INF-15531's card:
 * "Loudness, turn times and word counts, no words"). It names the sound
 * behind calls that open with a cut-off line: the first 20 s of each call and
 * of each session a quiet call reopens, kept a week, never words or audio.
 * INF-16639: it also keeps when and why every call ended, however long it
 * ran, since a call that dropped after eight minutes left no line saying why.
 * INF-16701: and each error the provider sent, however late, since the error
 * a realtime provider sends just before it closes a call names the drop.
 */

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "call-trace-"));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

/** A 0.1 s piece at 16 kHz of a 440 Hz tone at `amplitude` of full scale. */
function tone(amplitude: number): Buffer {
  const pcm = Buffer.alloc(3_200);
  for (let i = 0; i < 1_600; i++)
    pcm.writeInt16LE(
      Math.round(amplitude * 32_767 * Math.sin((2 * Math.PI * 440 * i) / 16_000)),
      i * 2,
    );
  return pcm;
}

async function lines(folder = dir): Promise<Record<string, unknown>[]> {
  const [name] = await readdir(folder);
  if (!name) return [];
  const text = await readFile(join(folder, name), "utf8");
  return text
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line) as Record<string, unknown>);
}

describe("call trace", () => {
  it("keeps loudness, provider events, turn times and word counts, and never the words", async () => {
    let now = 1_797_659_613_000;
    const trace = callTraces(dir, () => now).open("6f1c2a9e-0000-4000-8000-000000000000");
    trace.voice({ provider: "xai", id: "grok-voice-latest" });
    // Tonight's card: 3,916 characters, cut to 1,200.
    trace.card({ chars: 3_916, sent: 1_200 });
    trace.live();
    now += 100;
    trace.piece(tone(0.5));
    trace.score(0.912_345);
    now += 100;
    trace.piece(Buffer.alloc(3_200));
    trace.provider({ type: "input_audio_buffer.speech_started", audioStartMs: 40 });
    now += 600;
    trace.words("heard", "Hey,");
    trace.words("heard", " what's next?");
    now += 200;
    trace.provider({ type: "input_audio_buffer.speech_stopped", audioEndMs: 900 });
    trace.words("said", "Sounds like you got cut off.");
    trace.words("said", "Go ahead and finish the sentence.");
    now += 300;
    await trace.end("hung-up");

    const written = await lines();
    expect(written).toEqual([
      { ms: 0, event: "call" },
      { ms: 0, event: "voice", provider: "xai", model: "grok-voice-latest" },
      { ms: 0, event: "card", chars: 3_916, sent: 1_200, cut: true },
      { ms: 0, event: "live" },
      // A sine at half of full scale has an RMS of 0.5/√2: 20·log10(0.3536) = -9.0 dB.
      { ms: 100, event: "piece", n: 0, audioMs: 0, db: -9 },
      { ms: 100, event: "score", n: 0, score: 0.912 },
      { ms: 200, event: "piece", n: 1, audioMs: 100, db: null },
      { ms: 200, event: "provider", type: "input_audio_buffer.speech_started", audioStartMs: 40 },
      { ms: 800, event: "heard", words: 3 },
      { ms: 1_000, event: "provider", type: "input_audio_buffer.speech_stopped", audioEndMs: 900 },
      { ms: 1_000, event: "said", words: 12 },
      { ms: 1_300, event: "end", why: "hung-up", callMs: 1_300 },
    ]);
    const [name] = await readdir(dir);
    const text = await readFile(join(dir, name ?? ""), "utf8");
    for (const word of ["Hey", "next", "Sounds", "cut off", "sentence"])
      expect(text).not.toContain(word);
  });

  it("writes only the first 20 s, and 20 s again from each session a quiet call reopens, and the end whenever it comes", async () => {
    let now = 0;
    const trace = callTraces(dir, () => now).open("0b7e5c11-0000-4000-8000-000000000000");
    now = 19_900;
    trace.provider({ type: "response.created" });
    now = 20_000;
    trace.provider({ type: "response.done" });
    trace.words("heard", "late words");
    now = 45_000;
    // 30 s of quiet closed the session; the person spoke 0.5 s before it reopened.
    trace.session("speech", 44_500);
    now = 45_300;
    trace.provider({ type: "session.updated" });
    now = 65_000;
    trace.provider({ type: "response.created" });
    now = 482_000;
    await trace.end("hung-up");

    expect(await lines()).toEqual([
      { ms: 0, event: "call" },
      { ms: 19_900, event: "provider", type: "response.created" },
      { ms: 0, event: "session", why: "speech", callMs: 45_000, fromAudioMs: 44_500 },
      { ms: 300, event: "provider", type: "session.updated" },
      { ms: 437_000, event: "end", why: "hung-up", callMs: 482_000 },
    ]);
  });

  it("keeps why a long call ended: the provider's close code and reason, or what failed, without credentials", async () => {
    let now = 0;
    const closed = callTraces(dir, () => now).open("4e2a7c90-0000-4000-8000-000000000000");
    now = 482_000;
    await closed.end("provider-closed", { code: 1011, reason: "Internal error encountered." });
    // A second end, as the call's own close after its provider's, writes nothing more.
    await closed.end("hung-up");
    expect(await lines()).toEqual([
      { ms: 0, event: "call" },
      {
        ms: 482_000,
        event: "end",
        why: "provider-closed",
        callMs: 482_000,
        code: 1011,
        reason: "Internal error encountered.",
      },
    ]);
    await rm(dir, { recursive: true, force: true });

    now = 0;
    const failed = callTraces(dir, () => now).open("5f3b8da1-0000-4000-8000-000000000000");
    now = 300_000;
    failed.session("speech", 299_500);
    now = 301_200;
    await failed.end("failed", {
      error: `unreachable network: connect to wss://voice.example.test/live?access_token=sk-live-0123456789abcdef refused ${"x".repeat(400)}`,
    });
    const end = (await lines()).at(-1);
    expect(end).toMatchObject({ ms: 1_200, event: "end", why: "failed", callMs: 301_200 });
    const error = String(end?.error);
    expect(error).toMatch(/^unreachable network: connect to wss:\/\/voice\.example\.test\/live\?/);
    expect(error).not.toContain("sk-live-0123456789abcdef");
    expect(error).toHaveLength(END_WORDS_CHARS);
  });

  it("keeps an error the provider sent minutes in, its words without credentials, and no other late event", async () => {
    let now = 0;
    const trace = callTraces(dir, () => now).open("7a4d9eb2-0000-4000-8000-000000000000");
    now = 300_000;
    trace.session("speech", 299_500);
    now = 470_000;
    trace.provider({ type: "response.done" });
    trace.provider({
      type: "error",
      error: {
        type: "invalid_request_error",
        code: "session_expired",
        message: `Your session hit its limit; reconnect to wss://voice.example.test/live?access_token=sk-live-0123456789abcdef ${"x".repeat(400)}`,
      },
    });
    now = 470_400;
    await trace.end("provider-closed", { code: 1000 });

    const written = await lines();
    expect(written.slice(-2)).toMatchObject([
      {
        ms: 170_000,
        event: "provider",
        type: "error",
        error: { type: "invalid_request_error", code: "session_expired" },
      },
      { ms: 170_400, event: "end", why: "provider-closed", callMs: 470_400, code: 1000 },
    ]);
    expect(written.map((line) => line.type)).not.toContain("response.done");
    const error = written.at(-2)?.error as { message?: unknown } | undefined;
    const message = String(error?.message);
    expect(message).toMatch(
      /^Your session hit its limit; reconnect to wss:\/\/voice\.example\.test\/live\?/,
    );
    expect(message).not.toContain("sk-live-0123456789abcdef");
    expect(message).toHaveLength(END_WORDS_CHARS);
  });

  it("writes at most ERROR_LINES errors past the traced stretches, and its end counts the rest", async () => {
    let now = 0;
    const trace = callTraces(dir, () => now).open("8b5eafc3-0000-4000-8000-000000000000");
    const rejected = { type: "error", error: { code: "invalid_value" } };
    // An error inside the first 20 s is written as every event there is, and counts toward no limit.
    now = 1_000;
    trace.provider(rejected);
    now = 60_000;
    for (let n = 0; n < ERROR_LINES + 3; n += 1) trace.provider(rejected);
    now = 61_000;
    await trace.end("hung-up");
    trace.provider(rejected);

    const written = await lines();
    expect(written.filter((line) => line.event === "provider")).toHaveLength(ERROR_LINES + 1);
    expect(written[1]).toEqual({
      ms: 1_000,
      event: "provider",
      type: "error",
      error: { code: "invalid_value" },
    });
    expect(written.at(-1)).toEqual({
      ms: 61_000,
      event: "end",
      why: "hung-up",
      callMs: 61_000,
      errorsLeftOut: 3,
    });
  });

  it("writes a computer's first call into a traces folder its trace has to make", async () => {
    // Ten computers' first calls, so a trace that opened its file before its folder existed would lose one.
    const folders = Array.from({ length: 10 }, (_, n) => join(dir, String(n), "call-traces"));
    await Promise.all(
      folders.map(async (folder, n) => {
        let now = 0;
        const trace = callTraces(folder, () => now).open(`9c6e0fd${n}-0000-4000-8000-000000000000`);
        trace.live();
        now = 4_000;
        await trace.end("hung-up");
      }),
    );
    for (const folder of folders)
      expect(await lines(folder)).toEqual([
        { ms: 0, event: "call" },
        { ms: 0, event: "live" },
        { ms: 4_000, event: "end", why: "hung-up", callMs: 4_000 },
      ]);
  });

  it("deletes traces older than a week and keeps newer ones and other logs", async () => {
    const now = Date.UTC(2026, 11, 19, 6, 0);
    const day = 24 * 60 * 60_000;
    const files = {
      "call-20261211T060000-old.jsonl": now - 8 * day,
      "call-20261213T060000-new.jsonl": now - 6 * day,
      "panels.log": now - 30 * day,
    };
    for (const [name, at] of Object.entries(files)) {
      await writeFile(join(dir, name), "{}\n");
      await utimes(join(dir, name), at / 1_000, at / 1_000);
    }
    await pruneCallTraces(dir, now);
    expect((await readdir(dir)).sort()).toEqual(["call-20261213T060000-new.jsonl", "panels.log"]);
    expect((await stat(join(dir, "panels.log"))).size).toBe(3);
  });

  it("reads digital silence as no level and full scale as 0 dB", () => {
    expect(pieceDb(Buffer.alloc(3_200))).toBeNull();
    const full = Buffer.alloc(3_200);
    for (let i = 0; i < 1_600; i++) full.writeInt16LE(i % 2 ? -32_768 : 32_767, i * 2);
    expect(pieceDb(full)).toBe(0);
  });

  // The captain's reply on the merge card: "let's gate this to alpha builds only".
  it("traces calls on an alpha build and writes nothing on a stable one", async () => {
    const stable = buildCallTraces(dir, "0.8.19").open("2c4d6e80-0000-4000-8000-000000000000");
    stable.provider({ type: "response.created" });
    await stable.end("hung-up");
    expect(await readdir(dir)).toEqual([]);

    const alpha = buildCallTraces(dir, "0.8.20-alpha.228").open(
      "9a8b7c6d-0000-4000-8000-000000000000",
    );
    alpha.provider({ type: "response.created" });
    await alpha.end("hung-up");
    expect(await readdir(dir)).toHaveLength(1);
  });
});
