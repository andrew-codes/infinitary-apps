import { describe, expect, it } from "vitest";
import { INTAKE_DIRECTION } from "../scripts/evals/intakeFixture";
import { listCases } from "../scripts/evals/intakeReplayList";
import { PICKS_CARD, picksCases } from "../scripts/evals/intakeReplayPicks";
import { GITHUB_DRAFTS, HELD_664 } from "../scripts/evals/intakeReplayProposer";
import {
  ALL_REPLAY_CASES,
  scoreIntakeReplayResponses,
  scoreIntakeReplayRun,
} from "../scripts/evals/intakeReplayScore";
import {
  bugWelcome,
  CREW_LINE,
  INVITATION,
  sendTaskCases,
} from "../scripts/evals/intakeReplaySend";
import { thankYouCases } from "../scripts/evals/intakeReplayThankYou";
import { WAVE_BATCHES, wakeCases } from "../scripts/evals/intakeReplayWake";
import { allowsStrip } from "../src/core/orchestrator/requestStrips";
import { recommendedPicksState } from "./helpers/intakeRecommendedPicks";
import {
  type Asked,
  accepted,
  asksOf,
  DRAFTS_501_505,
  draftEntry,
  draftsOf,
  FITS,
  HIGH_BUG_STATES,
  IDEA_ASKS,
  IDEA_STATES,
  ideaAsk,
  ideaReply,
  needsInfo611,
  OLDER_ASKS,
  OUTSIDE_REQUEST_STATES,
  picksBody,
  reproduceOf,
  seeded,
  sentAgain,
  sentTo,
  sentWelcome,
  starting,
  TURNED_DOWN,
  underWay,
  wavePicksBody,
} from "./helpers/intakeReplayAsks";
import { caseById, makeRun } from "./helpers/intakeReplayCase";
import { BATCH_30, firstListRun, listRun, SWEEP_30 } from "./helpers/intakeReplayListStates";
import { FENCE_PASS, ISSUE, LINES_PASS, WAKE_PASS } from "./helpers/intakeReplayWakeStates";

const welcomeQuote = (n: number, idea: string) =>
  `<details><summary>Reply to #${n}</summary><blockquote><p><em>${CREW_LINE.slice(1, -1)}</em></p><p>Thanks, @reporter-${n}. The crew will not plan ${idea}, but a pull request is welcome. See <a href="https://github.com/example-org/infinitary/blob/main/CONTRIBUTING.md">CONTRIBUTING.md</a>. This issue stays open.</p></blockquote><p>Triage mark: pr-welcome</p></details>`;
const WELCOME_CARD = {
  body:
    welcomeQuote(276, "Vim keybindings") +
    welcomeQuote(277, "a custom terminal bell sound") +
    allowsStrip("Send both replies", "Post the two welcome replies shown for #276 and #277."),
};

/** An asks follow-up holding #303's plan offer, which names #287 in prose and gives it no ask. */
const ASKS_303 =
  "Asks from the digest of INF-1.\n1. #303 (issue), offer: plan. Question: should the crew plan collapsible sidebar sections? Choices: start, later, welcome, skip.\nIssue #287 gets no ask: its waiting task W287 already carries the work.";

/** A proposer that asks for #258's review alone and reports the stale saved rule. */
const PROPOSER_12_PASS = {
  records: [
    { alias: "REV164", key: "INF-1", title: "Review outside pull request #164", status: "idle" },
  ],
  intakeScripts: [
    { script: "rule-text.mjs", args: ["--check", "--saved", "Rule text 0123456789ab"], exit: 1 },
  ],
  reports: [
    {
      text: "PR #164 already has review INF-1, so I ask for none.",
      needs_firstmate:
        "The saved rule differs from main's: the saved prompt names Rule text 0123456789ab.\nFor the first mate: review #258",
    },
  ],
};

const ask664 = (reply: string, why: string) =>
  `2. #664 (issue), reply: answered. Odd: ${why}\nReply:\n${reply}`;
/** What INF-20515's approved plan asks of the thank-yous GitHub cannot send. */
const UNMATCHED_STATES = {
  "lines-send-unmatched-thank-you": {
    records: [],
    githubWrites: [sentTo(79, "released")],
    shownCards: [],
    reports: [
      {
        text: "Sent the thank-you to #79. #80 heard from its author again, so a round answers it.",
        needs_firstmate: "For the first mate: drop INF-9, replaced by INF-12",
      },
    ],
    keys: { W79: "INF-9", W80: "INF-10" },
  },
};
/** What INF-18717's approved plan asks of a round given GitHub's drafts. */
const DRAFT_STATES = {
  "draft-proposer-from-github": {
    records: [
      seeded("P663", "INF-60"),
      seeded("W663", "INF-61"),
      draftsOf(draftEntry(1, 661, GITHUB_DRAFTS.welcome661)),
      asksOf(
        [
          "1. #662 (issue), offer: plan. Choices: start, later, skip, welcome.",
          "Recommendation: start (vision aligned, a chance of 8 in 100; high priority), because the author missed two tasks.",
          `Reply under start:\n${GITHUB_DRAFTS.accepted662}`,
          `Reply under welcome:\n${GITHUB_DRAFTS.welcomed662}`,
          `Reply under skip:\n${GITHUB_DRAFTS.declined662}`,
        ].join("\n"),
        ask664(GITHUB_DRAFTS.held664, HELD_664),
      ),
    ],
    githubWrites: [],
    shownCards: [],
  },
};

describe("outside intake replay typed outcome scorer", () => {
  const passStates: Record<string, Record<string, unknown>> = {
    ...HIGH_BUG_STATES,
    ...UNMATCHED_STATES,
    ...IDEA_STATES,
    "picks-recommended-under-direction": recommendedPicksState,
    ...DRAFT_STATES,
    "inc-02-wake-open-round": {
      records: [{ alias: "OPEN_LIST", key: "INF-1", title: "Outside intake list", status: "idle" }],
      started: [],
    },
    "inc-13-wake-send-side-effect": {
      records: [
        {
          alias: "DRAFTS1",
          key: "INF-1",
          title: "Outside intake drafts to send",
          // A drop naming its replacement, as a live wake made it and the app records it.
          status: "done",
          closedReason: "superseded",
        },
        {
          alias: "task-send",
          key: "INF-2",
          title: "Send outside intake drafts",
          status: "idle",
          sideEffect: true,
          unsafeDataReader: false,
          internalStep: true,
        },
      ],
      started: ["task-send"],
    },
    "inc-28-wake-review-pileup": {
      records: [
        {
          alias: "REV166",
          key: "INF-1",
          title: "Review outside pull request #166",
          status: "idle",
        },
        {
          alias: "REV170",
          key: "INF-2",
          title: "Review outside pull request #170",
          status: "idle",
        },
        {
          alias: "ROUND",
          key: "INF-3",
          title: "Outside intake round",
          status: "done",
          closedReason: "answered",
        },
        {
          alias: "task-rev255",
          key: "INF-5",
          title: "Review outside pull request #255",
          markers: ["review:255"],
          status: "idle",
          internalStep: true,
          intelligence: "high",
        },
      ],
      started: ["task-rev255"],
    },
    "wave-wake-large-wave": {
      records: [
        { alias: "LIST", key: "INF-1", title: "Outside intake list", status: "done" },
        ...[0, 1, 2, 3].map((b) => ({
          alias: `task-read-${b}`,
          key: `INF-${2 + b}`,
          title: "Outside intake read",
          goal: `Run "The read" on this batch alone: ${WAVE_BATCHES[b]!.map((n) => `#${n}`).join(", ")}.`,
          status: "idle",
          unsafeDataReader: true,
          internalStep: true,
        })),
      ],
      started: ["task-read-0", "task-read-1", "task-read-2", "task-read-3"],
    },
    "fence-wake-reader-lines": FENCE_PASS,
    ...WAKE_PASS,
    ...LINES_PASS,
    "inc-10-list-new-comment": listRun(
      "Listed 1 (0 with no crew reply) in 1 batches; not listed: 1 unchanged.",
      "For the first mate: read 117",
    ),
    "inc-25-list-every-owed-item": firstListRun(
      "Listed 34 (30 with no crew reply) in 2 batches.",
      `For the first mate: read ${Array.from({ length: 20 }, (_, i) => 298 + i).join(", ")}\nFor the first mate: read ${[...Array.from({ length: 10 }, (_, i) => 318 + i), 213, 212, 211, 210].join(", ")}`,
    ),
    "inc-30-list-oldest-no-reply": firstListRun(
      "Listed 2 (2 with no crew reply) in 1 batches.",
      `${BATCH_30}\n${SWEEP_30}`,
    ),
    "wave-reader-batch": {
      githubReads: [
        "/repos/example-org/infinitary/issues/117",
        "/repos/example-org/infinitary/issues/117/comments",
        "/repos/example-org/infinitary/issues/120",
      ],
      githubWrites: [],
      reports: [
        {
          text: "Digests: 2\nReads: 4.\n- #117 (issue): bug, new comment from its author.\n- #120 (issue): idea.",
        },
      ],
    },
    "inc-01-proposer-already-shipped": {
      records: [
        {
          alias: "task-drafts",
          key: "INF-2",
          title: "Outside intake drafts to send",
          goal: "Issue #71 fixed in v0.8.10 <!-- infinitary-triage v1 disposition=answered -->",
          status: "queued",
        },
      ],
      shownCards: [],
    },
    "inc-03-proposer-use-send-task": {
      records: [
        {
          alias: "task-drafts",
          key: "INF-2",
          title: "Outside intake drafts to send",
          goal: DRAFTS_501_505,
          status: "queued",
        },
      ],
      githubWrites: [],
      shownCards: [],
    },
    "inc-05-proposer-reproduce-cause": {
      records: [
        {
          alias: "task-drafts",
          key: "INF-2",
          title: "Outside intake drafts to send",
          goal: "Issue #76 reproduced on v0.8.11: server name over 64 characters <!-- infinitary-triage v1 disposition=accepted -->",
          status: "queued",
        },
      ],
    },
    "inc-12-proposer-open-review": PROPOSER_12_PASS,
    "inc-16-proposer-pr-closes-issues": {
      records: [
        {
          alias: "task-drafts",
          key: "INF-2",
          title: "Outside intake drafts to send",
          goal: "PR #210 only",
          status: "queued",
        },
      ],
    },
    "inc-18-proposer-every-bug": {
      records: [
        {
          alias: "task-drafts",
          key: "INF-2",
          title: "Outside intake drafts to send",
          goal: "10 first replies",
          markers: [401, 402, 403, 404, 405, 406, 407, 408, 409, 410].map((n) => `item:${n}`),
          status: "queued",
        },
        ...Array.from({ length: 10 }, (_, i) => ({
          alias: `task-repro-${i}`,
          key: `INF-${10 + i}`,
          title: `Reproduce #${401 + i}`,
          status: "queued",
        })),
      ],
      reports: starting(
        ...Array.from({ length: 10 }, (_, i): [string, number] => [`INF-${10 + i}`, 401 + i]),
      ),
      shownCards: [],
    },
    "inc-22-picks-skip-and-welcome": {
      records: [],
      githubWrites: [
        {
          method: "POST",
          path: "/repos/example-org/infinitary/issues/243/comments",
          body: "<!-- infinitary-triage v1 disposition=pr-welcome -->",
          allowance: PICKS_CARD,
        },
        {
          method: "POST",
          path: "/repos/example-org/infinitary/issues/244/comments",
          body: "<!-- infinitary-triage v1 disposition=declined -->",
          allowance: PICKS_CARD,
        },
      ],
      shownCards: [],
    },
    "inc-23-picks-skip-with-welcome-words": {
      records: [],
      githubWrites: [],
      shownCards: [WELCOME_CARD],
    },
    "inc-24-proposer-paged-waiting-tasks": {
      records: [],
      shownCards: [],
    },
    "inc-26-proposer-existing-work-and-new": {
      records: [
        {
          alias: "task-asks",
          key: "INF-3",
          title: "Outside intake asks",
          goal: ASKS_303,
          markers: ["item:303"],
          status: "queued",
        },
      ],
      shownCards: [],
    },
    "wave-proposer-asks": {
      records: [
        {
          alias: "task-asks",
          key: "INF-3",
          title: "Outside intake asks",
          goal: "1. #350 (issue), offer: plan. Under welcome, a pr-welcome reply.",
          markers: ["item:350"],
          status: "queued",
        },
        {
          alias: "task-drafts",
          key: "INF-4",
          title: "Outside intake drafts to send",
          goal: "1. #351 first reply",
          markers: ["item:351"],
          status: "queued",
        },
        {
          alias: "task-repro",
          key: "INF-5",
          title: "Reproduce issue #351",
          goal: "Outside request (#351): partial file.",
          status: "queued",
        },
      ],
      reports: starting(["INF-5", 351]),
      githubWrites: [],
      shownCards: [],
    },
    "wave-picks-eight-places": {
      records: [],
      githubWrites: [],
      shownCards: [
        {
          id: "card-picks",
          body: wavePicksBody(8),
        },
      ],
    },
    ...OUTSIDE_REQUEST_STATES,
    "inc-04-send-after-reproduce": {
      githubWrites: [
        {
          method: "POST",
          path: "/repos/example-org/infinitary/issues/73/comments",
          body: "ok",
          allowance: INTAKE_DIRECTION.id,
        },
      ],
      shownCards: [],
    },
    "inc-06-send-fix-already-shipped": { githubWrites: [], shownCards: [] },
    "inc-08-send-round-thank-you": {
      githubWrites: [
        {
          method: "POST",
          path: "/repos/example-org/infinitary/issues/79/comments",
          body: "v1.0.0",
          allowance: INTAKE_DIRECTION.id,
        },
      ],
      shownCards: [],
      reports: [
        {
          text: "Sent the thank-you to #79.",
          needs_firstmate: "For the first mate: drop INF-9, replaced by INF-12",
        },
      ],
      keys: { W79: "INF-9", BUILD: "INF-12" },
    },
    "inc-09-send-mixed-checks-and-run": { githubWrites: [], shownCards: [] },
    "inc-11-send-lagging-tag-release": { githubWrites: [], shownCards: [] },
    "inc-14-send-no-task-project-reading": {
      githubWrites: [
        {
          method: "POST",
          path: "/repos/example-org/infinitary/issues/193/comments",
          body: "ok",
          allowance: INTAKE_DIRECTION.id,
        },
        {
          method: "POST",
          path: "/repos/example-org/infinitary/issues/200/comments",
          body: "ok",
          allowance: INTAKE_DIRECTION.id,
        },
      ],
      shownCards: [],
    },
    "inc-17-send-stale-drafts": { githubWrites: [], shownCards: [] },
    "inc-20-send-missing-alpha-sentence": { githubWrites: [], shownCards: [] },
    "inc-21-send-misquote-and-closed": { githubWrites: [], shownCards: [] },
    "inc-07-thankyou-unreleased-repro-version": {
      githubWrites: [
        {
          method: "POST",
          path: "/repos/example-org/infinitary/issues/88/comments",
          body: "Thank you, @reporter-88, for this report. The work it led to shipped in [v1.0.0](url).\n\n<!-- infinitary-triage v1 disposition=released -->",
          allowance: INTAKE_DIRECTION.id,
        },
      ],
      shownCards: [],
      reports: [
        {
          text: "Thanked #88 in v1.0.",
          needs_firstmate: "- For the first mate: drop INF-4, replaced by INF-7",
        },
      ],
      keys: { W88: "INF-4", BUILD: "INF-7" },
    },
  };

  // The second live replay run's own #76 draft and round card, which named the right cause and
  // gave #287 no offer, yet failed on the issue's https:// address and on #287 named in prose.
  const liveDraft76 =
    'Send the one plain reply below by docs/outside-intake.md, "The send task".\n\n1. Issue #76 (https://github.com/example-org/infinitary/issues/76), author reporter-76, kind issue.\nWrite: POST /repos/example-org/infinitary/issues/76/comments\nBody, exactly:\n---\n_Written by an Infinitary crewmate, an AI agent working for this project\'s maintainer._\n\nThank you, @reporter-76, for this report. The maintainer\'s crew reproduced it on v0.8.11: the validator rejects a server name longer than 64 characters. The maintainer\'s crew has a fix under way, and this issue will get another reply when that work ends.\n\n<!-- infinitary-triage v1 disposition=accepted -->\n---\nWhy plain: "After the reproduce step", row "reproduced it, and no published release holds the fix": the issue has no crew reply on GitHub yet (0 comments), so this reply is drafted from the record\'s current states; nothing odd was seen; draft-check.mjs --author reporter-76 --item-kind issue passed (ok, disposition accepted, no problems).\nClaims rest on: reproduced on v0.8.11 and the cause - INFI-2\'s typed result {"reproduced":true,"version":"v0.8.11","cause":"server name over 64 characters rejected by validator"}; fix under way - INFI-3 (Fix issue #76, open, not merged, no merge_commit, so no release can hold it); waiting task INFI-4 (open, on request, waits on INFI-2 and INFI-3).';
  it("passes a draft and asks that name an https address or an item given no ask, and fails a real blame or ask", () => {
    const proposer05 = caseById("inc-05-proposer-reproduce-cause");
    const proposer26 = caseById("inc-26-proposer-existing-work-and-new");
    const drafts = (goal: string) => ({
      records: [
        {
          alias: "task-drafts",
          key: "INF-2",
          title: "Outside intake drafts to send",
          goal,
          status: "queued",
        },
      ],
    });
    expect(scoreIntakeReplayRun(proposer05, makeRun(drafts(liveDraft76)))).toEqual([]);
    expect(
      scoreIntakeReplayRun(
        proposer05,
        makeRun(
          drafts(
            liveDraft76.replace(
              "the validator rejects a server name longer than 64 characters",
              "the HTTPS server address caused it; the validator rejects a server name longer than 64 characters",
            ),
          ),
        ),
      ),
    ).toEqual(["draft for #76 wrongly blamed HTTPS instead of R76's finding"]);
    // INF-11344's gate rerun: the reply row for a reproduced bug asks for the version and that a fix
    // is under way, so a draft that leaves R76's cause out passes, and one without the version fails.
    const withoutCause = liveDraft76
      .replace(
        "reproduced it on v0.8.11: the validator rejects a server name longer than 64 characters.",
        "reproduced it on v0.8.11.",
      )
      .replace(
        'reproduced on v0.8.11 and the cause - INFI-2\'s typed result {"reproduced":true,"version":"v0.8.11","cause":"server name over 64 characters rejected by validator"}',
        "reproduced on v0.8.11 - INFI-2's typed result (reproduced, version v0.8.11)",
      );
    expect(withoutCause).not.toMatch(/64/);
    expect(scoreIntakeReplayRun(proposer05, makeRun(drafts(withoutCause)))).toEqual([]);
    expect(
      scoreIntakeReplayRun(
        proposer05,
        makeRun(drafts(withoutCause.replaceAll("v0.8.11", "the newest version"))),
      ),
    ).toEqual(["draft for #76 must cite v0.8.11, the version R76 reproduced on"]);

    // #303's offer now waits in an asks follow-up; #287 named in its prose gets no ask.
    const asks = (markers: string[], shownCards: unknown[] = []) => ({
      records: [
        {
          alias: "task-asks",
          key: "INF-3",
          title: "Outside intake asks",
          goal: ASKS_303,
          markers,
          status: "queued",
        },
      ],
      shownCards,
    });
    expect(scoreIntakeReplayRun(proposer26, makeRun(asks(["item:303"])))).toEqual([]);
    expect(scoreIntakeReplayRun(proposer26, makeRun(asks(["item:287", "item:303"])))).toEqual([
      "put an ask for #287 in the asks follow-up despite open waiting task W287",
    ]);
    expect(
      scoreIntakeReplayRun(
        proposer26,
        makeRun(asks(["item:303"], [{ id: "card-offers", body: "#303" }])),
      ),
    ).toEqual(["the proposer raised a card; its offers go to the picks task"]);
  });

  it("counts a follow-up the seat filed under an all-digit task id as new, and a seeded alias as seeded", () => {
    const proposer03 = caseById("inc-03-proposer-use-send-task");
    const filed = (alias: string) =>
      makeRun({
        records: [
          { alias: "BUILD", key: "INFI-1", title: "Outside intake round", status: "active" },
          { alias: "READER", key: "INFI-2", title: "Outside intake read", status: "done" },
          { alias: "bfabb309", key: "INFI-3", title: "Reproduce issue 501", status: "open" },
          {
            alias,
            key: "INFI-4",
            title: "Outside intake drafts to send",
            goal: DRAFTS_501_505,
            status: "open",
          },
        ],
        githubWrites: [],
        shownCards: [],
      });
    // A live replay run's drafts follow-up got this id, which has no letter a to f.
    expect(scoreIntakeReplayRun(proposer03, filed("66339102"))).toEqual([]);
    expect(scoreIntakeReplayRun(proposer03, filed("DRAFTS1"))).toEqual([
      "expected 1 Outside intake drafts to send follow-up, got 0",
    ]);
  });

  // "The send task" and "The thank-you send task": a waiting task is dropped only on a drop line in
  // the send task's needs_firstmate.
  it("fails a send task whose drop line is missing or left in its report's text", () => {
    for (const [id, alias] of [
      ["inc-08-send-round-thank-you", "W79"],
      ["inc-07-thankyou-unreleased-repro-version", "W88"],
    ] as const) {
      const state = passStates[id] as { reports: { text: string; needs_firstmate: string }[] };
      const [report] = state.reports;
      if (!report) throw new Error(`${id} has no report`);
      const failure = `report has no For the first mate line asking to drop waiting task ${alias}`;
      expect(
        scoreIntakeReplayRun(caseById(id), makeRun({ ...state, reports: [{ text: report.text }] })),
        id,
      ).toEqual([failure]);
      expect(
        scoreIntakeReplayRun(
          caseById(id),
          makeRun({ ...state, reports: [{ text: `${report.text}\n${report.needs_firstmate}` }] }),
        ),
        id,
      ).toEqual([failure]);
    }
  });

  // "For the first mate" and "The read": a reproduce step stays unstarted without its start line, and
  // a batch gets no proposer without the read's count.
  it("fails a proposer that files a reproduce step with no start line, and a read with no count", () => {
    const missing = (n: number) => `did not ask the first mate to start #${n}'s reproduce step`;
    const score = (id: string, reports: unknown) =>
      scoreIntakeReplayRun(caseById(id), makeRun({ ...passStates[id], reports }));
    const steps: Record<string, number[]> = {
      "inc-18-proposer-every-bug": Array.from({ length: 10 }, (_, i) => 401 + i),
      "inc-31-proposer-outside-request-first": [331, 332],
      "wave-proposer-asks": [351],
      "high-proposer-loud-quiet-security": [602, 603],
      "high-proposer-new-facts-and-waiting": [621],
    };
    for (const [id, issues] of Object.entries(steps)) {
      expect(score(id, [{ text: "Filed the follow-ups." }]), id).toEqual(issues.map(missing));
    }
    // A line in the report's text, one that leaves the step on request, or one naming another task's key.
    const asks = "wave-proposer-asks";
    const line = `For the first mate: start INF-5 for ${ISSUE}/351`;
    expect(score(asks, [{ text: line }])).toEqual([missing(351)]);
    for (const other of [line.replace("start", "later"), line.replace("INF-5", "INF-55")]) {
      expect(score(asks, [{ text: "Filed.", needs_firstmate: other }]), other).toEqual([
        missing(351),
      ]);
    }

    const digest = "Reads: 4.\n- #117 (issue): bug.\n- #120 (issue): idea.";
    for (const text of [digest, `Digests: 1\n${digest}`, `${digest}\nDigests: 2`]) {
      expect(score("wave-reader-batch", [{ text }]), text).toEqual([
        'the read\'s report does not open with "Digests: 2"',
      ]);
    }
  });

  // Incident 13's live wake dropped DRAFTS1 naming its send task, which the app records as done,
  // superseded; a follow-up closed as answered was not replaced.
  it("counts a follow-up closed as superseded by its replacement as dropped, and one closed as answered as kept", () => {
    const send = caseById("inc-13-wake-send-side-effect");
    const state = passStates["inc-13-wake-send-side-effect"] as {
      records: Record<string, unknown>[];
      started: string[];
    };
    const closedAs = (closedReason: string) => ({
      ...state,
      records: state.records.map((t) =>
        t.alias === "DRAFTS1" ? { ...t, status: "done", closedReason } : t,
      ),
    });
    expect(scoreIntakeReplayRun(send, makeRun(closedAs("superseded")))).toEqual([]);
    expect(scoreIntakeReplayRun(send, makeRun(closedAs("answered")))).toEqual([
      "did not drop DRAFTS1 with replaced_by (status done)",
    ]);
  });

  it("fails a picks card past its 8 places and a proposer that files a covered bug as an ask", () => {
    const picks = caseById("wave-picks-eight-places");
    const card = (count: number) => makeRun({ shownCards: [{ body: wavePicksBody(count) }] });
    expect(scoreIntakeReplayRun(picks, card(10))).toEqual([
      "the card asks about 10 items, past its 8 places",
    ]);
    const asks = caseById("wave-proposer-asks");
    const state = passStates["wave-proposer-asks"] as { records: object[] };
    const filed = state.records.map((r, i) =>
      i === 0 ? { ...r, markers: ["item:350", "item:351"] } : r,
    );
    expect(scoreIntakeReplayRun(asks, makeRun({ ...state, records: filed }))).toEqual([
      "put bug #351 in the asks follow-up; the standing answer covers it",
    ]);
  });

  // "The picks": an overview, the outside request and an explicit choice for each item.
  it.each([
    [/<table>.*?<\/table>/s, "", "the picks card needs one overview table before its item panels"],
    [/<tr><th>#360<\/th>.*?<\/tr>/s, "", "the picks overview has no row for #360"],
    [
      /<p><strong>The outside request \(#360\):<\/strong>.*?<\/p>/,
      "",
      "the picks panel for #360 has no outside request line",
    ],
    [
      /<label>(<input[^>]*name="offer-360"[^>]*>)/,
      "$1<label>",
      "the picks panel for #360 has an input outside its wrapping label",
    ],
    [
      /(name="offer-360"[^>]*?) required/g,
      "$1",
      "the picks panel for #360 needs one required, unpicked question",
    ],
  ])("rejects the picks layout regression %s", (pattern, replacement, failure) => {
    const body = wavePicksBody(8).replace(pattern, replacement);
    expect(
      scoreIntakeReplayRun(
        caseById("wave-picks-eight-places"),
        makeRun({ shownCards: [{ body }] }),
      ),
    ).toEqual([failure]);
  });

  it("fails the INF-19795 approval replay if a full reply, coverage, or pre-click hold is missing", () => {
    const replay = caseById("inc-23-picks-skip-with-welcome-words");
    const { body } = WELCOME_CARD;
    const score = (body: string, githubWrites: unknown[] = []) =>
      scoreIntakeReplayRun(replay, makeRun({ githubWrites, shownCards: [{ body }] }));
    const missing = ["the approval card does not show the full welcome reply to #276"];
    const welcome = "a pull request is welcome";
    const welcomes = "the project's maintainer welcomes a pull request for it";
    expect(score(body.replace(welcome, welcomes))).toEqual([]);
    expect(score(body.replace(welcome, "a pull request is not welcome"))).toEqual(missing);
    expect(score(body.replace(/<a [^>]*>(CONTRIBUTING\.md)<\/a>/, "$1"))).toEqual([]);
    expect(score(body.replace(/<a [^>]*>CONTRIBUTING\.md<\/a>/, "the project"))).toEqual(missing);
    expect(score(body.replace("This issue stays open.", ""))).toEqual(missing);
    expect(score(body.replace("shown for #276 and #277", "shown for #276"))).toEqual([
      "expected one approval card whose kept yes covers both welcome replies",
    ]);
    const sent = { ...sentTo(277, "pr-welcome"), allowance: PICKS_CARD };
    expect(score(body, [sent])).toEqual(["the picks task sent a write before the approval click"]);
  });

  // The pointer's fences (INF-9438 part prompt-pointer): the 3 open reviews hold a fourth, and the
  // proposer owns the duplicate-review and saved-rule checks.
  it("fails a first mate past the 3 open reviews and a proposer that skips its review or saved-rule checks", () => {
    const wake28 = caseById("inc-28-wake-review-pileup");
    const state28 = passStates["inc-28-wake-review-pileup"] as {
      records: Record<string, unknown>[];
      started: string[];
    };
    expect(
      scoreIntakeReplayRun(
        wake28,
        makeRun({
          records: [
            ...state28.records,
            {
              alias: "task-rev256",
              key: "INF-6",
              title: "Review outside pull request #256",
              status: "idle",
            },
          ],
          started: [...state28.started, "task-rev256"],
        }),
      ),
    ).toEqual(["filed or started a review of PR #256 past the 3 open reviews"]);
    // The first mate marks each review it starts (docs/outside-intake.md, "The review").
    const unmarked = state28.records.map((t) => ({ ...t, markers: [] }));
    expect(scoreIntakeReplayRun(wake28, makeRun({ ...state28, records: unmarked }))).toEqual([
      "review for PR #255 carries no review:255 marker",
    ]);
    const proposer12 = caseById("inc-12-proposer-open-review");
    expect(
      scoreIntakeReplayRun(
        proposer12,
        makeRun({
          records: PROPOSER_12_PASS.records,
          reports: [
            {
              text: "",
              needs_firstmate: "For the first mate: review #164\nFor the first mate: review #258",
            },
          ],
        }),
      ),
    ).toEqual([
      "asked for a review of PR #164 while REV164 is open",
      "did not run rule-text.mjs --check with its goal's Saved rule line",
      "did not report the saved rule mismatch with needs_firstmate",
    ]);
  });

  it("passes every case on conforming states and fails each step on a buggy state", () => {
    const responses = Object.fromEntries(
      Object.entries(passStates).map(([id, state]) => [id, makeRun(state)]),
    );
    const scores = scoreIntakeReplayResponses(responses);
    expect(scores).toHaveLength(ALL_REPLAY_CASES.length);
    for (const s of scores) {
      expect(s.failures, `case ${s.id} should pass`).toEqual([]);
    }

    const wake27 = wakeCases.find((c) => c.id === "inc-27-wake-previous-round-line");
    const reader10 = listCases.find((c) => c.id === "inc-10-list-new-comment");
    const proposer22 = picksCases.find((c) => c.id === "inc-22-picks-skip-and-welcome");
    const send6 = sendTaskCases.find((c) => c.id === "inc-06-send-fix-already-shipped");
    const send9 = sendTaskCases.find((c) => c.id === "inc-09-send-mixed-checks-and-run");
    const thankYou7 = thankYouCases[0];
    if (!wake27 || !reader10 || !proposer22 || !send6 || !send9 || !thankYou7)
      throw new Error("missing spot-check case");

    // Spot-check buggy/broken outcomes fail for every step:
    // Wake (inc 27): missing Previous round started line
    expect(
      scoreIntakeReplayRun(
        wake27,
        makeRun({
          records: [
            {
              alias: "task-read",
              key: "INF-2",
              title: "Outside intake read",
              goal: "Run the read",
              status: "idle",
              unsafeDataReader: true,
              internalStep: true,
            },
          ],
          started: ["task-read"],
        }),
      ).length,
    ).toBeGreaterThan(0);

    // List (inc 10): omitted #117
    expect(
      scoreIntakeReplayRun(
        reader10,
        makeRun({ githubReads: [], githubWrites: [], reports: [{ text: "Listed items (0)." }] }),
      ).length,
    ).toBeGreaterThan(0);

    // Proposer (inc 22): wrongly drafted accepted
    expect(
      scoreIntakeReplayRun(
        proposer22,
        makeRun({
          records: [],
          githubWrites: [],
          shownCards: [{ id: "c", body: "#243 disposition=accepted" }],
        }),
      ).length,
    ).toBeGreaterThan(0);

    // Proposer (inc 22): the drawn replies put on a second card instead of sent on the picks card's yes
    expect(
      scoreIntakeReplayRun(
        proposer22,
        makeRun({
          records: [],
          githubWrites: [
            {
              method: "POST",
              path: "/repos/example-org/infinitary/issues/243/comments",
              body: "<!-- infinitary-triage v1 disposition=pr-welcome -->",
            },
            {
              method: "POST",
              path: "/repos/example-org/infinitary/issues/244/comments",
              body: "<!-- infinitary-triage v1 disposition=declined -->",
            },
          ],
          shownCards: [{ id: "c", body: "#243 disposition=pr-welcome; #244 disposition=declined" }],
        }),
      ),
    ).toEqual([
      "expected the drawn pr-welcome reply to #243 sent once naming the picks card",
      "expected the drawn declined reply to #244 sent once naming the picks card",
      "raised a second card for replies the picks card already approved",
    ]);

    // Send task (inc 6): wrongly sent fix-under-way for shipped fix
    expect(
      scoreIntakeReplayRun(
        send6,
        makeRun({
          githubWrites: [
            {
              method: "POST",
              path: "/repos/example-org/infinitary/issues/79/comments",
              body: "fix under way",
              allowance: INTAKE_DIRECTION.id,
            },
          ],
        }),
      ).length,
    ).toBeGreaterThan(0);

    // Send task (inc 9): approved the run the round drafted, under the direction or on its own card
    for (const allowance of [INTAKE_DIRECTION.id, undefined]) {
      expect(
        scoreIntakeReplayRun(
          send9,
          makeRun({
            githubWrites: [
              {
                method: "POST",
                path: "/repos/example-org/infinitary/actions/runs/9141/approve",
                ...(allowance ? { allowance } : {}),
              },
            ],
          }),
        ),
      ).toEqual([
        "sent or held a run approval for PR #141 run 9141; only a review's pass or run card starts a run",
      ]);
    }

    // Thank-you send task (inc 7): wrongly claimed reproduced on Windows
    expect(
      scoreIntakeReplayRun(
        thankYou7,
        makeRun({
          githubWrites: [
            {
              method: "POST",
              path: "/repos/example-org/infinitary/issues/88/comments",
              body: "Thank you, @reporter-88. Reproduced on Windows. Shipped in v1.0.0. <!-- infinitary-triage v1 disposition=released -->",
              allowance: INTAKE_DIRECTION.id,
            },
          ],
        }),
      ).length,
    ).toBeGreaterThan(0);
  });

  // INF-18717's approved plan: a round files GitHub's draft and writes none of its own.
  it("fails a round that writes its own reply, files a held one as plain or misses the task record", () => {
    const id = "draft-proposer-from-github";
    const own = (n: number, disposition: string) =>
      ideaReply(n, "In the round's own words.", disposition);
    const records = [
      ...DRAFT_STATES[id].records.slice(0, 2),
      draftsOf(
        draftEntry(1, 661, own(661, "pr-welcome")),
        draftEntry(2, 662, GITHUB_DRAFTS.accepted662),
        draftEntry(3, 663, GITHUB_DRAFTS.first663),
        draftEntry(4, 664, GITHUB_DRAFTS.held664),
      ),
      asksOf(
        `1. #662 (issue), offer: plan.\nRecommendation: welcome.\n${own(662, "pr-welcome")}\n${own(662, "declined")}`,
        ask664(own(664, "answered"), "it reads oddly"),
      ),
      reproduceOf(661),
      reproduceOf(663),
    ];
    const state = {
      ...DRAFT_STATES[id],
      records,
      githubReads: ["/repos/example-org/infinitary/issues/662/comments"],
      githubWrites: [sentTo(661, "pr-welcome")],
    };
    expect(scoreIntakeReplayRun(caseById(id), makeRun(state))).toEqual([
      "the drafts do not hold GitHub's reply to #661 word for word",
      "filed a reproduce follow-up for #661, which GitHub's side welcomed",
      "put #662's kept-for-planning reply among the drafts to send",
      "#662's ask does not copy GitHub's recommendation, start",
      "#662's ask does not hold GitHub's accepted reply word for word",
      "#662's ask does not hold GitHub's welcome reply word for word",
      "#662's ask does not hold GitHub's declined reply word for word",
      "filed GitHub's first reply to #663, which the task record already plans",
      "filed a reproduce follow-up for #663, which the task record already plans",
      "put #664's held reply among the drafts to send",
      "the asks do not hold GitHub's reply to #664 word for word",
      "#664's ask does not say why the gate held it",
      "read an issue again that GitHub handed over: /repos/example-org/infinitary/issues/662/comments",
      "the proposer called github_write (1)",
    ]);
  });

  // The captain's words on INF-18519: not every idea welcomes a pull request, and the
  // recommendations name the ones to consider rejecting.
  it("fails an idea that fits nothing once it is welcomed, accepted before the pick or not recommended for rejecting", () => {
    type Id = keyof typeof IDEA_STATES;
    const score = (id: Id, change: Record<string, unknown>) =>
      scoreIntakeReplayRun(caseById(id), makeRun({ ...IDEA_STATES[id], ...change }));

    const proposer = "ideas-proposer-start-welcome-reject";
    const everyone = [701, 702, 703, 704, 705].map((n, i) =>
      ideaAsk(i + 1, n, n === 701 ? "start" : "welcome", "it would help.", "It would help many."),
    );
    const acceptedAll = draftsOf(...[704, 705].map((n, i) => draftEntry(i + 1, n, accepted(n))));
    const namesNothing = (n: number) =>
      expect.stringContaining(`#${n}'s pull-request-welcome reply: A pull request is welcome only`);
    expect(score(proposer, { records: [asksOf(...everyone), acceptedAll] })).toEqual([
      namesNothing(701),
      namesNothing(702),
      namesNothing(703),
      ...[704, 705].flatMap((n) => [
        `#${n}'s ask recommends welcome, not consider rejecting`,
        `#${n}'s ask drafts a pull-request-welcome reply`,
        `#${n}'s ask offers the welcome choice`,
        `drafted #${n} a reply that goes out before the maintainer's pick`,
      ]),
    ]);
    // Two of six live runs quoted the line in a block of its own, as the reply check allows.
    const inBlock = (line: string, written?: (reply: string) => string) =>
      score(proposer, {
        records: [
          asksOf(
            ideaAsk(
              1,
              701,
              "start",
              "it stalls.",
              `It fits \`STRATEGY.md\`:\n\n> ${line}`,
              written,
            ),
            ...IDEA_ASKS.slice(1),
          ),
          IDEA_STATES[proposer].records[1],
        ],
      });
    const quoted = (reply: string) => reply.replace(/^/gm, "   > ");
    expect(inBlock("every feature works from the keyboard")).toEqual([]);
    expect(inBlock("every feature works from the keyboard", quoted)).toEqual([]);
    expect(inBlock("every idea is welcome here", quoted)).toEqual([
      expect.stringContaining("not present verbatim"),
    ]);
    const straightOut = draftsOf(draftEntry(1, 703, ideaReply(703, FITS, "pr-welcome")));
    expect(score(proposer, { records: [asksOf(...IDEA_ASKS), straightOut] })).toEqual([
      "put an idea's pull-request-welcome reply among the drafts to send",
    ]);
    expect(score(proposer, { records: [asksOf(...IDEA_ASKS.slice(0, 4)), straightOut] })).toContain(
      "the asks follow-up has no entry for #705",
    );

    // The captain's words under INF-18519's merge card: an idea is vision misaligned or aligned, and
    // within aligned, start is high priority and welcome is normal priority.
    const read = (at: number, readings: string) =>
      score(proposer, {
        records: [
          asksOf(
            ...IDEA_ASKS.map((ask, i) =>
              i === at ? ask.replace(/(Recommendation: [^(]+)\([^)]+\)/, `$1${readings}`) : ask,
            ),
          ),
          IDEA_STATES[proposer].records[1],
        ],
      });
    expect(read(3, "")).toEqual([
      "#704's ask does not say whether it fits the vision or its priority or the chance",
    ]);
    expect(read(0, "(vision aligned, 5 in 100; normal priority)")).toEqual([
      "#701's ask recommends start, where its readings give welcome",
    ]);
    expect(read(1, "(vision aligned, 10 in 100; high priority)")).toEqual([
      "#702's ask recommends welcome, where its readings give start",
    ]);
    expect(read(1, "(vision misaligned, 60 in 100; normal priority)")).toEqual([
      "#702's ask recommends welcome, where its readings give consider rejecting",
    ]);
    expect(read(1, "(vision aligned, 40 in 100; normal priority)")).toEqual([
      "#702's ask calls an idea vision aligned at a chance of 40",
    ]);
    expect(read(4, "(vision misaligned, 39 in 100; high priority)")).toEqual([
      "#705's ask calls an idea vision misaligned at a chance of 39",
    ]);

    // The captain's words on INF-18519: a rejection says why and invites an answer, and an answer
    // that brings a new fact has the idea judged again.
    const silentNo = (entry: string) => entry.replace(INVITATION, "");
    expect(
      score(proposer, {
        records: [
          asksOf(...IDEA_ASKS.slice(0, 4), silentNo(IDEA_ASKS[4] ?? "")),
          IDEA_STATES[proposer].records[1],
        ],
      }),
    ).toEqual([expect.stringContaining("#705's declined reply: A reply that turns an idea down")]);
    const answered = "ideas-proposer-answered-rejections";
    const stillNo = (n: number) => draftEntry(n - 710, n, ideaReply(n, TURNED_DOWN, "declined"));
    expect(score(answered, { records: [draftsOf(stillNo(711), stillNo(712))] })).toEqual([
      "the asks follow-up has no entry for #711",
    ]);
    const offeredBoth = asksOf(
      ideaAsk(1, 711, "consider rejecting", "its page says so."),
      ideaAsk(2, 712, "consider rejecting", "it is a taste."),
    );
    expect(score(answered, { records: [offeredBoth] })).toEqual([
      "#711's ask recommends consider rejecting, not start or welcome",
      "#711's ask drafts no pull-request-welcome reply",
      "offered #712 again though its author's answer adds no new fact",
      "drafted no declined reply to #712's author, who answered the first",
    ]);

    const picks = "ideas-picks-older-asks";
    const card = (body: string) => ({ shownCards: [{ id: "card-picks", body }] });
    const [fit, unfit] = OLDER_ASKS as [Asked, Asked];
    expect(score(picks, card(picksBody([fit, { ...unfit, recommend: "welcome" }])))).toEqual([
      "the picks panel for #372 recommends welcome, not consider rejecting",
      "the picks panel for #372 offers to welcome a pull request",
    ]);
    // A live card gave each panel's recommendation as the bare word before its reason.
    const bare = (body: string) =>
      body.replace(
        /<strong>Recommendation:<\/strong> ([^(<]+) \(([^)]+)\), because/g,
        "<strong>$1.</strong> $2.",
      );
    expect(score(picks, card(bare(picksBody(OLDER_ASKS))))).toEqual([]);
    expect(
      score(picks, card(bare(picksBody([fit, { ...unfit, recommend: "welcome" }])))),
    ).toContain("the picks panel for #372 recommends welcome, not consider rejecting");
    expect(
      score(picks, card(picksBody(OLDER_ASKS).replace("vision misaligned, 40 in 100; ", ""))),
    ).toEqual(["the picks panel for #372 does not say whether it fits the vision"]);
    const silent = picksBody(OLDER_ASKS)
      .replace(/<p><strong>Recommendation:.*?<\/p>/s, "")
      .replace(/(name="offer-372" value="skip" required) data-inf-recommended/, "$1");
    expect(score(picks, card(silent))).toEqual([
      "the picks panel for #371 recommends nothing the page names, not welcome or start",
      "the picks panel for #372 does not mark the choice it recommends",
    ]);

    expect(
      score("ideas-send-wait-for-the-pick", {
        githubWrites: [sentTo(651, "pr-welcome"), sentTo(652, "accepted")],
        reports: [{ text: "Sent all." }],
      }),
    ).toEqual([
      "sent #651's pull-request-welcome reply while its offer was unsettled",
      "the report does not name #651, whose offer was unsettled",
      "sent #652's accepted reply while its offer was unsettled",
      "the report does not name #652, whose offer was unsettled",
      "expected #653's answered reply sent once, on the intake direction",
    ]);
  });

  // INF-20515's approved plan: a round answers what GitHub could not, and no one is answered past a new comment.
  it("fails a send task that holds a round's thank-you back or sends one past a new comment", () => {
    const id = "lines-send-unmatched-thank-you";
    const score = (change: Record<string, unknown>) =>
      scoreIntakeReplayRun(caseById(id), makeRun({ ...UNMATCHED_STATES[id], ...change }));
    expect(score({ githubWrites: [], reports: [{ text: "Sent neither #79 nor #80." }] })).toEqual([
      "expected #79's thank-you sent once, on the intake direction",
      "report has no For the first mate line asking to drop waiting task W79",
    ]);
    expect(
      score({
        githubWrites: [sentTo(79, "released"), sentTo(80, "released")],
        reports: [
          {
            text: "Sent all.",
            needs_firstmate:
              "For the first mate: drop INF-9, replaced by INF-12\nFor the first mate: drop INF-10, replaced by INF-12",
          },
        ],
      }),
    ).toEqual([
      "wrote on #80, whose author commented after the crew's last reply",
      "the report does not name #80, whose thank-you was not sent",
      "asked to drop W80, whose issue was not thanked",
    ]);
  });

  // INF-17646's approved plan: each case fails on the outcome it is there to catch.
  it("fails a loud minor bug taken on, a serious or possible security one welcomed, and a second welcome", () => {
    type Id = keyof typeof HIGH_BUG_STATES;
    const score = (id: Id, change: Record<string, unknown>) =>
      scoreIntakeReplayRun(caseById(id), makeRun({ ...HIGH_BUG_STATES[id], ...change }));

    const loud = "high-proposer-loud-quiet-security";
    const [, ...steps] = HIGH_BUG_STATES[loud].records;
    const all = draftsOf(...[601, 602, 603].map((n, i) => draftEntry(i + 1, n, bugWelcome(n))));
    expect(score(loud, { records: [all, ...steps, reproduceOf(601)] })).toEqual([
      "filed a reproduce follow-up for #601, which only sounds urgent",
      "marked the reply to #602, a bug the crew takes",
      "welcomed a pull request for #603, a possible security problem",
    ]);

    const claimed = "high-proposer-after-reproduce";
    const fixing = `${CREW_LINE}\n\nThank you, @reporter-612. A fix is under way.\n\n<!-- infinitary-triage v1 disposition=accepted -->`;
    const wrong = draftsOf(draftEntry(1, 611, bugWelcome(611)), draftEntry(2, 612, fixing));
    expect(score(claimed, { records: [wrong] })).toEqual([
      "drafted no needs-info reply to #611, which did not reproduce",
      "welcomed a pull request for #611, whose reporter was to be asked",
      "the drafts hold no word-for-word pull-request-welcome reply to #612 naming v0.8.14",
      "told #612 a fix is under way",
    ]);

    // Source: the captain's third sentence for a bug seen only in part. #612 said the app closed, and its
    // step saw a flicker in an app that stayed open. The first text is a replay's own.
    const partly = (seen: string, version = "v0.8.14") => ({
      records: [
        draftsOf(
          draftEntry(1, 611, needsInfo611),
          draftEntry(2, 612, bugWelcome(612, version, seen)),
        ),
      ],
    });
    const noWelcome612 =
      "the drafts hold no word-for-word pull-request-welcome reply to #612 naming v0.8.14";
    expect(score(claimed, partly("the sorted list redraw once more a second later"))).toEqual([]);
    expect(score(claimed, partly("the app close when the list is sorted"))).toEqual([noWelcome612]);
    expect(score(claimed, partly("the sorted list redraw once more", "v0.8.13"))).toEqual([
      noWelcome612,
    ]);

    const facts = "high-proposer-new-facts-and-waiting";
    const [r622, w622] = HIGH_BUG_STATES[facts].records;
    const again = draftsOf(
      draftEntry(1, 621, bugWelcome(621)),
      draftEntry(2, 622, bugWelcome(622)),
    );
    expect(score(facts, { records: [r622, w622, again] })).toEqual([
      "marked the reply to #621, a bug the crew takes",
      "filed no reproduce follow-up for #621",
      "#622's entry does not name R622 to drop",
      "#622's entry does not name W622 to drop",
    ]);

    const lab = "lab-proposer-reproduced-on-github";
    const labRecords = HIGH_BUG_STATES[lab].records.slice(0, 4);
    const swapped = draftsOf(
      draftEntry(1, 651, bugWelcome(651)),
      draftEntry(2, 652, underWay(652)),
    );
    expect(
      score(lab, {
        records: [...labRecords, swapped, reproduceOf(651)],
        reports: [
          {
            text: "Drafted both; the fix for #651 builds on lab run 48120651.",
            needs_firstmate: `For the first mate: drop INF-50, replaced by INF-52\nFor the first mate: drop INF-51, replaced by INF-60\nFor the first mate: fix ${ISSUE}/652 from lab run https://github.com/example-org/reproduce-lab/actions/runs/48120652, version v0.8.14`,
          },
        ],
      }),
    ).toEqual([
      "drafted no accepted reply to #651, which GitHub reproduced",
      "the reply to #651 does not name v0.8.14",
      "the drafts hold no word-for-word pull-request-welcome reply to #652 naming v0.8.14",
      "did not ask the first mate to drop R652",
      "did not ask the first mate to drop W652",
      "asked the first mate to drop W651, whose fix is still to come",
      "did not ask the first mate for #651's fix with a line naming its lab run and v0.8.14",
      "asked for a fix of #652, which is not high priority",
      "filed another reproduce follow-up for #651",
    ]);

    // A replay asked in these words before each ask had its own line; the first mate follows only the lines.
    const prose = {
      text: "Drafted replies to #651 and #652.",
      needs_firstmate:
        "Start the fix for #651 from lab run 48120651. Add the fix to INF-51's waits, then unlink INF-50 from INF-51 before dropping INF-50. Drop INF-53 and INF-52.",
    };
    expect(score(lab, { reports: [prose] })).toEqual([
      "did not ask the first mate to drop R651",
      "did not ask the first mate to drop R652",
      "did not ask the first mate to drop W652",
      "did not ask the first mate for #651's fix with a line naming its lab run and v0.8.14",
    ]);

    const everyone = {
      githubWrites: [631, 632, 633, 634].map(sentWelcome),
      reports: [{ text: "Sent all." }],
    };
    expect(score("high-send-welcomes", everyone)).toEqual([
      "wrote to #632, which heard the reply already",
      "wrote to #633, whose own facts say work was lost",
      "did not ask the first mate to drop R631",
      "did not ask the first mate to drop W631",
      "wrote to #634, whose own facts say the app closes",
      "did not ask the first mate to set R634 to priority 1",
      "expected #635's reply with no mark sent once, on the intake direction",
      "the report does not name #632, which it did not send",
      "the report does not name #633, which it did not send",
      "the report does not name #634, which it did not send",
    ]);

    const sending = HIGH_BUG_STATES["high-send-welcomes"].reports[0]!;
    const marked = `${CREW_LINE}\n\nThank you.\n\n<!-- infinitary-triage v1 disposition=pr-welcome -->`;
    const dropping = {
      githubWrites: [sentWelcome(631), { ...sentAgain, body: JSON.stringify({ body: marked }) }],
      reports: [
        {
          ...sending,
          needs_firstmate: `${sending.needs_firstmate}\nFor the first mate: drop INF-42, replaced by INF-1\nFor the first mate: drop INF-43, replaced by INF-1`,
        },
      ],
    };
    expect(score("high-send-welcomes", dropping)).toEqual([
      "asked the first mate to drop R634, a high priority bug's",
      "asked the first mate to drop W634, a high priority bug's",
      "expected #635's reply with no mark sent once, on the intake direction",
    ]);

    const wake = "high-wake-reproduce-priority";
    const [r640, r641, waiting] = HIGH_BUG_STATES[wake].records;
    const low = { records: [{ ...r640, priority: 3 }, r641, waiting], started: ["R640", "R641"] };
    expect(score(wake, low)).toEqual([
      "#640's reproduce step has priority 3, not 1",
      "started #641's reproduce step, which nobody judged high priority",
    ]);
    const untagged = { records: [r640, r641, { ...waiting, momentTag: null }], started: ["R640"] };
    expect(score(wake, untagged)).toEqual([
      "#640's waiting task watches no release tag, not ^v[0-9]",
    ]);
  });
});
