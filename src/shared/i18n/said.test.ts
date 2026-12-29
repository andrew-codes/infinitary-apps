import { afterEach, describe, expect, it } from "vitest";
import { setCurrentLanguage } from "./current.ts";
import { formatTime } from "./format.ts";
import * as m from "./messages.generated.ts";
import {
  englishOf,
  SAID_LIST,
  said,
  saidLine,
  saidList,
  saidMark,
  saidPart,
  saidSentence,
  saidTally,
  saidTitle,
  wordedLine,
  wordSaid,
  wordSaidBody,
} from "./said.ts";

// The approved plan (INF-3674, piece 3): the app's own lines are saved as
// facts and worded where they are shown, with the English beside each fact
// for a reader that words nothing itself; a line written before a language
// change follows it.
afterEach(() => setCurrentLanguage("en"));

describe("a saved fact", () => {
  it("is worded in the language of whoever shows it, its English saved beside it", () => {
    const line = saidLine(said("settleMergingChange", { change: "PR #61" }));
    expect(line.text).toBe("Merging PR #61");
    setCurrentLanguage("en-XA");
    expect(wordedLine(line)).toBe(m.settleMergingChange({ change: "PR #61" }));
    expect(wordedLine(line)).not.toBe(line.text);
    expect(englishOf(line.said)).toBe("Merging PR #61");
  });

  it("words a message it fills a blank with, and a time of day, where it is shown", () => {
    const time = Date.UTC(2026, 10, 11, 18, 5);
    const fact = said("settleCannotMerge", { problem: saidPart("mergedAt", { at: { time } }) });
    setCurrentLanguage("en-XA");
    const at = formatTime(time, { hour: "numeric", minute: "2-digit" });
    expect(wordSaid(fact)).toBe(m.settleCannotMerge({ problem: m.mergedAt({ at }) }));
  });

  it("shows its saved English when this catalog cannot word it", () => {
    setCurrentLanguage("en-XA");
    expect(wordedLine({ text: "Old words", said: { m: "noSuchMessage" } })).toBe("Old words");
    expect(wordedLine({ text: "Merging PR #61", said: { m: "settleMergingChange" } })).toBe(
      "Merging PR #61",
    );
    expect(wordedLine({ text: "Plain" })).toBe("Plain");
  });

  // The captain's pick on INF-7021's review: a direction's override line on
  // a task's Activity names each hold it passes, in the reader's language.
  it("words a list of messages it fills a blank with as one list in the reader's language", () => {
    const line = saidLine(
      said("taskOverrideDirectionGone", {
        direction: "release-checks",
        holds: saidList(["taskHoldChecks", "taskHoldWaits", "taskHoldCostLimit"]),
      }),
    );
    expect(line.text).toBe(
      "Your direction d:release-checks no longer stands, so it stops passing the checks, the waits and the cost limit on this task.",
    );
    setCurrentLanguage("de");
    expect(wordedLine(line)).toBe(
      "Deine Vorgabe d:release-checks gilt nicht mehr, daher halten diese Punkte die Aufgabe wieder zurück: die Überprüfungen, das Warten auf andere Arbeit und die Kostengrenze.",
    );
    setCurrentLanguage("ja");
    expect(wordedLine(line)).toBe(
      "あなたの方針 d:release-checks は有効でなくなったため、このタスクでチェック、ほかの作業の待ち、コスト上限の保留を越えられなくなりました。",
    );
  });

  it("shows its saved English when its list names a message this catalog cannot word", () => {
    const line = {
      text: "Saved English",
      said: said("taskOverrideDirectionGone", {
        direction: "release-checks",
        holds: { m: SAID_LIST, a: { "0": "taskHoldChecks", "1": "taskHoldGone" } },
      }),
    };
    setCurrentLanguage("de");
    expect(wordedLine(line)).toBe("Saved English");
  });

  // INF-15287: a checks reading's tally is worded item by item, so a tally
  // this catalog cannot word whole keeps the English saved beside it.
  it("shows its saved English when its tally names a message this catalog cannot word, or nothing", () => {
    const tallied = (tally: ReturnType<typeof saidTally>) => ({
      text: "Checks: 3 passed · 1 queued.",
      said: said("recordChecksRead", { tally }),
    });
    setCurrentLanguage("de");
    expect(
      wordedLine(
        tallied(
          saidTally([
            saidPart("taskChecksPassedCount", { count: 3 }),
            { m: "taskChecksQueuedCount", a: { count: 1 } },
          ]),
        ),
      ),
    ).toBe("Checks: 3 passed · 1 queued.");
    expect(wordedLine(tallied(saidTally([])))).toBe("Checks: 3 passed · 1 queued.");
    expect(wordedLine(tallied(saidTally([saidPart("taskChecksPassedCount", { count: 3 })])))).toBe(
      "Überprüfungen: 3 erfolgreich.",
    );
  });
});

describe("a list or a tally standing as a whole fact", () => {
  it("is worded as it is where it fills a blank", () => {
    const holds = saidList(["taskHoldChecks", "taskHoldProof"]);
    const counts = saidTally([saidPart("taskChecksPassedCount", { count: 3 })]);
    expect(englishOf(holds)).toBe("the checks and the delivery proof");
    expect(englishOf(counts)).toBe("3 passed");
    setCurrentLanguage("de");
    expect(wordSaid(holds)).toBe("die Überprüfungen und der Nachweis der Auslieferung");
    expect(wordSaid(counts)).toBe("3 erfolgreich");
  });
});

describe("a run of the app's own words in a card body", () => {
  it("is worded in place, and the places after it move by as much as it grew", () => {
    const mark = saidMark(said("mergeContinues"));
    const saved = `<p>${mark}</p><p id="after">Kept</p>`;
    const after = saved.indexOf('<p id="after">');
    setCurrentLanguage("en-XA");
    const { body, at } = wordSaidBody(saved);
    expect(body).toContain(m.mergeContinues());
    expect(body.slice(at(after))).toBe('<p id="after">Kept</p>');
    expect(at(0)).toBe(0);
  });

  it("keeps a run whose fact it cannot read as it was saved", () => {
    const saved = `<span data-inf-said="{&quot;m&quot;:&quot;gone&quot;}">Old words</span>`;
    setCurrentLanguage("en-XA");
    expect(wordSaidBody(saved).body).toBe(saved);
  });
});

describe("a sentence of the app's own words in a card body", () => {
  const readAt = Date.UTC(2026, 0, 5, 17, 13);
  const sentence = [
    said("settleChecksRestRead", { read: { time: readAt } }),
    "a reviewer's note",
  ] as const;
  const time = () => formatTime(readAt, { hour: "numeric", minute: "2-digit" });

  it("saves its English with a capital first letter, and is worded whole where it is shown", () => {
    const saved = saidSentence(sentence, "span", 'class="rest"');
    expect(saved).toContain(`>Read ${time()} a reviewer's note</span>`);
    setCurrentLanguage("de");
    expect(wordSaidBody(`<p>${saved}</p>`).body).toContain(
      `>Gelesen ${time()} a reviewer's note</span>`,
    );
  });

  it("words a title from the sentence beside it, and the places after it move by as much as it grew", () => {
    const saved = `<span class="state"${saidTitle(sentence)}>Checks</span><p id="after">Kept</p>`;
    expect(saved).toContain(` title="Read ${time()} a reviewer's note" data-inf-said-title=`);
    const after = saved.indexOf('<p id="after">');
    setCurrentLanguage("de");
    const { body, at } = wordSaidBody(saved);
    expect(body).toContain(` title="Gelesen ${time()} a reviewer's note" data-inf-said-title=`);
    expect(body.slice(at(after))).toBe('<p id="after">Kept</p>');
  });

  it("keeps the saved English whole when one of its facts names a message this catalog lacks", () => {
    const gone = "[{&quot;m&quot;:&quot;gone&quot;},&quot;words&quot;]";
    const saved = `<span title="Old words" data-inf-said-title="${gone}"><span data-inf-said-sentence="${gone}">Old words</span></span>`;
    setCurrentLanguage("de");
    expect(wordSaidBody(saved).body).toBe(saved);
  });
});
