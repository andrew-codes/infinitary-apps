/**
 * What a model holds after reading the first mate's contexts in order, read
 * by the rule a complete context's `delivery` words state (`DELIVERY_COMPLETE`,
 * and after a fold `DELIVERY_COMPACT`,
 * docs/orchestrator-contract.md "What a context carries"). It is written from
 * those words, never from `ContextDelivery`, so a test that compares what it
 * holds with the facts as they stand checks what the model can read back.
 */

export type HeldContext = Record<string, unknown>;

/** The field each row section names its rows by, as the first mate's context renders them. */
export const CONTEXT_ROW_IDS: Readonly<Record<string, string>> = {
  repos: "repo_id",
  crew: "task_id",
  firstmate_tasks: "task_id",
  open_cards: "card_id",
  open_asks: "ask_id",
  schedules: "id",
  backlog: "project",
};

/** The section that holds each row section's lines in the compact context after a fold. */
export const CONTEXT_LINES: Readonly<Record<string, string>> = {
  crew: "crew_lines",
  open_cards: "open_card_lines",
  open_asks: "open_ask_lines",
};

type Row = Record<string, unknown>;

/** The projects a compact context names in `project_scopes` in place of their rows in `repos`. */
export function projectRows(context: HeldContext): Row[] {
  return ((context.project_scopes as { projects?: Row[] } | undefined)?.projects ?? []).filter(
    (row) => "delivery" in row,
  );
}

/**
 * The standing directions as a reader takes them from either form: a new conversation's text,
 * its rules then one JSON object a line, or the table after a fold, an empty cell being a
 * field the direction lacks.
 */
export function readDirections(section: unknown): { rules: string; rows: Row[] } {
  if (typeof section === "string") {
    const lines = section.split("\n");
    const isRow = (line: string) => line.startsWith("{");
    return {
      rules: lines.filter((line) => !isRow(line)).join("\n"),
      rows: lines.filter(isRow).map((line) => JSON.parse(line) as Row),
    };
  }
  const { note, rows = [] } = section as { note: string; rows?: Row[] };
  return {
    rules: note,
    rows: rows.map((cells) => {
      const row: Row = {};
      const heard: Row = {};
      for (const [name, value] of Object.entries(cells)) {
        if (value === "") continue;
        if (name.startsWith("heard_")) heard[name.slice("heard_".length)] = value;
        else row[name] = value;
      }
      if (row.heard !== false) row.heard = { from: row.heard, ...heard };
      return row;
    }),
  };
}

/** The field a section's lines name their row by, where not by its id. */
export const CONTEXT_LINE_IDS: Readonly<Record<string, string>> = { crew: "key" };

/** Row sections that add new rows as they come, their oldest leaving unannounced. */
export const CONTEXT_ROLLING: readonly string[] = ["recent_fleet_outcomes"];

/** Facts of one input alone: the next input's own replace them, or they are gone. */
export const CONTEXT_TURN_ONLY: readonly string[] = [
  "delivery",
  "as_of",
  "knowledge",
  "captain_resolutions",
  "thread_activity",
  "visible_card_hint",
  "about",
  "captain_at",
  "recovery",
];

export type ContextShape = {
  ids: Readonly<Record<string, string>>;
  rolling: readonly string[];
  lines?: Readonly<Record<string, string>>;
  lineIds?: Readonly<Record<string, string>>;
  turnOnly: readonly string[];
};

const FIRST_MATE: ContextShape = {
  ids: CONTEXT_ROW_IDS,
  rolling: CONTEXT_ROLLING,
  lines: CONTEXT_LINES,
  lineIds: CONTEXT_LINE_IDS,
  turnOnly: CONTEXT_TURN_ONLY,
};

type RowChange = { changed?: Record<string, unknown>[]; removed?: string[] };

function isRowChange(value: unknown): value is RowChange {
  return (
    value !== null &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    Object.keys(value).every((key) => key === "changed" || key === "removed")
  );
}

/**
 * Read one decoded context on top of what is held: a complete one replaces
 * it; a changes one replaces whole sections, drops removed ids and sections,
 * and lays each changed row's fields over the held row with the same id, or
 * over nothing for a row it does not hold, a field given as an empty string
 * leaving it. A changed or removed row takes the place of its line.
 */
export function readContext(
  held: HeldContext,
  context: HeldContext,
  shape: ContextShape = FIRST_MATE,
): HeldContext {
  if (String(context.delivery ?? "").startsWith("complete")) return { ...context };
  const next: HeldContext = Object.fromEntries(
    Object.entries(held).filter(([name]) => !shape.turnOnly.includes(name)),
  );
  for (const name of (context.removed_sections as string[] | undefined) ?? []) delete next[name];
  for (const [name, value] of Object.entries(context)) {
    if (name === "removed_sections") continue;
    const id = shape.ids[name];
    const rolling = shape.rolling.includes(name);
    if ((!id && !rolling) || !isRowChange(value)) {
      next[name] = value;
      continue;
    }
    const prior = Array.isArray(next[name]) ? (next[name] as Record<string, unknown>[]) : [];
    const rows = id ? prior.filter((row) => !value.removed?.includes(String(row[id]))) : [...prior];
    for (const row of value.changed ?? []) {
      const at = id ? rows.findIndex((was) => was[id] === row[id]) : -1;
      const merged: Record<string, unknown> = { ...(at < 0 ? {} : rows[at]), ...row };
      for (const [field, given] of Object.entries(row)) if (given === "") delete merged[field];
      if (at < 0) rows.push(merged);
      else rows[at] = merged;
    }
    next[name] = rows;
    const lines = shape.lines?.[name];
    if (!id || !lines || !Array.isArray(next[lines])) continue;
    const lineId = shape.lineIds?.[name] ?? id;
    const gone = new Set([
      ...(value.removed ?? []),
      ...(value.changed ?? []).map((row) => String(row[lineId])),
    ]);
    const left = (next[lines] as Record<string, unknown>[]).filter(
      (line) => !gone.has(String(line[lineId])),
    );
    if (left.length > 0) next[lines] = left;
    else delete next[lines];
  }
  return next;
}

/** What a model holds after reading these decoded contexts in order. */
export function readContexts(
  contexts: readonly HeldContext[],
  shape: ContextShape = FIRST_MATE,
): HeldContext {
  return contexts.reduce<HeldContext>((held, context) => readContext(held, context, shape), {});
}
