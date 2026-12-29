import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { WebSocket } from "ws";
import { fromBase64url, sealJson, shareKeys } from "../../src/shared/share/sealing";
import { readShareLink, voteDigests } from "../../src/shared/share/sharedCard";
import { ShareStandIn, STAND_IN_TURNSTILE_TOKEN } from "../share-page/standIn";

/** How long a viewer waits for the share service's answer to one message. */
const ANSWER_MS = 15_000;

/** The share service's stand-in on a loopback port, its live socket included. */
export async function shareService(): Promise<{
  standIn: ShareStandIn;
  address: string;
  close: () => Promise<void>;
}> {
  const standIn = new ShareStandIn();
  const server: Server = createServer((request, response) => {
    if (!standIn.handle(request, response)) response.writeHead(404).end();
  });
  server.on("upgrade", (request, socket, head) => {
    if (!standIn.upgrade(request, socket, head)) socket.destroy();
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  return {
    standIn,
    address: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    close: () => new Promise((done) => server.close(() => done())),
  };
}

/**
 * A person on the link's page, speaking the page's protocol over the stand-in: hello, the person check, then a vote or
 * a note signed with `name`. A real browser's vote and note are tests/share-page/author-input.spec.ts.
 */
export async function shareViewer(address: string, url: string, name: string) {
  const link = new URL(url);
  const read = readShareLink(link.pathname, link.hash);
  const key = "key" in read ? fromBase64url(read.key) : undefined;
  if (!("id" in read) || !key) throw new Error(`no link in ${url}`);
  const { id } = read;
  const keys = await shareKeys(key);
  const ws = new WebSocket(`${address.replace("http:", "ws:")}/v1/links/${id}/live`);
  const heard: Record<string, unknown>[] = [];
  ws.on("message", (data) => heard.push(JSON.parse(String(data)) as Record<string, unknown>));
  await new Promise<void>((done, fail) => {
    ws.on("open", () => done());
    ws.on("error", fail);
  });
  const answer = async (type: string) => {
    const deadline = Date.now() + ANSWER_MS;
    for (;;) {
      const found = heard.find((message) => message.t === type);
      if (found) {
        heard.splice(heard.indexOf(found), 1);
        return found;
      }
      if (Date.now() > deadline) throw new Error(`The share service never answered ${type}`);
      await new Promise((done) => setTimeout(done, 50));
    }
  };
  ws.send(JSON.stringify({ t: "hello", viewer: "w".repeat(43) }));
  await answer("welcome");
  ws.send(JSON.stringify({ t: "verify", token: STAND_IN_TURNSTILE_TOKEN }));
  await answer("verified");
  return {
    vote: async (subject: Parameters<typeof voteDigests>[1]) => {
      ws.send(JSON.stringify({ t: "vote", ...(await voteDigests(keys, subject)) }));
      await answer("votes");
    },
    note: async (text: string, excerpt?: string) => {
      const sealed = await sealJson(keys.note, {
        text,
        name,
        ...(excerpt ? { at: { start: 0, kind: "words", excerpt } } : {}),
        version: 1,
      });
      ws.send(JSON.stringify({ t: "note", sealed }));
      return String(((await answer("note")).note as { id: string }).id);
    },
    close: () => ws.close(),
  };
}
