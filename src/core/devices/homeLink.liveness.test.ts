import { randomBytes } from "node:crypto";
import { EventEmitter } from "node:events";
import { cardSchema } from "@shared/cards";
import type { DeviceGrant } from "@shared/devices";
import { PROTOCOL_VERSION } from "@shared/ipc";
import { afterEach, describe, expect, it, vi } from "vitest";
import { WebSocket } from "ws";
import { digest, follow, home, stopHomeLinks, stops } from "../../../tests/helpers/homeLinkHarness";
import { slowLink } from "../../../tests/helpers/slowLink";
import { HomeLink } from "./homeLink";

/**
 * What keeps a computer's link to its home up, and what cuts it
 * (docs/connection.md, "Pacing and liveness").
 */

afterEach(stopHomeLinks);

/** A push as long as a long task's record is when it is read: 1,001,035 bytes in issue #1487's readings. */
function longCards(n: number) {
  const line = "<p>Sounded the next mile of the channel and noted the depth at each buoy.</p>";
  return cardSchema.array().parse([
    {
      id: `card-soundings-${n}`,
      title: "Soundings of the whole coast",
      author: "firstmate",
      priority: 15,
      meta: "First mate",
      body: line.repeat(Math.ceil(1_001_035 / line.length)),
      actions: [],
      status: "ready",
      createdAt: 1000,
      lifecycleId: "soundings-life",
      offerId: "soundings-offer",
      seen: true,
    },
  ]);
}

// Issue #1487: the home had sent what a fast link carries ahead of an answer when the link slowed, so the pong to
// the next ping waited behind it for longer than a ping, and the link was cut while it was still receiving.
describe("a link that slows while the home is sending", () => {
  /** A view on a link the home has measured as fast, so about a whole push goes ahead of an answer. */
  async function measuredFast(pingMs: number) {
    const at = await home();
    const link = await slowLink(at.at, 256 * 1024 * 1024);
    stops.push(link.close);
    const grant = await at.join();
    const view = follow({ ...grant, at: link.at, also: [] }, { pingMs });
    view.link.start();
    await view.until(() => view.catchUps.length === 1);
    const cards = () => view.pushes.filter((push) => push.channel === "inf:cards").length;
    // One at a time: a newer card list replaces one still waiting, and measures nothing.
    for (const n of [1, 2, 3]) {
      at.events.emit("inf:cards", longCards(n));
      await view.until(() => cards() === n);
    }
    return { at, link, view, cards };
  }

  // At 512 KiB a second the push takes about two seconds, eight pings, and a TLS record arrives about every 32 ms.
  it("stays up on one connection until the whole push has arrived", async () => {
    const { at, link, view, cards } = await measuredFast(250);
    link.slowTo(512 * 1024);
    at.events.emit("inf:cards", longCards(4));
    await view.until(() => cards() === 4);
    expect(view.drops).toEqual([]);
    expect(view.sockets).toHaveLength(1);
  });

  it("is cut when nothing arrives any more, and comes back once the link does", async () => {
    const { at, link, view } = await measuredFast(100);
    link.slowTo(0);
    at.events.emit("inf:cards", longCards(4));
    await view.until(() => view.drops.length === 1);
    link.slowTo(256 * 1024 * 1024);
    await view.until(() => view.catchUps.length === 2);
  });
});

// Issue #879: a controlling computer wrote a whole file at once, so its ping waited behind it, nothing came back for
// longer than a ping, and it cut its own link: "The connection to the other computer went mid-request."
describe("a file sent over a slow upload", () => {
  // 1 MiB of base64 at 512 KiB a second takes about two seconds: eight pings, and four of the home's heartbeats.
  it("arrives whole on one connection, though it takes many pings to send", async () => {
    const at = await home({ heartbeatMs: 500 });
    const link = await slowLink(at.at, 512 * 1024, 512 * 1024);
    stops.push(link.close);
    const grant = await at.join();
    const view = follow({ ...grant, at: link.at, also: [] }, { pingMs: 250 });
    view.link.start();
    await view.until(() => view.catchUps.length === 1);
    const data = randomBytes(768 * 1024).toString("base64");
    const sent = [{ text: "The survey.", attachedFiles: [{ name: "soundings.pdf", data }] }];
    await expect(view.link.invoke("inf:converse", sent)).resolves.toMatchObject({
      attachedFiles: [{ name: "soundings.pdf", digest: digest(data) }],
    });
    expect(view.drops).toEqual([]);
    expect(view.sockets).toHaveLength(1);
  }, 20_000);
});

describe("what a ping's interval brought", () => {
  const PING_MS = 10_000;
  const INTERVALS = 7;
  /** The wire below dials nothing, so the grant's keys are never read. */
  const GRANT: DeviceGrant = {
    at: "127.0.0.1:1",
    homeKey: "unread",
    deviceId: "harbour-view",
    kind: "view",
    key: "unread",
    cert: "unread",
  };
  /** What may arrive between two pings: nothing, some bytes of a message still coming, or the pong. */
  const BROUGHT = ["nothing", "bytes", "pong"] as const;
  type Brought = (typeof BROUGHT)[number];

  function* everyOrder(length: number): Generator<Brought[]> {
    if (length === 0) {
      yield [];
      return;
    }
    for (const rest of everyOrder(length - 1)) for (const one of BROUGHT) yield [...rest, one];
  }

  /** The WebSocket the link reads, carrying only what a test says arrives. */
  class Wire extends EventEmitter {
    readonly tls = { bytesRead: 0 };
    readonly readyState = WebSocket.OPEN;
    cut = false;
    private pinged = "";
    send() {}
    ping(named: string) {
      this.pinged = named;
    }
    close() {}
    terminate() {
      this.cut = true;
      this.emit("close", 1006);
    }
    brings(brought: Brought) {
      if (brought === "nothing") return;
      this.tls.bytesRead += 1;
      if (brought === "pong") this.emit("pong", Buffer.from(this.pinged));
    }
  }

  afterEach(() => {
    vi.useRealTimers();
  });

  // Rule (docs/connection.md, "Pacing and liveness"): a link is cut at the first ping before which a whole interval
  // after an earlier ping brought nothing at all, and at no other.
  it(`cuts the link at the first silent one, in every order of ${INTERVALS} intervals`, async () => {
    vi.useFakeTimers();
    let orders = 0;
    for (const order of everyOrder(INTERVALS)) {
      const wire = new Wire();
      const link = new HomeLink({
        grant: GRANT,
        dial: async () => wire as unknown as WebSocket,
        onPush: () => {},
        onState: () => {},
        pingMs: PING_MS,
        retryMs: [PING_MS * 1_000],
      });
      link.start();
      await vi.advanceTimersByTimeAsync(0);
      wire.tls.bytesRead = 512;
      wire.emit("upgrade", { socket: wire.tls });
      wire.emit("open");
      wire.emit(
        "message",
        JSON.stringify({
          t: "welcome",
          protocolVersion: PROTOCOL_VERSION,
          epoch: "harbour-run",
          seq: 0,
          catchUp: "reload",
          access: "full",
        }),
        false,
      );
      let cutAt: number | null = null;
      for (const [n, brought] of order.entries()) {
        wire.brings(brought);
        vi.advanceTimersByTime(PING_MS);
        if (wire.cut) {
          cutAt = n;
          break;
        }
      }
      // The first ping goes out as the first interval ends, so no interval before it can leave one unanswered.
      const silent = order.findIndex((brought, n) => n > 0 && brought === "nothing");
      expect(cutAt, order.join(", ")).toBe(silent === -1 ? null : silent);
      link.close(true);
      orders += 1;
    }
    expect(orders).toBe(BROUGHT.length ** INTERVALS);
  });
});
