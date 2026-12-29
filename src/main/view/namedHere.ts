import { HomeRefusalError } from "@core/devices/homeLink";
import { wordedChangeSpan } from "@shared/changeSpan";
import { hereAs, hereAt, placesAs } from "@shared/deviceNames";
import type { FeedLine } from "@shared/feed";
import { englishOf, type Said } from "@shared/i18n/said";
import type { CoreInvokeChannel } from "@shared/ipc";
import { namedCard, namedCards } from "@shared/namedCards";
import {
  speaksAsFirstMatesComputer,
  type TaskActivityLine,
  type TaskActivityRow,
  type TaskDetail,
} from "@shared/tasks";
import type { TimelineContentKind, TimelineReading } from "@shared/timeline";

/**
 * The first mate's own words, as a computer that controls it shows them
 * (docs/view.md, "The first mate's own words"). The first mate's core
 * writes its computer as this computer (`HERE`), and some lines say here,
 * which there names the computer the captain is at. Here each such sentence
 * names the first mate's computer by `name` instead (`hereAs`, and
 * `placesAs` for a fact that says this computer or here as a place), read
 * only when one does:
 *
 * - each feed line it marks as its own words (`saidHere`), never one of the
 *   captain's or a crewmate's words;
 * - in a task's record, each Activity line it marks the same way, each
 *   reading of its timeline the host, its own steering or the first mate
 *   wrote, its newest problem, why its start could not begin, and where it
 *   runs and why Automatic chose that computer;
 * - each card it wrote itself (`author: "host"`): its title and body, in
 *   every answer and push a card rides;
 * - a refusal it answers, in the shapes the contract's refusals take: the
 *   answer's `refusal`, its `text` beside `ok: false`, and the `warning`
 *   beside `ok: true`;
 * - a request it refused with an error (`HomeRefusalError`).
 *
 * The first mate's own window never comes here, so it shows each sentence
 * as written.
 */
export function namedHere(
  channel: CoreInvokeChannel,
  answer: unknown,
  name: () => string,
): unknown {
  if (channel === "inf:feed:recent" && Array.isArray(answer))
    return answer.map((line: FeedLine) => namedLine(line, name));
  if (channel === "inf:cards:list") return namedCards(answer, name);
  if (
    channel === "inf:cards:show" ||
    channel === "inf:cards:past" ||
    channel === "inf:cards:show-past"
  )
    return namedCard(answer, name);
  if (channel === "inf:tasks:detail") return namedDetail(answer, name);
  if (!answer || typeof answer !== "object" || Array.isArray(answer)) return answer;
  const fields = answer as Record<string, unknown>;
  const field =
    typeof fields.refusal === "string"
      ? "refusal"
      : fields.ok === false && typeof fields.text === "string"
        ? "text"
        : fields.ok === true && typeof fields.warning === "string"
          ? "warning"
          : null;
  return field ? { ...fields, [field]: hereAs(fields[field] as string, name()) } : answer;
}

export function namedHereError(caught: unknown, name: () => string): unknown {
  return caught instanceof HomeRefusalError ? new Error(hereAs(caught.message, name())) : caught;
}

/**
 * A line in the first mate's computer's own words, a feed line or a record's
 * Activity line: its fact's places named (`placesAs`) and its English worded
 * again from them, then each this computer left in those words, with where
 * each offset of that English moved. A line whose words still said this
 * computer after its places were named keeps the named English and drops its
 * fact, which would word this computer again (docs/i18n.md, "Saved facts").
 */
function namedWords(
  line: { text: string; said?: Said | undefined },
  name: string,
): { english: string; text: string; said: Said | undefined; at: (offset: number) => number } {
  const placed = line.said && placesAs(line.said, name);
  const english = placed && placed !== line.said ? englishOf(placed) || line.text : line.text;
  const named = hereAt(english, name);
  return {
    english,
    text: named.text,
    said: named.text === english ? placed : undefined,
    at: named.at,
  };
}

function namedLine(line: FeedLine, name: () => string): FeedLine {
  if (line?.saidHere !== true) return line;
  const named = namedWords(line, name());
  if (named.text === line.text && named.said === line.said) return line;
  const { said: _said, ...rest } = line;
  return { ...rest, text: named.text, ...(named.said ? { said: named.said } : {}) };
}

/**
 * A task's record, named where the first mate's computer speaks for itself:
 * each Activity line it marks (`saidHere`), folded ones included, with the
 * pull request a line links moved with its words; each timeline reading
 * that writer wrote, which the record's Activity draws in place of its line
 * (`namedReading`); its newest problem (`plainProblem`); why its start
 * could not begin (`startNotice`), which the host wrote from the same failure
 * as its own Activity line; and Details' Runs on and Computer choice
 * (`runsOn`), whose reason is the line Activity names when Automatic chose.
 * The brief, the crewmate's words and the captain's stay as written.
 */
function namedDetail(answer: unknown, name: () => string): unknown {
  if (!answer || typeof answer !== "object" || !Array.isArray((answer as TaskDetail).activityLog))
    return answer;
  const detail = answer as TaskDetail;
  const words = name();
  return {
    ...detail,
    activityLog: detail.activityLog.map(
      (row): TaskActivityRow => ({
        ...namedActivity(row, words),
        ...(row.folded ? { folded: row.folded.map((line) => namedActivity(line, words)) } : {}),
      }),
    ),
    ...(detail.timeline
      ? { timeline: detail.timeline.map((reading) => namedReading(reading, words)) }
      : {}),
    problem: detail.problem === null ? null : hereAs(detail.problem, words),
    ...(detail.startNotice
      ? { startNotice: { ...detail.startNotice, reason: hereAs(detail.startNotice.reason, words) } }
      : {}),
    ...(detail.runsOn ? { runsOn: namedRunsOn(detail.runsOn, words) } : {}),
  };
}

/**
 * The whole reason is named, as Activity names its line of the same choice,
 * so a standing direction the reason quotes is named there too.
 */
function namedRunsOn(
  runsOn: NonNullable<TaskDetail["runsOn"]>,
  name: string,
): NonNullable<TaskDetail["runsOn"]> {
  return {
    ...runsOn,
    label: hereAs(runsOn.label, name),
    ...(runsOn.reason === undefined ? {} : { reason: hereAs(runsOn.reason, name) }),
    ...(runsOn.candidates
      ? { candidates: runsOn.candidates.map((line) => hereAs(line, name)) }
      : {}),
  };
}

/**
 * The evidence a timeline keeps exactly as it was served or decided: the
 * brief, which quotes the captain and was the crewmate's instructions, and
 * a turn's decision.
 */
const AS_SERVED: ReadonlySet<TimelineContentKind> = new Set(["brief", "decision"]);

/**
 * A timeline reading in the first mate's computer's own words, named as its
 * Activity line is: its summary, its whole text and its retained details,
 * and the facts the window words its summary and text from.
 */
function namedReading(reading: TimelineReading, name: string): TimelineReading {
  if (
    !speaksAsFirstMatesComputer(reading.entry.actor?.kind) ||
    AS_SERVED.has(reading.entry.content.kind)
  )
    return reading;
  const summary = hereAs(reading.entry.summary, name);
  const text = reading.text === null ? null : hereAs(reading.text, name);
  const details = reading.details === undefined ? undefined : hereAs(reading.details, name);
  const textRenamed = text !== reading.text;
  const summarySaid =
    reading.summarySaid && placedFact(reading.summarySaid, summary !== reading.entry.summary, name);
  const textSaid = reading.textSaid && placedFact(reading.textSaid, textRenamed, name);
  const textParts = reading.textParts && placedParts(reading.textParts, textRenamed, name);
  if (
    summary === reading.entry.summary &&
    text === reading.text &&
    details === reading.details &&
    summarySaid === reading.summarySaid &&
    textSaid === reading.textSaid &&
    textParts === reading.textParts
  )
    return reading;
  const { summarySaid: _summary, textSaid: _opening, textParts: _parts, ...rest } = reading;
  return {
    ...rest,
    entry: { ...reading.entry, summary },
    ...(summarySaid ? { summarySaid } : {}),
    text,
    ...(textParts ? { textParts } : {}),
    ...(textSaid ? { textSaid } : {}),
    ...(details === undefined ? {} : { details }),
  };
}

/**
 * A reading's fact with the places it saves named (`placesAs`), so the
 * window words the named computer in its own language. A fact that saves no
 * place goes once its English was named, and so does one whose words would
 * still say this computer: either would word this computer again, so the
 * named English stands without it.
 */
function placedFact(fact: Said, renamed: boolean, name: string): Said | undefined {
  const placed = placesAs(fact, name);
  if (placed === fact && renamed) return undefined;
  const english = englishOf(placed);
  return hereAs(english, name) === english ? placed : undefined;
}

/** A reading text's parts named as `placedFact` names a fact, or none when one part cannot be. */
function placedParts(
  parts: NonNullable<TimelineReading["textParts"]>,
  renamed: boolean,
  name: string,
): TimelineReading["textParts"] {
  const named: (string | Said)[] = [];
  for (const part of parts) {
    const one = typeof part === "string" ? hereAs(part, name) : placedFact(part, false, name);
    if (one === undefined) return undefined;
    named.push(one);
  }
  if (named.every((part, at) => part === parts[at])) return renamed ? undefined : parts;
  return named;
}

function namedActivity<L extends TaskActivityLine>(line: L, name: string): L {
  if (line.saidHere !== true) return line;
  const named = namedWords(line, name);
  if (named.text === line.text && named.said === line.said) return line;
  const { said: _said, change, ...rest } = line;
  const span = change && wordedChangeSpan(line.text, named.english, change);
  return {
    ...rest,
    text: named.text,
    ...(named.said ? { said: named.said } : {}),
    ...(span ? { change: { ...span, from: named.at(span.from), to: named.at(span.to) } } : {}),
  } as L;
}
