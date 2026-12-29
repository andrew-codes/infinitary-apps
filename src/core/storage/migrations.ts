import { addCardLinkInput } from "../cardLinks/cardLinkInputStore";
import { addCardLinks } from "../cardLinks/cardLinkStore";
import { addColumn } from "./addColumn";
import {
  addCardAfterMerge,
  addCardAnswerer,
  addCardContributions,
  addCardFiles,
  addCardLiveReads,
  addCardMessageFiles,
  addCardMessagePictures,
  addCardWriterColumns,
  clearInterimAnswers,
  migrateCardEffects,
  migrateOneMergeEffect,
  restoreCloseControls,
} from "./cardMigrations";
import {
  addCardAnswering,
  addCardAnswers,
  addCardAttachment,
  addCardAwaiting,
  addCardContinues,
  addCardEnded,
  addCardEvidence,
  addCardHoldsPlace,
  addCardMessageNotes,
  addCardMessageRevision,
  addCardMessageSaid,
  addCardMinimized,
  addCardModel,
  addCardPictures,
  addCardPlace,
  addCardReplies,
  addCardRequiredActions,
  addCardReviewTask,
  addCardRisk,
  addCardSentBack,
  addCardWidth,
  CARD_DRAFTS_TABLE,
  CARD_DUPLICATE_LABEL,
  CARD_MESSAGES_TABLE,
  CARD_REVISIONS_TABLE,
  CARDS_TABLE,
  OWN_BUTTON_LABEL_FACTS,
  RETIRE_LIVE_PROTOTYPE_KIND,
} from "./cardSchemaMigrations";
import { computerCleanupStaysOn } from "./computerCleanupMigration";
import { addOriginalCaptainText } from "./correctionMigrations";
import type { AppDatabase } from "./db";
import {
  addCrashCounts,
  addCrewResponses,
  addProviderRefusals,
  migrateIdleRecovery,
  migrateInboxContentHash,
  migrateInboxOrigin,
} from "./inboxMigrations";
import { addJobEnds, addJobStoppedByQuit } from "./jobEndsMigration";
import { migrateAlwaysRoute } from "./migrateAlwaysRoute";
import { migrateChanges, migrateStandaloneReceipts } from "./migrateChanges";
import { migrateGpt6Slots, migrateModelSlots } from "./migrateModelSlots";
import { migrateOngoingWork } from "./migrateOngoingWork";
import type { Migration } from "./migration";
import { MIGRATION_STEPS } from "./migrationOrder.generated";
import { addNotesCarried } from "./notesCarriedMigration";
import { stampPlanChainTicks } from "./planChainTicks";
import { addProjectFileRuleColumns } from "./projectFileMigration";
import { addProjectFileSettingsColumn } from "./projectFileSettingsMigration";
import {
  addProjectCombinedInto,
  addRepoBatchGap,
  addRepoContributorDisclosure,
  addRepoDecisionCards,
  addRepoForgeAccount,
  addRepoNoChecks,
  addRepoProject,
  addRepoQueueFacts,
  addRepoQueuePause,
  addRepoQueuePending,
  addRepoRunsOn,
  addRepoScope,
  addRepoWorkingBranch,
  REPO_BATCH,
  REPO_CONTRIBUTION,
  REPO_FLEET_MODEL,
  setStandardRigor,
} from "./projectMigrations";
import { addQuietLookFacts } from "./quietLookMigration";
import { guardReaderOffers } from "./readerOffersMigration";
import { moveReleaseWaitsToTags } from "./releaseWaitMigration";
import { retireKeepOpen } from "./retireKeepOpen";
import { addReviewGateColumn } from "./reviewGateMigration";
import { addRunbookRuleColumns } from "./runbookRuleMigration";
import {
  addScheduleAlsoAt,
  addScheduleCalendars,
  addScheduleCaptainRequested,
  addScheduleDeliveries,
  addScheduleEventConnection,
  addScheduleEventFilter,
  addScheduleEventReadYes,
  addScheduleEvents,
  addScheduleEventWaitsFor,
  addScheduleRules,
  addScheduleRunFound,
  addScheduleStandingStarts,
  addScheduleTask,
  SCHEDULE_NOTES_TABLE,
  SCHEDULES_TABLE,
} from "./scheduleMigrations";
import {
  addHousekeepingIndexes,
  addPluginKind,
  migrateDecisionLedger,
  migrateRepoForge,
  migrateRepoKind,
  migrateRepoRigor,
  migrateRoutingServed,
  migrateWorkShape,
} from "./schemaMigrations";
import { addTaskPin } from "./taskPinMigration";
import {
  migrateCapGates,
  migrateClosePark,
  migrateCreatedEvents,
  migrateDetachFollowups,
  migrateRetireDelivered,
  migrateTaskDeliveryRecords,
  migrateTaskExecution,
  migrateTaskGraph,
  migrateTaskHygiene,
  migrateTaskPolicies,
  migrateTaskRecord,
  migrateTaskReferences,
  retireReviewEdges,
} from "./taskRecordMigrations";
import { migrateTaskRecordRetirement } from "./taskRecordProjection";
import { REPETITION_TABLES } from "./taskRepetitionStore";
import { addTaskStays } from "./taskStayMigration";
import { addTaskTimeTotals } from "./taskTimeMigration";
import { migratePublishedViews } from "./views";

/**
 * The embedded migration ledger of userData/firstmate.db (docs/architecture.md
 * section 7): forward-only, each step run once, in order, inside a
 * transaction (db.ts's `migrate`). A migration is SQL text, or a function
 * when the step needs code (a backfill that reads rows and maps them, as the
 * task-record migrations do). A saved database records the number of every
 * step it ran, which is the step's place here: a step is never moved,
 * removed or reordered. A new one is a file in migration-steps/, whose README
 * says how it gets its number; this list takes no more.
 */

/**
 * Keyboard presets (docs/keyboard.md, "Presets"): a profile that ran a
 * version from before them keeps today's keys, Legacy. One with changed keys
 * already has its `keyboard` row, which reads as Legacy with its changes;
 * one without gets Legacy's row with nothing changed, in the form those
 * versions saved, so going back to one reads it too. A new profile gets no
 * row and starts on Vim. Deleting the row undoes it.
 */
export const keyboardPresets = (db: AppDatabase, fresh: boolean): void => {
  if (fresh) return;
  db.prepare(
    "INSERT INTO settings (key, value) VALUES ('keyboard', ?) ON CONFLICT(key) DO NOTHING",
  ).run(JSON.stringify({ version: 1, keys: {} }));
};

/**
 * INF-6115 piece 2 (docs/task-capture.md "How a message ends"): every
 * captain message is its own thread, and `continues` is never written or
 * read again. Each followed message open at this update is listed once,
 * with the message whose merged thread it was in, so one step after the
 * update keeps that thread's still-open work as the message's own and
 * marks it carried; no row is added after this. `TaskService` is the only
 * writer; no published view reads it. Dropping the table reverses it.
 */
// i18n-exempt: SQL, never shown
export const ASK_THREAD_CARRIES = `
  CREATE TABLE IF NOT EXISTS ask_thread_carries (
    ask_id TEXT PRIMARY KEY,
    root_id TEXT NOT NULL,
    carried_at INTEGER
  ) WITHOUT ROWID;
  INSERT OR IGNORE INTO ask_thread_carries (ask_id, root_id)
    SELECT id, COALESCE(continues, id) FROM captain_asks
    WHERE followed = 1 AND answered_at IS NULL AND delivery != 'unresolved';
`;

/**
 * A reword keeps its write ask's id and an approval card's ninth ask waits
 * unpruned, so an older build would send a reword from a card that shows its
 * earlier words and prune unanswered asks past eight; its migration history
 * check refuses the profile instead.
 */
export const guardStableWriteAsks = (_db: AppDatabase): void => {};

export { addHousekeepingIndexes, addPluginKind };

// Change receipts gain approval and origin from the old attribution. A merged
// task without its own change row gains delivery.standaloneReceipt, creating
// delivery if absent. An older build refuses the newer migration history.
// To undo both writes, restore the pre-upgrade record with the app stopped.
export function MERGE_RECEIPTS(db: AppDatabase): void {
  // i18n-exempt: SQL, never shown to a person
  db.exec(`
  UPDATE changes SET receipt_json=json_set(receipt_json,'$.approved',
    json(CASE WHEN json_extract(receipt_json,'$.by')='captain' THEN 'true' ELSE 'false' END))
  WHERE json_extract(receipt_json,'$.outcome')='merged' AND json_type(receipt_json,'$.approved') IS NULL;
  UPDATE changes SET receipt_json=json_set(receipt_json,'$.origin',
    CASE WHEN json_extract(receipt_json,'$.approved')=1 THEN 'app' ELSE 'unknown' END)
  WHERE json_extract(receipt_json,'$.outcome')='merged' AND json_type(receipt_json,'$.origin') IS NULL;
`);
  migrateStandaloneReceipts(db);
}

export const MIGRATIONS: readonly Migration[] = [
  // 1: work substrate - registered repos and tasks (worktree per task).
  `
  CREATE TABLE repos (
    id TEXT PRIMARY KEY,
    path TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    added_at INTEGER NOT NULL
  );
  CREATE TABLE tasks (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    prompt TEXT NOT NULL,
    repo_id TEXT,
    repo_dir TEXT NOT NULL,
    worktree_dir TEXT NOT NULL,
    branch TEXT NOT NULL,
    session_file TEXT,
    status TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );
  `,
  CARDS_TABLE,
  // 3: quota and routing (decisions D-7, D-18) - quota snapshots, local burn
  // tracking, routing decisions with their reasons, and app settings.
  `
  CREATE TABLE quota_snapshots (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    generated_at TEXT NOT NULL,
    fetched_at INTEGER NOT NULL,
    json TEXT NOT NULL
  );
  CREATE TABLE usage_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    task_id TEXT NOT NULL,
    provider TEXT,
    model TEXT,
    input INTEGER,
    output INTEGER,
    cache_read INTEGER,
    cache_write INTEGER,
    cost REAL,
    at INTEGER NOT NULL
  );
  CREATE TABLE routing_decisions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    task_id TEXT NOT NULL,
    provider TEXT,
    model TEXT,
    bucket TEXT NOT NULL,
    reasons_json TEXT NOT NULL,
    at INTEGER NOT NULL
  );
  CREATE TABLE settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );
  `,
  // 4: the Firstmate agent's durable operational inbox - crewmate lifecycle
  // events queued for injection into the orchestrator session. Rows are
  // deleted only after delivery, so a quit mid-stream loses nothing.
  `
  CREATE TABLE fm_inbox (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    payload TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );
  `,
  // 5: the account broker - the per-account usage ledger dimension, the
  // account a task is bound to, and account-selection decisions with their
  // reasons (the "why this account" surface, parallel to routing_decisions).
  `
  ALTER TABLE usage_events ADD COLUMN account_id TEXT;
  ALTER TABLE tasks ADD COLUMN account_id TEXT;
  CREATE TABLE account_decisions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    task_id TEXT NOT NULL,
    provider TEXT NOT NULL,
    account_id TEXT,
    reasons_json TEXT NOT NULL,
    at INTEGER NOT NULL
  );
  `,
  // 6: plan-window quota that arrives on a session instead of from a sensor
  // (account-broker phase 7). One row per account per window, overwritten in
  // place - the latest reading is the only one worth keeping, and its
  // timestamp is what makes staleness visible.
  `
  CREATE TABLE pushed_quota (
    account_id TEXT NOT NULL,
    window_id TEXT NOT NULL,
    utilization REAL,
    resets_at INTEGER,
    at INTEGER NOT NULL,
    PRIMARY KEY (account_id, window_id)
  );
  `,
  // 7: the persisted activity feed (P10) - the same lines the renderer
  // shows, surviving restarts so reopening the app shows what happened
  // rather than an empty feed. Bounded by the store, purged with D-13.
  `
  CREATE TABLE activity_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    kind TEXT NOT NULL,
    text TEXT NOT NULL,
    at INTEGER NOT NULL
  );
  `,
  // 8: the task graph (R1) - work that exists but must not run yet. A task
  // row can now be kind 'work' or 'decision' (a parked decision card), hold
  // a gate (after-task, quota-reset, at-time, captain) with an optional
  // expiry, and sit in the queued state until one ready sweep clears it.
  `
  ALTER TABLE tasks ADD COLUMN kind TEXT NOT NULL DEFAULT 'work';
  ALTER TABLE tasks ADD COLUMN gate_kind TEXT;
  ALTER TABLE tasks ADD COLUMN gate_ref TEXT;
  ALTER TABLE tasks ADD COLUMN gate_until INTEGER;
  ALTER TABLE tasks ADD COLUMN gate_reason TEXT;
  ALTER TABLE tasks ADD COLUMN difficulty TEXT;
  `,
  SCHEDULES_TABLE,
  // 10: running background jobs (R2). A row exists only while its process
  // runs; rows found at boot were interrupted by the quit and are reported
  // honestly, then cleared.
  `
  CREATE TABLE jobs (
    id TEXT PRIMARY KEY,
    owner_id TEXT NOT NULL,
    command TEXT NOT NULL,
    started_at INTEGER NOT NULL
  );
  `,
  REPO_FLEET_MODEL,
  // 12: the durable inbox - fm_inbox generalized to every recipient
  // (firstmate lane, one lane per task) with acknowledge-after-handling
  // semantics: a row is deleted only when the turn that consumed it ended
  // without error, so a failed turn or a quit re-presents the message
  // instead of losing it. Not an event bus: every row has exactly one
  // recipient and one acknowledgement.
  `
  CREATE TABLE inbox (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    recipient TEXT NOT NULL,
    payload TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    delivered_at INTEGER,
    attempts INTEGER NOT NULL DEFAULT 0,
    last_attempt_at INTEGER,
    escalated_at INTEGER
  );
  CREATE INDEX inbox_recipient ON inbox (recipient, delivered_at);
  INSERT INTO inbox (recipient, payload, created_at)
    SELECT 'firstmate', payload, created_at FROM fm_inbox ORDER BY id;
  DROP TABLE fm_inbox;
  `,
  // 13: the supervision session (design B) - the durable outcome store for
  // triaged fleet events (append-only; effects commit in the same
  // transaction, which is what replaces the source's cursor-and-replay
  // machinery), and a task ref on inbox rows so a supervision-lane wake
  // knows which task it is about.
  `
  CREATE TABLE supervision_outcomes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    task_id TEXT NOT NULL,
    wake TEXT NOT NULL,
    verdict TEXT NOT NULL,
    summary TEXT NOT NULL,
    at INTEGER NOT NULL
  );
  ALTER TABLE inbox ADD COLUMN ref TEXT;
  `,
  // 14: durable captain-scope notes (stage 0). The memories row is a cache
  // of the latest revision; memory_revisions is authoritative, append-only,
  // and transactional with the current-row update. Origin is a closed
  // enum stamped by code, never by model prose.
  `
  CREATE TABLE memories (
    id TEXT PRIMARY KEY,
    kind TEXT NOT NULL,
    scope TEXT NOT NULL,
    origin TEXT NOT NULL,
    content TEXT NOT NULL,
    status TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    version INTEGER NOT NULL
  );
  CREATE TABLE memory_revisions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    memory_id TEXT NOT NULL,
    version INTEGER NOT NULL,
    op TEXT NOT NULL,
    content TEXT,
    origin TEXT NOT NULL,
    evidence TEXT NOT NULL,
    at INTEGER NOT NULL
  );
  `,
  // 15: supervision outcome provenance (PoC-2 C1). card_id joins to cards so
  // escalated-and-acted vs escalated-and-dismissed is labelled going forward.
  // model / prompt_sha / tools_sha / steered / wake_kind stamp the session
  // that produced the verdict. All nullable: a value that is not at the
  // existing outcome+inbox write stays null rather than inventing plumbing.
  `
  ALTER TABLE supervision_outcomes ADD COLUMN card_id TEXT;
  ALTER TABLE supervision_outcomes ADD COLUMN model TEXT;
  ALTER TABLE supervision_outcomes ADD COLUMN prompt_sha TEXT;
  ALTER TABLE supervision_outcomes ADD COLUMN tools_sha TEXT;
  ALTER TABLE supervision_outcomes ADD COLUMN steered INTEGER;
  ALTER TABLE supervision_outcomes ADD COLUMN wake_kind TEXT;
  `,
  // 16: the confirmed missed-escalation label (PoC-2 C3). Under-escalation is
  // otherwise unobservable: a routine verdict produces one feed line and no
  // captain contact. The Firstmate's flag_missed_escalation tool stamps the
  // routine row the captain confirmed should have reached him. Nullable and
  // additive, exactly like migration 15: an unflagged row stays null, which
  // is "no label", never "not a miss".
  `
  ALTER TABLE supervision_outcomes ADD COLUMN missed_escalation INTEGER;
  ALTER TABLE supervision_outcomes ADD COLUMN missed_note TEXT;
  ALTER TABLE supervision_outcomes ADD COLUMN missed_at INTEGER;
  `,
  // 17: the task record (task-system design P0, captain decisions D2/D5/D6).
  // A task is a record, not a runtime handle: projects (Scratch plus one per
  // managed repo) mint per-project keys, and tasks gain the record columns -
  // key, project, parent, the five-value status with activity and close
  // reason, priority, goal and intent, outcome, delivery facts, assignee and
  // model, start policy, the worktree's own state, and timestamps. The
  // backfill maps every pre-existing status in code. SQLite cannot add a
  // NOT NULL column without a default to a populated table, so project_id,
  // key and updated_at are nullable here and enforced by TaskService.
  migrateTaskRecord,
  // 18: the task graph tables. `task_links` carries typed edges (blocks,
  // related, discovered-from); the one-to-one after-task gate becomes a
  // blocks edge and its gate columns clear. `task_events` is the per-task
  // timeline written in the same transaction as the change it describes.
  // `captain_asks` is the capture table (P1 writes it; the schema lands
  // with its siblings so one migration set defines the record).
  migrateTaskGraph,
  // 19: one `created` event per pre-existing task, so every timeline starts
  // at its row's birth even for tasks older than the timeline.
  migrateCreatedEvents,
  // 20: the board sequence (task-system P3, design section 9). One row,
  // one counter, bumped inside every TaskService write transaction so a
  // `seq` is minted exactly when a mutation commits and never reused -
  // the journal rule beads learned the hard way (design section 2.1): a
  // client applying pushes in seq order can never skip one. Additive and
  // reversible (drop the table); nothing else reads it.
  `
  CREATE TABLE task_board (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    seq INTEGER NOT NULL
  );
  INSERT INTO task_board (id, seq) VALUES (1, 0);
  `,
  // 21: convert the per-account activation shortlist into the install's
  // model-slot record so an upgrade rearranges nothing. Additive (a new
  // settings KV row); the old model-activation row stays unread for one
  // release. Reversible by deleting the model-slots key.
  migrateModelSlots,
  // 22: wake dedupe by content (interaction P0, WI-3). Inbox rows carry the
  // sha256 of their payload, backfilled for rows already queued, and
  // `inbox_acks` remembers the newest acked content per lane and ref for
  // the short dedupe window, since the ack itself deletes the row. Additive
  // and reversible: drop the column and the table; delivery never reads
  // either.
  migrateInboxContentHash,
  // 23: fleet hygiene backfill (interaction P0, WI-7). Rows must tell the
  // truth: a closed row always has closed_at (migration 17 mapped legacy
  // closed statuses without one, hiding them from the board's recent
  // window), and a cancelled or discarded row whose worktree is gone no
  // longer says `present`. A row whose worktree still exists keeps
  // `present` - that is still the truth - and boot reconciliation retires
  // it when nothing would be lost. Additive and reversible: every value
  // changed is recorded in `task_hygiene_backfill` (old and new), so
  // restoring old_value per row and dropping the table undoes it.
  migrateTaskHygiene,
  CARD_REVISIONS_TABLE,
  CARD_DUPLICATE_LABEL,
  // 26: follow-ups stop being children (captain, 2026-09-14). P2 filed a
  // crewmate's follow-up as a CHILD of the task it was discovered from as
  // well as discovered-from it, and the parent close rule then refused to
  // close that task while any follow-up stayed open - so work the captain
  // asked for could not land behind planned work nobody had chosen, with
  // no card to say why. Discovery is provenance: the discovered-from edge
  // carries it, and only a `blocks` edge holds an origin up. This detaches
  // the redundant parent edge from every live row whose parent is also its
  // discovered-from origin, which frees the tasks stuck today; blocks
  // edges are untouched, so a real dependency still holds. Closed rows
  // keep their history - they gate nothing. Reversible: every detached
  // parent is recorded in `followup_parent_backfill`.
  migrateDetachFollowups,
  RETIRE_LIVE_PROTOTYPE_KIND,
  // 28: the park machinery is gone (cards/tasks/agents P0, WI-1; captain
  // ruling D3 a, 2026-09-15). "Later" used to park a decision card as an
  // open `park-<cardId>` decision row (R1), or hold the Firstmate's own
  // decision row with a `gate_until`, and a sweep brought the card back a
  // day later. Nothing resurfaces a card any more, so every row still
  // waiting on a park is a wait that can never end: it closes as
  // dropped/superseded with a `closed_at`, its history intact. Additive and
  // reversible: each closed row is recorded in `park_row_backfill` with the
  // gate it carried, so restoring status/closed_reason/closed_at/gate per
  // row and dropping the table undoes it.
  migrateClosePark,
  // 29: one card, actions with effects (cards/tasks/agents P1; captain
  // rulings D1 a and D2, 2026-09-15). The wire lost its `kind`: a card with
  // actions is a decision, one without a note, and the badge derives from
  // the actions and the new `author` column (crewmate, firstmate, host -
  // backfilled from the id shapes each writer used). The host no longer
  // dispatches on an action id, so every OPEN card's reserved ids become
  // the effects they meant (`migrateLegacyActions`: merge-pr/land -> settle
  // merge, discard -> settle discard, open-settings -> open settings, the
  // host ops, and keep/later/dismiss dropped - close is every card's keep).
  // Closed cards are history and untouched. The `kind` columns stay and
  // new rows write `card`. Additive and reversible: each rewritten card is
  // recorded in `card_effect_backfill` with its actions as they were, so
  // restoring `actions_json` per row, dropping `author`, and dropping the
  // table undoes it.
  migrateCardEffects,
  // 30: retire the `delivered` status (cards/tasks/agents P2, WI-11; captain
  // ruling D5′). `finish` was its only producer, and the captain reads a
  // finished task that needs nothing from him as clutter ("if it's finished
  // and doesn't need me, why is it even there?"); an idle crewmate with
  // unlanded work now stays `active` and resumable until merged, landed, or
  // discarded. Every historical `delivered` row becomes `done` - its
  // `closed_reason` (finished) already records how it closed and its
  // `closed_at` stands - so the status enum drops the value. Additive and
  // reversible: each rewritten row is recorded in `delivered_status_backfill`,
  // so restoring `status` per row and dropping the table undoes it.
  migrateRetireDelivered,
  // 31: a captain's merge click survives an in-flight crewmate turn and an
  // app restart. New databases already receive the column with the task
  // record; this adds it to databases that predate the intent queue.
  (db) => addColumn(db, "tasks", "pending_settle_json", "TEXT"),
  // 32: every firstmate- and supervision-lane inbox row carries its
  // `origin` (the served frame's finer sub-type, `ServedOrigin`), stamped by
  // the emitter, so origin classification reads a column instead of the
  // `[fm-op]`/`[user]` wording. Rows already queued when the app upgrades
  // were written before the column; they are translated ONCE here by the
  // text rules the classifier used to apply at read time
  // (`legacyInboxOrigin`), so a pending scheduled wake keeps its create
  // gate across the upgrade. Task-lane rows stay null. Additive and
  // reversible: dropping the column undoes it.
  migrateInboxOrigin,
  // 33: the personal-extension store (talk-to-personalize Step 2, decision
  // Q7). One table for every extension's slice, namespaced by extension id
  // and keyed by extension id + key; values are JSON text. The core caps
  // a slice's bytes on write (PERSONAL_STORE_MAX_BYTES), so the table has
  // no size rule of its own. The D-13 purge clears it. Additive and
  // reversible: dropping the table undoes it.
  `
  CREATE TABLE IF NOT EXISTS plugin_kv (
    extension_id TEXT NOT NULL,
    key TEXT NOT NULL,
    value TEXT NOT NULL,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (extension_id, key)
  );
  `,
  // 34: the work shape a task was routed from, and the rule that decided
  // its tier (intelligence-bucket routing S2, captain-approved 2026-09-18).
  // `tasks.shape_json` holds the `WorkShape` the host computed at
  // commission - the Firstmate's facts (basis, premium ask, model
  // override) plus the host's kind and basis verdict - so a queued row
  // dispatches from the same shape it was commissioned with, and the
  // offline corpus finally has the input beside the outcome.
  // `routing_decisions.rule` is the table row that answered (R0-R8),
  // typed rather than read back out of the reasons prose.
  // `tasks.difficulty` keeps holding the tier, now computed instead of
  // judged, so gate refs, the exporters and the replay engine are
  // untouched. New databases already receive `shape_json` with the task
  // record; this adds it to databases that predate the shape. Additive and
  // reversible: dropping both columns undoes it.
  migrateWorkShape,
  // 35: the tier a routing decision was actually SERVED at
  // (intelligence-bucket routing S5). `bucket` records the slot the policy
  // asked for; when no model in it could serve, the ladder answers from a
  // weaker slot and only the reasons prose said so. The column records
  // that outcome as a typed fact, so the downgrade rate is a join rather
  // than a regex over English. Equal to `bucket` on a decision the ladder
  // served as asked, null on rows written before the column. Additive and
  // reversible: dropping the column undoes it.
  migrateRoutingServed,
  // 36: the repository's own delivery rigor (delivery rigor phase 3). Null
  // was historically treated as a derived value; migration 44 backfills it
  // to standard. A value is the standing answer the captain set
  // by talking (`configure_repo rigor`), read by `rigorFor` as `repoRigor`
  // in place of phase 2's repo-note convention. Additive and reversible:
  // dropping the column undoes it.
  migrateRepoRigor,
  // 37: the workspace KIND (`project` | `personal`), lifting the personal
  // workspace out of `delivery` where it had been a third posture. Delivery
  // says only where a change lands; a personal workspace lands nothing,
  // because a crewmate there builds in place. Existing `live` rows become
  // the personal kind on the local-only posture nobody reads. Additive and
  // reversible: dropping the column and restoring `live` undoes it.
  migrateRepoKind,
  CARD_MESSAGES_TABLE,
  // 39: saved GPT-5.6 slot picks follow the GPT-6 rows the starter map now
  // names (captain, 2026-09-22). gpt-5.6-sol moves to gpt-6-sol,
  // gpt-5.6-terra and gpt-5.6-luna both move to gpt-6-luna, and each pick
  // keeps the slots the user chose. The old id stays in `seen` and the new
  // id is marked seen too, so a turned-off row is not seeded back on.
  // Astra is not in the map. No-op when the row names none of the three.
  // Reversible by the inverse map, except where terra and luna were unioned
  // onto one key.
  migrateGpt6Slots,
  // 40: where each project lives (git integration PR 1.1): the host kind
  // (`github | gitlab | bitbucket | git | none`) and host name, read from
  // the row's own `origin` through `forgeOf` - the same parser the forge
  // seam and the Firstmate's context read. Every backfilled value is logged
  // in `forge_backfill` beside the origin it came from, like migration 23's
  // hygiene log. Additive and reversible: dropping the two columns and the
  // log undoes it.
  migrateRepoForge,
  addCardPictures,
  // 42: the published views of the record (plugin data surface, Phase B;
  // src/core/storage/views.ts is their one writer): the nine `v_*_v1`
  // views a plugin's read-only query may reach, and the indexes their joins
  // lean on. Later migrations run with the views dropped (`migrate` in
  // db.ts), so a column a view reads can still be dropped or renamed.
  // Additive and reversible: dropping the views and the three indexes
  // undoes it.
  migratePublishedViews,
  // 43: the installed plugins (one plugin vehicle, Phase A; captain calls
  // A1a-A3a of 2026-09-24). One row per plugin the captain added from npm,
  // a git address or a folder: where it came from (`source` + the `spec`
  // he named), what it was pinned to (`pinned`: a version and its
  // integrity, a commit, or a content hash), its name and version, the
  // capabilities he CONSENTED to (JSON; the host serves these and never
  // what the files on disk ask for), and when it went in. `pending_json` is
  // a staged install or update waiting on his answer on the consent card;
  // a row whose `installed_at` is null was never added. Additive and
  // reversible: dropping the table undoes it.
  `
  CREATE TABLE IF NOT EXISTS plugins (
    id TEXT PRIMARY KEY,
    source TEXT,
    spec TEXT,
    pinned TEXT,
    name TEXT,
    version TEXT,
    capabilities_json TEXT,
    installed_at INTEGER,
    updated_at INTEGER NOT NULL,
    pending_json TEXT
  );
  `,
  setStandardRigor,
  // 45: idle crew recovery (captain-approved 2026-09-26; docs/inbox.md and
  // docs/report-sort.md). The inbox gains the honest retry's state: a
  // provider-failed delivery counts in `failures` instead of spending an
  // attempt, `failing_since` is when that row first failed at the provider,
  // and `next_attempt_at` is when the row is next due - the backoff, or the
  // grace after a refused delivery - so `pending` reads one column instead
  // of a fixed grace. Rows already waiting keep today's spacing. The task
  // record gains the durable idle clock: `idle_since` (set at every idle
  // boundary, cleared when a turn starts), and the ladder's rung, wake
  // count and last action time; new databases already receive those four
  // with the task record. Additive and reversible: dropping the seven
  // columns undoes it.
  migrateIdleRecovery,
  // 46: the two graph gaps (primitives review P1). A task's basis verdict
  // is derived at every read (`TaskService.graph.basisHolds`), and the review a
  // builder's verdict came from is read off the parent edge
  // (`TaskService.graph.verdictReviewOf`), so the stamps that cached them leave
  // the record: `basis_verified` from the shape and `reviewTaskId` from the
  // delivery facts. Reversible: both are derived from what stays - the
  // basis task's state and the review's parent edge.
  `
  UPDATE tasks SET shape_json = json_remove(shape_json, '$.basis_verified')
    WHERE json_type(shape_json, '$.basis_verified') IS NOT NULL;
  UPDATE tasks SET delivery_json = json_remove(delivery_json, '$.reviewTaskId')
    WHERE json_type(delivery_json, '$.reviewTaskId') IS NOT NULL;
  `,
  // 47: the gate becomes a witness (the primitives review, P2): a round
  // cap is a hold on the gate that exists, so an active builder whose cap
  // stands unanswered - `ciCapAt` / `reviewCapAt` past any `capAnsweredAt` -
  // gets the `captain` gate the cap now places (ref the head it was reached
  // at). Only rows with no gate are touched. Additive and reversible: each
  // row is logged in `cap_gate_backfill`, so clearing the gate of every
  // logged row and dropping the log undoes it.
  migrateCapGates,
  // 48: the typed wake envelope (the primitives review, P3; docs/inbox.md
  // "The wake envelope"). An inbox payload is `{v, facts, ways}` or, for
  // prose, `{v, text}`, rendered once where it is served; every row already
  // queued is prose and is wrapped as `{v: 1, text}`. `content_hash` keeps
  // the hash of the text, so a wake queued or acked before the upgrade
  // still dedupes the same prose after it. No published view reads the
  // inbox. Reversible: setting each payload back to its `$.text` (a typed
  // row to its rendered prose) and restamping its hash undoes it.
  "UPDATE inbox SET payload = json_object('v', 1, 'text', payload);",
  // 49: a wake's durable once-identity (the primitives review, P3;
  // docs/inbox.md "The wake envelope"). A wake that goes out once per fact
  // - the honest retry's still-down wake once per outage, the job bound once
  // per job - names it, and `InboxStore.enqueueWake` records the name for
  // the wake's task here, in the transaction that queues the row. It
  // replaces two in-memory markers. No record that already exists holds
  // it: `inbox_acks` keeps one ack per lane for five minutes, the task
  // timeline is the captain's history, and the whose-turn ledger names no
  // fact and records no outage wake. Additive and reversible: dropping the
  // table undoes it.
  `
  CREATE TABLE inbox_once (
    ref TEXT NOT NULL,
    once_key TEXT NOT NULL,
    at INTEGER NOT NULL,
    PRIMARY KEY (ref, once_key)
  );
  `,
  // 50: one decision ledger (the primitives review, P6; docs/decision-models.md
  // "The decision ledger"). `routing_decisions`, `account_decisions` and
  // `supervision_outcomes` become one `decisions` table with a `kind`
  // (`routing`, `account`, `sort`), written only by `DecisionStore`. Every
  // row moves: a sort row keeps its id, because the Firstmate's log and the
  // `decided` events name it; routing and account rows are numbered after
  // them in their own order. A rule-sorted row's `rule:<id>` stamp moves
  // from `model` to `rule`, where a routing row's rule already sits. A sort
  // row gains `facts_json`, the typed facts of the wake it recorded. The
  // three old names stay as read-only views over the table (views.ts), so
  // every reader - the published views, Observe, the exporters, the miss
  // deriver and the replay scorer - reads the same rows. Reversible:
  // re-creating the three tables from their kinds (the stamp back into
  // `model`) and dropping `decisions` undoes it.
  migrateDecisionLedger,
  // 51: the status a pushed plan-window reading carried (W1 S3; docs/quota.md
  // "Typed cut-offs"). Claude's session says whether a window still allows
  // work (`allowed`, `allowed_warning`) or refuses it (`rejected`), and that
  // word was dropped at the store. Nullable: a reading from before this
  // column has no status, which is unknown, never `allowed`. Rows written
  // before it also hold `resets_at` in epoch SECONDS (read now as ms), so a
  // reset is trusted only on a `rejected` reading, which is always new. No
  // published view reads the table. Additive and reversible: dropping the
  // column undoes it.
  `
  ALTER TABLE pushed_quota ADD COLUMN status TEXT;
  `,
  addCardAwaiting,
  // 53: the quiet ledger (FI3-152, direction A). `test_path` is the failing
  // test a filing names; the host refuses a second open row for the same
  // path. `captain_opened_at` is the seen mark: Charted counts crew-filed
  // rows the captain has not opened. `verdict` is the one line the
  // Firstmate records when leaving a filing planned. All nullable. No
  // published view reads them. Additive and reversible: dropping the
  // columns undoes it.
  (db) => {
    addColumn(db, "tasks", "test_path", "TEXT");
    addColumn(db, "tasks", "captain_opened_at", "INTEGER");
    addColumn(db, "tasks", "verdict", "TEXT");
  },
  addCardAnswers,
  addCardWidth,
  addCardModel,
  addCardEvidence,
  // 58: only profiles created under immediate-welcome behavior can be eligible.
  // Preserve legacy timestamps/cards; a missing legacy stamp is not a new install.
  (db, fresh) => {
    db.prepare(`INSERT INTO settings (key, value) VALUES ('first-run', ?)
      ON CONFLICT(key) DO UPDATE SET value = json_set(CASE WHEN json_valid(settings.value) THEN settings.value ELSE json_object('welcomedAt', NULL, 'firstTurnAt', NULL) END, '$.welcomeState', ?)`).run(
      JSON.stringify({
        welcomedAt: null,
        firstTurnAt: null,
        welcomeState: fresh ? "uninitialized" : "skipped",
      }),
      fresh ? "uninitialized" : "skipped",
    );
  },
  addCardSentBack,
  addScheduleCaptainRequested,
  // 61: durable release tracking (docs/release-notes.md "Version tracking").
  // The one place a profile created after tracking began is told apart from
  // one that already had saved work, so the classification is recorded here,
  // once, and never guessed later. The baseline starts unknown. An existing
  // row is kept. Additive and reversible: deleting the `release-tracking`
  // settings row undoes it.
  (db, fresh) => {
    db.prepare(
      "INSERT INTO settings (key, value) VALUES ('release-tracking', ?) ON CONFLICT(key) DO NOTHING",
    ).run(
      JSON.stringify({
        schema: 1,
        profile: fresh ? "fresh" : "legacy",
        baseline: null,
        previous: null,
        deliveries: {},
        unresolved: [],
      }),
    );
  },
  // 62: the answer-delivery check's saved state, one set per captain message
  // (docs/task-capture.md "Answer delivery"). `delivery` is where the message
  // stands (`AskDelivery`); `delivery_facts` the actions that took effect and
  // the refused attempts after Firstmate read it (JSON); `notice_card_id` the
  // one notice raised for it. Every row that exists now is `legacy` and never
  // checked; the opener writes `pending` on the rows that follow. No published
  // view reads the columns. Additive and reversible: dropping the three
  // columns undoes it.
  (db) => {
    addColumn(db, "captain_asks", "delivery", "TEXT NOT NULL DEFAULT 'legacy'");
    addColumn(db, "captain_asks", "delivery_facts", "TEXT");
    addColumn(db, "captain_asks", "notice_card_id", "TEXT");
  },
  // 63: where a task's crewmate runs (multi-machine piece 8, FI3-687;
  // docs/helper.md "Holding a conversation"): the id of the paired computer
  // that runs work holding its conversation, or null for this Mac. Every row
  // that exists runs here, so nothing is backfilled. Written only by
  // `TaskService.placement.setDevice`. No published view reads the column. Additive
  // and reversible: dropping the column undoes it.
  (db) => addColumn(db, "tasks", "device_id", "TEXT"),
  addRepoRunsOn,
  addCardAttachment,
  // 66: an honest usage ledger (the Usage tab, docs/usage.md). How a row
  // names its model (`model_source`: `served` when the provider said which
  // model answered, `requested` when it is the model the session asked
  // for), where its cost came from (`cost_source`: `listed-prices` or
  // `claude`), and the cost by token category where the session priced
  // each one apart. Every row that exists keeps null in all six: its model
  // is the one recorded then, which for Claude may sum several, and its
  // price source was not kept. `UsageStore.record` is the one writer. No
  // published view reads the columns. Additive and reversible: dropping
  // the six columns undoes it.
  (db) => {
    addColumn(db, "usage_events", "model_source", "TEXT");
    addColumn(db, "usage_events", "cost_source", "TEXT");
    addColumn(db, "usage_events", "cost_input", "REAL");
    addColumn(db, "usage_events", "cost_output", "REAL");
    addColumn(db, "usage_events", "cost_cache_read", "REAL");
    addColumn(db, "usage_events", "cost_cache_write", "REAL");
  },
  addCardPlace,
  // 68: the Firstmate's reply line beside each captain message (FI3-1089's
  // plan; docs/composer.md "The last turn"), as JSON `{ text, problem? }`,
  // so the last turn above the input comes back after a relaunch. Null
  // until a turn that read the message ends, and on every row written
  // before it. Written only by `TaskService.capture.setAskReply`. No published view
  // reads the column. Additive and reversible: dropping the column undoes it.
  (db) => addColumn(db, "captain_asks", "reply", "TEXT"),
  addCardRisk,
  addCardReplies,
  // 71: whom a task's event concerns (FI3-1189's rule 1; docs/task-record.md
  // "Whom an event concerns"). An event is written once, on its own task;
  // each row here names one other task it concerns, how the event's task
  // stands to it (`relation`, from the typed links when it was written),
  // and the task it reached that one through, when a replacement carried
  // it (`via`). That task's Activity reads it as a row from the other task.
  // Written only by `TaskService`, in the transaction that writes the event.
  // No published view reads the table. Additive and reversible: dropping
  // the table undoes it.
  `
  CREATE TABLE task_event_concerns (
    event_id INTEGER NOT NULL,
    task_id TEXT NOT NULL,
    relation TEXT NOT NULL,
    via TEXT,
    PRIMARY KEY (event_id, task_id)
  );
  CREATE INDEX task_event_concerns_task ON task_event_concerns (task_id);
  `,
  addCardMessageRevision,
  // 73: remove whole keep-open actions from open cards and freeze pending
  // explain wakes as prose. Originals in keep_open_backfill undo the rewrite;
  // closed cards, revisions, action observations and steer events stay intact.
  retireKeepOpen,
  // 74: a turn a quit or crash cut (docs/inbox.md, "A turn a quit or crash
  // cut"). `cuts` counts the turns serving an inbox row that a quit or crash
  // cut short: the boot reset gives each one's attempt back and adds one
  // here, and a crewmate's replay says it is one. Every row that exists
  // starts at 0, so a row a quit left in flight before this build keeps the
  // attempt it spent. Written only by `InboxStore`. No published view reads
  // the column. Additive and reversible: dropping the column undoes it.
  (db) => addColumn(db, "inbox", "cuts", "INTEGER NOT NULL DEFAULT 0"),
  // 75: a background job the app's own quit stopped; its own comment says what and how to undo it.
  addJobStoppedByQuit,
  // 76: a confirmed manual start that did not begin (FI3-1478). JSON
  // `{ reason }` on the open row, so reopening the board or the record
  // keeps the reason. Null once the attempt is retried or resolved, and
  // on every row written before it. Written only by `TaskService`. No
  // published view reads the column. Additive and reversible: dropping
  // the column undoes it.
  (db) => addColumn(db, "tasks", "start_notice", "TEXT"),
  addCardHoldsPlace,
  addScheduleRules,
  addScheduleCalendars,
  addScheduleDeliveries,
  // 81: Knowledge owns standing directions. Startup carries active directions
  // and removes the former notes tables before starting any agents.
  // Earlier builds refuse this profile rather than reviving a notes writer.
  "SELECT 1;",
  addCardRequiredActions,
  // Thinking is an optional subset of output, not another billable category.
  (db) => addColumn(db, "usage_events", "reasoning", "INTEGER"),
  // Typed declarations and one bounded start commitment per task; no live history.
  (db) => {
    addColumn(db, "repos", "placement_requirements_json", "TEXT");
    addColumn(db, "tasks", "placement_json", "TEXT");
    db.exec(
      "UPDATE repos SET runs_on = 'automatic' WHERE kind = 'project' AND origin IS NOT NULL AND trim(origin) <> ''",
    );
    db.exec(
      "CREATE INDEX tasks_pending_placement ON tasks(id) WHERE json_extract(placement_json, '$.reservation') = 'pending'",
    );
  },
  // 85: a recorded wait holds the start, never the merge (INF-416 piece E).
  // Every blocks edge already in place keeps holding the close, so no hold
  // changes under an existing row. A new link holds the close only where
  // someone promised it.
  (db) => {
    addColumn(db, "task_links", "holds_merge", "INTEGER NOT NULL DEFAULT 0");
    db.exec("UPDATE task_links SET holds_merge = 1 WHERE type = 'blocks'");
  },
  // 86: protocol 9 publishes one reach reading; preserve saved placement words.
  (db) => {
    const rows = db
      .prepare("SELECT id, placement_json FROM tasks WHERE placement_json IS NOT NULL")
      .all() as { id: string; placement_json: string }[];
    const write = db.prepare("UPDATE tasks SET placement_json = ? WHERE id = ?");
    for (const row of rows) {
      const placement = JSON.parse(row.placement_json) as {
        snapshot?: { candidates?: Record<string, unknown>[] };
      };
      const candidates = placement.snapshot?.candidates;
      if (!Array.isArray(candidates)) continue;
      let changed = false;
      placement.snapshot!.candidates = candidates.map((candidate) => {
        if (!("connecting" in candidate)) return candidate;
        const { connecting, ...kept } = candidate;
        changed = true;
        return {
          ...kept,
          ...(connecting === true && kept.reach === undefined ? { reach: "connecting" } : {}),
        };
      });
      if (changed) write.run(JSON.stringify(placement), row.id);
    }
  },
  addCardReviewTask,
  addCardMinimized,
  addScheduleEvents,
  addScheduleEventFilter,
  addScheduleEventConnection,
  addRepoScope,
  addCardContinues,
  // One durable association per task conversation (INF-1288).
  `CREATE TABLE task_sessions (
    task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
    conversation TEXT NOT NULL,
    resume_token TEXT NOT NULL,
    file TEXT NOT NULL,
    computer TEXT,
    device_id TEXT,
    provider TEXT,
    model TEXT,
    account_id TEXT,
    opened_at INTEGER NOT NULL,
    last_at INTEGER NOT NULL,
    began TEXT NOT NULL,
    PRIMARY KEY (task_id, conversation)
  );`,
  // The checked relationships a task names one of (INF-1296 piece 2,
  // docs/task-record.md "Relationships"): its basis, the task it branches
  // from and the attempt it retries leave the work shape for a row each.
  // The name moves exactly as the shape kept it, with the task it resolves
  // to now; who named it and when were never recorded, so they stay null.
  // An empty name named nothing, so it moves nowhere. None of them is a
  // dependency: the ready query never reads this table. TaskService is the
  // one writer. Reversible: write each `ref` back into its shape field and
  // drop the table.
  migrateTaskReferences,
  // INF-1348: the minute pass and its feed refresh should seek their rows,
  // not scan historical card bodies and every task event. Derived indexes
  // only; dropping them reverses this migration without changing saved data.
  addHousekeepingIndexes,
  // A task's running work leaves the task row for a row of its own
  // (INF-1296 piece 3, docs/task-record.md "A task's execution record"):
  // the resume token, the computer and account, the committed placement,
  // the idle clock and recovery rung, a start that did not begin, and the
  // current turn's declarations out of the delivery facts. Each value moves
  // as saved, and the resume token names its conversation only where
  // task_sessions records that conversation for the task, so a token from
  // before associations stays resumable without one made up. The row keeps
  // its columns, emptied. Reversible: write each value back to its column
  // and field and drop the table.
  migrateTaskExecution,
  // A task's policy inputs leave the work shape for a row of their own
  // (INF-1296 piece 3, docs/task-record.md "A task's policy record"): the
  // delivery, merging and care asked for at filing and the live edits since,
  // each as saved. A value of another type than its field declares stays in
  // the shape. The closed snapshot stays on the delivery facts. Reversible:
  // write each value back into its shape field and drop the table.
  migrateTaskPolicies,
  // A task's delivery facts leave the delivery column for two records of
  // their own (INF-1296 piece 4, docs/task-record.md "A task's change
  // evidence and permissions"): its change evidence - how it delivers, the
  // change, the version its readings were taken at, checks, reviews,
  // ledgers, validation, the story, risk and watches - and its permissions
  // and effects - the merge approval with its lineage and any attempt in
  // flight, completion offers, other reviewed pull requests, write asks,
  // required actions, the override, a refused card, the validation
  // permissions and a settle that has not run. Each value moves as saved;
  // the column keeps the closed policy snapshot and an older result copy,
  // and an unreadable delivery is left as saved. Nothing is sent, granted
  // or resumed here. Reversible: merge each row's fields back into the
  // column (the settle into its own) and drop the tables.
  migrateTaskDeliveryRecords,
  // INF-1296 piece 5: immutable specifications and owned shape records replace mixed columns.
  migrateTaskRecordRetirement,
  addCardAnswering,
  // INF-1610 piece 2 (docs/task-capture.md "How a message ends"): each
  // captain message is followed until a card the captain accepts answers
  // it. `followed` marks the messages saved from now on - every existing
  // row stays null and is never asked about again; `continues` the earlier
  // message whose open work it joined; `answer_card_id` with `accepted_at`
  // the card they accepted, and `answered_at` when that became final;
  // `crewmate_asked_at` the one time its last crewmate was asked for the
  // answering card. No published view reads them. Dropping the six
  // columns reverses it.
  (db) => {
    addColumn(db, "captain_asks", "followed", "INTEGER");
    addColumn(db, "captain_asks", "continues", "TEXT");
    addColumn(db, "captain_asks", "answer_card_id", "TEXT");
    addColumn(db, "captain_asks", "accepted_at", "INTEGER");
    addColumn(db, "captain_asks", "answered_at", "INTEGER");
    addColumn(db, "captain_asks", "crewmate_asked_at", "INTEGER");
  },
  // INF-1670: who answers a reply under a card whose author cannot
  // (`Card.answeredBy`), as text: "firstmate" on the host's stuck alert.
  // Null keeps existing cards as they were; CardStore is the only writer and
  // no published view reads it. Dropping the column reverses it.
  addCardAnswerer,
  // INF-1482: the existing installer record distinguishes guidance from panels.
  // Existing rows remain panels; no published view reads it. Drop kind to reverse.
  addPluginKind,
  // Preserve existing continuing work while retiring its feature-specific kind.
  migrateOngoingWork,
  // INF-1868 piece 1: the host's typed change record, one change per open
  // task that carries one, read out of its delivery facts; the facts stay
  // where they were and every reader reads them there. Dropping the two
  // tables reverses it.
  migrateChanges,
  // INF-1876: the host holds nothing on a builder for its review, so the
  // `blocks` edge every host review carried onto its builder goes; the
  // parent edge stays the one join. Nothing reverses it: the edge was the
  // retired hold's own record.
  retireReviewEdges,
  // Incremental completed-operation observations; TaskService is the writer.
  REPETITION_TABLES,
  // INF-2062: when a started task went back to the backlog, on its running
  // work's row. Null on every existing row, which is not in the backlog.
  // Written only by `TaskService`. No published view reads the column.
  // Additive and reversible: dropping the column undoes it.
  (db) => addColumn(db, "task_execution", "backlog_since", "INTEGER"),
  // INF-2205 piece B: the panels the host stopped (docs/personal-panels.md,
  // "A stopped panel"), one row per stopped runtime, keyed by where the
  // panel came from, its id, live or draft, and the code version stopped,
  // with the incident that stopped it. `PanelStops` is the only writer; a
  // row stays until the captain's Retry or the panel's removal. No
  // published view reads it. Additive and reversible: dropping the table
  // undoes it.
  `
  CREATE TABLE IF NOT EXISTS panel_stops (
    source TEXT NOT NULL,
    panel_id TEXT NOT NULL,
    runtime TEXT NOT NULL,
    version TEXT NOT NULL,
    incident_id TEXT NOT NULL,
    reason TEXT NOT NULL,
    at TEXT NOT NULL,
    silent_ms INTEGER,
    termination TEXT NOT NULL,
    PRIMARY KEY (source, panel_id, runtime, version)
  );
  `,
  addCrewResponses,
  addCardContributions,
  // INF-2730: an interim line answers no captain message. Clears the
  // message an author's interim line named, read from the line's own
  // `message_ref` observation; every other line keeps what it answers.
  // Nothing reverses it: the cleared value was never a real answer.
  clearInterimAnswers,
  // INF-2796: the after-merge steps a merge card draws from its saved story.
  // Null on every existing card, which declared none. CardStore is the only
  // writer and no published view reads it. Dropping the column reverses it.
  addCardAfterMerge,
  addRepoQueueFacts,
  addRepoQueuePending,
  // INF-2744: one merge effect. Every OPEN card's settle merge becomes a
  // merge of the task's current change that closes it, and its
  // `request_merge` a merge of that review that continues it
  // (`migrateLegacyActions`). Closed cards are history and untouched; a
  // reader still reads their older effects as the merge (`mergeEffectOf`).
  // Reversible: each rewritten card is recorded in `card_effect_backfill`
  // with its actions as they were.
  migrateOneMergeEffect,
  addRepoQueuePause,
  addCardEnded,
  // INF-3131: the per-task cost limit (docs/usage.md, "The cost limit"). A
  // limit set on one task or one project, and the holds a limit placed on
  // a task that passed it. Empty on every existing install, whose tasks
  // follow the app's own limit (settings). `CostLimitStore` is the only
  // writer; no published view reads them. Dropping the tables reverses it.
  `
  CREATE TABLE cost_limits (
    scope TEXT NOT NULL,
    owner_id TEXT NOT NULL,
    limit_json TEXT NOT NULL,
    at INTEGER NOT NULL,
    PRIMARY KEY (scope, owner_id)
  );
  CREATE TABLE cost_holds (
    task_id TEXT PRIMARY KEY,
    limit_usd REAL NOT NULL,
    spent_usd REAL NOT NULL,
    at INTEGER NOT NULL
  );
  `,
  // INF-3108 piece 1: the Not now, Keep and Dismiss buttons the 0.6.4
  // upgrade dropped come back on every open card still exactly as that
  // upgrade left it (`restoreCloseControls`). A card revised or closed
  // since is untouched. Reversible: each restored card's actions before it
  // are kept in `card_close_control_restore`.
  restoreCloseControls,
  addTaskPin,
  addCardMessageNotes,
  // Original captain captions stay separate from attachment decoration; old rows remain unknown.
  addOriginalCaptainText,
  // Unacknowledged queue eligibility removals remain effects on the approval record, including after close.
  // The expression seek and partial index read only those tasks, never all closed history.
  `CREATE INDEX task_permissions_queue_removals ON task_permissions (
    json_type(merge_authorization_json, '$.queueRemovals'), task_id
  ) WHERE json_valid(merge_authorization_json)
    AND json_type(merge_authorization_json, '$.queueRemovals') = 'array';`,
  REPO_CONTRIBUTION,
  keyboardPresets,
  // A task-less feed line's fact beside its English (docs/i18n.md, "Saved facts"); older lines keep their words.
  (db) => addColumn(db, "activity_events", "said_json", "TEXT"),
  // A task lane stuck at its provider after the same refusal three times in a row.
  addProviderRefusals,
  addCardFiles,
  // INF-3846 piece 3: a put-off choice ("Not until…") the host keeps on the
  // closed card's row until an Automation rule raises the same card again
  // (`PutOffs`, docs/card-authoring.md "Not until"), and the rule names the
  // card it raises in `schedules.card_id` (docs/automation.md, "A rule that
  // shows a card"). Null on every existing card and rule. A partial index
  // finds the kept cards without walking them. `CardStore` and
  // `ScheduleStore` are the only writers and no published view reads
  // either. Dropping the index and both columns reverses it.
  (db) => {
    addColumn(db, "cards", "put_off_json", "TEXT");
    db.exec(
      "CREATE INDEX IF NOT EXISTS cards_put_off ON cards(created_at) WHERE put_off_json IS NOT NULL",
    );
    addColumn(db, "schedules", "card_id", "TEXT");
  },
  // INF-3898 piece 2 (docs/axi-commands.md, "Infinitary from your terminal"):
  // the captain's own command marks what it says and chooses, as it marks
  // task events. A message, a thread line and a card's choice record
  // `command` when `infinitary-axi` sent them; every older row and every
  // window click stays null, unmarked. Their stores are the only writers.
  // Dropping the three columns reverses it.
  (db) => {
    addColumn(db, "captain_asks", "through", "TEXT");
    addColumn(db, "card_messages", "through", "TEXT");
    addColumn(db, "cards", "resolved_through", "TEXT");
  },
  addScheduleRunFound,
  addScheduleEventWaitsFor,
  REPO_BATCH,
  // INF-4104 piece 1 (docs/quota.md, "Credits past the allowance"): what a
  // pushed Claude reading said about extra usage beside its plan window -
  // `overage_status` (`allowed`, `allowed_warning`, `rejected`), the
  // client's `overage_reason` code when it cannot answer, and
  // `using_overage` (1 or 0) when the session is answering on it. Null on
  // every older reading, which said nothing about extra usage: unknown,
  // never off. `PushedQuotaStore` is the only writer and no published view
  // reads the table. Dropping the three columns reverses it.
  (db) => {
    addColumn(db, "pushed_quota", "overage_status", "TEXT");
    addColumn(db, "pushed_quota", "overage_reason", "TEXT");
    addColumn(db, "pushed_quota", "using_overage", "INTEGER");
  },
  addRepoProject,
  addRepoNoChecks,
  SCHEDULE_NOTES_TABLE,
  addRepoBatchGap,
  // Why a level's gate holds a premium ask or a stronger-model retry that no
  // allowance reset can start (`TaskGate.cause`, docs/routing.md
  // "Pictures"): no model placed at the level, or none there reads the
  // pictures the task carries. Null on every existing row, which waits for
  // allowance as before. `TaskService` is the only writer; no published view
  // reads it. Dropping the column reverses it.
  (db) => addColumn(db, "tasks", "gate_cause", "TEXT"),
  migrateAlwaysRoute,
  addProjectCombinedInto,
  addScheduleTask,
  CARD_DRAFTS_TABLE,
  addCardLiveReads,
  // What the captain agreed each panel of an added runbook may do, by its
  // folder (docs/runbooks.md, "Panels"), from the runbook's own add card.
  // Null on every existing row: an added runbook's panels show nothing until
  // the runbook is added again and its card asks. `PluginRecords` is the only
  // writer; no published view reads it. Dropping the column reverses it.
  (db) => addColumn(db, "plugins", "panels_json", "TEXT"),
  // INF-5578 finding 4 (docs/report-sort.md, "Holding a started task until
  // a time"): the app update a started task's hold also ends on - the
  // computer, the version it ran when held, and the version named - as JSON
  // (`TaskGate.update`). Null on every existing row, whose hold ends as
  // before. `TaskService` is the only writer; no published view reads it.
  // Dropping the column reverses it.
  (db) => addColumn(db, "tasks", "gate_update_json", "TEXT"),
  // INF-6115 piece 2: one thread per message (`ASK_THREAD_CARRIES`).
  ASK_THREAD_CARRIES,
  // INF-6115 piece 3 (docs/task-capture.md, "Where a reply was typed"): the
  // card a captain's message was typed under and its line's number in that
  // card's thread. Null on every existing row and on a message typed in the
  // main input. `TaskService` is the only writer; no published view reads
  // it. Dropping the two columns reverses it.
  (db) => {
    addColumn(db, "captain_asks", "typed_card_id", "TEXT");
    addColumn(db, "captain_asks", "typed_line", "INTEGER");
  },
  // Task tags (docs/task-tags.md): each project's own tags, and the tags
  // each task carries, one row per task and tag with who set it and the
  // tag's description revision it was judged at. A row whose state is off
  // keeps a tag a person or the first mate removed, so the decision model
  // never puts it back. The tag index holds each row's state, so a tag's
  // count of the tasks carrying it reads the index alone. Empty on every
  // existing install. `ProjectStore` is the only writer of `project_tags`
  // and `TaskService` of `task_tags`; no published view reads them. Dropping both tables reverses it.
  // i18n-exempt: SQL, never shown
  `
  CREATE TABLE IF NOT EXISTS project_tags (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL,
    name TEXT NOT NULL,
    description TEXT NOT NULL,
    revision INTEGER NOT NULL DEFAULT 1,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE UNIQUE INDEX IF NOT EXISTS project_tags_name ON project_tags (project_id, name COLLATE NOCASE);
  CREATE TABLE IF NOT EXISTS task_tags (
    task_id TEXT NOT NULL,
    tag_id TEXT NOT NULL,
    state TEXT NOT NULL,
    set_by TEXT NOT NULL,
    revision INTEGER,
    at INTEGER NOT NULL,
    PRIMARY KEY (task_id, tag_id)
  ) WITHOUT ROWID;
  CREATE INDEX IF NOT EXISTS task_tags_tag ON task_tags (tag_id, state);
  `,
  addRepoContributorDisclosure,
  // Taking back a message (docs/task-capture.md, "Taking back a message"):
  // when the captain took a message back, and the message a replacement
  // took back, found by its partial index. Null on every existing row.
  // `TaskService` is the only writer; no published view reads them.
  // Dropping the index and the two columns reverses it.
  (db) => {
    addColumn(db, "captain_asks", "taken_back_at", "INTEGER");
    addColumn(db, "captain_asks", "correction_of", "TEXT");
    // i18n-exempt: SQL, never shown to a person
    db.exec(
      "CREATE INDEX IF NOT EXISTS captain_asks_correction_of ON captain_asks (correction_of) WHERE correction_of IS NOT NULL",
    );
  },
  // Pictures you sent: a card line's kept copies, and older first mate
  // replies linked from their message (`addCardMessagePictures`). `CardStore`
  // is the only writer; no published view reads it. Dropping the column
  // reverses it.
  addCardMessagePictures,
  // Changes nothing; an older build refuses the profile on this entry alone
  // (docs/saved-data-compatibility.md, "A reword and a full approval card").
  guardStableWriteAsks,
  // What each Pi request was (docs/usage.md, "What a request was"): its
  // kind, the pause before a turn, whether that turn read its conversation
  // again, whether that was judged against an assumed cache lifetime, the
  // inbox message that woke the run, which counts the provider's reply
  // itself reported, and each request's own counts when one record holds
  // several. Null on every existing row and on Claude's. Requests that never
  // had an accounting record (one with no counts, or a summary's calls Pi
  // gave no result for) go in their own table, which no Settings reader sees.
  // `UsageStore.record` is the only writer; no published view reads them.
  // Dropping the seven columns and the table reverses it.
  (db) => {
    addColumn(db, "usage_events", "request_kind", "TEXT");
    addColumn(db, "usage_events", "pause_ms", "INTEGER");
    addColumn(db, "usage_events", "reread", "INTEGER");
    addColumn(db, "usage_events", "assumed_lifetime", "INTEGER");
    addColumn(db, "usage_events", "woken_by", "TEXT");
    addColumn(db, "usage_events", "measured_counts", "TEXT");
    addColumn(db, "usage_events", "request_calls", "TEXT");
    // i18n-exempt: SQL, never shown to a person
    db.exec(`CREATE TABLE IF NOT EXISTS usage_requests (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      task_id TEXT NOT NULL,
      request_kind TEXT,
      request_calls TEXT NOT NULL,
      pause_ms INTEGER,
      woken_by TEXT,
      at INTEGER NOT NULL
    )`);
    // i18n-exempt: SQL, never shown to a person
    db.exec("CREATE INDEX IF NOT EXISTS usage_requests_task ON usage_requests (task_id)");
  },
  addScheduleAlsoAt,
  addScheduleStandingStarts,
  // Release waits move to tags once (docs/saved-data-compatibility.md,
  // "Release waits moved to tags"); its own comment says what and how to undo it.
  moveReleaseWaitsToTags,
  // Files you sent: a card line's text files, and older first mate replies
  // linked from their message, and a receipt for each older message that
  // sent files (`addCardMessageFiles`). `CardStore` and `AskStore` are the
  // writers; no published view reads either. Dropping the column and the
  // added `receipt` keys reverses it.
  addCardMessageFiles,
  computerCleanupStaysOn,
  // Plan chains saved before the careful review ticks take the tick reading
  // once (docs/saved-data-compatibility.md); its own comment says what and how to undo it.
  stampPlanChainTicks,
  // A rule from a project's own files (docs/project-files.md); its own comment says what and how to undo it.
  addProjectFileRuleColumns,
  // A repository's settings from its own files (docs/project-files.md); its own comment says what and how to undo it.
  addProjectFileSettingsColumn,
  addNotesCarried,
  addReviewGateColumn,
  addJobEnds,
  guardReaderOffers,
  addRepoDecisionCards,
  addRepoWorkingBranch,
  // A task lane held after the app stopped under its turn twice; its own comment says what and how to undo it.
  addCrashCounts,
  // A task's conversations once its approved builder rested; docs/saved-data-compatibility.md says what and how to undo it.
  (db) => addColumn(db, "task_execution", "conversations_json", "TEXT"),
  // What the quiet look reads; its own comment says what and how to undo it.
  addQuietLookFacts,
  // A finished task's time, kept; its own comment says what and how to undo it.
  addTaskTimeTotals,
  // CardStore alone writes attribution; drop the three nullable columns to reverse.
  addCardWriterColumns,
  // A task's short title (docs/task-record.md, "A task's short title"): null
  // on every existing task, which reads its title's first three words.
  // `TaskService` is the only writer; no published view reads it. Dropping
  // the column reverses it.
  (db) => addColumn(db, "tasks", "short_title", "TEXT"),
  // The registry an added npm runbook or panel was packed from, which the
  // administrator's install sources judge it by (docs/managed-policy.md,
  // "Install sources"). Null on every existing row: such an item counts as
  // from an unknown registry, so a policy that limits npm keeps it from
  // serving until it is added again. `PluginRecords` is the only writer; no
  // published view reads it. Dropping the column reverses it.
  (db) => addColumn(db, "plugins", "registry", "TEXT"),
  // A message the captain spoke on a call (docs/live-voice.md): 1 on a spoken
  // message, null on every existing row, which reads typed. `AskStore` is the
  // only writer; no published view reads it. Dropping the column reverses it.
  (db) => addColumn(db, "captain_asks", "spoken", "INTEGER"),
  // Cards shared as links and the share fingerprint; its own comment says what and how to undo it.
  addCardLinks,
  // What came in from shared cards' links; its own comment says what and how to undo it.
  addCardLinkInput,
  // The decision question a ledger row's request answered
  // (docs/saved-data-compatibility.md, "A decision question's ledger rows"):
  // null on every existing row, which reads as the task's own conversation.
  // `UsageStore` is the only writer; no published view reads it. Dropping
  // the column reverses it.
  (db) => addColumn(db, "usage_events", "question", "TEXT"),
  addRepoForgeAccount,
  MERGE_RECEIPTS,
  addScheduleEventReadYes,
  OWN_BUTTON_LABEL_FACTS,
  // The runbook a rule comes with; its own comment says what and how to undo it.
  addRunbookRuleColumns,
  // A task's stay (docs/saved-data-compatibility.md, "A task's stay"): its
  // own comment says what and how to undo it.
  addTaskStays,
  // The call's turn a spoken message was said in (docs/live-voice.md,
  // "Turns"): null on every existing row, which reads as no turn, as a
  // message saved before turns were kept. `AskStore` is the only writer; no
  // published view reads it. Dropping the column reverses it.
  (db) => addColumn(db, "captain_asks", "call_turn", "TEXT"),
  addCardMessageSaid,
  ...MIGRATION_STEPS,
];
