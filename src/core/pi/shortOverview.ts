import type { TaskQueryRow } from "../tasks/taskQuery";

/**
 * A by-key row with each fact said once, for the first mate, which reads
 * hundreds of overviews a day: every field is as the record has it, or in
 * `named` because its whole takes a `field` read, or left out as empty. A
 * crewmate's command parses the full row again (`shapeTasksKeyOverview`), so
 * only the first mate gets this form (docs/task-record.md, "By-key closing
 * resolution"). With `offerInCard` the card stays for the caller to name as the
 * body the captain chose from.
 */
export function shortOverview(
  row: Readonly<Record<string, unknown>>,
  offerInCard = false,
): {
  row: Record<string, unknown>;
  named: string[];
} {
  const short: Record<string, unknown> = {};
  const named: string[] = [];
  for (const [field, value] of Object.entries(row)) {
    // A null first tag says no tag holds the commit; an absent one says nobody looked.
    if (isEmpty(value) && !(field === "first_tag" && value === null)) continue;
    const said = field === "card" && offerInCard ? value : shortField(field, value, row);
    if (said !== undefined) short[field] = said;
    if (said !== value) named.push(field);
  }
  return { row: short, named };
}

const ELSEWHERE: ReadonlySet<string> = new Set(["sessions", "evidence_folder", "computer"]);

/** The field's shorter form, the same value when it has none, or undefined when only a field read gives it. */
function shortField(
  field: string,
  value: unknown,
  row: Readonly<Record<string, unknown>>,
): unknown {
  if (ELSEWHERE.has(field)) return undefined;
  if (field === "card") return isEmpty(row.card_words) ? value : undefined;
  if (field === "time") return timeLine(value as NonNullable<TaskQueryRow["time"]>);
  if (field === "policies") return policyValues(value);
  if (field === "resolution") return shortResolution(value as Fields);
  if (field === "decisions") return decisionsOnce(value, row.resolution);
  return value;
}

type Fields = Readonly<Record<string, unknown>>;

const isFields = (value: unknown): value is Fields =>
  typeof value === "object" && value !== null && !Array.isArray(value);

function isEmpty(value: unknown): boolean {
  if (value === undefined || value === null || value === "") return true;
  if (Array.isArray(value)) return value.length === 0;
  return isFields(value) && Object.keys(value).length === 0;
}

const same = (one: unknown, other: unknown): boolean =>
  JSON.stringify(one) === JSON.stringify(other);

const MINUTE_MS = 60_000;

/** Each lane that took a minute or more, as `working 3h05m, checks 12m`. */
function timeLine(time: NonNullable<TaskQueryRow["time"]>): string {
  const lanes = time.lanes
    .filter((lane) => lane.totalMs >= MINUTE_MS)
    .map((lane) => {
      const minutes = Math.floor(lane.totalMs / MINUTE_MS);
      const hours = Math.floor(minutes / 60);
      const rest = minutes % 60;
      return `${lane.lane} ${hours ? `${hours}h${String(rest).padStart(2, "0")}m` : `${rest}m`}`;
    });
  // i18n-exempt: served to the first mate in English
  return lanes.join(", ") || "under a minute";
}

/** Each policy's value without where it came from; a direction behind one stays, since it bounds what the value allows. */
function policyValues(policies: unknown): unknown {
  if (!isFields(policies)) return policies;
  return Object.fromEntries(
    Object.entries(policies).map(([name, policy]) => {
      if (!isFields(policy) || !("value" in policy)) return [name, policy];
      const { value, direction } = policy;
      return [name, isEmpty(direction) ? value : { value, direction }];
    }),
  );
}

/** What only the app reads of a closing card: picture files, digests and the ids of its offer. */
const CARD_BOOKKEEPING: ReadonlySet<string> = new Set([
  "pictures",
  "fingerprint",
  "lifecycleId",
  "offerId",
  "meta",
  "generation",
]);

/** The closing choice whole, with what its card and offer share said once, in the offer. */
function shortResolution(resolution: Fields): Fields {
  const { card, offer, ...rest } = resolution;
  const offered = isFields(offer) ? closingCard(offer) : undefined;
  const shown = isFields(card) ? closingCard(card) : undefined;
  const own =
    shown &&
    Object.fromEntries(
      Object.entries(shown).filter(([field, value]) => !offered || !same(offered[field], value)),
    );
  const short = {
    ...rest,
    ...(offered ? { offer: offered } : {}),
    ...(own && !isEmpty(own) ? { card: own } : {}),
  };
  return same(short, resolution) ? resolution : short;
}

function closingCard(card: Fields): Fields {
  return Object.fromEntries(
    Object.entries(card)
      .filter(([field, value]) => !CARD_BOOKKEEPING.has(field) && !isEmpty(value))
      .map(([field, value]) => [field, field === "risk" ? riskLevels(value) : value]),
  );
}

/** A risk assessment's level for each dimension; the sentence behind each is in the whole. */
function riskLevels(risk: unknown): unknown {
  if (!isFields(risk)) return risk;
  if (typeof risk.level === "string") return risk.level;
  return Object.fromEntries(Object.entries(risk).map(([name, value]) => [name, riskLevels(value)]));
}

/** The decision that closed the task, without the answers its resolution holds whole. */
function decisionsOnce(decisions: unknown, resolution: unknown): unknown {
  if (!Array.isArray(decisions) || !isFields(resolution) || isEmpty(resolution.answers))
    return decisions;
  const closing = isFields(resolution.card) ? resolution.card.id : undefined;
  let repeated = false;
  const once = decisions.map((decision: unknown) => {
    const data = isFields(decision) ? decision.data : undefined;
    if (
      !isFields(decision) ||
      !isFields(data) ||
      closing === undefined ||
      data.cardId !== closing ||
      data.action !== resolution.action ||
      !same(data.answers, resolution.answers)
    )
      return decision;
    repeated = true;
    // i18n-exempt: served to the first mate in English
    return { ...decision, data: { ...data, answers: "in resolution" } };
  });
  return repeated ? once : decisions;
}

/** A record as JSON with one field a line and no indentation. */
export function fieldLines(row: Readonly<Record<string, unknown>>): string {
  const lines = Object.entries(row)
    .filter(([, value]) => value !== undefined)
    .map(([field, value]) => `${JSON.stringify(field)}:${JSON.stringify(value)}`);
  return `{${lines.join(",\n")}}`;
}
