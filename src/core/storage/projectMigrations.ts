import { addColumn } from "./addColumn";
import type { Migration } from "./migration";

/**
 * The project record's steps (docs/fleet.md): each repository's settings,
 * its project, and what the app last read of its queue and batches.
 * `RepoRegistry` and `ProjectStore` write these tables. Each is a step of the
 * ledger (migrations.ts) and runs once, by its number.
 */

// 11: the fleet model - how each repo was set up (clone|init|adopt into
// the app-owned fleet root), its remote origin when known, its delivery
// posture, and its autonomy flag. Pre-existing rows were arbitrary-path
// registrations, closest to adopt, and default to the conservative
// local-only, ask-first posture.
export const REPO_FLEET_MODEL: Migration = `
  ALTER TABLE repos ADD COLUMN setup_kind TEXT NOT NULL DEFAULT 'adopt';
  ALTER TABLE repos ADD COLUMN origin TEXT;
  ALTER TABLE repos ADD COLUMN delivery TEXT NOT NULL DEFAULT 'local-only';
  ALTER TABLE repos ADD COLUMN autonomy INTEGER NOT NULL DEFAULT 0;
  `;

// 44: projects with no standing rigor now explicitly use standard. Keep
// legacy nulls from silently behaving as an implicit default.
export const setStandardRigor: Migration = (db) =>
  db.exec("UPDATE repos SET rigor = 'standard' WHERE rigor IS NULL");

// 64: where a project's tasks run (multi-machine piece 11, FI3-690;
// docs/helper.md "Runs on"): the id of the paired computer that runs work
// its next task starts on, or null for this Mac. Every project that exists
// runs here, so nothing is backfilled. Written only by
// `RepoRegistry.setRunsOn`. No published view reads the column. Additive
// and reversible: dropping the column undoes it.
export const addRepoRunsOn: Migration = (db) => addColumn(db, "repos", "runs_on", "TEXT");

// INF-1117: optional project scope; existing projects start empty.
export const addRepoScope: Migration = (db) => addColumn(db, "repos", "scope", "TEXT");

// INF-2886: a project's queue facts (docs/forge.md, "A project's queue"):
// the workflow files that mention its queue status as last read, and when
// anything but the app last answered that status. Null on every existing
// project, which nothing has read yet. `RepoRegistry.recordQueue` is the
// only writer; no published view reads them. Dropping the columns reverses it.
export const addRepoQueueFacts: Migration = (db) => {
  addColumn(db, "repos", "queue_workflows_json", "TEXT");
  addColumn(db, "repos", "queue_answered_at", "INTEGER");
};

// INF-2885 direction B: a project's batched delivery chosen while nothing
// in it answers the queue status waits, and this is when it was chosen
// (docs/forge.md, "Choosing batched pull requests before a queue exists").
// Null on every existing project, which chose nothing that waits.
// `RepoRegistry` is the only writer; no published view reads it. Dropping
// the column reverses it.
export const addRepoQueuePending: Migration = (db) =>
  addColumn(db, "repos", "queue_pending_at", "INTEGER");

// INF-2952 piece 1: the shipped queue (docs/forge.md, "The shipped
// queue"). A project's paused batch as this app last read it, and the
// shipped queue's version the first mate was last told to offer, so each
// offer is made once. Null on every existing project, which has read no
// pause and been offered nothing. `RepoRegistry` is the only writer; no
// published view reads them. Dropping the columns reverses it.
export const addRepoQueuePause: Migration = (db) => {
  addColumn(db, "repos", "queue_pause_json", "TEXT");
  addColumn(db, "repos", "queue_offered", "INTEGER");
};

// Contribution routing stores only project identities and the captain's destination choice.
export const REPO_CONTRIBUTION: Migration = `ALTER TABLE repos ADD COLUMN contribution_json TEXT;`;

// INF-3759 piece 1: batches of your own (docs/forge.md, "Batches of your
// own"). A project's line of approved changes and its one open batch, as
// this home keeps them. Null on every existing project, which has neither.
// `RepoRegistry.recordBatch` is the only writer, for `Batches`; no
// published view reads it. Dropping the column reverses it.
export const REPO_BATCH: Migration = `ALTER TABLE repos ADD COLUMN batch_json TEXT;`;

// INF-4220 piece 1 (primitives/projects-and-working-copies.md): each
// repository names the one project it belongs to, so a project can hold
// several. Filled from the project each repository was made with
// (`projects.repo_id`), which stays as that first repository and is no
// longer read for membership. `RepoRegistry` is the only writer; no
// published view reads it. Dropping the index and the column reverses it.
export const addRepoProject: Migration = (db) => {
  addColumn(db, "repos", "project_id", "TEXT");
  db.exec(`
      UPDATE repos SET project_id = (SELECT id FROM projects WHERE projects.repo_id = repos.id);
      CREATE INDEX repos_project ON repos (project_id);
    `);
};

// INF-2114 (docs/forge.md, "A project with no checks"): the record that a
// project runs no pull request checks, as JSON (`noChecksRecordSchema`),
// shown as Require pull request checks off in Settings → Projects. Null on
// every existing project, whose checks hold its merges as before.
// `RepoRegistry` is the only writer; no published view reads it. Dropping
// the column reverses it.
export const addRepoNoChecks: Migration = (db) => addColumn(db, "repos", "no_checks_json", "TEXT");

// The batch gap (docs/forge.md, "The batch gap"): the least time in
// minutes from one of a batched project's batches starting to the next,
// set in Settings → Projects or by the first mate. Null on every existing
// project, whose batches start as soon as a change is approved, as before.
// `RepoRegistry` is the only writer; no published view reads it. Dropping
// the column reverses it.
export const addRepoBatchGap: Migration = (db) =>
  addColumn(db, "repos", "batch_gap_minutes", "INTEGER");

// INF-5005 (docs/fleet.md, "Moving a repository to another project"): the
// project a removed project was combined into, when a move of its
// repositories emptied it, so its reserved key's refusal names that
// project whatever moves later. Null on every existing project, removed or
// not. `ProjectStore` is the only writer; no published view reads it.
// Dropping the column reverses it.
export const addProjectCombinedInto: Migration = (db) =>
  addColumn(db, "projects", "combined_into", "TEXT");

// The project's line saying a crewmate wrote what the crew posts to an
// outside contributor (docs/forge.md, "Disclosing AI assistance"): null
// on every existing project, which posts the default line; an empty
// string posts none. `RepoRegistry` is the only writer; no published view
// reads it. Dropping the column reverses it.
export const addRepoContributorDisclosure: Migration = (db) =>
  addColumn(db, "repos", "contributor_disclosure", "TEXT");

// Decision cards (docs/fleet.md): null reads Ask me; RepoRegistry writes it; dropping it reverses.
export const addRepoDecisionCards: Migration = (db) =>
  addColumn(db, "repos", "decision_cards", "TEXT");

// A project's working branch (docs/saved-data-compatibility.md). Null on
// every existing project, which keeps starting from the host default
// branch. RepoRegistry is the only writer; no published view reads it.
// Dropping the column reverses it.
export const addRepoWorkingBranch: Migration = (db) =>
  addColumn(db, "repos", "working_branch", "TEXT");

// The code-host account a project uses (docs/forge.md, "Several accounts on
// one host"): the host's permanent number for it. Null on every existing
// project, which keeps using its host's only account, or its first.
// RepoRegistry is the only writer, and only once a host holds a second
// account. The project view reads it as `forgeAccount`, optional, so an
// older version reads past it. Dropping the column reverses it.
export const addRepoForgeAccount: Migration = (db) =>
  addColumn(db, "repos", "forge_account", "TEXT");
