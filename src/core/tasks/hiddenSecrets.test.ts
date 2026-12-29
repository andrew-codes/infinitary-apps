import { describe, expect, it } from "vitest";
import { hideObserveText, redactObserveText } from "../observe/redact";
import type { TaskEvent } from "../storage/taskEventStore";
import { diffOf } from "./crewTranscript";
import { marksFrom, ReportSecrets, secretRef } from "./hiddenSecrets";

/**
 * Where a saved text's hidden value comes from, as docs/private-details.md, "In a saved report", states it: only a text
 * that is the whole saved report counts, and without one sure match nothing is shown. Every value is made up.
 */

const PASSWORD = "lantern-4417-harbour";
const OTHER = "paper-kite-3381";
const REPORT = [
  "The demo printer answers on the studio's network.",
  "",
  `I signed in with DEMO_PASSWORD=${PASSWORD} and printed a test page.`,
].join("\n");
const SUMMARY = `The printer answers with DEMO_PASSWORD=${PASSWORD}`;

const saved = (id: number, text: string, summary?: string) =>
  ({
    id,
    kind: "report",
    text: redactObserveText(text),
    data: summary ? { summary: redactObserveText(summary) } : {},
  }) as unknown as TaskEvent;
const message = (part: Record<string, unknown>) => ({
  type: "message",
  message: { role: "assistant", content: [part] },
});
const said = (text: string) => message({ type: "text", text });
const call = (args: Record<string, unknown>) =>
  message({ type: "toolCall", id: "c1", name: "report", arguments: args });

/** What a press on the first mark of a saved report's text shows, or of its headline. */
function pressed(
  report: TaskEvent,
  session: readonly Record<string, unknown>[],
  field: "text" | "summary" = "text",
): string | undefined {
  const words = field === "text" ? report.text : String(report.data?.summary);
  return new ReportSecrets([report], () => [session]).value({
    event: report.id,
    field,
    start: words.indexOf("[redacted"),
  });
}

describe("a saved report's hidden value", () => {
  const report = saved(7, REPORT, SUMMARY);

  it.each([
    ["the report tool's call", call({ text: REPORT, summary: SUMMARY })],
    ["the crewmate's last words", said(`${REPORT}\n`)],
    [
      "a command's double quotes",
      call({ command: `infinitary-task-axi report --text "${REPORT}" --summary "${SUMMARY}"` }),
    ],
    [
      "a command's here-document",
      call({ command: `infinitary-task-axi report --text "$(cat <<'END'\n${REPORT}\nEND\n)"` }),
    ],
    ["a JSON text", call({ input: JSON.stringify({ text: REPORT, summary: SUMMARY }) })],
  ])("is read from %s", (_, entry) => {
    expect(pressed(report, [said("Starting."), entry])).toBe(`DEMO_PASSWORD=${PASSWORD}`);
  });

  it("is read for a headline of its own, and for one taken from the report's words", () => {
    expect(pressed(report, [call({ text: REPORT, summary: SUMMARY })], "summary")).toBe(
      `DEMO_PASSWORD=${PASSWORD}`,
    );
    const line = REPORT.split("\n")[2] ?? "";
    expect(pressed(saved(8, REPORT, line), [said(REPORT)], "summary")).toBe(
      `DEMO_PASSWORD=${PASSWORD}`,
    );
  });

  it.each([
    ["no session is kept", []],
    ["the session holds only part of the report", [said(REPORT.split("\n")[2] ?? "")]],
    ["the session holds the report with other words around it", [said(`Done. ${REPORT}`)]],
    [
      "two reports read the same and hold different values",
      [said(REPORT), said(REPORT.replace(PASSWORD, OTHER))],
    ],
    ["only a program's output holds it", [{ type: "message", message: { role: "toolResult" } }]],
  ])("is not given when %s", (_, session) => {
    expect(pressed(report, session)).toBeUndefined();
  });

  it("shows every place in the task's reports that holds the same value, and no other", () => {
    const second = saved(9, `Still DEMO_PASSWORD=${PASSWORD}, was DEMO_PASSWORD=${OTHER}`);
    const reports = new ReportSecrets([report, second], () => [
      [
        call({ text: REPORT, summary: SUMMARY }),
        said(`Still DEMO_PASSWORD=${PASSWORD}, was DEMO_PASSWORD=${OTHER}`),
      ],
    ]);
    const places = (value: string) =>
      reports.shown(value).places.map(({ event, field }) => `${event} ${field}`);
    expect(places(`DEMO_PASSWORD=${PASSWORD}`)).toEqual(["7 text", "7 summary", "9 text"]);
    expect(places(`DEMO_PASSWORD=${OTHER}`)).toEqual(["9 text"]);
  });
});

describe("a kept message's hidden value", () => {
  const words = redactObserveText(`Use DEMO_PASSWORD=${PASSWORD} for now`);

  it("is read from the input that carried it, wherever the message stands in it", () => {
    const source = hideObserveText(`The captain wrote:\nUse DEMO_PASSWORD=${PASSWORD} for now\n`);
    expect(marksFrom(words, source).hidden).toEqual([
      expect.objectContaining({ value: `DEMO_PASSWORD=${PASSWORD}` }),
    ]);
  });

  it("is unknown when the input holds the same words over two values, or is gone", () => {
    const twice = hideObserveText(
      `Use DEMO_PASSWORD=${PASSWORD} for now\nUse DEMO_PASSWORD=${OTHER} for now`,
    );
    for (const source of [twice, undefined]) {
      const { hidden } = marksFrom(words, source);
      expect(hidden).toHaveLength(1);
      expect(hidden[0]?.value).toBeUndefined();
    }
  });

  it("is no secret when the message itself says the mark's words", () => {
    expect(marksFrom(words, hideObserveText(words)).hidden).toEqual([]);
  });
});

describe("an edit's hidden values", () => {
  const edit = (before: string, after: string) =>
    diffOf("Edit", { edits: [{ oldText: before, newText: after }] })?.lines ?? [];

  it("names no value on a line whose only change is the value, which reads as kept", () => {
    const [line] = edit(
      `QUEUE=back\nDEMO_PASSWORD=${PASSWORD}\n`,
      `QUEUE=front\nDEMO_PASSWORD=${OTHER}\n`,
    ).filter(({ hidden }) => hidden);
    expect(line).toMatchObject({ kind: "context", hidden: [{ kind: "secret" }] });
    expect(line?.hidden?.[0]?.ref).toBeUndefined();
  });

  it("names the value of a line both sides hold", () => {
    const kept = `DEMO_PASSWORD=${PASSWORD}`;
    const [line] = edit(`QUEUE=back\n${kept}\n`, `QUEUE=front\n${kept}\n`).filter(
      ({ hidden }) => hidden,
    );
    expect(line).toMatchObject({ kind: "context", hidden: [{ ref: secretRef(kept) }] });
  });
});
