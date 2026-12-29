import { relative, sep } from "node:path";
import { type DiskGrowth, diskGrowthSchema } from "@shared/diskResources";
import type { DiskFolder, FolderSize } from "./diskFolders";
import type { DiskFile } from "./diskOpenFiles";
import { deepestWriters, type ProcessTable, processTable } from "./diskWriters";
import type { ProcessReading } from "./processResources";
import { under } from "./workingFolders";

/** `processes` is the table the entries were read with; it chooses among a shared file's writers. */
export type DiskFrame<T> = {
  at: number;
  entries: readonly T[];
  processes?: readonly ProcessReading[];
};
export type OwnedDiskFile = DiskFile & { birth: string; folder?: DiskFolder };
export type GrowthOnVolume = { device: bigint; growth: DiskGrowth };

export function ownedDiskFiles(
  files: readonly DiskFile[],
  processes: readonly ProcessReading[],
  owners: ReadonlyMap<number, string>,
  folders: readonly DiskFolder[],
): OwnedDiskFile[] {
  const births = new Map(
    processes.filter((row) => !row.exited).map((row) => [row.pid, row.started]),
  );
  return files.flatMap((file) => {
    const birth = births.get(file.pid);
    if (!birth) return [];
    const task = owners.get(file.pid);
    const folder =
      task &&
      folders.find(
        (folder) =>
          folder.taskId === task &&
          folder.device === file.device &&
          under(file.path, [folder.path]),
      );
    return [{ ...file, birth, ...(folder ? { folder } : {}) }];
  });
}

function fileIdentity(file: DiskFile): string {
  return `${file.device}:${file.inode}`;
}

function writerIdentity(file: OwnedDiskFile): string {
  return `${file.pid}:${file.birth}`;
}

function ownerIdentity(file: OwnedDiskFile): string {
  return file.folder ? `${file.folder.taskId}\0${file.folder.root}` : "";
}

type HeldFile = { size: number; writers: Map<string, OwnedDiskFile>; readers: Set<string> };

function byFile(frame: DiskFrame<OwnedDiskFile>) {
  const files = new Map<string, HeldFile>();
  for (const file of frame.entries) {
    const identity = fileIdentity(file);
    const entry = files.get(identity) ?? { size: 0, writers: new Map(), readers: new Set() };
    entry.size = Math.max(entry.size, file.sizeBytes);
    if (file.write) entry.writers.set(writerIdentity(file), file);
    if (file.read) entry.readers.add(writerIdentity(file));
    files.set(identity, entry);
  }
  return files;
}

/**
 * The one owner every writer agrees on (a task's folder, or none) and the
 * writer the warning names, chosen as the disk pause chooses: a running writer
 * that started no other, one that also reads the file first.
 */
function namedWriter(file: HeldFile, processes: ProcessTable | undefined) {
  const writers = [...file.writers];
  const owners = new Set(writers.map(([, descriptor]) => ownerIdentity(descriptor)));
  if (owners.size !== 1) return;
  if (writers.length === 1) return { owner: [...owners][0] ?? "", writer: writers[0] };
  if (!processes) return;
  const chosen = new Set(
    deepestWriters(
      writers.map(([, descriptor]) => descriptor.pid),
      processes,
    ),
  );
  const candidates = writers
    .filter(([, descriptor]) => chosen.has(descriptor.pid))
    .sort(
      ([a, left], [b, right]) =>
        Number(file.readers.has(b)) - Number(file.readers.has(a)) || left.pid - right.pid,
    );
  const writer = candidates[0];
  return writer && { owner: [...owners][0] ?? "", writer };
}

function rate(before: number, after: number, elapsed: number) {
  const bytes = Math.round(((after - before) * 60_000) / elapsed);
  return Number.isSafeInteger(bytes) && bytes > 0 ? bytes : 0;
}

export function openFileGrowth(
  previous: DiskFrame<OwnedDiskFile>,
  current: DiskFrame<OwnedDiskFile>,
): GrowthOnVolume[] {
  const result: GrowthOnVolume[] = [];
  const before = byFile(previous);
  // Only a file that grew needs its writer chosen; most open files do not grow between scans.
  let table: ProcessTable | undefined;
  for (const [key, file] of byFile(current)) {
    const old = before.get(key);
    if (!old) continue;
    const growthBytesPerMinute = rate(old.size, file.size, current.at - previous.at);
    if (!growthBytesPerMinute) continue;
    if (current.processes) table ??= processTable(current.processes);
    const named = namedWriter(file, table);
    if (!named?.writer) continue;
    // Continuity is the same file under the same owner, whichever programs hold it.
    const oldOwners = new Set([...old.writers.values()].map(ownerIdentity));
    if (oldOwners.size !== 1 || !oldOwners.has(named.owner)) continue;
    const [writer, descriptor] = named.writer;
    const program = descriptor.program.slice(0, 256);
    const folder = descriptor.folder;
    const candidate = diskGrowthSchema.safeParse(
      folder
        ? {
            kind: "task-file",
            taskId: folder.taskId,
            root: folder.root,
            program,
            path: relative(folder.path, descriptor.path).split(sep).join("/"),
            sizeBytes: file.size,
            growthBytesPerMinute,
            readsItToo: file.readers.has(writer),
          }
        : { kind: "other-program", program, growthBytesPerMinute },
    );
    if (candidate.success) result.push({ device: descriptor.device, growth: candidate.data });
  }
  return result;
}

export function folderGrowth(
  previous: DiskFrame<FolderSize>,
  current: DiskFrame<FolderSize>,
): GrowthOnVolume[] {
  const key = (folder: FolderSize) =>
    `${folder.taskId}:${folder.root}:${folder.device}:${folder.inode}`;
  const before = new Map(previous.entries.map((folder) => [key(folder), folder]));
  return current.entries.flatMap((folder) => {
    const old = before.get(key(folder));
    if (!old || old.basis !== folder.basis) return [];
    const growthBytesPerMinute = rate(old.sizeBytes, folder.sizeBytes, current.at - previous.at);
    return growthBytesPerMinute
      ? [
          {
            device: folder.device,
            growth: {
              kind: "task-folder",
              basis: folder.basis,
              taskId: folder.taskId,
              root: folder.root,
              sizeBytes: folder.sizeBytes,
              growthBytesPerMinute,
            },
          },
        ]
      : [];
  });
}
