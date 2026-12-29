import { proposedQuestions } from "@shared/cardQuestions";
import { type Card, type CardAnswer, cardAnswersSchema, cardPresentation } from "@shared/cards";
import { type UsageAmount, usageTokens } from "@shared/usage";
import {
  CREW_GAP_MS,
  keptRecommendation,
  longestRun,
  PEAK_CREW_WINDOW_MS,
  type UsageWrapped,
  type UsageWrappedModel,
  type UsageWrappedQuery,
  wholeShares,
} from "@shared/usageWrapped";
import { declaredChoice } from "./cardRowEnding";
import { CardStore, type ResolutionCursor, type ResolutionHead } from "./cardStore";
import type { AppDatabase } from "./db";
import { prepared } from "./statements";
import {
  FIRSTMATE_USAGE_TASK_ID,
  type FinishedCursor,
  localDate,
  localDates,
  localDayStart,
  type UsageNames,
  type UsageStore,
  wrappedStart,
} from "./usageStore";

/**
 * Usage's Wrapped numbers (docs/usage.md, "Wrapped"), read beside the
 * summary from the facts the record already keeps: finished tasks, change
 * receipts, answered cards and the usage ledger. Counts and measures only:
 * nothing here returns a project name, a task title or a card's words.
 */

/**
 * One step of the read, about the period from `from` (all time for null).
 * Finished tasks, crew time and decisions grow with every task, response
 * and answer, so each reads a slice of them past `after` and answers where
 * the next slice starts. The others stay whole though some walk their
 * table: on a record of 570,000 responses, read from disk on a busy
 * computer, the slowest took 1.6 s of the process's 10.
 */
export type WrappedStep = { from: number | null } & (
  | { part: "ledger" }
  | { part: "closes"; after: FinishedCursor | null; tasks: number }
  | { part: "merged" }
  | { part: "peak" }
  | { part: "crew"; after: CrewCursor | null; records: number }
  | { part: "decisions"; after: ResolutionCursor | null; cards: number }
);

type WrappedParts = {
  ledger: { total: UsageAmount; ledgerDays: { first: string | null; last: string | null } };
  closes: { closes: number[]; next: FinishedCursor | null };
  merged: { merged: number };
  peak: { peak: number };
  crew: { crew: CrewRow[]; next: CrewCursor | null };
  decisions: { kept: number; changed: number; next: ResolutionCursor | null };
};
export type WrappedStepAnswer = WrappedParts[keyof WrappedParts];

/** Where steps are read: the record process, or the caller's own thread where the host has none. */
export type WrappedStepRead = (step: WrappedStep) => WrappedStepAnswer | Promise<WrappedStepAnswer>;

/** How much one step of finished tasks, of crew time and of decisions reads. */
export const WRAPPED_STEP_SIZES = { tasks: 1_000, records: 50_000, cards: 250 };

/**
 * One period's Wrapped numbers, read a step at a time so that no single
 * read nears the record process's answer limit and its other reads, a
 * task's start among them, go between two steps. The slices' parts add up
 * to what one whole read answers. The ledger total and the finished tasks
 * come from the usage store by the summary's own rules, so the estimate and
 * the finished count are the ones Usage shows.
 */
export async function usageWrapped(
  read: WrappedStepRead,
  query: UsageWrappedQuery,
  options: { now: number; names: UsageNames; sizes?: typeof WRAPPED_STEP_SIZES },
): Promise<UsageWrapped> {
  const { now, sizes = WRAPPED_STEP_SIZES } = options;
  const from = wrappedStart(query.period, now);
  const step = async <P extends keyof WrappedParts>(
    asked: Extract<WrappedStep, { part: P }>,
  ): Promise<WrappedParts[P]> => (await read(asked)) as WrappedParts[P];

  const { total, ledgerDays } = await step<"ledger">({ part: "ledger", from });
  const closes: number[] = [];
  for (let after: FinishedCursor | null = null; ; ) {
    const slice: WrappedParts["closes"] = await step<"closes">({
      part: "closes",
      from,
      after,
      tasks: sizes.tasks,
    });
    for (const at of slice.closes) closes.push(at);
    if (!slice.next) break;
    after = slice.next;
  }
  const { merged } = await step<"merged">({ part: "merged", from });
  const { peak } = await step<"peak">({ part: "peak", from });
  const crewByModel = new Map<string, CrewRow>();
  for (let after: CrewCursor | null = null; ; ) {
    const slice: WrappedParts["crew"] = await step<"crew">({
      part: "crew",
      from,
      after,
      records: sizes.records,
    });
    for (const row of slice.crew) {
      const key = JSON.stringify([row.provider, row.model]);
      crewByModel.set(key, { ...row, ms: row.ms + (crewByModel.get(key)?.ms ?? 0) });
    }
    if (!slice.next) break;
    after = slice.next;
  }
  const decisions = { made: 0, kept: 0, changed: 0 };
  for (let after: ResolutionCursor | null = null; ; ) {
    const slice: WrappedParts["decisions"] = await step<"decisions">({
      part: "decisions",
      from,
      after,
      cards: sizes.cards,
    });
    decisions.kept += slice.kept;
    decisions.changed += slice.changed;
    if (!slice.next) break;
    after = slice.next;
  }
  decisions.made = decisions.kept + decisions.changed;

  const firstClose = closes[0];
  const lastClose = closes[closes.length - 1];
  // The period's recorded days: a ledger day or a finished task's local day.
  // Dates as YYYY-MM-DD compare in calendar order.
  const recorded = [
    ledgerDays.first,
    ledgerDays.last,
    ...(firstClose === undefined ? [] : [localDate(firstClose)]),
    ...(lastClose === undefined ? [] : [localDate(lastClose)]),
  ]
    .filter((day): day is string => day !== null)
    .sort();
  const firstDay = recorded[0];
  const lastDay = recorded[recorded.length - 1];
  // All time starts on the first recorded day.
  const since =
    from ??
    (firstDay === undefined ? null : localDayStart(new Date(`${firstDay}T00:00:00`).getTime()));
  const byDay = new Map<string, number>();
  for (const at of closes) byDay.set(localDate(at), (byDay.get(localDate(at)) ?? 0) + 1);
  const days =
    since === null
      ? []
      : localDates(since, Math.max(now, lastClose ?? now)).map((date) => ({
          date,
          finished: byDay.get(date) ?? 0,
        }));

  const weekdays = [0, 0, 0, 0, 0, 0, 0];
  for (const at of closes) {
    const weekday = new Date(at).getDay();
    weekdays[weekday] = (weekdays[weekday] ?? 0) + 1;
  }
  const most = Math.max(...weekdays);
  const run = longestRun(days.map((day) => day.finished));

  const crew = [...crewByModel.values()];
  const crewMs = crew.reduce((sum, row) => sum + row.ms, 0);
  const named = crew
    .filter((row): row is CrewRow & { model: string } => row.model !== null && row.ms > 0)
    .sort((a, b) => b.ms - a.ms || keyOf(a).localeCompare(keyOf(b)));
  const shares = wholeShares(named.map((row) => row.ms));
  const models = named.map(
    (row, index): UsageWrappedModel => ({
      provider: row.provider,
      providerName: row.provider === null ? null : options.names.provider(row.provider),
      model: row.model,
      name:
        row.provider === null
          ? row.model
          : options.names.model({ provider: row.provider, id: row.model }),
      share: shares[index] ?? 0,
    }),
  );

  return {
    query,
    since,
    at: now,
    ...(firstDay === undefined ? {} : { firstDay }),
    ...(lastDay === undefined ? {} : { lastDay }),
    ...(closes.length > 0 ? { finished: closes.length } : {}),
    ...(merged > 0 ? { merged } : {}),
    ...(decisions.made > 0 ? { decisions } : {}),
    ...(closes.length > 0 ? { bestDay: weekdays.indexOf(most) } : {}),
    models,
    ...(total.counted > 0 ? { tokens: usageTokens(total) } : {}),
    ...(total.cost === null ? {} : { cost: total.cost }),
    ...(crewMs > 0 ? { crewMs } : {}),
    ...(peak > 0 ? { peakCrew: peak } : {}),
    ...(run > 0 ? { longestRunDays: run } : {}),
    days,
  };
}

/** Reads one step from the record. */
export function readWrappedStep(usage: UsageStore, step: WrappedStep): WrappedStepAnswer {
  const db = usage.database;
  switch (step.part) {
    case "ledger":
      return usage.wrappedLedger(step.from);
    case "closes":
      return usage.finishedPage(step.from, step.after, step.tasks);
    case "merged":
      return { merged: mergedSince(db, step.from) };
    case "peak":
      return { peak: peakCrew(db, step.from, FIRSTMATE_USAGE_TASK_ID) };
    case "crew":
      return crewTime(db, step.from, step.after, step.records);
    case "decisions":
      return decisionsSince(db, step.from, step.after, step.cards);
  }
}

/**
 * A slice of the cards the captain answered in the period with one of the
 * choices they offered, as the closing offer showed them
 * (`resolutionHeadsPage`), each kept or changed (`keptRecommendation`). A choice the first mate, a
 * crewmate or the app made is no answer of the captain's, nor is a card put
 * away, read or withdrawn, even with a reason spelled like one of its
 * actions (`declaredChoice`).
 * Only a card that reads as a decision counts (`cardPresentation`): one the
 * host authored, such as a stalled task's Nudge or an approval, is an
 * attention the crew recommended nothing on.
 */
function decisionsSince(
  db: AppDatabase,
  from: number | null,
  after: ResolutionCursor | null,
  cards: number,
): WrappedParts["decisions"] {
  const cardOf = (cardId: string): { author: Card["author"]; answers?: CardAnswer[] } | null => {
    // i18n-exempt: SQL, never shown to a person
    const row = prepared(db, "SELECT author, answers_json FROM cards WHERE id = ?").get(cardId) as
      | { author: Card["author"]; answers_json: string | null }
      | undefined;
    if (!row) return null;
    if (!row.answers_json) return { author: row.author };
    try {
      const parsed = cardAnswersSchema.safeParse(JSON.parse(row.answers_json));
      return parsed.success ? { author: row.author, answers: parsed.data } : { author: row.author };
    } catch {
      // An unreadable answer row reads as no answers, as every other card reader takes it.
      return { author: row.author };
    }
  };
  // The body the captain answered: the closing offer's as shown, else the
  // card's own. Read only for a card with a changed answer, so the heads
  // stay without words.
  const shownBody = (head: ResolutionHead): string => {
    const offered = head.offerId
      ? (prepared(
          db,
          // i18n-exempt: SQL, never shown to a person
          `SELECT json_extract(payload_json, '$.body') AS body FROM card_observations
           WHERE id = ? AND card_id = ? AND kind = 'offer' AND json_valid(payload_json)`,
        ).get(head.offerId, head.cardId) as { body: unknown } | undefined)
      : undefined;
    if (typeof offered?.body === "string") return offered.body;
    // i18n-exempt: SQL, never shown to a person
    const own = prepared(db, "SELECT body FROM cards WHERE id = ?").get(head.cardId) as
      | { body: string }
      | undefined;
    return own?.body ?? "";
  };
  let kept = 0;
  let changed = 0;
  const { heads, next } = new CardStore(db).resolutionHeadsPage(from ?? 0, after, cards);
  for (const head of heads) {
    const action = declaredChoice(head.ending, head.actions);
    if (action === undefined) continue;
    const card = cardOf(head.cardId);
    if (!card || cardPresentation({ author: card.author, actions: head.actions }) !== "decision")
      continue;
    const verdict = keptRecommendation({
      action,
      actions: head.actions,
      ...(card.answers ? { answers: card.answers } : {}),
      proposed: card.answers?.some((answer) => answer.changed)
        ? proposedQuestions(shownBody(head))
        : new Set(),
    });
    if (verdict === true) kept++;
    else if (verdict === false) changed++;
  }
  return { kept, changed, next };
}

/** Changes whose receipt says they merged at or after `from`, dated by the receipt, else the row's last write. */
function mergedSince(db: AppDatabase, from: number | null): number {
  return (
    prepared(
      db,
      // i18n-exempt: SQL, never shown to a person
      `SELECT COUNT(*) AS n FROM changes
       WHERE json_extract(receipt_json, '$.outcome') = 'merged'
         AND (@from IS NULL OR COALESCE(json_extract(receipt_json, '$.at'), updated_at) >= @from)`,
    ).get({ from }) as { n: number }
  ).n;
}

type CrewRow = { provider: string | null; model: string | null; ms: number };

/** The last ledger record a slice of crew time read, in the task index's order. */
type CrewCursor = { taskId: string; at: number; id: number };

/**
 * Crew time by model: for each task, the time from one model response to
 * its next, each gap counted up to `CREW_GAP_MS`, and given to the model of
 * the response that ended it. A task's first response in the period has no
 * gap before it, so it adds nothing.
 *
 * A slice starts on the last record of the slice before it, never past it:
 * that record is what the next one's gap is measured from, and its own gap,
 * counted by the slice it ended, is unknown here and adds nothing.
 */
function crewTime(
  db: AppDatabase,
  from: number | null,
  after: CrewCursor | null,
  records: number,
): WrappedParts["crew"] {
  const start = after ?? { taskId: "", at: 0, id: 0 };
  const next = prepared(
    db,
    // i18n-exempt: SQL, never shown to a person
    `SELECT task_id AS taskId, at, id FROM usage_events
     WHERE (task_id, at, id) >= (@taskId, @at, @id)
     ORDER BY task_id, at, id LIMIT 1 OFFSET @records`,
  ).get({ ...start, records }) as CrewCursor | undefined;
  const crew = prepared(
    db,
    // i18n-exempt: SQL, never shown to a person
    `WITH gaps AS (
       SELECT provider, model, at - LAG(at) OVER (PARTITION BY task_id ORDER BY at, id) AS gap
       FROM usage_events
       WHERE (task_id, at, id) >= (@taskId, @at, @id)
         AND (task_id, at, id) <= (@endTask, @endAt, @endId)
         AND (@from IS NULL OR at >= @from)
     )
     SELECT provider, model, SUM(MIN(gap, @cap)) AS ms
     FROM gaps WHERE gap IS NOT NULL
     GROUP BY provider, model`,
  ).all({
    ...start,
    // SQLite orders any blob after every text, so the last slice keeps a bound the index can seek.
    endTask: next?.taskId ?? Buffer.alloc(0),
    endAt: next?.at ?? 0,
    endId: next?.id ?? 0,
    from,
    cap: CREW_GAP_MS,
  }) as CrewRow[];
  return { crew, next: next ?? null };
}

/**
 * The most tasks on the record, the first mate's own conversation aside,
 * with a model response in one `PEAK_CREW_WINDOW_MS` window.
 */
function peakCrew(db: AppDatabase, from: number | null, firstmate: string): number {
  const row = prepared(
    db,
    // i18n-exempt: SQL, never shown to a person
    `SELECT MAX(n) AS peak FROM (
       SELECT COUNT(DISTINCT e.task_id) AS n
       FROM usage_events e JOIN tasks t ON t.id = e.task_id
       WHERE e.task_id <> @firstmate AND (@from IS NULL OR e.at >= @from)
       GROUP BY e.at / CAST(@window AS INTEGER)
     )`,
  ).get({ from, firstmate, window: PEAK_CREW_WINDOW_MS }) as { peak: number | null };
  return row.peak ?? 0;
}

function keyOf(row: CrewRow): string {
  return `${row.provider ?? ""}/${row.model ?? ""}`;
}
