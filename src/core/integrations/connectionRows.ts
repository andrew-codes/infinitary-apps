import { createHash, randomUUID } from "node:crypto";
import * as m from "@shared/i18n/messages.generated";
import { actionSignature, signatureHolds } from "../yeses/integrationYeses";
import type { IntegrationActionSpec, IntegrationAnswer, IntegrationConnection } from "./binding";
import type { IntegrationRow } from "./connectionNames";
import { IntegrationRefusal } from "./serviceTypes";
import type { IntegrationConnectionRefs, IntegrationSettingsStore } from "./store";

type ConnectionRow = { connection: IntegrationConnection; ref: string };

function recoverCommands(
  store: IntegrationSettingsStore,
  refs: IntegrationConnectionRefs,
  rows: ConnectionRow[],
): void {
  const pending = Object.entries(store.commandRecovery());
  if (pending.length === 0) return;
  let restored = false;
  for (const [id, record] of pending) {
    const current = refs[id];
    const row = rows.find((entry) => entry.connection.id === id);
    if (
      current?.ref === record.rotated &&
      row?.connection.canEditRuns &&
      commandRevision({ ...row, ref: record.before }) === record.revision
    ) {
      refs[id] = { ...current, ref: record.before };
      restored = true;
    }
  }
  // Only cleanup can wait: a restored reference must be durable before grant pruning.
  if (restored) store.writeConnections(refs);
  try {
    store.writeCommandRecovery({});
  } catch (error) {
    if (!(error instanceof Error) || !("code" in error)) throw error;
    console.warn("[integrations] could not clear obsolete command recovery records; will retry");
  }
}

/**
 * Which connection each id stands for (docs/integrations.md, "Which
 * connection"), so a kept request or rule never follows a reused id to
 * another connection (INF-947). A connection first seen gets a new
 * reference; a rename or a renewal keeps it, and a removal through this
 * service forgets it. A connection that answers for an account other
 * than the one it was first signed in as is another connection.
 *
 * Answers the references of connections kept but missing from this read,
 * such as one signed out: their yeses stay, for when they come back.
 */
export function reconcileRows(store: IntegrationSettingsStore, rows: ConnectionRow[]): string[] {
  const refs = store.connections();
  recoverCommands(store, refs, rows);
  let changed = false;
  for (const row of rows) {
    const { id, account } = row.connection;
    const known = refs[id];
    if (!known || (known.account !== null && account !== null && known.account !== account)) {
      refs[id] = { ref: `c-${randomUUID()}`, account };
      changed = true;
    } else if (known.account === null && account !== null) {
      refs[id] = { ...known, account };
      changed = true;
    }
    row.ref = refs[id]?.ref ?? "";
  }
  if (changed) store.writeConnections(refs);
  const known = new Set(Object.values(refs).map((entry) => entry.ref));
  const read = new Set(rows.map((row) => row.ref));
  const away = [...known].filter((ref) => !read.has(ref));

  // Forget invalidated grants, not just ignore them: changing a tool back must ask again.
  const all = store.approvals();
  const valid: Record<string, Record<string, string>> = {};
  // A connection only signed out, as after a move, has no actions to check its yes against
  // yet; it keeps it until it is back, and a removed or replaced one has no reference left.
  for (const ref of away) if (all[ref]) valid[ref] = all[ref];
  for (const row of rows)
    for (const spec of row.connection.actions) {
      const kept = all[row.ref]?.[spec.name];
      // A yes kept under the action's earlier wording is saved again under its current one.
      if (kept !== undefined && signatureHolds(spec, kept)) {
        const actions = valid[row.ref] ?? {};
        actions[spec.name] = actionSignature(spec);
        valid[row.ref] = actions;
      }
    }
  store.pruneGrants(all, valid, () => store.writeApprovals(valid));

  // A removed or replaced connection's group rules go with it, as its Always allow does.
  const groups = store.groupRules();
  const standing = Object.fromEntries(Object.entries(groups).filter(([ref]) => known.has(ref)));
  store.pruneGrants(groups, standing, () => store.writeGroupRules(standing));

  // A removed or replaced connection's Asks you choices go with it: a new one starts over.
  // A connection missing from this read only (its sign-in file unreadable) keeps them.
  const chosen = store.chosenAsks();
  if (chosen === undefined) return away;
  const kept: Record<string, string[]> = {};
  for (const [ref, names] of Object.entries(chosen))
    if (known.has(ref) && names.length) kept[ref] = names;
  store.pruneGrants(chosen, kept, () => store.writeChosenAsks(kept));
  return away;
}

/**
 * The connection and action a call was checked against, as they stand after a
 * wait on a model: undefined once the connection is gone, replaced or paused,
 * or the action is gone, off, unavailable, declared differently
 * (`actionSignature`) or no longer takes this input. A yes or a review read
 * for the earlier action says nothing about the one there now.
 */
export function sameAction(
  rows: readonly IntegrationRow[],
  checked: { row: IntegrationRow; spec: IntegrationActionSpec },
  input: unknown,
): { row: IntegrationRow; spec: IntegrationActionSpec } | undefined {
  const row = rows.find((entry) => entry.connection.id === checked.row.connection.id);
  if (!row || row.ref !== checked.row.ref || row.settings.paused) return undefined;
  const spec = row.connection.actions.find((entry) => entry.name === checked.spec.name);
  if (!spec || row.settings.off?.includes(spec.name) || spec.unavailable) return undefined;
  if (actionSignature(spec) !== actionSignature(checked.spec)) return undefined;
  return spec.input.safeParse(input).success ? { row, spec } : undefined;
}

/** A call whose action `sameAction` no longer finds: nothing ran and nothing was kept. */
export function actionChanged(name: string, action: string): IntegrationAnswer {
  return {
    // i18n-exempt: served to the crewmate's model, never shown
    text: `Not run: ${name} or its action ${action} changed while this call was being checked. Nothing ran and nothing was kept for the captain. Read ${name}'s actions again, then make the call anew if it still fits.`,
    refused: "refused",
  };
}

export function commandRevision(row: ConnectionRow): string {
  return createHash("sha256")
    .update(JSON.stringify([row.ref, row.connection.runs]))
    .digest("hex");
}

/**
 * The reference of the connection that calls through the sign-in store's
 * key `signIn` (`IntegrationConnection.forgeSignIn`) and has a write action,
 * where a task's kept github_write asks (docs/forge.md, "One tool rule and
 * one approval card"); none where no such row is set up.
 */
export function sendingRef(rows: readonly ConnectionRow[], signIn: string): string | undefined {
  return rows.find(
    (row) =>
      row.connection.forgeSignIn === signIn &&
      row.connection.actions.some((spec) => spec.name === "write"),
  )?.ref;
}

export function checkGrant(row: ConnectionRow, expected: string | undefined): void {
  if (!row.connection.canEditRuns) return;
  if (expected === undefined) throw new IntegrationRefusal(m.integrationsMcpGrantUpdateView());
  if (expected !== commandRevision(row))
    throw new IntegrationRefusal(m.integrationsMcpGrantStale());
}

export function replaceCommand(
  store: IntegrationSettingsStore,
  row: ConnectionRow,
  save: () => void,
): string {
  const { id } = row.connection;
  const refs = store.connections();
  const earlier = refs[id];
  const pending = store.commandRecovery();
  if (!earlier || earlier.ref !== row.ref || pending[id])
    throw new IntegrationRefusal(m.integrationsMcpEditChanged());
  // Older builds fence grants by reference alone, so publish the fence before the command.
  const ref = `c-${randomUUID()}`;
  store.writeCommandRecovery({
    ...pending,
    [id]: { before: earlier.ref, rotated: ref, revision: commandRevision(row) },
  });
  store.writeConnections({ ...refs, [id]: { ...earlier, ref } });
  try {
    save();
  } catch (error) {
    store.writeConnections(refs);
    throw error;
  }
  return ref;
}
