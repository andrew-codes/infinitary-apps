import { randomBytes } from "node:crypto";
import type { BrowserPushSubscription } from "@shared/browserPush";
import type { Card } from "@shared/cards";
import { describe, expect, it } from "vitest";
import { startedPushService } from "../../../tests/helpers/browserPushService";
import type { CardNotice } from "../notifications";
import { BrowserPushes, plainOf } from "./browserPushes";
import { newVapidKeys, PUSH_PLAIN_LIMIT } from "./webPush";

/**
 * The sender for paired browsers (docs/browser-door.md, "Notifications"),
 * from the approved plan for notifications in a paired browser: each card
 * goes sealed to that browser's own push service, once more later when the
 * service asks for it, and never where the organization turned browsers off.
 */

const NOW = 1_797_811_200_000;
const BROWSER = "browser-00000000-0000-4000-8000-000000000001";
const OTHER = "browser-00000000-0000-4000-8000-000000000002";
const NOTICE: CardNotice = {
  kind: "card",
  cardId: "harbour-choice",
  title: "Choose the harbour for Friday",
  body: "The east harbour has room on Friday.",
};
const CARD = {
  id: "harbour-choice",
  author: "firstmate",
  priority: 15,
  title: NOTICE.title,
  meta: "firstmate",
  body: "<p>The east harbour has room on Friday.</p>",
  actions: [],
  status: "ready",
  createdAt: NOW,
  currentUpdateSeen: false,
} as Card;

async function sending() {
  const world = { allowed: true, now: NOW };
  const service = await startedPushService(() => world.now);
  const browser = service.browser();
  let kept: BrowserPushSubscription | null = browser.subscription;
  const keys = newVapidKeys();
  const later: { run: () => void; ms: number }[] = [];
  const problems: string[] = [];
  const pushes = new BrowserPushes({
    records: {
      targets: () => (kept ? [{ browserId: BROWSER, subscription: kept }] : []),
      subscriptionOf: () => kept,
      vapidKeys: () => keys,
      forget: (_id, endpoint) => {
        if (kept?.endpoint === endpoint) kept = null;
      },
    },
    allowed: () => world.allowed,
    now: () => world.now,
    later: (run, ms) => later.push({ run, ms }),
    standIn: service.origin,
    onProblem: (text) => problems.push(text),
  });
  pushes.observe([CARD]);
  return { service, browser, keys, pushes, later, problems, world };
}

describe("a card sent to a paired browser", () => {
  it("reaches its push service sealed, signed and with nothing readable beside it", async () => {
    const { service, browser, keys, pushes } = await sending();
    try {
      pushes.send(NOTICE);
      await pushes.settled();
      expect(service.posts).toHaveLength(1);
      const [post] = service.posts;
      expect(post?.headers).toMatchObject({
        "content-encoding": "aes128gcm",
        ttl: "86400",
        urgency: "high",
      });
      expect(post?.signedBy).toBe(keys.publicKey);
      expect(JSON.stringify(post?.headers)).not.toContain("harbour");
      expect(post?.body.includes("harbour")).toBe(false);
      expect(browser.opened(post?.body ?? Buffer.alloc(0))).toMatchObject({
        v: 1,
        kind: "card",
        cardId: "harbour-choice",
        title: "Choose the harbour for Friday",
        body: "The east harbour has room on Friday.",
        sentAt: NOW,
      });
    } finally {
      await service.close();
    }
  });

  it("goes once more after the pause its service asked for, unless the card was seen meanwhile", async () => {
    const { service, pushes, later, world } = await sending();
    try {
      service.answer(429, { "retry-after": "3600" });
      pushes.send(NOTICE);
      await pushes.settled();
      expect(later.map((each) => each.ms)).toEqual([3_600_000]);
      // Inside the pause nothing reaches the service; the card waits its turn.
      pushes.send({ ...NOTICE, cardId: "tide-table" });
      expect(service.posts).toHaveLength(1);
      expect(later).toHaveLength(2);

      service.answer(201);
      world.now += 3_600_000;
      for (const { run } of later.splice(0)) run();
      await pushes.settled();
      // The second card left the stage before its turn, so only the first goes.
      expect(service.posts).toHaveLength(2);

      service.answer(503);
      pushes.send(NOTICE);
      await pushes.settled();
      pushes.observe([{ ...CARD, currentUpdateSeen: true }]);
      world.now += 900_000;
      for (const { run } of later.splice(0)) run();
      await pushes.settled();
      expect(service.posts).toHaveLength(3);
    } finally {
      await service.close();
    }
  });

  // From the careful review of browser notifications: each answer moves the service's pause on, so
  // a card told to wait comes due inside the pause a later answer asked for.
  it("goes once more for every card and browser one service told to wait", async () => {
    let now = NOW;
    const service = await startedPushService(() => now);
    const [one, two] = [service.browser(), service.browser()];
    const subscriptions = new Map([
      [BROWSER, one.subscription],
      [OTHER, two.subscription],
    ]);
    const keys = newVapidKeys();
    const later: { run: () => void; at: number }[] = [];
    const pushes = new BrowserPushes({
      records: {
        targets: () =>
          [...subscriptions].map(([browserId, subscription]) => ({ browserId, subscription })),
        subscriptionOf: (browserId) => subscriptions.get(browserId) ?? null,
        vapidKeys: () => keys,
        forget: () => {},
      },
      allowed: () => true,
      // A clock that moves on at each reading, as a real one does between two answers.
      now: () => ++now,
      later: (run, ms) => later.push({ run, at: now + ms }),
      standIn: service.origin,
      onProblem: () => {},
    });
    const tides = { ...NOTICE, cardId: "tide-table" };
    pushes.observe([CARD, { ...CARD, id: tides.cardId }]);
    const posted = () =>
      service.posts
        .map(({ path, body }) => {
          const browser = one.subscription.endpoint.endsWith(path) ? one : two;
          return `${browser === one ? "one" : "two"} ${browser.opened(body).cardId}`;
        })
        .sort();
    const each = ["one harbour-choice", "one tide-table", "two harbour-choice", "two tide-table"];
    try {
      service.answer(429, { "retry-after": "60" });
      pushes.send(NOTICE);
      pushes.send(tides);
      await pushes.settled();
      expect(posted()).toEqual(each);
      // Each wait ends in its turn, and the service still refuses: once more is all a card gets.
      while (later.length > 0) {
        later.sort((a, b) => a.at - b.at);
        const next = later.shift();
        now = Math.max(now, next?.at ?? 0);
        next?.run();
        await pushes.settled();
      }
      expect(posted()).toEqual([...each, ...each].sort());
    } finally {
      await service.close();
    }
  });

  it("is posted nowhere else when the service answers with another address", async () => {
    const { service, pushes, problems } = await sending();
    const elsewhere = await startedPushService();
    try {
      service.answer(307, { location: `${elsewhere.origin}/push/1` });
      pushes.send(NOTICE);
      await pushes.settled();
      expect(service.posts).toHaveLength(1);
      expect([...elsewhere.posts, ...elsewhere.refusals]).toEqual([]);
      expect(problems).toHaveLength(1);
    } finally {
      await service.close();
      await elsewhere.close();
    }
  });

  it("ends for good once the service says the browser is gone, and stops while browsers are off", async () => {
    const { service, pushes, world } = await sending();
    try {
      world.allowed = false;
      expect(pushes.any()).toBe(false);
      pushes.send(NOTICE);
      await pushes.settled();
      expect(service.posts).toEqual([]);

      world.allowed = true;
      service.answer(410);
      pushes.send(NOTICE);
      await pushes.settled();
      expect(service.posts).toHaveLength(1);
      expect(pushes.any()).toBe(false);
      pushes.send(NOTICE);
      await pushes.settled();
      expect(service.posts).toHaveLength(1);
    } finally {
      await service.close();
    }
  });

  // A title and a body in a script of three bytes a letter take three times the room.
  it("fits one push whatever its words are written in", () => {
    const auth = randomBytes(16).toString("base64url");
    for (const letter of ["a", "ж", "港", "🌊", '"', "\u0001"]) {
      const plain = plainOf(
        { ...NOTICE, title: letter.repeat(400), body: letter.repeat(3_000) },
        NOW,
        auth,
      );
      expect(plain.length).toBeLessThanOrEqual(PUSH_PLAIN_LIMIT);
      expect(JSON.parse(plain.toString()).body.length).toBeGreaterThan(0);
    }
  });
});
