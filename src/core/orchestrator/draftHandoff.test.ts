import { describe, expect, it } from "vitest";
import { FakeForge, insertTask, setup } from "../../../tests/helpers/prCiHarness";
import { type ForgeChange, type ForgePull, ForgeWriteError, type WhichChange } from "../forge";
import { whichOf } from "../forge/forge";
import { TaskService } from "../tasks/taskService";
import { seedProject } from "../workspace/seedProject";
import { createChangeDelivery } from "./changeDelivery";
import { CHECK_WATCH_SLOW_MS, CHECK_WATCH_WHOLE_AFTER_MS } from "./checkWatch";

// The approved review-only handoff: send once for the offered draft, never mint merge permission.
// These are the adverse event orders from the design check, including a push during the ready write.
const id = "ab12cd34";
const origin = "https://github.com/x/y.git";
const card = "draft-card";
class DraftForge extends FakeForge {
  headRepo = "x/y";
  afterDispatch?: () => void;
  asks?: { name: string }[];
  otherOpen?: ForgeChange;
  override async changeFor(branch: string, which?: WhichChange) {
    const change = await super.changeFor(branch);
    if (!this.otherOpen || !change) return change;
    return (
      whichOf([this.otherOpen, change], which, ({ number, base }) => ({ number, base })) ?? null
    );
  }
  async pull(): Promise<ForgePull> {
    this.calls.push("pull by number");
    const change = this.change!;
    return {
      number: change.number!,
      state: "open",
      merged: false,
      headSha: change.headSha,
      branch: change.branch,
      base: "main",
      review: { state: "none", asks: this.asks },
      headRepo: this.headRepo,
      url: change.url!,
      readiness: change.draft ? "draft" : "clean",
    };
  }
  override async markReady(change: ForgeChange, before: () => void) {
    const result = await super.markReady(change, before);
    this.afterDispatch?.();
    return result;
  }
}
function fixture() {
  const forge = new DraftForge();
  const h = setup({ forge });
  const repo = seedProject(h.db, {
    id: "meter",
    name: "meter",
    path: h.paths,
    origin,
    delivery: "direct-pr",
    autonomy: true,
  });
  insertTask(h.tasks, { repoId: repo.id, repoDir: repo.path });
  const { number, headSha, branch, url } = forge.change!;
  forge.change!.draft = true;
  const destination = { origin, repoId: repo.id, branch };
  h.tasks.delivery.recordChangeEvidence(id, {
    headSha,
    prUrl: url!,
    prNumber: number,
    ownPublishedPull: { origin, branch, head: headSha, number: number!, url: url! },
  });
  const offer = (offerId: string) =>
    h.tasks.delivery.recordPermissionRecords(id, {
      completionOffers: [
        {
          cardId: card,
          offerId,
          sendRound: h.tasks.get(id)?.delivery?.draftHandoff?.round,
          prNumber: number,
          headSha,
          at: 100,
          destination,
        },
      ],
    });
  const delivery = () => h.tasks.get(id)!.delivery!;
  const observe = async () => {
    h.service.checks.observeReview(id, await forge.pull());
    if (!delivery().completionOffers?.length) offer("first");
  };
  const restart = () =>
    createChangeDelivery({
      tasks: new TaskService({ db: h.db, strict: true }),
      repos: h.repos,
      forgeFor: () => forge,
    });
  return {
    ...h,
    forge,
    offer,
    observe,
    restart,
    delivery,
    ready: () => forge.calls.filter((c) => c.startsWith("markReady ")),
    merges: () => forge.calls.filter((c) => c.startsWith("putIn ")),
  };
}
describe("the task's untracked draft sends only for review", () => {
  it("consumes a press before dispatch, including a duplicate press and a restart", async () => {
    const h = fixture();
    await h.observe();
    const round = h.delivery().draftHandoff!.round;
    const press = () => h.service.sendDraftOnly(id, card, "first", round);
    await Promise.all([press(), press()]);
    await h.restart().sendDraftOnly(id, card, "first", round);
    expect(h.ready()).toEqual([`markReady ${h.forge.change!.headSha}`]);
    expect(h.delivery().draftHandoff).toMatchObject({
      draft: false,
      attempt: { offer: "first", confirmed: true },
    });
    expect(h.delivery().mergeAuthorization).toBeUndefined();
    expect(h.merges()).toEqual([]);
    h.forge.change!.draft = true;
    await h.observe();
    await press();
    expect(h.ready()).toHaveLength(1);
    h.offer("second");
    await h.service.sendDraftOnly(id, card, "second", h.delivery().draftHandoff!.round);
    expect(h.ready()).toHaveLength(2);
    expect(h.merges()).toEqual([]);
  });
  it("sends the offered request when its branch also has a newer request onto another base", async () => {
    const h = fixture();
    const offered = h.forge.change!;
    offered.base = "main";
    h.forge.otherOpen = {
      ...offered,
      number: 24,
      url: "https://github.com/x/y/pull/24",
      base: "staging",
    };
    await h.observe();
    await h.service.sendDraftOnly(id, card, "first", h.delivery().draftHandoff!.round);
    expect(h.ready()).toHaveLength(1);
    expect(h.forge.change).toMatchObject({ number: 23, draft: false });
    expect(h.delivery().draftHandoff?.attempt).toEqual({ offer: "first", confirmed: true });
    expect(h.merges()).toEqual([]);
  });
  it("does not repeat an unanswered dispatch after restart even while it still reads draft", async () => {
    const h = fixture();
    await h.observe();
    const round = h.delivery().draftHandoff!.round;
    h.forge.failReady = new Error("connection closed after dispatch");
    await h.service.sendDraftOnly(id, card, "first", round);
    h.forge.failReady = undefined;
    await h.restart().sendDraftOnly(id, card, "first", round);
    expect(h.ready()).toHaveLength(1);
    expect(h.delivery().draftHandoff?.attempt).toEqual({ offer: "first", confirmed: false });
    expect(h.merges()).toEqual([]);
  });
  it("reads the full pending draft to discover a handoff, not on every watch tick", async () => {
    const h = fixture();
    h.forge.states = ["skipped"];
    const now = Date.now();
    const watch = { head: h.forge.change!.headSha, since: now, nextAt: now, tries: 0 };
    h.tasks.delivery.recordChangeEvidence(id, { ciWatch: watch });
    await h.service.checks.readWatched(id);
    expect(h.delivery().draftHandoff?.draft).toBe(true);
    await h.service.checks.readWatched(id);
    expect(h.forge.calls.filter((c) => c === "pull by number")).toHaveLength(1);
    expect(h.delivery().ci).toBe("pending");
    expect(h.delivery().draftHandoff?.asks).toBeUndefined();
    h.forge.asks = [{ name: "bob" }];
    h.tasks.delivery.recordChangeEvidence(id, {
      ciAt: now - CHECK_WATCH_SLOW_MS,
      ciWatch: { ...watch, since: now - CHECK_WATCH_WHOLE_AFTER_MS },
    });
    await h.service.checks.readWatched(id);
    expect(h.delivery().draftHandoff?.asks).toEqual([{ name: "bob" }]);
    h.forge.asks = [{ name: "alice" }];
    h.tasks.delivery.recordChangeEvidence(id, { ciWatch: watch });
    await h.service.checks.readWatched(id, true);
    expect(h.delivery().draftHandoff?.asks).toEqual([{ name: "alice" }]);
    expect(h.ready()).toEqual([]);
  });
  it("offers a fresh press after a definite refusal but never repeats the refused gesture", async () => {
    const h = fixture();
    await h.observe();
    const round = h.delivery().draftHandoff!.round;
    h.forge.failReady = new ForgeWriteError("failed", "permission", "The host denied this write");
    await h.service.sendDraftOnly(id, card, "first", round);
    expect(h.tasks.timeline(id).at(-1)?.text).toBe(
      "The host denied permission to send this draft for review.",
    );
    expect(h.delivery().draftHandoff?.attempt).toBeUndefined();
    h.forge.failReady = undefined;
    await h.restart().sendDraftOnly(id, card, "first", round);
    expect(h.ready()).toHaveLength(1);
    h.offer("retry");
    await h.service.sendDraftOnly(id, card, "retry", h.delivery().draftHandoff!.round);
    expect(h.delivery().draftHandoff?.attempt).toEqual({ offer: "retry", confirmed: true });
    expect(h.ready()).toHaveLength(2);
    expect(h.merges()).toEqual([]);
  });
  it.each([
    "different version",
    "same branch in a fork",
    "different request",
    "selected review",
    "no task publication",
    "tracked review draft",
    "validation draft",
    "branch-only",
  ])("refuses %s at the last check", async (reason) => {
    const h = fixture();
    await h.observe();
    const round = h.delivery().draftHandoff!.round;
    if (reason === "different version") h.forge.change!.headSha = "fb90d90a";
    if (reason === "same branch in a fork") h.forge.headRepo = "contributor/y";
    if (reason === "different request") h.forge.change!.number = 42;
    if (reason === "selected review") {
      const c = h.forge.change!;
      h.tasks.delivery.recordPermissionRecords(id, {
        checkTarget: {
          id: "selected",
          kind: "github",
          host: "github.com",
          owner: "x",
          name: "y",
          number: c.number!,
          headSha: c.headSha,
          base: "main",
          branch: c.branch,
          method: "squash",
          title: "fix: ship it",
          at: 100,
        },
      });
    }
    if (reason === "no task publication")
      h.tasks.delivery.recordChangeEvidence(id, { ownPublishedPull: undefined });
    if (reason === "tracked review draft")
      h.tasks.delivery.recordChangeEvidence(id, { reviewDraft: { number: 23, draft: true } });
    if (reason === "validation draft")
      h.tasks.delivery.recordChangeEvidence(id, {
        validationReadiness: { number: 23, head: h.forge.change!.headSha, state: "ready" },
      });
    if (reason === "branch-only")
      h.tasks.delivery.recordChangeEvidence(id, { prNumber: undefined });
    await h.service.sendDraftOnly(id, card, "first", round);
    expect(h.ready()).toEqual([]);
    expect(h.delivery().mergeAuthorization).toBeUndefined();
    expect(h.merges()).toEqual([]);
  });
  it("requires a new decision after reading a push even if the old commit returns", async () => {
    const h = fixture();
    await h.observe();
    const round = h.delivery().draftHandoff!.round;
    const original = h.forge.change!.headSha;
    h.forge.change!.headSha = "fb90d90a";
    await h.service.sendDraftOnly(id, card, "first", round);
    h.forge.change!.headSha = original;
    await h.observe();
    await h.service.sendDraftOnly(id, card, "first", round);
    expect(h.ready()).toEqual([]);
    h.offer("fresh");
    await h.service.sendDraftOnly(id, card, "fresh", h.delivery().draftHandoff!.round);
    expect(h.ready()).toHaveLength(1);
    expect(h.merges()).toEqual([]);
  });
  it("can send from a task card already on screen when its published change returns to draft", async () => {
    const h = fixture();
    h.offer("original");
    await h.observe();
    const { round } = h.delivery().draftHandoff!;
    await h.service.sendDraftOnly(id, card, "original", round);
    expect(h.ready()).toHaveLength(1);
    expect(h.merges()).toEqual([]);
    expect(h.delivery().mergeAuthorization).toBeUndefined();
  });
  it("refuses an earlier merge even after the send succeeds and the host reads clean", async () => {
    const h = fixture();
    await h.observe();
    const head = h.forge.change!.headSha;
    await h.service.sendDraftOnly(id, card, "first", h.delivery().draftHandoff!.round);
    const outcome = await h.service.merges.merge(id, {
      head,
      prNumber: 23,
      unattended: true,
      approval: "earlier-merge",
      beforeDispatch: () => undefined,
    });
    expect(outcome).toMatchObject({ ok: false, stop: "draft" });
    expect(h.ready()).toHaveLength(1);
    expect(h.merges()).toEqual([]);
  });
  it("holds a sent request after a push and restart, without holding another request", async () => {
    const h = fixture();
    await h.observe();
    await h.service.sendDraftOnly(id, card, "first", h.delivery().draftHandoff!.round);
    h.forge.change!.headSha = "fb90d90a";
    const restarted = h.restart();
    expect(await restarted.merges.merge(id)).toMatchObject({
      ok: false,
      stop: "draft",
      text: expect.stringContaining(
        "Soft hold draft-review-only: it passes when the captain chooses Send for review only if this pull request is still a draft, then clicks Merge on its current merge card",
      ),
    });
    expect(h.merges()).toEqual([]);
    expect(h.ready()).toHaveLength(1);
    h.forge.change = { ...h.forge.change!, number: 42, url: "https://github.com/x/y/pull/42" };
    expect(await h.service.merges.merge(id)).toMatchObject({ ok: true });
    expect(h.merges()).toEqual([`putIn ${h.forge.change.branch} fb90d90a`]);
  });
  it("keeps a prior send held if the request returns to draft and another push follows", async () => {
    const h = fixture();
    await h.observe();
    await h.service.sendDraftOnly(id, card, "first", h.delivery().draftHandoff!.round);
    h.forge.change!.draft = true;
    await h.observe();
    h.forge.change!.draft = false;
    h.forge.change!.headSha = "fb90d90a";
    expect(await h.restart().merges.merge(id)).toMatchObject({ ok: false, stop: "draft" });
    expect(h.ready()).toHaveLength(1);
    expect(h.merges()).toEqual([]);
  });
  it("reports a concurrent push on readback without sending again or claiming the old commit went", async () => {
    const h = fixture();
    await h.observe();
    const round = h.delivery().draftHandoff!.round;
    h.forge.afterDispatch = () => {
      h.forge.change!.headSha = "fb90d90a";
    };
    await h.service.sendDraftOnly(id, card, "first", round);
    expect(h.tasks.timeline(id).at(-1)?.text).toContain("version changed during the ready request");
    expect(h.ready()).toHaveLength(1);
    expect(h.merges()).toEqual([]);
  });
});
