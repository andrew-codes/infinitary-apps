import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { CrewLine } from "@shared/crewTranscript";
import type { ShownSecret } from "@shared/hiddenSecrets";
import { describe, expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { pickFrom, seededRandom } from "../../../tests/helpers/seededRandom";
import { taskProtocolFixture } from "../../../tests/helpers/taskProtocol";
import { redactObserveText } from "../observe/redact";
import type { TaskRecord } from "../storage/taskRecords";
import { CrewLiveText, CrewTranscripts } from "./crewTranscript";

/**
 * A person can show one secret the app hid, and "no message to a window holds a value it did not ask for"
 * (docs/private-details.md, "Hidden secrets"). Checked over seeded sessions, each holding made-up values in every kind
 * of line a Crewmate tab draws and in its saved reports:
 *
 * No answer a window reads holds a value, but the one it asked for; and each value it asks for, put back over its mark,
 * gives the words as the crewmate wrote them.
 */

const SEED = 19599;
const SESSIONS = 150;
const WORKTREE = "/work/demo-printer";
const SESSION = "5d0c7a52-3f7e-4a55-9b38-61c1d0b7e914";
const BASE = Date.parse("2026-12-20T17:00:00.000Z");

/** The forms a session writes a value in. */
const FORMS: readonly ((value: string) => string)[] = [
  (value) => `DEMO_PASSWORD=${value}`,
  (value) => `password: ${value}`,
  (value) => `"api_key": "${value}"`,
  (value) => `printer --token ${value}`,
  (value) => `Authorization: Bearer ${value}`,
  (value) => `the key ${["sk", "ant", "api03", value.replaceAll("-", "")].join("-")}`,
];
const LEADS = ["Signed in with ", "I kept ", "", "Both desks read "] as const;
const TAILS = ["", " for the front desk", "\nready", "."] as const;

type Made = {
  values: string[];
  lines: object[];
  said: string[];
  report?: { text: string; summary: string };
};

function madeSession(next: () => number): Made {
  const values: string[] = [];
  /** The value as its form writes it: a known key's holds no dash. */
  const cores: string[] = [];
  const said: string[] = [];
  const words = () => {
    const again = values.length > 0 && next() < 0.3;
    const value = again
      ? pickFrom(next, values)
      : `lantern-${1000 + values.length}x${Math.floor(next() * 1e6)}-harbour`;
    if (!again) {
      values.push(value);
      cores.push(value.replaceAll("-", ""));
    }
    said.push(`${pickFrom(next, LEADS)}${pickFrom(next, FORMS)(value)}${pickFrom(next, TAILS)}`);
    return said.at(-1) ?? "";
  };
  const lines: object[] = [];
  const line = (type: string, message: object) =>
    lines.push({
      type,
      sessionId: SESSION,
      isSidechain: false,
      uuid: `u${lines.length}`,
      timestamp: new Date(BASE + lines.length * 1000).toISOString(),
      message,
    });
  const assistant = (block: object) =>
    line("assistant", { id: `m${lines.length}`, role: "assistant", content: [block] });
  const call = (name: string, input: object, answer: string) => {
    const id = `call-${lines.length}`;
    assistant({ type: "tool_use", id, name, input });
    line("user", {
      role: "user",
      content: [{ type: "tool_result", tool_use_id: id, content: answer }],
    });
  };
  const kinds: readonly (() => void)[] = [
    () => assistant({ type: "text", text: words() }),
    () => call("Bash", { command: words() }, words()),
    () => call("Bash", { command: "./printer check", description: words() }, words()),
    () =>
      call(
        "Edit",
        { file_path: `${WORKTREE}/printer.env`, old_string: words(), new_string: words() },
        "The file has been updated.",
      ),
    () => call("Write", { file_path: `${WORKTREE}/printer.env`, content: words() }, words()),
    () => call("Grep", { pattern: words(), path: WORKTREE }, words()),
    () =>
      call(
        "mcp__infinitary__progress",
        { text: words(), plan: [{ label: words(), short: "Sign in", state: "current" }] },
        "Noted.",
      ),
  ];
  line("user", { role: "user", content: `Goal: the demo printer prints. ${words()}` });
  for (let left = 1 + Math.floor(next() * 5); left > 0; left -= 1) pickFrom(next, kinds)();
  const report = next() < 0.6 ? { text: words(), summary: words() } : undefined;
  if (report) call("mcp__infinitary__report", report, "Reported.");
  return { values: [...values, ...cores], lines, said, ...(report ? { report } : {}) };
}

type Marks = readonly { start: number; end: number; ref?: string }[];

/** Each text of a line with the marks beside it. */
function textsOf(line: CrewLine): { text: string; hidden: Marks }[] {
  const fields = line as unknown as Record<string, unknown>;
  const hidden = ("hidden" in line ? line.hidden : undefined) as Record<string, Marks> | undefined;
  const texts = Object.entries(hidden ?? {}).map(([field, marks]) => ({
    text: String(fields[field]),
    hidden: marks,
  }));
  if (line.kind === "plan")
    for (const item of line.items) texts.push({ text: item.label, hidden: item.hidden ?? [] });
  if (line.kind === "tool") {
    if (line.result) texts.push({ text: line.result.preview, hidden: line.result.hidden ?? [] });
    // An edit that changed only a hidden value draws one kept line for two values, and names neither.
    for (const { kind, text, hidden: marks = [] } of line.diff?.lines ?? [])
      if (kind !== "context" || marks.every((mark) => mark.ref))
        texts.push({ text, hidden: marks });
  }
  return texts.filter(({ hidden: marks }) => marks.length > 0);
}

/** `text` with each mark's value back in its place. */
function putBack(text: string, marks: Marks, shownAt: (ref: string) => string): string {
  let out = text;
  for (const { start, end, ref } of [...marks].reverse())
    out = `${out.slice(0, start)}${shownAt(ref ?? "")}${out.slice(end)}`;
  return out;
}

describe("the secrets a window can show", () => {
  it("sends no value that was not asked for, and gives back the words each asked value stood in", () => {
    const root = scratchDir("infinitary-hidden-secrets-property-");
    const f = taskProtocolFixture();
    const next = seededRandom(SEED);
    let shownCount = 0;
    let reportsShown = 0;
    for (let index = 0; index < SESSIONS; index += 1) {
      const id = `t${index}`;
      const made = madeSession(next);
      const dir = join(root, id);
      mkdirSync(dir, { recursive: true });
      writeFileSync(
        join(dir, `${SESSION}.jsonl`),
        `${made.lines.map((line) => JSON.stringify(line)).join("\n")}\n`,
      );
      f.tasks.create({ id, title: "Set up the demo printer", prompt: "p", repoId: "r1" });
      if (made.report) f.tasks.turns.recordReport(id, made.report);
      const transcripts = new CrewTranscripts({ recordDirOf: () => dir });
      const task = { id, worktreeDir: WORKTREE } as TaskRecord;
      const events = f.tasks.timeline(id);
      const live = new CrewLiveText();
      const writing = `Now ${FORMS[0]?.(made.values[0] ?? "")}`;
      live.apply({ type: "assistant_delta", taskId: id, text: writing });

      const holds = (message: unknown) => {
        const sent = JSON.stringify(message);
        return made.values.filter((value) => sent.includes(value));
      };
      const read = transcripts.of(task, events, false);
      const detail = f.protocol.detail(id);
      const now = live.read(id, BASE);
      expect(holds([read, detail, now])).toEqual([]);

      const ask = (wanted: Parameters<CrewTranscripts["secret"]>[4]): ShownSecret | null =>
        transcripts.secret(task, events, false, () => "", wanted, live.writing(id));
      const shownAt = (ref: string, result?: string) => {
        const answer = ask({ ref, ...(result ? { result } : {}) });
        expect(answer, `the value of ${ref}`).not.toBeNull();
        // Its own value may name one of the made-up ones twice over: whole, and as a known key writes it.
        expect(holds(answer).every((value) => answer?.value.includes(value))).toBe(true);
        shownCount += 1;
        return answer?.value ?? "";
      };
      const written = JSON.stringify(made.lines);
      /** The text as the session writes it, or what the app wrote around one of its texts, such as a search's folder. */
      const asWritten = (text: string) => {
        const whole = text.replace(/…$/, "");
        const inSession = written.includes(JSON.stringify(whole).slice(1, -1));
        const around = made.said.some((one) => whole.includes(one.split("\n")[0] ?? one));
        expect(inSession || around, `written as the crewmate wrote it: ${text}`).toBe(true);
      };

      expect(putBack(now.text, now.hidden ?? [], shownAt)).toBe(writing);
      for (const line of read.lines) {
        for (const { text, hidden } of textsOf(line)) {
          asWritten(putBack(text, hidden, shownAt));
        }
        if (line.kind !== "tool" || !line.result?.ref) continue;
        const { ref } = line.result;
        const whole = transcripts.result(task, ref);
        expect(holds(whole)).toEqual([]);
        asWritten(putBack(whole?.text ?? "", whole?.hidden ?? [], (mark) => shownAt(mark, ref)));
      }

      const saved = f.tasks.timeline(id).find((event) => event.kind === "report");
      for (const field of ["text", "summary"] as const) {
        const marks = (detail.hiddenInReports ?? []).filter((mark) => mark.field === field);
        if (!made.report || marks.length === 0) continue;
        const words = field === "text" ? saved?.text : saved?.data?.summary;
        const wrote = made.report[field];
        // Two texts that read the same once redacted leave no single sure match, so neither value is given.
        const unsure = made.said.some(
          (other) => other !== wrote && redactObserveText(other) === redactObserveText(wrote),
        );
        if (unsure) continue;
        const values = marks.map(({ event, start, end }) => {
          const answer = ask({ event, field, start });
          expect(holds(answer).every((value) => answer?.value.includes(value))).toBe(true);
          expect(answer?.places).toContainEqual({ event, field, start });
          return { start, end, ref: answer?.value ?? "" };
        });
        expect(putBack(String(words), values, (value) => value)).toBe(wrote.trim());
        reportsShown += 1;
      }
    }
    f.protocol.dispose();
    f.db.close();
    // The rules hold for nothing when nothing was hidden.
    expect(shownCount).toBeGreaterThan(SESSIONS * 4);
    expect(reportsShown).toBeGreaterThan(SESSIONS / 2);
  });
});
