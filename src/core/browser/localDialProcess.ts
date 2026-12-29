import { timingSafeEqual } from "node:crypto";
import { type AddressInfo, connect, createServer, type Socket } from "node:net";
import type { LocalDialChildMessage, LocalDialParentMessage } from "./localDials";

/**
 * The process that holds a task browser's connections to this computer's
 * own servers (docs/task-browser.md, "Where a page may go"). A crewmate that
 * stops its dev server by every process on its port ends this one, never the
 * app, whose guard starts another at the next connection (./localDials.ts).
 *
 * It decides nothing: the guard checks each host and port before it asks.
 * It listens on loopback alone and carries only a caller that opens with the
 * secret its parent sent it.
 *
 * The same file runs under Electron's `utilityProcess` in the app (reached
 * through `HostCapabilities.localDialProcess`) and under a plain `fork` in
 * tests. It imports nothing but Node itself, so a test forks it as it stands.
 */

type Port = {
  send: (message: LocalDialChildMessage) => void;
  listen: (listener: (message: LocalDialParentMessage) => void) => void;
};

function parentPort(): Port {
  const electronPort = (
    process as unknown as {
      parentPort?: {
        postMessage: (message: unknown) => void;
        on: (event: "message", listener: (event: { data: unknown }) => void) => void;
      };
    }
  ).parentPort;
  if (electronPort) {
    return {
      send: (message) => electronPort.postMessage(message),
      listen: (listener) =>
        electronPort.on("message", (event) => listener(event.data as LocalDialParentMessage)),
    };
  }
  if (process.send) {
    const send = process.send.bind(process);
    process.on("disconnect", () => process.exit(0));
    return {
      send: (message) => {
        send(message);
      },
      listen: (listener) =>
        process.on("message", (message) => listener(message as LocalDialParentMessage)),
    };
  }
  throw new Error("the process that dials local servers has no parent to answer");
}

/** Longer than any order: a caller that sends more without ending its line is not the guard. */
const ORDER_MAX_BYTES = 512;
const NEWLINE = 0x0a;

function sameSecret(given: string, secret: string): boolean {
  const [a, b] = [Buffer.from(given), Buffer.from(secret)];
  return a.length === b.length && timingSafeEqual(a, b);
}

/** The caller's first line, `<secret> <port> <address>`; what follows it stays unread on the socket. */
function readOrder(client: Socket, ordered: (line: string) => void): void {
  let head = Buffer.alloc(0);
  const heard = (chunk: Buffer): void => {
    head = Buffer.concat([head, chunk]);
    const end = head.indexOf(NEWLINE);
    if (end < 0) {
      if (head.length > ORDER_MAX_BYTES) client.destroy();
      return;
    }
    client.off("data", heard);
    client.pause();
    const rest = head.subarray(end + 1);
    if (rest.length > 0) client.unshift(rest);
    ordered(head.subarray(0, end).toString());
  };
  client.on("data", heard);
}

/** Dial the server, answer one byte (1 connected, 0 not), then carry both ways. */
function carry(client: Socket, address: string, port: number): void {
  const server = connect({ host: address, port, noDelay: true });
  let connected = false;
  server.once("connect", () => {
    connected = true;
    client.write(Buffer.of(1));
    server.pipe(client);
    client.pipe(server);
  });
  // `close` always follows an error, and ends the other side.
  server.on("error", () => {});
  // destroySoon, not destroy: what one side sent before it closed still
  // reaches the other.
  server.on("close", () => {
    if (connected) client.destroySoon();
    else client.end(Buffer.of(0));
  });
  client.on("close", () => server.destroySoon());
}

const port = parentPort();
port.listen(({ secret }) => {
  // Half open, so a page that finished sending still gets its server's answer.
  const listener = createServer({ noDelay: true, allowHalfOpen: true }, (client) => {
    client.on("error", () => {});
    readOrder(client, (line) => {
      const [given = "", to = "", address = ""] = line.split(" ");
      if (sameSecret(given, secret)) carry(client, address, Number(to));
      else client.destroy();
    });
  });
  listener.listen(0, "127.0.0.1", () =>
    port.send({ type: "listening", port: (listener.address() as AddressInfo).port }),
  );
});
