/**
 * Speech for the live voice replay: macOS speaks each request once into a
 * file, and an open microphone sends it in real time with a quiet room's
 * sound around it, as a window does.
 */

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const IN_RATE = 16_000;
/** The voice's speech, in bytes a millisecond: 24 kHz, 16-bit mono. */
const OUT_BYTES_MS = 48;
const FRAME_MS = 100;
const FRAME_BYTES = (IN_RATE * 2 * FRAME_MS) / 1_000;
const QUIET_LEVEL = 300;
/**
 * The open microphone's floor between words, about -60 dBFS, as a quiet room
 * comes through the window's noise suppression. On exact digital silence,
 * which no open microphone sends, Gemini 3.1 Live heard no start of speech for
 * some requests, "Add a note to that task…" in every replay run, or started it
 * seconds late; on this floor it heard every one.
 */
const FLOOR_LEVEL = 48;

/** The words as 16 kHz 16-bit mono, with no silence at either end. */
export function speech(text: string, folder: string): Buffer {
  mkdirSync(folder, { recursive: true });
  const name = createHash("sha256").update(text).digest("hex").slice(0, 16);
  const file = join(folder, `${name}.wav`);
  if (!existsSync(file))
    execFileSync("say", [
      "-v",
      "Samantha",
      "-r",
      "185",
      "--file-format=WAVE",
      `--data-format=LEI16@${IN_RATE}`,
      "-o",
      file,
      text,
    ]);
  const wav = readFileSync(file);
  const data = wav.indexOf("data", 12, "latin1");
  const pcm = wav.subarray(data + 8, data + 8 + wav.readUInt32LE(data + 4));
  let start = 0;
  let end = Math.floor(pcm.length / 2) - 1;
  while (start < end && Math.abs(pcm.readInt16LE(start * 2)) < QUIET_LEVEL) start++;
  while (end > start && Math.abs(pcm.readInt16LE(end * 2)) < QUIET_LEVEL) end--;
  return pcm.subarray(start * 2, (end + 1) * 2);
}

/**
 * A microphone: one piece every 100 ms, speech while some is queued and
 * the room's floor otherwise. With `muteAfterMs` the caller mutes between requests, and
 * nothing is sent past that much silence.
 */
export class Microphone {
  private readonly queue: { pcm: Buffer; done: (endedAt: number) => void }[] = [];
  private readonly timer: NodeJS.Timeout;
  private readonly startedAt = Date.now();
  private readonly send: (pcm: Buffer) => void;
  private readonly muteAfterMs: number;
  private sent = 0;
  private silentMs = 0;
  private seed = 1;

  constructor(send: (pcm: Buffer) => void, muteAfterMs = Number.POSITIVE_INFINITY) {
    this.send = send;
    this.muteAfterMs = muteAfterMs;
    this.timer = setInterval(() => this.tick(), FRAME_MS / 5);
  }

  /** Speaks the words; answers when the last of them was sent. */
  say(pcm: Buffer): Promise<number> {
    return new Promise((done) => this.queue.push({ pcm, done }));
  }

  stop(): void {
    clearInterval(this.timer);
  }

  /** A frame of the room's own sound, the same on every run. */
  private floor(): Buffer {
    const frame = Buffer.alloc(FRAME_BYTES);
    for (let i = 0; i < FRAME_BYTES; i += 2) {
      this.seed = (Math.imul(this.seed, 1_103_515_245) + 12_345) >>> 0;
      frame.writeInt16LE(((this.seed >>> 16) % (2 * FLOOR_LEVEL + 1)) - FLOOR_LEVEL, i);
    }
    return frame;
  }

  private tick(): void {
    while (this.sent < Math.floor((Date.now() - this.startedAt) / FRAME_MS)) {
      this.sent++;
      const frame = this.floor();
      const now = this.queue[0];
      if (now) {
        now.pcm.copy(frame, 0, 0, FRAME_BYTES);
        now.pcm = now.pcm.subarray(FRAME_BYTES);
        if (now.pcm.length === 0) {
          this.queue.shift();
          now.done(Date.now());
        }
        this.silentMs = 0;
      } else if (this.silentMs < this.muteAfterMs) this.silentMs += FRAME_MS;
      else continue;
      this.send(frame);
    }
  }
}

/** What a listener hears of the voice: pieces play back to back, and a cut stops what is left. */
export class Speaker {
  private until = 0;

  /** Answers when this piece starts playing. */
  add(pcm: Buffer): number {
    const from = Math.max(this.until, Date.now());
    this.until = from + pcm.length / OUT_BYTES_MS;
    return from;
  }

  cut(): void {
    this.until = Math.min(this.until, Date.now());
  }

  get playingUntil(): number {
    return this.until;
  }
}
