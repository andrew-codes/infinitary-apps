import { COALESCE_MS } from "../../../src/renderer/src/plugins/reads/executor";
import type { PhoneAsk } from "./phoneReads";

/** Past the window the executor gathers pushes in before it reads, and time for a frame to draw what it was handed. */
const PAUSE_MS = COALESCE_MS + 10;
const pause = () => new Promise<void>((done) => { setTimeout(done, PAUSE_MS); });

/**
 * When a panel's page has drawn everything it was handed, so what its code last said (`rail.summarize`) is what it now
 * holds (docs/ios.md, "Panels"). A page says a summary only when its words change, so the phone cannot tell an old one
 * from one still true by waiting for it.
 */
export type PanelSettling = {
  /** The page's ask to the computer, for its reads and its store, counted while the answer is on its way. */
  ask: PhoneAsk;
  /**
   * Resolves true once every read and store ask is answered and the frame has answered twice since with nothing new
   * asked: the first answer says it took the last value, the second that its code ran on it. False when the frame does
   * not answer or a later call took this one's place.
   */
  settled(heard: () => Promise<boolean>): Promise<boolean>;
};

export function panelSettling(send: PhoneAsk): PanelSettling {
  let asked = 0;
  let newest = 0;
  const waiting = new Set<Promise<unknown>>();
  return {
    ask(channel, args) {
      asked += 1;
      const answer = send(channel, args);
      waiting.add(answer);
      const answered = () => { waiting.delete(answer); };
      answer.then(answered, answered);
      return answer;
    },
    async settled(heard) {
      newest += 1;
      const mine = newest;
      for (;;) {
        await pause();
        while (waiting.size > 0) await Promise.allSettled([...waiting]);
        const before = asked;
        if (!(await heard())) return false;
        await pause();
        if (!(await heard()) || mine !== newest) return false;
        if (asked === before) return true;
      }
    },
  };
}
