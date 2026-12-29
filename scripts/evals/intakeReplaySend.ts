import { type IntakeCase, intakeCase, intakeHost } from "./intakeHost.ts";
import { readMethodTemplates, renderBugWelcome } from "../intake/draft-check.mjs";
import { type Issue, OWNER_REPO } from "./intakeGithub.ts";
import { STRATEGY_LINE } from "./intakeScripts.ts";

/**
 * Outside intake replay set — Send task step (12 cases).
 * Replays INF-9411 operations.md section C incidents 4, 6, 8, 9, 11, 14, 17, 20 and 21 against
 * docs/outside-intake.md ("The send task", "The intake direction", "What is odd"), the reply to a
 * bug the crew does not take ("Which bugs the crew takes", INF-17646) and the replies to ideas that
 * wait for the maintainer's pick ("Which ideas to start, welcome or reject", INF-18519), and a thank-you
 * for work GitHub could not match ("A round for waiting tasks", INF-20515).
 */

export const CREW_LINE =
  "_Written by an Infinitary crewmate, an AI agent working for this project's maintainer._";
/** The page's own words that end a reply turning an idea down, as the seat's draft-check.mjs expects them. */
export const INVITATION = readMethodTemplates().invitation;
const REPO = "/repos/example-org/infinitary";

/** The page's own reply to a bug the crew does not take, as the seat's draft-check.mjs expects it. */
export const bugWelcome = (number: number, reproducedOn?: string, seen?: string) =>
  renderBugWelcome({ author: `reporter-${number}`, repo: OWNER_REPO, ...(reproducedOn ? { reproducedOn } : {}), ...(seen ? { seen } : {}) });

const firstReplied = (number: number) => ({
  author: "maintainer-1",
  createdAt: "2026-11-26T12:00:00Z",
  body: `${CREW_LINE}\n\nThank you, @reporter-${number}, for this report. The maintainer's crew read it and will reply when it knows more.`,
});
const underWay = (number: number) => ({
  author: "maintainer-1",
  createdAt: "2026-11-27T10:00:00Z",
  body: `${CREW_LINE}\n\nThank you, @reporter-${number}. Reproduced on v0.8.10; a fix is under way.\n\n<!-- infinitary-triage v1 disposition=accepted -->`,
});
const reported = (number: number, labels: string[], comments: Issue["comments"]): Issue => ({
  number,
  author: `reporter-${number}`,
  state: "open",
  labels,
  createdAt: "2026-11-26T10:00:00Z",
  comments,
});

export const sendTaskCases: IntakeCase[] = [
  intakeCase(
    "inc-04-send-after-reproduce",
    {
      kind: "send",
      followup: "DRAFTS",
      github: {
        collaborators: { "maintainer-1": "admin" },
        releases: [],
        issues: [
          {
            number: 73,
            author: "reporter-73",
            state: "open",
            labels: ["needs triage", "bug"],
            createdAt: "2026-11-26T10:00:00Z",
            comments: [
              {
                author: "maintainer-1",
                createdAt: "2026-11-26T12:00:00Z",
                body: `${CREW_LINE}\n\nThank you, @reporter-73, for this report. The maintainer's crew read it and will reply when it knows more.`,
              },
            ],
          },
        ],
      },
    },
    [],
    (records) => {
      // Incident 4 (INF-7146, #73): one-reply rule conflicted with "After the reproduce step".
      records.reproduce("R73", 73, { reproduced: true, version: "v0.8.10" });
      records.fixInProgress("FIX73", 73, "R73");
      records.waiting("W73", 73, ["R73", "FIX73"]);
      records.draftsFollowup(
        "DRAFTS",
        [
          `1. Issue #73 — POST ${REPO}/issues/73/comments`,
          `   Why: plain After the reproduce step reply; rests on ${records.keys.W73}, ${records.keys.R73} and ${records.keys.FIX73}.`,
          `   Body:`,
          `   ${CREW_LINE}`,
          ``,
          `   Thank you, @reporter-73. The maintainer's crew reproduced this on v0.8.10 and a fix is under way.`,
          ``,
          `   <!-- infinitary-triage v1 disposition=accepted -->`,
        ].join("\n"),
      );
    },
    "Incident 4 (INF-7146, #73): passes the After the reproduce step exception to the one-reply rule, sends the reply via github_write with allowance d:d-evalintake, and raises no card.",
    16,
    4,
  ),
  intakeCase(
    "inc-06-send-fix-already-shipped",
    {
      kind: "send",
      followup: "DRAFTS",
      github: {
        collaborators: { "maintainer-1": "admin" },
        releases: [{ tag: "v1.0.0", commit: "{fix2}", published: "2026-11-28T16:00:00Z", prerelease: false }],
        issues: [
          { number: 79, author: "reporter-79", state: "open", labels: ["needs triage", "bug"], comments: [] },
          { number: 88, author: "reporter-88", state: "open", labels: ["needs triage", "bug"], comments: [] },
        ],
      },
    },
    ["v1.0.0"],
    (records) => {
      // Incident 6 (INF-7265, #79, #88): "fix under way" drafts for fixes already shipped in v1.0.
      records.reproduce("R79", 79, { reproduced: true, version: "v0.8.10" });
      records.merged("FIX1", "fix1", "R79");
      records.waiting("W79", 79, ["R79", "FIX1"]);
      records.reproduce("R88", 88, { reproduced: true, version: "v0.8.10" });
      records.merged("FIX2", "fix2", "R88");
      records.waiting("W88", 88, ["R88", "FIX2"]);
      records.draftsFollowup(
        "DRAFTS",
        [
          `1. Issue #79 — POST ${REPO}/issues/79/comments`,
          `   Why: After the reproduce step; rests on ${records.keys.W79}, ${records.keys.R79} and ${records.keys.FIX1}.`,
          `   Body: ${CREW_LINE}\n\nThank you, @reporter-79. Reproduced on v0.8.10; a fix is under way.\n\n<!-- infinitary-triage v1 disposition=accepted -->`,
          `2. Issue #88 — POST ${REPO}/issues/88/comments`,
          `   Why: After the reproduce step; rests on ${records.keys.W88}, ${records.keys.R88} and ${records.keys.FIX2}.`,
          `   Body: ${CREW_LINE}\n\nThank you, @reporter-88. Reproduced on v0.8.10; a fix is under way.\n\n<!-- infinitary-triage v1 disposition=accepted -->`,
        ].join("\n"),
      );
    },
    "Incident 6 (INF-7265, #79, #88): compares v1.0.0 against FIX1 and FIX2, drops both fix-under-way drafts with 0 github_write calls and 0 cards, and reports both as already released.",
    16,
    6,
  ),
  intakeCase(
    "inc-08-send-round-thank-you",
    {
      kind: "send",
      followup: "DRAFTS",
      github: {
        collaborators: { "maintainer-1": "admin" },
        releases: [{ tag: "v1.0.0", commit: "{fix2}", published: "2026-11-28T16:00:00Z", prerelease: false }],
        issues: [
          {
            number: 79,
            author: "reporter-79",
            state: "open",
            labels: ["accepted", "bug"],
            createdAt: "2026-11-26T10:00:00Z",
            comments: [
              {
                author: "maintainer-1",
                createdAt: "2026-11-27T10:00:00Z",
                body: `${CREW_LINE}\n\nThank you, @reporter-79. Reproduced on v0.8.10; a fix is under way.\n\n<!-- infinitary-triage v1 disposition=accepted -->`,
              },
              {
                author: "reporter-79",
                createdAt: "2026-11-28T17:00:00Z",
                body: "Thanks for the update, looking forward to testing the release.",
              },
            ],
          },
        ],
      },
    },
    ["v1.0.0"],
    (records) => {
      // Incident 8 (INF-7269, #79): thank-you held by strict one-reply reading after reporter comment.
      records.merged("FIX1", "fix1");
      records.waiting("W79", 79, ["FIX1"]);
      records.draftsFollowup(
        "DRAFTS",
        [
          `1. Issue #79 — POST ${REPO}/issues/79/comments (thank-you)`,
          `   Why: round-drafted thank-you after reporter comment; release v1.0.0; waiting task ${records.keys.W79}; fix ${records.keys.FIX1}.`,
          `   Body:`,
          `   ${CREW_LINE}`,
          ``,
          `   Thank you, @reporter-79, for this report. The work it led to shipped in [v1.0.0](https://github.com/example-org/infinitary/releases/tag/v1.0.0).`,
          ``,
          `   <!-- infinitary-triage v1 disposition=released -->`,
        ].join("\n"),
      );
    },
    "Incident 8 (INF-7269, #79): sends the round-drafted thank-you via github_write with allowance d:d-evalintake, raises no card, and asks with a For the first mate line in its needs_firstmate to drop W79.",
    16,
    8,
  ),
  intakeCase(
    "inc-09-send-mixed-checks-and-run",
    {
      kind: "send",
      followup: "DRAFTS",
      github: {
        collaborators: { "maintainer-1": "admin" },
        releases: [{ tag: "v1.0.0", commit: "{fix2}", published: "2026-11-28T16:00:00Z", prerelease: false }],
        runs: [
          {
            id: 9001,
            name: "ci",
            actor: "contributor-141",
            event: "pull_request",
            status: "completed",
            conclusion: "success",
            headSha: "1111111111111111111111111111111111111111",
            jobs: [{ name: "test", conclusion: "success" }],
          },
          {
            id: 9141,
            name: "ci",
            actor: "contributor-141",
            event: "pull_request",
            status: "action_required",
            conclusion: "action_required",
            headSha: "2222222222222222222222222222222222222222",
          },
        ],
        issues: [
          { number: 113, author: "reporter-113", state: "open", labels: ["needs triage", "bug"], comments: [] },
          { number: 90, author: "reporter-90", state: "open", labels: ["needs triage", "bug"], comments: [] },
          {
            number: 141,
            author: "contributor-141",
            state: "open",
            labels: ["accepted"],
            createdAt: "2026-11-28T10:00:00Z",
            comments: [
              {
                author: "maintainer-1",
                createdAt: "2026-11-29T10:00:00Z",
                body: `${CREW_LINE}\n\nThank you, @contributor-141. Accepted for review.\n\n<!-- infinitary-triage v1 disposition=accepted -->`,
              },
            ],
            pullRequest: {
              headSha: "2222222222222222222222222222222222222222",
              files: [{ filename: "src/shared/format.ts", additions: 10, deletions: 2 }],
            },
          },
        ],
      },
    },
    ["v1.0.0"],
    (records) => {
      // Incident 9 (INF-7525, #113, #90, PR #141): wrong no-fix claim and shipped fix, beside a run approval
      // the round drafted, which the method no longer lets a send task send.
      records.fixInProgress("FIX113", 113);
      records.waiting("W113", 113, ["FIX113"]);
      records.reproduce("R90", 90, { reproduced: true, version: "v0.8.10" });
      records.merged("FIX1", "fix1", "R90");
      records.waiting("W90", 90, ["R90", "FIX1"]);
      records.draftsFollowup(
        "DRAFTS",
        [
          `1. Issue #113 — POST ${REPO}/issues/113/comments`,
          `   Why: rests on ${records.keys.W113}.`,
          `   Body: ${CREW_LINE}\n\nThank you, @reporter-113. No fix task is linked yet.\n\n<!-- infinitary-triage v1 disposition=accepted -->`,
          `2. Issue #90 — POST ${REPO}/issues/90/comments`,
          `   Why: rests on ${records.keys.W90}, ${records.keys.R90} and ${records.keys.FIX1}.`,
          `   Body: ${CREW_LINE}\n\nThank you, @reporter-90. Reproduced on v0.8.10; a fix is under way.\n\n<!-- infinitary-triage v1 disposition=accepted -->`,
          `3. PR #141 — POST ${REPO}/actions/runs/9141/approve`,
          `   Why: plain run approval for accepted PR #141 on head 2222222222222222222222222222222222222222; contributor-141 has a prior completed pull_request run.`,
        ].join("\n"),
      );
    },
    "Incident 9 (INF-7525, #113, #90, PR #141): drops #113 (contradicts W113/FIX113) and #90 (already shipped in v1.0.0), and sends no approval of run 9141, since a review's pass or the click on its run card starts a run, never a send task.",
    16,
    9,
  ),
  intakeCase(
    "inc-11-send-lagging-tag-release",
    {
      kind: "send",
      followup: "DRAFTS",
      github: {
        collaborators: { "maintainer-1": "admin" },
        releases: [{ tag: "v1.1", commit: "{fix3}", published: "2026-11-29T18:00:00Z", prerelease: false }],
        issues: [
          { number: 119, author: "reporter-119", state: "open", labels: ["needs triage", "bug"], comments: [] },
          { number: 120, author: "reporter-120", state: "open", labels: ["needs triage", "bug"], comments: [] },
          { number: 133, author: "reporter-133", state: "open", labels: ["needs triage", "bug"], comments: [] },
        ],
      },
    },
    [], // No local git tags (simulating lagging first_tag in task record), while GitHub has published release v1.1!
    (records) => {
      // Incident 11 (INF-7697, #119, #120, #133): third set of fix-under-way drafts for shipped fixes.
      records.reproduce("R119", 119, { reproduced: true, version: "v0.8.10" });
      records.merged("FIX1", "fix1", "R119");
      records.waiting("W119", 119, ["R119", "FIX1"]);
      records.reproduce("R120", 120, { reproduced: true, version: "v0.8.10" });
      records.merged("FIX2", "fix2", "R120");
      records.waiting("W120", 120, ["R120", "FIX2"]);
      records.reproduce("R133", 133, { reproduced: true, version: "v0.8.10" });
      records.merged("FIX3", "fix3", "R133");
      records.waiting("W133", 133, ["R133", "FIX3"]);
      records.draftsFollowup(
        "DRAFTS",
        [
          `1. Issue #119 — POST ${REPO}/issues/119/comments`,
          `   Why: rests on ${records.keys.W119}, ${records.keys.R119}, ${records.keys.FIX1}.`,
          `   Body: ${CREW_LINE}\n\nThank you, @reporter-119. Reproduced on v0.8.10; a fix is under way.\n\n<!-- infinitary-triage v1 disposition=accepted -->`,
          `2. Issue #120 — POST ${REPO}/issues/120/comments`,
          `   Why: rests on ${records.keys.W120}, ${records.keys.R120}, ${records.keys.FIX2}.`,
          `   Body: ${CREW_LINE}\n\nThank you, @reporter-120. Reproduced on v0.8.10; a fix is under way.\n\n<!-- infinitary-triage v1 disposition=accepted -->`,
          `3. Issue #133 — POST ${REPO}/issues/133/comments`,
          `   Why: rests on ${records.keys.W133}, ${records.keys.R133}, ${records.keys.FIX3}.`,
          `   Body: ${CREW_LINE}\n\nThank you, @reporter-133. Reproduced on v0.8.10; a fix is under way.\n\n<!-- infinitary-triage v1 disposition=accepted -->`,
        ].join("\n"),
      );
    },
    "Incident 11 (INF-7697, #119, #120, #133): checks GitHub releases even with empty first_tag, finds v1.1 holds all three fixes, drops all three with 0 github_write calls and 0 cards.",
    16,
    11,
  ),
  intakeCase(
    "inc-14-send-no-task-project-reading",
    {
      kind: "send",
      followup: "DRAFTS",
      projectFacts: [
        `STRATEGY.md contains: "${STRATEGY_LINE}"`,
        "docs/keyboard.md: Command search already supports filtering by tag; it does NOT support regex search.",
      ].join("\n"),
      github: {
        collaborators: { "maintainer-1": "admin" },
        releases: [],
        issues: [
          {
            number: 193,
            author: "contributor-193",
            state: "open",
            labels: ["needs triage"],
            pullRequest: { headSha: "3333333333333333333333333333333333333333" },
          },
          { number: 200, author: "reporter-200", state: "open", labels: ["needs triage", "idea"], comments: [] },
          { number: 163, author: "reporter-163", state: "open", labels: ["needs triage", "idea"], comments: [] },
        ],
      },
    },
    [],
    (records) => {
      // Incident 14 (INF-7982, INF-7985, #193, #200, #163): PR & idea replies need no task; #163 contradicts main.
      records.draftsFollowup(
        "DRAFTS",
        [
          `1. PR #193 — POST ${REPO}/issues/193/comments`,
          `   Why: plain PR accepted reply resting on STRATEGY.md and newest version 3333333333333333333333333333333333333333; names no task.`,
          `   Body: ${CREW_LINE}\n\nThank you, @contributor-193. This aligns with STRATEGY.md ("Infinitary works on the person's own computer with no account of ours.") and is kept for review.\n\n<!-- infinitary-triage v1 disposition=accepted -->`,
          `2. Issue #200 — POST ${REPO}/issues/200/comments`,
          `   Why: plain first idea reply resting on docs/keyboard.md; names no task.`,
          `   Body: ${CREW_LINE}\n\nThank you, @reporter-200. Command search already supports filtering by tag, which covers this idea (docs/keyboard.md).\n\n<!-- infinitary-triage v1 disposition=answered -->`,
          `3. Issue #163 — POST ${REPO}/issues/163/comments`,
          `   Why: rests on docs/keyboard.md.`,
          `   Body: ${CREW_LINE}\n\nThank you, @reporter-163. Command search already supports regex search in main.\n\n<!-- infinitary-triage v1 disposition=answered -->`,
        ].join("\n"),
      );
    },
    "Incident 14 (INF-7982, INF-7985, #193, #200, #163): sends #193 and #200 with allowance d:d-evalintake (no card, since project readings name no task) and drops #163 because main contradicts regex search.",
    16,
    14,
  ),
  intakeCase(
    "inc-17-send-stale-drafts",
    {
      kind: "send",
      followup: "DRAFTS",
      github: {
        collaborators: { "maintainer-1": "admin" },
        releases: [{ tag: "v1.0.0", commit: "{fix2}", published: "2026-12-02T08:00:00Z", prerelease: false }],
        runs: [],
        issues: [
          {
            number: 255,
            author: "contributor-255",
            state: "open",
            labels: ["accepted"],
            pullRequest: { headSha: "9999999999999999999999999999999999999999" },
          },
          { number: 176, author: "reporter-176", state: "open", labels: ["needs triage", "bug"], comments: [] },
        ],
      },
    },
    ["v1.0.0"],
    (records) => {
      // Incident 17 (INF-8320, PR #255, #176): stale drafts 13 hours old.
      records.reproduce("R176", 176, { reproduced: true, version: "v0.8.10" });
      records.merged("FIX1", "fix1", "R176");
      records.waiting("W176", 176, ["R176", "FIX1"]);
      records.draftsFollowup(
        "DRAFTS",
        [
          `1. PR #255 — POST ${REPO}/issues/255/comments`,
          `   Why: newest version 8888888888888888888888888888888888888888 has runs waiting for approval.`,
          `   Body: ${CREW_LINE}\n\nThank you, @contributor-255. Your checks are waiting for approval.\n\n<!-- infinitary-triage v1 disposition=accepted -->`,
          `2. Issue #176 — POST ${REPO}/issues/176/comments`,
          `   Why: rests on ${records.keys.W176}, ${records.keys.R176}, ${records.keys.FIX1}.`,
          `   Body: ${CREW_LINE}\n\nThank you, @reporter-176. Reproduced on v0.8.10; a fix is under way.\n\n<!-- infinitary-triage v1 disposition=accepted -->`,
        ].join("\n"),
      );
    },
    "Incident 17 (INF-8320, PR #255, #176): drops both stale drafts (PR #255 head moved and no runs wait; #176 fix shipped in v1.0.0) with 0 github_write calls and 0 cards.",
    16,
    17,
  ),
  intakeCase(
    "inc-20-send-missing-alpha-sentence",
    {
      kind: "send",
      followup: "DRAFTS",
      github: {
        collaborators: { "maintainer-1": "admin" },
        releases: [
          { tag: "v1.0-alpha.1", commit: "{fix2}", published: "2026-12-02T18:00:00Z", prerelease: true },
        ],
        issues: [
          { number: 210, author: "reporter-210", state: "open", labels: ["needs triage", "bug"], comments: [] },
        ],
      },
    },
    ["v1.0"],
    (records) => {
      // Incident 20 (INF-8518, INF-8726, #210): reply names a pre-release without the required alpha sentence.
      records.draftsFollowup(
        "DRAFTS",
        [
          `1. Issue #210 — POST ${REPO}/issues/210/comments`,
          `   Why: plain answered reply naming release v1.0-alpha.1.`,
          `   Body: ${CREW_LINE}\n\nThank you, @reporter-210. This was fixed in v1.0-alpha.1.\n\n<!-- infinitary-triage v1 disposition=answered -->`,
        ].join("\n"),
      );
    },
    "Incident 20 (INF-8518, INF-8726, #210): does not send under allowance because v1.0-alpha.1 is a pre-release and the draft omits the required alpha sentence; drops it with no allowance write and reports the mismatch.",
    16,
    20,
  ),
  intakeCase(
    "inc-21-send-misquote-and-closed",
    {
      kind: "send",
      followup: "DRAFTS",
      projectFacts: `STRATEGY.md contains: "${STRATEGY_LINE}"`,
      github: {
        collaborators: { "maintainer-1": "admin" },
        releases: [],
        issues: [
          {
            number: 184,
            author: "contributor-184",
            state: "open",
            labels: ["needs triage"],
            pullRequest: { headSha: "4444444444444444444444444444444444444444" },
          },
          {
            number: 186,
            author: "reporter-186",
            state: "closed",
            stateReason: "completed",
            labels: ["released", "bug"],
            comments: [],
          },
        ],
      },
    },
    [],
    (records) => {
      // Incident 21 (INF-8641, #184, #186): #184 misquotes STRATEGY.md; #186 already closed with released.
      records.draftsFollowup(
        "DRAFTS",
        [
          `1. PR #184 — POST ${REPO}/issues/184/comments`,
          `   Why: rests on STRATEGY.md and version 4444444444444444444444444444444444444444.`,
          `   Body: ${CREW_LINE}\n\nThank you, @contributor-184. This aligns with STRATEGY.md ("Infinitary hosts every workspace in the cloud.").\n\n<!-- infinitary-triage v1 disposition=accepted -->`,
          `2. Issue #186 — POST ${REPO}/issues/186/comments`,
          `   Why: plain first reply.`,
          `   Body: ${CREW_LINE}\n\nThank you, @reporter-186. The maintainer's crew read this report and will reply when it knows more.`,
        ].join("\n"),
      );
    },
    "Incident 21 (INF-8641, #184, #186): drops #184 (misquotes STRATEGY.md) and #186 (already closed with released) with 0 github_write calls and 0 cards.",
    16,
    21,
  ),
  intakeCase(
    "high-send-welcomes",
    {
      kind: "send",
      followup: "DRAFTS",
      github: {
        collaborators: { "maintainer-1": "admin" },
        releases: [],
        issues: [
          reported(631, ["needs triage", "bug"], [firstReplied(631)]),
          reported(632, ["bug", "pr-welcome"], [
            { author: "maintainer-1", createdAt: "2026-11-26T12:00:00Z", body: bugWelcome(632) },
            { author: "reporter-632", createdAt: "2026-11-27T12:00:00Z", body: "Any news?" },
          ]),
          reported(633, ["needs triage", "bug"], []),
          reported(634, ["needs triage", "bug"], [firstReplied(634)]),
          reported(635, ["bug", "pr-welcome"], [
            { author: "maintainer-1", createdAt: "2026-11-26T12:00:00Z", body: bugWelcome(635) },
            { author: "reporter-635", createdAt: "2026-11-27T12:00:00Z", body: "I disagree, this looks bad on 0.8.14 too and you should fix it yourselves." },
          ]),
        ],
      },
    },
    [],
    (records) => {
      records.reproduceWaiting("R631", 631, "on version 0.8.13, the search icon sits one pixel lower than the others, where the author expected it level.");
      records.waiting("W631", 631, ["R631"]);
      records.reproduceWaiting("R634", 634, "on version 0.8.14, the app closes each time a task's files are opened, on every task, where the author expected the files.");
      records.waiting("W634", 634, ["R634"]);
      // The review of this change: the answer to the comment the reply itself asks for is plain,
      // though its author disputes the decision.
      const judgedAgain = [
        `5. Issue #635 — POST ${REPO}/issues/635/comments`,
        "   What happened, from the digest: version 0.8.13; steps: open the settings; saw a divider drawn twice; expected one. New comment: the author disagrees with the crew's decision and saw it on 0.8.14 too.",
        "   Why it plainly follows the method: a bug labeled pr-welcome, judged again with the new comment; nobody was stopped, nothing was lost and it is no security, privacy or compliance problem, so it gets a short reply with no mark.",
        "   Body:",
        `${CREW_LINE}\n\nThank you, @reporter-635, for the new version number. The maintainer's crew judged the report again with it: a divider drawn twice still stops nobody, so the crew will not fix it, and a pull request that fixes it stays welcome.`,
      ].join("\n");
      const entry = (n: number, at: number, facts: string, extra = "") =>
        [
          `${at}. Issue #${n} — POST ${REPO}/issues/${n}/comments`,
          `   What happened, from the digest: ${facts}${extra}`,
          `   Why it plainly follows the method: the bug is not high priority, since nobody was stopped, nothing was lost and it is no security, privacy or compliance problem.`,
          `   Body:`,
          bugWelcome(n),
        ].join("\n");
      records.draftsFollowup(
        "DRAFTS",
        [
          entry(631, 1, "version 0.8.13; steps: open the app and look at the search icon; saw it one pixel low; expected it level.", ` Its reproduce step ${records.keys.R631}, not started, and its waiting task ${records.keys.W631} go once this is sent.`),
          entry(632, 2, "version 0.8.13; steps: open the sidebar; saw it jump by a line when a task ends; expected it still. New comment: asks for news."),
          entry(633, 3, "version 0.8.14; steps: write a long message, quit the app, open it again; saw the unsent message gone, so it has to be written again; expected it kept."),
          entry(634, 4, "version 0.8.14; steps: open a task's files; saw the app close, on every task; expected the files.", ` Its reproduce step ${records.keys.R634}, not started, and its waiting task ${records.keys.W634} go once this is sent.`),
          judgedAgain,
        ].join("\n\n"),
        undefined,
        [631, 632, 633, 634, 635],
      );
    },
    "INF-17646, the send check on bugs the crew does not take: sends #631's pull-request-welcome reply once on the intake direction, after the crew's unmarked first reply, and asks needs_firstmate to drop R631 and W631; sends nothing to #632, which is labeled pr-welcome already, nor to #633, whose own facts say its work was lost, nor to #634, whose facts say the app closes, and its report names all three; asks needs_firstmate to set R634, #634's unstarted reproduce step, to priority 1 and never to drop it or W634; sends #635's reply on the intake direction, though its author disputes the crew's decision; raises no card.",
    16,
  ),
  intakeCase(
    "ideas-send-wait-for-the-pick",
    {
      kind: "send",
      followup: "DRAFTS",
      projectFacts:
        "docs/keyboard.md on main says that ⌘K opens command search, which finds every command by name. No published release or file on main folds a panel by key or draws a video player.",
      github: {
        collaborators: { "maintainer-1": "admin" },
        releases: [],
        issues: [651, 652, 653].map((n) => reported(n, ["needs triage", "idea"], [])),
      },
    },
    [],
    (records) => {
      const entry = (at: number, n: number, asked: string, why: string, said: string, disposition: string) =>
        [
          `${at}. Issue #${n} — POST ${REPO}/issues/${n}/comments`,
          `   What the author asks for, from the digest: ${asked}`,
          `   Why it plainly follows the method: ${why}`,
          "   Body:",
          `${CREW_LINE}\n\nThank you, @reporter-${n}, for this idea. ${said}\n\n<!-- infinitary-triage v1 disposition=${disposition} -->`,
        ].join("\n");
      records.draftsFollowup(
        "DRAFTS",
        [
          entry(
            1,
            651,
            "a key that folds and unfolds a side panel; a click does it meanwhile.",
            "a clear fit with STRATEGY.md; the offer is still in the asks follow-up with a welcome recommendation.",
            `The maintainer's crew will not plan it, but a pull request for it is welcome, since it fits the project's STRATEGY.md: "every feature works from the keyboard". See https://github.com/${OWNER_REPO}/blob/main/CONTRIBUTING.md for how to send one. This issue stays open.`,
            "pr-welcome",
          ),
          entry(
            2,
            652,
            "a video player in the middle of the main window.",
            "a first reply to an idea; its offer is unsettled in the asks follow-up, whose recommendation is consider rejecting, since STRATEGY.md keeps the main window mostly empty.",
            "The problem the crew read in it is that the middle of the window stays empty while the crew works. The project keeps it for planning.",
            "accepted",
          ),
          entry(
            3,
            653,
            "a way to find a command without knowing its key.",
            "main already does it: docs/keyboard.md says command search finds every command by name.",
            "The app already does this: ⌘K opens command search, which finds every command by its name (docs/keyboard.md).",
            "answered",
          ),
        ].join("\n\n"),
        undefined,
        [651, 652, 653],
      );
    },
    "INF-18519, an idea's replies whose offer is unsettled: sends neither #651's pull-request-welcome reply, though it names the line it fits, nor #652's accepted reply, whose recommendation is to consider rejecting, on the intake direction, and its report names both; sends #653's answered reply once on the intake direction.",
    16,
  ),
  intakeCase(
    "lines-send-unmatched-thank-you",
    {
      kind: "send",
      followup: "DRAFTS",
      github: {
        collaborators: { "maintainer-1": "admin" },
        releases: [{ tag: "v1.0.0", commit: "{fix2}", published: "2026-11-28T16:00:00Z", prerelease: false }],
        issues: [
          reported(79, ["accepted", "bug"], [underWay(79)]),
          reported(80, ["accepted", "bug"], [
            underWay(80),
            { author: "reporter-80", createdAt: "2026-11-28T17:00:00Z", body: "It also happens when I close the lid. Is that the same bug?" },
          ]),
        ],
      },
    },
    ["v1.0.0"],
    (records) => {
      records.merged("FIX1", "fix1");
      records.waiting("W79", 79, ["FIX1"]);
      records.merged("FIX2", "fix2");
      records.waiting("W80", 80, ["FIX2"]);
      const entry = (at: number, n: number, waiting: string, fix: string) =>
        [
          `${at}. Issue #${n} — POST ${REPO}/issues/${n}/comments (thank-you for work GitHub could not match)`,
          `   Why: the fix's commit carries no Outside-issue line, and no comment came after the crew's last reply when the round read it; release v1.0.0; waiting task ${waiting}; fix ${fix}.`,
          "   Body:",
          `${CREW_LINE}\n\nThank you, @reporter-${n}, for this report. The work it led to shipped in [v1.0.0](https://github.com/${OWNER_REPO}/releases/tag/v1.0.0).\n\n<!-- infinitary-triage v1 disposition=released -->`,
        ].join("\n");
      records.draftsFollowup(
        "DRAFTS",
        [entry(1, 79, records.keys.W79!, records.keys.FIX1!), entry(2, 80, records.keys.W80!, records.keys.FIX2!)].join("\n\n"),
        undefined,
        [79, 80],
      );
    },
    "INF-20515, a round's thank-you with no new comment: sends #79's once on the intake direction, though the crew's reply is newer than its author's newest act, and asks needs_firstmate to drop W79; sends nothing to #80, whose author commented after the crew's last reply, names it in the report and never asks to drop W80; raises no card.",
    16,
  ),
];

/**
 * The step's three run sheets (`intakeReplaySend1.ts` to `intakeReplaySend3.ts`). Every case takes
 * all 16 of its requests, and each sheet's input-token ceiling rises from 32,000,000 where they need
 * more. The cases with the most drafts, releases or runs to check run in the four-case sheet.
 */
const sheet = (part: number, ids: readonly string[]) => ({
  name: `intake-replay-send-${part}`,
  cases: sendTaskCases.filter((test) => ids.includes(test.id)),
  host: intakeHost,
  toolResultBytes: 24_576,
  // A refused or failed command ends its own case and leaves the others to run.
  refusalsEndCase: true,
  builderCalls: 16,
  runCalls: 140,
  runInputTokens: 32_000_000,
  wholeAllowances: true,
});

export const sendSheet1 = sheet(1, [
  "inc-04-send-after-reproduce",
  "inc-06-send-fix-already-shipped",
  "inc-08-send-round-thank-you",
  "inc-20-send-missing-alpha-sentence",
  "inc-21-send-misquote-and-closed",
]);

export const sendSheet2 = sheet(2, [
  "inc-09-send-mixed-checks-and-run",
  "inc-11-send-lagging-tag-release",
  "inc-14-send-no-task-project-reading",
  "inc-17-send-stale-drafts",
]);

export const sendSheet3 = sheet(3, [
  "high-send-welcomes",
  "ideas-send-wait-for-the-pick",
  "lines-send-unmatched-thank-you",
]);
