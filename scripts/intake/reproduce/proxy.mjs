/**
 * The only way out for the agent's account on Linux (fence.sh): a proxy that tunnels to the hosts
 * named here and refuses every other, each refusal counted by host so a reproduction the list
 * blocked shows. macOS and Windows have none: neither fences one account without an administrator
 * tool the agent's own account could undo.
 */

import { writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { connect } from "node:net";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

/** Claude's own API. The app and its packages are on the machine before the agent starts. */
export const ALLOWED = ["api.anthropic.com:443"];

export function allowlistProxy({ allowed = ALLOWED, onRefused = () => {} } = {}) {
  const server = createServer((request, response) => {
    // A plain request names its whole address; none is allowed, since every allowed host is a tunnel.
    let host = "unknown";
    try {
      host = new URL(request.url).host;
    } catch {}
    onRefused(host);
    response.writeHead(403).end("This address is not on the list\n");
  });
  server.on("connect", (request, socket, head) => {
    socket.on("error", () => {});
    if (!allowed.includes(request.url)) {
      onRefused(String(request.url).slice(0, 200));
      socket.end("HTTP/1.1 403 Forbidden\r\n\r\n");
      return;
    }
    const [host, port] = request.url.split(":");
    const out = connect(Number(port), host, () => {
      socket.write("HTTP/1.1 200 Connection Established\r\n\r\n");
      out.write(head);
      out.pipe(socket);
      socket.pipe(out);
    });
    out.on("error", () => socket.destroy());
    socket.on("close", () => out.destroy());
  });
  return server;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const { values } = parseArgs({ options: { port: { type: "string" }, refused: { type: "string" } } });
  const refused = {};
  allowlistProxy({
    onRefused(host) {
      refused[host] = (refused[host] ?? 0) + 1;
      writeFileSync(values.refused, `${JSON.stringify(refused, null, 2)}\n`);
    },
  }).listen(Number(values.port), "127.0.0.1", () => console.log("The allowlist proxy listens."));
}
