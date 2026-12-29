import { addColumn } from "./addColumn";
import type { Migration } from "./migration";

/**
 * The steps that shape the card record's own tables (docs/card-threads.md):
 * its cards, their revisions and thread lines, the evidence of what a card
 * showed and what was pressed, and unsent drafts. The card steps that need
 * more code are in cardMigrations.ts. Each is a step of the ledger
 * (migrations.ts) and runs once, by its number.
 */

// 2: persisted cards (decision D-9). Unresolved cards survive restarts;
// resolution keeps the chosen action for the record.
export const CARDS_TABLE: Migration = `
  CREATE TABLE cards (
    id TEXT PRIMARY KEY,
    task_id TEXT,
    kind TEXT NOT NULL,
    priority INTEGER NOT NULL,
    title TEXT NOT NULL,
    meta TEXT NOT NULL,
    body TEXT NOT NULL,
    actions_json TEXT NOT NULL,
    status TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    resolved_at INTEGER,
    chosen_action TEXT
  );
  `;

// 24: card lineage (interaction P1, WI-12). A card revised in place keeps
// its id, so a revision is one card with history: each superseded
// version lands here with the card that replaced it. Additive and
// reversible (drop the table); the stack never reads it.
export const CARD_REVISIONS_TABLE: Migration = `
  CREATE TABLE card_revisions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    card_id TEXT NOT NULL,
    revision INTEGER NOT NULL,
    kind TEXT NOT NULL,
    title TEXT NOT NULL,
    body TEXT NOT NULL,
    actions_json TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    replaced_at INTEGER NOT NULL,
    replaced_by TEXT NOT NULL,
    UNIQUE (card_id, revision)
  );
  `;

// 25: the confirmed duplicate label (interaction P1, WI-14). The captain
// says a card repeats an earlier one; the Firstmate's flag_duplicate
// stamps it, write-once, on a captain turn only. Nullable and additive,
// exactly like migration 16: an unflagged card is "no label", never "not
// a duplicate". Reversible: drop the three columns.
export const CARD_DUPLICATE_LABEL: Migration = `
  ALTER TABLE cards ADD COLUMN duplicate_of TEXT;
  ALTER TABLE cards ADD COLUMN duplicate_note TEXT;
  ALTER TABLE cards ADD COLUMN duplicate_at INTEGER;
  `;

// 27: the live-prototype kind is retired. A preview is a decision whose
// body is interactive, so a stored row becomes a decision in every
// respect - the kind it reads back as and the priority it sorts by
// (CARD_PRIORITY.decision); its body and actions are untouched. Since
// migration 29 the column is history: a card reads as what it carries.
export const RETIRE_LIVE_PROTOTYPE_KIND: Migration = `
  UPDATE cards SET kind = 'decision', priority = 30 WHERE kind = 'live-prototype';
  UPDATE card_revisions SET kind = 'decision' WHERE kind = 'live-prototype';
  `;

// 38: the card thread (cards-as-threads phase 1, captain-approved
// 2026-09-20). Every card is the head of a conversation between the
// captain and the card's author: one row per message, with who wrote it
// and when. The thread is durable and dies with its card, exactly as the
// card's revisions do, so the D-13 purge and a task's own close need no
// new rule. Additive and reversible: dropping the table undoes it.
export const CARD_MESSAGES_TABLE: Migration = `
  CREATE TABLE IF NOT EXISTS card_messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    card_id TEXT NOT NULL,
    who TEXT NOT NULL,
    text TEXT NOT NULL,
    at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_card_messages_card ON card_messages (card_id, id);
  `;

// 41: the pictures a card shows (card pictures, phase 2; captain's Q9 of
// 2026-09-24): the host verifies every picture a body names, copies it
// under the task, and records id, alt, size and group here as JSON - never
// the bytes, which live in `crewmates/<taskId>/cards/`. Null on a card
// that shows none, and on every card written before it. Additive and
// reversible: dropping the column undoes it.
export const addCardPictures: Migration = (db) => addColumn(db, "cards", "pictures_json", "TEXT");

// 52: a card reaches the stage at its author's close-out (the captain's
// "ship it" of 2026-09-27; docs/card-threads.md "When a card reaches the
// stage"). `awaiting` is what a card off the stage waits on - `answer`
// while the captain's reply is the newest line on its thread,
// `close-out` while its author has written on it and not yet reported or
// gone idle - so a hidden card stays hidden across a restart and the
// boot knows which cards the restart itself closes out. Null on a card
// the stage shows, and on every card written before it. No published
// view reads the table. Additive and reversible: dropping the column
// undoes it.
export const addCardAwaiting: Migration = (db) => addColumn(db, "cards", "awaiting", "TEXT");

// 54: the captain's answers to the questions a card body asks with its
// own form (inline decisions, contract 4.22; docs/card-authoring.md
// "Questions in the body"): the serialised form the footer click carried,
// JSON, written when the click resolves the card. Null on every card
// resolved without answers and on every card written before it.
// `v_card_answers_v1` reads it (views 1.5), so dropping the column means
// re-creating that view. Additive and reversible: dropping the column
// undoes it.
export const addCardAnswers: Migration = (db) => addColumn(db, "cards", "answers_json", "TEXT");

// 55: how wide a card is (the captain's Q5 to Q7 A of 2026-09-28;
// docs/card-authoring.md "Card width"). `width` is `wide` or `full`, which
// the host decides at emit from the body's facts and the author's hint;
// null on a regular card and on every card written before it. The
// captain's drag is the shell's and never lands here. No published view
// reads the table. Additive and reversible: dropping the column undoes it.
export const addCardWidth: Migration = (db) => addColumn(db, "cards", "width", "TEXT");

// 56: the model a card's author ran on, as the chip its chrome paints
// beside the meta line (the captain's 1C, 2026-09-28). A crewmate's card
// used to carry it inside `meta`; null on every card written before it,
// which keeps its meta as it was. `v_cards_v1` reads it (views 1.5).
// Additive and reversible: dropping the column undoes it.
export const addCardModel: Migration = (db) => addColumn(db, "cards", "model", "TEXT");

// 57: the card evidence (the human-supervision capture; docs/card-evidence.md).
// `card_observations` is append-only and written only by `CardStore`, in
// the same transaction as the card or thread write it describes: the
// offers a card showed, when each was on the stage, every action taken on
// one, which thread line was about which offer, and how the card left.
// `cards.lifecycle_id` / `offer_id` point at the card's current occurrence
// and the exact version it carries, so a restart resumes both. Null on
// every card written before it: a boot that finds such a card open seeds
// it as a legacy snapshot whose start is unknown, and nothing older is
// reconstructed here. `card_capture_epochs` records when each capture
// version first ran, under a random namespace of this installation's own
// (never an account, a path or a hash of either). A task's delete and the purge remove its evidence
// with its cards. No published view reads either table. Additive and
// reversible: dropping the tables and the two columns undoes it.
export const addCardEvidence: Migration = (db) => {
  addColumn(db, "cards", "lifecycle_id", "TEXT");
  addColumn(db, "cards", "offer_id", "TEXT");
  db.exec(`
      CREATE TABLE IF NOT EXISTS card_observations (
        seq INTEGER PRIMARY KEY AUTOINCREMENT,
        id TEXT NOT NULL UNIQUE,
        card_id TEXT NOT NULL,
        lifecycle_id TEXT NOT NULL,
        task_id TEXT,
        kind TEXT NOT NULL,
        schema_version INTEGER NOT NULL,
        capture_version INTEGER NOT NULL,
        recorded_at INTEGER NOT NULL,
        actor TEXT NOT NULL,
        source TEXT NOT NULL,
        offer_id TEXT,
        interaction_id TEXT,
        message_id INTEGER,
        build TEXT,
        payload_json TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_card_observations_card
        ON card_observations (card_id, lifecycle_id, seq);
      CREATE INDEX IF NOT EXISTS idx_card_observations_task ON card_observations (task_id);
      CREATE UNIQUE INDEX IF NOT EXISTS idx_card_observations_interaction
        ON card_observations (card_id, interaction_id) WHERE kind = 'action';
      CREATE TABLE IF NOT EXISTS card_capture_epochs (
        capture_version INTEGER PRIMARY KEY,
        activated_at INTEGER NOT NULL,
        build TEXT,
        namespace TEXT NOT NULL
      );
    `);
};

// 59: a reply sends its card to the back of the stack instead of off it
// (the captain's "send the card to the back of the stack" of 2026-10-01;
// docs/card-threads.md "When a card reaches the stage"). `sent_back_at`
// is when the captain last replied under the card; the stack sorts a
// stamped card after every unstamped one, oldest stamp first, and the
// stamp outlives the author's answer so the card stays at the back across
// a restart. Null on every card never replied under. No published view
// reads the column. Additive and reversible: dropping the column undoes it.
export const addCardSentBack: Migration = (db) => addColumn(db, "cards", "sent_back_at", "INTEGER");

// 65: the one live thing a card points at (docs/task-browser.md, "From a
// card"): a crewmate's labeled door to its task's browser, as the JSON of
// `LiveAttachment` - the label, the task, the run of task browsers and
// which of the task's browsers it named. The host writes it at emit; null
// on every other card and on every card written before it. No published
// view reads the column. Additive and reversible: dropping the column
// undoes it.
export const addCardAttachment: Migration = (db) =>
  addColumn(db, "cards", "attachment_json", "TEXT");

// 67: where a crewmate card's task runs (FI3-1019; docs/helper.md "A card
// from there"), as the words its chrome paints right after the meta line
// ("on Mac mini"), so a long task title gives way and the place never
// does. A card from a placed task used to carry it inside `meta`; null on
// every other card and on every card written before it, which keeps its
// meta as it was. No published view reads the column. Additive and
// reversible: dropping the column undoes it.
export const addCardPlace: Migration = (db) => addColumn(db, "cards", "place", "TEXT");

// 69: a merge card's risk assessment (FI3-1128; docs/card-authoring.md
// "The risk chart"), as the JSON of `RiskAssessment` - the levels and
// lines its crewmate declared, which the card's chrome draws as a radar. The host writes it at
// emit; null on every other card and on every card written before it. No
// published view reads the column. Additive and reversible: dropping the
// column undoes it.
export const addCardRisk: Migration = (db) => addColumn(db, "cards", "risk_json", "TEXT");

// 70: a card that takes no reply (FI3-1164; docs/card-threads.md "Who
// answers a card"), as 0: its chrome draws no reply row and the core
// refuses one, whoever its author is. The host writes it on the welcome
// and on the first mate's cards for a seat that is down; null on every
// other card and on every card written before it, which take replies as
// their author allows. No published view reads the
// column. Additive and reversible: dropping the column undoes it.
export const addCardReplies: Migration = (db) => addColumn(db, "cards", "replies", "INTEGER");

// 72: each revision thread row's typed links and close-out state (FI3-1245).
// Additive; legacy rows stay null. No published view reads it.
export const addCardMessageRevision: Migration = (db) =>
  addColumn(db, "card_messages", "revision_json", "TEXT");

// 77: the author's generic reply/arrival continuity declaration (FI3-1466).
// Null keeps existing cards unchanged; dropping the column reverses it.
// No published view reads it.
export const addCardHoldsPlace: Migration = (db) =>
  addColumn(db, "cards", "holds_place", "INTEGER");

// Required-action declarations on offered cards; null preserves historical unknowns.
// Additive and reversible; no published view reads this column.
export const addCardRequiredActions: Migration = (db) =>
  addColumn(db, "cards", "required_actions_json", "TEXT");

// 87: INF-63's validated review attribution. Null leaves existing cards unchanged.
// CardStore is the only writer; no published view reads it. Drop the column to reverse.
export const addCardReviewTask: Migration = (db) =>
  addColumn(db, "cards", "review_task_id", "TEXT");

// INF-476: presentation only; never changes card resolution or task gates.
export const addCardMinimized: Migration = (db) => addColumn(db, "cards", "minimized", "INTEGER");

// INF-1226: a crewmate's declaration that the captain's choice on its card
// is not its answer (`Card.continues`). Null keeps existing cards as they
// were; CardStore is the only writer and no published view reads it.
// Dropping the column reverses it.
export const addCardContinues: Migration = (db) => addColumn(db, "cards", "continues", "INTEGER");

// INF-1610: an author's declaration that its card answers the captain's
// message (`Card.answering`). Null keeps existing cards as they were;
// CardStore is the only writer and no published view reads it. Dropping
// the column reverses it.
export const addCardAnswering: Migration = (db) => addColumn(db, "cards", "answering", "INTEGER");

// INF-3071: a card its author ended while the captain had seen it stays
// on the stack, marked ended, until the captain closes it. The ending as
// the stack draws it (`CardEnded`), on the card's resolved row; null on
// every existing card, which no stack keeps. A partial index finds them
// at boot without walking the cards. `CardStore` is the only writer and
// no published view reads it. Dropping the index and column reverses it.
export const addCardEnded: Migration = (db) => {
  addColumn(db, "cards", "ended_json", "TEXT");
  db.exec(
    "CREATE INDEX IF NOT EXISTS cards_ended ON cards(created_at) WHERE ended_json IS NOT NULL",
  );
};

export const addCardMessageNotes: Migration = (db) =>
  addColumn(db, "card_messages", "notes_json", "TEXT");

// INF-5446 (docs/card-authoring.md, "Unsent picks follow you"): each open
// card's unsent draft, one row per part - a body question's answer
// (`answer:<name>`), the words in the card's own field (`words`) or its
// queued notes (`notes`) - with the draft revision that last changed it.
// Empty on every existing install. `CardDrafts` is the only writer; no
// agent, published view or export reads it. The two triggers delete a
// card's draft in the same write that resolves or removes the card.
// Dropping the triggers and the table reverses it.
// i18n-exempt: SQL, never shown
export const CARD_DRAFTS_TABLE: Migration = `
  CREATE TABLE IF NOT EXISTS card_drafts (
    card_id TEXT NOT NULL,
    part TEXT NOT NULL,
    value_json TEXT NOT NULL,
    revision INTEGER NOT NULL,
    PRIMARY KEY (card_id, part)
  ) WITHOUT ROWID;
  CREATE TRIGGER IF NOT EXISTS card_drafts_resolved AFTER UPDATE OF resolved_at ON cards
    WHEN NEW.resolved_at IS NOT NULL
    BEGIN DELETE FROM card_drafts WHERE card_id = NEW.id; END;
  CREATE TRIGGER IF NOT EXISTS card_drafts_removed AFTER DELETE ON cards
    BEGIN DELETE FROM card_drafts WHERE card_id = OLD.id; END;
  `;

// Only synthetic presses have no matching offered action. An author can reuse
// these ids and labels, so a real offered button must keep its own words.
// i18n-exempt: these are the literal labels stored by old versions, independent of today’s catalog.
export const OWN_BUTTON_LABEL_FACTS: Migration = `UPDATE card_observations AS press
   SET payload_json = json_set(payload_json, '$.labelSaid', json_object('m',
     CASE json_extract(payload_json, '$.label') WHEN 'Got it' THEN 'cardGotIt' ELSE 'cardAnswerDone' END))
   WHERE kind = 'action' AND json_valid(payload_json) AND json_extract(payload_json, '$.closes') = 1
     AND json_extract(payload_json, '$.labelSaid') IS NULL
     AND (json_extract(payload_json, '$.actionId'), json_extract(payload_json, '$.label'))
       IN (('note-done', 'Got it'), ('note-done', 'Done'), ('signed-off', 'Done'))
     AND NOT EXISTS (SELECT 1 FROM card_observations AS offer, json_each(CASE WHEN json_valid(offer.payload_json) THEN offer.payload_json END, '$.actions') AS button
       WHERE offer.id = press.offer_id AND json_extract(button.value, '$.id') = json_extract(press.payload_json, '$.actionId'))`;

// The fact a card thread's line was worded from, beside its English
// (docs/i18n.md, "Saved facts"): null on every existing line, which reads
// its words as saved. `CardThreadStore` is the only writer; no published
// view reads it. Dropping the column reverses it.
export const addCardMessageSaid: Migration = (db) =>
  addColumn(db, "card_messages", "said_json", "TEXT");
