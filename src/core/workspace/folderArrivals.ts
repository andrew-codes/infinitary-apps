import { rm } from "node:fs/promises";
import type { FolderFacts } from "@shared/files";
import type { FolderComputer, FolderComputers } from "../computers/folders";
import type { FileRouter } from "../files/fileRouter";
import { landFolder, remotesForCopy } from "../files/folderBundle";

/** What the home reads of a folder on a computer that runs work before copying it. */
export type FolderThere = {
  source: FolderComputer;
  facts: FolderFacts;
  /** The remote named origin, its address without a sign-in; null when it has none the home can reach. */
  origin: string | null;
  /** An origin that is a folder on that computer, kept in the copy under another name. */
  keptAs?: FolderFacts["remotes"][number];
};

const notReady = () =>
  new Error("Folders on other computers cannot be added yet; try again in a moment.");

/**
 * A folder on a computer that runs work, read there and copied into the
 * home's projects folder (docs/fleet.md, "A folder on another computer").
 * The computer port binds it once it is up; until then each call is refused.
 */
export class FolderArrivals {
  private computers: FolderComputers | undefined;
  /** Reads a copy set aside on another computer into the home's staging folder, emptied at each start. */
  private fetchCopy: FileRouter["fetchCopy"] | undefined;

  bind(computers: FolderComputers, fetchCopy: FileRouter["fetchCopy"]): void {
    this.computers = computers;
    this.fetchCopy = fetchCopy;
  }

  async look(computerId: string, path: string): Promise<FolderThere> {
    if (!this.computers) throw notReady();
    const source = this.computers(computerId);
    const facts = await source.folders.look(path.trim());
    const remotes = remotesForCopy(facts.remotes, source.name);
    const origin = remotes.find((remote) => remote.name === "origin")?.url ?? null;
    const there = facts.remotes.find((remote) => remote.name === "origin");
    const keptAs = there && !origin ? remotes[facts.remotes.indexOf(there)] : undefined;
    return { source, facts, origin, ...(keptAs ? { keptAs } : {}) };
  }

  /**
   * Makes `target` from the folder's bundle (`landFolder`). Nothing is
   * written on that computer beyond the bundle set aside in the app's own
   * folder, which is let go once read; the home's copy of it goes too.
   */
  async copy({ source, facts }: FolderThere, target: string): Promise<string> {
    const made = await source.folders.bundle(facts.folder);
    let file: string | undefined;
    try {
      const { copy } = made;
      if (copy) {
        const fetchCopy = this.fetchCopy;
        if (!fetchCopy) throw notReady();
        file = await fetchCopy(
          (offset) => source.folders.read(copy.id, offset),
          copy,
          source.name,
        ).finally(() => source.folders.release(copy.id).catch(() => undefined));
      }
      await landFolder(target, made, file, remotesForCopy(made.facts.remotes, source.name));
    } finally {
      if (file) await rm(file, { force: true });
    }
    return made.facts.folder;
  }
}
