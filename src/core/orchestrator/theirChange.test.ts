import type { HeldAccount } from "@shared/forgeAccounts";
import { pullIsTheirs } from "@shared/forgeAccounts";
import type { MergeReview } from "@shared/mergeReview";
import { describe, expect, it } from "vitest";
import type { TaskDelivery } from "../storage/taskRecords";
import {
  type AuthorRecordStanding,
  authorRecordCovers,
  type CrewReviewStanding,
  reviewSlot,
  theirChangeOf,
} from "./theirChange";

// Intent: INF-16705's approved plan, part 1, from the captain: "I want to be
// able to very easily tell this is someone else's PR, not mine, and then
// everything else should render as if it's my PR."

const HOST = "github.com";
const ELSEWHERE = "gitlab.com";
// GitHub's own numbers: the captain's sign-in, and the contributor who opened the pull request.
const MINE = "583231";
const THEIRS = "9919";

const account = (host: string, user: string | undefined, n: number): HeldAccount => ({
  key: `${host}#${n}`,
  host,
  ...(user === undefined ? {} : { user }),
  createdAt: n,
});

/** Every list of up to `size` items drawn from `items`, repeats and every order included. */
function listsOf<T>(items: readonly T[], size: number): T[][] {
  let longest: T[][] = [[]];
  const all: T[][] = [[]];
  for (let length = 1; length <= size; length += 1) {
    longest = longest.flatMap((list) => items.map((item) => [...list, item]));
    all.push(...longest);
  }
  return all;
}

describe("whether a pull request is someone else's", () => {
  // Rule: a pull request is someone else's only when its author's number is
  // known and the app holds at least one sign-in on its host, every one of
  // which names a number and none of which is the author's; handles never count.
  // Bitbucket Data Center's numbers are user names, which it matches in any
  // case, so a number in another case is still the author's.
  it("holds for every author and every list of up to three sign-ins (bounded check)", () => {
    const authors = [undefined, { id: "" }, { id: THEIRS }, { id: MINE }, { id: "Marta.Okafor" }];
    const sign = [
      account(HOST, MINE, 1),
      account(HOST, undefined, 2),
      account(HOST, THEIRS, 3),
      account(ELSEWHERE, MINE, 4),
      account(ELSEWHERE, THEIRS, 5),
      account(HOST, "", 6),
      account(HOST, "marta.okafor", 7),
    ];
    const lists = listsOf(sign, 3);
    expect(lists).toHaveLength(1 + 7 + 49 + 343);
    let theirs = 0;
    for (const author of authors)
      for (const held of lists) {
        const onHost = held.filter((entry) => entry.host === HOST);
        const unknown = onHost.some((entry) => !entry.user);
        const isAuthor = onHost.some(
          (entry) => entry.user?.toLowerCase() === author?.id.toLowerCase(),
        );
        const expected =
          author !== undefined && author.id !== "" && onHost.length > 0 && !unknown && !isAuthor;
        expect(pullIsTheirs(author, HOST, held), JSON.stringify({ author, held })).toBe(expected);
        if (expected) theirs += 1;
      }
    // Some cases are someone else's, so the check reaches the true side too.
    expect(theirs).toBeGreaterThan(0);
  });
});

describe("what fills the Review slot (bounded check)", () => {
  const crews: CrewReviewStanding[] = ["none", "covers", "earlier", "other"];
  const records: AuthorRecordStanding[] = ["none", "covers", "earlier"];
  // Rule, from the plan: the slot takes the first that holds - the crew's own
  // review covering the version (or a crew verdict that is not a pass, which
  // is never hidden); their record covering it; an earlier version, the
  // crew's before theirs; for someone else's, "none recorded". The author's
  // record never shows on the captain's own pull request.
  it("follows the order for all 48 cases", () => {
    let cases = 0;
    for (const crew of crews)
      for (const record of records)
        for (const open of [false, true])
          for (const theirs of [false, true]) {
            cases += 1;
            const slot = reviewSlot({ crew, record, open, theirs });
            const label = JSON.stringify({ crew, record, open, theirs });
            if (crew === "covers" || crew === "other") expect(slot, label).toBe("crew");
            else if (theirs && record === "covers") expect(slot, label).toBe("record");
            else if (crew === "earlier") expect(slot, label).toBe("crew-earlier");
            else if (theirs && record === "earlier") expect(slot, label).toBe("record-earlier");
            else if (open) expect(slot, label).toBe("open");
            else expect(slot, label).toBe(theirs ? "none-recorded" : "empty");
            if (!theirs)
              expect(["record", "record-earlier", "none-recorded"], label).not.toContain(slot);
          }
    expect(cases).toBe(48);
  });
});

describe("whether the author's record covers the version on offer (bounded check)", () => {
  // Three versions: B has the same files as A (same tree and change
  // reading); C changed them.
  const A = "a".repeat(40);
  const B = "b".repeat(40);
  const C = "c".repeat(40);
  const base: TaskDelivery = {
    mode: "direct-pr",
    versionTrees: { [A]: "tree-1", [B]: "tree-1", [C]: "tree-2" },
    versionReadings: { [A]: "reading-1", [B]: "reading-1", [C]: "reading-3" },
  } as TaskDelivery;
  const sameFiles = (a: string, b: string) => a === b || (a !== C && b !== C);

  // Rule: the record covers a version only when it names it or one with
  // the same files; the crew's own review, carry or change reading never
  // stretch it, and the crew's finding never shrinks it.
  it("holds for every record head, offered version and crew review", () => {
    const crewReviews: Partial<TaskDelivery>[] = [
      {},
      { reviewVerdict: "pass", reviewSha: C, reviewCarrySha: A, reviewChange: "reading-1" },
      { reviewVerdict: "findings", reviewSha: A },
      { reviewVerdict: "pass", reviewSha: B, reviewCarrySha: C, reviewChange: "reading-3" },
    ];
    for (const crew of crewReviews)
      for (const head of [A, B, C])
        for (const offered of [A, B, C])
          expect(
            authorRecordCovers({ ...base, ...crew }, { head }, offered),
            JSON.stringify({ crew, head: head[0], offered: offered[0] }),
          ).toBe(sameFiles(head, offered));
  });

  it("covers only the version it names when the task stored no trees", () => {
    for (const head of [A, B, C])
      for (const offered of [A, B, C])
        expect(authorRecordCovers(undefined, { head }, offered)).toBe(head === offered);
  });
});

describe("someone else's pull request a card is about", () => {
  const review = (patch: Partial<MergeReview>): MergeReview =>
    ({
      id: "r1",
      kind: "github",
      host: HOST,
      owner: "infinitary-labs",
      name: "infinitary",
      number: 1787,
      headSha: "c".repeat(40),
      base: "main",
      branch: "contributor/fix",
      method: "squash",
      title: "Fix the footer",
      ...patch,
    }) as MergeReview;
  const held = () => [account(HOST, MINE, 1)];

  it("is the merge review the card names, with its author and whether the record covers it", () => {
    const delivery = {
      mode: "direct-pr",
      mergeReviews: [
        review({
          author: { id: THEIRS, handle: "octo-crew" },
          authorRecord: { head: "c".repeat(40) },
        }),
      ],
    } as TaskDelivery;
    expect(theirChangeOf(delivery, "r1", held)).toMatchObject({
      author: { id: THEIRS, handle: "octo-crew" },
      record: { covers: true },
    });
    expect(theirChangeOf(delivery, "r1", held, "d".repeat(40))?.record?.covers).toBe(false);
  });

  it("is nothing for the captain's own pull request or one read before authors were kept", () => {
    const own = { mode: "direct-pr", checkTarget: review({ author: { id: MINE, handle: "me" } }) };
    expect(theirChangeOf(own as TaskDelivery, undefined, held)).toBeUndefined();
    const older = { mode: "direct-pr", checkTarget: review({}) };
    expect(theirChangeOf(older as TaskDelivery, undefined, held)).toBeUndefined();
  });
});
