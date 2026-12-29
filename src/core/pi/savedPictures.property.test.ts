import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { SessionManager } from "@earendil-works/pi-coding-agent";
import { expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { pickFrom, seededRandom } from "../../../tests/helpers/seededRandom";
// Opening a session is what leaves its pictures in its file.
import "./session";
import { SAVED_PICTURE } from "../storage/savedPictures";
import { SessionFollower } from "../storage/sessionReader";

// Outside report #3099: a conversation's made pictures filled the background's
// memory, so a saved picture stays in the session's file. The rule that makes
// it safe: reading a saved picture back gives exactly the bytes that were
// saved, for a session just written, opened again, or read by a page, in the
// shapes Pi and the Claude client save them.

const CASES = 120;
const SEED = 0x3099;

type Picture = { type: "image"; data: string; mimeType: string };
type Random = () => number;

const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
/** A PNG's first 24 bytes and a noise body: every picture of one size opens with the same base64. */
const SAME_HEAD = `iVBORw0KGgoAAAANSUhEUgAABOYAAATm${"CAIAAACm".repeat(12)}`;

function base64(next: Random): string {
  // Both sides of the size a picture is left in the file from, and past Pi's 1 MB read buffer.
  const length = 4 * pickFrom(next, [0, 25, 4_095, 4_096, 4_097, 9_000, 300_000]);
  const some = Array.from({ length: 997 }, () => pickFrom(next, [...ALPHABET])).join("");
  const body = some.repeat(Math.ceil(length / some.length)).slice(0, length);
  return next() < 0.5 && length > SAME_HEAD.length
    ? SAME_HEAD + body.slice(SAME_HEAD.length)
    : body;
}

/** Another picture of the same size with the same first and last bytes, as two PNGs of one shape have. */
function siblingOf(data: string): string {
  const middle = data.length >> 1;
  return `${data.slice(0, middle)}${data[middle] === "B" ? "C" : "B"}${data.slice(middle + 1)}`.slice(
    0,
    data.length,
  );
}

/** One to four parts: words that move byte offsets off character counts, and pictures, some a repeat. */
function contentOf(next: Random, earlier: string[]): (Picture | { type: "text"; text: string })[] {
  return Array.from({ length: 1 + Math.floor(next() * 4) }, () => {
    if (next() < 0.3) {
      const words = ["the “fox” sprite", 'a "quoted" path\n', "≈ 1254 × 1254 🦊", "plain"];
      return { type: "text", text: pickFrom(next, words) };
    }
    const kin = next();
    const data =
      earlier.length === 0 || kin >= 0.6
        ? base64(next)
        : kin < 0.25
          ? pickFrom(next, earlier)
          : siblingOf(pickFrom(next, earlier));
    earlier.push(data);
    return { type: "image", data, mimeType: "image/png" };
  });
}

const USAGE = {
  input: 30,
  output: 8,
  cacheRead: 0,
  cacheWrite: 0,
  totalTokens: 38,
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
};

/** What a session's messages say, with every picture read. */
const read = (messages: unknown[]) => JSON.parse(JSON.stringify(messages)) as unknown[];

const messagesOf = (entries: readonly unknown[]) =>
  (entries as readonly { type: string; message?: unknown }[])
    .filter((entry) => entry.type === "message")
    .map((entry) => entry.message);

/** The pictures `value` holds in memory that are large enough to belong in the file. */
function heldIn(value: unknown): number {
  if (!value || typeof value !== "object") return 0;
  const data = Object.getOwnPropertyDescriptor(value, "data");
  if (SAVED_PICTURE in value) return data?.get ? 0 : 1;
  if (typeof data?.value === "string") return data.value.length >= 16_384 ? 1 : 0;
  return Object.values(value).reduce((sum: number, part) => sum + heldIn(part), 0);
}

it("reads back every picture of a Pi session exactly, written, opened again and followed", () => {
  for (let index = 0; index < CASES; index++) {
    const next = seededRandom(SEED + index);
    const root = scratchDir("saved-pictures-");
    const manager = SessionManager.create(root, join(root, "sessions"));
    const expected: unknown[] = [];
    const earlier: string[] = [];
    const add = (message: { role: string }) => {
      expected.push(read([message])[0]);
      manager.appendMessage(message as never);
    };
    // Pi writes setup entries only with the first message, all at once.
    if (next() < 0.5) manager.appendCustomEntry("setup", { words: "a sprite’s “fox”" });
    add({ role: "user", content: contentOf(next, earlier) } as never);
    for (let turn = 0; turn < 1 + Math.floor(next() * 4); turn++) {
      const call = { type: "toolCall", id: `call-${turn}`, name: "read", arguments: {} };
      add({
        role: "assistant",
        content: [call],
        stopReason: "toolUse",
        usage: USAGE,
        timestamp: turn,
      } as never);
      add({
        role: "toolResult",
        toolCallId: call.id,
        toolName: "read",
        content: contentOf(next, earlier),
        isError: false,
        timestamp: turn,
      } as never);
    }
    const file = manager.getSessionFile() as string;
    const opened = SessionManager.open(file, join(root, "sessions"), root);
    const followed = new SessionFollower(file).read().entries;
    for (const [from, entries] of Object.entries({
      written: manager.getEntries(),
      opened: opened.getEntries(),
      followed,
    })) {
      const messages = messagesOf(entries);
      expect(heldIn(messages), `case ${index}, ${from}: pictures left in memory`).toBe(0);
      expect(read(messages), `case ${index}, ${from}`).toEqual(expected);
    }
  }
}, 60_000);

it("reads back every picture of a Claude client session exactly, as it grows", () => {
  for (let index = 0; index < CASES; index++) {
    const next = seededRandom(SEED + 1_000 + index);
    const file = join(scratchDir("saved-pictures-"), "claude.jsonl");
    writeFileSync(file, "");
    const earlier: string[] = [];
    const expected: unknown[] = [];
    const follower = new SessionFollower(file);
    for (let turn = 0; turn < 1 + Math.floor(next() * 4); turn++) {
      const content = contentOf(next, earlier);
      expected.push(...content.filter((part) => part.type === "image"));
      const blocks = content.map((part) =>
        part.type === "text"
          ? part
          : {
              type: "image",
              source: { type: "base64", media_type: part.mimeType, data: part.data },
            },
      );
      // The client writes a picture its read tool took twice: in the result block, and beside it.
      const first = content.find((part) => part.type === "image");
      const line = {
        ...(next() < 0.5 && first
          ? { toolUseResult: { type: "image", file: { base64: first.data } } }
          : {}),
        type: "user",
        uuid: `entry-${turn}`,
        sessionId: "session-1",
        timestamp: "2026-12-27T17:00:00.000Z",
        message: { role: "user", content: blocks },
      };
      appendFileSync(file, `${JSON.stringify(line)}\n`);
      if (next() < 0.5) follower.read();
    }
    const { entries } = follower.read();
    const pictures = (messagesOf(entries) as { content: { type: string }[] }[])
      .flatMap((message) => message.content)
      .filter((part) => part.type === "image");
    expect(heldIn(pictures), `case ${index}: pictures left in memory`).toBe(0);
    expect(read(pictures), `case ${index}`).toEqual(expected);
  }
}, 60_000);

it("refuses to read a picture whose file was written again since", () => {
  const root = scratchDir("saved-pictures-");
  const file = join(root, "session.jsonl");
  const data = base64(seededRandom(3)).padEnd(40_000, "A");
  const line = (text: string) =>
    `${JSON.stringify({
      type: "message",
      id: "a",
      timestamp: "2026-12-27T17:00:00.000Z",
      message: {
        role: "user",
        content: [
          { type: "text", text },
          { type: "image", data, mimeType: "image/png" },
        ],
      },
    })}\n`;
  const header = `${JSON.stringify({ type: "session", version: 3, id: "s", cwd: root })}\n`;
  writeFileSync(file, header + line("Look."));
  const [entry] = messagesOf(new SessionFollower(file).read().entries) as {
    content: { data?: string }[];
  }[];
  expect(entry?.content[1]?.data).toBe(data);
  writeFileSync(file, readFileSync(file, "utf8").replace("Look.", "Look here."));
  expect(() => entry?.content[1]?.data).toThrow("no longer where it was saved");
});
