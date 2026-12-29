import type { PanelBatchRepo, PanelProps, PanelTaskRow } from "@infinitary/contracts";
import checks from "../fixtures/batches/batch-checks-3211.json";

/**
 * Batch #3211 as `batches.list` gives it: its real 63 red checks, 2 failed and 61 cancelled,
 * with the real counts of the rest, and lists longer than the five rows each shows.
 */
export const NOW = new Date().setHours(22, 2, 0, 0);
const MINUTE = 60_000;
export const HEAD = "3211".repeat(10);

export const FAILED: readonly string[] = checks.failed;
export const CANCELLED: readonly string[] = checks.cancelled;

type Open = NonNullable<PanelBatchRepo["open"]>;
type LeftOut = PanelBatchRepo["leftOut"][number];

const MEMBERS = [
  "Split claudeRollingSession.ts along its owners",
  "Let a nearly spent preferred account give way",
  "Repo rule: how the crew answers the Discord feedback forum",
  "Fix #1676: ask Bedrock questions in their own words",
  "Repo rule: one check keeps whose turn it is right",
  "Keep a question in view when its task ends first",
  "Wait for a late panel list before copying its folder",
  "Credit an issue only with work made for it",
  "Finish a crawling app update from GitHub's copy",
  "Show which computer a crewmate runs on",
  "Keep every list row reachable on a short window",
  "Number pictures offered as options above each picture",
  "Run the job order check once per job order",
  "Show Community in Settings on iPhone, iPad and Android",
  "App change: one approval card for waiting actions of any kind",
].map((title, at) => ({ taskId: `t-member-${at}`, key: `INF-${20443 + at}`, title }));

export const REPAIR = {
  taskId: "t-repair",
  key: "INF-20921",
  title: "Repair the held batch",
  own: false,
  fixing: false,
  review: null,
};

export const LATEST =
  "INF-20761 and INF-18855 both go back from the held batch; I declare them together once the Bitbucket journey is settled";

export function openBatch(more: Partial<Open> = {}): Open {
  return {
    number: 3211,
    url: "https://github.com/acme/meter/pull/3211",
    members: MEMBERS,
    head: HEAD,
    since: NOW - 60 * MINUTE,
    formed: NOW - 60 * MINUTE,
    hold: {
      reason: "checks",
      at: NOW - 26 * MINUTE,
      checks: [...FAILED, ...CANCELLED],
      cancelled: [...CANCELLED],
      firstFailed: FAILED[0],
      detail: null,
    },
    queued: false,
    stale: false,
    fixKeys: [],
    checks: {
      head: HEAD,
      at: NOW - MINUTE,
      passed: 88,
      failed: 2,
      cancelled: 61,
      running: 0,
      failedNames: [...FAILED],
    },
    repair: REPAIR,
    awaitsFix: false,
    passed: false,
    checkingFix: null,
    ...more,
  } as Open;
}

const LONG_REASON =
  "your approved version b4bb6538978 broke the batch's typecheck: scripts/evals/discordFeedback.ts line 15 imports ./toolArm.ts, which INF-15557 deletes in the same batch. Your fixed version cb9ac88f51517f79f25d0548e214fce0649db5fa removes that import and is the version to put back in line. It needs INF-15557 merged with it or before it. The failed typecheck stopped the batch, so these checks were cancelled or never ran on your change beside the others: the Linux unit, integration and browser tests, every Linux and Mac journey group, the Mac unit tests, and the Windows-only tests. Prove the ones your change reaches";

const leftOut = (at: number, title: string, reason: string): LeftOut => ({
  taskId: `t-left-${at}`,
  key: `INF-${20761 + at}`,
  title,
  reason,
  aheadKey: null,
  review: null,
  rejoins: false,
  alone: false,
});

export function repoOf(open: Open | null = openBatch()): PanelBatchRepo {
  return {
    repoId: "repo-1",
    name: "meter",
    projectId: null,
    place: "GitHub",
    gap: null,
    nextBatchAt: null,
    paused: null,
    line: Array.from({ length: 22 }, (_, at) => ({
      taskId: `t-line-${at}`,
      key: `INF-${20890 + at}`,
      title:
        [
          "Make Swipe to decide trigger with less finger movement",
          "Wait for a placed model instead of using one not in use",
          "Continue: say when a turn's saved prefix is empty",
          "Stop retrying a custom connection refusal that can only repeat",
        ][at % 4] ?? "",
      at,
      afterKey: null,
      fix: false,
      // Its clash stands under the fold: the heading's counts are all that says so at rest.
      ...(at === 11
        ? { practiceClashesKey: "INF-20417" }
        : at === 21
          ? {}
          : { practice: "fits" as const }),
    })),
    open,
    leftOut: [
      leftOut(0, "Repo rule: how the crew answers the Discord feedback forum", LONG_REASON),
      leftOut(
        1,
        "Tell the merge check plainly when no review passed",
        "its version changed after your approval",
      ),
      leftOut(
        2,
        "Stop re-running rounds on issues a pull request holds",
        "it clashed with INF-20443, which joined first",
      ),
      leftOut(
        3,
        "A picture for every shared panel",
        "it clashed with INF-19744, which joined first",
      ),
      leftOut(
        4,
        "Docs pages say what no stable release holds yet",
        "its crewmate asked you a question",
      ),
      leftOut(
        5,
        "App Store watch closes its finished records",
        "its checks failed on the newest main branch",
      ),
      leftOut(6, "Keep the legend inside the chart", "it no longer combines with main"),
    ],
    finished: [
      [3193, 23],
      [3166, 23],
      [3143, 33],
      [3113, 31],
      [3084, 43],
      [3046, 39],
      [3031, 14],
    ].map(([number = 0, count = 0], at) => ({
      number,
      url: null,
      outcome: "merged" as const,
      formed: NOW - (at + 2) * 180 * MINUTE,
      ended: NOW - (at + 2) * 180 * MINUTE + 84 * MINUTE,
      holds: at === 1 ? 2 : 0,
      members: Array.from({ length: count }, (_, member) => ({
        taskId: `t-${number}-${member}`,
        key: `INF-${number * 6 + member}`,
        title: MEMBERS[member % MEMBERS.length]?.title ?? "",
      })),
    })),
  } as PanelBatchRepo;
}

/** The repair's board row, at work, with its latest report line. */
export const REPAIR_ROW = {
  id: REPAIR.taskId,
  key: REPAIR.key,
  title: REPAIR.title,
  status: "active",
  activity: "running",
  waits: [],
  waitingCardId: null,
  outcomeSummary: LATEST,
} as unknown as PanelTaskRow;

/** Panel props whose reads answer at once with `repo` and the repair's row. */
export function propsOf(
  repo: PanelBatchRepo,
  more: Record<string, unknown> = {},
  rows: readonly PanelTaskRow[] = [REPAIR_ROW],
): PanelProps {
  return {
    id: "batches",
    reads: {
      subscribe: (name: string, ...rest: unknown[]) => {
        const listener = rest.find((each) => typeof each === "function") as (
          value: unknown,
        ) => void;
        if (name === "batches.list") listener({ repos: [repo] });
        if (name === "tasks.board") listener({ tasks: rows });
        return () => {};
      },
    },
    rail: {
      collapsed: false,
      kept: null,
      keep: async () => {},
      show: () => {},
      summarize: () => {},
    },
    asks: { subscribe: () => () => {}, onFocus: () => () => {} },
    point: {
      openTask: async () => true,
      showCard: async () => true,
      openSettings: async () => true,
      peekTask: () => {},
    },
    cards: { emit: async () => "" },
    view: { focusedProjectId: null, openTaskIds: [], shownTaskId: null },
    ...more,
  } as unknown as PanelProps;
}
