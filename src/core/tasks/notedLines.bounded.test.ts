import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { PLACE_SAID, placesAs } from "@shared/deviceNames";
import { feedLineSchema } from "@shared/feed";
import { inLanguage } from "@shared/i18n/current";
import { PSEUDO_LANGUAGES, SOURCE_LANGUAGE } from "@shared/i18n/languages";
import { MESSAGE_FILLS, type MessageName, TRANSLATIONS } from "@shared/i18n/messages.generated";
import { type Said, type SaidPart, saidList, saidTally, wordSaid } from "@shared/i18n/said";
import { describe, expect, it } from "vitest";
import type { TaskEvent } from "../storage/taskEventStore";
import { type FeedSubject, taskFeedLine } from "./taskFeed";

// The ask (INF-17639): "A task note Activity shows after "Noted:" reads in the
// reader's language whenever the note saved a fact." The rule, in one sentence:
// whatever fact a task's note saved, its Activity line reads as that language's
// "Noted:" followed by the words the note reads as on its own, in every language
// the app ships.
//
// A bounded check: every message in the catalog as the note's own, each of its
// blanks filled in each way a fact can fill one (docs/i18n.md, "Saved facts"),
// through the real feed line as the wire's schema reads it back.

const CATALOG = join(__dirname, "../../shared/i18n/messages");
const LANGUAGES = [
  SOURCE_LANGUAGE,
  ...Object.keys(TRANSLATIONS).filter(
    (tag) => !(PSEUDO_LANGUAGES as readonly string[]).includes(tag),
  ),
];

function catalog(tag: string): Record<string, string | { plural: string }> {
  const folder = join(CATALOG, tag);
  return Object.assign(
    {},
    ...readdirSync(folder).map((name) => JSON.parse(readFileSync(join(folder, name), "utf8"))),
  );
}

const ENGLISH = catalog(SOURCE_LANGUAGE);
const OPENING = new Map(LANGUAGES.map((tag) => [tag, String(catalog(tag).feedNoted)]));
const MESSAGES = Object.keys(MESSAGE_FILLS) as MessageName[];

type Fill = NonNullable<Said["a"]>[string];

const RESTART: SaidPart = { m: "recordNoteMergeWhyCaptainInterrupted" };
const BATCH: SaidPart = { m: "recordNoteMergeWhySentBack", a: { reason: "Its date test fails." } };

/** What one blank can hold, by the name of the kind. */
const FILLS: Record<string, Fill> = {
  words: "“{text}” & PR #61",
  count: 1234,
  time: { time: Date.UTC(2026, 11, 24, 23, 12) },
  message: RESTART,
  "message with words of its own": BATCH,
  list: saidList(["recordNoteMergeWhyCaptainInterrupted", BATCH]),
  tally: saidTally([{ m: "taskChecksPassedCount", a: { count: 3 } }, BATCH]),
  "this computer": PLACE_SAID.this,
  "on this computer": PLACE_SAID.here,
};

/** Each fact the bound covers for one message: every blank filled one way, then each blank alone holding a message. */
function* factsOf(m: MessageName): Generator<Said> {
  const blanks: readonly string[] = MESSAGE_FILLS[m];
  if (!blanks.length) {
    yield { m };
    return;
  }
  const message = ENGLISH[m];
  const counted = typeof message === "object" ? message.plural : undefined;
  const filled = (fillOf: (blank: string) => Fill, count: number): Said => ({
    m,
    a: Object.fromEntries(
      blanks.map((blank) => [blank, blank === counted ? count : fillOf(blank)]),
    ),
  });
  const free = blanks.filter((blank) => blank !== counted);
  for (const count of counted ? [0, 1, 2, 1234] : [0])
    yield filled(() => FILLS.words as Fill, count);
  if (!free.length) return;
  for (const fill of Object.values(FILLS).slice(1)) yield filled(() => fill, 1);
  if (free.length > 1)
    for (const alone of free)
      yield filled((blank) => (blank === alone ? RESTART : (FILLS.words as Fill)), 2);
}

const RECORD = { key: "INF-61", assignee: "crewmate 7", delivery: null } satisfies FeedSubject;

function lineOf(note: Said) {
  const event: TaskEvent = {
    id: 1,
    taskId: "task-61",
    at: Date.UTC(2026, 11, 24, 23, 12),
    actor: "host",
    kind: "note",
    text: "The English its writer saved.",
    data: { news: true, said: note },
    ref: null,
    feed: true,
  };
  return feedLineSchema.parse(JSON.parse(JSON.stringify(taskFeedLine(RECORD, event))));
}

const opened = (tag: string, words: string) =>
  (OPENING.get(tag) as string).replace("{text}", () => words);

describe("a note that saved a fact", () => {
  it("reads as Noted and its own words, whatever it says and in every language", () => {
    const wrong: string[] = [];
    let read = 0;
    for (const m of MESSAGES)
      for (const note of factsOf(m)) {
        const line = lineOf(note);
        for (const tag of LANGUAGES) {
          const [words, own] = inLanguage(tag, () => [
            line.said && wordSaid(line.said),
            wordSaid(note),
          ]);
          read++;
          if (
            own === undefined ||
            words !== opened(tag, own) ||
            (tag === SOURCE_LANGUAGE && line.text !== words)
          )
            wrong.push(`${tag} ${JSON.stringify(note)}: ${words}`);
        }
      }
    expect(wrong.slice(0, 5)).toEqual([]);
    expect(read).toBeGreaterThan(MESSAGES.length * LANGUAGES.length);
  }, 120_000);

  it("names the first mate's computer from another one, wherever the note names it", () => {
    const wrong: string[] = [];
    for (const m of MESSAGES)
      for (const note of factsOf(m)) {
        const placed = placesAs(note, "Mac mini");
        if (placed === note) continue;
        const { said } = lineOf(note);
        const words = said && wordSaid(placesAs(said, "Mac mini"));
        if (words !== opened(SOURCE_LANGUAGE, wordSaid(placed) ?? ""))
          wrong.push(`${JSON.stringify(note)}: ${words}`);
      }
    expect(wrong.slice(0, 5)).toEqual([]);
  }, 60_000);
});
