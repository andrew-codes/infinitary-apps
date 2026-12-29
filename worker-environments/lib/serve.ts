import { createInterface } from "node:readline";
import type { Readable, Writable } from "node:stream";
import {
  EnvironmentError,
  type Failure,
  failureOf,
  type Method,
  type Methods,
  requireShape,
} from "./protocol.ts";

export type Handlers = {
  [M in Method]?: (params: Methods[M]["params"]) => Promise<Methods[M]["result"]>;
};

/**
 * A driver's serve face: one JSON-RPC 2.0 message on each line. Requests run
 * side by side, since a create can take minutes and must not hold up a list.
 * Resolves once the input has closed and every request begun has its answer.
 */
export async function serve(handlers: Handlers, input: Readable, output: Writable): Promise<void> {
  const send = (message: object) => output.write(`${JSON.stringify(message)}\n`);
  const fail = (id: string | number | null, code: number, data: Failure) =>
    send({ jsonrpc: "2.0", id, error: { code, message: data.message, data } });
  const running = new Set<Promise<void>>();
  let introduced = false;

  const answer = async (line: string) => {
    let message: { id: string | number; method: string; params?: object };
    try {
      message = JSON.parse(line);
    } catch {
      fail(null, -32700, { kind: "spec", field: "request", message: "not a JSON message" });
      return;
    }
    try {
      requireShape(message, "driver.schema.json#/$defs/request", "request");
    } catch (error) {
      fail(null, -32600, failureOf(error));
      return;
    }
    const { id, method, params = {} } = message;
    const handler = Object.hasOwn(handlers, method) ? handlers[method as Method] : undefined;
    if (!handler) {
      fail(id, -32601, { kind: "spec", field: "method", message: `no method ${method}` });
      return;
    }
    if (method === "initialize") introduced = true;
    else if (!introduced) {
      fail(id, -32600, { kind: "spec", field: "method", message: "initialize comes first" });
      return;
    }
    try {
      requireShape(params, `driver.schema.json#/$defs/${method.replaceAll("/", "~1")}.params`, "");
      const run = handler as (params: object) => Promise<object>;
      send({ jsonrpc: "2.0", id, result: await run(params) });
    } catch (error) {
      if (!(error instanceof EnvironmentError)) console.error(error);
      fail(id, -32000, failureOf(error));
    }
  };

  for await (const line of createInterface({ input, crlfDelay: Number.POSITIVE_INFINITY })) {
    if (line.trim() === "") continue;
    const job = answer(line).finally(() => running.delete(job));
    running.add(job);
  }
  await Promise.all(running);
}
