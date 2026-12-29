import type { IncomingMessage, RequestListener } from "node:http";
import { Readable } from "node:stream";
import { buffer } from "node:stream/consumers";

/** A control request whose whole body has arrived. */
export type ControlRequest = Readable & Pick<IncomingMessage, "method" | "url" | "headers">;

export interface ControlAnswer {
  status: number;
  body?: unknown;
}

/** A control request's small JSON body, or "" when it sent none. */
export async function controlBody(request: Readable): Promise<string> {
  let body = "";
  for await (const chunk of request) {
    body += chunk.toString();
    if (body.length > 1024) throw new Error("A control request is too large");
  }
  return body;
}

/**
 * Serves controls so that an Android journey whose connection broke can ask again (INF-17321): the emulator's network
 * can drop under an ask, and the journey cannot tell whether its control ran. `HomeControl` in the Android kit's test
 * fixtures names each ask in `x-ask`, and a name asked again takes the first run's answer, so a control runs once.
 *
 * A control starts only once its request is whole. The computer may never learn that the emulator's side of a
 * connection is gone, so a control waiting there for its body would hold the same ask's next connection too. It also
 * keeps Node from closing on a body it has not read, which resets the connection and can cost a direct asker the answer.
 */
export function controlListener(
  run: (request: ControlRequest) => Promise<ControlAnswer>,
): RequestListener {
  const answers = new Map<string, Promise<{ status: number; said?: string }>>();
  const answer = async (request: ControlRequest) => {
    try {
      const { status, body } = await run(request);
      return { status, said: JSON.stringify(body) };
    } catch (error) {
      return { status: 500, said: JSON.stringify({ error: String(error) }) };
    }
  };
  return async (request, response) => {
    let body: Buffer;
    try {
      body = await buffer(request);
    } catch {
      // The connection ended inside the request, so nothing ran and nobody is left to answer.
      return;
    }
    const { method, url, headers } = request;
    const name = headers["x-ask"]?.toString();
    let answering = name === undefined ? undefined : answers.get(name);
    if (answering) console.log(`[control] asked again: ${method} ${url?.split("/").at(-1)}`);
    else {
      const whole = Readable.from(body.length > 0 ? [body] : []);
      answering = answer(Object.assign(whole, { method, url, headers }));
      if (name !== undefined) answers.set(name, answering);
    }
    const { status, said = "" } = await answering;
    response.writeHead(status, {
      "Content-Type": "application/json",
      "Content-Length": Buffer.byteLength(said),
    });
    response.end(said);
  };
}
