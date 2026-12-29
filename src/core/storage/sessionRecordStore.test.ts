import { appendFileSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import type { SessionCopier, SessionMirrorOutcome } from "./sessionCopyThread";
import { SessionRecordStore } from "./sessionRecordStore";

const SESSION = "11111111-2222-4333-8444-555555555555";

function setup(): { transcripts: SessionRecordStore; source: string } {
  const dir = scratchDir("infinitary-session-record-");
  const clientDir = join(dir, "client", "projects", "-firstmate-home");
  mkdirSync(clientDir, { recursive: true });
  return {
    transcripts: new SessionRecordStore(join(dir, "firstmate", "claude")),
    source: join(clientDir, `${SESSION}.jsonl`),
  };
}

const line = (entry: object) => `${JSON.stringify(entry)}\n`;

describe("the Claude seat's transcript copy", () => {
  it("holds nothing, and says so, while the client has no transcript", async () => {
    const { transcripts, source } = setup();
    expect(await transcripts.mirror(SESSION, null)).toEqual({ kind: "no-source" });
    expect(await transcripts.mirror(SESSION, source)).toEqual({ kind: "no-source" });
    expect(transcripts.has(SESSION)).toBe(false);
    expect(transcripts.entries(SESSION)).toEqual([]);
  });

  it("copies the client's file byte for byte, one idle boundary's growth at a time", async () => {
    const { transcripts, source } = setup();
    writeFileSync(source, line({ type: "user", uuid: "a" }));
    expect(await transcripts.mirror(SESSION, source)).toEqual({
      kind: "copied",
      bytes: Buffer.byteLength(line({ type: "user", uuid: "a" })),
    });
    appendFileSync(
      source,
      line({ type: "assistant", uuid: "b" }) + line({ type: "queue-operation" }),
    );
    await transcripts.mirror(SESSION, source);
    // A pass with nothing new appends nothing.
    await transcripts.mirror(SESSION, source);
    expect(readFileSync(transcripts.transcriptPath(SESSION), "utf8")).toBe(
      readFileSync(source, "utf8"),
    );
    expect(transcripts.entries(SESSION)).toEqual([
      { type: "user", uuid: "a" },
      { type: "assistant", uuid: "b" },
      { type: "queue-operation" },
    ]);
    expect(transcripts.has(SESSION)).toBe(true);
  });

  it("keeps its copy when the client's file is gone, as after the client's own sweep", async () => {
    const { transcripts, source } = setup();
    writeFileSync(source, line({ type: "user", uuid: "a" }));
    await transcripts.mirror(SESSION, source);
    expect(await transcripts.mirror(SESSION, join(source, "..", "gone.jsonl"))).toEqual({
      kind: "no-source",
    });
    expect(transcripts.entries(SESSION)).toEqual([{ type: "user", uuid: "a" }]);
  });

  it("never splices in a file that no longer extends the copy", async () => {
    const { transcripts, source } = setup();
    writeFileSync(
      source,
      line({ type: "user", uuid: "a" }) + line({ type: "assistant", uuid: "b" }),
    );
    await transcripts.mirror(SESSION, source);
    writeFileSync(
      source,
      line({ type: "user", uuid: "z" }) + line({ type: "assistant", uuid: "y" }),
    );
    expect(await transcripts.mirror(SESSION, source)).toEqual({ kind: "diverged" });
    writeFileSync(source, line({ type: "user", uuid: "a" }));
    expect(await transcripts.mirror(SESSION, source)).toEqual({ kind: "diverged" });
    expect(transcripts.entries(SESSION)).toEqual([
      { type: "user", uuid: "a" },
      { type: "assistant", uuid: "b" },
    ]);
  });

  it("reads past a line the client was still writing, and completes it on the next pass", async () => {
    const { transcripts, source } = setup();
    writeFileSync(source, `${line({ type: "user", uuid: "a" })}{"type":"assis`);
    await transcripts.mirror(SESSION, source);
    expect(transcripts.entries(SESSION)).toEqual([{ type: "user", uuid: "a" }]);
    appendFileSync(source, 'tant","uuid":"b"}\n');
    await transcripts.mirror(SESSION, source);
    expect(transcripts.entries(SESSION)).toEqual([
      { type: "user", uuid: "a" },
      { type: "assistant", uuid: "b" },
    ]);
  });

  // INF-2392: the app held every session it ever read parsed in memory for
  // as long as it ran; a session that ends lets go of its entries.
  it("lets go of a session's parsed entries, and reads them again from the copy when asked", async () => {
    const { transcripts, source } = setup();
    writeFileSync(source, `${line({ type: "user", uuid: "a" })}{"type":"assis`);
    await transcripts.mirror(SESSION, source);
    const before = transcripts.index(SESSION);
    expect(before.entries).toEqual([{ type: "user", uuid: "a" }]);
    expect(transcripts.holdsParsed(SESSION)).toBe(true);
    transcripts.release(SESSION);
    expect(transcripts.holdsParsed(SESSION)).toBe(false);
    // The copy on disk stays; a later read parses it from its start, the
    // unfinished line included once the client completes it.
    appendFileSync(source, 'tant","uuid":"b"}\n');
    await transcripts.mirror(SESSION, source);
    const after = transcripts.index(SESSION);
    expect(after).not.toBe(before);
    expect(after.entries).toEqual([
      { type: "user", uuid: "a" },
      { type: "assistant", uuid: "b" },
    ]);
    expect(after.byUuid.get("b")).toEqual({ type: "assistant", uuid: "b" });
  });

  // INF-2392: the unfinished line was kept as a view of the whole read, so a
  // session's first read stayed alive for as long as its entries were held.
  // Node copies a short line into its shared allocation pool, whose block is
  // `Buffer.poolSize` bytes (64 KiB from Node 24.22, 8 KiB before), so the
  // first read is larger than that block: only a view of it holds as much.
  it("keeps only the unfinished line's own bytes between reads", async () => {
    const { transcripts, source } = setup();
    const filler = "x".repeat(Buffer.poolSize);
    const written = `${line({ type: "user", uuid: "a", filler })}{"type":"assis`;
    writeFileSync(source, written);
    await transcripts.mirror(SESSION, source);
    const { scan } = transcripts.index(SESSION) as unknown as { scan: { partial: Buffer } };
    expect(scan.partial.toString("utf8")).toBe('{"type":"assis');
    expect(scan.partial.buffer.byteLength).toBeLessThan(Buffer.byteLength(written));
  });

  // INF-2408 (the captain: "File a fix for later"): the seat reads what its
  // copy gained during a turn without holding the main thread, so the turn's
  // close has nothing left to parse. The copy it leaves must be the one a
  // plain read builds.
  describe("read ahead of the turn's close", () => {
    const turnLines = (from: number, count: number) =>
      Array.from({ length: count }, (_, at) =>
        line({
          type: (from + at) % 2 === 0 ? "user" : "assistant",
          uuid: `u${from + at}`,
          parentUuid: from + at === 0 ? null : `u${from + at - 1}`,
          message: { role: "user", content: `piece ${from + at} — résumé` },
        }),
      ).join("");
    const turn = () => new Promise<void>((resolve) => setImmediate(resolve));

    it("leaves the copy a plain read of the file would build, one line per turn of the event loop", async () => {
      const { transcripts, source } = setup();
      writeFileSync(source, turnLines(0, 3));
      await transcripts.mirror(SESSION, source);
      // The copy as the seat holds it; watching it reads nothing of the file.
      const held = transcripts.index(SESSION);
      appendFileSync(source, turnLines(3, 5));
      await transcripts.mirror(SESSION, source);
      const reading = transcripts.catchUp(SESSION);
      let entriesWhenOtherWorkRan = -1;
      const watch = async () => {
        // The bytes are read off the main thread first; then each line takes a turn.
        while (held.entries.length === 3) await turn();
        entriesWhenOtherWorkRan = held.entries.length;
      };
      await Promise.all([reading, watch()]);
      expect(entriesWhenOtherWorkRan).toBeGreaterThan(3);
      expect(entriesWhenOtherWorkRan).toBeLessThan(8);
      const plain = new SessionRecordStore(dirname(transcripts.transcriptPath(SESSION)));
      expect(transcripts.index(SESSION)).toBe(held);
      expect(held.entries).toEqual(plain.index(SESSION).entries);
      expect([...held.byUuid.keys()]).toEqual([...plain.index(SESSION).byUuid.keys()]);
    });

    it("carries on from a plain read that came mid-way, with no line twice or missing", async () => {
      const { transcripts, source } = setup();
      writeFileSync(source, turnLines(0, 2));
      await transcripts.mirror(SESSION, source);
      const held = transcripts.index(SESSION);
      appendFileSync(source, turnLines(2, 6));
      await transcripts.mirror(SESSION, source);
      const reading = transcripts.catchUp(SESSION);
      while (held.entries.length === 2) await turn();
      expect(held.entries.length).toBeLessThan(8);
      // The turn's close comes while the read-ahead is mid-way, after one more
      // line, reads the rest itself, and the read-ahead stops.
      appendFileSync(source, turnLines(8, 1));
      await transcripts.mirror(SESSION, source);
      const closing = transcripts.index(SESSION).entries.map((entry) => entry.uuid);
      await reading;
      const expected = Array.from({ length: 9 }, (_, at) => `u${at}`);
      expect(closing).toEqual(expected);
      expect(transcripts.index(SESSION).entries.map((entry) => entry.uuid)).toEqual(expected);
    });

    it("reads once when a second read-ahead starts, and the second covers what came after", async () => {
      const { transcripts, source } = setup();
      // The copy as the seat holds it; watching it reads nothing of the file.
      const held = transcripts.index(SESSION);
      writeFileSync(source, turnLines(0, 4));
      await transcripts.mirror(SESSION, source);
      // The seat opens: one read-ahead; a turn starts soon after with lines the client added.
      const opening = transcripts.catchUp(SESSION);
      await turn();
      appendFileSync(source, turnLines(4, 3));
      await transcripts.mirror(SESSION, source);
      const turnStart = transcripts.catchUp(SESSION);
      await Promise.all([opening, turnStart]);
      expect(held.entries.map((entry) => entry.uuid)).toEqual(
        Array.from({ length: 7 }, (_, at) => `u${at}`),
      );
    });

    it("leaves a copy let go of mid-read let go of, as a session that ended asks", async () => {
      const { transcripts, source } = setup();
      writeFileSync(source, turnLines(0, 6));
      await transcripts.mirror(SESSION, source);
      const reading = transcripts.catchUp(SESSION);
      const waiting = transcripts.catchUp(SESSION);
      await turn();
      await turn();
      transcripts.release(SESSION);
      await Promise.all([reading, waiting]);
      expect(transcripts.holdsParsed(SESSION)).toBe(false);
    });

    it("waits for the end of a line the client was still writing, keeping only its own bytes", async () => {
      const { transcripts, source } = setup();
      // The first read is sized past Node's pool block, as in "keeps only the
      // unfinished line's own bytes between reads" above.
      const filler = "x".repeat(Buffer.poolSize);
      const written = `${line({ type: "user", uuid: "u0", filler })}{"type":"assis`;
      writeFileSync(source, written);
      await transcripts.mirror(SESSION, source);
      await transcripts.catchUp(SESSION);
      const held = transcripts.index(SESSION);
      expect(held.entries.map((entry) => entry.uuid)).toEqual(["u0"]);
      // INF-2392: the unfinished line is its own copy, not a view of the whole read.
      const { partial } = (held as unknown as { scan: { partial: Buffer } }).scan;
      expect(partial.toString("utf8")).toBe('{"type":"assis');
      expect(partial.buffer.byteLength).toBeLessThan(Buffer.byteLength(written));
      appendFileSync(source, `tant","uuid":"u1"}\n${turnLines(2, 1)}`);
      await transcripts.mirror(SESSION, source);
      await transcripts.catchUp(SESSION);
      expect(transcripts.index(SESSION).entries.map((entry) => entry.uuid)).toEqual([
        "u0",
        "u1",
        "u2",
      ]);
    });
  });

  // Issue 2261: a turn's close could read the copy as one string, and past the
  // longest a string may be the turn stayed open; every entry was held whole.
  describe("a copy longer than one read", () => {
    /** Past two 4 MB reads, in lines whose two-byte letters fall across where a read ends. */
    const long = (count: number) =>
      Array.from({ length: count }, (_, at) => ({
        type: at % 2 === 0 ? "user" : "assistant",
        uuid: `u${at}`,
        parentUuid: at === 0 ? null : `u${at - 1}`,
        message: { role: "user", content: `${at} ${"é".repeat(350_001)}` },
      }));

    for (const how of ["index", "catchUp"] as const) {
      it(`reads every line once and whole, and holds none of its words (${how})`, async () => {
        const { transcripts, source } = setup();
        const written = long(14);
        writeFileSync(source, `${written.map(line).join("")}{"type":"assis`);
        await transcripts.mirror(SESSION, source);
        const reads = vi.spyOn(Buffer, "alloc");
        if (how === "catchUp") await transcripts.catchUp(SESSION);
        const held = transcripts.index(SESSION);
        const sizes = reads.mock.calls.map(([size]) => size);
        reads.mockRestore();
        // No read takes the file whole, however long it is.
        expect(Math.max(...sizes)).toBe(4 * 1024 * 1024);
        expect(held.entries).toEqual(
          written.map(({ type, uuid, parentUuid }) => ({ type, uuid, parentUuid })),
        );
        expect(held.entries.map((entry) => transcripts.json(entry))).toEqual(
          written.map((entry) => JSON.stringify(entry)),
        );
        // The unfinished line, begun in the last read, is found where it is once it ends.
        appendFileSync(source, 'tant","uuid":"last","message":"résumé"}\n');
        await transcripts.mirror(SESSION, source);
        const last = transcripts.index(SESSION).byUuid.get("last");
        expect(last && transcripts.json(last)).toBe(
          '{"type":"assistant","uuid":"last","message":"résumé"}',
        );
      });
    }
  });

  it("holds what finds a folded steer and a model swap, without their words", async () => {
    const { transcripts, source } = setup();
    const swap = { type: "system", subtype: "model_refusal_fallback", originalModel: "m" };
    writeFileSync(
      source,
      line({
        type: "attachment",
        uuid: "s",
        attachment: { type: "queued_command", source_uuid: "sent", prompt: "words" },
      }) + line({ ...swap, content: "words" }),
    );
    await transcripts.mirror(SESSION, source);
    expect(transcripts.index(SESSION).entries).toEqual([
      { type: "attachment", uuid: "s", attachment: { source_uuid: "sent" } },
      swap,
    ]);
  });

  it("refuses an entry's words when the file holds another line there", async () => {
    const { transcripts, source } = setup();
    writeFileSync(source, line({ type: "user", uuid: "a" }));
    await transcripts.mirror(SESSION, source);
    const [entry] = transcripts.index(SESSION).entries;
    writeFileSync(transcripts.transcriptPath(SESSION), line({ type: "user", uuid: "b" }));
    expect(() => entry && transcripts.json(entry)).toThrow("no longer holds an entry");
  });

  it("stamps the sidecar beside the copy, oldest first", async () => {
    const { transcripts } = setup();
    await transcripts.stamp(SESSION, {
      kind: "contract",
      at: 1,
      version: "4.13",
      prompt_sha: "p",
      tools_sha: "t",
    });
    await transcripts.stamp(SESSION, { kind: "served", at: 2, prompt: null, steers: [] });
    expect(transcripts.sidecarPath(SESSION)).toBe(
      transcripts.transcriptPath(SESSION).replace(/\.jsonl$/, ".served.jsonl"),
    );
    expect(transcripts.sidecar(SESSION).map((record) => record.kind)).toEqual([
      "contract",
      "served",
    ]);
  });

  it("refuses anything but a session id as a file name", () => {
    const { transcripts } = setup();
    expect(() => transcripts.transcriptPath("../escape")).toThrow("Not a session id");
  });

  // INF-14726: a pass runs on the copy thread while the client keeps
  // writing, and the turn's close, its clock and its follower each ask for
  // one; the copy stays the client's file byte for byte.
  describe("passes asked while others run", () => {
    it("keeps the copy byte for byte through a burst of asks while the client writes", async () => {
      const { transcripts, source } = setup();
      writeFileSync(source, "");
      const asked: { size: number; answer: Promise<SessionMirrorOutcome> }[] = [];
      for (let n = 0; n < 40; n++) {
        appendFileSync(source, line({ type: n % 2 ? "assistant" : "user", uuid: `burst-${n}` }));
        asked.push({ size: statSync(source).size, answer: transcripts.mirror(SESSION, source) });
        if (n % 7 === 0) await new Promise<void>((resolve) => setImmediate(resolve));
      }
      for (const { size, answer } of asked) {
        const outcome = await answer;
        expect(outcome.kind).toBe("copied");
        expect(outcome.kind === "copied" && outcome.bytes).toBeGreaterThanOrEqual(size);
      }
      expect(readFileSync(transcripts.transcriptPath(SESSION))).toEqual(readFileSync(source));
    });

    it("brings the copy up at once when the caller waits, with another pass of the copy asked", async () => {
      const { transcripts, source } = setup();
      writeFileSync(source, line({ type: "user", uuid: "a" }));
      const asked = transcripts.mirror(SESSION, source);
      appendFileSync(source, line({ type: "assistant", uuid: "b" }));
      expect(transcripts.mirrorNow(SESSION, source)).toEqual({
        kind: "copied",
        bytes: statSync(source).size,
      });
      expect(transcripts.entries(SESSION)).toEqual([
        { type: "user", uuid: "a" },
        { type: "assistant", uuid: "b" },
      ]);
      // The pass asked first finds the copy whole and adds nothing.
      expect(await asked).toEqual({ kind: "copied", bytes: statSync(source).size });
      expect(readFileSync(transcripts.transcriptPath(SESSION))).toEqual(readFileSync(source));
    });

    it("resolves flushed only once every pass asked has landed", async () => {
      const { transcripts, source } = setup();
      writeFileSync(source, line({ type: "user", uuid: "a" }));
      void transcripts.mirror(SESSION, source);
      appendFileSync(source, line({ type: "assistant", uuid: "b" }));
      void transcripts.mirror(SESSION, source);
      await transcripts.flushed();
      expect(readFileSync(transcripts.transcriptPath(SESSION))).toEqual(readFileSync(source));
      appendFileSync(source, line({ type: "user", uuid: "c" }));
      void transcripts.mirror(SESSION, source);
      await transcripts.flushed();
      expect(readFileSync(transcripts.transcriptPath(SESSION))).toEqual(readFileSync(source));
    });

    /**
     * The rule, as a bounded check over every order of up to `BOUND` steps,
     * each an ask or the running pass finishing: however many passes are
     * asked of one copy at once, one runs at a time, each ask is answered
     * by a pass that started after it, and every ask is answered once the
     * passes finish.
     */
    it("runs one pass at a time, answering each ask with a pass that started after it", async () => {
      const BOUND = 7;
      type Step = "ask" | "finish";
      function* orders(prefix: Step[] = []): Generator<Step[]> {
        yield prefix;
        if (prefix.length === BOUND) return;
        for (const step of ["ask", "finish"] as const) yield* orders([...prefix, step]);
      }
      const settle = () => new Promise<void>((resolve) => setImmediate(resolve));
      let checked = 0;
      for (const order of orders()) {
        let step = 0;
        let mostAtOnce = 0;
        const running: { startedAt: number; finish: () => void }[] = [];
        const copier: SessionCopier = {
          pass: () =>
            new Promise((resolve) => {
              const startedAt = step;
              running.push({
                startedAt,
                finish: () => resolve({ kind: "copied", bytes: startedAt }),
              });
              mostAtOnce = Math.max(mostAtOnce, running.length);
            }),
          passWaiting: () => {
            throw new Error("not asked here");
          },
        };
        const transcripts = new SessionRecordStore(scratchDir("infinitary-copy-queue-"), copier);
        const asks: { at: number; answer: SessionMirrorOutcome | undefined }[] = [];
        for (const next of order) {
          step += 1;
          if (next === "ask") {
            const ask: (typeof asks)[number] = { at: step, answer: undefined };
            asks.push(ask);
            void transcripts.mirror(SESSION, "/client/transcript.jsonl").then((outcome) => {
              ask.answer = outcome;
            });
          } else running.shift()?.finish();
          await settle();
        }
        while (running.length) {
          step += 1;
          running.shift()?.finish();
          await settle();
        }
        const named = order.join(" > ") || "(none)";
        expect(mostAtOnce, named).toBeLessThanOrEqual(1);
        for (const ask of asks) {
          expect(ask.answer, `ask at step ${ask.at} of ${named}`).toBeDefined();
          const startedAt = ask.answer?.kind === "copied" ? ask.answer.bytes : -1;
          expect(startedAt, `ask at step ${ask.at} of ${named}`).toBeGreaterThanOrEqual(ask.at);
        }
        checked += 1;
      }
      expect(checked).toBe(2 ** (BOUND + 1) - 1);
    });
  });
});
