/**
 * INF-17311's goal: "In every language, a closed task record's line saying how
 * it closed ... read in the window's language." The note after the reason's
 * own word is worded from a fact only where the app wrote it; what the
 * captain, the crew or a tool wrote, and an older close's note, stay as saved.
 */
import { MESSAGE_FILLS, type MessageName } from "@shared/i18n/messages.generated";
import { englishOf, type Said, said } from "@shared/i18n/said";
import { type TaskClosedReason, taskClosedReasonSchema } from "@shared/tasks";
import { describe, expect, it } from "vitest";
import { closingNoteOf } from "./closingNote";

const closed = (closedReason: TaskClosedReason, text: string, fact?: unknown) =>
  closingNoteOf({ closedReason }, { text, data: fact ? { said: fact } : null });

const closedAs = (closedReason: TaskClosedReason, fact: Said) =>
  closed(closedReason, englishOf(fact), fact);

describe("what a close recorded beyond its reason", () => {
  it("keeps the fact of a note the app wrote, without the reason's own word", () => {
    expect(closedAs("answered", said("recordClosedCrewAnswerReported"))).toEqual({
      note: "its crewmate reported the answer",
      noteSaid: { m: "recordClosedNoteAnswerReported" },
    });
    expect(
      closedAs("superseded", said("recordClosedParentDropped", { title: "Chart", key: "INF-7" })),
    ).toEqual({
      note: '"Chart" (INF-7) was dropped',
      noteSaid: { m: "recordClosedNoteParentDropped", a: { title: "Chart", key: "INF-7" } },
    });
    expect(closedAs("failed", said("recordClosedFailedUnknown"))).toEqual({
      note: "unknown error",
      noteSaid: { m: "recordClosedNoteUnknownError" },
    });
    expect(closedAs("released", said("recordClosedReleased"))).toEqual({
      note: "released through an external process",
      noteSaid: { m: "recordClosedReleased" },
    });
  });

  it("keeps a person's, the crew's and a tool's words, and an older or unreadable close, as saved", () => {
    const words = "Duplicate of FI3-125.";
    expect(closedAs("cancelled", said("recordClosedDroppedWhy", { why: words }))).toEqual({
      note: words,
    });
    expect(closedAs("finished", said("recordClosedFinishedWith", { words }))).toEqual({
      note: words,
    });
    expect(closedAs("failed", said("recordClosedFailed", { error: "exit 1" }))).toEqual({
      note: "exit 1",
    });
    const reported = "answered - its crewmate reported the answer";
    for (const fact of [undefined, { m: 54 }])
      expect(closed("answered", reported, fact)).toEqual({
        note: "its crewmate reported the answer",
      });
  });

  it("adds nothing to a close that recorded only its reason", () => {
    expect(closedAs("settled", said("recordClosedSettled"))).toEqual({ note: null });
    expect(closingNoteOf({ closedReason: "finished" }, undefined)).toEqual({ note: null });
  });

  // A close message added later without its note's own message would put the
  // reason's word on the line twice, in every language but English.
  it("names a note for every close message whose words open with its reason", () => {
    const leads = taskClosedReasonSchema.options.flatMap((reason) =>
      [reason === "cancelled" ? "dropped - " : `${reason} - `, `${reason}: `].map((lead) => ({
        reason,
        lead,
      })),
    );
    const read: string[] = [];
    for (const name of Object.keys(MESSAGE_FILLS) as MessageName[]) {
      if (!name.startsWith("recordClosed")) continue;
      const fills = Object.fromEntries(MESSAGE_FILLS[name].map((blank) => [blank, `‹${blank}›`]));
      const fact: Said = { m: name, a: fills };
      const opens = leads.find(({ lead }) => englishOf(fact).startsWith(lead));
      if (!opens) continue;
      read.push(name);
      const { note, noteSaid } = closedAs(opens.reason, fact);
      if (noteSaid) expect(englishOf(noteSaid), name).toBe(note);
      else expect(Object.values(fills), name).toContain(note);
    }
    expect(read.length).toBeGreaterThan(10);
  });
});
