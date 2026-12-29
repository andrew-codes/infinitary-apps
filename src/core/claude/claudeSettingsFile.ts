import { lstat, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Options, Settings } from "@anthropic-ai/claude-agent-sdk";
import { processAlive } from "../helper/lock";

/** Each file's own folder in the temporary folder: this, the app's process number, a random name. */
const FOLDER = "infinitary-claude-settings-";

/** The flag settings of one client start, as its query takes them. */
export type HandedSettings = {
  settings: string | Settings;
  /** Every start calls it, once its client has ended or if none starts. */
  remove: () => Promise<void>;
};

/**
 * How a client start takes its flag settings. Settings that name environment
 * variables, which only a client whose own configuration file would replace
 * them has (`carriedAccess`), go in a file of mode 0600 named by its path;
 * others go as they are.
 *
 * The clients measured (2.1.234 and 2.1.358) read the file once, at their
 * start. It stays for their whole run so that a client which reads it again
 * finds it.
 */
export async function handedSettings(settings: Options["settings"] = {}): Promise<HandedSettings> {
  if (typeof settings === "string" || !settings.env) return { settings, remove: async () => {} };
  await removeLeftFolders();
  const folder = await mkdtemp(join(tmpdir(), `${FOLDER}${process.pid}-`));
  const file = join(folder, "settings.json");
  try {
    await writeFile(file, JSON.stringify(settings), { mode: 0o600 });
  } catch (caught) {
    await remove(folder);
    throw caught;
  }
  return { settings: file, remove: () => remove(folder) };
}

/**
 * Removes what an app that stopped before its clients ended left behind. The
 * temporary folder can be one all users share, where another user's folder is
 * for that user's app to remove.
 */
async function removeLeftFolders(): Promise<void> {
  const user = process.getuid?.();
  const names = await readdir(tmpdir()).catch(() => []);
  await Promise.all(
    names.map(async (name) => {
      if (!name.startsWith(FOLDER)) return;
      const pid = Number.parseInt(name.slice(FOLDER.length), 10);
      if (!(pid > 0) || processAlive(pid)) return;
      const folder = join(tmpdir(), name);
      const owner = await lstat(folder).catch(() => undefined);
      if (user === undefined || owner?.uid === user) await remove(folder);
    }),
  );
}

/** A folder that cannot be removed now is left for a later start. */
async function remove(folder: string): Promise<void> {
  await rm(folder, { recursive: true, force: true }).catch(() => {});
}
