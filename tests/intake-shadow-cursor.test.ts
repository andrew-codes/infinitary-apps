/**
 * Which items the intake shadow's next list reads after runs whose batches may fail
 * (docs/outside-intake.md, "On GitHub"). The intent is INF-17916: on 2026-12-25 two runs
 * each had 1 of 25 batches fail, and the runs after them read the same 500 items again.
 */

import { describe, expect, it } from "vitest";
import { owedItems } from "../scripts/intake/owed-items.mjs";
import {
  type Cursor,
  dropAlreadyRead,
  nextCursor,
  sinceFrom,
} from "../scripts/intake/shadow/cursor.mjs";
import type { GitHubReader } from "../scripts/intake/shadow/github.mjs";
import { batchShare, capBatches, readListMetadata } from "../scripts/intake/shadow/list.mjs";

// Midnight in Los Angeles is 08:00 UTC. A day's first run starts 5 minutes after it.
const FIRST = Date.parse("2026-12-24T08:05:00Z");
const MINUTE = 60_000;
const DAY = 86_400_000;
const iso = (ms: number) => new Date(ms).toISOString();

const outside = { user: { login: "octo-reporter", type: "User" }, author_association: "NONE" };
const HEAD = "4f5f94de30f6040c5ed4ba9c7c17610825b3fd57";
/** An issue with no comment, one with an outside comment, and a pull request pushed yesterday. */
const ITEMS = [
  { number: 412, created_at: iso(FIRST - 2 * DAY) },
  { number: 413, created_at: iso(FIRST - 2 * DAY + MINUTE) },
  { number: 414, created_at: iso(FIRST - 3 * DAY), pull_request: { url: "pulls/414" } },
];
type Comment = { number: number; at: number };
const EARLIER: Comment[] = [{ number: 413, at: FIRST - DAY / 2 }];
// The day's first list looks back a day for pushes and sees this one; a list 30 minutes later does not.
const PUSHED = FIRST - DAY + 10 * MINUTE;

/** GitHub's answers to the list's reads, each cut at the time the read asks from. */
const github = (comments: Comment[]) =>
  ({
    readAll: async (path: string) => {
      const url = new URL(path.replace("{repo}", "repo"), "https://api.github.com");
      if (url.pathname.endsWith("/issues"))
        return ITEMS.map((item) => ({
          ...item,
          ...outside,
          labels: ["needs triage"],
          comments: comments.filter((c) => c.number === item.number).length,
        }));
      if (url.pathname.endsWith("/issues/comments"))
        return comments
          .filter((c) => c.at >= Date.parse(url.searchParams.get("since")!))
          .map((c) => ({ ...outside, issue_url: `issues/${c.number}`, created_at: iso(c.at) }));
      if (url.pathname.endsWith("/pulls")) return [{ number: 414, head: { sha: HEAD } }];
      const from = Date.parse(url.searchParams.get("created")!.slice(2));
      return PUSHED >= from ? [{ head_sha: HEAD, created_at: iso(PUSHED) }] : [];
    },
    read: async () => [],
  }) as unknown as GitHubReader;

/** What the rule says of an item at its newest outside act: whether it was read, or how often not. */
type Known = Record<number, { read: boolean; failed: number }>;
const unknown = (): Known =>
  Object.fromEntries(ITEMS.map((item) => [item.number, { read: false, failed: 0 }]));

/**
 * The expected list comes from the rule alone, kept beside the runs in `Known`, never from the
 * cursor.
 */
describe("Rule: on one Pacific day an item is read again only after a new outside act, or once more after its batch did not finish, and no other item is left out", () => {
  it.each([0, 1, 2])(
    "holds for 3 one-item batches over every order of 4 runs, %i of them before midnight, any set of batches failing, room for one batch or all, and a comment on either of two items or none during a run",
    async (before) => {
      const RUNS = 4;
      const broken: string[] = [];
      let cases = 0;

      const step = async (
        run: number,
        state: { cursor: Cursor | null; comments: Comment[]; known: Known },
        path: string,
      ) => {
        if (run === RUNS) return;
        const now = FIRST + (run - before) * 30 * MINUTE;
        const known = run === before ? unknown() : state.known;
        const since = sinceFrom(state.cursor, now);
        const saved = await readListMetadata(github(state.comments), { since, now });
        const listing = dropAlreadyRead(owedItems({ ...saved, since }), state.cursor, {
          now,
          batchSize: 1,
        });
        const due = ITEMS.map((item) => item.number).filter(
          (n) => !known[n]!.read && known[n]!.failed < 2,
        );
        const listed = listing.batches.flat().sort();
        cases++;
        if (`${listed}` !== `${due}`) broken.push(`${path}: listed ${listed}, due ${due}`);

        // Room for one batch of one item, or for the whole day.
        for (const room of [batchShare(1), 60]) {
          const day = now < FIRST - 5 * MINUTE ? "2026-12-23" : "2026-12-24";
          const capped = capBatches(listing.batches, { ledger: { day, batches: 60 - room }, now });
          const started = capped.start.flat();
          // With one batch or none to start, both rooms start the same.
          if (room === 60 && listing.batches.length < 2) continue;
          for (let mask = 0; mask < 2 ** started.length; mask++) {
            const finished = started.filter((_, i) => !(mask & (1 << i)));
            const cursor = nextCursor(state.cursor, {
              now,
              listedMetadata: true,
              waiting: capped.waiting,
              started,
              acts: listing.acts,
              finished,
            });
            const after = structuredClone(known);
            for (const n of started)
              if (finished.includes(n)) after[n]!.read = true;
              else after[n]!.failed++;
            for (const commented of [null, 412, 414]) {
              const next = { cursor, comments: state.comments, known: after };
              if (commented) {
                // While the run's agents work, after its list read GitHub.
                next.comments = [...state.comments, { number: commented, at: now + MINUTE }];
                next.known = { ...after, [commented]: { read: false, failed: 0 } };
              }
              const at = `${path} [started ${started}, read ${finished}, comment ${commented}]`;
              await step(run + 1, next, at);
            }
          }
        }
      };
      await step(0, { cursor: null, comments: EARLIER, known: unknown() }, "");
      expect(broken.slice(0, 5)).toEqual([]);
      expect(cases).toBeGreaterThan(6_000);
    },
  );
});
