import { constants } from "node:buffer";
import { PassThrough } from "node:stream";
import { describe, expect, it } from "vitest";
import { CdpPipe } from "./cdpPipe";

// Chrome's pipe hands its messages over in whatever pieces the operating
// system reads: a picture's answer arrives across many reads, and a burst of
// events can share one. The pipe must put each message back whole.
function connected() {
  const toChrome = new PassThrough();
  const fromChrome = new PassThrough();
  const sent: string[] = [];
  toChrome.on("data", (chunk: Buffer) => sent.push(chunk.toString("utf8")));
  return { pipe: new CdpPipe(toChrome, fromChrome), fromChrome, sent };
}

const tick = () => new Promise((resolve) => setImmediate(resolve));

/**
 * Every way up to `most` sessions nest, as each one's parent: a page's
 * session is under none, and a frame's or worker's under one told before it.
 */
function nestings(most: number): (number | undefined)[][] {
  const all: (number | undefined)[][] = [];
  let sized: (number | undefined)[][] = [[]];
  for (let count = 1; count <= most; count += 1) {
    sized = sized.flatMap((before) =>
      [undefined, ...before.keys()].map((parent) => [...before, parent]),
    );
    all.push(...sized);
  }
  return all;
}

describe("Chrome's private pipe", () => {
  it("frames each command with a zero byte and puts answers and events back together however they are read", async () => {
    const { pipe, fromChrome, sent } = connected();
    const events: string[] = [];
    pipe.on((method, _params, sessionId) => events.push(`${method}@${sessionId}`));
    const answer = pipe.send("Page.captureScreenshot", { format: "png" }, "S1");
    await tick();
    expect(sent.join("")).toBe(
      `${JSON.stringify({ id: 1, method: "Page.captureScreenshot", params: { format: "png" }, sessionId: "S1" })}\0`,
    );
    const whole = `${JSON.stringify({ id: 1, result: { data: "iVBORw0KGgo".repeat(2000) }, sessionId: "S1" })}\0`;
    const burst = `${JSON.stringify({ method: "Page.loadEventFired", params: { timestamp: 1 }, sessionId: "S1" })}\0${JSON.stringify({ method: "Target.targetDestroyed", params: { targetId: "T" } })}\0`;
    fromChrome.write(whole.slice(0, 7));
    fromChrome.write(whole.slice(7, 9000));
    fromChrome.write(whole.slice(9000) + burst);
    expect(await answer).toEqual({ data: "iVBORw0KGgo".repeat(2000) });
    await tick();
    expect(events).toEqual(["Page.loadEventFired@S1", "Target.targetDestroyed@undefined"]);
  });

  // Intent: a body of any size never stops a task's browser (INF-17844's
  // ask). A 200 MB upload made an event longer than any text Node can hold,
  // and nothing Chrome sent after it was ever heard.
  it("hears an upload past the longest text there is, without its body, and every message after it", async () => {
    const { pipe, fromChrome } = connected();
    const events: unknown[] = [];
    pipe.on((method, params) => events.push([method, params]));
    const answer = pipe.send("Browser.getVersion");
    fromChrome.write(
      '{"method":"Fetch.requestPaused","params":{"requestId":"R","request":{"postData":"',
    );
    const piece = Buffer.alloc(1024 * 1024, "A");
    for (let sent = 0; sent <= constants.MAX_STRING_LENGTH; sent += piece.length) {
      fromChrome.write(piece);
    }
    fromChrome.write('","method":"PUT"}}}\0{"id":1,"result":{"product":"Chrome/159"}}\0');
    expect(await answer).toEqual({ product: "Chrome/159" });
    expect(events).toEqual([
      ["Fetch.requestPaused", { requestId: "R", request: { postData: null, method: "PUT" } }],
    ]);
  });

  it("fails a refused command with Chrome's reason, and every waiting one once Chrome is gone", async () => {
    const { pipe, fromChrome } = connected();
    const refused = pipe.send("Browser.getWindowForTarget", { targetId: "gone" });
    const waiting = pipe.send("Browser.getVersion");
    fromChrome.write(
      `${JSON.stringify({ id: 1, error: { code: -32000, message: "No target with given id" } })}\0`,
    );
    await expect(refused).rejects.toThrow("No target with given id");
    fromChrome.end();
    fromChrome.destroy();
    await expect(waiting).rejects.toThrow("Chrome is gone");
    await expect(pipe.send("Browser.getVersion")).rejects.toThrow("Chrome is gone");
  });

  // Intent: a press on a second page's own closing button hung for good on a
  // hosted Mac, since Chrome dropped the page's session without answering it.
  // The rule: once a session ends, every command it or a session under it
  // still held fails, and every other command keeps its own answer.
  it("fails exactly what an ended session and those under it still held, for every way four sessions nest", async () => {
    let cases = 0;
    for (const parents of nestings(4)) {
      for (let ends = 0; ends < parents.length; ends += 1) {
        for (let answered = 0; answered < 2 ** parents.length; answered += 1) {
          cases += 1;
          const { pipe, fromChrome } = connected();
          const tell = (message: object) => fromChrome.write(`${JSON.stringify(message)}\0`);
          const outcomes: string[] = parents.map(() => "waiting");
          let browsers = "waiting";
          for (const [session, parent] of parents.entries()) {
            tell({
              method: "Target.attachedToTarget",
              params: { sessionId: `S${session}` },
              ...(parent === undefined ? {} : { sessionId: `S${parent}` }),
            });
          }
          void pipe.send("Browser.getVersion").then(
            () => (browsers = "answered"),
            () => (browsers = "failed"),
          );
          for (const session of parents.keys()) {
            void pipe.send("Input.dispatchMouseEvent", {}, `S${session}`).then(
              () => (outcomes[session] = "answered"),
              () => (outcomes[session] = "failed"),
            );
          }
          const early = (session: number) => (answered & (1 << session)) !== 0;
          for (const session of parents.keys()) {
            if (early(session)) tell({ id: session + 2, result: {} });
          }
          const top = parents[ends];
          tell({
            method: "Target.detachedFromTarget",
            params: { sessionId: `S${ends}` },
            ...(top === undefined ? {} : { sessionId: `S${top}` }),
          });
          await tick();
          const under = (session: number | undefined): boolean =>
            session !== undefined && (session === ends || under(parents[session]));
          const expected = [...parents.keys()].map((session) =>
            early(session) ? "answered" : under(session) ? "failed" : "waiting",
          );
          const seen = `sessions under ${JSON.stringify(parents)}, ${ends} ends, answered ${answered}`;
          expect([browsers, ...outcomes], seen).toEqual(["waiting", ...expected]);
          for (let id = 1; id <= parents.length + 1; id += 1) tell({ id, result: {} });
          await tick();
          expect([browsers, ...outcomes], seen).toEqual([
            "answered",
            ...expected.map((outcome) => (outcome === "waiting" ? "answered" : outcome)),
          ]);
        }
      }
    }
    // One, two, six and twenty-four nestings, each session ending, each set answered first.
    expect(cases).toBe(1 * 1 * 2 + 2 * 2 * 4 + 6 * 3 * 8 + 24 * 4 * 16);
  });

  it("tells its listeners a session ended before what that session held fails", async () => {
    const { pipe, fromChrome } = connected();
    const order: string[] = [];
    pipe.on((method) => order.push(method));
    void pipe
      .send("Input.dispatchMouseEvent", { type: "mouseReleased" }, "S1")
      .catch(() => order.push("the press failed"));
    fromChrome.write(
      `${JSON.stringify({ method: "Target.detachedFromTarget", params: { sessionId: "S1" } })}\0`,
    );
    await tick();
    expect(order).toEqual(["Target.detachedFromTarget", "the press failed"]);
  });
});
