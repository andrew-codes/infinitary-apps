import type { PageFrames, SessionSend } from "./taskBrowserFrames";

/**
 * Whether the browser sends the pointer where the page shows it
 * (docs/task-browser.md, "Pictures for a small view"). The browser finds the
 * document under a protocol's pointer event by the layout its screen last put
 * together, a held button or not. For a moment after a sharp still that is
 * the page as the still drew it, twice its size, so a press on the page can
 * go to a frame from another site, and one in such a frame past it.
 */

/** The browser protocol's bit for each held mouse button, on a move. */
export const POINTER_BUTTONS: Record<string, number> = { left: 1, right: 2, middle: 4 };

type Point = { x: number; y: number };

/** How far from its place a move may be heard: a page hears whole points, and a scaled frame's are rounded once more. */
const SAME_PLACE_PX = 2;

/** How long one move may take to be heard before the next is sent: about three frames. */
const HEARD_MS = 50;

/** How long a document listens for a move that went elsewhere. */
const LISTENS_MS = 1_000;

/** A promise a document keeps once a move reaches a point of its view. */
function heardAt({ x, y }: Point): string {
  // i18n-exempt: a script the page runs
  return `new Promise((heard) => {
    addEventListener("mousemove", ({ clientX, clientY }) => {
      if (Math.max(Math.abs(clientX - ${x}), Math.abs(clientY - ${y})) <= ${SAME_PLACE_PX}) heard();
    }, { capture: true, signal: AbortSignal.timeout(${LISTENS_MS}) });
  })`;
}

/**
 * Moves the pointer to a point until the document the page shows there hears
 * it at that very place, for `forMs` at most. Who heard it is not enough: a
 * frame over the whole page hears every move, those at a wrong place too.
 */
export async function pointerArrives(
  send: SessionSend,
  frames: PageFrames,
  point: Point,
  held: readonly string[],
  forMs: number,
): Promise<void> {
  const move = {
    type: "mouseMoved",
    x: point.x,
    y: point.y,
    // Without them a page would read the end of a drag that goes on.
    button: held.at(-1) ?? "none",
    buttons: held.reduce((bits, button) => bits | (POINTER_BUTTONS[button] ?? 0), 0),
  };
  let over = false;
  const tries = async (): Promise<void> => {
    while (!over) {
      try {
        const at = await frames.at(point);
        const session = at.chain.at(-1)?.sessionId;
        const { result } = await send<{ result: { objectId?: string } }>(
          "Runtime.evaluate",
          { expression: heardAt(at) },
          session,
        );
        // The input went out meanwhile, and no move may follow it.
        if (over) return;
        await send("Input.dispatchMouseEvent", move);
        const heard = send("Runtime.awaitPromise", { promiseObjectId: result.objectId }, session);
        if (await Promise.race([heard.then(() => true), after(HEARD_MS)])) return;
      } catch {
        // A frame that went away while it was asked leaves its place to another document.
        await after(HEARD_MS);
      }
    }
  };
  // A page stopped on a dialog answers nothing, so the wait has its own end.
  await Promise.race([tries(), after(forMs)]);
  over = true;
}

const after = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
