import type { ComputerResourcesView, FseventsdReading } from "@shared/resources";
import { describe, expect, it } from "vitest";
import { FseventsdCards } from "./fseventsdCards";
import { fseventsdRestartCommand } from "./fseventsdRestart";

// INF-8106's read-only incident: top reported 75 GB, including 63 GB compressed.
const before: FseventsdReading = {
  pid: 4487,
  started: Date.parse("2026-11-23T20:00:00Z"),
  footprintBytes: 75 * 1024 ** 3,
  compressedBytes: 63 * 1024 ** 3,
  cpuPercent: 51,
};
const after: FseventsdReading = {
  pid: 3385,
  started: Date.parse("2026-12-01T18:11:29Z"),
  footprintBytes: 3_538_944,
  compressedBytes: 0,
  cpuPercent: 11,
};

function view(fseventsd: FseventsdReading): ComputerResourcesView {
  return {
    computers: [
      {
        computerId: "work-mac",
        label: "Work Mac",
        reading: {
          status: "fresh",
          ageMs: 0,
          observation: {
            status: "sampled",
            epoch: "4f628ba3-c59a-4eb4-ae4a-d9149c87fd01",
            sequence: 2,
            sampleMs: 250,
            cpu: { logicalCpus: 10, idleFraction: 0.35 },
            memory: {
              totalBytes: 68_719_476_736,
              freeBytes: 1_073_741_824,
              swapUsedBytes: 44_882_365_645,
            },
            fseventsd,
          },
        },
      },
    ],
  };
}

describe("file change service restart card", () => {
  // docs/fseventsd.md: the SSH choice is for the current home process only.
  it("binds a one-time remote restart to the measured home process and retires it on replacement", () => {
    const offers: string[] = [];
    const bodies = new Map<string, string>();
    const pending: (string | undefined)[] = [];
    const cards = new FseventsdCards({
      raise: (card) => {
        offers.push(card.id);
        bodies.set(card.id, card.body);
      },
      chosen: () => undefined,
      inFrontOf: () => false,
      keepPending: (_computer, id) => pending.push(id),
      restart: () => {
        throw new Error("A remote restart cannot use the local prompt.");
      },
    });
    const observe = (reading: FseventsdReading) => {
      cards.observe({
        computers: view(reading).computers.map((computer) => ({ ...computer, computerId: null })),
      });
    };
    cards.observe(view(before));
    expect(cards.remote(offers[0]!)).toBeUndefined();
    observe(before);
    // Losing the work Mac's reading also refreshes its card in this observation.
    const id = offers.find((offer) => offer.startsWith("file-events:home:"))!;
    const restart = cards.remote(id);
    expect(restart?.command).toBe(`/usr/bin/sudo ${fseventsdRestartCommand(before)}`);
    const finish = restart!.start();
    expect(pending).toEqual([id]);
    expect(bodies.get(id)).toContain("Running over SSH");
    expect(bodies.get(id)).not.toMatch(/macOS prompt|macOS asks/);
    expect(cards.remote(id)).toBeUndefined();
    finish(0);
    observe(after);
    expect(cards.remote(id)).toBeUndefined();
    expect(pending.at(-1)).toBeUndefined();
  });

  it("shows the measured footprint once and only reports reclaimed memory when a different copy is observed", async () => {
    const cards: Parameters<ConstructorParameters<typeof FseventsdCards>[0]["raise"]>[0][] = [];
    const requested: string[] = [];
    let inFrontOfMac = false;
    let now = 0;
    const notices = new FseventsdCards({
      raise: (card) => cards.push(card),
      chosen: () => undefined,
      now: () => now,
      inFrontOf: (computerId) => inFrontOfMac && computerId === "work-mac",
      restart: async (computerId) => {
        if (computerId) requested.push(computerId);
        return { status: "requested", footprintBytes: 80 * 1024 ** 3 };
      },
    });
    notices.observe(view(before));
    notices.observe(view(before));
    expect(cards).toHaveLength(1);
    const offer = cards[0];
    expect(offer?.body).toContain("75 GB");
    expect(offer?.body).toContain("open Terminal on that Mac");
    await expect(notices.start(offer?.id)).rejects.toThrow("Work Mac");
    expect(requested).toEqual([]);
    notices.observe(view({ ...before, footprintBytes: 79 * 1024 ** 3 }));
    expect(cards.at(-1)).toMatchObject({ id: offer?.id });
    expect(cards.at(-1)?.body).toContain("79 GB");
    inFrontOfMac = true;
    await notices.start(offer?.id);
    expect(requested).toEqual(["work-mac"]);
    notices.observe(view(before));
    expect(cards.at(-1)?.title).toBe(offer?.title);
    now += 180_000;
    notices.observe({ computers: [] });
    expect(cards.at(-1)?.body).toContain("couldn’t confirm the restart");
    expect(cards.at(-1)?.actions).toEqual([]);
    notices.observe(view(after));
    expect(cards.at(-1)).toMatchObject({
      id: offer?.id,
      title: "80 GB reclaimed on Work Mac",
      actions: [],
    });
    expect(cards.at(-1)?.body).toContain("from 80 GB to 3.4 MB");
  });

  // The captain's ruling: with Computer cleanup off, Infinitary does not watch the service at all.
  it("withdraws its cards once the watch goes off, keeping a press until its prompt's deadline", async () => {
    const withdrawn: string[] = [];
    let watched = true;
    let now = 0;
    let answer: (result: "cancelled") => void = () => {};
    const notices = new FseventsdCards({
      raise: () => {},
      chosen: () => undefined,
      withdraw: (id) => withdrawn.push(id),
      watched: () => watched,
      now: () => now,
      inFrontOf: () => true,
      restart: () =>
        new Promise((resolve) => {
          answer = resolve;
        }),
    });
    notices.observe({
      computers: view(before).computers.flatMap((computer) => [
        computer,
        { ...computer, computerId: "home-mac" },
      ]),
    });
    const work = `file-events:work-mac:${before.pid}:${before.started}`;
    const pressed = `file-events:home-mac:${before.pid}:${before.started}`;
    const press = notices.start(pressed);
    watched = false;
    expect(() => notices.check(work)).toThrow("did not request a restart");
    notices.observe({ computers: [] });
    expect(withdrawn).toEqual([work]);
    now += 180_000;
    notices.observe({ computers: [] });
    expect(withdrawn).toEqual([work, pressed]);
    answer("cancelled");
    await press;
  });

  it("leaves a dismissed incident closed when its resource reading disappears", () => {
    const titles: string[] = [];
    let choice: string | undefined;
    const notices = new FseventsdCards({
      raise: (card) => titles.push(card.title),
      chosen: () => choice,
      inFrontOf: () => true,
      restart: async () => {
        throw new Error("Unexpected restart");
      },
    });
    notices.observe(view(before));
    choice = "later";
    notices.observe({ computers: [] });
    notices.observe(view(after));
    expect(titles).toEqual(["I found a memory problem on Work Mac"]);
  });

  it.each(["cancelled", "failed", "changed"] as const)(
    "keeps a %s request distinct when a replacement appears during authorization",
    async (outcome) => {
      const cards: Parameters<ConstructorParameters<typeof FseventsdCards>[0]["raise"]>[0][] = [];
      let complete: (result: typeof outcome) => void = () => {};
      const reply = new Promise<typeof outcome>((resolve) => {
        complete = resolve;
      });
      const notices = new FseventsdCards({
        raise: (card) => cards.push(card),
        chosen: () => undefined,
        inFrontOf: () => true,
        restart: () => reply,
      });
      notices.observe(view(before));
      const click = notices.start(cards[0]?.id);
      notices.observe(view(after));
      complete(outcome);
      await click;
      expect(cards.at(-1)).toMatchObject({
        title: "I found a memory problem on Work Mac",
        actions: [],
      });
      expect(cards.at(-1)?.body).toContain(
        {
          cancelled: "You cancelled the restart",
          failed: "couldn’t confirm the restart",
          changed: "did not request a restart",
        }[outcome],
      );
    },
  );

  it("does not retry or claim recovery when the work order never acknowledged", async () => {
    const cards: Parameters<ConstructorParameters<typeof FseventsdCards>[0]["raise"]>[0][] = [];
    let now = 0;
    let requests = 0;
    let complete: () => void = () => {};
    const reply = new Promise<"failed">((resolve) => {
      complete = () => resolve("failed");
    });
    const notices = new FseventsdCards({
      raise: (card) => cards.push(card),
      chosen: () => undefined,
      inFrontOf: () => true,
      now: () => now,
      restart: () => {
        requests++;
        return reply;
      },
    });
    notices.observe(view(before));
    const id = cards[0]?.id;
    const clicking = notices.start(id);
    try {
      now += 180_000;
      notices.observe({ computers: [] });
      expect(cards.at(-1)?.body).toContain("couldn’t confirm the restart");
      notices.observe(view(before));
      expect(cards.at(-1)?.actions).toEqual([]);
      await expect(notices.start(id)).rejects.toThrow();
      expect(requests).toBe(1);
      notices.observe(view(after));
      expect(cards.at(-1)?.title).toBe("I found a memory problem on Work Mac");
    } finally {
      complete();
      await clicking;
    }
  });

  it("releases the hold on a late cancellation and requires a fresh click", async () => {
    const cards: Parameters<ConstructorParameters<typeof FseventsdCards>[0]["raise"]>[0][] = [];
    let now = 0;
    let saved: string | undefined;
    let requests = 0;
    let complete: () => void = () => {};
    const reply = new Promise<"cancelled">((resolve) => {
      complete = () => resolve("cancelled");
    });
    const notices = new FseventsdCards({
      raise: (card) => cards.push(card),
      chosen: () => undefined,
      inFrontOf: () => true,
      now: () => now,
      pending: () => saved,
      keepPending: (_mac, id) => {
        saved = id;
      },
      restart: () => {
        requests++;
        return reply;
      },
    });
    notices.observe(view(before));
    const id = cards[0]?.id;
    const click = notices.start(id);
    now += 180_000;
    notices.observe({ computers: [] });
    complete();
    await click;
    notices.observe(view(before));
    expect(cards.at(-1)?.body).toContain("You cancelled the restart");
    expect(cards.at(-1)?.actions[0]?.id).toBe("restart");
    expect(requests).toBe(1);
    await notices.start(id);
    expect(requests).toBe(2);
  });

  it("holds an unacknowledged daemon across disconnect and relaunch", async () => {
    const cards: Parameters<ConstructorParameters<typeof FseventsdCards>[0]["raise"]>[0][] = [];
    let saved: string | undefined;
    const open = () =>
      new FseventsdCards({
        raise: (card) => cards.push(card),
        chosen: () => undefined,
        inFrontOf: () => true,
        pending: () => saved,
        keepPending: (_mac, id) => {
          saved = id;
        },
        restart: async () => {
          throw new Error("Work connection closed");
        },
      });
    const first = open();
    first.observe(view(before));
    const id = cards[0]?.id;
    await first.start(id);
    first.observe(view(before));
    expect(cards.at(-1)?.actions).toEqual([]);
    const reopened = open();
    reopened.observe(view(before));
    expect(cards.at(-1)?.actions).toEqual([]);
    expect(cards.at(-1)?.body).toContain("couldn’t confirm the restart");
    await expect(reopened.start(id)).rejects.toThrow();
    reopened.observe(view({ ...before, pid: after.pid, started: after.started }));
    expect(cards.at(-1)?.id).not.toBe(id);
    expect(cards.at(-1)?.actions.at(0)?.id).toBe("restart");
  });

  // INF-8106's plan, part fseventsd-auto-restart, and the captain's words on its card: "the ask
  // for user to click is an opportunity to delight the user, and to ask for the opt-in as well".
  describe("automatic restart", () => {
    type Raised = Parameters<ConstructorParameters<typeof FseventsdCards>[0]["raise"]>[0];
    const off = { ...before, automatic: { on: false } };
    function cardsFor(inFront = true) {
      const cards: Raised[] = [];
      const withdrawn: string[] = [];
      const requests: [string | null, boolean][] = [];
      let noted: number | undefined;
      const notices = new FseventsdCards({
        raise: (card) => cards.push(card),
        chosen: () => undefined,
        withdraw: (id) => withdrawn.push(id),
        inFrontOf: () => inFront,
        clock: () => Date.parse("2026-12-02T10:00:00Z"),
        autoNoted: () => noted,
        keepAutoNoted: (_mac, at) => {
          noted = at;
        },
        restart: async (computerId, _expected, automatic) => {
          requests.push([computerId, automatic]);
          return { status: "requested", footprintBytes: 75 * 1024 ** 3 };
        },
      });
      return { cards, withdrawn, requests, notices };
    }

    it("offers to turn it on with the restart, in one request", async () => {
      const { cards, requests, notices } = cardsFor();
      notices.observe(view(off));
      expect(cards[0]?.actions.map((action) => action.id)).toEqual([
        "restart",
        "restart-automatic",
        "later",
      ]);
      expect(cards[0]?.body).toContain("Keep it in check from now on");
      expect(cards[0]?.body).toContain("passes 2 GB, at most once a day");
      await notices.start(cards[0]?.id, true);
      expect(requests).toEqual([["work-mac", true]]);
      notices.observe(view({ ...after, automatic: { on: true } }));
      expect(cards.at(-1)?.title).toBe("75 GB reclaimed on Work Mac");
      expect(cards.at(-1)?.body).toContain("Automatic restart is on for Work Mac");
      expect(cards.at(-1)?.body).toContain("/usr/bin/sudo /bin/sh -c");
    });

    it("says so when the chosen automatic restart did not turn on", async () => {
      const { cards, notices } = cardsFor();
      notices.observe(view(off));
      await notices.start(cards[0]?.id, true);
      notices.observe(view({ ...after, automatic: { on: false } }));
      expect(cards.at(-1)?.title).toBe("75 GB reclaimed on Work Mac");
      expect(cards.at(-1)?.body).toContain("Automatic restart did not turn on for Work Mac");
      expect(cards.at(-1)?.body).not.toContain("/usr/bin/sudo");
    });

    it("offers nothing new to a computer that cannot turn it on or already has it", () => {
      const older = cardsFor();
      older.notices.observe(view(before));
      expect(older.cards[0]?.actions.map((action) => action.id)).toEqual(["restart", "later"]);
      const on = cardsFor();
      on.notices.observe(view({ ...before, automatic: { on: true } }));
      expect(on.cards[0]?.actions.map((action) => action.id)).toEqual(["restart", "later"]);
      expect(on.cards[0]?.body).toContain("Automatic restart is on for Work Mac");
      expect(() => on.notices.check(on.cards[0]?.id, true)).toThrow("did not request a restart");
    });

    it("asks for the press on that Mac, where its prompt appears", async () => {
      const { cards, requests, notices } = cardsFor(false);
      notices.observe(view(off));
      await expect(notices.start(cards[0]?.id, true)).rejects.toThrow(
        "Press Restart and keep it in check in Infinitary on that Mac",
      );
      expect(requests).toEqual([]);
    });

    it("notes each automatic restart once, in place of the card it answered", () => {
      const { cards, withdrawn, notices } = cardsFor();
      notices.observe(view(off));
      const restarted = {
        at: Date.parse("2026-12-02T09:55:00Z"),
        result: "restarted" as const,
        pid: before.pid,
        footprintBytes: 76 * 1024 ** 3,
      };
      const replaced = { ...after, automatic: { on: true, last: restarted } };
      notices.observe(view(replaced));
      notices.observe(view(replaced));
      expect(withdrawn).toEqual([cards[0]?.id]);
      expect(cards.slice(1)).toHaveLength(1);
      expect(cards.at(-1)).toMatchObject({
        id: `file-events-auto:work-mac:${restarted.at}`,
        title: "76 GB reclaimed automatically on Work Mac",
        actions: [],
      });
      expect(cards.at(-1)?.body).toContain("held 76 GB");
      expect(cards.at(-1)?.body).toContain("uses 3.4 MB");
    });

    it("leaves a restart older than a day unannounced the first time it is read", () => {
      const { cards, notices } = cardsFor();
      const last = {
        at: Date.parse("2026-11-30T09:55:00Z"),
        result: "restarted" as const,
        pid: 412,
        footprintBytes: 3 * 1024 ** 3,
      };
      notices.observe(view({ ...after, automatic: { on: true, last } }));
      expect(cards).toEqual([]);
    });
  });
});
