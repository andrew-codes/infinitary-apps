/**
 * Where the app keeps its data, for the offline tools that read it: the
 * platform's userData folder under the newest name that is there, and the
 * rolling Firstmate session the settings row names.
 */

import Database from "better-sqlite3";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { settingFrom } from "../../src/shared/envSettings.ts";
import {
  RELEASE_USER_DATA_FOLDER,
  userDataFoldersNewestFirst,
} from "../../src/shared/userDataFolders.ts";

export function defaultUserDataDir(): string {
  const override = settingFrom(process.env, "USER_DATA_DIR");
  if (override) return override;
  const appData =
    process.platform === "darwin"
      ? join(homedir(), "Library", "Application Support")
      : process.platform === "win32"
        ? (process.env.APPDATA ?? join(homedir(), "AppData", "Roaming"))
        : (process.env.XDG_CONFIG_HOME ?? join(homedir(), ".config"));
  // The installed app's folder under its newest name that is there: Firstmate
  // 3000's until the one-time move brings it to Infinitary's.
  const folders = userDataFoldersNewestFirst("release").map((folder) => join(appData, folder));
  return folders.find((folder) => existsSync(folder)) ?? join(appData, RELEASE_USER_DATA_FOLDER);
}

/**
 * The app data folder whose account registry holds every one of `accountIds`, for a tool that
 * opens those accounts: `INFINITARY_USER_DATA_DIR` alone when it is set, else the installed app's
 * folder, then its `work/` folder, where a computer that runs another computer's work keeps its
 * crew's accounts (docs/helper.md, "Where it keeps its data"). The refusal names each folder read.
 */
export function accountDataFolder(accountIds: readonly string[]): string {
  const home = defaultUserDataDir();
  const named = Boolean(settingFrom(process.env, "USER_DATA_DIR"));
  const folders = named ? [home] : [home, join(home, "work")];
  const found = folders.find((folder) => accountIds.every((id) => registryHolds(folder, id)));
  if (found) return found;
  throw new Error(
    `No app data folder read here holds account ${[...new Set(accountIds)].join(" and ")}: read ${folders.join(" and ")}. ` +
      "Name the folder that holds it with --user-data DIR or INFINITARY_USER_DATA_DIR",
  );
}

function registryHolds(folder: string, accountId: string): boolean {
  const file = join(folder, "accounts", "registry.json");
  if (!existsSync(file)) return false;
  const { accounts } = JSON.parse(readFileSync(file, "utf8")) as { accounts?: { id?: unknown }[] };
  return Array.isArray(accounts) && accounts.some((account) => account?.id === accountId);
}

/**
 * A settings value as a string. `SettingsStore.set` stores every value
 * JSON-encoded, so the app writes a path as `"/path"`; a raw string (an
 * older hand-written row) still reads as itself.
 */
export function settingString(value: string | undefined): string | null {
  if (value === undefined) return null;
  try {
    const parsed = JSON.parse(value) as unknown;
    return typeof parsed === "string" && parsed ? parsed : null;
  } catch {
    return value || null;
  }
}

/** The rolling Firstmate session file the app last wrote, when recorded. */
export function readFirstmateSessionFile(dbPath: string): string | null {
  const db = new Database(dbPath, { readonly: true, fileMustExist: true });
  try {
    const row = db
      .prepare("SELECT value FROM settings WHERE key = 'firstmate-session-file'")
      .get() as { value: string } | undefined;
    return settingString(row?.value);
  } catch {
    return null;
  } finally {
    db.close();
  }
}
