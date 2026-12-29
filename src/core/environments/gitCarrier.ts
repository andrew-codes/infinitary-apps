import { readFile } from "node:fs/promises";
import { createServer, request, type Server } from "node:http";
import { type Duplex, duplexPair } from "node:stream";
import { GIT_KEY_USER } from "../forge/gitEndpoint/keys";

/**
 * The computer's end of a container's git: each connection its relay carries
 * out is read here as HTTP, given the task's key and sent on to the app's git
 * endpoint. The key is added on this side, so nothing inside can read one,
 * and the server listens on no port.
 */
export function gitCarrier(route: { port: number; keyFile: string }): {
  connect: () => Duplex;
  close: () => void;
} {
  const server: Server = createServer((incoming, outgoing) => {
    const failed = () => {
      if (outgoing.headersSent) outgoing.destroy();
      else outgoing.writeHead(502).end();
    };
    void readFile(route.keyFile, "utf8").then((key) => {
      const basic = Buffer.from(`${GIT_KEY_USER}:${key.trim()}`).toString("base64");
      const onward = request(
        {
          host: "127.0.0.1",
          port: route.port,
          method: incoming.method,
          path: incoming.url,
          // i18n-exempt: an HTTP header
          headers: { ...incoming.headers, authorization: `Basic ${basic}` },
        },
        (answer) => {
          outgoing.writeHead(answer.statusCode ?? 502, answer.headers);
          answer.pipe(outgoing);
          answer.once("error", failed);
        },
      );
      onward.once("error", failed);
      outgoing.once("close", () => onward.destroy());
      incoming.pipe(onward);
    }, failed);
  });
  // A push of a large pack or a slow fetch outlasts Node's own limits.
  server.requestTimeout = 0;
  server.timeout = 0;
  return {
    connect: () => {
      const [inner, outer] = duplexPair();
      server.emit("connection", inner);
      return outer;
    },
    close: () => server.closeAllConnections(),
  };
}
