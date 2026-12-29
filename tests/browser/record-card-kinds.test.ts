import { expect, test } from "vitest";
import { inLanguage } from "../../src/shared/i18n/current";
import { textDirection } from "../../src/shared/i18n/languages";
import * as m from "../../src/shared/i18n/messages.generated";
import type { TaskDetail } from "../../src/shared/tasks";
import { seededHome } from "./freshHome";
import { drawRecord } from "./recordFrame";

/**
 * Every kind on a task record's Cards tab (Decision, Note) reads on one line
 * in every catalog language, as it does in English, clear of its card's
 * title, and every line's title starts at one edge. The defect it guards: a
 * column sized for English ran German `Entscheidung` into the title and
 * broke Vietnamese `Quyết định` over two lines.
 *
 * The record is the frame program and stylesheet the app serves, worded in
 * each language as the window words it, showing a seeded core's own record
 * of a task that showed one card of each kind. Its typefaces are the app's
 * own, served to this page.
 */

/** Each kind's text, the lines it takes, whether it stays clear of its title, and where each title starts. */
function readKinds(doc: Document, rtl: boolean) {
  const lines = [...doc.querySelectorAll('[data-record-section="cards"] [data-record-card]')];
  if (lines.length === 0) throw new Error("the record draws no Cards line");
  const kinds = lines.map((line) => {
    const [kind, title] = line.children;
    if (!kind || !title)
      throw new Error(`the Cards line "${line.textContent}" has no kind and title`);
    // The kind's own text, not its box: an overrun draws past the box.
    const ink = doc.createRange();
    ink.selectNodeContents(kind);
    const inkBox = ink.getBoundingClientRect();
    const titleBox = title.getBoundingClientRect();
    return {
      text: kind.textContent ?? "",
      lines: new Set([...ink.getClientRects()].map((part) => Math.round(part.top))).size,
      clear: rtl ? inkBox.left >= titleBox.right : inkBox.right <= titleBox.left,
      start: Math.round(rtl ? titleBox.right : titleBox.left),
    };
  });
  return { kinds, starts: new Set(kinds.map((kind) => kind.start)) };
}

test("every Cards kind reads on one line in every catalog language, clear of its title, titles at one edge", async () => {
  const home = await seededHome();
  const detailOf = home["inf:tasks:detail"];
  if (typeof detailOf !== "function") throw new Error("the seeded home answers its task's record");
  const detail = (await detailOf("record-card-kinds")) as TaskDetail;

  const read: Record<
    string,
    { kinds: string[]; wrapped: string[]; touching: string[]; edges: number }
  > = {};
  const expected: typeof read = {};
  for (const tag of m.CATALOG_LANGUAGES) {
    const doc = await drawRecord(tag, detail, "cards");
    const { kinds, starts } = readKinds(doc, textDirection(tag) === "rtl");
    read[tag] = {
      kinds: kinds.map((kind) => kind.text).sort(),
      wrapped: kinds
        .filter((kind) => kind.lines !== 1)
        .map((kind) => `${kind.text}: ${kind.lines} lines`),
      touching: kinds.filter((kind) => !kind.clear).map((kind) => kind.text),
      edges: starts.size,
    };
    expected[tag] = {
      kinds: inLanguage(tag, () => [m.recordCardDecision(), m.recordCardNote()]).sort(),
      wrapped: [],
      touching: [],
      edges: 1,
    };
  }
  expect(read).toEqual(expected);
});
