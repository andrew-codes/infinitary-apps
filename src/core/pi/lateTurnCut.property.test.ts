import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { type AgentSession, SessionManager } from "@earendil-works/pi-coding-agent";
import { fencedAnswer, fencedSpans } from "@shared/outsideData";
import {
  frameServedInput,
  parseServedInput,
  type ServedSegmentInput,
  servedTextBlocks,
  typedWords,
  userTextOf,
} from "@shared/servedFrame";
import { expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { cutCopyOf } from "../claude/claudeCutCopy";
import { cutPiConversation, undoPiCut } from "./piLateTurnCut";

// The rules of the late turn's cut, as its approved plan (INF-18587) writes them:
// 1. Every kept part is byte for byte the same.
// 2. Every command keeps its answer or a note in its place.
// 3. The original conversation never changes.
// 4. A passage of outside words goes whole, never cut in its middle.
// Each case builds one conversation of the shapes a first mate's really has,
// writes it as the Claude client's transcript and as a Pi session, cuts both
// with the code that ships, and reads each back beside what was written. What
// must be kept is worked out here from the case itself: the last three turns,
// the captain's and the first mate's words, crew reports and answers to 2,000
// characters. The captain's pick after the first live check (INF-18652): "Keep
// crew reports whole, improve the notes": a note names the tasks its text named.
// Their words after the third: "look at the real losses to see how we can improve
// the breadcrumbs to cover them": it names every one, and saved knowledge entries.

const CASES = 150;
const SEED = 0x18652;

const LIST = Array.from({ length: 217 }, (_, n) => `SHOP-${n + 1}`);
/** An answer of 2,051 characters that a note naming all of it would not shorten. */
const ALL_KEYS = Array.from({ length: 240 }, (_, n) => `SHOP-${n + 1}`).join("\n");
/**
 * Saved knowledge entries as `knowledge/render.ts` writes them, plain and as a
 * command's answer escapes them, each with what a note says of it.
 */
const ENTRIES = [
  {
    text: '- c-1a2b3c concept "Release habits" r1 [you]; 0 findings\n',
    named: 'c-1a2b3c "Release habits"',
  },
  {
    text: 'none cited\\n\\nc-4g5h6i concept \\"Night shift\\" [you], revision 2 (edit) by you',
    named: 'c-4g5h6i "Night shift"',
  },
  {
    text: 'read together with:\\n- c-7d8e9f \\"The \\"shop\\" windows\\": both, \\"weekly\\"',
    named: 'c-7d8e9f "The "shop" windows"',
  },
  { text: '- c-5e6f7g concept "Nails of 5" and up" r1 [you]; 0 findings\n', named: "c-5e6f7g" },
  {
    text: 'f-9z8y7x finding r2 [you] (observed; checked by reading "the log") about "Tea": "green"\n',
    named: 'f-9z8y7x "Tea"',
  },
  {
    text: '\\nf-2b3c4d finding [you], revision 3 (edit) by you: "clearer words", observed\\n',
    named: "f-2b3c4d",
  },
  // An older app's list of quoted lines, each ending with a title; the first title's quotes do not pair up.
  {
    text: 'findings[3]: "f-3h4j5k finding r1 [you] (observed; not yet checked) about \\"Tins of 5\\" and up","f-6m7n8p finding r1 [you] (observed; not yet checked) about \\"Tea and \\"cake\\" days\\"","f-8q9r2s finding r1 [you] (observed; not yet checked) about \\"Window \\"dressing\\"\\""\n',
    named: 'f-3h4j5k, f-6m7n8p "Tea and "cake" days", f-8q9r2s "Window "dressing""',
  },
];
/** The key-shaped words a case writes; a passage cut short can end in part of one. */
const KEY = /^(INF|SHOP|UTC)-\d+$/;

function random(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

type Call = {
  id: string;
  name: string;
  input: Record<string, unknown>;
  answer: string;
  image: boolean;
};
type Turn = {
  segments: ServedSegmentInput[];
  calls: Call[];
  steer?: { after: number; segments: ServedSegmentInput[] };
  said: string;
};

const WORDS = [
  "the crew",
  "INF-204",
  "(SHOP-7)",
  "SHOP-30-plan",
  "UTC-08",
  "merged at 9:05",
  'a "quoted" line\n',
  "naïve ⟶ 船",
  "\\n literal",
  '"sessionId"',
  "🙂 ok",
  "an f-string here",
  "moved:\\nINF-311",
  ...ENTRIES.map(({ text }) => text),
];

function world(next: () => number) {
  const pick = <T>(items: readonly T[]): T => items[Math.floor(next() * items.length)] as T;
  const words = (chars: number) => {
    let text = "";
    // A list as long as the one a real note once cut short at 64.
    if (chars > 5_000 && next() < 0.2) text = `${LIST.join(", ")}\n`;
    while (text.length < chars) {
      const word = pick(WORDS);
      // Only a whole entry says what a note must name.
      const cut = ENTRIES.some((entry) => entry.text === word) && text.length + word.length > chars;
      text += cut ? ".".repeat(chars - text.length) : `${word} `;
    }
    return text.slice(0, chars).replace(/[\ud800-\udbff]$/, "x");
  };
  const fence = () => ({
    label: pick(["google-data", "github"]),
    value: Array.from({ length: 16 }, () => pick([..."0123456789abcdef"])).join(""),
    at: Date.UTC(2026, 11, 1 + Math.floor(next() * 20)),
  });
  let ids = 0;
  const segments = (): ServedSegmentInput[] => [
    ...(next() < 0.8
      ? [
          {
            kind: "context" as const,
            body: `[fm-op] context (not the user)\n${words(pick([20, 500, 12_000, 90_000]))}`,
          },
        ]
      : []),
    ...Array.from({ length: Math.floor(next() * 3) }, () => {
      const lead = `[fm-op] crewmate 7 on task ${pick(["1a2b3c4d", "INF-77"])} reported: `;
      const plain = words(
        pick([0, 100, 399 - lead.length, 400 - lead.length, 401 - lead.length, 5_000]),
      );
      const body =
        next() < 0.4
          ? `${lead}${plain.slice(0, pick([0, 90, 300]))}\n${fencedAnswer(words(pick([10, 600])), fence())}\n${plain}`
          : lead + plain;
      return {
        kind: "wake" as const,
        origin: pick(["crewmate-report", "crewmate-report", "scheduled", "agent"] as const),
        body,
      };
    }),
    ...(next() < 0.6
      ? [
          {
            kind: "user" as const,
            origin: "captain" as const,
            body: `[user]\n${typedWords(words(pick([3, 700, 6_000])))}`,
          },
        ]
      : []),
  ];
  const input = (): ServedSegmentInput[] => {
    const made = segments();
    return made.length > 0 ? made : [{ kind: "wake", origin: "scheduled", body: "[fm-op] tick" }];
  };
  const turns = Array.from({ length: 1 + Math.floor(next() * 8) }, (): Turn => {
    const calls = Array.from({ length: Math.floor(next() * 4) }, (): Call => {
      const length = pick([1, 1_999, 2_000, 2_001, 9_000, 60_000]);
      return {
        id: `toolu_${++ids}`,
        name: pick(["app_command", "tasks"]),
        input: { command: `${pick(["tasks list", "card emit"])} --text '${words(40)}'` },
        answer:
          next() < 0.05
            ? ALL_KEYS
            : next() < 0.3
              ? fencedAnswer(words(length), fence())
              : words(length),
        image: next() < 0.1,
      };
    });
    return {
      segments: input(),
      calls,
      ...(calls.length > 0 && next() < 0.3
        ? { steer: { after: Math.floor(next() * calls.length), segments: input() } }
        : {}),
      said: words(pick([5, 3_000])),
    };
  });
  return { turns, summarized: next() < 0.5, preserved: next() < 0.5, pick, words };
}

type World = ReturnType<typeof world>;
const IMAGE = { type: "image", data: "aWNvbg==", mimeType: "image/png" };
const FROM = "0b8f7c52-1111-4222-8333-444455556666";
const TO = "9d0e1f2a-7777-4888-9999-aaaabbbbcccc";

/** What the model read: one row per input and per answer, in order. */
type Row =
  | { kind: "input"; text: string }
  | { kind: "answer"; id: string; text: string; image: boolean }
  | { kind: "other"; value: unknown };

/** The rows of a case, each with whether it is older than the last three turns. */
function written(w: World): { row: Row; old: boolean }[] {
  return w.turns.flatMap((turn, index) => {
    const old = index < w.turns.length - 3;
    const row = (value: Row) => ({ row: value, old });
    const input = (segments: ServedSegmentInput[]) =>
      row({ kind: "input", text: userTextOf(frameServedInput(segments).text) });
    return [
      input(turn.segments),
      ...turn.calls.flatMap((call, at) => [
        row({ kind: "other", value: [call.id, call.name, call.input] }),
        row({ kind: "answer", id: call.id, text: call.answer, image: call.image }),
        ...(turn.steer?.after === at ? [input(turn.steer.segments)] : []),
      ]),
      row({ kind: "other", value: turn.said }),
    ];
  });
}

/** The sentences naming a text's tasks and saved knowledge, none from inside outside words. */
function naming(text: string): string {
  let own = text;
  for (const { start, end } of fencedSpans(text).reverse())
    own = `${own.slice(0, start)}\n${own.slice(end)}`;
  const words = own.replaceAll("\\n", "\n").split(/[^A-Za-z0-9-]+/);
  const shaped = new Set(words.filter((word) => KEY.test(word)));
  const keys = [...shaped].filter((word) => !word.startsWith("UTC"));
  const saved = ENTRIES.filter(({ text: entry }) => own.includes(entry))
    .sort((a, b) => own.indexOf(a.text) - own.indexOf(b.text))
    .map((entry) => entry.named);
  return [
    ...(keys.length > 0 ? [` It named ${keys.join(", ")}.`] : []),
    ...(saved.length > 0 ? [` It named saved knowledge ${saved.join(", ")}.`] : []),
  ].join("");
}

const stateNote = (body: string) =>
  `[fm-op] The app left out this earlier copy of its state after a quiet spell; you read it then.${naming(body)} The newest complete state later in this conversation stands in its place.`;

/** The one rule a row read back breaks, or undefined. `cut` is whether the conversation was cut at all. */
function broken(was: Row, old: boolean, is: Row | undefined, cut: boolean): string | undefined {
  if (!is || is.kind !== was.kind) return `2: a ${was.kind} is gone`;
  if (was.kind === "other" || is.kind === "other")
    return JSON.stringify(is) === JSON.stringify(was) ? undefined : "1: words or a call changed";
  if (was.kind === "answer" && is.kind === "answer") {
    if (is.id !== was.id) return "2: an answer belongs to another call";
    if (is.image !== was.image) return "1: a picture is gone";
    if (!cut || !old || was.text.length <= 2_000)
      return is.text === was.text ? undefined : "1: a kept answer changed";
    if (is.text === was.text)
      return naming(was.text).length + 700 > was.text.length ? undefined : "a long answer stays";
    if (is.text.length >= was.text.length) return "a note is no shorter than its answer";
    if (
      is.text.length > 700 + naming(was.text).length ||
      !is.text.includes("read its whole answer")
    )
      return "2: a long answer has no note";
    if (!/^\[You ran `(tasks( list)?|card emit)` at /.test(is.text))
      return "2: a note does not name its command";
    if (!is.text.includes(`in that turn.${naming(was.text)} The app`))
      return "a note does not name its answer's tasks";
    return fencedSpans(is.text).length === 0 ? undefined : "4: outside words stay in a note";
  }
  const before = parseServedInput(was.text) ?? [];
  const after = parseServedInput(is.text) ?? [];
  if (after.length !== before.length) return "1: an input lost a segment";
  for (const [index, segment] of before.entries()) {
    const now = after[index]?.body ?? "";
    if (now === segment.body) {
      if (!cut || !old) continue;
      if (segment.kind === "context" && segment.body.length > stateNote(segment.body).length)
        return "an older state stays";
      continue;
    }
    if (!cut || !old) return "1: a kept input changed";
    if (segment.kind !== "context") return "1: a message that stays whole changed";
    if (now !== stateNote(segment.body)) return "an older state became something else";
  }
  return undefined;
}

/** What the plan takes off, less one state sent again: the most a cut can save. */
function removable(rows: { row: Row; old: boolean }[]): number {
  let state = 0;
  let removed = 0;
  for (const { row, old } of rows) {
    if (!old) continue;
    if (row.kind === "answer" && row.text.length > 2_000) removed += row.text.length;
    if (row.kind !== "input") continue;
    for (const segment of parseServedInput(row.text) ?? []) {
      const long = segment.body.length;
      if (segment.kind !== "context") continue;
      state = Math.max(state, long);
      removed += long;
    }
  }
  return (removed - state) / 2.4;
}

/** Notes take some of it back, so a cut near 25,000 tokens may go either way. */
const NOTES_TOKENS = 5_000;

function checkCase(run: number, backend: string, w: World, read: Row[], cut: boolean): void {
  const rows = written(w);
  const label = `case ${run} on ${backend}`;
  const most = removable(rows);
  if (most < 25_000) expect(cut, `${label}: too little to cut`).toBe(false);
  if (most > 25_000 + NOTES_TOKENS) expect(cut, `${label}: worth a cut`).toBe(true);
  expect(read, label).toHaveLength(rows.length);
  for (const [index, { row, old }] of rows.entries())
    expect(broken(row, old, read[index], cut), `${label}, row ${index}`).toBeUndefined();
}

/** The case as the client writes it, at the shapes its transcripts hold. */
function claudeTranscript(w: World): { lines: string[]; from: number } {
  const lines: string[] = [];
  let parent: string | null = null;
  let uuids = 0;
  let clock = Date.UTC(2026, 11, 20, 8);
  const uuid = () => `00000000-0000-4000-8000-${String(++uuids).padStart(12, "0")}`;
  const add = (entry: Record<string, unknown>) => {
    const id = uuid();
    clock += 1_000;
    lines.push(
      JSON.stringify({
        parentUuid: parent,
        isSidechain: false,
        ...entry,
        uuid: id,
        timestamp: new Date(clock).toISOString(),
        sessionId: FROM,
        version: "2.1.356",
      }),
    );
    parent = id;
    return id;
  };
  const blocks = (segments: ServedSegmentInput[]) => {
    const texts = servedTextBlocks(frameServedInput(segments).text);
    return texts.length === 1 ? texts[0] : texts.map((text) => ({ type: "text", text }));
  };
  if (w.summarized) {
    add({
      type: "user",
      message: { role: "user", content: `before the summary ${w.words(4_000)}` },
    });
    const kept = add({
      type: "assistant",
      message: { role: "assistant", content: [{ type: "text", text: "kept as it was" }] },
    });
    add({
      type: "system",
      subtype: "compact_boundary",
      compactMetadata: {
        trigger: "auto",
        ...(w.preserved ? { preservedMessages: { uuids: [kept], allUuids: [kept] } } : {}),
      },
    });
    add({
      type: "user",
      isCompactSummary: true,
      message: { role: "user", content: `This session is being continued. ${w.words(9_000)}` },
    });
  }
  const from = lines.length;
  for (const turn of w.turns) {
    const content = blocks(turn.segments);
    lines.push(
      JSON.stringify({ type: "queue-operation", operation: "enqueue", content, sessionId: FROM }),
    );
    add({ type: "user", message: { role: "user", content } });
    for (const [at, call] of turn.calls.entries()) {
      add({
        type: "assistant",
        message: {
          role: "assistant",
          content: [
            { type: "thinking", thinking: "", signature: "c2lnbmVk" },
            {
              type: "tool_use",
              id: call.id,
              name: `mcp__infinitary__${call.name}`,
              input: call.input,
            },
          ],
        },
      });
      const answer = [
        { type: "text", text: call.answer },
        ...(call.image ? [{ type: "image", source: { type: "base64", data: IMAGE.data } }] : []),
      ];
      add({
        type: "user",
        message: {
          role: "user",
          content: [
            {
              type: "tool_result",
              tool_use_id: call.id,
              content: call.image || call.answer.length % 2 ? answer : call.answer,
            },
          ],
        },
        toolUseResult: call.answer.length % 3 ? answer : call.answer,
      });
      if (turn.steer?.after === at) {
        const prompt = blocks(turn.steer.segments);
        add({
          type: "attachment",
          attachment: { type: "queued_command", prompt, commandMode: "prompt" },
          rendered: `<steer>\n${userTextOf(prompt)}\n</steer>`,
        });
      }
    }
    add({
      type: "assistant",
      message: { role: "assistant", content: [{ type: "text", text: turn.said }] },
    });
  }
  return { lines, from };
}

type Line = Record<string, unknown> & {
  type: string;
  attachment?: { prompt: unknown };
  rendered?: string;
  message?: { content: unknown };
};

function claudeRows(lines: Line[]): Row[] {
  return lines.flatMap((line): Row[] => {
    if (line.type === "attachment") {
      const text = userTextOf(line.attachment?.prompt);
      // The client sends a steer again from the words it kept beside the prompt.
      expect(line.rendered).toBe(`<steer>\n${text}\n</steer>`);
      return [{ kind: "input", text }];
    }
    const content = line.message?.content;
    if (line.type === "user") {
      const result = (Array.isArray(content) ? content[0] : undefined) as
        | { type: string; tool_use_id: string; content: unknown }
        | undefined;
      if (result?.type !== "tool_result") return [{ kind: "input", text: userTextOf(content) }];
      const parts = result.content;
      // The client's own copy of the answer never holds more than the message does.
      expect(userTextOf(line.toolUseResult)).toBe(userTextOf(parts));
      return [
        {
          kind: "answer",
          id: result.tool_use_id,
          text: userTextOf(parts),
          image: Array.isArray(parts) && parts.some((part) => part.type === "image"),
        },
      ];
    }
    return ((content ?? []) as Record<string, unknown>[]).flatMap((part): Row[] => {
      if (part.type === "text") return [{ kind: "other", value: part.text }];
      if (part.type !== "tool_use") return [];
      const name = String(part.name).replace("mcp__infinitary__", "");
      return [{ kind: "other", value: [part.id, name, part.input] }];
    });
  });
}

it(`keeps the late turn's cut to its rules over ${CASES} Claude conversations`, () => {
  const next = random(SEED);
  let cuts = 0;
  for (let run = 0; run < CASES; run++) {
    const w = world(next);
    const { lines, from } = claudeTranscript(w);
    const original = `${lines.join("\n")}\n`;
    const bytes = Buffer.from(original);
    const copy = cutCopyOf(bytes, FROM, TO);
    // Rule 3; the file itself is hashed in `claudeLateTurnCut.integration.test.ts`.
    expect(bytes.toString("utf8"), `case ${run}: the original`).toBe(original);
    const parse = (all: string[]) => all.map((line) => JSON.parse(line) as Line);
    if (!copy) {
      const read = parse(lines.slice(from)).filter((line) => line.type !== "queue-operation");
      checkCase(run, "Claude", w, claudeRows(read), false);
      continue;
    }
    cuts++;
    const after = copy.text.trimEnd().split("\n");
    expect(copy.lines).toBe(after.length);
    // From the last summary on, with the lines it still points at; a line the
    // cut left alone is the original's bytes but for the session's own id.
    const head = w.summarized ? lines.slice(w.preserved ? 1 : 2, from) : [];
    if (w.summarized && !w.preserved) expect(after[0]).toContain("compact_boundary");
    const kept = [...head, ...lines.slice(from)].filter(
      (line) => !line.includes("queue-operation"),
    );
    expect(after, `case ${run}`).toHaveLength(kept.length);
    const read = parse(after);
    const rows = claudeRows(read.slice(head.length));
    checkCase(run, "Claude", w, rows, true);
    const originals = parse(kept);
    for (const [index, line] of after.entries()) {
      const was = kept[index] as string;
      expect(read[index]?.sessionId).toBe(TO);
      expect(read[index]?.uuid).toBe(originals[index]?.uuid);
      expect(read[index]?.parentUuid).toBe(originals[index]?.parentUuid);
      const same =
        JSON.stringify(read[index]?.message) === JSON.stringify(originals[index]?.message);
      if (same && read[index]?.type !== "attachment")
        expect(line).toBe(was.replace(`"sessionId":"${FROM}"`, `"sessionId":"${TO}"`));
    }
  }
  // The cases reach both sides.
  expect(cuts).toBeGreaterThan(CASES / 4);
  expect(cuts).toBeLessThan(CASES);
});

function piRows(messages: readonly unknown[]): Row[] {
  return (messages as { role: string; content: unknown; toolCallId?: string }[]).flatMap(
    (message): Row[] => {
      if (message.role === "user") return [{ kind: "input", text: userTextOf(message.content) }];
      const parts = message.content as Record<string, unknown>[];
      if (message.role === "toolResult")
        return [
          {
            kind: "answer",
            id: String(message.toolCallId),
            text: userTextOf(parts),
            image: parts.some((part) => part.type === "image"),
          },
        ];
      return parts.map((part) => ({
        kind: "other",
        value: part.type === "text" ? part.text : [part.id, part.name, part.arguments],
      }));
    },
  );
}

it(`keeps the late turn's cut to its rules over ${CASES} Pi conversations`, async () => {
  const next = random(SEED + 1);
  const root = scratchDir("infinitary-late-cut-");
  let cuts = 0;
  for (let run = 0; run < CASES; run++) {
    const w = world(next);
    const dir = join(root, String(run));
    mkdirSync(dir);
    const manager = SessionManager.create(dir, dir);
    const append = (message: unknown) =>
      manager.appendMessage(message as Parameters<typeof manager.appendMessage>[0]);
    let clock = Date.UTC(2026, 11, 20, 8);
    const tick = () => {
      clock += 1_000;
      return clock;
    };
    const says = (content: unknown[], stopReason: string) =>
      append({
        role: "assistant",
        content,
        provider: "fm-mock",
        model: "mock-1",
        stopReason,
        usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 },
        timestamp: tick(),
      });
    const hears = (segments: ServedSegmentInput[]) =>
      append({
        role: "user",
        content: [{ type: "text", text: frameServedInput(segments).text }],
        timestamp: tick(),
      });
    for (const turn of w.turns) {
      hears(turn.segments);
      for (const [at, call] of turn.calls.entries()) {
        says(
          [{ type: "toolCall", id: call.id, name: call.name, arguments: call.input }],
          "toolUse",
        );
        append({
          role: "toolResult",
          toolCallId: call.id,
          toolName: call.name,
          content: [{ type: "text", text: call.answer }, ...(call.image ? [IMAGE] : [])],
          isError: false,
          timestamp: tick(),
        });
        if (turn.steer?.after === at) hears(turn.steer.segments);
      }
      says([{ type: "text", text: turn.said }], "stop");
    }
    const file = manager.getSessionFile() as string;
    const original = readFileSync(file, "utf8");
    const messages = manager.buildSessionProjection().messages;
    const state = { messages };
    const session = { sessionManager: manager, agent: { state } } as unknown as AgentSession;
    const cut = await cutPiConversation(session, () => true);
    if (cut) cuts++;
    checkCase(run, "Pi", w, piRows(state.messages), cut);
    // Rule 3: Pi's file only grows, and a session opened from it reads the same cut.
    expect(readFileSync(file, "utf8").startsWith(original), `case ${run}`).toBe(true);
    const reopened = () =>
      SessionManager.open(file, dir, dir).buildSessionProjection().messages.map(plain);
    expect(reopened()).toEqual(state.messages.map(plain));
    if (!cut) continue;
    undoPiCut(session);
    expect(state.messages.map(plain), `case ${run}: taken back`).toEqual(messages.map(plain));
    expect(reopened()).toEqual(messages.map(plain));
  }
  expect(cuts).toBeGreaterThan(CASES / 4);
  expect(cuts).toBeLessThan(CASES);
});

function plain(message: unknown): unknown {
  return JSON.parse(JSON.stringify(message));
}
