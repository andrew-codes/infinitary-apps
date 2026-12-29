import type { FmEvent } from "@shared/events";
import { type Said, said, saidLine } from "@shared/i18n/said";
import { isOneActiveProvider } from "@shared/providers";
import type { ComputerPort } from "../computers/computers";
import type { FirstmateAgent } from "../orchestrator/firstmateAgent";
import { accountKeyOn, accountOnKey } from "../placed/placedAccounts";

export type ActivateOneActiveDeps = {
  /** Target account key (`id` on home, or `id@deviceId` on a work computer). */
  toAccountKey: string;
  /** Optional provider id when known by the caller (`inf:accounts:pin`). */
  providerId?: string;
  /** Optional old account key (e.g. a removed active account named on the switch card). */
  fromAccountKey?: string;
  port: Pick<ComputerPort, "at">;
  settings: {
    getFirstmateModel(): { provider: string; id: string } | null;
    getFirstmateAccount(): string | null;
    setFirstmateAccount(accountId: string | null): void;
  };
  firstmate: Pick<FirstmateAgent, "applyAccountSetting">;
  tasks: {
    listActive(): readonly {
      id: string;
      key?: string | null;
      title?: string;
      deviceId?: string | null;
    }[];
  };
  boundAccount: (taskId: string) => string | undefined;
  switchAccount: (
    taskId: string,
    toKey: string,
    options: { queueIfBusy: boolean },
  ) => Promise<{ ok: boolean; said: Said }>;
  broadcastEvent: (event: FmEvent) => void;
};

/**
 * The single implementation of switching a one-active provider's active
 * account, shared by the row menu's Make active (`inf:accounts:pin`) and the
 * switch card's Make B active (`switch-claude-account`):
 * 1. Snapshots every other account of the provider on that computer (plus
 *    `fromAccountKey`, which covers a removed active account).
 * 2. Sets the provider's pin on that computer.
 * 3. Updates the first mate's seat at its next idle boundary when on that
 *    provider on the home computer.
 * 4. Moves every started task on those accounts via `TaskMoves.switchAccount`
 *    (idle now, mid-turn after its turn), posting any refusal or error to the
 *    feed.
 * Returns true when the target belongs to a one-active provider.
 */
export async function activateOneActiveAndMoveTasks(deps: ActivateOneActiveDeps): Promise<boolean> {
  const { deviceId, accountId } = accountOnKey(deps.toAccountKey);
  const computer = deps.port.at(deviceId);
  const accounts = computer.signIns.now()?.accounts ?? [];
  const target = accounts.find((row) => row.id === accountId);
  const providerId = deps.providerId ?? target?.providerId;
  if (!providerId || !isOneActiveProvider(providerId)) return false;

  const sources = new Set<string>(
    accounts
      .filter((row) => row.providerId === providerId && row.id !== accountId)
      .map((row) => accountKeyOn(deviceId, row.id)),
  );
  if (deps.fromAccountKey && deps.fromAccountKey !== deps.toAccountKey) {
    sources.add(deps.fromAccountKey);
  }

  await computer.signIns.set({ kind: "pin", providerId, accountId });

  if (computer.place === undefined && deps.settings.getFirstmateModel()?.provider === providerId) {
    const from = deps.settings.getFirstmateAccount();
    deps.settings.setFirstmateAccount(accountId);
    void deps.firstmate.applyAccountSetting(from);
  }

  for (const record of deps.tasks.listActive()) {
    if ((record.deviceId ?? null) !== deviceId) continue;
    const bound = deps.boundAccount(record.id);
    if (!bound || !sources.has(bound)) continue;
    void deps
      .switchAccount(record.id, deps.toAccountKey, { queueIfBusy: true })
      .then((answer) => {
        if (!answer.ok) {
          deps.broadcastEvent({
            type: "firstmate_note",
            ...saidLine(answer.said),
            taskId: record.id,
          });
        }
      })
      .catch((error) => {
        const detail = error instanceof Error ? error.message : String(error);
        const task = record.title ? `${record.key || record.id} "${record.title}"` : record.id;
        deps.broadcastEvent({
          type: "firstmate_note",
          ...saidLine(said("crewmateAccountSwitchFailed", { task, detail })),
          taskId: record.id,
        });
      });
  }
  return true;
}
