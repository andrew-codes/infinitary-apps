import type { ChangePresentationDraft } from "@shared/changePresentation";
import type { MergeReview } from "@shared/mergeReview";
import { RISK_DIMENSIONS, type RiskDeclaration } from "@shared/risk";
import { expect, vi } from "vitest";
import type { Batches } from "../../src/core/batches/batches";
import {
  type ForgeApi,
  type ForgeChange,
  type ForgePull,
  type ForgeRuleset,
  type ForgeSkipMerge,
  parseApiRequest,
} from "../../src/core/forge";
import type { ChangeDeliveryOptions } from "../../src/core/orchestrator/changeContext";
import { stageChangePresentation } from "../../src/core/pi/changePresentation";
import type { MergeAuthorization } from "../../src/core/storage/taskRecordTypes";
import { FakeForge, insertDirectPrTask, setup } from "./prCiHarness";
import { seedDelivery } from "./taskDelivery";

/**
 * The task on a GitHub project whose pull requests its merge reviews name
 * (src/core/orchestrator/mergeReviews.test.ts and the mergeReviews tests beside
 * it): the host it reads them from, and a reviewed fork pull request whose story
 * the crew published.
 */
export const HEAD = "4f1c2a9e8b7d6c5f4e3d2c1b0a9f8e7d6c5b4a39";
export const MERGED = "b2e6d0c94a8f7e6d5c4b3a2918f7e6d5c4b3a201";

export function openPull(overrides: Partial<ForgePull> = {}): ForgePull {
  return {
    number: 23,
    state: "open",
    merged: false,
    headSha: HEAD,
    base: "main",
    branch: "fm/task-ab12cd34",
    headRepo: "x/y",
    title: "fix(crew): keep a renewed conversation's reason across a restart",
    readiness: "clean",
    ...overrides,
  };
}

/** The rule set GitHub reads for the default branch when the sign-in may skip it. */
export const SKIPPABLE: ForgeRuleset = {
  id: 7,
  name: "main checks",
  bypass: "always",
  rules: ["required_status_checks"],
};

/**
 * A task on a GitHub project x/y whose pull request #23 the host reads by its
 * number, with its branch rules and the merge past them. The test moves
 * `host` between calls. A shape puts the project's delivery ask on the task.
 */
export async function onGitHub(
  shape?: { delivery_ask: "queue-pr" },
  prepareContribution?: (taskId: string) => Promise<string | undefined>,
  batches?: () => Batches | undefined,
  theirs?: Pick<ChangeDeliveryOptions, "forgeAccounts" | "theirStories">,
) {
  const forge = new FakeForge();
  const harness = setup({
    forge,
    ...(prepareContribution ? { prepareContribution } : {}),
    ...(batches ? { batches } : {}),
    ...theirs,
  });
  await insertDirectPrTask(harness.tasks, harness.repos, {
    ...(shape ? { shape: { kind: "fix", kind_source: "none", ...shape } } : {}),
  });
  const task = harness.tasks.get("ab12cd34");
  if (!task?.repoId) throw new Error("the task has no project");
  harness.repos.configure(task.repoId, { origin: "https://github.com/x/y.git" });
  forge.change = {
    number: 23,
    url: "https://github.com/x/y/pull/23",
    branch: task.branch ?? "",
    headSha: HEAD,
    title: openPull().title,
  };
  const host: {
    pull: ForgePull;
    readFails?: Error;
    rules: ForgeRuleset[];
    send: ForgeSkipMerge | Error;
    /** What the pull request reads as once the merge past the rules was sent. */
    afterSend?: ForgePull;
    /** Whether the review read as sent when the merge went out: it is marked before the send. */
    markedAtSend?: boolean;
  } = { pull: openPull(), rules: [SKIPPABLE], send: { status: "merged" } };
  let sent = false;
  const putInSkippingRules = vi.fn(
    async (_change: ForgeChange, _headSha: string): Promise<ForgeSkipMerge> => {
      sent = true;
      host.markedAtSend = (harness.tasks.get(task.id)?.delivery?.mergeReviews ?? []).some(
        (item) => item.skips && item.sent !== undefined,
      );
      if (host.send instanceof Error) throw host.send;
      return host.send;
    },
  );
  Object.assign(forge, {
    pull: async (number: number): Promise<ForgePull> => {
      if (host.readFails) throw host.readFails;
      if (sent && host.afterSend) return { ...host.afterSend, number };
      return { ...host.pull, number };
    },
    branchRules: async () => host.rules,
    putInSkippingRules,
  });
  const reviews = () => harness.tasks.get(task.id)?.delivery?.mergeReviews ?? [];
  const skipInput = (overrides: { headSha?: string; method?: "squash" } = {}) => ({
    pull: 23,
    skipRules: { headSha: HEAD, method: "squash" as const, ...overrides },
  });
  const prepareSkip = async (): Promise<MergeReview> => {
    const answer = await harness.service.checkTool.checkForCrew(task.id, skipInput());
    expect(answer).toContain("skipping the branch rules");
    const review = reviews().find((item) => item.skips);
    if (!review) throw new Error(`no review stored: ${answer}`);
    return review;
  };
  const prepare = async (): Promise<MergeReview> => {
    const answer = await harness.service.checkTool.checkForCrew(task.id, { pull: 23 });
    expect(answer).toContain("Merge review mr");
    const review = reviews().find((item) => !item.skips);
    if (!review) throw new Error(`no review stored: ${answer}`);
    return review;
  };
  return {
    ...harness,
    forge,
    task,
    host,
    putInSkippingRules,
    reviews,
    skipInput,
    prepareSkip,
    prepare,
  };
}

/**
 * `onGitHub` for a project whose approved changes join batches of the
 * person's own, its line standing in as what was put in it: every change
 * lined up, and every version an approving review went to.
 */
export async function onGitHubInBatches() {
  const lined: Parameters<Batches["enqueue"]>[1][] = [];
  const approvedAt: string[] = [];
  const batches = {
    enqueue: async (_repoId: string, change: Parameters<Batches["enqueue"]>[1]) => {
      lined.push(change);
    },
    standing: () => undefined,
    status: () => undefined,
    sentBack: () => [],
  } as unknown as Batches;
  const at = await onGitHub(undefined, undefined, () => batches);
  at.repos.configure(at.task.repoId as string, { delivery: "queue-pr" });
  Object.assign(at.forge, {
    mergeWays: async () => ({ squash: true, rebase: true, merge: true }),
    approveChange: async (_number: number, head: string) => {
      approvedAt.push(head);
    },
  });
  return { at, lined, approvedAt };
}

/** The merge card a contributor's pull request was approved on: one naming its review, or its saved story's. */
export type ForkCard = "review" | "story";

/**
 * The captain's kept approval of a reviewed fork pull request on x/y, with
 * the updates it was carried to since: a saved-story card's approval names
 * the pull request alone.
 */
export function approveFork(
  at: Awaited<ReturnType<typeof onGitHub>>,
  review: MergeReview,
  card: ForkCard,
  carried: Pick<MergeAuthorization, "lineage" | "undecided"> = { lineage: [] },
): void {
  seedDelivery(at.tasks, at.task.id, {
    mergeAuthorization: {
      version: 1,
      id: "approval-fork",
      generation: 1,
      issuer: "captain",
      at: 1,
      card: { id: "merge-outside-pr-23", offerId: "offer-1", actionId: "merge" },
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
      approvedHead: review.headSha,
      ...(card === "review" ? { review } : {}),
      proceedWithOpen: false,
      status: "standing",
      ...carried,
    },
  });
}

/**
 * A reviewed fork pull request on x/y whose story the crew published
 * (`publishForkStory`), with the project's saved disclosure set first when given.
 */
export async function publishedForkStory(
  disclosure?: string,
  batched?: {
    batches: () => Batches | undefined;
    /** The project as it reads before the review, such as its delivery and allowed merges. */
    before: (at: Awaited<ReturnType<typeof onGitHub>>) => void;
  },
) {
  const at = await onGitHub(undefined, undefined, batched?.batches);
  if (disclosure !== undefined && at.task.repoId)
    at.repos.configure(at.task.repoId, { contributorDisclosure: disclosure });
  batched?.before(at);
  at.host.pull = openPull({ title: "Fix typo", headRepo: "contributor/y", headRepoId: 912 });
  const review = await at.prepare();
  return { at, review, ...(await publishForkStory(at, review)) };
}

/**
 * Publish the crew's story of a reviewed fork pull request through open_change,
 * at the version reviewed. The comment stand-in keeps the one comment the story
 * writes and every write. `publishAt` publishes the story again under a new title,
 * prepared at the version named, and answers what open_change said.
 */
export async function publishForkStory(
  at: Awaited<ReturnType<typeof onGitHub>>,
  review: MergeReview,
) {
  let comment: { id: number; body: string } | undefined;
  const writes: string[] = [];
  const api: ForgeApi = {
    place: "GitHub",
    defaultPerPage: 100,
    route: (method, path) => parseApiRequest(method, path, { owner: "x", name: "y" }),
    nextPath: () => null,
    call: async (method, path, body) => {
      if (method !== "GET") {
        writes.push(`${method} ${path}`);
        comment = { id: 41, body: JSON.parse(body ?? "{}").body };
      }
      return {
        status: 200,
        requestId: null,
        rateLimit: null,
        retryAfterSeconds: null,
        link: null,
        body: JSON.stringify(method === "GET" ? (comment ? [comment] : []) : comment),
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
  at.forge.change = null;
  const publishAt = async (head: string, title = "fix: correct the typo") => {
    at.readHead.mockResolvedValue(head);
    const staged = await stageChangePresentation(forkStory(review.headSha, head, title), {
      taskId: at.task.id,
      worktree: at.paths,
      dir: at.paths,
    });
    expect(await at.service.publication.preparePresentation(at.task.id, staged)).toContain(
      "Prepared presentation",
    );
    const revision = at.tasks.delivery.changePresentation(at.task.id)?.revisions.at(-1)?.revision;
    if (revision === undefined) throw new Error("The fork story was not prepared");
    return at.service.publication.open(at.task.id, { title, presentation: revision });
  };
  expect(await publishAt(review.headSha)).toContain("Published the crew's story in a comment");
  return { writes, comment: () => comment?.body, publishAt };
}

/** The crew's story of the fork's change, a text correction with no picture. */
function forkStory(base: string, head: string, title: string): ChangePresentationDraft {
  return {
    title,
    base,
    head,
    publishable: true,
    why: ["A word was misspelled."],
    whatChanged: ["The word is spelled correctly."],
    before: ["The page showed the typo."],
    after: ["The page shows the word spelled correctly."],
    views: [],
    noPicture: "The change corrects one word.",
    checked: [{ check: "Source review", result: "The selected version's checks passed." }],
    verification: [],
    risk: Object.fromEntries(
      RISK_DIMENSIONS.map((dimension) => [
        dimension,
        { level: "low", why: "This fixture corrects one word." },
      ]),
    ) as RiskDeclaration,
    requiredActions: [],
    unfinished: [],
  };
}
