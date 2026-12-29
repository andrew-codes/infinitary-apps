/**
 * A task whose saved story is ready for its merge card, over the crew harness
 * (tests/helpers/crewHarness.ts), and the same task once a standing direction
 * took the merge from that card and a newer version was pushed. The merge
 * question's answers are scripted; the cards, approvals and record are real.
 */

import { createHash } from "node:crypto";
import type { ComputerCopiesSide } from "@core/computers/copies";
import { nativeServing } from "@core/decisions/decisionModel";
import type { EventScreenModels } from "@core/decisions/eventScreen";
import type { MergeDirection } from "@core/decisions/mergeQuestion";
import { presentationCardBody, presentationContentHash, presentationMarkdown } from "@core/forge";
import type { MergeCardWalk } from "@core/orchestrator/mergeCardSteps";
import { DecisionStore } from "@core/storage/decisionStore";
import { seedProject } from "@core/workspace/seedProject";
import type { ChangePresentation, MergeCardRequest } from "@shared/changePresentation";
import type { MergeReview } from "@shared/mergeReview";
import { expect, vi } from "vitest";
import {
  completionBody,
  endTurn,
  fakeCrewmate,
  intentOf,
  METER_RISK,
  type SetupExtras,
  setup,
  tick,
} from "./crewHarness";
import { readingsNone } from "./mergeReadings";
import { scratchDir } from "./scratchDirs";
import { seedDelivery } from "./taskDelivery";

export const HEAD = "5ca2d466ee21f9733827383f23df81f3874e0d10";
export const PUSHED = "732a709e5b1c48d2a9f03e6c7d1b84a2f5e90c13";

/**
 * A queue-pr task whose story revision 1 is ready for its merge card; with
 * `onGitHub`, a direct-pr task of a project that lives on GitHub.
 */
export async function ready(
  checks: "green" | "pending" | "red" = "green",
  onGitHub = false,
  extras: Pick<SetupExtras, "mergeDecision" | "copiesOf" | "mergePullRequest" | "mergeReview"> = {},
) {
  const crewmate = fakeCrewmate();
  let story: ChangePresentation | undefined;
  /** The pull request's checks as the next read finds them. */
  let reading = checks;
  const completionPresentation = vi.fn(async (_taskId: string, revision: number) => {
    if (!story) throw new Error("No story yet");
    return {
      title: story.title,
      body: presentationCardBody(story),
      riskDeclaration: story.risk,
      requiredActions: story.requiredActions,
      pictures: story.pictures,
      revision,
    };
  });
  let next: MergeCardWalk = {
    did: ["Published the story on #7 and read it back."],
    ready: { revision: 1, title: "The meter reads true", head: HEAD },
  };
  const mergeCardSteps = vi.fn(async () => structuredClone(next));
  const openChange = vi.fn(async () => "Opened #7.");
  const prepareChange = vi.fn(async () => "Prepared presentation 1.");
  const at = setup(crewmate, {
    checkCi: async () => reading,
    completionPresentation,
    prepareChange,
    openChange,
    checkChange: async () => "Checks passed.",
    mergeCardSteps,
    ...extras,
  });
  const repoId = onGitHub
    ? seedProject(at.db, {
        id: "meter",
        name: "meter",
        path: scratchDir("infinitary-meter-"),
        origin: "https://github.com/octo/meter.git",
        delivery: "direct-pr",
      }).id
    : undefined;
  const { taskId } = await at.supervisor.intake.commission({
    title: "Share the meter fix",
    intent: intentOf("share the meter fix"),
    ...(repoId ? { repoId } : {}),
    shape: { rigor_ask: "quick" },
  });
  await tick();
  vi.spyOn(at.supervisor.facts, "taskDelivery").mockReturnValue(
    onGitHub ? "direct-pr" : "queue-pr",
  );
  vi.spyOn(at.supervisor.facts, "taskAutonomy").mockReturnValue(false);
  story = {
    version: 1,
    taskId,
    revision: 1,
    destination: {
      host: "github.com",
      projectId: 1,
      fullName: "octo/meter",
      visibility: "private",
    },
    title: "The meter reads true",
    base: HEAD,
    head: HEAD,
    why: ["The meter read high."],
    whatChanged: ["The meter reads the true value."],
    before: ["The meter read high."],
    after: ["The meter reads true."],
    views: [],
    noPicture: "This changes a reading, not a view.",
    verification: ["The meter test passed."],
    risk: METER_RISK,
    requiredActions: [],
    unfinished: [],
    projectText: "",
    assets: [],
    pictures: [],
  };
  // Published and read back at this version, as the walk left it.
  const region = presentationMarkdown(story, new Map(), "passed");
  const publication = {
    revision: 1,
    head: HEAD,
    state: "confirmed" as const,
    region,
    regionHash: createHash("sha256").update(region).digest("hex"),
    contentHash: presentationContentHash(story),
    number: 7,
  };
  at.tasks.delivery.updateChangePresentation(taskId, () => ({
    revisions: [story as ChangePresentation],
    receipts: [],
    publication,
    published: publication,
  }));
  seedDelivery(at.tasks, taskId, { headSha: HEAD, prNumber: 7, ci: checks });
  /**
   * The crewmate's next story revision at `head`, published and read back as
   * the walk leaves it: saved and confirmed in one write, or, `inTwo`, saved
   * while its publication is sent, returning the later write that confirms
   * it, as a hosted project's walk does.
   */
  const publish = (revision: number, head: string, inTwo = false) => {
    const next = { ...(story as ChangePresentation), revision, head };
    story = next;
    const region = presentationMarkdown(next, new Map(), "passed");
    const published = {
      revision,
      head,
      state: "confirmed" as const,
      region,
      regionHash: createHash("sha256").update(region).digest("hex"),
      contentHash: presentationContentHash(next),
      number: 7,
    };
    const confirm = () =>
      at.tasks.delivery.updateChangePresentation(taskId, (current) => ({
        revisions: inTwo ? (current?.revisions ?? []) : [...(current?.revisions ?? []), next],
        receipts: [],
        publication: published,
        published,
      }));
    if (!inTwo) return confirm();
    at.tasks.delivery.updateChangePresentation(taskId, (current) => ({
      ...(current as NonNullable<typeof current>),
      revisions: [...(current?.revisions ?? []), next],
      publication: { ...published, state: "sending" },
    }));
    return confirm;
  };
  const call = (card: MergeCardRequest, walk?: MergeCardWalk) => {
    if (walk) next = walk;
    const show = at.specs[0]?.onShowMergeCard;
    if (!show) throw new Error("show_merge_card is not served");
    return show({ card });
  };
  const setChecks = (now: typeof checks) => {
    reading = now;
  };
  return {
    ...at,
    crewmate,
    taskId,
    call,
    publish,
    setChecks,
    completionPresentation,
    openChange,
    prepareChange,
    mergeCardSteps,
  };
}

export const TEST_DIRECTION = {
  id: "d-meter-tests",
  text: "In meter, a pull request that changes only tests (adds or repairs tests, never weakening, skipping or deleting one) merges on its own once all checks pass.",
  revision: 5,
  origin: "captain-turn" as const,
  heard: { from: "turn" as const },
  scope: "meter",
};
export const SWEEP_DIRECTION = {
  id: "d-meter-sweep",
  text: 'In meter, a fix started by the daily 2 AM backlog fix sweep merges on its own once all checks pass, "unless any risk assessment dimension is high".',
  revision: 1,
  origin: "captain-turn" as const,
  heard: { from: "turn" as const },
  scope: "meter",
};
/** A change the app took from its merge card under `TEST_DIRECTION`; `later` holds the next merge answers. */
export const offerUnderDirection = async (
  later: string[],
  sentThenPushed = false,
  more: { use?: () => boolean } & Pick<SetupExtras, "mergePullRequest" | "mergeReview"> = {},
) => {
  const directions: MergeDirection[] = [TEST_DIRECTION];
  const answers = ["merge:d:d-meter-tests", ...later];
  const decide = vi.fn<EventScreenModels["decide"]>(async (_caller, _state, questions) => {
    const readings = readingsNone(questions);
    if (readings) return readings;
    const serving = nativeServing(questions, "meter-decision-model");
    const value = answers.shift() ?? "unsure";
    return {
      merge: {
        value,
        outcome: value === "unsure" ? "abstained" : "answered",
        version: serving.versions.merge ?? "",
      },
    };
  });
  const mergeDecision: NonNullable<SetupExtras["mergeDecision"]> = (db) => ({
    models: { allowsUse: more.use ?? (() => true), switchMark: () => 0, decide },
    ledger: new DecisionStore(db),
    words: () => "Share the meter fix",
    directions: (repo) => (repo === "meter" ? directions : []),
  });
  const at = await ready("green", true, {
    ...(more.mergePullRequest ? { mergePullRequest: more.mergePullRequest } : {}),
    ...(more.mergeReview ? { mergeReview: more.mergeReview } : {}),
    mergeDecision,
    copiesOf: () =>
      ({
        fileStats: async () => [
          { path: "src/meter/reading.test.ts", status: "M", added: 18, deleted: 0 },
        ],
      }) as unknown as ComputerCopiesSide,
  });
  if (sentThenPushed) {
    const url = "https://github.com/octo/meter/pull/7";
    seedDelivery(at.tasks, at.taskId, {
      prUrl: url,
      draftHandoff: {
        number: 7,
        url,
        origin: "https://github.com/octo/meter.git",
        branch: at.tasks.get(at.taskId)!.branch,
        head: PUSHED,
        round: "review-only",
        draft: false,
        attempt: { offer: "send", confirmed: true },
      },
    });
  }
  const answer = await at.call({ id: "merge-meter" });
  await tick();
  const approval = () => at.tasks.get(at.taskId)?.delivery?.mergeAuthorization;
  const activity = () =>
    at.tasks
      .timeline(at.taskId)
      .filter((event) => event.data?.mergeDecision !== undefined)
      .map((event) => event.text);
  return { at, directions, decide, mergeDecision, approval, activity, answer };
};

export const FOR_MERGE = { place: "waiting", wait: { for: "merge" } };
const LABEL = "0c1d2e3f405162738495a6b7c8d9eaf0b1c2d3e4";
export const LABEL_REVIEW: MergeReview = {
  id: "review-label",
  kind: "github",
  host: "github.com",
  owner: "octo",
  name: "meter",
  number: 8,
  headSha: LABEL,
  base: "main",
  branch: "fm/task-label",
  method: "squash",
  title: "fix: label the meter",
  at: Date.UTC(2026, 11, 24),
};
/** The approved change's note, held for its merge, and the turn that pushes a newer version. */
export const approvedThenPushed = async (later: string[], use?: () => boolean) => {
  let green = false;
  let labelGreen = false;
  const mergeReview: NonNullable<SetupExtras["mergeReview"]> = async () =>
    labelGreen
      ? { ok: true, text: "Merged #8 on GitHub.", receipt: { head: LABEL } }
      : {
          ok: false,
          text: "Cannot merge yet - a check is still running.",
          notGreen: true,
          stop: "checks",
        };
  const mergePullRequest = vi.fn<NonNullable<SetupExtras["mergePullRequest"]>>(
    async (_taskId, _guard, boundary) => {
      const head = at.tasks.get(at.taskId)?.delivery?.headSha ?? "";
      if (!green)
        return {
          ok: false,
          text: "Cannot merge yet - a check is still running.",
          notGreen: true,
          stop: "checks",
        };
      const withdrawn = boundary?.beforeDispatch(head);
      return withdrawn
        ? { ok: false, text: `Cannot merge: ${withdrawn}` }
        : { ok: true, text: "Merged #7 on GitHub.", receipt: { head } };
    },
  );
  const offered = await offerUnderDirection(later, false, {
    mergePullRequest,
    mergeReview,
    ...(use ? { use } : {}),
  });
  const { at, approval } = offered;
  const noteId = approval()?.card.id ?? "";
  const place = () => at.supervisor.cards.place(noteId);
  const run = async () => {
    await at.supervisor.settling.kept.runMergeAuthorization(at.taskId);
    await tick();
  };
  await endTurn(at.crewmate, at.taskId);
  expect(place()).toEqual(FOR_MERGE);
  return {
    ...offered,
    noteId,
    place,
    run,
    push: () => {
      at.setChecks("pending");
      seedDelivery(at.tasks, at.taskId, { headSha: PUSHED, prNumber: 7, ci: "pending" });
    },
    /** One more turn of the crewmate, which ends in a report as its close-out. */
    turn: async (during?: () => Promise<unknown>) => {
      await at.supervisor.steer.steerCrewmate(at.taskId, "Go on with the meter fix.");
      await tick();
      const answer = await during?.();
      await at.specs[0]?.onReport?.("The meter fix waits for its checks.");
      await endTurn(at.crewmate, at.taskId);
      return answer;
    },
    /** The crewmate's merge card for the pushed version, once its checks pass. */
    offerPushed: async (id = "merge-meter") => {
      at.setChecks("green");
      // Publishing the task's own story makes its own change the current one again, as open_change does.
      at.tasks.delivery.selectOwnChange(at.taskId, { number: 7, headSha: PUSHED });
      at.publish(2, PUSHED);
      seedDelivery(at.tasks, at.taskId, { ci: "green" });
      const answer = await at.call(
        { id },
        {
          did: ["Published the story on #7 and read it back."],
          ready: { revision: 2, title: "The meter reads true", head: PUSHED },
        },
      );
      await tick();
      return answer;
    },
    mergeNow: async () => {
      green = true;
      await run();
    },
    /** The captain's own click on the merge card of the task's other pull request, #8. */
    approveLabel: async () => {
      const own = at.tasks.get(at.taskId)?.delivery;
      seedDelivery(at.tasks, at.taskId, { mergeReviews: [LABEL_REVIEW] });
      await at.supervisor.steer.steerCrewmate(at.taskId, "Offer the label's merge too.");
      await tick();
      await at.specs[0]?.onCard?.({
        requiredActions: [],
        title: "Ready to merge the label",
        body: completionBody("<p>The label is ready.</p><p>CI is green on its head.</p>"),
        actions: [
          {
            id: "merge",
            default: true,
            effect: { kind: "merge", review: LABEL_REVIEW.id, after: "continue" },
          },
          { id: "not-now", label: "Not now" },
        ],
      });
      await tick();
      await endTurn(at.crewmate, at.taskId);
      const card = at.cards().find((entry) => entry.title === "Ready to merge the label");
      at.supervisor.cardActions.act(card?.id ?? "", "merge");
      await tick();
      expect(own?.mergeAuthorization?.card.id).toBe(noteId);
    },
    mergeLabel: async () => {
      labelGreen = true;
      await run();
    },
    /** Each time the captain's stack first showed one of the change's cards. */
    raised: () =>
      at.tasks
        .timeline(at.taskId)
        .filter((event) => event.kind === "card_raised")
        .map((event) => event.ref),
  };
};

/** What may change while a held note waits. */
export const NOTE_CHANGES = [
  "nothing",
  "the direction revised in the captain's words",
  "the direction revised without the captain's words",
  "the direction retired",
  "the merge question turned off",
  "the task set to ask first",
] as const;
/** One thing that may change while the note waits. */
export const changeAfter = (
  h: Awaited<ReturnType<typeof approvedThenPushed>>,
  change: (typeof NOTE_CHANGES)[number],
  turnOff: () => void,
) => {
  const { supervisor, tasks: record, taskId } = h.at;
  ({
    nothing: () => {},
    "the direction revised in the captain's words": () => {
      h.directions[0] = { ...TEST_DIRECTION, revision: 6 };
    },
    "the direction revised without the captain's words": () => {
      h.directions[0] = { ...TEST_DIRECTION, revision: 6, heard: undefined };
    },
    "the direction retired": () => {
      h.directions.shift();
    },
    "the merge question turned off": turnOff,
    "the task set to ask first": () => {
      const before = record.policiesOf(record.get(taskId));
      record.updateFields(taskId, { policies: { autonomy: false } }, "firstmate");
      supervisor.policiesChanged(taskId, { autonomy: false }, before);
    },
  })[change]();
};
