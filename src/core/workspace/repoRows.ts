import {
  type BatchAsks,
  type BatchRecord,
  batchAsksSchema,
  withFiledRepair,
} from "@shared/batches";
import { contributionRouteSchema } from "@shared/contributions";
import { decisionCardsOf } from "@shared/decisionCards";
import { forgeOf, type KnownForgeHost } from "@shared/forge";
import { AUTOMATIC_COMPUTER, placementRequirementsSchema } from "@shared/placement";
import {
  type NoChecksRecord,
  noChecksRecordSchema,
  type RepoDelivery,
  type RepoKind,
  type RepoSetupKind,
  type RepoView,
  type ReviewGateRecord,
  repoHostFrom,
  reviewGateRecordSchema,
} from "@shared/repos";
import type { Rigor } from "@shared/rigor";
import type { AppDatabase } from "../storage/db";
import { ensureRepoProject, joinableProject } from "../storage/projectStore";
import { forgetProjectServers, type HostRow, hostOf } from "./repoHosts";

/**
 * A project's row in `repos`: the columns `RepoRegistry` reads, how a row
 * becomes a `RepoView`, and how a new project's row is saved.
 */
export type Row = HostRow & {
  name: string;
  path: string;
  setup_kind: RepoSetupKind;
  kind: RepoKind;
  delivery: RepoDelivery;
  autonomy: number;
  rigor: Rigor | null;
  scope: string | null;
  runs_on: string | null;
  placement_requirements_json?: string | null;
  contribution_json?: string | null;
  /** 1 when a batch record is saved, which `readBatch` (repoBatches.ts) answers. */
  batched: number;
  batch_asks_json?: string | null;
  no_checks_json?: string | null;
  batch_gap_minutes?: number | null;
  contributor_disclosure?: string | null;
  decision_cards?: string | null;
  merge_notes?: number | null;
  runs_in?: string | null;
  file_settings_json?: string | null;
  review_gate_json?: string | null;
  working_branch?: string | null;
};

// The batch record's text can run to hundreds of kilobytes, so the row says only whether one is saved.
// `typeof` reads that from the row's header, where `IS NOT NULL` loads the whole text first.
// i18n-exempt: a database statement's columns, read by no person
export const ROW_COLUMNS =
  "id, name, path, setup_kind, kind, origin, forge_kind, forge_host, delivery, autonomy, rigor, runs_on, placement_requirements_json, scope, contribution_json, typeof(batch_json) = 'text' AS batched, batch_asks_json, no_checks_json, batch_gap_minutes, contributor_disclosure, file_settings_json, review_gate_json, decision_cards, merge_notes, runs_in, working_branch, forge_account";

export function fromRow(row: Row, batch: { batch?: BatchRecord }): RepoView {
  const contribution = row.contribution_json ? JSON.parse(row.contribution_json) : null;
  const asks = row.batch_asks_json ? batchAsksOf(row.batch_asks_json) : {};
  return {
    id: row.id,
    name: row.name,
    scope: row.scope,
    ...(row.contribution_json != null ? { contributionChecked: true } : {}),
    ...(contribution ? { contribution: contributionRouteSchema.parse(contribution) } : {}),
    path: row.path,
    setupKind: row.setup_kind,
    kind: row.kind,
    origin: row.origin,
    host: hostOf(row),
    ...(row.forge_account ? { forgeAccount: row.forge_account } : {}),
    delivery: row.delivery,
    autonomy: row.autonomy === 1,
    rigor: row.rigor,
    runsOn: row.runs_on ?? null,
    ...(row.placement_requirements_json && row.placement_requirements_json !== "null"
      ? {
          placementRequirements: placementRequirementsSchema.parse(
            JSON.parse(row.placement_requirements_json),
          ),
        }
      : {}),
    ...(batch.batch ? { batch: withFiledRepair(batch.batch, asks.batchAsks) } : {}),
    ...asks,
    ...(row.no_checks_json ? noChecksOf(row.no_checks_json) : {}),
    ...(row.batch_gap_minutes ? { batchGap: row.batch_gap_minutes } : {}),
    ...(row.contributor_disclosure != null
      ? { contributorDisclosure: row.contributor_disclosure }
      : {}),
    ...(row.review_gate_json ? reviewGateOf(row.review_gate_json) : {}),
    decisionCards: decisionCardsOf(row.decision_cards),
    mergeNotes: row.merge_notes !== 0,
    runsIn: row.runs_in ?? null,
    ...(row.working_branch ? { workingBranch: row.working_branch } : {}),
  };
}

/** Whether the project's merges need a review; a garbled value reads as nothing said, so pull requests open ready. */
export function reviewGateOf(json: string): { reviewGate?: ReviewGateRecord } {
  try {
    const parsed = reviewGateRecordSchema.safeParse(JSON.parse(json));
    return parsed.success ? { reviewGate: parsed.data } : {};
  } catch {
    return {};
  }
}

/** The record that the project runs no checks; a garbled value reads as none, so checks hold. */
export function noChecksOf(json: string): { noChecks?: NoChecksRecord } {
  try {
    const parsed = noChecksRecordSchema.safeParse(JSON.parse(json));
    return parsed.success ? { noChecks: parsed.data } : {};
  } catch {
    return {};
  }
}

/** The saved batch controls and filed repair; a garbled value reads as none. */
export function batchAsksOf(json: string): { batchAsks?: BatchAsks } {
  try {
    const parsed = batchAsksSchema.safeParse(JSON.parse(json));
    return parsed.success ? { batchAsks: parsed.data } : {};
  } catch {
    return {};
  }
}

/** A new project's row as `saveNewRepo` saves it; each absent policy takes the registry's default. */
export type NewRepoRow = {
  id: string;
  name: string;
  path: string;
  setupKind: RepoSetupKind;
  kind?: RepoKind | undefined;
  origin: string | null;
  delivery: RepoDelivery;
  /** Off when absent. */
  autonomy?: boolean | undefined;
  /** Standard when absent. */
  rigor?: Rigor | null | undefined;
  /** Automatic for a hosted project, else this computer, when absent. */
  runsOn?: string | null | undefined;
  /** When it was added; the list orders by it. Now when absent. */
  addedAt?: number | undefined;
  /** The task key chosen for it, checked free; derived from the name when absent. */
  projectKey?: string | undefined;
  /**
   * An existing project it joins instead of getting its own (INF-4220), by
   * id; never together with `projectKey`. Scratch, the personal
   * workspace's project and a removed project are refused.
   */
  project?: string | undefined;
};

/**
 * The one writer of a new project's row: where it lives stamped from its
 * address, Runs on stamped for a hosted project, and its task project born
 * in the same transaction (design section 8). `RepoRegistry` saves every
 * project a person adds through it, and fixtures that need a fixed id seed
 * through it (`seedProject`), so a column the registry starts stamping
 * reaches both.
 */
export function saveNewRepo(
  db: AppDatabase,
  spec: NewRepoRow,
  knownHosts: readonly KnownForgeHost[] = [],
): RepoView {
  const kind = spec.kind ?? "project";
  const repo: RepoView = {
    id: spec.id,
    name: spec.name,
    scope: null,
    path: spec.path,
    setupKind: spec.setupKind,
    kind,
    origin: spec.origin,
    host: repoHostFrom(forgeOf(spec.origin, knownHosts)),
    delivery: spec.delivery,
    autonomy: spec.autonomy ?? false,
    decisionCards: "ask",
    mergeNotes: true,
    runsIn: null,
    rigor: spec.rigor === undefined ? "standard" : spec.rigor,
    runsOn:
      spec.runsOn === undefined
        ? spec.origin && kind !== "personal"
          ? AUTOMATIC_COMPUTER
          : null
        : spec.runsOn,
  };
  if (spec.project !== undefined && spec.projectKey !== undefined)
    throw new Error("A repository joins a project or gets a key of its own, never both.");
  if (spec.project !== undefined && kind === "personal")
    throw new Error("The personal workspace keeps a project of its own.");
  db.transaction(() => {
    const projectId =
      spec.project === undefined
        ? ensureRepoProject(db, repo, Date.now(), spec.projectKey)
        : joinableProject(db, spec.project);
    // i18n-exempt: a database statement, read by no person
    db.prepare(
      `INSERT INTO repos (id, path, name, setup_kind, kind, origin, forge_kind, forge_host, delivery, autonomy, rigor, added_at, runs_on, project_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      repo.id,
      repo.path,
      repo.name,
      repo.setupKind,
      repo.kind,
      repo.origin,
      repo.host?.kind ?? "none",
      repo.host?.name ?? null,
      repo.delivery,
      repo.autonomy ? 1 : 0,
      repo.rigor,
      spec.addedAt ?? Date.now(),
      repo.runsOn,
      projectId,
    );
  })();
  forgetProjectServers(db);
  return repo;
}
