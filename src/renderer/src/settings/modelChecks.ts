import type { AccountView } from "@shared/accounts";
import { formatDate, formatList } from "@shared/i18n/format";
import * as m from "@shared/i18n/messages.generated";
import { checksModelsFree, type ModelCheckList, type ModelCheckOutcome } from "@shared/modelCheck";
import { catalogEntry } from "@shared/providers";
import type { DeviceSignIns } from "@shared/signIns";
import { create } from "zustand";
import { levelList } from "./levelDrops";

/**
 * Check for new models (docs/model-lists.md, "Checking one account now"):
 * what each account row says about its last check, this Mac's own and each
 * computer that runs work's, kept in a store so the row's menu item and the
 * command search entry, which runs from anywhere, tell the same row.
 */

/**
 * A row's line: its check running, or how it ended in the row's words, with
 * what the read found about a missing model on lines of their own.
 */
export type ModelCheckLine =
  | { state: "running" }
  | {
      state: "done";
      outcome: ModelCheckOutcome | "refused";
      text: string;
      details?: readonly string[];
    };

/**
 * How long "Checked just now" and a failure's line stay under the row: past
 * a minute "just now" is no longer true, and the lists show the result.
 */
export const CHECK_LINE_SHOWN_MS = 60_000;

export const useModelChecks = create<{ lines: Readonly<Record<string, ModelCheckLine>> }>(() => ({
  lines: {},
}));

/**
 * The store's key for a row's line: this Mac's account by its id, a
 * computer that runs work's as `accountId@deviceId`, since each computer
 * names its own accounts.
 */
export function checkLineKey(accountId: string, deviceId?: string): string {
  return deviceId ? `${accountId}@${deviceId}` : accountId;
}

function setLine(key: string, line: ModelCheckLine | undefined): void {
  useModelChecks.setState((state) => {
    const { [key]: _was, ...rest } = state.lines;
    return { lines: line ? { ...rest, [key]: line } : rest };
  });
}

/** The row's words for how a check ended. */
export function checkLineText(outcome: ModelCheckOutcome, providerName: string): string {
  switch (outcome) {
    case "checked":
      return m.settingsSubscriptionsModelCheckDone();
    case "busy":
      return m.settingsSubscriptionsModelCheckBusy();
    case "signed-out":
      return m.settingsSubscriptionsModelCheckSignedOut();
    case "timed-out":
      return m.settingsSubscriptionsModelCheckTimedOut();
    case "missing":
      return m.settingsSubscriptionsModelCheckMissing({ provider: providerName });
    case "failed":
      return m.settingsSubscriptionsModelCheckFailed();
    case "none":
      return m.settingsSubscriptionsModelCheckNone();
  }
}

/**
 * What a checked read found, one line each: the main line names the Codex or
 * Claude Code version the list was asked as; then each model the Models
 * board marks new and where it sits, or that none is; then the catalog's
 * date, any model the account offers that Infinitary cannot run yet, and
 * any it offers that never runs with a ChatGPT account.
 */
export function checkedLines(list: ModelCheckList | undefined): {
  text: string;
  details?: string[];
} {
  // An answer naming a version and no program is an older home's, which named Codex alone.
  const text = !list?.clientVersion
    ? m.settingsSubscriptionsModelCheckDone()
    : list.client === "claude-code"
      ? m.settingsSubscriptionsModelCheckDoneClaude({ version: list.clientVersion })
      : m.settingsSubscriptionsModelCheckDoneAsked({ version: list.clientVersion });
  const details = [
    ...(list?.newModels === undefined
      ? []
      : list.newModels.length === 0
        ? [m.settingsSubscriptionsModelCheckNoNew()]
        : list.newModels.map((model) =>
            model.slots.length > 0
              ? m.settingsSubscriptionsModelCheckNewUsedAt({
                  model: model.name ?? model.id,
                  levels: levelList(model.slots),
                })
              : m.settingsSubscriptionsModelCheckNewNotInUse({ model: model.name ?? model.id }),
          )),
    ...(list?.catalogAt !== undefined
      ? [
          m.settingsSubscriptionsModelCheckCatalog({
            date: formatDate(list.catalogAt, { year: "numeric", month: "short", day: "numeric" }),
          }),
        ]
      : []),
    ...(list?.cannotRun?.length
      ? [
          m.settingsSubscriptionsModelCheckCannotRun({
            models: formatList(list.cannotRun.map((model) => model.name ?? model.id)),
          }),
        ]
      : []),
    ...(list?.failsWithChatGpt?.length
      ? [
          m.settingsSubscriptionsModelCheckChatGpt({
            models: formatList(list.failsWithChatGpt.map((model) => model.name ?? model.id)),
          }),
        ]
      : []),
  ];
  return details.length > 0 ? { text, details } : { text };
}

/**
 * Whether a row offers Check for new models: an account switched on, on this
 * Mac or on a computer that runs work, whose provider has a read that sends
 * nothing the person must approve.
 */
export function offersModelCheck(account: Pick<AccountView, "providerId" | "enabled">): boolean {
  return account.enabled && checksModelsFree(account.providerId);
}

/**
 * What a computer that runs work's row offers: nothing when its account
 * offers no check; the item dim, saying to update Infinitary there, while
 * that computer is in reach and cannot take the check; else the check. A
 * computer out of reach still offers it, whatever its version, and its check
 * answers failed.
 */
export function computerModelCheck(
  device: Pick<DeviceSignIns, "modelCheck" | "reach"> & { who: string },
  account: Pick<AccountView, "providerId" | "enabled">,
): { off: string } | { on: true } | null {
  if (!offersModelCheck(account)) return null;
  return device.modelCheck || device.reach !== "in-reach"
    ? { on: true }
    : { off: m.viewModelCheckUpdateThere({ mac: device.who }) };
}

/**
 * Checks one account now and tells its row, on the computer that runs work
 * `deviceId` names, else this Mac. A second press while the check runs
 * starts nothing more. Never rejects: a refused request is told on the row
 * in its own words.
 */
export async function checkModels(
  account: Pick<AccountView, "id" | "providerId">,
  deviceId?: string,
): Promise<void> {
  const accountId = account.id;
  const key = checkLineKey(accountId, deviceId);
  const providerName = catalogEntry(account.providerId)?.name ?? account.providerId;
  if (useModelChecks.getState().lines[key]?.state === "running") return;
  setLine(key, { state: "running" });
  let done: ModelCheckLine;
  try {
    const { outcome, list } = await window.infinitary.models.check(accountId, deviceId);
    done =
      outcome === "checked"
        ? { state: "done", outcome, ...checkedLines(list) }
        : { state: "done", outcome, text: checkLineText(outcome, providerName) };
  } catch (error) {
    done = {
      state: "done",
      outcome: "refused",
      text:
        error instanceof Error && error.message
          ? error.message
          : m.settingsSubscriptionsModelCheckFailed(),
    };
  }
  setLine(key, done);
  setTimeout(() => {
    if (useModelChecks.getState().lines[key] === done) setLine(key, undefined);
  }, CHECK_LINE_SHOWN_MS);
}
