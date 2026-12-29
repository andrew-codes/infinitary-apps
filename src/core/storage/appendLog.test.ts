import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { AppendLog, type LineSpot, lineAt } from "./appendLog";

/** Every line `log` reads back, with where it says each one sits. */
function scanned(log: AppendLog): { value: unknown; spot: LineSpot }[] {
  const lines: { value: unknown; spot: LineSpot }[] = [];
  log.scan(
    (value) => value,
    (value, spot) => {
      lines.push({ value, spot });
    },
  );
  return lines;
}

describe("an append-only log", () => {
  // A spot counts bytes, not characters: these lines hold characters of more than one byte.
  it("reads back every line it appended, each also by itself where it says it sits, however long", async () => {
    const log = new AppendLog(join(scratchDir("append-log-"), "calls.jsonl"));
    const values = [
      { n: 1 },
      { text: "é".repeat(1_500_000) },
      "ünïcode",
      { text: "a".repeat(3 * 1024 * 1024) },
      { n: 5 },
    ];
    const spots = (
      await Promise.all([log.appendAway(values.slice(0, 2)), log.appendAway(values.slice(2))])
    ).flat();

    expect(scanned(log)).toEqual(values.map((value, index) => ({ value, spot: spots[index] })));
    expect(log.read((value) => value)).toEqual(values);
    expect(await Promise.all(spots.map((spot) => lineAt(log.file, spot)))).toEqual(values);
  });

  it("reads a line a stop cut short as absent, and starts the next append on a line of its own", async () => {
    const file = join(scratchDir("append-log-"), "calls.jsonl");
    writeFileSync(file, `${JSON.stringify({ n: 1 })}\n{"n":`);
    const log = new AppendLog(file);
    const spots = await log.appendAway([{ n: 2 }]);

    expect(readFileSync(file, "utf8")).toBe(`{"n":1}\n{"n":\n{"n":2}\n`);
    expect(scanned(log)).toEqual([
      { value: { n: 1 }, spot: { at: 0, bytes: 7 } },
      { value: { n: 2 }, spot: spots[0] },
    ]);
    expect(await lineAt(file, spots[0] as LineSpot)).toEqual({ n: 2 });
  });

  it("reads nothing at a spot the file no longer holds whole", async () => {
    const file = join(scratchDir("append-log-"), "calls.jsonl");
    const log = new AppendLog(file);
    const spots = await log.appendAway([{ n: 1 }, { n: 2 }]);
    writeFileSync(file, `${JSON.stringify({ n: 2 })}\n`);

    expect(await lineAt(file, spots[1] as LineSpot)).toBeUndefined();
    expect(await lineAt(join(file, "..", "gone.jsonl"), spots[0] as LineSpot)).toBeUndefined();
  });

  // A home's restart parsed each placed task's whole log on its main thread
  // (the alpha.247 freeze record): the log thread reads the same lines at the
  // same spots, and hands back only what its reader keeps.
  it("reads on its own thread the lines and spots it reads on the calling one, leaving out the named keys unless a line holds the whole key", async () => {
    const file = join(scratchDir("append-log-"), "calls.jsonl");
    const answered = { callId: "a", after: 1, answer: { text: "é".repeat(40_000) } };
    const reported = {
      callId: "b",
      after: 2,
      answer: { text: "Reported." },
      report: { text: "ü" },
    };
    writeFileSync(
      file,
      `${JSON.stringify(answered)}\n\n"ünïcode"\n${JSON.stringify(reported)}\n{"callId":"cut`,
    );
    const log = new AppendLog(file);
    const first = Buffer.byteLength(JSON.stringify(answered));
    // After the first line's newline and the empty line's.
    const second = first + 2;
    const third = second + Buffer.byteLength('"ünïcode"') + 1;
    const spots = [
      { at: 0, bytes: first },
      { at: second, bytes: Buffer.byteLength('"ünïcode"') },
      { at: third, bytes: Buffer.byteLength(JSON.stringify(reported)) },
    ];

    expect(await log.outlines(["answer"], "report")).toEqual([
      { value: { callId: "a", after: 1 }, spot: spots[0] },
      { value: "ünïcode", spot: spots[1] },
      { value: reported, spot: spots[2] },
    ]);
    expect(scanned(log)).toEqual([
      { value: answered, spot: spots[0] },
      { value: "ünïcode", spot: spots[1] },
      { value: reported, spot: spots[2] },
    ]);
  });

  it("reads a missing log as empty on its own thread, and fails the read of one it cannot read", async () => {
    const dir = scratchDir("append-log-");
    expect(await new AppendLog(join(dir, "gone.jsonl")).outlines(["answer"], "report")).toEqual([]);
    // A folder where the file belongs cannot be read on macOS, Linux or Windows.
    mkdirSync(join(dir, "calls.jsonl"));
    await expect(
      new AppendLog(join(dir, "calls.jsonl")).outlines(["answer"], "report"),
    ).rejects.toMatchObject({ code: "EISDIR" });
  });
});
