import { spawn } from "node:child_process";
import type { LoadDemand } from "@shared/load";
import { hostEnv } from "../hostEnv";
import type { TaskLoad } from "../placed/loadLine";
import { processRoots } from "../placed/processRoots";

/** How often a claim the line could not check asks again, as the line's own wrapper does. */
const AGAIN_MS = 2_000;

/** A container's place in the computer's line of heavy runs. */
export type ContainerRoom = {
  /** Resolves once the line gave the room; rejects when it never can, or `free` came first. */
  given: Promise<void>;
  free: () => void;
};

/**
 * Counts a container's processors and memory in the computer's line of heavy
 * runs once, for as long as the container is open here (docs/heavy-runs.md).
 * The line keeps a hold for a living process group, and a container's own
 * programs are in none this computer can see, so a program that only waits
 * for its input to close stands for them. It ends with the app too.
 *
 * `reading` asks this computer for a resource reading while the container
 * waits. The home reads a computer while a window shows it or crew work there,
 * and a task whose container is still opening counts as neither, so a lone
 * container on a quiet computer would otherwise wait for a reading forever.
 */
export function holdRoom(
  taskId: string,
  load: Pick<TaskLoad, "claim">,
  demand: LoadDemand,
  reading: () => void = () => {},
): ContainerRoom {
  // i18n-exempt: a shell command
  const holder = spawn("/bin/sh", ["-c", "read -r _"], {
    env: hostEnv(),
    detached: true,
    stdio: ["pipe", "ignore", "ignore"],
  });
  const over = new AbortController();
  const release = holder.pid ? processRoots.add(holder.pid, taskId) : () => undefined;
  holder.stdin.on("error", () => {});
  holder.once("error", () => over.abort());
  holder.once("exit", () => {
    release();
    over.abort();
  });
  reading();
  const asking = setInterval(reading, AGAIN_MS);
  const given = (async () => {
    while (holder.pid && !over.signal.aborted) {
      const answer = await load.claim(
        { pid: holder.pid, demand, container: true },
        { signal: over.signal },
      );
      if (answer.state === "running") return;
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, AGAIN_MS);
        over.signal.addEventListener("abort", () => {
          clearTimeout(timer);
          resolve();
        });
      });
    }
    // i18n-exempt: said to the first mate
    throw new Error("This task's container left the line before it started");
  })();
  const settled = () => clearInterval(asking);
  given.then(settled, settled);
  return { given, free: () => void holder.stdin.end() };
}
