import { EventEmitter } from "node:events";
import type { ClientFrame } from "@shared/connection";
import type { DeviceGrant } from "@shared/devices";
import { PROTOCOL_VERSION } from "@shared/ipc";
import { afterEach, describe, expect, it, vi } from "vitest";
import { WebSocket } from "ws";
import { HomeLink } from "../devices/homeLink";
import type { Client } from "./connectionState";
import { CONTRACT_CHANGES, changeLists } from "./contractChanges";
import { answerOutcome, answerRequest, type RequestAnswerSeams } from "./deviceRequest";
import { RequestOutcomes } from "./requestOutcomes";

/**
 * Issue #879 (docs/connection.md, "A message whose answer was lost"): a send that failed gave the captain the draft
 * back although the first mate had the message, so sending it again said it twice.
 *
 * The rule, over the real link and the home's real handling of its requests (`answerRequest`, `answerOutcome`): a message said to have failed is never carried out, before
 * or after, and one said to have arrived was carried out once, wherever connections drop and however late bytes land.
 */

const GRANT: DeviceGrant = {
  at: "127.0.0.1:1",
  homeKey: "unread",
  deviceId: "harbour-view",
  kind: "view",
  key: "unread",
  cert: "unread",
};

/** Past the wait a view gives a connection to come back. */
const PAST_THE_WAIT_MS = 30_001;

/**
 * One step: the oldest or the newest connection's next frame reaches the home, the first mate finishes, an answer
 * arrives, the connection drops and the view dials again at once, or the view's wait passes with the connection up.
 */
const STEPS = [
  "oldest arrives",
  "newest arrives",
  "finishes",
  "answered",
  "drops",
  "wait passes",
] as const;
type Step = (typeof STEPS)[number];
const LENGTH = 5;

function* everyOrder(length: number): Generator<Step[]> {
  if (length === 0) {
    yield [];
    return;
  }
  for (const rest of everyOrder(length - 1)) for (const one of STEPS) yield [...rest, one];
}

/** One connection: what the view wrote that has not reached the home, and what the home wrote back. */
class Wire extends EventEmitter {
  readonly OPEN = WebSocket.OPEN;
  readonly readyState = WebSocket.OPEN;
  readonly up: ClientFrame[] = [];
  readonly down: string[] = [];
  send(data: Buffer) {
    this.up.push(JSON.parse(data.toString("utf8")));
  }
  ping() {}
  close() {}
  terminate() {
    this.emit("close", 1006, Buffer.alloc(0));
  }
}

/** Lets the link's own promises run; it waits on nothing else here. */
const turn = () => vi.advanceTimersByTimeAsync(0);

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

async function world() {
  const wires: Wire[] = [];
  let carriedOut = 0;
  const unfinished: (() => void)[] = [];
  /** The home's own request handling, with a first mate that takes until `finishes` over a message. */
  const seams = {
    outcomes: new RequestOutcomes(),
    options: {},
    homeVersion: PROTOCOL_VERSION,
    movingNow: () => null,
    askerOf: () => ({ kind: "captain" }),
    windowAsked: { stray: () => false },
    dispatch: () => {
      carriedOut += 1;
      return new Promise((resolve) => unfinished.push(() => resolve({ files: [], images: [] })));
    },
    viewerOf: () => undefined,
    terminalReadsOf: () => undefined,
    homeName: () => undefined,
    weigh: () => {},
    settleCatchUp: () => {},
    send: (client: Client, frame: string) => (client.ws as unknown as Wire).down.push(frame),
  } as unknown as RequestAnswerSeams;
  const clientOf = (wire: Wire) =>
    ({
      ws: wire,
      device: { id: GRANT.deviceId },
      role: "view",
      access: "full",
      speaks: PROTOCOL_VERSION,
      changes: CONTRACT_CHANGES.names,
      cardReads: { fileKinds: true },
      unreadLook: [],
    }) as unknown as Client;
  const link = new HomeLink({
    grant: GRANT,
    dial: async () => {
      const wire = new Wire();
      wires.push(wire);
      return wire as unknown as WebSocket;
    },
    onPush: () => {},
    pingMs: 1_000_000,
  });
  /** The next frame of `wire` that says something of the message reaches the home, a hello before it. */
  const arrive = (wire: Wire | undefined) => {
    let frame = wire?.up.shift();
    while (frame?.t === "hello") frame = wire?.up.shift();
    if (!wire || !frame) return;
    if (frame.t === "outcome") answerOutcome(clientOf(wire), frame, seams);
    if (frame.t === "invoke") void answerRequest(clientOf(wire), frame, seams);
  };
  const welcomed = async () => {
    await turn();
    const wire = wires.at(-1) as Wire;
    wire.emit("open");
    await turn();
    wire.emit(
      "message",
      JSON.stringify({
        t: "welcome",
        protocolVersion: PROTOCOL_VERSION,
        epoch: "harbour-run",
        seq: 0,
        catchUp: "reload",
        access: "full",
        ...changeLists(CONTRACT_CHANGES.names),
      }),
      false,
    );
  };
  const step = async (one: Step) => {
    const newest = wires.at(-1) as Wire;
    if (one === "oldest arrives") arrive(wires.find((wire) => wire.up.length > 0));
    else if (one === "newest arrives") arrive(newest);
    else if (one === "finishes") unfinished.shift()?.();
    else if (one === "answered") {
      const answer = newest.down.shift();
      if (answer) newest.emit("message", answer, false);
    } else if (one === "wait passes") await vi.advanceTimersByTimeAsync(PAST_THE_WAIT_MS);
    else {
      newest.terminate();
      await welcomed();
    }
    await turn();
  };
  link.start();
  await welcomed();
  return { link, step, wires, carriedOut: () => carriedOut };
}

describe("a message whose connection drops", () => {
  it(`is said to have arrived when it was carried out, and only then, in every order of ${LENGTH} steps`, async () => {
    vi.useFakeTimers();
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const seen = { arrived: 0, failed: 0 };
    for (const order of everyOrder(LENGTH)) {
      const { link, step, wires, carriedOut } = await world();
      let said: "arrived" | "failed" | undefined;
      link.invoke("inf:converse", ["Hold the pilot boat."]).then(
        () => {
          said = "arrived";
        },
        () => {
          said = "failed";
        },
      );
      for (const one of order) await step(one);
      // Everything still on its way lands, on dropped connections too, with no more drops.
      for (let n = 0; n < 3; n++) {
        while (wires.some((wire) => wire.up.length > 0))
          await step("newest arrives").then(() => step("oldest arrives"));
        await step("finishes");
        while ((wires.at(-1) as Wire).down.length > 0) await step("answered");
      }
      if (!said) throw new Error(`The view was told nothing after ${order.join(", ")}.`);
      expect({ order, said, carriedOut: carriedOut() }).toEqual({
        order,
        said,
        carriedOut: said === "arrived" ? 1 : 0,
      });
      seen[said] += 1;
      link.close(true);
    }
    expect(seen.arrived + seen.failed).toBe(STEPS.length ** LENGTH);
    expect(seen.arrived).toBeGreaterThan(0);
    expect(seen.failed).toBeGreaterThan(0);
  }, 60_000);
});

describe("the home's record of named requests", () => {
  const answer = (n: number) => JSON.stringify({ t: "result", id: n, ok: true, value: n });
  const ask = (outcomes: RequestOutcomes, device: string, once: string) => {
    const told: unknown[] = [];
    outcomes.tell(device, once, 9, (frame) => told.push(JSON.parse(frame)));
    return told;
  };

  it("says an answer it no longer keeps was given, never that the request did not arrive", () => {
    const outcomes = new RequestOutcomes(1);
    outcomes.take("harbour-view", "first")?.(answer(1));
    outcomes.take("harbour-view", "second")?.(answer(2));
    expect(ask(outcomes, "harbour-view", "first")).toMatchObject([
      { ok: false, missed: "forgotten" },
    ]);
    expect(ask(outcomes, "harbour-view", "second")).toEqual([
      { t: "result", id: 9, ok: true, value: 2 },
    ]);
  });

  it("tells one device nothing of another's request", () => {
    const outcomes = new RequestOutcomes();
    outcomes.take("harbour-view", "first")?.(answer(1));
    expect(ask(outcomes, "pilot-view", "first")).toMatchObject([{ ok: false, missed: "never" }]);
  });
});
