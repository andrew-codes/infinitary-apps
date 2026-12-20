import * as crypto from "node:crypto";
import * as fs from "node:fs";
import { mkdir, readFile, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import { DEMO_POSTER } from "../../../tests/e2e/demoFixtures";
import { noSurfaceProof } from "../../../tests/helpers/liveValidation";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { cardPictureUrl } from "../../shared/cardPictures";
import { liveValidationSummary } from "../../shared/liveValidationSummary";
import {
  keepValidationEvidence,
  readKeptValidationEvidence,
  verifyKeptValidationEvidence,
  verifyKeptValidationRunsSync,
} from "./validationEvidence";

// Observe real filesystem/hash work; no fabricated file contents or digest readings.
vi.mock("node:fs", async (load) => {
  const actual = await load<typeof import("node:fs")>();
  return { ...actual, readFileSync: vi.fn(actual.readFileSync) };
});
vi.mock("node:crypto", async (load) => {
  const actual = await load<typeof import("node:crypto")>();
  return { ...actual, createHash: vi.fn(actual.createHash) };
});

async function fixture() {
  const dir = scratchDir("inf-validation-proof-");
  const root = {
    taskId: "proof-task",
    worktree: join(dir, "worktree"),
    dir: join(dir, "cards"),
    evidenceDir: join(dir, "evidence"),
  };
  await Promise.all([mkdir(root.worktree), mkdir(root.evidenceDir)]);
  const head = "a".repeat(40);
  // The actual public summary, rather than an invented pass/fail log.
  const transcript = JSON.stringify(liveValidationSummary(noSurfaceProof(head), head, false));
  const source = join(root.evidenceDir, "record.json");
  await writeFile(source, transcript);
  const input = {
    kind: "run" as const,
    id: "read-summary",
    head,
    scenarioRevision: 1,
    completion: "complete" as const,
    verdict: "go" as const,
    reason: "Read the real summary interface.",
    observations: [],
    evidence: [
      {
        id: "summary",
        path: source,
        description: "The actual no-surface summary returned by the record reader.",
      },
    ],
  };
  return { root, input, transcript, source };
}

describe("INF-125 selected proof custody", () => {
  it("records a no-surface result before an evidence folder exists", async () => {
    const head = "a".repeat(40);
    const run = {
      kind: "run" as const,
      id: "no-surface",
      head,
      scenarioRevision: 1,
      completion: "complete" as const,
      verdict: "no-surface" as const,
      reason: "Only explanatory prose changed.",
      observations: [],
      evidence: [],
    };
    await expect(keepValidationEvidence(run, undefined)).resolves.toEqual(run);
  });

  it("keeps the observed bytes independently of scratch and detects changed or missing kept proof", async () => {
    const { root, input, source, transcript } = await fixture();
    const kept = await keepValidationEvidence(input, root);
    if (kept.kind !== "run") throw new Error("Expected a run");
    await rm(source);
    expect(kept.evidence[0]?.text).toBe(transcript);
    const metadata = kept.evidence.map(({ text: _text, ...item }) => item);
    expect(readKeptValidationEvidence(metadata, root.dir, root.taskId)[0]?.text).toBe(transcript);
    expect(metadata[0]).not.toHaveProperty("text");
    await expect(
      verifyKeptValidationEvidence(kept.evidence, root.dir, root.taskId),
    ).resolves.toBeUndefined();
    const file = join(root.dir, kept.evidence[0]!.file);
    expect(await readFile(file, "utf8")).toBe(transcript);
    await writeFile(file, "changed");
    await expect(
      verifyKeptValidationEvidence(kept.evidence, root.dir, root.taskId),
    ).rejects.toThrow(/byte count|changed/);
    // A missing copy names the way out, never a bare file-system error (INF-3323).
    await rm(file);
    await expect(
      verifyKeptValidationEvidence(kept.evidence, root.dir, root.taskId),
    ).rejects.toThrow("Kept validation proof is missing; record and review fresh evidence.");
  });

  it("INF-203 N3: repeated record reads load only text and leave digest verification to the gates", async () => {
    const { root, input, transcript } = await fixture();
    const kept = await keepValidationEvidence(input, root);
    if (kept.kind !== "run") throw new Error("Expected a run");
    const metadata = kept.evidence.map(({ text: _text, ...item }) => item);
    // Existing poster bytes, not a fabricated media measurement.
    const poster = DEMO_POSTER.bytes;
    if (!poster) throw new Error("The demo poster must supply its bytes.");
    const file = `${root.taskId}-${crypto.createHash("sha256").update(poster).digest("hex")}.png`;
    await writeFile(join(root.dir, file), poster);
    const media = {
      id: "poster",
      description: "The existing demo poster",
      file,
      bytes: poster.length,
      digest: file.slice(root.taskId.length + 1, -4),
      picture: cardPictureUrl(file.slice(0, -4), "png"),
    };
    const expected = await realpath(join(root.dir, metadata[0]!.file));
    const reads = vi.mocked(fs.readFileSync);
    const hashes = vi.mocked(crypto.createHash);
    reads.mockClear();
    hashes.mockClear();
    try {
      for (let index = 0; index < 3; index++) {
        const result = readKeptValidationEvidence([...metadata, media], root.dir, root.taskId);
        expect(result[0]?.text).toBe(transcript);
        expect(result[1]).toBe(media);
      }
      expect(reads.mock.calls.map(([file]) => String(file))).toEqual(Array(3).fill(expected));
      expect(hashes).not.toHaveBeenCalled();
      const readPaths = reads.mock.calls.map(([file]) => String(file));
      console.log(
        "INF-203 record presentation",
        JSON.stringify({
          textReads: readPaths.filter((file) => file === expected).length,
          mediaReads: readPaths.filter((file) => file !== expected).length,
          digestComputations: hashes.mock.calls.length,
          transcriptBytes: metadata[0]?.bytes,
        }),
      );
    } finally {
      reads.mockClear();
      hashes.mockClear();
    }
  });

  it("refuses display text that differs from kept bytes and a kept symlink outside the task", async () => {
    const { root, input, source } = await fixture();
    const kept = await keepValidationEvidence(input, root);
    if (kept.kind !== "run") throw new Error("Expected a run");
    const original = kept.evidence[0]!;
    await expect(
      verifyKeptValidationEvidence(
        [{ ...original, text: "A claim not in the observed record" }],
        root.dir,
        root.taskId,
      ),
    ).rejects.toThrow("transcript");
    const file = join(root.dir, original.file);
    await rm(file);
    await symlink(source, file);
    await expect(
      verifyKeptValidationEvidence(kept.evidence, root.dir, root.taskId),
    ).rejects.toThrow("task's folder");
  });

  it("refuses arbitrary files outside the evidence home and whole databases", async () => {
    const { root, input } = await fixture();
    const outside = join(scratchDir("inf-other-proof-"), "record.json");
    await writeFile(outside, "{}");
    await expect(
      keepValidationEvidence(
        { ...input, evidence: [{ ...input.evidence[0]!, path: outside }] },
        root,
      ),
    ).rejects.toThrow("evidence folder");
    const database = join(root.evidenceDir, "state.db");
    await writeFile(database, "not a selected transcript");
    await expect(
      keepValidationEvidence(
        { ...input, evidence: [{ ...input.evidence[0]!, path: database }] },
        root,
      ),
    ).rejects.toThrow();
  });

  it("INF-3389: refuses a note or script as a kind a run record does not keep, never as a picture", async () => {
    const { root, input } = await fixture();
    // Real files of each kind: the Careful guidance's own Markdown and this module's own script.
    const note = await readFile(
      fileURLToPath(
        new URL("../../../resources/runbooks/care/skills/careful-change/SKILL.md", import.meta.url),
      ),
      "utf8",
    );
    const script = await readFile(
      fileURLToPath(new URL("./validationEvidence.ts", import.meta.url)),
      "utf8",
    );
    const keep = async (name: string, bytes: string) => {
      const path = join(root.evidenceDir, name);
      await writeFile(path, bytes);
      const selected = {
        id: "selected",
        path,
        description: `The selected ${name}`,
      };
      return keepValidationEvidence({ ...input, evidence: [selected] }, root);
    };
    for (const [name, bytes] of [
      ["proof-completion.md", note],
      ["proof-script.ts", script],
    ] as const) {
      const refused = keep(name, bytes);
      await expect(refused).rejects.toThrow("is not a kind a run record keeps");
      await expect(refused).rejects.toThrow(".txt, .json or .log");
    }
    // The kind the refusal names keeps the same note as text.
    const kept = await keep("proof-completion.txt", note);
    if (kept.kind !== "run") throw new Error("Expected a run");
    expect(kept.evidence[0]?.text).toBe(note);
    // A file named as a picture is still checked as one.
    await expect(keep("misnamed.png", note)).rejects.toThrow(
      "is not a structurally valid PNG, JPEG or WebP",
    );
  });

  // INF-9094 part 4: oversized selected text prints its byte count beside the 1 MB limit.
  it("prints the selected text size beside the 1 MB limit for a single file and combined report", async () => {
    const { root, input } = await fixture();
    const oneOver = join(root.evidenceDir, "too-big.log");
    await writeFile(oneOver, "a".repeat(1024 * 1024 + 17));
    await expect(
      keepValidationEvidence(
        {
          ...input,
          evidence: [
            {
              id: "big",
              path: oneOver,
              description: "Oversized single transcript",
            },
          ],
        },
        root,
      ),
    ).rejects.toThrow("1,048,593 bytes, over the 1,048,576-byte (1 MB) limit");

    const halfA = join(root.evidenceDir, "part-a.log");
    const halfB = join(root.evidenceDir, "part-b.log");
    await writeFile(halfA, "a".repeat(600_000));
    await writeFile(halfB, "b".repeat(500_000));
    await expect(
      keepValidationEvidence(
        {
          ...input,
          evidence: [
            { id: "part-a", path: halfA, description: "First transcript" },
            { id: "part-b", path: halfB, description: "Second transcript" },
          ],
        },
        root,
      ),
    ).rejects.toThrow("1,100,000 bytes, over the 1,048,576-byte (1 MB) limit");
  });

  // INF-16359: a run read beside the earlier run it carries observations
  // from was refused for their sum; each kept report holds its own 1 MB.
  it("checks each kept run as its own 1 MB report, never their sum", async () => {
    const { root, input } = await fixture();
    const line = '{"turn":"turn-7","state":"answered","heard":"Show me the next important card"}\n';
    const runs = [];
    // The text the two replay runs whose review hand-off was refused kept.
    for (const [name, bytes] of [
      ["carried-turns.log", 966_861],
      ["newest-turns.log", 1_003_390],
    ] as const) {
      const path = join(root.evidenceDir, name);
      await writeFile(path, line.repeat(Math.ceil(bytes / line.length)).slice(0, bytes));
      runs.push(
        await keepValidationEvidence(
          { ...input, id: name, evidence: [{ id: name, path, description: "A turns log" }] },
          root,
        ),
      );
    }
    const kept = runs.map((run) => ({ evidence: run.kind === "run" ? run.evidence : [] }));
    expect(() => verifyKeptValidationRunsSync(kept, root.dir, root.taskId)).not.toThrow();
    expect(() =>
      verifyKeptValidationRunsSync(
        [{ evidence: kept.flatMap((run) => run.evidence) }],
        root.dir,
        root.taskId,
      ),
    ).toThrow("Kept transcripts exceed 1 MB in this report.");
  });

  // The INA-3 report: Windows PowerShell 5.1 writes UTF-16 LE or UTF-8 with a BOM, and intake must keep those bytes.
  // The custody rule: whatever bytes a report selects are kept and verified exactly, and the display text is what those bytes decode to.
  // Payloads vary the characters, since a decoder that is right for ASCII can still drop a non-ASCII or surrogate-pair unit.
  const text = "isolated build: ok\r\nguest proof: exit 0\r\n";
  const payloads: Array<[string, string]> = [
    ["ASCII", text],
    ["non-ASCII", "naïve café – 日本語 ✓\r\n"],
    ["supplementary", "step 😀 𝒳 done\r\n"],
  ];
  const encoders: Array<[string, (value: string) => Buffer]> = [
    [
      "UTF-16 LE with BOM",
      (value) => Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(value, "utf16le")]),
    ],
    [
      "UTF-16 BE with BOM",
      (value) => Buffer.concat([Buffer.from([0xfe, 0xff]), Buffer.from(value, "utf16le").swap16()]),
    ],
    [
      "UTF-8 with BOM",
      (value) => Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(value)]),
    ],
  ];
  const encodings: Array<[string, Buffer, string]> = encoders.flatMap(([name, encode]) =>
    payloads.map(([kind, value]): [string, Buffer, string] => [
      `${name} ${kind}`,
      encode(value),
      value,
    ]),
  );
  async function keep(bytes: Buffer) {
    const { root, input, source } = await fixture();
    await writeFile(source, bytes);
    const kept = await keepValidationEvidence(input, root);
    if (kept.kind !== "run") throw new Error("Expected a run");
    return { root, kept };
  }
  it.each(encodings)(
    "keeps a %s transcript byte-for-byte and verifies it in both forms",
    async (_name, bytes, payload) => {
      const { root, kept } = await keep(bytes);
      const item = kept.evidence[0]!;
      expect(item.digest).toBe(crypto.createHash("sha256").update(bytes).digest("hex"));
      expect(item.text).toBe(payload);
      expect((await readFile(join(root.dir, item.file))).equals(bytes)).toBe(true);
      await expect(
        verifyKeptValidationEvidence(kept.evidence, root.dir, root.taskId),
      ).resolves.toBeUndefined();
      const { text: _text, ...metadata } = item;
      await expect(
        verifyKeptValidationEvidence([metadata], root.dir, root.taskId),
      ).resolves.toBeUndefined();
      expect(readKeptValidationEvidence([metadata], root.dir, root.taskId)[0]?.text).toBe(payload);
    },
  );
  it("refuses a display text that differs from the kept UTF-16 bytes", async () => {
    const { root, kept } = await keep(encodings[0]![1]);
    const forged = kept.evidence.map((item) => ({
      ...item,
      text: `${text}extra`,
    }));
    await expect(verifyKeptValidationEvidence(forged, root.dir, root.taskId)).rejects.toThrow(
      "The transcript does not match the kept bytes.",
    );
  });
  it.each(encodings)(
    "holds a kept %s file to its digest in both verifier forms",
    async (_name, bytes) => {
      const { root, kept } = await keep(bytes);
      const item = kept.evidence[0]!;
      const { text: _text, ...metadata } = item;
      const file = join(root.dir, item.file);
      // Same length, still valid text: only the digest can tell it from the original.
      const changed = Buffer.from(bytes);
      changed[changed.length - 2] = changed[changed.length - 2] === 0x0a ? 0x0d : 0x0a;
      await writeFile(file, changed);
      await expect(verifyKeptValidationEvidence([item], root.dir, root.taskId)).rejects.toThrow(
        "The transcript does not match the kept bytes.",
      );
      await expect(verifyKeptValidationEvidence([metadata], root.dir, root.taskId)).rejects.toThrow(
        "Kept validation proof changed; record and review fresh evidence.",
      );
    },
  );
  it("refuses a kept UTF-16 file whose digest matches but whose code units are not text", async () => {
    const { root } = await fixture();
    const bytes = Buffer.from([0xff, 0xfe, 0x00, 0xd8, 0x41, 0x00]);
    const sha = crypto.createHash("sha256").update(bytes).digest("hex");
    const file = `${root.taskId}-${sha}.txt`;
    await mkdir(root.dir, { recursive: true });
    await writeFile(join(root.dir, file), bytes);
    const item = { id: "t", description: "t", file, bytes: bytes.length, digest: sha };
    await expect(verifyKeptValidationEvidence([item], root.dir, root.taskId)).rejects.toThrow(
      "UTF-8 text, or UTF-16 text that starts with its byte order mark",
    );
  });
  it("refuses a UTF-16 file whose code units are not valid text", async () => {
    const { root, input, source } = await fixture();
    await writeFile(source, Buffer.from([0xff, 0xfe, 0x00, 0xd8, 0x41, 0x00]));
    await expect(keepValidationEvidence(input, root)).rejects.toThrow(
      "UTF-8 text, or UTF-16 text that starts with its byte order mark",
    );
  });
  it("refuses UTF-16 without a byte order mark and says what passes", async () => {
    const { root, input, source } = await fixture();
    await writeFile(source, Buffer.from(text, "utf16le"));
    await expect(keepValidationEvidence(input, root)).rejects.toThrow(
      "Validation transcripts must be text, not binary data: keep UTF-8, or UTF-16 that starts with its byte order mark.",
    );
    await writeFile(source, Buffer.from([0xc3, 0x28]));
    await expect(keepValidationEvidence(input, root)).rejects.toThrow(
      "UTF-8 text, or UTF-16 text that starts with its byte order mark",
    );
  });
});
