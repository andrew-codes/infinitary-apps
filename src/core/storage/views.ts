import { taskFeedKind } from "@shared/feed";
import { type PanelSignInName, panelNamer, panelSignInNameSchema } from "@shared/panelSignIns";
import {
  READER_HOLD,
  SQL_AGENT_VIEWS,
  type SQL_VIEWS,
  SQL_VIEWS_MAJOR,
  SQL_VIEWS_MINOR,
  type SqlAgentViewName,
} from "@shared/sql";
import { z } from "zod";
import { RUN_CARD_PREFIX } from "../orchestrator/cardIds";
import { taskFeedLine } from "../tasks/taskFeed";
import type { TaskEvent } from "./taskEventStore";
import type { TaskRecord } from "./taskRecords";

/**
 * The published views of the app's record (plugin data surface, Phase B;
 * docs/ui-plugins.md "The record, through SQL"). The ONLY writer of view
 * SQL: a plugin's query reaches these names and nothing else, so the tables
 * can keep migrating underneath while the views stay the contract.
 *
 * Every name carries its version and is queried exactly as written
 * (`v_usage_v1`; captain's B5 b - no plain name, no aliasing). What moves a
 * view, and how:
 *
 * - ADDITIVE (a new column, a new view, a wider type, a new row kind):
 *   change the SELECT here, add the column to its pinned list below, and
 *   bump SQL_VIEWS_MINOR (src/shared/sql.ts). The name stays.
 * - BREAKING (a column removed, renamed or retyped; a row's meaning
 *   changed; a view removed): ship the new shape as `_v<N+1>` beside the
 *   old one, bump SQL_VIEWS_MAJOR, and keep the old view published for two
 *   releases before dropping it, with the release that retires it named in
 *   its entry's comment. Most breaks can be made additive (keep `cost`, add
 *   `cost_usd`); a new major is the exception its migration justifies.
 *
 * Views are derived, so they are re-created rather than altered: `migrate`
 * (db.ts) says when an open drops and builds them, so an edit here reaches
 * an existing database without a hand-written migration.
 *
 * `v_feed_v1`'s lines are authored by the same function the feed read uses
 * (`taskFeedLine`), registered as SQL functions on every connection that
 * reads the views (`registerViewFunctions`), so a panel's feed can never say
 * something the app's own feed does not, save one thing: a line naming a
 * Claude account by its sign-in email names it as a panel's quota read
 * does ("Account 2"), in `v_feed_v1` and `v_task_events_v1` alike.
 */

export type PublishedView = {
  name: (typeof SQL_VIEWS)[number];
  /** The pinned column list, in order. Changing it is a contract change. */
  columns: readonly string[];
  select: string;
};

/** A task-less usage row is the Firstmate's own conversation (orchestrator/homeFirstmate.ts). */
const FIRSTMATE_TASK_ID = "firstmate";

const SLOT_VALUES = "('premium', 'high', 'medium', 'low')";

const LATEST_SNAPSHOT = "(SELECT MAX(id) FROM quota_snapshots)";

/** What `fm_panel_names` reads: the latest quota reading's `panelSignInNames`. */
// i18n-exempt: SQL, never shown to a person
const PANEL_SIGN_IN_NAMES = `(SELECT json_extract(json, '$.panelSignInNames') FROM quota_snapshots WHERE id = ${LATEST_SNAPSHOT})`;

/**
 * `v_tasks_v1.basis`, written in place of this marker when the views are
 * made: the basis's own row (INF-1296 piece 2), or, on a database opened
 * only through a version before that table, the shape field it was saved in.
 */
const BASIS_COLUMN = "/* basis */";
const BASIS_FROM_REFERENCES =
  "(SELECT b.ref FROM task_references b WHERE b.task_id = t.id AND b.kind = 'basis')";
const BASIS_FROM_SHAPE = "json_extract(t.shape_json, '$.basis')";
const DELIVERABLE_COLUMN = "/* task deliverable */";
const RIGOR_COLUMN = "/* task rigor */";

/**
 * `v_placements_v1`'s source, written in place of these markers when the
 * views are made: the task's execution row (INF-1296 piece 3), or, on a
 * database opened only through a version before that table, the task row
 * that held the placement.
 */
const PLACEMENT_TABLE = "/* placement table */";

/**
 * How a task delivers, written in place of this marker when the views are
 * made: its change evidence row (INF-1296 piece 4), or, on a database
 * opened only through a version before that table, its delivery column.
 */
const DELIVERY_MODE = "/* delivery mode */";
const MODE_FROM_EVIDENCE =
  "(SELECT COALESCE(x.mode, json_extract(x.evidence_json, '$.mode')) FROM task_delivery_evidence x WHERE x.task_id = t.id)";
const MODE_FROM_COLUMN = "json_extract(t.delivery_json, '$.mode')";
const PLACEMENT_TASK = "/* placement task */";

/**
 * A repository's rigor as new tasks take it, written in place of this marker
 * when the views are made: the rigor its own `.infinitary/settings.json`
 * applied over the saved column (docs/project-files.md, "Settings"), or, on
 * a database opened only through a version before that column, the saved
 * column alone.
 */
// i18n-exempt: SQL, never shown
const REPO_RIGOR = "/* repo rigor */";
// i18n-exempt: SQL, never shown
const RIGOR_WITH_FILE = "COALESCE(json_extract(file_settings_json, '$.settings.rigor'), rigor)";

/**
 * `v_task_time_v1`'s source, written in place of this marker when the views
 * are made: the kept totals' table, or, on a database opened only through a
 * version before it, an empty row set with its columns.
 */
// i18n-exempt: SQL, never shown
const TIME_TABLE = "/* task time totals */";
/**
 * `v_task_tags_v1`'s source, written in place of this marker when the views
 * are made: each task's tag rows with the tag's name, or, on a database
 * opened only through a version before the tags' tables, an empty row set
 * with its columns.
 */
// i18n-exempt: SQL, never shown
const TAG_ROWS = "/* task tag rows */";
// i18n-exempt: SQL, never shown
const TAG_ROWS_FROM_TABLES = `SELECT g.task_id AS task_id, t.key AS key, p.name AS tag, g.state AS state, g.at AS at
FROM task_tags g
JOIN tasks t ON t.id = g.task_id
JOIN project_tags p ON p.id = g.tag_id AND p.project_id = t.project_id`;
const NO_TAG_ROWS =
  // i18n-exempt: SQL, never shown
  "SELECT NULL AS task_id, NULL AS key, NULL AS tag, NULL AS state, NULL AS at WHERE 0";

/**
 * The values an agent's form of a view holds back (`agentViewSql`), written
 * in place of these markers: as stored in the published view, and in the
 * agents' form as `readerWords` when an unsafe data reader wrote them.
 */
const TASK_TITLE = "/* task title */";
const TASK_GOAL = "/* task goal */";
const TASK_BRANCH = "/* task branch */";
const EVENT_TEXT = "/* event text */";
const USAGE_TITLE = "/* usage title */";

/**
 * The card views' columns a database opened only through a version before
 * them lacks, written in place of these markers when the views are made:
 * the column, or a null of its place (`storedViews`). The views exist from
 * migration 42, after the cards' author and the messages' table.
 */
const CARD_MODEL = "/* card model */";
const CARD_ANSWERS = "/* card answers */";
/** The card a captain message was typed under (migration 89). */
const TYPED_CARD = "/* typed card */";
/** A card's words an agent's form holds back on a reader's card, as `TASK_TITLE` and its kind. */
const CARD_TITLE = "/* card title */";
const CARD_ACTION = "/* card action */";
const CARD_ACTION_LABEL = "/* card action label */";
const ANSWER_QUESTION = "/* answer question */";
const ANSWER_VALUE = "/* answer value */";
const ANSWER_LABEL = "/* answer label */";
const THREAD_TEXT = "/* thread text */";
const MESSAGE_TEXT = "/* message text */";

const NO_TIME_TOTALS =
  // i18n-exempt: SQL, never shown
  "(SELECT NULL AS task_id, NULL AS lane, NULL AS total_ms, NULL AS from_at, NULL AS to_at WHERE 0)";

export const PUBLISHED_VIEWS: readonly PublishedView[] = [
  {
    name: "v_placements_v1",
    columns: [
      "task_id",
      "committed_at",
      "computer_id",
      "computer_name",
      "reservation",
      "snapshot_json",
    ],
    select: `SELECT ${PLACEMENT_TASK} AS task_id,
      json_extract(placement_json, '$.snapshot.at') AS committed_at,
      json_extract(placement_json, '$.snapshot.computerId') AS computer_id,
      json_extract(placement_json, '$.snapshot.computerName') AS computer_name,
      json_extract(placement_json, '$.reservation') AS reservation,
      json_remove(json_extract(placement_json, '$.snapshot'), '$.origin') AS snapshot_json
      FROM ${PLACEMENT_TABLE} WHERE placement_json IS NOT NULL`,
  },
  {
    name: "v_version_v1",
    columns: ["version", "major", "minor"],
    select: `SELECT '${SQL_VIEWS_MAJOR}.${SQL_VIEWS_MINOR}' AS version, ${SQL_VIEWS_MAJOR} AS major, ${SQL_VIEWS_MINOR} AS minor`,
  },
  {
    // The board's row, from the record. Provider, model and tier come from
    // the task's newest routing decision that chose a model - `tier` is the
    // slot it was SERVED at, the board's rule (router.ts servedSlots).
    // `basis` is the task the work builds on as the record names it (a key
    // or an id), the same string `tasks.detail` and the export carry.
    name: "v_tasks_v1",
    columns: [
      "task_id",
      "key",
      "project_key",
      "parent_id",
      "kind",
      "status",
      "activity",
      "closed_reason",
      "title",
      "goal",
      "priority",
      "repo_name",
      "branch",
      "assignee",
      "model",
      "provider",
      "tier",
      "deliverable",
      "rigor",
      "delivery",
      "created_at",
      "updated_at",
      "started_at",
      "closed_at",
      "basis",
    ],
    select: `SELECT
  t.id AS task_id,
  t.key AS key,
  p.key AS project_key,
  t.parent_id AS parent_id,
  t.kind AS kind,
  t.status AS status,
  t.activity AS activity,
  t.closed_reason AS closed_reason,
  ${TASK_TITLE} AS title,
  ${TASK_GOAL} AS goal,
  t.priority AS priority,
  r.name AS repo_name,
  ${TASK_BRANCH} AS branch,
  t.assignee AS assignee,
  d.model AS model,
  d.provider AS provider,
  CASE WHEN COALESCE(d.served, d.bucket) IN ${SLOT_VALUES} THEN COALESCE(d.served, d.bucket) END AS tier,
  ${DELIVERABLE_COLUMN} AS deliverable,
  ${RIGOR_COLUMN} AS rigor,
  ${DELIVERY_MODE} AS delivery,
  t.created_at AS created_at,
  t.updated_at AS updated_at,
  t.started_at AS started_at,
  t.closed_at AS closed_at,
  ${BASIS_COLUMN} AS basis
FROM tasks t
LEFT JOIN projects p ON p.id = t.project_id
LEFT JOIN repos r ON r.id = t.repo_id
LEFT JOIN routing_decisions d ON d.id = (
  SELECT id FROM routing_decisions
  WHERE task_id = t.id AND provider IS NOT NULL
  ORDER BY at DESC, id DESC LIMIT 1
)`,
  },
  {
    // A task's timeline as the record pane shows it: the capture machinery
    // (`decided`, R2) is not the captain's history, and no row's data
    // payload is published. A Claude sign-in email is written as its
    // account's name, as in `v_feed_v1`.
    name: "v_task_events_v1",
    columns: ["task_id", "key", "at", "kind", "text", "feed"],
    select: `SELECT
  e.task_id AS task_id,
  t.key AS key,
  e.at AS at,
  e.kind AS kind,
  ${EVENT_TEXT} AS text,
  e.feed AS feed
FROM task_events e
JOIN tasks t ON t.id = e.task_id
WHERE e.kind <> 'decided'`,
  },
  {
    // One row per model request on Pi, per turn and served model on Claude
    // (per turn alone before migration 66), as the ledger recorded it. A
    // cost the session could not price is null, where an older row may
    // hold 0 that proves nothing. The Firstmate's own burn
    // is its own row, keyed FIRSTMATE. The account is named as a panel's
    // quota read names it (`panelAccountLabel`), from the latest quota
    // reading: never by its internal id, and never by `accountLabel`, which
    // for a Claude account is its sign-in email.
    name: "v_usage_v1",
    columns: [
      "id",
      "at",
      "task_id",
      "key",
      "title",
      "status",
      "activity",
      "provider",
      "model",
      "account_label",
      "input",
      "output",
      "cache_read",
      "cache_write",
      "cost",
    ],
    select: `WITH labels AS MATERIALIZED (
  SELECT json_extract(p.value, '$.accountId') AS account_id,
         MAX(json_extract(p.value, '$.panelAccountLabel')) AS label
  FROM quota_snapshots q, json_each(q.json, '$.providers') p
  WHERE q.id = ${LATEST_SNAPSHOT} AND json_extract(p.value, '$.accountId') IS NOT NULL
  GROUP BY json_extract(p.value, '$.accountId')
)
SELECT
  u.id AS id,
  u.at AS at,
  u.task_id AS task_id,
  CASE WHEN u.task_id = '${FIRSTMATE_TASK_ID}' THEN 'FIRSTMATE' ELSE t.key END AS key,
  ${USAGE_TITLE} AS title,
  t.status AS status,
  t.activity AS activity,
  u.provider AS provider,
  u.model AS model,
  l.label AS account_label,
  u.input AS input,
  u.output AS output,
  u.cache_read AS cache_read,
  u.cache_write AS cache_write,
  u.cost AS cost
FROM usage_events u
LEFT JOIN tasks t ON t.id = u.task_id
LEFT JOIN labels l ON l.account_id = u.account_id`,
  },
  {
    // What `feed.recent` renders: the feed-worthy timeline rows, authored
    // by the app's own feed function, and the task-less activity lines,
    // each Claude sign-in email written as the name a panel's quota read
    // gives its account (`fm_panel_names`).
    name: "v_feed_v1",
    columns: ["at", "kind", "text", "task_key"],
    select: `SELECT
  e.at AS at,
  fm_feed_kind(e.kind, e.data_json) AS kind,
  fm_panel_names(fm_feed_text(e.kind, e.text, e.data_json, t.assignee,
    CASE WHEN t.delivery_json IS NOT NULL THEN json_object('mode', ${DELIVERY_MODE}) END),
    ${PANEL_SIGN_IN_NAMES}) AS text,
  t.key AS task_key
FROM task_events e
JOIN tasks t ON t.id = e.task_id
WHERE e.feed = 1
UNION ALL
SELECT a.at AS at, a.kind AS kind, fm_panel_names(a.text, ${PANEL_SIGN_IN_NAMES}) AS text,
  NULL AS task_key
FROM activity_events a`,
  },
  {
    // The latest quota reading, one row per window, and one row with a null
    // window for an account the sensor read no window for. The sensor's
    // honesty travels in the columns: `status` (only `auth_required` is a
    // sign-out), `stale` with its `measured_at`, and a null
    // `percent_remaining` that is unknown, never zero. The account is named
    // as `v_usage_v1` names it.
    name: "v_quota_windows_v1",
    columns: [
      "provider",
      "account_label",
      "plan",
      "status",
      "stale",
      "measured_at",
      "window_id",
      "label",
      "percent_remaining",
      "pace",
      "resets_at",
    ],
    select: `SELECT
  json_extract(p.value, '$.provider') AS provider,
  json_extract(p.value, '$.panelAccountLabel') AS account_label,
  json_extract(p.value, '$.plan') AS plan,
  json_extract(p.value, '$.status') AS status,
  json_extract(p.value, '$.stale') AS stale,
  COALESCE(json_extract(p.value, '$.measuredAt'), q.fetched_at) AS measured_at,
  json_extract(w.value, '$.id') AS window_id,
  json_extract(w.value, '$.label') AS label,
  json_extract(w.value, '$.percentRemaining') AS percent_remaining,
  json_extract(w.value, '$.pace') AS pace,
  json_extract(w.value, '$.resetsAtMs') AS resets_at
FROM quota_snapshots q
JOIN json_each(q.json, '$.providers') p
LEFT JOIN json_each(p.value, '$.windows') w
WHERE q.id = ${LATEST_SNAPSHOT}`,
  },
  {
    name: "v_routing_v1",
    columns: ["at", "task_id", "key", "provider", "model", "bucket", "served", "rule"],
    select: `SELECT
  d.at AS at,
  d.task_id AS task_id,
  t.key AS key,
  d.provider AS provider,
  d.model AS model,
  d.bucket AS bucket,
  d.served AS served,
  d.rule AS rule
FROM routing_decisions d
LEFT JOIN tasks t ON t.id = d.task_id`,
  },
  {
    name: "v_projects_v1",
    columns: ["id", "key", "name", "archived"],
    select: `SELECT id AS id, key AS key, name AS name, (archived_at IS NOT NULL) AS archived FROM projects`,
  },
  {
    name: "v_repos_v1",
    columns: ["id", "name", "kind", "delivery", "autonomy", "rigor"],
    select: `SELECT id AS id, name AS name, kind AS kind, delivery AS delivery, autonomy AS autonomy, ${REPO_RIGOR} AS rigor FROM repos`,
  },
  {
    // A finished task's time as its close kept it (docs/task-record.md, "A
    // finished task's time, kept"): one row per task and lane, `minutes`
    // that lane's total and `whole_minutes` created to closed. Lanes may
    // overlap, so a task's lanes can sum past its whole; Nothing recorded
    // overlaps none. A task closed before the totals were kept has no row.
    name: "v_task_time_v1",
    columns: [
      "task_id",
      "key",
      "project_key",
      "created_at",
      "closed_at",
      "lane",
      "minutes",
      "whole_minutes",
    ],
    // i18n-exempt: SQL, never shown
    select: `SELECT
  k.task_id AS task_id,
  t.key AS key,
  p.key AS project_key,
  k.from_at AS created_at,
  k.to_at AS closed_at,
  k.lane AS lane,
  k.total_ms / 60000.0 AS minutes,
  (k.to_at - k.from_at) / 60000.0 AS whole_minutes
FROM ${TIME_TABLE} k
JOIN tasks t ON t.id = k.task_id
LEFT JOIN projects p ON p.id = t.project_id`,
  },
  {
    // The task graph's links as the record keeps them (docs/task-record.md,
    // "Links"): one row per link, each end by its id and its key. A link
    // names no words, so its agent form is the same.
    name: "v_task_links_v1",
    columns: ["from_task_id", "from_key", "to_task_id", "to_key", "type", "actor", "created_at"],
    // i18n-exempt: SQL, never shown
    select: `SELECT
  l.from_id AS from_task_id,
  f.key AS from_key,
  l.to_id AS to_task_id,
  o.key AS to_key,
  l.type AS type,
  l.actor AS actor,
  l.created_at AS created_at
FROM task_links l
LEFT JOIN tasks f ON f.id = l.from_id
LEFT JOIN tasks o ON o.id = l.to_id`,
  },
  {
    // Each task's tags (docs/task-tags.md): one row per task and tag, on or
    // off, while the tag belongs to the task's own project, as the task
    // card reads them; `tag` is the tag's name.
    name: "v_task_tags_v1",
    columns: ["task_id", "key", "tag", "state", "at"],
    select: TAG_ROWS,
  },
  {
    // The captain's cards (docs/cards.md): one row per card, its words but
    // no body, which is markup; `chosen_action` is what closed it as stored:
    // an action's id, `close` a dismissal, `host:<id>` the app's own choice
    // of action <id>, `script:<id>` a script's close, or the words some app
    // and agent closes record. `action_label` is the label of the action
    // the id names, without its prefix; `replies` counts its thread lines. A
    // card of no task has a null key.
    name: "v_cards_v1",
    columns: [
      "card_id",
      "task_id",
      "key",
      "author",
      "title",
      "status",
      "created_at",
      "resolved_at",
      "chosen_action",
      "action_label",
      "replies",
      "model",
    ],
    // i18n-exempt: SQL, never shown
    select: `SELECT
  c.id AS card_id,
  c.task_id AS task_id,
  t.key AS key,
  c.author AS author,
  ${CARD_TITLE} AS title,
  c.status AS status,
  c.created_at AS created_at,
  c.resolved_at AS resolved_at,
  ${CARD_ACTION} AS chosen_action,
  ${CARD_ACTION_LABEL} AS action_label,
  (SELECT COUNT(*) FROM card_messages m WHERE m.card_id = c.id) AS replies,
  ${CARD_MODEL} AS model
FROM cards c
LEFT JOIN tasks t ON t.id = c.task_id`,
  },
  {
    // The answers the captain's closing press carried (`cards.answers_json`):
    // one row per answered value, a question answered only in words one row
    // with a null value. `label` is the value's label as the card showed
    // it, `changed` 1 when the captain moved it from the card's default,
    // and `written` the words written in its Something else or the card's
    // own field.
    name: "v_card_answers_v1",
    columns: ["card_id", "key", "resolved_at", "question", "value", "label", "changed", "written"],
    // i18n-exempt: SQL, never shown
    select: `SELECT
  c.id AS card_id,
  t.key AS key,
  c.resolved_at AS resolved_at,
  ${ANSWER_QUESTION} AS question,
  ${ANSWER_VALUE} AS value,
  ${ANSWER_LABEL} AS label,
  json_extract(a.value, '$.changed') AS changed,
  json_extract(a.value, '$.written') AS written
FROM cards c
JOIN json_each(CASE WHEN json_valid(${CARD_ANSWERS}) THEN ${CARD_ANSWERS} ELSE '[]' END) a
LEFT JOIN json_each(json_extract(a.value, '$.values')) v
LEFT JOIN tasks t ON t.id = c.task_id
WHERE v.key IS NOT NULL OR json_extract(a.value, '$.written') IS NOT NULL`,
  },
  {
    // Each card's thread (docs/cards.md): one row per line, `who` the
    // captain, a crewmate, the first mate or the app (`host`).
    name: "v_card_threads_v1",
    columns: ["card_id", "key", "at", "who", "text"],
    // i18n-exempt: SQL, never shown
    select: `SELECT
  m.card_id AS card_id,
  t.key AS key,
  m.at AS at,
  m.who AS who,
  ${THREAD_TEXT} AS text
FROM card_messages m
JOIN cards c ON c.id = m.card_id
LEFT JOIN tasks t ON t.id = c.task_id`,
  },
  {
    // The captain's messages to the first mate that attached to a task
    // (docs/task-capture.md): one row per message and task, a message about
    // two tasks on both. The first mate's own side of the conversation is
    // not here.
    name: "v_captain_messages_v1",
    columns: ["message_id", "at", "task_id", "key", "text"],
    // A message is attached by its `ask` event or, for one attached before
    // those events, its own row's task (docs/task-capture.md). The card it
    // was typed under is joined only for the agents' hold.
    // i18n-exempt: SQL, never shown
    select: `SELECT
  a.id AS message_id,
  a.at AS at,
  x.task_id AS task_id,
  t.key AS key,
  ${MESSAGE_TEXT} AS text
FROM (SELECT ref AS ask_id, task_id FROM task_events WHERE kind = 'ask' AND ref IS NOT NULL
  UNION SELECT id, task_id FROM captain_asks WHERE task_id IS NOT NULL) x
JOIN captain_asks a ON a.id = x.ask_id
JOIN tasks t ON t.id = x.task_id
LEFT JOIN cards k ON k.id = ${TYPED_CARD}`,
  },
];

/**
 * The decision ledger's three old names (the primitives review, P6;
 * migration 50): read-only views over the one `decisions` table, one per
 * kind, with each old table's columns in its order. They are not published
 * - a plugin's query reaches only `PUBLISHED_VIEWS` - and nothing writes
 * through them: `DecisionStore` is the ledger's one writer. They keep every
 * reader of the old tables reading the same rows: the published views
 * above, the exporters and the miss deriver over an exported database old
 * or new, and the replay scorer. A rule-sorted row's `model` is its
 * `rule:<id>` stamp, as it was before the rule moved to its own column;
 * `facts_json` is the one column the ledger added to a sort row.
 */
export const LEDGER_VIEWS: readonly { name: string; select: string }[] = [
  {
    name: "routing_decisions",
    select: `SELECT id, task_id, provider, model, bucket, reasons_json, at, rule, served
FROM decisions WHERE kind = 'routing'`,
  },
  {
    name: "account_decisions",
    select: `SELECT id, task_id, provider, account_id, reasons_json, at
FROM decisions WHERE kind = 'account'`,
  },
  {
    name: "supervision_outcomes",
    select: `SELECT id, task_id, wake, verdict, summary, at, card_id,
  CASE WHEN rule IS NULL THEN model ELSE 'rule:' || rule END AS model,
  prompt_sha, tools_sha, steered, wake_kind, missed_escalation, missed_note, missed_at, facts_json
FROM decisions WHERE kind = 'sort'`,
  },
];

export type ViewConnection = {
  exec(sql: string): unknown;
  function(
    name: string,
    options: { deterministic: boolean },
    fn: (...args: unknown[]) => string | number | null,
  ): unknown;
};

/** What reading the schema needs; both better-sqlite3 and node:sqlite answer it. */
export type SchemaReader = ViewConnection & {
  prepare(sql: string): { all(...params: never[]): unknown[] };
};

function parseData(json: unknown): Record<string, unknown> | null {
  if (typeof json !== "string" || !json) return null;
  try {
    const parsed = JSON.parse(json) as unknown;
    return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function asText(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function signInNames(json: unknown): PanelSignInName[] {
  if (typeof json !== "string") return [];
  try {
    const parsed = z.array(panelSignInNameSchema).safeParse(JSON.parse(json));
    return parsed.success ? parsed.data : [];
  } catch {
    return [];
  }
}

/**
 * `fm_feed_text` and `fm_feed_kind`: the feed line and its tone for one
 * feed-worthy timeline row, authored by `taskFeedLine` exactly as the feed
 * read authors it. `fm_panel_names`: a published line with each Claude
 * sign-in email written as its account's name, from the list it is handed
 * (`panelNamer`). Registered on the core's connection and on the query
 * process's, because a view is only as readable as its functions.
 */
export function registerViewFunctions(db: ViewConnection): void {
  // A query hands every row the same list; it is read once per list.
  let named: { json: unknown; namer: (text: string) => string } | undefined;
  db.function("fm_panel_names", { deterministic: true }, (text: unknown, json: unknown) => {
    if (typeof text !== "string") return null;
    if (named === undefined || named.json !== json)
      named = { json, namer: panelNamer(signInNames(json)) };
    return named.namer(text);
  });
  db.function(
    "fm_feed_text",
    { deterministic: true },
    (kind: unknown, text: unknown, data: unknown, assignee: unknown, delivery: unknown) => {
      const event = {
        kind: asText(kind),
        text: asText(text),
        data: parseData(data),
        feed: true,
        at: 0,
      } as Pick<TaskEvent, "kind" | "text" | "data" | "feed" | "at"> as TaskEvent;
      const record = {
        key: "",
        assignee: typeof assignee === "string" ? assignee : null,
        delivery: parseData(delivery) as TaskRecord["delivery"],
      };
      return taskFeedLine(record, event)?.text ?? null;
    },
  );
  db.function("fm_feed_kind", { deterministic: true }, (kind: unknown, data: unknown) => {
    const status = parseData(data)?.status;
    return taskFeedKind(
      asText(kind),
      typeof status === "string" && status.trim() ? status : undefined,
    );
  });
}

const VIEW_NAME_GLOB = "v_*_v[0-9]*";

function quoted(name: string): string {
  return `"${name.replace(/"/g, '""')}"`;
}

function viewSql(view: { name: string; select: string }): string {
  return `CREATE VIEW ${quoted(view.name)} AS\n${view.select}`;
}

/** Every versioned view in the database, published by this version or not. */
function existingViews(db: SchemaReader): { name: string; sql: string }[] {
  return db
    .prepare(
      `SELECT name, sql FROM sqlite_schema WHERE type = 'view' AND name GLOB '${VIEW_NAME_GLOB}'`,
    )
    .all() as { name: string; sql: string }[];
}

/** The ledger's old names that are views in this database (none before migration 50). */
function existingLedgerViews(db: SchemaReader): { name: string; sql: string }[] {
  const names = LEDGER_VIEWS.map((view) => `'${view.name}'`).join(", ");
  return db
    .prepare(`SELECT name, sql FROM sqlite_schema WHERE type = 'view' AND name IN (${names})`)
    .all() as { name: string; sql: string }[];
}

/** Whether the one decision ledger exists yet (migration 50). */
function hasLedger(db: SchemaReader): boolean {
  return (
    db.prepare("SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'decisions'").all()
      .length > 0
  );
}

export function dropViews(db: SchemaReader): void {
  for (const view of existingViews(db)) db.exec(`DROP VIEW ${quoted(view.name)}`);
  for (const view of existingLedgerViews(db)) db.exec(`DROP VIEW ${quoted(view.name)}`);
}

/**
 * The ledger's views first, where the ledger exists, because the published
 * views read `routing_decisions` by that name: the table before migration
 * 50, the view over `decisions` after it.
 */
export function createViews(db: SchemaReader): void {
  dropViews(db);
  if (hasLedger(db)) for (const view of LEDGER_VIEWS) db.exec(viewSql(view));
  for (const view of publishedViews(db)) db.exec(viewSql(view));
}

/** Whether a column a view reads exists yet. */
function hasColumn(db: SchemaReader, table: string, column: string): boolean {
  return (
    // i18n-exempt: SQL, never shown
    db.prepare(`SELECT 1 FROM pragma_table_info('${table}') WHERE name = '${column}'`).all()
      .length > 0
  );
}

/** Whether a table a view reads exists yet (INF-1296 pieces 2 to 4). */
function hasTable(db: SchemaReader, name: string): boolean {
  return (
    db.prepare(`SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = '${name}'`).all()
      .length > 0
  );
}

function publishedViews(db: SchemaReader): PublishedView[] {
  return storedViews(db).map((view) => ({ ...view, select: heldAs(view.select, STORED) }));
}

type Held = Record<
  | typeof TASK_TITLE
  | typeof TASK_GOAL
  | typeof TASK_BRANCH
  | typeof EVENT_TEXT
  | typeof USAGE_TITLE
  | typeof CARD_TITLE
  | typeof CARD_ACTION
  | typeof CARD_ACTION_LABEL
  | typeof ANSWER_QUESTION
  | typeof ANSWER_VALUE
  | typeof ANSWER_LABEL
  | typeof THREAD_TEXT
  | typeof MESSAGE_TEXT,
  string
>;

/** Each held value as the record stores it: the published views' own SQL. */
const STORED: Held = {
  [TASK_TITLE]: "t.title",
  [TASK_GOAL]: "t.goal",
  [TASK_BRANCH]: "NULLIF(t.branch, '')",
  [EVENT_TEXT]: `fm_panel_names(e.text, ${PANEL_SIGN_IN_NAMES})`,
  // i18n-exempt: SQL, never words a person reads
  [USAGE_TITLE]: `CASE WHEN u.task_id = '${FIRSTMATE_TASK_ID}' THEN 'First mate' ELSE t.title END`,
  [CARD_TITLE]: `fm_panel_names(c.title, ${PANEL_SIGN_IN_NAMES})`,
  [CARD_ACTION]: "c.chosen_action",
  // i18n-exempt: SQL, never words a person reads
  [CARD_ACTION_LABEL]: `CASE WHEN json_valid(c.actions_json) THEN (SELECT json_extract(x.value, '$.label') FROM json_each(c.actions_json) x WHERE json_extract(x.value, '$.id') = CASE WHEN substr(c.chosen_action, 1, 5) = 'host:' THEN substr(c.chosen_action, 6) WHEN substr(c.chosen_action, 1, 7) = 'script:' THEN substr(c.chosen_action, 8) ELSE c.chosen_action END LIMIT 1) END`,
  [ANSWER_QUESTION]: "json_extract(a.value, '$.name')",
  [ANSWER_VALUE]: "v.value",
  // i18n-exempt: SQL, never words a person reads
  [ANSWER_LABEL]: "json_extract(a.value, '$.labels[' || v.key || ']')",
  [THREAD_TEXT]: `fm_panel_names(m.text, ${PANEL_SIGN_IN_NAMES})`,
  [MESSAGE_TEXT]: `fm_panel_names(a.text, ${PANEL_SIGN_IN_NAMES})`,
};

/**
 * What an agent reads in place of a reader's words (docs/agents-reach.md, "An
 * unsafe data reader"): a by-key read of the row's task, which serves them
 * between their marks. A whole value goes, never a part, so no expression
 * over the column can recover any of it.
 */
// i18n-exempt: served to agents in English, inside SQL
function readerWords(key: string): string {
  // i18n-exempt: served to agents in English, inside SQL
  return `'(reader words: read ' || COALESCE(${key}, '?') || ' by key)'`;
}

/** The same for a card of no task, such as a run card: the card read by its id serves them marked. */
function readerCardWords(id: string): string {
  // i18n-exempt: served to agents in English, inside SQL
  return `'(reader words: read card ' || ${id} || ' by id)'`;
}

const TITLE_HELD = (id: string) => `(fm_reader_hold(${id}) & ${READER_HOLD.title}) <> 0`;
const WORDS_HELD = (id: string) => `(fm_reader_hold(${id}) & ${READER_HOLD.words}) <> 0`;
const ANY_HELD = (id: string) => `fm_reader_hold(${id}) <> 0`;
// i18n-exempt: SQL, never words a person reads
const LINKED_FROM =
  "CASE WHEN json_valid(e.data_json) THEN json_extract(e.data_json, '$.fromId') END";
// i18n-exempt: SQL, never words a person reads
const FILED_FROM =
  "CASE WHEN json_valid(e.data_json) THEN json_extract(e.data_json, '$.originId') END";
// An automation run's card, by its id: it counts whole, as `readerWroteCard`
// counts it, since a reader's row leaves the body once answered, at the
// tightest fold and on a restart, while the card's answers, thread and the
// replies typed under it keep that row's words.
const RUN_CARD = (card: string) =>
  `substr(${card}.id, 1, ${RUN_CARD_PREFIX.length}) = '${RUN_CARD_PREFIX}'`;
// A card the captain's reply typed under it carries a reader's words from:
// a held task's card or a run card. The timeline's ask line and the
// messages view both read this one rule.
const READER_CARD = (card: string) => `(${ANY_HELD(`${card}.task_id`)} OR ${RUN_CARD(card)})`;
// i18n-exempt: SQL, never words a person reads
const TYPED_UNDER_READER_CARD = `(e.kind = 'ask' AND EXISTS (SELECT 1 FROM captain_asks a JOIN cards c ON c.id = a.typed_card_id
      WHERE a.id = e.ref AND ${READER_CARD("c")}))`;

/**
 * Whether a card's value holds a reader's words: every value on a reader's
 * own card and on a run card (`RUN_CARD`), and on a card of a task whose
 * title a reader wrote, a value that names that title, as a timeline line
 * naming it is held.
 */
const CARD_HELD = (value: string) =>
  `(${WORDS_HELD("c.task_id")} OR ${RUN_CARD("c")} OR (${TITLE_HELD("c.task_id")} AND length(t.title) > 0 AND instr(${value}, t.title) > 0))`;

/** A held card's marker: its task's by-key read, or for a card of no task, such as a run card, the card's own read. */
const heldOnCard = (value: string) =>
  `CASE WHEN ${CARD_HELD(value)} THEN CASE WHEN c.task_id IS NULL THEN ${readerCardWords("c.id")} ELSE ${readerWords("t.key")} END ELSE ${value} END`;

/**
 * Each held value in an agent's form. A reader's task's every timeline text
 * goes, and so does a line on another task's timeline that points at a
 * held task, by its `ref` or its filing origin, since such a line quotes that
 * task's words: a follow-up's filing note the reader's why, a move the
 * parent's title (`now under "<title>"`); on a task whose title a reader wrote, its
 * title, goal and branch go, and so does a timeline line that names the
 * title; a link line naming a task whose title a reader wrote goes
 * wherever it shows, as the by-key read marks it (`servedLinkEvent`); and
 * the captain's message typed under a reader's card - a held task's card,
 * or a run card, which may draw a reader's card in a row - goes
 * on whichever task it reached, since its saved text carries the excerpts of
 * that card the captain pointed at and its settings' labels (`CardReplies`).
 */
const FOR_AGENTS: Held = {
  // i18n-exempt: SQL, never words a person reads
  [TASK_TITLE]: `CASE WHEN ${TITLE_HELD("t.id")} THEN ${readerWords("t.key")} ELSE t.title END`,
  // i18n-exempt: SQL, never words a person reads
  [TASK_GOAL]: `CASE WHEN ${TITLE_HELD("t.id")} THEN ${readerWords("t.key")} ELSE t.goal END`,
  // i18n-exempt: SQL, never words a person reads
  [TASK_BRANCH]: `CASE WHEN ${TITLE_HELD("t.id")} THEN ${readerWords("t.key")} ELSE NULLIF(t.branch, '') END`,
  // i18n-exempt: SQL, never words a person reads
  [EVENT_TEXT]: `CASE
    WHEN ${WORDS_HELD("e.task_id")} OR ${ANY_HELD("e.ref")} OR ${ANY_HELD(FILED_FROM)} OR ${TYPED_UNDER_READER_CARD} THEN ${readerWords("t.key")}
    WHEN e.kind IN ('linked', 'unlinked') AND ${TITLE_HELD(LINKED_FROM)} THEN ${readerWords("t.key")}
    WHEN ${TITLE_HELD("e.task_id")} AND length(t.title) > 0 AND instr(e.text, t.title) > 0 THEN ${readerWords("t.key")}
    ELSE ${STORED[EVENT_TEXT]} END`,
  // i18n-exempt: SQL, never words a person reads
  [USAGE_TITLE]: `CASE WHEN u.task_id = '${FIRSTMATE_TASK_ID}' THEN 'First mate' WHEN ${TITLE_HELD("u.task_id")} THEN ${readerWords("t.key")} ELSE t.title END`,
  // On a held card every value is its author's words or carries them: a
  // closing action's id is the author's, `host:<id>` the app's choice of it,
  // and a captain's thread line carries the card's settings, its question
  // names and labels (`replyWithSettings`). Only a dismissal (`close`) stays.
  [CARD_TITLE]: heldOnCard(STORED[CARD_TITLE]),
  // i18n-exempt: SQL, never words a person reads
  [CARD_ACTION]: `CASE WHEN c.chosen_action = 'close' THEN c.chosen_action ELSE ${heldOnCard(STORED[CARD_ACTION])} END`,
  [CARD_ACTION_LABEL]: heldOnCard(STORED[CARD_ACTION_LABEL]),
  [ANSWER_QUESTION]: heldOnCard(STORED[ANSWER_QUESTION]),
  [ANSWER_VALUE]: heldOnCard(STORED[ANSWER_VALUE]),
  [ANSWER_LABEL]: heldOnCard(STORED[ANSWER_LABEL]),
  [THREAD_TEXT]: heldOnCard(STORED[THREAD_TEXT]),
  // A message's stored text carries the card it was typed under, excerpts
  // of its body and its settings, so a message to a reader's task, typed
  // under a reader's card (`READER_CARD`) or naming a title a reader wrote
  // is held, as its ask line on the timeline is.
  // i18n-exempt: SQL, never words a person reads
  [MESSAGE_TEXT]: `CASE WHEN ${WORDS_HELD("x.task_id")} OR (${TITLE_HELD("x.task_id")} AND length(t.title) > 0 AND instr(a.text, t.title) > 0) OR ${READER_CARD("k")} THEN ${readerWords("t.key")} ELSE ${STORED[MESSAGE_TEXT]} END`,
};

function heldAs(select: string, held: Held): string {
  let out = select;
  for (const [marker, sql] of Object.entries(held)) out = out.replaceAll(marker, sql);
  return out;
}

/**
 * The agents' forms of their views (`SQL_AGENT_VIEWS`), as TEMP views the
 * agents' query engine makes on its own connection before it turns
 * read-only (`SqlEngine`, agents' form). A temp view shadows the published
 * one of its name for an unqualified name, and the engine's name proof
 * admits no other, so an agent's query reads only these. Each is the
 * published view's own SELECT with the reader's words held back
 * (`FOR_AGENTS`), reading `fm_reader_hold` (`registerAgentViewFunctions`).
 */
export function agentViewSql(db: SchemaReader): { name: SqlAgentViewName; sql: string }[] {
  const stored = new Map(storedViews(db).map((view) => [view.name, view.select]));
  return SQL_AGENT_VIEWS.map((name) => ({
    name,
    sql: `CREATE TEMP VIEW ${quoted(name)} AS\n${heldAs(stored.get(name) ?? "", FOR_AGENTS)}`,
  }));
}

/** The task ids whose words an agent's query holds back, with their `READER_HOLD` bits. */
export type AgentHeld = ReadonlyMap<string, number>;

/** The unsafe data readers' task ids, as `task_contracts_reader` indexes them (`queryIndexes.ts`). */
// i18n-exempt: SQL, never shown to a person
export const READER_TASKS_SQL =
  "SELECT task_id FROM task_contracts WHERE json_extract(value_json, '$.unsafe_data_reader') = 1";

/**
 * What the held tasks were worked out from: the readers, the newest link
 * row and the newest timeline line. A new reader, a follow-up filed from one
 * (its discovered-from link and filing note) or its replacement each move
 * it, and task_events' ids are never reused. The core reads it with the
 * holds; the agents' query process reads it again in the same read as the
 * query, and a mark that moved means holds worked out before that read
 * (`SqlEngine.agentQuery`).
 */
// i18n-exempt: SQL, never shown to a person
const AGENT_HELD_MARK_SQL = `SELECT COALESCE((SELECT group_concat(task_id) FROM (${READER_TASKS_SQL} ORDER BY task_id)), '')
  || ':' || COALESCE((SELECT MAX(rowid) FROM task_links), 0)
  || ':' || COALESCE((SELECT MAX(id) FROM task_events), 0) AS mark`;

export function agentHeldMark(db: { prepare(sql: string): { get(): unknown } }): string {
  return String((db.prepare(AGENT_HELD_MARK_SQL).get() as { mark: unknown }).mark);
}

/**
 * `fm_reader_hold(task_id)`: the `READER_HOLD` bits of a task, from the held
 * ids the core worked out for this query (`held`), or 0. Not deterministic:
 * its answer moves with the record.
 */
export function registerAgentViewFunctions(db: ViewConnection, held: () => AgentHeld): void {
  db.function("fm_reader_hold", { deterministic: false }, (id: unknown) =>
    typeof id === "string" ? (held().get(id) ?? 0) : 0,
  );
}

function storedViews(db: SchemaReader): PublishedView[] {
  const basis = hasTable(db, "task_references") ? BASIS_FROM_REFERENCES : BASIS_FROM_SHAPE;
  const executing = hasTable(db, "task_execution");
  const mode = hasTable(db, "task_delivery_evidence") ? MODE_FROM_EVIDENCE : MODE_FROM_COLUMN;
  const specified = hasTable(db, "task_specifications");
  const tagged = hasTable(db, "task_tags") && hasTable(db, "project_tags");
  return PUBLISHED_VIEWS.map((view) => ({
    ...view,
    select: view.select
      .replace(TAG_ROWS, tagged ? TAG_ROWS_FROM_TABLES : NO_TAG_ROWS)
      .replace(
        TYPED_CARD,
        hasColumn(db, "captain_asks", "typed_card_id") ? "a.typed_card_id" : "NULL",
      )
      .replace(CARD_MODEL, hasColumn(db, "cards", "model") ? "c.model" : "NULL")
      .replaceAll(CARD_ANSWERS, hasColumn(db, "cards", "answers_json") ? "c.answers_json" : "NULL")
      .replaceAll(/(FROM|JOIN) tasks ([a-z]) /g, specified ? "$1 task_records $2 " : "$1 tasks $2 ")
      .replaceAll(/(FROM|JOIN) tasks ([a-z])$/gm, specified ? "$1 task_records $2" : "$1 tasks $2")
      .replace(BASIS_COLUMN, basis)
      .replace(
        DELIVERABLE_COLUMN,
        hasTable(db, "task_contracts")
          ? "(SELECT json_extract(value_json, '$.deliverable') FROM task_contracts WHERE task_id = t.id)"
          : "json_extract(t.shape_json, '$.deliverable')",
      )
      .replace(
        RIGOR_COLUMN,
        hasTable(db, "task_routing_requests")
          ? "(SELECT json_extract(value_json, '$.rigor') FROM task_routing_requests WHERE task_id = t.id)"
          : "json_extract(t.shape_json, '$.rigor')",
      )
      .replace(TIME_TABLE, hasTable(db, "task_time_totals") ? "task_time_totals" : NO_TIME_TOTALS)
      .replace(PLACEMENT_TABLE, executing ? "task_execution" : "tasks")
      .replace(PLACEMENT_TASK, executing ? "task_id" : "id")
      .replace(REPO_RIGOR, hasColumn(db, "repos", "file_settings_json") ? RIGOR_WITH_FILE : "rigor")
      .replaceAll(DELIVERY_MODE, mode),
  }));
}

/**
 * Whether the database's views are exactly this file's. The caller wraps a
 * re-create in its own transaction.
 */
export function viewsCurrent(db: SchemaReader): boolean {
  const ledger = hasLedger(db) ? LEDGER_VIEWS : [];
  const existing = new Map(
    [...existingViews(db), ...existingLedgerViews(db)].map((view) => [view.name, view.sql]),
  );
  if (existing.size !== PUBLISHED_VIEWS.length + ledger.length) return false;
  return [...ledger, ...publishedViews(db)].every(
    (view) => existing.get(view.name) === viewSql(view),
  );
}

/**
 * Migration 42's body: the indexes the views' joins lean on. The open that
 * runs it builds the views once every pending migration is in (`migrate` in db.ts).
 * `usage_events (at)` serves a dashboard's time window; `routing_decisions
 * (task_id, at)` serves `v_tasks_v1`'s newest-decision lookup.
 */
export function migratePublishedViews(db: SchemaReader): void {
  db.exec(`
    CREATE INDEX IF NOT EXISTS usage_events_at ON usage_events (at);
    CREATE INDEX IF NOT EXISTS usage_events_task ON usage_events (task_id, at);
    CREATE INDEX IF NOT EXISTS routing_decisions_task ON routing_decisions (task_id, at);
  `);
}
