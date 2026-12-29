import { NotPlainCommand, shellCommands } from "@core/axi/commandLine";
import { expect, it } from "vitest";
import { singleCommandWords } from "./actionKinds";

/**
 * The gate passes an app command with no review (docs/action-gate.md, step 3),
 * so a line it reads as one command must be one command to the shell too. Every
 * tail of up to six of the characters that open, close or escape text, beside an
 * operator, an expansion and a line break, is read by the gate and by the
 * command tools' own POSIX reader, written apart from it.
 */
const CHARS = ["'", '"', "\\", ";", "$", " ", "a", "\n"];
const MOST = 6;

function* tails(length: number): Generator<string> {
  if (length === 0) return yield "";
  for (const rest of tails(length - 1)) for (const char of CHARS) yield char + rest;
}

function shellWords(line: string): string[][] | undefined {
  try {
    return shellCommands(line).map((one) => one.words);
  } catch (error) {
    if (error instanceof NotPlainCommand) return undefined;
    throw error;
  }
}

it("reads a line as one command only when a POSIX shell runs exactly that command", () => {
  const wrong: string[] = [];
  let passed = 0;
  for (let length = 0; length <= MOST; length++)
    for (const tail of tails(length)) {
      const line = `report ${tail}`;
      const words = singleCommandWords(line, true);
      if (!words) continue;
      passed++;
      if (JSON.stringify(shellWords(line)) !== JSON.stringify([words])) wrong.push(line);
    }
  expect(wrong.slice(0, 5)).toEqual([]);
  expect(passed).toBeGreaterThan(1_000);
});

it("reads back every text a single-quoted argument carries", () => {
  const lost: string[] = [];
  for (let length = 0; length <= 5; length++)
    for (const text of tails(length)) {
      const line = `report '${text.replaceAll("'", "'\\''")}'`;
      if (singleCommandWords(line, true)?.[1] !== text) lost.push(text);
    }
  expect(lost.slice(0, 5)).toEqual([]);
});
