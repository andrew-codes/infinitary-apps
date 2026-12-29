import type { AxiCallMessage, AxiChildMessage, AxiDoneMessage, AxiParentMessage } from "./protocol";

/**
 * The command process's own side (docs/axi-commands.md, "The command
 * process"): it hands each command to a thread and passes messages between
 * that thread and the app, and does nothing else, so no command holds up
 * another's messages.
 */

/** A thread that runs commands one after another. */
export type CommandThread = {
  postMessage: (message: AxiParentMessage) => void;
  onMessage: (listener: (message: AxiCallMessage | AxiDoneMessage) => void) => void;
  /** Hears once that the thread ended, however it did. */
  onEnd: (listener: () => void) => void;
  end: () => void;
};

/**
 * Threads kept for the next commands, about 45 MB each. For a busy crew, two
 * leave a quarter of its commands to start one, and four still a fifth.
 */
const IDLE_THREADS = 2;

export function commandThreads(
  app: {
    send: (message: AxiChildMessage) => void;
    listen: (listener: (message: AxiParentMessage) => void) => void;
  },
  start: () => CommandThread,
): void {
  const running = new Map<number, CommandThread>();
  const idle: CommandThread[] = [];

  const begin = (): CommandThread => {
    const thread = start();
    thread.onMessage((message) => {
      app.send(message);
      if (message.type !== "done") return;
      running.delete(message.run);
      if (idle.length < IDLE_THREADS) idle.push(thread);
      else thread.end();
    });
    thread.onEnd(() => {
      const at = idle.indexOf(thread);
      if (at >= 0) idle.splice(at, 1);
      for (const [run, its] of running) {
        if (its !== thread) continue;
        running.delete(run);
        app.send({ type: "ended", run });
      }
    });
    return thread;
  };

  app.listen((message) => {
    if (message.type === "result") {
      running.get(message.run)?.postMessage(message);
      return;
    }
    const thread = idle.pop() ?? begin();
    running.set(message.run, thread);
    thread.postMessage(message);
  });
}
