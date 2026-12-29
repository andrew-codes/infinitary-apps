import { CLAUDE_CLIENT_MISSING_TEXT } from "@shared/claudeClient";
import { accessFlagSettings, readClaudeAccess } from "../claude/claudeAccess";
import { claudeClientVersion, resolveClaudeExecutable } from "../claude/claudeCli";
import { IdleClaudeQueryStopped } from "../claude/claudeIdleQuery";
import {
  type ClaudeModelRow,
  claudeCatalogIsBuiltInPicker,
  claudeCatalogIsOutdated,
  claudeServedModels,
  readClaudeModelCatalog,
} from "../claude/claudeModelCatalog";
import { tryClientLease } from "../claude/claudeStoreLease";
import type { CatalogAccount, CatalogReader } from "./servedModels";

/**
 * The runtime read for the one subscription served by its own client
 * (docs/model-lists.md). It asks the client the account runs under - the
 * only authority on what that subscription serves on this machine - and
 * reports a failure as a failure, never as an empty catalog.
 *
 * Claude: the installed client's own account-aware catalog
 * (`supportedModels()`), read in the account's own folder - never another
 * login's, which may serve another plan's models. It runs beside the first
 * mate's and crewmates' clients on that folder as one more client
 * (`tryClientLease`), and defers only while a sign-in, sign-out or renewal
 * rewrites the store; a sign-in or sign-out that starts during the read ends
 * it, which defers it too. A deferred read keeps what is in hand and starts
 * again at the next allowance reading (`ServedModels.retryDeferred`).
 */
export function claudeListReader(options: {
  configDir: (account: CatalogAccount) => string;
  /** Settles once its client has exited, and ends early when `stop` aborts. */
  read?: (configDir: string, stop: AbortSignal) => Promise<ClaudeModelRow[]>;
  clientVersion?: () => Promise<string | undefined>;
}): CatalogReader {
  const read =
    options.read ??
    (async (configDir: string, stop: AbortSignal) =>
      readClaudeModelCatalog({
        configDir,
        utilityQos: true,
        settings: accessFlagSettings(await readClaudeAccess()),
        stop,
      }));
  const version =
    options.clientVersion ??
    (async () => {
      const executable = resolveClaudeExecutable();
      return executable ? claudeClientVersion(executable) : undefined;
    });
  return async (account) => {
    const configDir = options.configDir(account);
    const lease = tryClientLease(configDir);
    if (!lease) return { status: "deferred" };
    let outcome:
      | { ok: true; rows: ClaudeModelRow[]; version?: string }
      | { ok: false; error: string };
    try {
      outcome = { ok: true, rows: await read(configDir, lease.stop), version: await version() };
    } catch (caught) {
      if (caught instanceof IdleClaudeQueryStopped || lease.stop.aborted)
        return { status: "deferred" };
      outcome = { ok: false, error: caught instanceof Error ? caught.message : String(caught) };
    } finally {
      lease.release();
    }
    if (!outcome.ok) {
      if (outcome.error === CLAUDE_CLIENT_MISSING_TEXT)
        return { status: "failed", reason: "no_client" };
      if (/in time/i.test(outcome.error)) return { status: "failed", reason: "timeout" };
      return { status: "failed", reason: "error", detail: outcome.error };
    }
    if (claudeCatalogIsOutdated(outcome.rows, outcome.version)) {
      return {
        status: "failed",
        reason: "unrecognised",
        detail: "client catalog predates Haiku 5.5",
      };
    }
    if (claudeCatalogIsBuiltInPicker(outcome.rows)) {
      return {
        status: "failed",
        reason: "unrecognised",
        detail: "client answered with aliases only, the shape of its built-in picker",
      };
    }
    return {
      status: "ok",
      models: claudeServedModels(outcome.rows),
      ...(outcome.version ? { clientVersion: outcome.version } : {}),
    };
  };
}
