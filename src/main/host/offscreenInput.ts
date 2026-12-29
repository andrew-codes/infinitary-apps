import type { FramePoint, PageFrames, SessionSend } from "./taskBrowserFrames";

/**
 * Pointer input to a page drawn offscreen (docs/task-browser.md, "Frames").
 * The browser finds the frame under a pointer event from what its window
 * last showed, and an offscreen page shows no window: an event sent to the
 * page stays in the page's own document, even over a frame from another
 * site. Its search starts at the session an event is sent on, though, so
 * this finds the frame first and sends the event on that frame's session,
 * at the same place in the frame.
 *
 * Finding a frame asks the page, so each input waits until the one before
 * it was sent: a key never overtakes the press before it. It never waits
 * for that one's answer, which a press that opens a dialog holds back.
 */
export function inputThroughFrames(send: SessionSend, frames: () => PageFrames): SessionSend {
  let lastSent: Promise<void> = Promise.resolve();
  /** The frames the last press went into, from the page down, until its release. */
  let pressed: FramePoint["chain"] | undefined;

  const reach = async (event: Record<string, unknown>): Promise<FramePoint> => {
    const point = { x: Number(event.x), y: Number(event.y) };
    if (event.type === "mouseWheel") return frames().at(point);
    if (event.type === "mousePressed") {
      const at = await frames().at(point);
      pressed = at.chain;
      return at;
    }
    // As a real mouse does, a drag stays with the frame it began in, wherever
    // the pointer goes; that frame may have gone away since.
    const released = event.type === "mouseReleased";
    const held = released || Number(event.buttons ?? 0) > 0 ? pressed : undefined;
    pressed = released ? undefined : held;
    return (held && (await frames().within(held, point))) ?? (await frames().at(point));
  };

  return async <T = Record<string, unknown>>(
    method: string,
    params: Record<string, unknown> = {},
    sessionId?: string,
  ): Promise<T> => {
    if (sessionId || !/^Input\./.test(method)) return send<T>(method, params, sessionId);
    const before = lastSent;
    let isSent = (): void => undefined;
    lastSent = new Promise((resolve) => {
      isSent = resolve;
    });
    await before;
    let answer: Promise<T>;
    try {
      if (method === "Input.dispatchMouseEvent") {
        const { x, y, chain } = await reach(params);
        answer = send<T>(method, { ...params, x, y }, chain.at(-1)?.sessionId);
      } else answer = send<T>(method, params);
    } finally {
      isSent();
    }
    return answer;
  };
}
