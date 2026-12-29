import { wordedChangeSpan } from "../changeSpan.ts";
import { HERE } from "../deviceNames.ts";
import type { TaskActivityLine, TaskDetail } from "../tasks.ts";
import type { TimelineReading } from "../timeline.ts";
import { timelineActorWords, timelineSummaryLine } from "../timelineWords.ts";
import * as m from "./messages.generated.ts";
import { wordedLine, wordSaid } from "./said.ts";

/** Only the reader's copy changes; the same entries are served to models in English. */
export function wordedActivity(detail: TaskDetail): TaskDetail {
  const lines = wordedLines(detail);
  if (!lines.timeline) return lines;
  return { ...lines, timeline: lines.timeline.map(wordedReading) };
}

/** An older home has only the complete English. Never infer boundaries from its spelling. */
function wordedReading({
  summarySaid,
  wholeSummary,
  textParts,
  textSaid: _opening,
  choicesSaid: _choices,
  ...reading
}: TimelineReading): TimelineReading {
  const summary = summarySaid && wordSaid(summarySaid);
  const parts = textParts?.map((part) => (typeof part === "string" ? part : wordSaid(part)));
  return {
    ...reading,
    entry:
      summary === undefined
        ? reading.entry
        : { ...reading.entry, summary: wholeSummary ? summary : timelineSummaryLine(summary) },
    actorLabel: timelineActorWords(reading.entry.actor),
    text: parts && !parts.includes(undefined) ? parts.join("") : reading.text,
  };
}

function wordedLines(detail: TaskDetail): TaskDetail {
  const worded = <L extends TaskActivityLine>({ said, change, ...line }: L) => {
    if (!said) return { ...line, ...(change ? { change } : {}) } as L;
    const text = wordedLine({ text: line.text, said });
    const moved = change && wordedChangeSpan(line.text, text, change);
    return { ...line, text, ...(moved ? { change: moved } : {}) } as L;
  };
  if (!detail.activityLog.some((row) => row.said || row.folded?.some((line) => line.said)))
    return detail;
  const activityLog = detail.activityLog.map((row) => ({
    ...worded(row),
    ...(row.folded ? { folded: row.folded.map(worded) } : {}),
  }));
  return { ...detail, activityLog };
}

/**
 * A record's Cards row with each closed card's ending worded now, in the
 * process's language, from the fact the home saved beside its English
 * (`endingSaid`), as the past card's own line words it; the record's frame
 * shows the words it is given.
 */
export function wordedCardEndings(detail: TaskDetail): TaskDetail {
  if (!detail.cards.some((card) => card.endingSaid)) return detail;
  const cards = detail.cards.map(({ endingSaid, ...card }) =>
    endingSaid && card.ending !== undefined
      ? { ...card, ending: wordedLine({ text: card.ending, said: endingSaid }) }
      : card,
  );
  return { ...detail, cards };
}

/**
 * A record's Runs on with the first mate's own computer said in the
 * process's language. A window that controls that computer reads its name
 * there already (docs/view.md, "The first mate's own words").
 */
export function wordedRunsOn(detail: TaskDetail): TaskDetail {
  if (detail.runsOn?.label !== HERE.This) return detail;
  return { ...detail, runsOn: { ...detail.runsOn, label: m.recordRunsOnThisComputer() } };
}
