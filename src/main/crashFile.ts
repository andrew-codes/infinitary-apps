import { once } from "node:events";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { getHeapStatistics } from "node:v8";
import { keepAnswerNotes } from "@core/connection/answerNote";
import { watchFolder } from "@core/folderWatch";
import { hostPlatform } from "@core/platform";
import { app, crashReporter } from "electron";
import { sweepCrashFiles } from "./crashFiles";

/**
 * How old the heap figures in a crash file can be, unless the main thread was
 * held longer. Electron adds its own only when the main thread's heap ran
 * out, and reads them in the middle of a collection when a helper thread
 * noticed, so the app keeps these beside them.
 */
const HEAP_NOTE_MS = 5_000;

/**
 * Keeps a crash file on this computer when this process crashes
 * (docs/crash-file.md): never uploaded, naming the answer being made and the
 * main thread's heap, and only the newest few. Call it once `userData` is
 * settled, since the files go in a folder there.
 *
 * Answers what lets go of that folder, for a run that deletes it: Windows
 * refuses to delete a folder while a program watches one inside it, the
 * program deleting it included.
 */
export function keepCrashFile(): () => Promise<void> {
  const stop = new AbortController();
  let kept: Promise<void> = Promise.resolve();
  try {
    const folder = app.getPath("crashDumps");
    crashReporter.start({ uploadToServer: false });
    noteHeap();
    setInterval(noteHeap, HEAP_NOTE_MS).unref();
    keepAnswerNotes((channel) => {
      if (channel === null) return crashReporter.removeExtraParameter("answering");
      crashReporter.addExtraParameter("answering", channel);
      noteHeap();
    });
    kept = keepNewest(folder, stop.signal).catch(noFile);
  } catch (error) {
    noFile(error);
  }
  return () => {
    stop.abort();
    return kept;
  };
}

/** Sweeps the folder now and whenever a file lands in it, and settles once stopped, holding nothing there. */
async function keepNewest(folder: string, stop: AbortSignal): Promise<void> {
  const finished = join(folder, hostPlatform() === "win32" ? "reports" : "pending");
  // Crashpad may not have made the folder yet, and the watch needs it there.
  await mkdir(finished, { recursive: true, mode: 0o700 });
  if (stop.aborted) return;
  const stopped = once(stop, "abort");
  let sweeping = Promise.resolve();
  const sweep = () => {
    sweeping = sweeping.then(() => sweepCrashFiles(folder)).catch(() => {});
  };
  const watcher = watchFolder(finished, { persistent: false }, sweep);
  watcher.on("error", () => {});
  sweep();
  await stopped;
  watcher.close();
  await sweeping;
}

/** The app runs the same without a crash file, or with one too many. */
function noFile(error: unknown): void {
  console.warn(`[crash file] not kept as usual: ${(error as Error).message}`);
}

function noteHeap(): void {
  const heap = getHeapStatistics();
  crashReporter.addExtraParameter("main-heap-used", String(heap.used_heap_size));
  crashReporter.addExtraParameter("main-heap-total", String(heap.total_heap_size));
  crashReporter.addExtraParameter("main-heap-read-at", new Date().toISOString());
}
