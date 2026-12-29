/**
 * The nightly job's adds.json (docs/public-ci.md, "The registry"). The intent is the approved
 * discovery plan's part "list-facts" (INF-19745, built as INF-19767): the counter's public totals,
 * "rounded down to two figures with a floor of ten"; the job "skips a source that does not answer and
 * never lowers a total to zero because of it"; and, asked by the part that builds the counter
 * (INF-19769), a maintainer hears of flagged days. The answer is in the shape that part documents.
 */

import { createServer, type RequestListener } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import {
  ADDS_PATH,
  type CounterAnswer,
  counterAdds,
  nextAdds,
  roundedDown,
} from "../scripts/registry/adds.mjs";
import { markGone } from "../scripts/registry/gone.mjs";
import type { Listing } from "../src/shared/listings";
import { manyListings, publish } from "./helpers/manyListings";
import { FakeRegistry } from "./helpers/registryGitHub";

const listings = manyListings(3) as [Listing, Listing, Listing];
const [a, b, c] = listings.map(({ id }) => id) as [string, string, string];
const answerOf = (through: string, adds: Record<string, [number, number]>, flagged = 0) => ({
  through,
  flagged,
  adds: Object.fromEntries(
    Object.entries(adds).map(([id, [total, month]]) => [id, { total, month }]),
  ),
});

const servers: ReturnType<typeof createServer>[] = [];
afterEach(() => {
  for (const server of servers.splice(0)) {
    server.closeAllConnections();
    server.close();
  }
});
/** The counter's address, answered by `answer` over real HTTP. */
async function counter(answer: RequestListener) {
  const server = createServer(answer);
  servers.push(server);
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1/adds`;
}
const sending =
  (body: unknown, status = 200): RequestListener =>
  (_, response) =>
    response.writeHead(status).end(typeof body === "string" ? body : JSON.stringify(body));

const night = async (hub: FakeRegistry, address: string) =>
  markGone({
    gh: hub.client(),
    served: async () => true,
    adds: () => counterAdds({ address }),
    now: () => Date.parse("2026-12-27T10:17:00Z"),
  });
const adds = (hub: FakeRegistry) => JSON.parse(hub.files()[ADDS_PATH] ?? "null");
const published = () => {
  const hub = new FakeRegistry();
  publish(hub, listings);
  return hub;
};

describe("the nightly job", () => {
  it("writes each listed item's total rounded down, and no other's", async () => {
    const hub = published();
    const body = answerOf("2026-12-26", {
      [b]: [1_299, 140],
      [a]: [57, 9],
      [c]: [9, 9],
      "not-listed": [500, 500],
      _check: [80, 80],
    });
    expect(await night(hub, await counter(sending(body)))).not.toHaveProperty("addsKept");
    expect(hub.files()[ADDS_PATH]).toBe(
      `{"version":1,"through":"2026-12-26","items":[\n${[
        { id: a, total: 57, month: 0 },
        { id: b, total: 1_200, month: 140 },
      ]
        .map((item) => JSON.stringify(item))
        .sort()
        .join(",\n")}\n]}\n`,
    );
  });

  it.each([
    ["a server error", sending("busy", 503), "answered 503"],
    ["too many requests", sending("", 429), "answered 429"],
    ["a page that is no answer", sending("<html>"), "did not answer"],
    ["another shape", sending({ through: "2026-12-26", adds: [] }), "does not read"],
    [
      "a total that is no count",
      sending(answerOf("2026-12-26", { [a]: [-1, 0] })),
      "does not read",
    ],
    [
      "a dropped connection",
      ((_, response) => response.destroy()) as RequestListener,
      "did not answer",
    ],
    [
      "another address",
      ((_, r) => r.writeHead(302, { location: "/" }).end()) as RequestListener,
      "did not",
    ],
  ])("leaves the file and does the rest of its night after %s", async (_name, answer, why) => {
    const hub = published();
    const good = await counter(sending(answerOf("2026-12-25", { [a]: [120, 30] })));
    await night(hub, good);
    const before = hub.files()[ADDS_PATH];
    hub.repositories.delete(new URL(listings[1].repository).pathname.slice(1));
    const found = await night(hub, await counter(answer));
    expect(found.addsKept).toContain(why);
    expect(found.gone).toEqual([b]);
    expect(hub.files()[ADDS_PATH]).toBe(before);
    expect(adds(hub).items).toEqual([{ id: a, total: 120, month: 30 }]);
  });

  it("writes nothing while the counter has never answered", async () => {
    const hub = published();
    expect((await night(hub, await counter(sending("", 404)))).addsKept).toContain("404");
    expect(hub.files()[ADDS_PATH]).toBeUndefined();
  });

  it("keeps an only item corrected to under ten out once a maintainer takes its line out", async () => {
    // The plan: "a wrong total can be corrected". The counter's answer leaves out totals under ten.
    const hub = published();
    await night(hub, await counter(sending(answerOf("2026-12-25", { [a]: [120, 30] }))));
    const corrected = await counter(sending(answerOf("2026-12-26", {})));
    expect((await night(hub, corrected)).addsKept).toContain("no item's total");
    const [held] = adds(hub).items;
    const byHand = hub.files()[ADDS_PATH]?.replace(`${JSON.stringify(held)}\n`, "") as string;
    const files = Object.entries({ ...hub.files(), [ADDS_PATH]: byHand });
    hub.refs.registry = hub.commit(
      [hub.refs.registry as string],
      Object.fromEntries(files.map(([path, content]) => [path, { content, mode: "100644" }])),
    );
    expect(await night(hub, corrected)).not.toHaveProperty("addsKept");
    expect(adds(hub)).toEqual({ version: 1, through: "2026-12-26", items: [] });
  });

  it("opens one issue for a maintainer while flagged days wait, and another only after it is closed", async () => {
    const hub = published();
    const flagged = await counter(sending(answerOf("2026-12-26", { [a]: [900, 800] }, 2)));
    const issues = () => hub.writes.filter(({ path }) => path === "/issues");
    await night(hub, flagged);
    await night(hub, flagged);
    expect(issues()).toHaveLength(1);
    expect(issues()[0]?.body).toMatchObject({
      labels: ["registry listing", "needs maintainer"],
      body: expect.stringContaining("2 flagged days"),
    });
    for (const issue of hub.issues.values()) issue.state = "closed";
    await night(hub, flagged);
    expect(issues()).toHaveLength(2);
    for (const issue of hub.issues.values()) issue.state = "closed";
    await night(hub, await counter(sending(answerOf("2026-12-26", { [a]: [90, 80] }))));
    expect(issues()).toHaveLength(2);
  });
});

describe("a total", () => {
  it("is rounded down to two figures, and nothing under ten, for every number to 200,000", () => {
    const wrong: number[] = [];
    for (let count = 0; count <= 200_000; count++) {
      const digits = String(count);
      const expected = count < 10 ? 0 : Number(digits.slice(0, 2).padEnd(digits.length, "0"));
      if (roundedDown(count) !== expected) wrong.push(count);
    }
    expect(wrong).toEqual([]);
  });

  it("only changes by an answer that holds totals, for every file before and every answer", () => {
    const files = [
      undefined,
      "{ broken",
      '{"version":1,"through":"2026-12-25","items":[]}',
      JSON.stringify({
        version: 1,
        through: "2026-12-25",
        items: [
          { id: a, total: 120, month: 30 },
          { id: b, total: 10, month: 10 },
        ],
      }),
    ];
    const rows = [
      undefined,
      { total: 0, month: 0 },
      { total: 9, month: 9 },
      { total: 1_999, month: 10 },
    ];
    const answers: { answer: CounterAnswer; means: Record<string, number> | null }[] = [
      { answer: { why: "the counter answered 503" }, means: null },
    ];
    for (const through of ["2026-12-24", "2026-12-25", "2026-12-26"])
      for (const first of rows)
        for (const second of rows) {
          const given = [
            [a, first],
            [b, second],
            ["_check", { total: 50, month: 50 }],
          ] as const;
          const held = given.filter(([, row]) => row) as [
            string,
            { total: number; month: number },
          ][];
          const means: Record<string, number> = {};
          if (first?.total === 1_999) means[a] = 1_900;
          if (second?.total === 1_999) means[b] = 1_900;
          answers.push({ answer: { through, flagged: 0, adds: new Map(held) }, means });
        }
    let cases = 0;
    for (const before of files)
      for (const { answer, means } of answers) {
        const { text, why } = nextAdds({ before, answer, listings });
        const older = before?.includes("through") && answer.through === "2026-12-24";
        const empty = before === files[3] && answer.adds?.size === 1;
        if (!means || older || empty) {
          expect(text).toBeNull();
          expect(why).toBeTruthy();
        } else {
          const { items } = JSON.parse(text as string) as {
            items: { id: string; total: number }[];
          };
          expect(Object.fromEntries(items.map(({ id, total }) => [id, total]))).toEqual(means);
        }
        cases++;
      }
    expect(cases).toBe(4 * (1 + 3 * 16));
  });
});
