import { readFileSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { listed, NOW } from "../../../tests/helpers/listedAdds";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { LISTINGS_REFRESH_MS, ListingIndex } from "./listingIndex";

// The approved registry plan: the index is read "once a day and on demand: a plain GET that carries
// no account, identifier or count, cached on disk, with unknown schema versions ignored".
// INF-19239's approved plan: "An unchanged list is not downloaded again (its ETag)".

const COMMIT = "7fd1a60b01f91b314f59955a4e4d4e80d8edf11d";
const clock = listed("panel", "tokyo-clock", [["1.0.0", COMMIT]]);
const notes = listed("runbook", "standup-notes", [["1.0.0", COMMIT]]);

const closing: (() => void)[] = [];
afterEach(() => {
  for (const close of closing.splice(0)) close();
});

async function served(first: unknown) {
  const asked: IncomingMessage[] = [];
  const sent: number[] = [];
  const at = { answer: first as unknown, etag: 'W/"w1"', status: 200, now: NOW };
  const server = createServer((request, response) => {
    asked.push(request);
    // GitHub names each version of the file, and answers whoever names it back with no body.
    const held = at.status === 200 && request.headers["if-none-match"] === at.etag;
    const status = held ? 304 : at.status;
    sent.push(status);
    response.writeHead(status, { ETag: at.etag }).end(held ? undefined : JSON.stringify(at.answer));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  closing.push(() => server.close());
  const file = join(scratchDir("infinitary-listing-index-"), "cache", "listings.json");
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/registry/index.json`;
  const open = () => new ListingIndex({ file, url, now: () => at.now });
  return { asked, sent, at, file, open };
}
const ids = (view: { listings: { id: string }[] }) => view.listings.map((one) => one.id);

describe("the public list", () => {
  it("is asked for once a day and whenever asked fresh, by a GET that says nothing of who asks", async () => {
    const { asked, at, open } = await served({ version: 1, listings: [clock] });
    const index = open();
    expect(await index.view(false)).toEqual({ state: "ready", readAt: NOW, listings: [clock] });
    at.now += LISTINGS_REFRESH_MS - 1;
    await index.refreshDaily();
    expect(asked).toHaveLength(1);
    at.now += 1;
    await index.refreshDaily();
    expect(asked).toHaveLength(2);
    await index.view(true);
    expect(asked).toHaveLength(3);
    for (const [nth, request] of asked.entries()) {
      expect(request.method).toBe("GET");
      expect(request.url).toBe("/registry/index.json");
      const { host, ...headers } = request.headers;
      expect(host).toMatch(/^127\.0\.0\.1:\d+$/);
      expect(headers).toEqual({
        accept: "*/*",
        "accept-encoding": "gzip, deflate",
        "accept-language": "*",
        // The file's own name for the version held, the same at every install that holds it.
        ...(nth === 0
          ? {}
          : {
              "cache-control": "no-cache",
              "if-none-match": 'W/"w1"',
              pragma: "no-cache",
            }),
        connection: "keep-alive",
        "sec-fetch-mode": "cors",
        "user-agent": "infinitary",
      });
    }
  });

  it("stays on disk for a start with no network, and through an answer it cannot use", async () => {
    const { asked, at, file, open } = await served({ version: 1, listings: [clock] });
    await open().view(false);
    at.status = 503;
    const next = open();
    expect(ids(await next.view(false))).toEqual(["tokyo-clock"]);
    expect(asked).toHaveLength(1);
    expect(await next.view(true)).toMatchObject({ state: "out-of-reach", readAt: NOW });
    at.status = 200;
    at.answer = { version: 2, listings: [notes] };
    at.etag = 'W/"w2"';
    const ignored = await next.view(true);
    expect(ignored.state).toBe("unreadable");
    expect(ids(ignored)).toEqual(["tokyo-clock"]);
    expect(JSON.parse(readFileSync(file, "utf8")).index.listings).toEqual([clock]);
  });

  it("does not send an unchanged list again, across a restart too, and hears one that changed", async () => {
    const { sent, at, file, open } = await served({ version: 1, listings: [clock] });
    await open().view(false);
    at.now += LISTINGS_REFRESH_MS;
    const next = open();
    expect(await next.view(true)).toEqual({ state: "ready", readAt: at.now, listings: [clock] });
    expect(sent).toEqual([200, 304]);
    expect(JSON.parse(readFileSync(file, "utf8")).readAt).toBe(at.now);
    at.answer = { version: 1, listings: [clock, notes] };
    at.etag = 'W/"w2"';
    expect(ids(await next.view(true))).toEqual(["tokyo-clock", "standup-notes"]);
    expect(sent).toEqual([200, 304, 200]);
  });

  it("starts over from a kept file it cannot read, or one from a clock since set back", async () => {
    const { asked, at, file, open } = await served({ version: 1, listings: [clock] });
    await open().view(false);
    writeFileSync(file, "{");
    expect(ids(await open().view(false))).toEqual(["tokyo-clock"]);
    expect(asked).toHaveLength(2);
    at.now -= LISTINGS_REFRESH_MS * 30;
    await open().refreshDaily();
    expect(asked).toHaveLength(3);
  });
});
