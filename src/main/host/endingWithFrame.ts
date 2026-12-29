import { isInput } from "./pageStill";
import type { SessionSend } from "./taskBrowserFrames";

/**
 * The protocol of a page Electron draws, whose commands end with the frame
 * they were sent to. Electron refuses a command to a session that ended, but
 * never answers one the session held as it ended, so whoever waits for it,
 * such as the reading of the focused field, would wait for good. Chrome's own
 * pipe does the same for its sessions (`./chrome/cdpPipe.ts`).
 */
export function endingWithFrame(send: SessionSend): {
  send: SessionSend;
  /** A frame went away: ends what was sent to any session not in `attached`. */
  ended: (attached: readonly string[]) => void;
} {
  const waiting = new Map<string, Set<() => void>>();
  return {
    send: async <T = Record<string, unknown>>(
      method: string,
      params?: Record<string, unknown>,
      sessionId?: string,
    ): Promise<T> => {
      if (!sessionId) return send<T>(method, params);
      const held = waiting.get(sessionId) ?? new Set();
      waiting.set(sessionId, held);
      let end = (): void => undefined;
      const gone = new Promise<T>((resolve, reject) => {
        end = () => {
          // A press whose click closes its own frame landed, so it is no failure.
          if (isInput(method)) resolve({} as T);
          else reject(new Error(`${method}: the frame it was sent to is gone`));
        };
      });
      held.add(end);
      try {
        return await Promise.race([send<T>(method, params, sessionId), gone]);
      } finally {
        held.delete(end);
        if (held.size === 0 && waiting.get(sessionId) === held) waiting.delete(sessionId);
      }
    },
    ended: (attached) => {
      const ends = [...waiting].flatMap(([sessionId, held]) =>
        attached.includes(sessionId) ? [] : [...held],
      );
      // A turn later: whoever waited may send again at once, and a command sent
      // while Electron still takes the frame's session down crashes the app.
      setImmediate(() => {
        for (const end of ends) end();
      });
    },
  };
}
