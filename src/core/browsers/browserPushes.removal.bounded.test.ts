import { createECDH, generateKeyPairSync, randomBytes } from "node:crypto";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Card } from "@shared/cards";
import { describe, expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { cardNotifiers } from "../phonePush";
import { SomeoneHere } from "../someoneHere";
import { BrowserPairing } from "./browserPairing";
import { BrowserPushes } from "./browserPushes";
import { BrowserPushRecords } from "./browserPushRecords";

/**
 * The rule, from the approved plan for notifications in a paired browser
 * ("Removing a browser drops its subscription"): once a browser is removed,
 * no card is posted for it, whatever was waiting. Every order of the events
 * below runs through the real pairing, record, sender and notifier; only the
 * push service's answer and the wait before a later try are the test's own.
 */

const EVENTS = ["card", "other card", "left", "remove", "answer", "later"] as const;
type Event = (typeof EVENTS)[number];
/** The two kinds of answer that leave a later try waiting; the others end the push. */
const ANSWERS = [429, "unreached"] as const;

function orders<T>(items: readonly T[]): T[][] {
  if (items.length < 2) return [[...items]];
  return items.flatMap((item, at) =>
    orders([...items.slice(0, at), ...items.slice(at + 1)]).map((rest) => [item, ...rest]),
  );
}

const card = (id: string): Card =>
  ({
    id,
    author: "firstmate",
    priority: 15,
    title: "Choose the harbour for Friday",
    meta: "firstmate",
    body: "<p>The east harbour has room.</p>",
    actions: [],
    status: "ready",
    createdAt: 1_000_000,
    currentUpdateSeen: false,
  }) as Card;

const publicKey = () =>
  generateKeyPairSync("ec", { namedCurve: "prime256v1" })
    .publicKey.export({ format: "der", type: "spki" })
    .toString("base64url");

describe("a removed browser", () => {
  it("is posted no card after its removal, in every order of what can be waiting", async () => {
    // The rule is about what the running computer does: a folder that cannot be written keeps
    // thousands of runs off the disk, and browserPushRecords.test.ts owns the file.
    const file = join(scratchDir("browser-push-removal-"), "file");
    writeFileSync(file, "");
    const pairing = new BrowserPairing({ dir: join(file, "browsers") });
    const records = new BrowserPushRecords({
      dir: join(file, "browsers"),
      computer: "harbour",
      pairing,
      now: Date.now,
      changed: () => {},
      onProblem: () => {},
    });
    await records.publicKey();
    const subscription = {
      endpoint: "https://fcm.googleapis.com/fcm/send/harbour",
      p256dh: createECDH("prime256v1").generateKeys().toString("base64url"),
      auth: randomBytes(16).toString("base64url"),
    };
    const key = publicKey();

    const after: string[] = [];
    let before = 0;
    let tried = 0;
    // Someone is at a computer as each order starts, so "left" first is every order with nobody there.
    for (const answer of ANSWERS)
      for (const order of orders<Event>(EVENTS)) {
        tried += 1;
        const claim = pairing.claim({ code: pairing.invite().code, publicKey: key, name: "Tab" });
        if (!claim.ok) throw new Error(`refused: ${claim.refused}`);
        await records.set(claim.browserId, subscription);
        let removed = false;
        let waiting: (() => void)[] = [];
        let laters: { run: () => void; ms: number }[] = [];
        let clock = 1_797_811_200_000;
        const someoneHere = new SomeoneHere();
        someoneHere.own(true);
        const browsers = new BrowserPushes({
          records,
          allowed: () => true,
          now: () => clock,
          later: (run, ms) => laters.push({ run, ms }),
          onProblem: () => {},
          fetch: () => {
            if (removed) after.push(`${answer}: ${order.join(", ")}`);
            else before += 1;
            return new Promise((done, fail) =>
              waiting.push(() =>
                answer === "unreached"
                  ? fail(new TypeError("fetch failed"))
                  : done(new Response(null, { status: answer })),
              ),
            );
          },
        });
        const notifier = cardNotifiers({
          notifications: { supported: () => false, focused: () => false, show: () => {} },
          someoneHere,
          switchedOn: () => true,
          phones: {
            pushTargets: () => [],
            forgetPush: () => {},
            letterBoxes: () => [],
            noteLetterRead: () => {},
            takeLetter: () => "ignored",
          },
          relay: "https://push.getinfinitary.com/v1/push",
          browsers,
          every: () => () => {},
        });
        const cards: Card[] = [];
        notifier.observe([]);
        const take = (list: (() => void)[]) => {
          for (const run of list) run();
          return [];
        };
        // A later try comes once its whole wait is over, so nothing but the removal stops it.
        const come = (list: { run: () => void; ms: number }[]) => {
          clock += Math.max(0, ...list.map(({ ms }) => ms));
          return take(list.map(({ run }) => run));
        };
        const events: Record<Event, () => void> = {
          card: () => {
            cards.push(card("harbour-choice"));
            notifier.observe([...cards]);
          },
          "other card": () => {
            cards.push(card("tide-table"));
            notifier.observe([...cards]);
          },
          left: () => someoneHere.own(false),
          remove: () => {
            pairing.remove(claim.browserId);
            removed = true;
          },
          answer: () => {
            waiting = take(waiting);
          },
          later: () => {
            laters = come(laters);
          },
        };
        for (const event of order) {
          events[event]();
          // Lets an answer reach the sender before the next event.
          await new Promise((done) => setImmediate(done));
        }
        // Whatever still waits after the last event comes too.
        for (let round = 0; round < 3; round += 1) {
          waiting = take(waiting);
          await new Promise((done) => setImmediate(done));
          laters = come(laters);
        }
        await browsers.settled();
        browsers.close();
        notifier.stop();
        expect(after).toEqual([]);
      }
    // A save still waiting makes the scratch folder again once cleanup has removed it.
    await pairing.saved();
    await records.written();
    records.close();
    pairing.close();
    expect(tried).toBe(ANSWERS.length * 720);
    // Cards do go while the browser is paired, so posting none after it is the removal's doing.
    expect(before).toBeGreaterThan(tried / 2);
  }, 30_000);
});
