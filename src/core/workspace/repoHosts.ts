import { type ForgeKind, forgeOf, type KnownForgeHost } from "@shared/forge";
import { type RepoHost, repoHostFrom } from "@shared/repos";
import type { AppDatabase } from "../storage/db";
import { prepared } from "../storage/statements";

export type HostRow = {
  id: string;
  origin: string | null;
  forge_kind: ForgeKind | null;
  forge_host: string | null;
  forge_account: string | null;
};

// All registries and saveNewRepo share a connection. Its writers drop the copy;
// data_version covers commits through another connection.
const keptServers = new WeakMap<AppDatabase, { version: number; servers: KnownForgeHost[] }>();

export function forgetProjectServers(db: AppDatabase): void {
  keptServers.delete(db);
}

export function hostOf(row: HostRow): RepoHost {
  // Where the project lives is stamped at insert or approved address change; a row
  // written without it reads its origin the same way the stamp would.
  return repoHostFrom(
    row.forge_kind ? { kind: row.forge_kind, host: row.forge_host } : forgeOf(row.origin),
  );
}

export function hostRows(db: AppDatabase): HostRow[] {
  // i18n-exempt: a database statement, read by no person
  const all =
    "SELECT id, origin, forge_kind, forge_host, forge_account FROM repos ORDER BY added_at";
  return prepared(db, all).all() as HostRow[];
}

/** Git starts need only distinct candidates. The first supported kind for a name wins. */
export function projectServers(db: AppDatabase): readonly KnownForgeHost[] {
  // Never publish or reuse a snapshot inside a transaction that could roll back.
  // i18n-exempt: a database statement, read by no person
  const version = db.inTransaction
    ? undefined
    : (prepared(db, "PRAGMA data_version").pluck().get() as number);
  const kept = keptServers.get(db);
  if (kept && kept.version === version) return kept.servers;

  const rows = hostRows(db);
  const distinct = new Map<string, KnownForgeHost>();
  for (const row of rows) {
    const host = hostOf(row);
    if (host?.name && host.kind !== "git")
      distinct.set(`${host.kind}:${host.name}`, { host: host.name, kind: host.kind });
  }
  const servers = [...distinct.values()];
  // Unstamped origins can resolve through a changing SSH alias without a row change.
  if (version !== undefined && rows.every((row) => row.forge_kind))
    keptServers.set(db, { version, servers });
  return servers;
}
