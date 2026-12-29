import { type ManagedPolicy, NO_POLICY } from "@shared/managedPolicy";
import { afterEach, expect, it, vi } from "vitest";
import { windowReads } from "../plugins/reads/oneTime";
import { followPolicy, followPolicyChanges } from "./followPolicy";

afterEach(() => vi.unstubAllGlobals());

/** The policy as the home holds it after its nth change, told apart by its one source. */
const policyNo = (change: number): ManagedPolicy => ({
  sources: [
    {
      kind: "file",
      location: `/Library/Application Support/Infinitary/managed-policy.d/${change}.json`,
      state: "read",
      values: { disableBrowser: true },
      unknownKeys: [],
      unknownValues: [],
    },
  ],
  effective: { ...NO_POLICY, disableBrowser: true },
});

/** What happens between the home and the window: a change told or missed, a return, and what becomes of a read out. */
const EVENTS = [
  "pushed change",
  "missed change",
  "link back",
  "oldest read answers",
  "newest read answers",
  "oldest read fails",
] as const;
type Event = (typeof EVENTS)[number];

function* sequences(length: number): Generator<Event[]> {
  if (length === 0) yield [];
  else
    for (const before of sequences(length - 1))
      for (const event of EVENTS) yield [...before, event];
}

const LONGEST = 5;
/** 6 events, every sequence of up to 5 of them. */
const CASES = 9_331;

/** Lets an answer reach the follower, a few promise turns away. */
const settle = async () => {
  for (let turn = 0; turn < 4; turn += 1) await Promise.resolve();
};

/** A home whose policy each event moves or tells of, and the window's reads still out there. */
function fakeHome() {
  let change = 0;
  let push: (policy: ManagedPolicy) => void = () => {};
  type Out = { change: number; answer: (policy: ManagedPolicy) => void; fail: () => void };
  const out: Out[] = [];
  vi.stubGlobal("window", {
    infinitary: {
      policy: {
        get: () =>
          new Promise<ManagedPolicy>((answer, fail) =>
            out.push({ change, answer, fail: () => fail(new Error("out of reach")) }),
          ),
        onChange: (listener: typeof push) => {
          push = listener;
          return () => {};
        },
      },
    },
  });
  const answer = (read: Out | undefined) => read?.answer(policyNo(read.change));
  return {
    change: () => change,
    async play(event: Event) {
      if (event === "pushed change") push(policyNo(++change));
      else if (event === "missed change") change += 1;
      else if (event === "link back") void windowReads.welcome(true);
      else if (event === "oldest read fails") out.shift()?.fail();
      else answer(event === "oldest read answers" ? out.shift() : out.pop());
      await settle();
    },
    /** The link comes back for good: its read answers, then every older one still out. */
    async settleDown() {
      void windowReads.welcome(true);
      answer(out.pop());
      await settle();
      for (const read of out) answer(read);
      await settle();
    },
  };
}

// INF-17793; docs/connection.md, "Pacing and liveness", and docs/view.md, "A drop".
it("never goes back to an older policy, and holds the newest once a return's read answers", async () => {
  let cases = 0;
  for (let length = 0; length <= LONGEST; length += 1)
    for (const events of sequences(length)) {
      cases += 1;
      const home = fakeHome();
      const heard: number[] = [];
      let unread = 0;
      const stop = followPolicy(
        (policy) => heard.push(Number(/(\d+)\.json$/.exec(policy.sources[0]?.location ?? "")?.[1])),
        () => {
          unread += 1;
          expect(heard, events.join(", ")).toEqual([]);
        },
      );
      for (const event of events) await home.play(event);
      await home.settleDown();
      stop();
      expect(heard, events.join(", ")).toEqual([...heard].sort((one, next) => one - next));
      expect(heard.at(-1), events.join(", ")).toBe(home.change());
      expect(unread, events.join(", ")).toBeLessThanOrEqual(
        events.filter((event) => event === "oldest read fails").length,
      );
    }
  expect(cases).toBe(CASES);
});

// INF-17793; docs/managed-policy.md, "In Settings": a second read for the policy a row was drawn
// with would replace what a press answered meanwhile.
it("reads a row again for every change, pushed or missed, and never for the policy it was drawn with", async () => {
  let cases = 0;
  for (let length = 0; length <= LONGEST; length += 1)
    for (const events of sequences(length)) {
      cases += 1;
      const home = fakeHome();
      // The row's own read, asked as it is drawn, finds the policy as the home holds it then.
      let shown = home.change();
      let again = 0;
      const stop = followPolicyChanges(() => {
        again += 1;
        shown = home.change();
      });
      let changedOrBack = false;
      for (const event of events) {
        changedOrBack ||= event === "pushed change" || event === "link back";
        await home.play(event);
        if (event === "pushed change") expect(shown, events.join(", ")).toBe(home.change());
        if (!changedOrBack) expect(again, events.join(", ")).toBe(0);
      }
      await home.settleDown();
      stop();
      expect(shown, events.join(", ")).toBe(home.change());
    }
  expect(cases).toBe(CASES);
});
