import { addColumn } from "./addColumn";
import type { Migration } from "./migration";

/**
 * Automation's steps (docs/automation.md): its rules, their calendars,
 * events and notes, and the history of their runs. `ScheduleStore` writes
 * these tables. Each is a step of the ledger (migrations.ts) and runs once,
 * by its number.
 */

// 9: persistent cron prompts (R3) - schedules whose fires wake the
// Firstmate agent with a prompt through the durable inbox. Rows survive
// restarts; fires missed while the app was closed run once, flagged.
export const SCHEDULES_TABLE: Migration = `
  CREATE TABLE schedules (
    id TEXT PRIMARY KEY,
    spec_kind TEXT NOT NULL,
    interval_minutes INTEGER,
    hour INTEGER,
    minute INTEGER,
    at INTEGER,
    prompt TEXT NOT NULL,
    next_fire INTEGER NOT NULL,
    created_at INTEGER NOT NULL
  );
  `;

// 60: only captain-requested schedules may authorize asked app actions.
// Legacy schedules have no proof of who requested them; default closed.
export const addScheduleCaptainRequested: Migration = (db) =>
  addColumn(db, "schedules", "captain_requested", "INTEGER NOT NULL DEFAULT 0");

// 78: Automation (docs/automation.md) - a schedule becomes a rule with a
// name, a state, a revision and a history of fires. Existing rows keep
// their id, prompt, due time and authority: the new columns default to
// an enabled, unnamed first revision. A one-time rule is kept as
// `completed` after it fires instead of being deleted. No published view
// reads them; dropping the columns and the table reverses it.
export const addScheduleRules: Migration = (db) => {
  addColumn(db, "schedules", "name", "TEXT");
  addColumn(db, "schedules", "state", "TEXT NOT NULL DEFAULT 'enabled'");
  addColumn(db, "schedules", "revision", "INTEGER NOT NULL DEFAULT 1");
  db.exec(`
      CREATE TABLE IF NOT EXISTS schedule_runs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        schedule_id TEXT NOT NULL,
        revision INTEGER NOT NULL,
        planned_at INTEGER NOT NULL,
        fired_at INTEGER NOT NULL,
        catch_up INTEGER NOT NULL DEFAULT 0,
        missed INTEGER NOT NULL DEFAULT 0,
        prompt TEXT NOT NULL,
        UNIQUE (schedule_id, revision, planned_at)
      );
    `);
};

// 79: Automation's calendars and projects (docs/automation.md) - a weekly
// rule's weekdays, a daily or weekly rule's IANA time zone, and the
// project a rule's prompt is about. Existing rows get none of them, so a
// daily rule made before keeps following this computer's clock until
// the captain picks a zone. No published view reads them; dropping the
// columns reverses it.
export const addScheduleCalendars: Migration = (db) => {
  addColumn(db, "schedules", "days", "TEXT");
  addColumn(db, "schedules", "time_zone", "TEXT");
  addColumn(db, "schedules", "project_id", "TEXT");
};

// 80: Automation's deliveries (docs/automation.md, "Deliveries") - each
// run names the inbox row carrying it and where it stands (waiting,
// handled, cancelled), when it settled, why it was recalled, and the
// tasks and cards the turn that handled it touched. Runs recorded before
// get none of them and read as sent. A rule may now be a `draft`, a value
// of the existing `state` column. No published view reads them; dropping
// the columns reverses it.
export const addScheduleDeliveries: Migration = (db) => {
  addColumn(db, "schedule_runs", "inbox_id", "INTEGER");
  addColumn(db, "schedule_runs", "delivery", "TEXT");
  addColumn(db, "schedule_runs", "settled_at", "INTEGER");
  addColumn(db, "schedule_runs", "cancel_reason", "TEXT");
  addColumn(db, "schedule_runs", "tasks", "TEXT");
  addColumn(db, "schedule_runs", "cards", "TEXT");
};

// 89: an Automation rule that fires on an integration's event
// (docs/automation.md, "Events"): the integration and event it listens
// for and its cursor there, and the events each run carried, by id.
export const addScheduleEvents: Migration = (db) => {
  addColumn(db, "schedules", "event_integration", "TEXT");
  addColumn(db, "schedules", "event_name", "TEXT");
  addColumn(db, "schedules", "event_cursor", "TEXT");
  addColumn(db, "schedule_runs", "events", "TEXT");
};

// INF-786: declared event filters survive a restart; null keeps older rules unchanged.
export const addScheduleEventFilter: Migration = (db) =>
  addColumn(db, "schedules", "event_filter", "TEXT");

// INF-947: which connection an event rule's integration id stood for. Null
// is a rule saved before, which waits until its integration is picked again.
export const addScheduleEventConnection: Migration = (db) =>
  addColumn(db, "schedules", "event_connection", "TEXT");

// What an automation's run found: the closing words of the first mate's
// turn that handled it (docs/automation.md, "History and retention").
// Null is a run handled before runs kept them, or one not handled.
export const addScheduleRunFound: Migration = (db) =>
  addColumn(db, "schedule_runs", "found", "TEXT");

// What an event rule waits for, in words (docs/automation.md, "The event
// screen"). Null keeps every existing rule unscreened; `ScheduleStore` is
// the only writer and no published view reads it. Dropping the column
// reverses it.
export const addScheduleEventWaitsFor: Migration = (db) =>
  addColumn(db, "schedules", "event_waits_for", "TEXT");

// A rule's notes (docs/automation.md, "A rule's notes"): one page per
// automation rule, every version kept, written by the crewmates its runs
// start and by the captain in Settings. Empty on every existing install.
// `ScheduleStore` is the only writer, for `Scheduler`; no published view
// reads it. Dropping the table reverses it.
export const SCHEDULE_NOTES_TABLE: Migration = `
  CREATE TABLE schedule_notes (
    schedule_id TEXT NOT NULL,
    version INTEGER NOT NULL,
    text TEXT NOT NULL,
    at INTEGER NOT NULL,
    revision INTEGER NOT NULL,
    by TEXT NOT NULL,
    task_id TEXT,
    PRIMARY KEY (schedule_id, version)
  );
  `;

// INF-5145 part 2 (docs/automation.md, "A rule that ends a hold"): the
// started task whose hold a one-run event rule ends, in
// `schedules.task_id`, mirroring `card_id`. Null on every existing rule,
// which runs as before. A partial index finds a task's rules without
// walking every rule. `ScheduleStore` is the only writer; no published
// view reads it. Dropping the index and the column reverses it.
export const addScheduleTask: Migration = (db) => {
  addColumn(db, "schedules", "task_id", "TEXT");
  db.exec(
    "CREATE INDEX IF NOT EXISTS schedules_task ON schedules(task_id) WHERE task_id IS NOT NULL",
  );
};

// A calendar rule's further times of day (docs/automation.md, "A rule"),
// as `HH:MM` comma-separated: null on every existing rule, which runs once
// a day. `ScheduleStore` is the only writer; no published view reads it.
// Dropping the column reverses it.
export const addScheduleAlsoAt: Migration = (db) => addColumn(db, "schedules", "also_at", "TEXT");

// A rule's standing answers to offers to start work (docs/automation.md,
// "Standing answers to offers to start work"), as JSON such as
// {"reproduce":"start"}: null on every existing rule, which keeps asking
// on a Build row as before. `ScheduleStore` is the only writer; no
// published view reads it. Dropping the column reverses it.
export const addScheduleStandingStarts: Migration = (db) =>
  addColumn(db, "schedules", "standing_starts", "TEXT");

// The read a watch's rule was turned on for in Settings (docs/automation.md,
// "Watches"), as a hash of its filter: null on every existing rule, so a
// watch the first mate saved looks only while its read goes without asking.
// `ScheduleStore` is the only writer; no published view reads it. Dropping
// the column reverses it.
export const addScheduleEventReadYes: Migration = (db) =>
  addColumn(db, "schedules", "event_read_yes", "TEXT");
