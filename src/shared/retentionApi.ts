import type {
  KeptFilesComputers,
  KeptFilesLength,
  KeptFilesSaved,
  KeptFilesView,
} from "./keptFiles";
import type { KeptOutsideData, OutsideDataDeleted } from "./savedOutsideData";
import type { SetAsideRemove, SetAsideView } from "./setAside";

/** What a window may ask about data the app keeps and lets go of (docs/task-retention.md). */
export type RetentionApi = {
  purge: () => Promise<{ purgedTasks: number }>;
  /**
   * Whether a purge also clears knowledge, which only an alpha or
   * development build keeps; and the words from outside this build keeps
   * for a while, which `deleteOutside` deletes on their own.
   */
  scope: () => Promise<{ knowledge: boolean; kept?: KeptOutsideData[] }>;
  /** Replace the words from outside every saved conversation holds with a note (INF-952): one kind's by its label, or every kind's. */
  deleteOutside: (label?: string) => Promise<OutsideDataDeleted>;
  /** Keep a closed task's working files: its length and what is kept (docs/task-retention.md). */
  keptFiles: () => Promise<KeptFilesView>;
  setKeptFiles: (length: KeptFilesLength) => Promise<KeptFilesSaved>;
  removeKeptFiles: () => Promise<KeptFilesView>;
  /** What each computer keeps, this one first (`kept-files-there.md`). */
  keptFilesComputers: () => Promise<KeptFilesComputers>;
  /** What moves of the first mate set aside, by computer, and one folder's Remove (`set-aside-records.md`). */
  setAside: () => Promise<SetAsideView>;
  removeSetAside: (folder: SetAsideRemove) => Promise<SetAsideView>;
  /** Shows the Kept working files folder; only a window on the first mate's computer can. */
  openKeptFiles: () => Promise<{ ok: true }>;
};
