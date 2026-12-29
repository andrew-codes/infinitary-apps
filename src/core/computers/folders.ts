import {
  type FileOrderChannel,
  type FolderBundle,
  type FolderFacts,
  fileOrders,
} from "@shared/files";
import { contractChange } from "../connection/contractChanges";
import type { FileReach } from "../files/fileReach";
import type { FilePiece } from "../files/pieces";
import type { ComputerPort } from "./computers";

/**
 * A computer's folders, read and bundled from the home through the
 * computer port (`./computers.ts`) for adding one as a project from there
 * (docs/fleet.md, "A folder on another computer"). The home's own answers
 * by direct calls to its files reach, a computer that runs work's by the
 * file orders over the link; both run the same `FileReach` methods, so
 * every computer reads and bundles a folder alike and writes nothing into it.
 */
export type ComputerFoldersSide = {
  /** The folder's facts there. */
  look: (path: string) => Promise<FolderFacts>;
  /** Bundles the folder there as a copy set aside, to read with `read` and let go with `release`. */
  bundle: (path: string) => Promise<FolderBundle>;
  /** One piece of a copy set aside there, from `offset`. */
  read: (id: string, offset: number) => Promise<FilePiece>;
  /** Lets a copy set aside there go; one already gone is gone. */
  release: (id: string) => Promise<void>;
  /** The folders there named like `name`, as locate_project finds them. */
  find: (name: string) => Promise<string[]>;
};

/** The home's own folders, read by its files reach directly. */
export function homeFolders(here: () => FileReach): ComputerFoldersSide {
  return {
    look: (path) => here().folder(path),
    bundle: (path) => here().bundle(path),
    read: (id, offset) => here().read(id, offset),
    release: (id) => here().release(id),
    find: (name) => here().find(name),
  };
}

/** A computer that runs work's folders, each step one file order there. */
export function deviceFolders(
  ask: (channel: FileOrderChannel, args: unknown) => Promise<unknown>,
): ComputerFoldersSide {
  return {
    look: async (path) =>
      fileOrders["inf:files:folder"].response.parse(await ask("inf:files:folder", [{ path }])),
    bundle: async (path) =>
      fileOrders["inf:files:bundle"].response.parse(await ask("inf:files:bundle", [{ path }])),
    read: async (id, offset) =>
      fileOrders["inf:files:read"].response.parse(await ask("inf:files:read", [{ id, offset }])),
    release: async (id) => {
      await ask("inf:files:release", [{ id }]);
    },
    find: async (name) =>
      fileOrders["inf:files:find"].response.parse(await ask("inf:files:find", [{ name }])).folders,
  };
}

/** A computer that runs work a folder is added from, named as the person reads it. */
export type FolderComputer = { id: string; name: string; folders: ComputerFoldersSide };

/**
 * The computer that runs work with `id`, for reading and bundling one of its
 * folders now; refused in words that say what passes when it is not on the
 * list, out of reach, or on an Infinitary too old to bundle a folder.
 */
export type FolderComputers = (id: string) => FolderComputer;

export const FOLDER_BUNDLE_CHANGE = contractChange("folder-bundle");

/** `FolderComputers` over the port, with each computer that runs work's id and name. */
export function folderComputersOf(
  port: Pick<ComputerPort, "at">,
  computers: () => readonly { id: string; name: string }[],
): FolderComputers {
  return (id) => {
    const listed = computers().find((one) => one.id === id);
    if (!listed)
      throw new Error(
        `No computer that runs work has the id ${id}: name one from Settings, Devices.`,
      );
    const computer = port.at(id);
    if (computer.reach() !== "in-reach")
      throw new Error(
        `${listed.name} is out of reach now; add its folder once it is back in reach.`,
      );
    if (!computer.supports(FOLDER_BUNDLE_CHANGE))
      throw new Error(
        `Infinitary on ${listed.name} must be updated before a folder there can be added as a project.`,
      );
    return { id, name: listed.name, folders: computer.folders };
  };
}
