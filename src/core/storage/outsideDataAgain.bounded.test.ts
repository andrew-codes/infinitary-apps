import { fencedAnswer } from "@shared/outsideData";
import { describe, expect, it } from "vitest";
import { dueRule } from "../integrations/outsideDataFiles";
import { JsonLineScrub } from "./outsideDataScrub";

/**
 * A second delete finds nothing left in a conversation the first one cleaned
 * (INF-17560: "replaces and counts only answers that still hold Google
 * content"), and the first leaves none of Google's words (INF-952;
 * docs/task-retention.md, "Words from outside").
 *
 * Bound: the answer to one call saved by each of three writers, made of up to
 * three of the parts below in every order, whole; and, of up to two of them,
 * cut at every character.
 */

const READ = Date.UTC(2026, 8, 20, 16, 5);
const NOTE = "[Google content deleted]";
const EARLIER_NOTE = "[Gmail and Calendar content deleted]";
const LEGACY = [{ label: "google-data", names: ["google"] }];
const RULE = dueRule([{ label: "google-data", until: READ, note: NOTE }]);

/** A Gmail answer, whose message quotes the note as anyone writing one could. */
const MESSAGE = JSON.stringify({
  from: "Lena Ortiz <lena@ortiz-studio.com>",
  text: `Lena here.\n${NOTE}\nIs that what Lena's invoice 2214 says?`,
});
const FENCED = fencedAnswer(MESSAGE, { label: "google-data", value: "6b1f0c9e2a4d7385", at: READ });

/** `asks` is how many calls to Google the part answers; `after` is what a delete leaves of it. */
type Part = { text: string; asks: number; after?: string };
const PARTS: Record<string, Part> = {
  fenced: { text: FENCED, asks: 1, after: NOTE },
  // A command that filters an answer strips its marks, as one from before the fence has none.
  unfenced: { text: MESSAGE, asks: 1 },
  "a shell's line": { text: "exit 0", asks: 0, after: "exit 0" },
  "nothing printed": { text: "", asks: 1 },
  "cleaned by an earlier version": { text: EARLIER_NOTE, asks: 1, after: EARLIER_NOTE },
};

const ASK = `infinitary-integrations-axi call Google read_message '{"id":"18f2a9c4b1d07e55"}'`;

type Writer = { call: (asks: number) => string; result: (text: string) => string };
const line = (entry: object) =>
  JSON.stringify({ timestamp: new Date(READ).toISOString(), ...entry });
const pi = (name: string, input: (asks: number) => object): Writer => ({
  call: (asks) =>
    line({
      type: "message",
      message: {
        role: "assistant",
        content: [{ type: "toolCall", id: "call-1", name, arguments: input(asks) }],
      },
    }),
  result: (text) =>
    line({
      type: "message",
      message: { role: "toolResult", toolCallId: "call-1", content: [{ type: "text", text }] },
    }),
});
const command = (asks: number) => Array.from({ length: asks }, () => ASK).join("; ");
const WRITERS: Record<string, Writer> = {
  "a crewmate's Pi session": pi("bash", (asks) => ({ command: command(asks) })),
  "a Claude transcript": {
    call: (asks) =>
      line({
        type: "assistant",
        message: {
          role: "assistant",
          content: [
            { type: "tool_use", id: "call-1", name: "Bash", input: { command: command(asks) } },
          ],
        },
      }),
    result: (text) =>
      line({
        type: "user",
        message: {
          role: "user",
          content: [{ type: "tool_result", tool_use_id: "call-1", content: text }],
        },
        toolUseResult: { stdout: text, stderr: "", interrupted: false },
      }),
  },
  "the first mate's Pi session": pi("use_integration", () => ({
    name: "Google",
    action: "read_message",
  })),
};

/** Every list of one to `most` parts that answers at least one call. */
function answers(most: number): Part[][] {
  const lists = (length: number): Part[][] =>
    length === 0
      ? [[]]
      : lists(length - 1).flatMap((head) => Object.values(PARTS).map((part) => [...head, part]));
  return Array.from({ length: most }, (_, index) => lists(index + 1))
    .flat()
    .filter((parts) => asksOf(parts) > 0);
}
const asksOf = (parts: readonly Part[]) => parts.reduce((sum, part) => sum + part.asks, 0);
const textOf = (parts: readonly Part[]) => parts.map((part) => part.text).join("\n");

/** One delete over a conversation, as a pass finds and writes its edits. */
function deleted(saved: string): { saved: string; replaced: number } {
  const bytes = Buffer.from(saved);
  let out = "";
  let from = 0;
  let replaced = 0;
  for (const edit of new JsonLineScrub(RULE, READ, LEGACY).edits(bytes, 0)) {
    out += bytes.toString("utf8", from, edit.from) + edit.text;
    from = edit.to;
    replaced += edit.replaced;
  }
  return { saved: out + bytes.toString("utf8", from), replaced };
}

describe.each(Object.entries(WRITERS))("deleting again from %s", (name, writer) => {
  // `use_integration` asks once, and its answer is that call's alone.
  const holds = (parts: readonly Part[]) =>
    name !== "the first mate's Pi session" || asksOf(parts) === 1;

  it("finds nothing after a delete, which took every word of Google's and kept the command's own lines beside fenced answers", () => {
    const cases = answers(3).filter(holds);
    expect(cases.length).toBeGreaterThan(5);
    for (const parts of cases) {
      const call = writer.call(asksOf(parts));
      const first = deleted(`${call}\n${writer.result(textOf(parts))}\n`);
      const why = JSON.stringify(textOf(parts));
      expect(first.saved, why).not.toContain("Lena");
      const after = parts.map((part) => part.after);
      if (after.every((text) => text !== undefined))
        expect(first.saved, why).toBe(`${call}\n${writer.result(after.join("\n"))}\n`);
      expect(deleted(first.saved), why).toEqual({ saved: first.saved, replaced: 0 });
    }
  });

  it("finds nothing after a delete in an answer cut at any character", () => {
    const failed: string[] = [];
    let cuts = 0;
    for (const parts of answers(2).filter(holds)) {
      const call = writer.call(asksOf(parts));
      const whole = writer.result(textOf(parts));
      for (let end = 1; end < whole.length; end += 1) {
        const first = deleted(`${call}\n${whole.slice(0, end)}\n`);
        cuts += 1;
        if (first.saved.includes("Lena") || deleted(first.saved).replaced > 0)
          failed.push(`cut at ${end} of ${whole}: ${first.saved}`);
      }
    }
    expect(cuts).toBeGreaterThan(1_000);
    // One failure is enough to read.
    expect(failed.slice(0, 1)).toEqual([]);
  });
});
