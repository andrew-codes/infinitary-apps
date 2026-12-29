import { describe, expect, it } from "vitest";
import { type Route, stub } from "../../../../../tests/helpers/githubForgeStub";

// Intent: the approved plan's piece 5, "the merge call goes through GitHub's
// background merge (merge-async, merge_action default)", so a branch with a
// merge queue takes the pull request. The answers are the shapes GitHub
// documents for the call and for reading its result.
const MERGE_ASYNC = "/repos/octo/meter/pulls/23/merge-async";
const merging = { number: 23, url: null, branch: "b", headSha: "feedbeef", title: "fix: meter" };
/** GitHub accepts the merge to run in the background, then answers `result` when its id is read. */
const background = (result: () => unknown, uuid = "0b9f7d3a-52c1-4e8b-9a6d-1f4c2e7b8a90") => ({
  [`PUT ${MERGE_ASYNC}`]: () => ({
    status: 202,
    json: {
      status: "pending",
      details: {
        uuid,
        merge_method: "squash",
        merge_action: "default",
        expected_head_sha: "feedbeef",
        bypass_rules: false,
      },
    },
  }),
  [`GET ${MERGE_ASYNC}/${uuid}`]: () => ({ json: result() }),
});

/** GitHub's answer to an API version it does not support, as github.com sends it. */
const VERSION_REFUSAL = {
  message: "Bad Request",
  errors:
    'The version you specified in the "X-GitHub-API-Version" request header, "2026-03-10", is not a supported version. The following versions are currently supported: "2022-11-28".',
  documentation_url: "https://docs.github.com/rest",
  status: "400",
};

describe("a merge on GitHub", () => {
  it("sends a merge as GitHub's background merge with its own choice of action, and answers the commit it made", async () => {
    const sleeps: number[] = [];
    const { forge, seen } = await stub(
      background(() => ({
        status: "merged",
        details: { message: "Pull request merged", sha: "squash01" },
      })),
      sleeps,
    );
    await expect(forge.putIn(merging, "feedbeef", "squash")).resolves.toEqual({ sha: "squash01" });
    expect(seen.map((request) => `${request.method} ${request.url}`)).toEqual([
      `PUT ${MERGE_ASYNC}`,
      `GET ${MERGE_ASYNC}/0b9f7d3a-52c1-4e8b-9a6d-1f4c2e7b8a90`,
    ]);
    // No action is named: GitHub's default merges directly where the branch has no merge queue.
    expect(seen[0]?.body).toEqual({
      sha: "feedbeef",
      merge_method: "squash",
      commit_title: "fix: meter",
      commit_message: "",
    });
    expect(seen[0]?.headers["x-github-api-version"]).toBe("2026-03-10");
    expect(sleeps).toHaveLength(1);
  });

  it("answers a pull request the branch's merge queue took as queued, never as merged", async () => {
    const { forge } = await stub(
      background(() => ({
        status: "enqueued",
        details: { message: "Pull request added to the merge queue" },
      })),
      [],
    );
    await expect(forge.putIn(merging, "feedbeef", "squash")).resolves.toEqual({ queued: true });
  });

  // GitHub's own answer, read on a real branch with a merge queue, to the
  // request above: the queue merges its own way and writes its own words.
  const QUEUE_REFUSAL = "Custom merge params are not supported when merging via a merge queue";
  /** A branch with a merge queue: the request naming a merge method fails with `QUEUE_REFUSAL`, and the version alone gets `result`. */
  const queueBranch = (result: () => unknown): Record<string, Route> => {
    const id = (seen: { body: unknown }) =>
      (seen.body as { merge_method?: string }).merge_method ? "named" : "alone";
    return {
      [`PUT ${MERGE_ASYNC}`]: (seen) => ({
        status: 202,
        json: { status: "pending", details: { uuid: id(seen) } },
      }),
      [`GET ${MERGE_ASYNC}/named`]: () => ({
        json: { status: "failed", details: { message: QUEUE_REFUSAL } },
      }),
      [`GET ${MERGE_ASYNC}/alone`]: () => ({ json: result() }),
    };
  };

  it("sends the version alone to the merge queue once GitHub refuses the merge method and commit words there", async () => {
    const { forge, seen } = await stub(
      queueBranch(() => ({
        status: "enqueued",
        details: { message: "Pull request added to the merge queue" },
      })),
      [],
    );
    await expect(forge.putIn(merging, "feedbeef", "squash")).resolves.toEqual({ queued: true });
    const sent = seen.filter((request) => request.method === "PUT");
    expect(sent.map((request) => request.body)).toEqual([
      { sha: "feedbeef", merge_method: "squash", commit_title: "fix: meter", commit_message: "" },
      // The queue by name: this request can enter the queue or be refused, never merge another way.
      { sha: "feedbeef", merge_action: "merge_queue" },
    ]);
    expect(sent[1]?.headers["x-github-api-version"]).toBe("2026-03-10");
  });

  it("refuses with the merge queue's own words when it does not take the version either, and asks no third time", async () => {
    const said = "Head branch was modified. Review and try the merge again.";
    const { forge, seen } = await stub(
      queueBranch(() => ({ status: "failed", details: { message: said } })),
      [],
    );
    await expect(forge.putIn(merging, "feedbeef", "squash")).rejects.toMatchObject({
      failure: "refused",
      message: `GitHub did not merge #23: ${said}`,
    });
    expect(seen.filter((request) => request.method === "PUT")).toHaveLength(2);
  });

  it("answers a pull request already in the merge queue as queued, with nothing to read after", async () => {
    const { forge, seen } = await stub({
      [`PUT ${MERGE_ASYNC}`]: () => ({ json: { status: "enqueued", details: {} } }),
    });
    await expect(forge.putIn(merging, "feedbeef", "squash")).resolves.toEqual({ queued: true });
    expect(seen).toHaveLength(1);
  });

  it("refuses with GitHub's own words when the background merge failed, and types a moved main branch", async () => {
    // The captain's ask: retry on its own right away when GitHub says main
    // moved, and need a crewmate only for a conflict.
    let said = "Head branch was modified. Review and try the merge again.";
    const { forge } = await stub(
      background(() => ({ status: "failed", details: { message: said } })),
      [],
    );
    await expect(forge.putIn(merging, "feedbeef", "squash")).rejects.toMatchObject({
      name: "ForgeError",
      failure: "refused",
      message: `GitHub did not merge #23: ${said}`,
    });
    said = "Base branch was modified. Review and try the merge again.";
    await expect(forge.putIn(merging, "feedbeef", "squash")).rejects.toMatchObject({
      name: "ForgeBaseMoved",
      failure: "refused",
      message: `GitHub did not merge #23: ${said}`,
    });
  });

  it("calls a merge still running when its reads end unknown, and one GitHub is still running the same", async () => {
    const sleeps: number[] = [];
    const routes: Record<string, Route> = background(
      () => ({ status: "pending", details: { uuid: "still" } }),
      "still",
    );
    const { forge, seen } = await stub(routes, sleeps);
    // A merge GitHub took is unconfirmed, which a batch never sends again (outside issue #1941),
    // and keeps GitHub's id for it, so a later read asks GitHub how it ended.
    await expect(forge.putIn(merging, "feedbeef", "squash")).resolves.toMatchObject({
      unconfirmed: {
        message: "GitHub had not finished merging #23 when the app stopped reading",
        mergeTask: "23/still",
      },
    });
    expect(seen.filter((request) => request.method === "PUT")).toHaveLength(1);
    expect(seen.filter((request) => request.method === "GET")).toHaveLength(sleeps.length);
    expect(sleeps.length).toBeGreaterThan(1);
    // GitHub's answer to a second request while the first still runs.
    routes[`PUT ${MERGE_ASYNC}`] = () => ({
      status: 409,
      json: { message: "A merge request is already pending for this pull request" },
    });
    await expect(forge.putIn(merging, "feedbeef", "squash")).rejects.toMatchObject({
      name: "ForgeError",
      failure: "transient",
    });
    // A version that moved is GitHub's verdict, never a merge still running.
    routes[`PUT ${MERGE_ASYNC}`] = () => ({
      status: 409,
      json: { message: "Head branch was modified. Review and try the merge again." },
    });
    await expect(forge.putIn(merging, "feedbeef", "squash")).rejects.toMatchObject({
      failure: "refused",
    });
  });

  it("calls a merge GitHub took unconfirmed when reading its result fails, sending it once", async () => {
    // Outside issue #1941: GitHub took the background merge (202) and every read of its result
    // answered its 502, which the batch read as a passing failure and sent the merge again at
    // each pass. The merge it took may still land, so it is unconfirmed and never sent again.
    const sleeps: number[] = [];
    const uuid = "0b9f7d3a-52c1-4e8b-9a6d-1f4c2e7b8a90";
    const { forge, seen } = await stub(
      {
        ...background(() => null, uuid),
        [`GET ${MERGE_ASYNC}/${uuid}`]: () => ({ status: 502, json: { message: "Server Error" } }),
      },
      sleeps,
    );
    await expect(forge.putIn(merging, "feedbeef", "squash")).resolves.toMatchObject({
      unconfirmed: {
        message: `GitHub took the merge and its result could not be read: GitHub answered 502 to GET ${MERGE_ASYNC}/${uuid}: Server Error`,
        mergeTask: `23/${uuid}`,
      },
    });
    expect(seen.filter((request) => request.method === "PUT")).toHaveLength(1);
  });

  it("reads how a merge GitHub took and did not confirm ended by the id it kept, saying only GitHub's failed result", async () => {
    // Intent: outside issue #1941's follow-up. A merge GitHub took whose result could not be read
    // waited until its pull request read merged or closed, even when GitHub's own result already
    // said it failed.
    const uuid = "0b9f7d3a-52c1-4e8b-9a6d-1f4c2e7b8a90";
    let result: { status?: number; json: unknown } = { json: { status: "pending" } };
    const { forge, seen } = await stub({ [`GET ${MERGE_ASYNC}/${uuid}`]: () => result }, []);
    const task = `23/${uuid}`;
    await expect(forge.mergeTaskFailed(23, task)).resolves.toBeUndefined();
    result = { json: { status: "merged", details: { sha: "squash01" } } };
    await expect(forge.mergeTaskFailed(23, task)).resolves.toBeUndefined();
    result = { json: { status: "enqueued", details: { message: "Added to the merge queue" } } };
    await expect(forge.mergeTaskFailed(23, task)).resolves.toBeUndefined();
    // GitHub's own failed result, worded as the merge says it when it reads the result in time.
    result = { json: { status: "failed", details: { message: "Merge conflict" } } };
    await expect(forge.mergeTaskFailed(23, task)).resolves.toBe(
      "GitHub did not merge #23: Merge conflict",
    );
    result = { json: { status: "failed", details: {} } };
    await expect(forge.mergeTaskFailed(23, task)).resolves.toBe("GitHub did not merge #23");
    expect(seen.every((request) => request.headers["x-github-api-version"] === "2026-03-10")).toBe(
      true,
    );
    // GitHub keeps a result 24 hours after its last update and then answers 404 for its id, so
    // the id says nothing more; a read GitHub fails is no answer at all.
    result = { status: 404, json: { message: "Not Found" } };
    await expect(forge.mergeTaskFailed(23, task)).resolves.toBeNull();
    result = { status: 502, json: { message: "Server Error" } };
    await expect(forge.mergeTaskFailed(23, task)).rejects.toMatchObject({ failure: "transient" });
    // A reference kept for another pull request, or none GitHub gave, is never asked about.
    const asked = seen.length;
    await expect(forge.mergeTaskFailed(24, task)).resolves.toBeUndefined();
    await expect(forge.mergeTaskFailed(23, uuid)).resolves.toBeUndefined();
    expect(seen).toHaveLength(asked);
  });

  it("merges directly on a GitHub that does not know the background merge, and takes that merge only when GitHub says it merged", async () => {
    // An Enterprise Server before the call answers 404 to it: nothing was
    // sent on, so the direct merge it has always had is asked instead.
    let answer: { status?: number; json: unknown } = { json: { merged: true, sha: "squash01" } };
    const { forge, seen } = await stub({
      "PUT /repos/octo/meter/pulls/23/merge": () => answer,
    });
    await expect(forge.putIn(merging, "feedbeef", "squash")).resolves.toEqual({ sha: "squash01" });
    expect(seen.map((request) => `${request.method} ${request.url}`)).toEqual([
      `PUT ${MERGE_ASYNC}`,
      "PUT /repos/octo/meter/pulls/23/merge",
    ]);
    expect(seen[1]?.body).toEqual(seen[0]?.body);
    // An Enterprise Server that knows only the older API version refuses the
    // background merge's version with GitHub's own 400 (this body is
    // github.com's answer to a version it does not support): nothing was sent
    // on, so it gets the direct squash merge too.
    const { forge: older, seen: olderSeen } = await stub({
      [`PUT ${MERGE_ASYNC}`]: () => ({ status: 400, json: VERSION_REFUSAL }),
      "PUT /repos/octo/meter/pulls/23/merge": () => ({ json: { merged: true, sha: "squash02" } }),
    });
    await expect(older.putIn(merging, "feedbeef", "squash")).resolves.toEqual({ sha: "squash02" });
    expect(olderSeen.map((request) => `${request.method} ${request.url}`)).toEqual([
      `PUT ${MERGE_ASYNC}`,
      "PUT /repos/octo/meter/pulls/23/merge",
    ]);
    expect(olderSeen[1]?.body).toMatchObject({ merge_method: "squash" });
    answer = { json: { merged: false, message: "Base branch was modified" } };
    await expect(forge.putIn(merging, "feedbeef", "squash")).rejects.toMatchObject({
      failure: "refused",
      message: "GitHub did not confirm the merge of #23: Base branch was modified",
    });
    const refusal = "Base branch was modified. Review and try the merge again.";
    answer = { status: 405, json: { message: refusal } };
    await expect(forge.putIn(merging, "feedbeef", "squash")).rejects.toMatchObject({
      name: "ForgeBaseMoved",
      failure: "refused",
      message: `GitHub answered 405 to PUT /repos/octo/meter/pulls/23/merge: ${refusal}`,
    });
    answer = { status: 405, json: { message: "Pull Request has merge conflicts" } };
    await expect(forge.putIn(merging, "feedbeef", "squash")).rejects.toMatchObject({
      name: "ForgeError",
      failure: "refused",
    });
  });

  it("refuses a merge whose way was not read from the project, with nothing sent", async () => {
    // Intent: a merge card's click sent a squash the project did not allow;
    // no caller may send a merge it did not read from the project's settings.
    const { forge, seen } = await stub({});
    await expect(forge.putIn(merging, "feedbeef", undefined)).rejects.toMatchObject({
      failure: "refused",
      beforeSend: true,
    });
    expect(seen).toEqual([]);
  });

  it("says GitHub's reason when it refuses a request with only Bad Request as its message", async () => {
    // A merge past the rules has no older call to fall back to, so GitHub's
    // version refusal is the answer, with the reason it gave beside it.
    const { forge } = await stub({
      [`PUT ${MERGE_ASYNC}`]: () => ({ status: 400, json: VERSION_REFUSAL }),
    });
    await expect(forge.putInSkippingRules(merging, "feedbeef")).rejects.toMatchObject({
      failure: "refused",
      message: `GitHub answered 400 to PUT ${MERGE_ASYNC}: Bad Request: ${VERSION_REFUSAL.errors}`,
    });
  });

  it("reads whether GitHub's merge queue holds a pull request, and never guesses from an answer that does not say", async () => {
    let answer: unknown = { data: { repository: { pullRequest: { isInMergeQueue: true } } } };
    const { forge, seen } = await stub({ "POST /graphql": () => ({ json: answer }) });
    expect(await forge.inHostQueue(23)).toBe(true);
    expect(seen[0]?.body).toMatchObject({
      variables: { owner: "octo", name: "meter", number: 23 },
    });
    answer = { data: { repository: { pullRequest: { isInMergeQueue: false } } } };
    expect(await forge.inHostQueue(23)).toBe(false);
    answer = { data: { repository: { pullRequest: null } }, errors: [{ type: "NOT_FOUND" }] };
    await expect(forge.inHostQueue(23)).rejects.toMatchObject({ failure: "transient" });
  });
});

// Intent: INF-15112, a rebase merge the app makes counts every commit it
// landed for project files (docs/project-files.md, "Which text runs"). GitHub
// answers a rebase merge with its last commit alone, so the answer names
// where the branch stood before it, from GitHub's own record of that merge in
// the repository's activity. The entries are GitHub's documented shape, with
// the commits of a rebase merge read from a real repository's activity.
describe("a rebase merge on GitHub", () => {
  const ACTIVITY = "/repos/octo/meter/activity";
  const BEFORE = "08be4faf03b8bf7de1543040cedd54c835ba8981";
  const AFTER = "61b9dfb6a0cc74f95f8703aeedd3c13c703bf676";
  const entry = (
    activity_type: string,
    before: string,
    after: string,
    ref = "refs/heads/main",
  ) => ({
    id: 4_102_000_000,
    node_id: "RA_kwDOVtqkBc8AAAAA9IeY0A",
    before,
    after,
    ref,
    timestamp: "2026-12-18T08:32:17Z",
    activity_type,
    actor: null,
  });
  /** The kinds of entry a listing holds around the merge, each a shape GitHub records. */
  const ENTRIES = {
    // This merge: main moved from BEFORE to AFTER.
    own: entry("pr_merge", BEFORE, AFTER),
    // The same commit reaching main through a merge queue, which can carry other pull requests' commits.
    queued: entry("merge_queue_merge", "c61f81d4b7c0aa9fdf01869be48b011ee4e68dbb", AFTER),
    // Someone pushing main's new commit to another branch.
    pushed: entry("push", "276219e9da561332ccb97f811b07bfca5e9b1903", AFTER, "refs/heads/release"),
    // The next pull request merged on top of this one, from AFTER.
    next: entry("pr_merge", AFTER, "31016ebd7832618f0a64ac1bebea5adfa9cc3918"),
  };
  type Kind = keyof typeof ENTRIES;
  const merged = () => ({
    [`PUT ${MERGE_ASYNC}`]: () => ({
      json: { status: "merged", details: { message: "Pull request merged", sha: AFTER } },
    }),
  });

  it.each([
    { how: "GitHub's background merge", direct: false },
    { how: "the direct merge of a GitHub without it", direct: true },
  ])(
    "names where main stood before it, from the merge's own activity entry, after $how",
    async ({ direct }) => {
      const sleeps: number[] = [];
      const { forge, seen } = await stub(
        {
          ...(direct
            ? {
                "PUT /repos/octo/meter/pulls/23/merge": () => ({
                  json: { merged: true, sha: AFTER },
                }),
              }
            : merged()),
          [`GET ${ACTIVITY}`]: () => ({ json: [ENTRIES.next, ENTRIES.own] }),
        },
        sleeps,
      );

      await expect(forge.putIn(merging, "feedbeef", "rebase")).resolves.toEqual({
        sha: AFTER,
        from: BEFORE,
      });
      expect(seen.map((request) => `${request.method} ${request.url}`)).toEqual([
        `PUT ${MERGE_ASYNC}`,
        ...(direct ? ["PUT /repos/octo/meter/pulls/23/merge"] : []),
        `GET ${ACTIVITY}?activity_type=pr_merge`,
      ]);
      expect(seen[0]?.body).toEqual({ sha: "feedbeef", merge_method: "rebase" });
      expect(sleeps).toEqual([]);
    },
  );

  // Bounded check: every listing of up to three entries drawn from ENTRIES,
  // in every order, and every way the read can fail.
  it("names a start only from the pull request merge entry whose new commit is the merge's, over every listing of up to three entries", async () => {
    const kinds = Object.keys(ENTRIES) as Kind[];
    const listings: Kind[][] = [[]];
    for (let length = 1; length <= 3; length++)
      for (const listing of listings.filter((one) => one.length === length - 1))
        for (const kind of kinds) listings.push([...listing, kind]);
    expect(listings).toHaveLength(1 + 4 + 16 + 64);
    let answer: { status?: number; json: unknown } = { json: [] };
    const { forge } = await stub({ ...merged(), [`GET ${ACTIVITY}`]: () => answer }, []);
    const wrong: string[] = [];
    const cases = [
      ...listings.map((listing) => ({
        name: listing.join(", ") || "nothing",
        answer: { json: listing.map((kind) => ENTRIES[kind]) },
        from: listing.includes("own") ? BEFORE : undefined,
      })),
      ...[404, 403, 500].map((status) => ({
        name: `${status}`,
        answer: { status, json: { message: "Not Found" } },
        from: undefined,
      })),
      { name: "no list", answer: { json: { message: "Moved" } }, from: undefined },
      {
        name: "own entry naming no commit before it",
        answer: { json: [{ ...ENTRIES.own, before: "" }] },
        from: undefined,
      },
    ];
    for (const one of cases) {
      answer = one.answer;
      const got = await forge.putIn(merging, "feedbeef", "rebase");
      const expected = { sha: AFTER, ...(one.from ? { from: one.from } : {}) };
      if (JSON.stringify(got) !== JSON.stringify(expected))
        wrong.push(`${one.name}: ${JSON.stringify(got)}, not ${JSON.stringify(expected)}`);
    }
    expect(wrong).toEqual([]);
    expect(cases).toHaveLength(85 + 5);
  });

  it("reads the activity again while GitHub has not listed the merge, and names no start once those reads end", async () => {
    const listed: unknown[][] = [[ENTRIES.next], [ENTRIES.own, ENTRIES.next]];
    const sleeps: number[] = [];
    const { forge, seen } = await stub(
      { ...merged(), [`GET ${ACTIVITY}`]: () => ({ json: listed.shift() ?? [] }) },
      sleeps,
    );
    await expect(forge.putIn(merging, "feedbeef", "rebase")).resolves.toEqual({
      sha: AFTER,
      from: BEFORE,
    });
    expect(seen.filter((request) => request.method === "GET")).toHaveLength(2);
    expect(sleeps).toEqual([250]);

    seen.length = 0;
    sleeps.length = 0;
    await expect(forge.putIn(merging, "feedbeef", "rebase")).resolves.toEqual({ sha: AFTER });
    expect(seen.filter((request) => request.method === "GET")).toHaveLength(4);
    expect(sleeps).toEqual([250, 500, 1000]);
  });

  it("reads once and still answers the merge when the activity cannot be read", async () => {
    // A GitHub Enterprise Server without the listing answers 404.
    const { forge, seen } = await stub(
      { ...merged(), [`GET ${ACTIVITY}`]: () => ({ status: 404, json: { message: "Not Found" } }) },
      [],
    );
    await expect(forge.putIn(merging, "feedbeef", "rebase")).resolves.toEqual({ sha: AFTER });
    expect(seen.filter((request) => request.method === "GET")).toHaveLength(1);
  });

  it.each(["squash", "merge"] as const)(
    "reads no activity after a %s, which lands its commits under the one GitHub names",
    async (way) => {
      const { forge, seen } = await stub(merged(), []);
      await expect(forge.putIn(merging, "feedbeef", way)).resolves.toEqual({ sha: AFTER });
      expect(seen.map((request) => request.method)).toEqual(["PUT"]);
    },
  );
});
