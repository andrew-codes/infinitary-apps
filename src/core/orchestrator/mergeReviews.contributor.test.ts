import type { MergeWay } from "@shared/batches";
import type { ChangePresentationDraft } from "@shared/changePresentation";
import { DEFAULT_CONTRIBUTOR_DISCLOSURE } from "@shared/contributorDisclosure";
import { RISK_DIMENSIONS, type RiskDeclaration } from "@shared/risk";
import { describe, expect, it, vi } from "vitest";
import { stub } from "../../../tests/helpers/githubForgeStub";
import {
  HEAD,
  MERGED,
  onGitHub,
  openPull,
  publishedForkStory,
} from "../../../tests/helpers/mergeReviewsHarness";
import { seedDelivery } from "../../../tests/helpers/taskDelivery";
import { type ForgeApi, type ForgeChange, forkStoryForge, parseApiRequest } from "../forge";
import { stageChangePresentation } from "../pi/changePresentation";
import { captainMergeCommits } from "../projectFiles/captainMerges";
import type { MergeGuard } from "./changeMerge";

// Accepted contributor plan, piece A: a crewmate names a fork and the
// captain's click merges only that source at that version. The in-memory
// host readings are the remote fixture; real task storage owns the consent.
describe("reviewed contributor changes", () => {
  // The saved-story click defect exposed by the accepted contributor plan:
  // its ordinary merge must use the real published comment and crew title,
  // even when the fork's branch collides with the task's own branch.
  // Real task/presentation owners prepare, publish and verify the story;
  // only the existing forge's remote readings and writes are stand-ins.
  it.each(["direct-pr", "direct-pr-with-contribution-hook", "queue-pr"] as const)(
    "the ordinary saved-story merge uses the selected fork's comment for %s",
    async (delivery) => {
      const contribution =
        delivery === "direct-pr-with-contribution-hook"
          ? vi.fn(async () => "The task's own contribution would need setup")
          : undefined;
      const at = await onGitHub(
        delivery.startsWith("direct-pr") ? undefined : { delivery_ask: "queue-pr" },
        contribution,
      );
      at.host.pull = openPull({ title: "Fix typo", headRepo: "contributor/y", headRepoId: 912 });
      const review = await at.prepare();
      const comments: { id: number; body: string }[] = [];
      const writes: string[] = [];
      const api: ForgeApi = {
        place: "GitHub",
        defaultPerPage: 100,
        route: (method, path) => parseApiRequest(method, path, { owner: "x", name: "y" }),
        nextPath: () => null,
        call: async (method, path, body) => {
          if (method !== "GET") {
            writes.push(`${method} ${path}`);
            comments.push({ id: 41, body: JSON.parse(body ?? "{}").body });
          }
          return {
            status: 200,
            requestId: null,
            rateLimit: null,
            retryAfterSeconds: null,
            link: null,
            body: JSON.stringify(method === "GET" ? comments : comments[0]),
          };
        },
      };
      Object.assign(at.forge, {
        api,
        attachments: {
          destination: async () => ({
            host: review.host,
            projectId: 1,
            fullName: `${review.owner}/${review.name}`,
            visibility: "public",
          }),
          upload: async () => {
            throw new Error("The text-only review story has no media to upload.");
          },
        },
      });
      // Like the real host, the project branch lookup cannot find this fork.
      at.forge.change = null;
      at.readHead.mockResolvedValue(review.headSha);
      const draft: ChangePresentationDraft = {
        title: "fix: preserve the contributor's explanation",
        base: review.headSha,
        head: review.headSha,
        publishable: true,
        why: ["Contributors keep their request text."],
        whatChanged: ["The crew publishes its review in a comment."],
        before: ["The merge used the contributor's title."],
        after: ["The merge uses the crew's story title."],
        views: [],
        noPicture: "This change affects the merged commit, not an app view.",
        checked: [{ check: "Source review", result: "The selected version's checks passed." }],
        verification: [],
        risk: Object.fromEntries(
          RISK_DIMENSIONS.map((dimension) => [
            dimension,
            { level: "low", why: "This fixture preserves the contribution's text." },
          ]),
        ) as RiskDeclaration,
        requiredActions: [],
        unfinished: [],
      };
      const staged = await stageChangePresentation(draft, {
        taskId: at.task.id,
        worktree: at.paths,
        dir: at.paths,
      });
      const storyForge = forkStoryForge(at.forge, review, at.task.id, undefined);
      if (contribution) {
        // A selected fork's comment is not publication of the task's own contribution.
        expect(await at.service.publication.preparePresentation(at.task.id, staged)).toContain(
          "Prepared presentation",
        );
        const revision = at.tasks.delivery
          .changePresentation(at.task.id)
          ?.revisions.at(-1)?.revision;
        if (revision === undefined) throw new Error("The fork story was not prepared");
        expect(
          await at.service.publication.open(at.task.id, {
            title: draft.title,
            presentation: revision,
          }),
        ).toContain("Published the crew's story in a comment");
        expect(contribution).not.toHaveBeenCalled();
      } else {
        const revision = await at.presentations.prepare(at.task.id, staged, storyForge);
        await at.presentations.publish(
          at.task.id,
          revision,
          storyForge,
          review.branch,
          draft.title,
        );
      }
      const dispatched: ForgeChange[] = [];
      at.forge.putIn = async (change) => {
        dispatched.push(change);
        return undefined;
      };
      const guard: MergeGuard = {
        head: review.headSha,
        prNumber: review.number,
        unattended: false,
        beforeDispatch: () => undefined,
      };
      // A pull request the task names by its number merges as its own, whatever the project's delivery.
      expect(await at.service.merges.merge(at.task.id, guard)).toMatchObject({ ok: true });
      expect(dispatched).toHaveLength(1);
      expect(dispatched[0]).toMatchObject({
        number: review.number,
        headSha: review.headSha,
        title: draft.title,
      });
      expect(dispatched[0]?.squashMessage).toContain(draft.whatChanged[0]);
      expect(at.host.pull.title).toBe("Fix typo");
      expect(writes).toEqual([`POST /repos/x/y/issues/${review.number}/comments`]);
    },
  );
  // The captain's words: "when we reply to outside contributors, we should
  // always disclose this is made by an infinitary crewmate". A merge that
  // finds the pull request past its published story republishes the comment,
  // and that rebuilt comment still opens with the project's line.
  it.each(["ordinary", "numbered"] as const)(
    "the %s merge that republishes a moved review story keeps the project's disclosure line",
    async (route) => {
      const { at, review, comment, writes } = await publishedForkStory();
      expect(comment()).toContain(DEFAULT_CONTRIBUTOR_DISCLOSURE);
      // The contributor pushes past the published story, and the crew reviews
      // that version: the merge finds the story behind it.
      const MOVED = "c3f7e1d05b9a8f7e6d5c4b3a2918f7e6d5c4b3a2";
      at.host.pull = { ...at.host.pull, headSha: MOVED };
      at.readHead.mockResolvedValue(MOVED);
      await at.prepare();
      const reviewed = at.reviews().find((item) => item.headSha === MOVED);
      if (!reviewed) throw new Error("The moved version was not reviewed");
      at.forge.putIn = async () => undefined;
      const result =
        route === "ordinary"
          ? await at.service.merges.merge(at.task.id)
          : await at.service.reviews.mergeReview(at.task.id, reviewed.id);
      expect(result, result.text).toMatchObject({ ok: true });
      expect(writes).toEqual([
        `POST /repos/x/y/issues/${review.number}/comments`,
        "PATCH /repos/x/y/issues/comments/41",
      ]);
      expect(comment()).toContain(DEFAULT_CONTRIBUTOR_DISCLOSURE);
    },
  );
  // The captain's per-project ask: "default disclosure on, but user can
  // either turn it off or edit the disclosure line". The project's saved
  // setting decides the line open_change posts.
  it("a project's own saved line replaces the default in the posted review comment", async () => {
    const own = "_Reviewed with help from an AI crewmate._";
    const { comment } = await publishedForkStory(own);
    expect(comment()).toContain(`<!-- infinitary-story:ab12cd34:start -->\n\n${own}\n\n# `);
    expect(comment()).not.toContain(DEFAULT_CONTRIBUTOR_DISCLOSURE);
  });
  it("a project with the disclosure turned off posts its review comment with no line", async () => {
    const { comment } = await publishedForkStory("");
    expect(comment()).toContain(
      "<!-- infinitary-story:ab12cd34:start -->\n\n# fix: correct the typo",
    );
    expect(comment()).not.toContain(DEFAULT_CONTRIBUTOR_DISCLOSURE);
  });
  // Accepted naming boundary: fork merge paths add no conventional-title wording rule.
  it.each(["ordinary", "numbered"] as const)(
    "the %s fork path accepts the request's unchanged wording",
    async (route) => {
      const at = await onGitHub();
      at.host.pull = openPull({ title: "Fix typo", headRepo: "contributor/y", headRepoId: 912 });
      const review = await at.prepare();
      // A real fork host exposes an empty comments resource even when no story was published.
      const api: ForgeApi = {
        place: "GitHub",
        defaultPerPage: 100,
        route: (method, path) => parseApiRequest(method, path, { owner: "x", name: "y" }),
        nextPath: () => null,
        call: async (method) => {
          if (method !== "GET") throw new Error("No-story merging must not write a story");
          return {
            status: 200,
            requestId: null,
            rateLimit: null,
            retryAfterSeconds: null,
            link: null,
            body: "[]",
          };
        },
      };
      Object.assign(at.forge, { api });
      const sent = vi.spyOn(at.forge, "putIn");
      const result =
        route === "ordinary"
          ? await at.service.merges.merge(at.task.id)
          : await at.service.reviews.mergeReview(at.task.id, review.id);
      expect(result, result.text).toMatchObject({ ok: true });
      expect(sent).toHaveBeenCalledWith(
        expect.objectContaining({ title: review.title, headSha: review.headSha }),
        review.headSha,
        // This stand-in forge reads no allowed merges, so none is chosen for it.
        undefined,
      );
    },
  );

  it("reads checks by number and version even when a project branch has the same name", async () => {
    const at = await onGitHub();
    at.host.pull = openPull({ headRepo: "contributor/y", headRepoId: 912 });
    // A project branch with precisely the fork's name is a different PR.
    at.forge.change = {
      number: 99,
      headSha: MERGED,
      branch: at.host.pull.branch ?? "",
      url: null,
      title: at.host.pull.title,
    };
    const review = await at.prepare();
    expect(review).toMatchObject({ headRepo: "contributor/y", headRepoId: 912, headSha: HEAD });
    expect(at.tasks.get(at.task.id)?.delivery?.checkTarget?.number).toBe(review.number);
    expect(
      at.tasks
        .changesFor(at.task.id)
        .find((change) => change.handle?.number === review.number)
        ?.versions.find((version) => version.head === HEAD)?.checks?.snapshot?.headSha,
    ).toBe(HEAD);
    expect(await at.service.reviews.reviewGate(at.task.id, review.id)).toBeUndefined();
    const merged = await at.service.reviews.mergeReview(at.task.id, review.id);
    expect(merged, merged.text).toMatchObject({ ok: true, receipt: { head: HEAD } });
    // The merge names the fork's pull request at its version, never the project's #99.
    expect(at.forge.calls.filter((call) => call.startsWith("putIn"))).toEqual([
      `putIn ${review.branch} ${HEAD}`,
    ]);
  });

  it.each([
    { configured: false, previousHead: undefined, reason: "the checks failed" },
    { configured: true, previousHead: undefined, reason: "the checks failed" },
    { configured: false, previousHead: MERGED, reason: "the checks failed" },
    { configured: false, previousHead: HEAD, reason: "the checks cannot be read" },
  ])(
    "holds a reviewed fork with an unlinked run (configured: $configured, earlier request head: $previousHead)",
    async ({ configured, previousHead, reason }) => {
      const at = await onGitHub();
      const headRepo = "contributor/y";
      const branch = "main";
      const sourceHead = { ref: branch, sha: HEAD, repo: { id: 912, full_name: headRepo } };
      const requests = [
        { number: 23, state: "open", merged: false, head: sourceHead },
        ...(previousHead
          ? [
              {
                number: 22,
                state: "closed",
                merged: true,
                head: { ...sourceHead, sha: previousHead },
              },
            ]
          : []),
      ];
      at.host.pull = openPull({ branch, headRepo, headRepoId: 912 });
      const { forge: host, seen } = await stub(
        {
          [`GET /repos/x/y/commits/${HEAD}/check-runs`]: () => ({
            json: {
              check_runs: [
                {
                  name: "Build",
                  status: "completed",
                  conclusion: "failure",
                  app: { slug: "github-actions" },
                  check_suite: { id: 42 },
                },
              ],
            },
          }),
          [`GET /repos/x/y/commits/${HEAD}/status`]: () => ({
            json: { statuses: [{ context: "Contributor agreement", state: "success" }] },
          }),
          "GET /repos/x/y/actions/runs": () => ({
            json: {
              total_count: 1,
              workflow_runs: [
                {
                  id: 8,
                  workflow_id: 7,
                  check_suite_id: 42,
                  event: "pull_request",
                  run_number: 1,
                  status: "completed",
                  head_branch: branch,
                  head_repository: { id: 912, full_name: headRepo },
                  pull_requests: [],
                },
              ],
            },
          }),
          "GET /repos/x/y/pulls": (call) => ({
            json:
              new URL(call.url, "https://api.github.com").searchParams.get("head") ===
              `contributor:${branch}`
                ? requests
                : [],
          }),
        },
        undefined,
        {
          owner: "x",
          name: "y",
          ...(configured ? { source: { id: 34, fullName: "maintainer/y" } } : {}),
        },
      );
      vi.spyOn(at.forge, "checks").mockImplementation(host.checks.bind(host));
      const review = await at.prepare();
      const gate = await at.service.reviews.reviewGate(at.task.id, review.id);
      const click = await at.service.reviews.mergeReview(at.task.id, review.id);
      const mergeCalls = at.forge.calls.filter((call) => call.startsWith("putIn"));
      expect(gate).toContain(`Card refused: ${reason}`);
      expect(click).toMatchObject({
        ok: false,
        stop: "checks",
        text: expect.stringContaining(reason),
      });
      expect(mergeCalls).toEqual([]);
      expect(seen.every(({ method }) => method === "GET")).toBe(true);
    },
  );

  it.each([
    { headRepo: "another/y" },
    { headRepoId: 913 },
    { headSha: MERGED },
    { branch: "another-branch" },
  ])("refuses a changed source or version before the merge click: %j", async (changed) => {
    const at = await onGitHub({ delivery_ask: "queue-pr" });
    at.host.pull = openPull({ headRepo: "contributor/y", headRepoId: 912 });
    const review = await at.prepare();
    at.host.pull = { ...at.host.pull, ...changed };
    expect(await at.service.reviews.reviewGate(at.task.id, review.id)).toMatch(/Card refused/);
    expect((await at.service.reviews.mergeReview(at.task.id, review.id)).ok).toBe(false);
    expect(at.forge.calls.some((call) => call.startsWith("putIn "))).toBe(false);
  });

  it("does not carry a contributor approval to a later repair version", async () => {
    const at = await onGitHub();
    at.host.pull = openPull({ headRepo: "contributor/y" });
    const review = await at.prepare();
    at.host.pull.headSha = MERGED;
    const outcome = await at.service.reviews.mergeReview(at.task.id, review.id, {
      head: MERGED,
      prNumber: review.number,
      unattended: true,
      held: () => undefined,
      beforeDispatch: () => undefined,
    });
    expect(outcome).toMatchObject({ ok: false, stop: "moved" });
    expect(at.forge.calls.some((call) => call.startsWith("putIn"))).toBe(false);
  });

  // INF-7061 builds INF-7050's approved plan (the captain: "i'd like to make
  // it my crew's responsibility to carry an all-good-to-go PR across the
  // finish line", with the pick "The author's own branch, so their pull
  // request merges as theirs"): the crew's update on the contributor's
  // branch, once a repair declaration the host accepted carried the
  // captain's kept approval to it, merges with no new click.
  it("carries a contributor approval to the crew's update a repair declaration carried it to", async () => {
    const at = await onGitHub();
    at.host.pull = openPull({ headRepo: "contributor/y", maintainerCanModify: true });
    const review = await at.prepare();
    seedDelivery(at.tasks, at.task.id, {
      mergeAuthorization: {
        version: 1,
        id: "approval-fork",
        generation: 1,
        issuer: "captain",
        at: 1,
        card: { id: "merge-fork", offerId: "offer-1", actionId: "merge" },
        target: {
          repoId: at.task.repoId ?? "",
          host: "github.com",
          owner: "x",
          name: "y",
          prNumber: review.number,
          branch: review.branch,
          delivery: "direct-pr",
          method: "squash",
        },
        approvedHead: HEAD,
        review,
        proceedWithOpen: false,
        status: "standing",
        lineage: [
          {
            fromHead: HEAD,
            toHead: MERGED,
            newBase: "9aee67a6300bf6bef94376f3a94b02b690d9b097",
            impact: "none",
            changedPaths: [],
            evidence: "kept both imports at the top of one file",
            validation: "the merge's checks",
            generation: 1,
            at: 2,
          },
        ],
      },
    });
    at.host.pull.headSha = MERGED;
    const outcome = await at.service.reviews.mergeReview(at.task.id, review.id, {
      head: MERGED,
      prNumber: review.number,
      unattended: true,
      held: () => undefined,
      beforeDispatch: () => undefined,
    });
    expect(outcome, outcome.text).toMatchObject({ ok: true });
    expect(at.forge.calls).toContain(`putIn ${review.branch} ${MERGED}`);
  });

  it("tells a review of a contributor who allows maintainer edits that the crew may push to their branch", async () => {
    const at = await onGitHub();
    at.host.pull = openPull({ headRepo: "contributor/y", maintainerCanModify: true });
    const answer = await at.service.checkTool.checkForCrew(at.task.id, { pull: 23 });
    expect(answer).toContain(
      `the crew may push to their branch, ${at.host.pull.branch} in contributor/y.`,
    );
    at.host.pull = openPull({ headRepo: "contributor/y" });
    expect(await at.service.checkTool.checkForCrew(at.task.id, { pull: 23 })).not.toContain(
      "the crew may push to their branch",
    );
  });

  // INF-18750, found closing INF-18511: a reviewed fork pull request whose
  // story the crew published merged elsewhere, such as in another task's
  // batch or on GitHub by hand. check_change asked for the merge card with
  // after close, and the card call refused it because the fork's request is
  // no longer open. It shows the story the request merged with instead.
  it("shows the published story of a reviewed fork pull request merged outside the app", async () => {
    const { at, review } = await publishedForkStory();
    at.host.pull = { ...at.host.pull, state: "closed", merged: true, mergedSha: MERGED };
    expect(await at.service.checkTool.checkForCrew(at.task.id, {})).toContain(
      "put up your merge card for this pull request with after close",
    );
    const revision = at.tasks.delivery.changePresentation(at.task.id, review.branch)?.published
      ?.revision;
    expect(revision).toBe(1);
    expect(
      await at.service.publication.completionPresentation(at.task.id, revision ?? 0),
    ).toMatchObject({ revision: 1, title: "fix: correct the typo" });
  });

  // A fork pull request that merged at a version its published story never
  // reached has no merge card, and check_change asks for the merge's report.
  // The card call refuses it before the story, since the review names
  // another version.
  it("asks for the merge's report of a reviewed fork pull request merged past its published story", async () => {
    const { at } = await publishedForkStory();
    const LATER = "d4a8e2f16c0b9a8f7e6d5c4b3a2918f7e6d5c4b3";
    at.host.pull = {
      ...at.host.pull,
      headSha: LATER,
      state: "closed",
      merged: true,
      mergedSha: MERGED,
    };
    const refused = `#23 was merged outside the app at ${LATER}, a version its published story revision 1 at ${HEAD} never reached.`;
    const reading = await at.service.checkTool.checkForCrew(at.task.id, {});
    expect(reading).toContain(`Nothing is left to merge. ${refused}`);
    expect(reading).not.toContain("put up your merge card");
    await expect(at.service.publication.completionPresentation(at.task.id, 1)).rejects.toThrow(
      "The contributor's source or version changed.",
    );
  });

  it("records a reviewed fork's merge on the fork's own change, never on the task's", async () => {
    const at = await onGitHub({ delivery_ask: "queue-pr" });
    at.host.pull = openPull({ headRepo: "contributor/y" });
    const review = await at.prepare();
    expect((await at.service.reviews.mergeReview(at.task.id, review.id)).ok).toBe(true);
    expect(at.forge.calls).toContain(`putIn ${review.branch} ${HEAD}`);
    const forks = at.tasks
      .changesFor(at.task.id)
      .filter((change) => change.handle?.number === review.number);
    expect(forks).toHaveLength(1);
    expect(forks[0]?.receipt?.outcome).toBe("merged");
    expect(at.tasks.changeFor(at.task.id)?.receipt).toBeNull();
  });

  // Intent: INF-14974, the captain's words "Autonomy merges should count the
  // same as merges I clicked myself": a reviewed pull request the app merges
  // on its own counts for project files as his click's merge does, and only
  // the click names him; one already merged on the host counts as neither,
  // and its change's receipt says so (INF-15113).
  it.each([
    { who: "the captain's click", guard: undefined, by: "captain", kept: true, approved: true },
    {
      who: "the app on its own",
      guard: { unattended: true, beforeDispatch: () => undefined },
      by: undefined,
      kept: true,
      approved: true,
    },
    {
      who: "nobody: merged on the host",
      guard: undefined,
      by: undefined,
      kept: undefined,
      approved: false,
    },
  ])("marks a review merge $who sent as the app's", async ({ guard, by, kept, approved }) => {
    const at = await onGitHub({ delivery_ask: "queue-pr" });
    at.host.pull = openPull({ headRepo: "contributor/y" });
    const review = await at.prepare();
    if (!approved)
      at.host.pull = openPull({
        headRepo: "contributor/y",
        state: "closed",
        merged: true,
        mergedSha: MERGED,
      });
    const outcome = await at.service.reviews.mergeReview(
      at.task.id,
      review.id,
      guard && { ...guard, head: HEAD, prNumber: review.number },
    );
    expect(outcome, outcome.text).toMatchObject({ ok: true });
    const stored = at.reviews().find((item) => item.id === review.id)?.receipt;
    expect(stored?.by).toBe(by);
    expect(stored?.approved).toBe(kept);
    const fork = at.tasks
      .changesFor(at.task.id)
      .find((change) => change.handle?.number === review.number);
    expect(fork?.receipt).toMatchObject({ outcome: "merged" });
    expect(fork?.receipt?.approved).toBe(approved);
  });

  // Intent: INF-15112, a rebase merge the app makes counts every commit it
  // landed for project files: a reviewed pull request GitHub rebase-merges
  // keeps where main stood before it, beside the last commit it wrote.
  it("keeps where main stood before a rebase merge of a reviewed pull request", async () => {
    const before = "08be4faf03b8bf7de1543040cedd54c835ba8981";
    const at = await onGitHub({ delivery_ask: "queue-pr" });
    at.host.pull = openPull({ headRepo: "contributor/y" });
    const sent: (MergeWay | undefined)[] = [];
    Object.assign(at.forge, {
      mergeWays: async () => ({ squash: false, rebase: true, merge: false }),
      putIn: async (_change: ForgeChange, _head: string, way?: MergeWay) => {
        sent.push(way);
        return { sha: MERGED, from: before };
      },
    });
    const review = await at.prepare();
    const outcome = await at.service.reviews.mergeReview(at.task.id, review.id);
    expect(outcome, outcome.text).toMatchObject({ ok: true });
    expect(sent).toEqual(["rebase"]);
    expect(at.reviews().find((item) => item.id === review.id)?.receipt).toMatchObject({
      head: HEAD,
      sha: MERGED,
      from: before,
      by: "captain",
      approved: true,
    });
    const fork = at.tasks
      .changesFor(at.task.id)
      .find((change) => change.handle?.number === review.number);
    expect(fork?.receipt).toMatchObject({
      outcome: "merged",
      sha: MERGED,
      from: before,
      approved: true,
    });
  });

  // Intent: INF-15113, filed from INF-15106's review of INF-14974: "a later
  // push to an approved pull request merged on the host can change a rule
  // prompt that runs without Apply". A reviewed pull request's merge counts
  // as the captain's for project files only when the app sent it and the
  // host put in the version it sent; one where the host put in a later push,
  // and one found already merged, at that version or a later push, wait for
  // Apply. Bounded check: both senders and every answer the host can give,
  // through the real review merge, change record and captainMergeCommits.
  it("counts a review merge only when the app sent it and the host put in the version sent", async () => {
    const later = "9a8b7c6d5e4f30211203f4e5d6c7b8a9f0e1d2c3";
    const senders = [
      { who: "the captain's click", guard: undefined },
      { who: "the app on its own", guard: { unattended: true, beforeDispatch: () => undefined } },
    ];
    const answers = ["sent", "host put in a later push", "found merged", "found merged later"];
    const expected: string[] = [];
    const actual: string[] = [];
    for (const { who, guard } of senders)
      for (const answer of answers) {
        const name = `${who}, ${answer}`;
        expected.push(`${name}: ${answer === "sent" ? "counts" : "waits"}`);
        const at = await onGitHub({ delivery_ask: "queue-pr" });
        at.host.pull = openPull({ headRepo: "contributor/y" });
        const review = await at.prepare();
        // GitHub's merge answers its commit; a host whose merge names no
        // version also names the version it put in.
        at.forge.putIn = async () =>
          answer === "host put in a later push"
            ? { sha: MERGED, mergedHead: later }
            : { sha: MERGED };
        if (answer.startsWith("found")) {
          // Only a host whose merge names no version reads a merge of a
          // later push as the one made.
          if (answer === "found merged later")
            Object.assign(at.forge, { mergeNamesNoVersion: true });
          at.host.pull = openPull({
            headRepo: "contributor/y",
            state: "closed",
            merged: true,
            headSha: answer === "found merged later" ? later : HEAD,
            mergedSha: MERGED,
          });
        }
        const outcome = await at.service.reviews.mergeReview(
          at.task.id,
          review.id,
          guard && { ...guard, head: HEAD, prNumber: review.number },
        );
        const fork = at.tasks
          .changesFor(at.task.id)
          .find((change) => change.handle?.number === review.number);
        const counted = fork ? captainMergeCommits([fork], fork.repoId) : [];
        actual.push(
          !outcome.ok || fork?.receipt?.outcome !== "merged"
            ? `${name}: not merged (${outcome.text})`
            : `${name}: ${
                JSON.stringify(counted) === JSON.stringify([{ sha: MERGED }])
                  ? "counts"
                  : counted.length
                    ? JSON.stringify(counted)
                    : "waits"
              }`,
        );
      }
    expect(actual).toEqual(expected);
    expect(actual).toHaveLength(8);
  });
});
