import { randomUUID } from "node:crypto";
import type { ProtocolPage, ProtocolState } from "./pageProtocol";

/**
 * Whether the captain holds the page's browser, so its documents may write
 * the clipboard (`pickerGuard` in pageGuard.ts, docs/task-browser.md,
 * "Copy"), and the hold each session's new documents run, by session ("" for
 * the page's own). Each change runs after the last.
 */
export type Holding = {
  /**
   * What the host passes the guard's answer function to hold or release it
   * (`holdScript`) and to answer its asks (`answerScript`).
   */
  key: string;
  held: boolean;
  scripts: Map<string, string>;
  /** The sessions whose guard is in, which a change reaches. */
  ready: Set<string>;
  /**
   * The sessions with a document let use the camera or microphone since the
   * last release, which a release reaches even where nothing was held.
   */
  capturing: Set<string>;
  queue: Promise<void>;
};

export function newHolding(): Holding {
  return {
    key: randomUUID(),
    held: false,
    scripts: new Map(),
    ready: new Set(),
    capturing: new Set(),
    queue: Promise.resolve(),
  };
}

/**
 * Tells a document's guard (`pickerGuard`) whether the captain holds the
 * browser. `window` is the one name for the document's own global the
 * page's script cannot replace, so the key never reaches that script.
 */
export function holdScript(answerName: string, holdKey: string, held: boolean): string {
  return `try { window[${JSON.stringify(answerName)}]("hold", ${held}, ${JSON.stringify(holdKey)}); } catch {}`;
}

/**
 * The host's answer to a document's ask (`pickerGuard`, docs/task-browser.md,
 * "A site's asks"), by the ask's number, with the key as a hold has it: a
 * page that finds the answer function and calls it itself answers nothing.
 */
export function answerScript(
  answerName: string,
  hostKey: string,
  n: number,
  allow: boolean,
): string {
  return `try { window[${JSON.stringify(answerName)}](${n}, ${allow}, ${JSON.stringify(hostKey)}); } catch {}`;
}

/**
 * Hold or release every document of the page: held while the captain holds
 * the browser, so its clipboard may be written, and released at Return
 * control, which also ends every camera and microphone track its documents
 * keep (`pickerGuard`).
 */
export function holdPage(page: ProtocolPage, state: ProtocolState, held: boolean): Promise<void> {
  const holding = state.holding;
  holding.held = held;
  const frames = new Set(state.frames.sessions());
  for (const key of holding.ready) {
    if (key && !frames.has(key)) {
      holding.ready.delete(key);
      holding.scripts.delete(key);
      holding.capturing.delete(key);
    }
  }
  return holdSessions(
    page,
    state,
    [...holding.ready].map((key) => key || undefined),
  );
}

/**
 * A session whose guard is now in, which runs the hold after the guard in
 * each new document: a frame that starts while the captain holds the
 * browser is held too.
 */
export function holdReady(
  page: ProtocolPage,
  state: ProtocolState,
  sessionId: string | undefined,
): Promise<void> {
  state.holding.ready.add(sessionId ?? "");
  return holdSessions(page, state, [sessionId]);
}

/**
 * Bring each session's documents to the page's hold as it stands when this
 * change's turn comes: a held session's new documents run the hold, and a
 * released one runs the release once in every document it has. A later
 * change runs after this one, so the last change is what stays.
 */
function holdSessions(
  page: ProtocolPage,
  state: ProtocolState,
  sessions: (string | undefined)[],
): Promise<void> {
  const holding = state.holding;
  const script = (held: boolean): Record<string, unknown> => ({
    source: holdScript(state.answerName, holding.key, held),
    runImmediately: true,
  });
  holding.queue = holding.queue.then(async () => {
    for (const sessionId of sessions) {
      if (!page.alive()) return;
      const key = sessionId ?? "";
      const identifier = holding.scripts.get(key);
      try {
        if (holding.held && identifier === undefined) {
          const made = await page.sendTo<{ identifier: string }>(
            "Page.addScriptToEvaluateOnNewDocument",
            script(true),
            sessionId,
          );
          holding.scripts.set(key, made.identifier);
        } else if (!holding.held && (identifier !== undefined || holding.capturing.has(key))) {
          holding.scripts.delete(key);
          holding.capturing.delete(key);
          if (identifier !== undefined) {
            await page.sendTo(
              "Page.removeScriptToEvaluateOnNewDocument",
              { identifier },
              sessionId,
            );
          }
          const once = await page.sendTo<{ identifier: string }>(
            "Page.addScriptToEvaluateOnNewDocument",
            script(false),
            sessionId,
          );
          await page.sendTo(
            "Page.removeScriptToEvaluateOnNewDocument",
            { identifier: once.identifier },
            sessionId,
          );
        }
      } catch {
        // A frame that went away has no documents left to hold.
      }
    }
  });
  return holding.queue;
}
