import { describe, expect, it } from "vitest";
import { afterLine, type LineScan, lineScanStart, takeBytes } from "./lineScan";

/** The rule a byte at a time: a newline ends the line begun after the last one. */
function byteByByte(file: Buffer): { lines: [number, string][]; partial: string } {
  const lines: [number, string][] = [];
  let at = 0;
  let line: number[] = [];
  for (const [index, byte] of file.entries()) {
    if (byte === 0x0a) {
      lines.push([at, Buffer.from(line).toString("hex")]);
      at = index + 1;
      line = [];
    } else line.push(byte);
  }
  return { lines, partial: Buffer.from(line).toString("hex") };
}

function* files(length: number): Generator<Buffer> {
  // A newline, a plain byte and the two bytes of "é", which a cut may part.
  const alphabet = [0x0a, 0x61, 0xc3, 0xa9];
  for (let n = 0; n < alphabet.length ** length; n++) {
    yield Buffer.from(
      Array.from({ length }, (_, at) => alphabet[Math.floor(n / alphabet.length ** at) % 4] ?? 0),
    );
  }
}

describe("reading lines a piece at a time", () => {
  it("finds the same lines, places and unfinished end for every file of up to 6 bytes and every cut of it", () => {
    let checked = 0;
    for (let length = 0; length <= 6; length++) {
      for (const file of files(length)) {
        const whole = byteByByte(file);
        for (let cuts = 0; cuts < 2 ** Math.max(0, length - 1); cuts++) {
          let scan: LineScan = lineScanStart();
          const lines: [number, string][] = [];
          let from = 0;
          for (let end = 1; end <= length; end++) {
            if (end < length && !(cuts & (1 << (end - 1)))) continue;
            const taken = takeBytes(scan, file.subarray(from, end));
            for (const { at, bytes } of taken.lines) {
              lines.push([at, bytes.toString("hex")]);
              if (!file.subarray(at, at + bytes.length).equals(bytes)) throw new Error("misplaced");
            }
            scan = taken.next;
            from = end;
          }
          const found = { lines, partial: scan.partial.toString("hex") };
          // One comparison per cut, without an `expect` for each of the 150,000.
          if (JSON.stringify(found) !== JSON.stringify(whole) || scan.offset !== length)
            expect({ file: file.toString("hex"), cuts, ...found }).toEqual(whole);
          checked += 1;
        }
      }
    }
    expect(checked).toBe(1 + 4 + 16 * 2 + 64 * 4 + 256 * 8 + 1024 * 16 + 4096 * 32);
  });

  it("may stop after any line and carry on from there", () => {
    const file = Buffer.from("one\n\ntwo\nthr");
    const { lines, next } = takeBytes(lineScanStart(), file);
    expect(lines).toHaveLength(3);
    for (const [index, line] of lines.entries()) {
      const stopped = afterLine(line);
      const rest = takeBytes(stopped, file.subarray(stopped.offset));
      expect(rest).toEqual({ lines: lines.slice(index + 1), next });
    }
  });
});
