import { inLanguage } from "@shared/i18n/current";
import * as m from "@shared/i18n/messages.generated";
import { wordSaidBody } from "@shared/i18n/said";
import { REVIEW_EARLIER_WORDS, REVIEW_WORDS } from "@shared/vocabulary";
import { describe, expect, it } from "vitest";
import { seedDelivery } from "../../../tests/helpers/taskDelivery";
import { openInMemoryDatabase } from "../storage/db";
import { seedTask } from "../tasks/seedTask";
import { TaskService } from "../tasks/taskService";
import type { CrewSupervisorOptions } from "./crewSupervisorOptions";
import { SettleFacts } from "./settleCardFacts";

const HEAD = "5b69b7e32257d7e49adb27d02ea21019ca45d3f4";
const EARLIER = "9c551a6d0b2f4e1a8c3d5b7e9f1a2c4e6b8d0f13";

// Intent: INF-16705's approved plan, part 1, from the captain: "I want to be
// able to very easily tell this is someone else's PR, not mine, and then
// everything else should render as if it's my PR."
describe("someone else's pull request on a merge card", () => {
  const now = Date.parse("2026-12-22T18:00:00Z");
  const MINE = "583231";
  const author = { id: "9919", handle: "octo-crew" };
  const target = (patch: Record<string, unknown> = {}) => ({
    id: "rev-1787",
    kind: "github" as const,
    host: "github.com",
    owner: "infinitary-labs",
    name: "infinitary",
    number: 1787,
    headSha: HEAD,
    base: "main",
    branch: "fix/footer-wrap",
    method: "squash" as const,
    title: "fix(cards): wrap the footer",
    at: now - 60_000,
    author,
    ...patch,
  });
  const setup = (delivery: Parameters<typeof seedDelivery>[2]) => {
    const tasks = new TaskService({ db: openInMemoryDatabase(), strict: true, now: () => now });
    seedTask(tasks, { id: "t1", title: "Review the footer fix", status: "completed" });
    seedDelivery(tasks, "t1", {
      mode: "direct-pr",
      prNumber: 1787,
      headSha: HEAD,
      ci: "green",
      ciAt: now,
      ...delivery,
    });
    const facts = new SettleFacts(
      {
        tasks,
        repos: { get: () => undefined },
        forgeAccounts: (host: string) => [{ key: "gh", host, user: MINE, createdAt: 1 }],
      } as unknown as CrewSupervisorOptions,
      { now: () => now, taskDelivery: () => "direct-pr", reviewOpen: () => false },
    );
    return { facts, tasks };
  };
  const review = (html: string) =>
    /(<span class="inf-foot-state[^"]*" data-fact="review"[^>]*? data-level="(\w+)"[^>]*>)<svg.*?<\/svg>(.*?)<\/span><\/span>/.exec(
      html,
    );
  const care = (html: string) =>
    /<span data-fact="care"[^>]*><span class="[^"]*">(.*?)<\/span>/.exec(html);

  it("fills Review and Careful from the author's record at the version on offer", () => {
    const { facts } = setup({ checkTarget: target({ authorRecord: { head: HEAD } }) });
    const html = facts.strip("t1") ?? "";
    const state = review(html);
    expect(state?.[2]).toBe("ok");
    expect(state?.[1]).toContain('data-review-source="author"');
    expect(state?.[3]?.replace(/<[^>]*>/g, "")).toContain(REVIEW_WORDS.pass);
    expect(care(html)?.[1]?.replace(/<[^>]*>/g, "")).toBe("Careful rigor");
  });

  // docs/i18n/merge-card-strip.md: every window words the strip in its own language, on rest too.
  it("says the author's record in the reader's language, in the open and on rest", () => {
    const { facts } = setup({
      checkTarget: target({
        authorRecord: { head: HEAD, liveValidation: { verdict: "go", live: 6, total: 7 } },
      }),
    });
    const html = facts.strip("t1") ?? "";
    const german = inLanguage("de", () => wordSaidBody(html).body);
    // The words on rest say "Review bestanden" too, so the open words are read from the state alone.
    expect(review(german)?.[3]?.replace(/<[^>]*>/g, "")).toBe("Review bestanden");
    expect(german).toContain(
      `title="Der Infinitary-Nachweis von @octo-crew bei ${HEAD.slice(0, 7)} sagt: Review bestanden, Live-Prüfung go, 6 von 7 live.`,
    );
    expect(german).toContain(
      'title="Aus dem Infinitary-Nachweis von @octo-crew; deine Crew hat diese Sorgfalt nicht gesetzt."',
    );
  });

  it("reads a record at an earlier version as one, and sets no care", () => {
    const { facts } = setup({ checkTarget: target({ authorRecord: { head: EARLIER } }) });
    const html = facts.strip("t1") ?? "";
    expect(review(html)?.[2]).toBe("warn");
    expect(review(html)?.[3]?.replace(/<[^>]*>/g, "")).toContain(REVIEW_EARLIER_WORDS);
    expect(care(html)).toBeNull();
  });

  it("says none recorded when neither the crew nor the author recorded a review", () => {
    const { facts } = setup({ checkTarget: target() });
    const state = review(facts.strip("t1") ?? "");
    // An idle dot sorts as waiting on the line.
    expect(state?.[2]).toBe("waiting");
    expect(state?.[3]?.replace(/<[^>]*>/g, "")).toContain(m.settleReviewNoneRecorded());
  });

  it("never hides the crew's own finding behind the author's record", () => {
    const { facts } = setup({
      checkTarget: target({ authorRecord: { head: HEAD } }),
      reviewVerdict: "findings",
      reviewSha: HEAD,
    });
    const state = review(facts.strip("t1") ?? "");
    expect(state?.[1]).not.toContain('data-review-source="author"');
    expect(state?.[2]).not.toBe("ok");
  });

  it("draws none of it on the captain's own pull request", () => {
    const { facts } = setup({
      checkTarget: target({ author: { id: MINE, handle: "me" }, authorRecord: { head: HEAD } }),
    });
    const html = facts.strip("t1") ?? "";
    expect(review(html)).toBeNull();
    expect(care(html)).toBeNull();
    expect(facts.theirMark({ taskId: "t1", actions: [] })).toBeUndefined();
  });

  it("marks the card with the author's handle and whether their record covers the version", () => {
    const covered = setup({ checkTarget: target({ authorRecord: { head: HEAD } }) });
    expect(covered.facts.theirMark({ taskId: "t1", actions: [] })).toEqual({
      handle: "octo-crew",
      host: "github.com",
      request: "pull",
      careful: true,
    });
    const earlier = setup({ checkTarget: target({ authorRecord: { head: EARLIER } }) });
    expect(earlier.facts.theirMark({ taskId: "t1", actions: [] })).toEqual({
      handle: "octo-crew",
      host: "github.com",
      request: "pull",
    });
  });

  // Part 2 of the same plan: their own story is on a card that merges their pull request, and no other.
  it("draws the author's own story only on a card that merges it", () => {
    const story = { file: `t1-${"a".repeat(32)}.json`, head: EARLIER };
    const { facts } = setup({ checkTarget: target({ authorStory: story }) });
    const merge = [
      { id: "merge", label: "Merge", effect: { kind: "merge" as const, after: "close" as const } },
    ];
    expect(facts.theirStory({ taskId: "t1", actions: merge })).toEqual({
      handle: "octo-crew",
      file: story.file,
      earlier: true,
    });
    expect(facts.theirStory({ taskId: "t1", actions: [] })).toBeUndefined();
  });
});
