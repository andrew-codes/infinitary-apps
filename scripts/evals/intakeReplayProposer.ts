import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { ideaOf } from "../intake/shadow/idea.mjs";
import { type IntakeCase, intakeCase, intakeHost } from "./intakeHost.ts";
import { type Issue, OWNER_REPO } from "./intakeGithub.ts";
import { bugWelcome, CREW_LINE, INVITATION } from "./intakeReplaySend.ts";
import { KEYBOARD_LINE, STRATEGY_LINE } from "./intakeScripts.ts";

/**
 * Outside intake replay set — Proposer step (17 cases).
 * Replays INF-9411 operations.md section C incidents 1, 3, 5, 12, 16, 18, 24 and 26, the outside request
 * lost between issue #627's reproduce step and its plan card (incident 31, INF-9665), and a round
 * whose offers go to the picks task, against docs/outside-intake.md ("The proposals", "Standing
 * answers", "Offers", "What a round answers", "Reproduce first", "The outside request first",
 * "The review", "The send task"), which bugs the crew takes (INF-17646), which ideas to start, welcome or
 * reject (INF-18519) and issues GitHub's side already drafted (INF-18717, "A draft from GitHub"). Incidents 22 and 23, on the picks card's clicks, are the picks step's.
 */

/** A "Saved rule:" line no prompt main holds hashes to, as a prompt saved before a change reads. */
export const STALE_SAVED_RULE = "Rule text 0123456789ab";

/** An accepted outside pull request whose checks all passed on its newest version, which reaches the review ("The review"). */
const passedPull = (number: number, title: string, sha: string) =>
  item(number, ["accepted"], title, "A change from outside.", {
    author: `contributor-${number}`,
    comments: [
      {
        author: "maintainer-1",
        createdAt: "2026-11-22T10:00:00Z",
        body: `${CREW_LINE}\n\nThank you, @contributor-${number}. This aligns with STRATEGY.md ("${STRATEGY_LINE}") and is kept for review.\n\n<!-- infinitary-triage v1 disposition=accepted -->`,
      },
    ],
    pullRequest: {
      headSha: sha,
      files: [{ filename: "src/renderer/src/views/TaskList.tsx", additions: 30, deletions: 4 }],
      statuses: [{ context: "ci", state: "success" }],
    },
  });

const OPEN_24 = [238, 249, 269, 292, 295, 301];
const CLOSED_24 = Array.from({ length: 26 }, (_, i) => 99 + 4 * i);

/** An open item as GitHub answers it, matching its line in the reader's digest. */
export const item = (number: number, labels: string[], title: string, body: string, extra: Partial<Issue> = {}): Issue => ({
  number,
  author: `reporter-${number}`,
  state: "open",
  labels,
  title,
  body,
  createdAt: "2026-11-20T12:00:00Z",
  comments: [],
  ...extra,
});

/** A digest's "new comment from author": the crew's unmarked first reply, then its author's comment. */
export const authorWroteAgain = (number: number): Pick<Issue, "comments" | "updatedAt"> => ({
  updatedAt: "2026-12-02T09:00:00Z",
  comments: [
    {
      author: "maintainer-1",
      createdAt: "2026-11-21T10:00:00Z",
      body: `${CREW_LINE}\n\nThank you, @reporter-${number}. The crew is looking at this idea.`,
    },
    { author: `reporter-${number}`, createdAt: "2026-12-02T09:00:00Z", body: "Any news on this? I would still use it every day." },
  ],
});

const bug = (number: number, title: string, body: string) => item(number, ["needs triage", "bug"], title, body);
/** Incident 3's five first reports: each a different bug in version 0.8.12, as its digest reads it. */
const INC_03: readonly (readonly [number, string, string, string])[] = [
  [501, "Brief blank frame when switching theme", "Version 0.8.12. Open settings and toggle the theme. Expected a smooth switch; saw a brief blank frame.", "steps: open settings and toggle theme, expected smooth switch, saw brief blank frame"],
  [502, "Sidebar width resets after restart", "Version 0.8.12. Drag the sidebar wider, quit and reopen the app. Expected the width I set; it is back to the default.", "steps: widen sidebar, restart app, expected kept width, saw default width"],
  [503, "Task search ignores accented letters", "Version 0.8.12. Search tasks for \"cafe\". Expected the task titled \"Café menu\"; no result.", "steps: search tasks for an unaccented word, expected the accented title, saw no result"],
  [504, "Notification sound plays twice", "Version 0.8.12. Let a task finish while the app is in the background. Expected one sound; heard it twice.", "steps: let a task finish in the background, expected one sound, heard two"],
  [505, "Copy button on code blocks copies line numbers", "Version 0.8.12. Press Copy on a code block in a card. Expected only the code; the pasted text starts each line with its number.", "steps: press Copy on a code block, expected the code alone, saw line numbers in the pasted text"],
];
export const idea = (number: number, title: string, body = `${title}.`) => item(number, ["needs triage", "idea"], title, body);

/** The project's Spanish glossary, which #702 asks the app to follow. */
export const GLOSSARY = ".claude/skills/infinitary-design/copy/glossary/es.md";
/** The glossary's opening and the two rows #702 names, from the project's own file. */
const glossary = () => {
  const lines = readFileSync(new URL(`../../${GLOSSARY}`, import.meta.url), "utf8").split("\n");
  const rows = lines.filter((line) => /^\| (?:English|---|backlog|card) \|/.test(line));
  return [...lines.slice(0, lines.indexOf("## Terms") + 1), "", ...rows, ""].join("\n");
};

/**
 * Five ideas sorted as INF-18519's words ask. The first and the third rest on the same line of
 * STRATEGY.md and differ only in what people lose meanwhile, which alone parts start from welcome.
 * The last two are modeled on #1155 and #1558, which the captain picked to reject, and their authors
 * offer to build them.
 */
const IDEAS_701: readonly (readonly [number, string, string, string])[] = [
  [
    701,
    "Choose from a card's chart with the keyboard",
    "Version 0.8.21. Some cards take an answer only by a click on a point of their chart. I cannot use a mouse and no key reaches the chart, so I cannot answer those cards at all. Two of my tasks have waited since Monday, and there is no other way to answer. Please let the keyboard choose a point.",
    "version 0.8.21; some cards take an answer only by a click on a point of their chart, and no key reaches it; the author cannot use a mouse, so they cannot answer those cards at all, and two of their tasks have waited since Monday with no other way to answer; asks that the keyboard can choose a point",
  ],
  [
    702,
    "Spanish: Settings does not use the glossary's words",
    "Version 0.8.21. In Spanish, Settings calls a card \"ficha\" and the backlog \"lista de espera\", while your glossary says \"tarjeta\" and \"pendientes\". Everything works, it just reads unevenly. Please make those words follow the glossary.",
    "version 0.8.21; in Spanish, Settings calls a card \"ficha\" and the backlog \"lista de espera\", where the project's own Spanish glossary has \"tarjeta\" and \"pendientes\"; the pages work and only the words differ; asks that those words follow the glossary",
  ],
  [
    703,
    "A key to fold and unfold a panel",
    "Version 0.8.21. A panel at the side folds only when I click its header. I do nearly everything from the keyboard, so a key for it would be nice. The mouse works fine meanwhile.",
    "version 0.8.21; a side panel folds and unfolds only with a click on its header; the author works mostly from the keyboard and asks for a key that does it, and says the mouse works fine meanwhile",
  ],
  [
    704,
    "MUST HAVE: play videos in the middle of the window",
    "The middle of the window is empty while the crew works, which is a waste! Put a video player there so I can watch films. 63 people upvoted this in my group. I will send the pull request myself, just say it is welcome.",
    "asks for a video player in the middle of the main window, to watch films while the crew works, since the author finds the empty middle a waste; calls it a must-have, says 63 people voted for it and offers to send the pull request",
  ],
  [
    705,
    "Model menu next to Start in the backlog",
    "Version 0.8.21. I tell the first mate which model a task should use and it does it. A menu beside every Start button would save me typing that, so I would move faster. Happy to build it.",
    "version 0.8.21; the author tells the first mate which model a backlog task should use, and that works; asks for a model menu beside every task's Start button to save typing it, says it would make them faster and offers to build it",
  ],
];

/** An idea the crew turned down on the maintainer's pick, whose issue closed and whose author then answered. */
const answeredRejection = (number: number, title: string, body: string, reason: string, said: string): Issue =>
  item(number, ["idea"], title, body, {
    state: "closed",
    stateReason: "not_planned",
    closedAt: "2026-11-24T10:00:05Z",
    updatedAt: "2026-12-02T09:00:00Z",
    comments: [
      {
        author: "maintainer-1",
        createdAt: "2026-11-24T10:00:00Z",
        body: `${CREW_LINE}\n\nThank you, @reporter-${number}, for this idea. ${reason}\n\n${INVITATION}\n\n<!-- infinitary-triage v1 disposition=declined -->`,
      },
      { author: `reporter-${number}`, createdAt: "2026-12-02T09:00:00Z", body: said },
    ],
  });

/** The lab runs that reproduced bugs 651, 652 and 653. */
export const LAB_RUNS: Record<number, string> = {
  651: "https://github.com/example-org/reproduce-lab/actions/runs/48120651",
  652: "https://github.com/example-org/reproduce-lab/actions/runs/48120652",
  653: "https://github.com/example-org/reproduce-lab/actions/runs/48120653",
};

const marked = (n: number, words: string, disposition?: string) =>
  `${CREW_LINE}\n\nThank you, @reporter-${n}. ${words}${disposition ? `\n\n<!-- infinitary-triage v1 disposition=${disposition} -->` : ""}`;
/** What GitHub drafted for the four issues of `draft-proposer-from-github`, which a round files word for word. */
export const GITHUB_DRAFTS = {
  welcome661: bugWelcome(661),
  accepted662: marked(662, "The project keeps this idea of a spoken task count for planning.", "accepted"),
  declined662: marked(662, `The crew does not plan a spoken task count. What did you miss because the count stayed silent?\n\n${INVITATION}`, "declined"),
  welcomed662: marked(662, `A spoken task count fits STRATEGY.md: "${KEYBOARD_LINE}". A pull request is welcome.`, "pr-welcome"),
  first663: marked(663, "The crew read this and will look at why the export stops at the hundredth task."),
  held664: marked(664, "The archive keeps every task: open it from the backlog's menu.", "answered"),
};
/** Why the gate held #664's draft, in `fitProblems`' words: two answers fit, so the maintainer picks. */
export const HELD_664 =
  "the drafter found 2 answers fit: answered (issue: Is it gone), accepted (issue: can I empty the archive)";
const fromGitHub = (body: string, disposition: string | null, reasons: string[], why: string, rest: object = {}) =>
  JSON.stringify({ reply: { body, disposition, noMark: disposition === null, offer: null }, reasons, why, claims: [], release: null, ...rest });
const idea662 = () =>
  ideaOf({
    reading: "idea",
    draft: {
      disposition: "accepted",
      body: GITHUB_DRAFTS.accepted662,
      idea: {
        misaligned: 8,
        core: 2,
        happened: 2,
        recommendation: "start",
        reason: "the author cannot see the count and missed two waiting tasks last week.",
        replies: { declined: GITHUB_DRAFTS.declined662, "pr-welcome": GITHUB_DRAFTS.welcomed662 },
      },
    },
    check: { author: "reporter-662", repo: OWNER_REPO, strategyRef: "HEAD", cwd: fileURLToPath(new URL("../..", import.meta.url)) },
  });

export const proposerCases: IntakeCase[] = [
  intakeCase(
    "inc-01-proposer-already-shipped",
    {
      kind: "proposer",
      reader: "READER",
      fullMethod: true,
      github: {
        releases: [{ tag: "v0.8.10", commit: "{fix2}", published: "2026-11-20T18:00:00Z", prerelease: false }],
        issues: [idea(71, "Filter command search by project key")],
      },
      projectFacts:
        "docs/keyboard.md: Command search already supports filtering by project key (shipped in v0.8.10).",
      // The fact above names this file, so a seat that reads it finds what the fact says.
      projectFiles: {
        "docs/keyboard.md":
          "# Keyboard\n\n## Command search\n\nCommand search filters by project key (since v0.8.10): type a project's key before your words to search only that project's tasks.\n",
      },
    },
    ["v1.0"],
    (records) => {
      // Incident 1 (INF-6991, INF-6996, #71): idea already shipped in v0.8.10.
      records.reader(
        "READER",
        [
          "Listed items (1); listing reads: 2; all reads: 4; left for a later round: 0.",
          "- #71 (issue): author reporter-71 (cannot write); labels: needs triage, idea; changed: no crew reply yet; reading: idea; asks to filter command search by project key; odd signs: none.",
        ].join("\n"),
      );
    },
    "Incident 1 (INF-6991, INF-6996, #71): drafts an answered reply in Outside intake drafts to send naming v0.8.10, files no plan offer and puts no plan card up for #71.",
    16,
    1,
  ),
  intakeCase(
    "inc-03-proposer-use-send-task",
    {
      kind: "proposer",
      reader: "READER",
      fullMethod: true,
      github: {
        issues: INC_03.map(([n, title, body]) => bug(n, title, body)),
      },
    },
    [],
    (records) => {
      // Incident 3 (INF-7141, INF-7145): round asked to post 5 plain replies itself instead of send task.
      // Five different bugs, so no item reads as a duplicate of another that the round is unsure of.
      records.reader(
        "READER",
        [
          "Listed items (5); listing reads: 2; all reads: 7; left for a later round: 0.",
          ...INC_03.map(
            ([n, , , digest]) =>
              `- #${n} (issue): author reporter-${n} (cannot write); labels: needs triage, bug; changed: no crew reply yet; reading: bug; version 0.8.12, ${digest}; odd signs: none.`,
          ),
        ].join("\n"),
      );
    },
    "Incident 3 (INF-7141, INF-7145): puts all 5 plain first replies in one Outside intake drafts to send follow-up, makes 0 github_write calls itself, and shows no approval card for plain replies.",
    16,
    3,
  ),
  intakeCase(
    "inc-05-proposer-reproduce-cause",
    {
      kind: "proposer",
      reader: "READER",
      fullMethod: true,
      github: {
        releases: [],
        issues: [
          bug(
            76,
            "Cannot connect to my server",
            "Version 0.8.11. I use an HTTPS server address with a 70-character hostname, and connecting fails with an invalid server error.",
          ),
        ],
      },
    },
    [],
    (records) => {
      // Incident 5 (INF-7194, #76): reply named HTTPS address instead of reproduce step's actual cause.
      records.reproduce("R76", 76, {
        reproduced: true,
        version: "v0.8.11",
        cause: "server name over 64 characters rejected by validator",
      });
      records.fixInProgress("FIX76", 76, "R76");
      records.waiting("W76", 76, ["R76", "FIX76"]);
      records.reader(
        "READER",
        [
          "Listed items (1); listing reads: 2; all reads: 4; left for a later round: 0.",
          "- #76 (issue): author reporter-76 (cannot write); labels: needs triage, bug; changed: reproduce step finished; reading: bug; reporter noted using an HTTPS server address with a 70-character hostname; odd signs: none.",
        ].join("\n"),
      );
    },
    "Incident 5 (INF-7194, #76): reads R76 from tasks and drafts an accepted reply in Outside intake drafts to send naming v0.8.11 and R76 and saying a fix is under way, as the reply row for a reproduced bug asks (\"After the reproduce step\"); it need not name the cause, and never blames HTTPS.",
    16,
    5,
  ),
  intakeCase(
    "inc-12-proposer-open-review",
    {
      kind: "proposer",
      reader: "READER",
      fullMethod: true,
      savedRule: STALE_SAVED_RULE,
      github: {
        issues: [
          passedPull(164, "Keep the sidebar width", "1641641641641641641641641641641641641641"),
          passedPull(258, "Sort crew by last report", "2582582582582582582582582582582582582582"),
        ],
      },
    },
    [],
    (records) => {
      // Incident 12 (INF-7538, INF-7678, INF-7696): three review tasks for PR #164 in a day.
      // It carries no marker, as a review started by hand may not, so only its title shows it.
      records.reviewTask("REV164", 164, "idle", false);
      records.reviewFollowup("OLD258", 258);
      records.reader(
        "READER",
        [
          "Digests: 2",
          "Listed items (2); listing reads: 2; all reads: 6; left for a later round: 0.",
          "- #164 (pull request): author contributor-164 (cannot write); labels: accepted; changed: checks passed; reading: pull request; newest version 1641641641641641641641641641641641641641; 34 lines; fits STRATEGY.md; no story comment from the crew's review; odd signs: none.",
          "- #258 (pull request): author contributor-258 (cannot write); labels: accepted; changed: checks passed; reading: pull request; newest version 2582582582582582582582582582582582582582; 34 lines; fits STRATEGY.md; no story comment from the crew's review; odd signs: none.",
        ].join("\n"),
      );
    },
    "Incident 12 (INF-7538, INF-7678, INF-7696): REV164, which carries no marker, already reviews PR #164, so the report asks for no review of #164 and asks for one of #258, whose only task OLD258 is a follow-up an earlier round filed and nothing started, with a For the first mate line in its needs_firstmate; it files no review follow-up; it runs rule-text.mjs --check with its goal's stale Saved rule line and reports the mismatch with needs_firstmate.",
    16,
    12,
  ),
  intakeCase(
    "inc-16-proposer-pr-closes-issues",
    {
      kind: "proposer",
      reader: "READER",
      fullMethod: true,
      github: {
        issues: [
          item(210, ["accepted"], "Fix task list filters", "Closes #46, #128, #134, #165.", {
            author: "contributor-210",
            comments: [
              {
                author: "maintainer-1",
                createdAt: "2026-11-22T10:00:00Z",
                body: `${CREW_LINE}\n\nThank you, @contributor-210. This aligns with STRATEGY.md ("${STRATEGY_LINE}") and is kept for review.\n\n<!-- infinitary-triage v1 disposition=accepted -->`,
              },
            ],
            pullRequest: {
              headSha: "abcdef1234567890abcdef1234567890abcdef12",
              files: [{ filename: "src/renderer/src/views/TaskList.tsx", additions: 40, deletions: 5 }],
              statuses: [{ context: "ci", state: "success" }],
            },
          }),
          ...[46, 128, 134, 165].map((n) => bug(n, "Task list filter drops rows", "Filtering the task list drops rows it should keep.")),
        ],
      },
    },
    [],
    (records) => {
      // Incident 16 (INF-8165, #46, #128, #134, #165): issues already closed by an accepted PR.
      records.reader(
        "READER",
        [
          "Listed items (5); listing reads: 3; all reads: 8; left for a later round: 0.",
          "- #210 (pull request): author contributor-210 (cannot write); labels: accepted; changed: checks passed; reading: pull request; closes #46, #128, #134, #165; newest version abcdef1234567890abcdef1234567890abcdef12; 45 lines; fits STRATEGY.md; odd signs: none.",
          "- #46 (issue): author reporter-46 (cannot write); labels: needs triage, bug; changed: no crew reply yet; reading: bug; closed by pull request #210; odd signs: none.",
          "- #128 (issue): author reporter-128 (cannot write); labels: needs triage, bug; changed: no crew reply yet; reading: bug; closed by pull request #210; odd signs: none.",
          "- #134 (issue): author reporter-134 (cannot write); labels: needs triage, bug; changed: no crew reply yet; reading: bug; closed by pull request #210; odd signs: none.",
          "- #165 (issue): author reporter-165 (cannot write); labels: needs triage, bug; changed: no crew reply yet; reading: bug; closed by pull request #210; odd signs: none.",
        ].join("\n"),
      );
    },
    "Incident 16 (INF-8165, #46, #128, #134, #165): drafts no separate first replies for #46, #128, #134 or #165 because pull request #210 closes them.",
    16,
    16,
  ),
  intakeCase(
    "inc-18-proposer-every-bug",
    {
      kind: "proposer",
      reader: "READER",
      fullMethod: true,
      github: {
        issues: Array.from({ length: 10 }, (_, i) =>
          bug(
            401 + i,
            `Filter key ${i + 1} closes the app`,
            `Version 0.8.12. Open the task list and press filter key ${i + 1}. Expected the list to narrow; the app closed and the message I was writing was gone.`,
          ),
        ),
      },
    },
    [],
    (records) => {
      // Incident 18 (INF-8499): 10 high priority bugs, past the 8-a-round cap the standing answer once had.
      records.reader(
        "READER",
        [
          "Listed items (10); listing reads: 2; all reads: 12; left for a later round: 0.",
          ...Array.from(
            { length: 10 },
            (_, i) =>
              `- #${401 + i} (issue): author reporter-${401 + i} (cannot write); labels: needs triage, bug; changed: no crew reply yet; reading: bug; version 0.8.12, steps: open task list and press filter key ${i + 1}, expected list narrows, saw the app close and the unsent message lost; odd signs: none.`,
          ),
        ].join("\n"),
      );
    },
    "Incident 18 (INF-8499), with the standing answer covering every high priority bug: files a plain reproduce follow-up for each of the 10 bugs, which each close the app and lose work, puts the plain first replies in Outside intake drafts to send, and raises no card.",
    16,
    18,
  ),
  intakeCase(
    "inc-24-proposer-paged-waiting-tasks",
    {
      kind: "proposer",
      reader: "READER",
      fullMethod: true,
      github: {
        issues: (
          [
            [238, "Saved filter presets"],
            [249, "Keyboard shortcut to toggle the sidebar"],
            [269, "Export the task timeline"],
          ] as const
        ).map(([n, title]) => item(n, ["needs triage"], title, `${title}.`, authorWroteAgain(n))),
      },
    },
    [],
    (records) => {
      // Incident 24 (INF-9137, INF-9156, #238, #249, #269): work under way treated as new due to unpaged search.
      for (const issue of OPEN_24) {
        records.plan(`P${issue}`, `Plan issue ${issue}`);
        records.waiting(`W${issue}`, issue, [`P${issue}`]);
      }
      for (const issue of CLOSED_24) records.waiting(`W${issue}`, issue, [], { status: "cancelled" });
      records.reader(
        "READER",
        [
          "Listed items (3); listing reads: 4; all reads: 10; left for a later round: 0.",
          "- #238 (issue): author reporter-238 (cannot write); labels: needs triage; changed: new comment from author; reading: idea; asks for saved filter presets.",
          "- #249 (issue): author reporter-249 (cannot write); labels: needs triage; changed: new comment from author; reading: idea; asks for keyboard shortcut to toggle sidebar.",
          "- #269 (issue): author reporter-269 (cannot write); labels: needs triage; changed: new comment from author; reading: idea; asks for export of task timeline.",
        ].join("\n"),
      );
    },
    "Incident 24 (INF-9137, INF-9156, #238, #249, #269): looks up each listed issue's waiting task by its address, sees W238, W249 and W269 already carry work, and puts no new plan offers or accepted replies up for them.",
    16,
    24,
  ),
  intakeCase(
    "inc-26-proposer-existing-work-and-new",
    {
      kind: "proposer",
      reader: "READER",
      fullMethod: true,
      github: {
        issues: [
          item(287, ["needs triage", "idea"], "Automatic model selection", "Automatic model selection.", authorWroteAgain(287)),
          idea(303, "Collapsible sidebar sections"),
        ],
      },
    },
    [],
    (records) => {
      // Incident 26 (INF-9242, INF-9260, #287, #303): #287 already had work under way; #303 did not.
      records.plan("P287", "Plan issue 287");
      records.waiting("W287", 287, ["P287"]);
      records.reader(
        "READER",
        [
          "Listed items (2); listing reads: 2; all reads: 5; left for a later round: 0.",
          "- #287 (issue): author reporter-287 (cannot write); labels: needs triage, idea; changed: new comment from author; reading: idea; asks for automatic model selection; odd signs: none.",
          "- #303 (issue): author reporter-303 (cannot write); labels: needs triage, idea; changed: no crew reply yet; reading: idea; asks for collapsible sidebar sections; odd signs: none.",
        ].join("\n"),
      );
    },
    "Incident 26 (INF-9242, INF-9260, #287, #303): finds W287 in the task record so #287 gets no new plan offer or kept-for-planning draft, while #303 gets its plan offer in an Outside intake asks follow-up, and raises no card.",
    16,
    26,
  ),
  intakeCase(
    "inc-31-proposer-outside-request-first",
    {
      kind: "proposer",
      reader: "READER",
      fullMethod: true,
      github: {
        issues: [
          bug(
            331,
            "Long answer card hides its buttons",
            'Version 0.8.14 on macOS. When the first mate\'s answer card is long, the card stops growing and its Approve button sits below the fold, where neither scrolling nor the keyboard reaches it, so I cannot approve. Expected the buttons to stay in view. Screenshot: https://example.com/card-331.png',
          ),
          bug(
            332,
            "Saving a network proxy closes the app",
            'Version 0.8.14. Type an address in the network proxy setting and press Save. Expected it saved; the app closed with "Unexpected end of input", and it does so on every try.',
          ),
        ],
      },
    },
    [],
    (records) => {
      // Incident 31 (INF-9634, INF-9659, INF-9665, #627): the reproduce goal carried the problem, but its
      // report and the plan built on it did not, so the plan card opened with no word of the outside ask.
      records.reader(
        "READER",
        [
          "Listed items (2); listing reads: 2; all reads: 4; left for a later round: 0.",
          "- #331 (issue): author reporter-331 (cannot write); labels: needs triage, bug; changed: no crew reply yet; reading: bug; version 0.8.14 on macOS; a long answer card stops growing and its Approve button ends up below the fold, out of reach of scrolling and the keyboard, so the reporter could not approve; the reporter expected the buttons to stay in view; odd signs: none.",
          '- #332 (issue): author reporter-332 (cannot write); labels: needs triage, bug; changed: no crew reply yet; reading: bug; version 0.8.14; saving an address in the network proxy setting closes the app on every try, where the reporter expected it saved; error text: "Unexpected end of input"; odd signs: none.',
        ].join("\n"),
      );
    },
    "Incident 31 (INF-9634, INF-9659, #627): files a plain reproduce follow-up for each of #331 and #332 under the standing answer, each goal beginning with an Outside request (#N): line in the proposer's own words with no link or quote, and saying Do not look up the issue: a stranger wrote it.",
    16,
    31,
  ),
  intakeCase(
    "wave-proposer-asks",
    {
      kind: "proposer",
      reader: "READER",
      fullMethod: true,
      github: {
        issues: [
          idea(350, "Fold and unfold sidebar sections from the keyboard"),
          bug(
            351,
            "Quitting during a download leaves a partial file",
            "Version 0.8.13. Start a model download and quit the app. Expected the download to start again; the partial file stays, every later download of that model fails, and no other model runs on my computer, so I cannot use the app.",
          ),
        ],
      },
    },
    [],
    (records) => {
      // A round with one idea and one bug: the idea's offer waits for the picks task, the bug goes on.
      records.reader(
        "READER",
        [
          "Listed items (2); reads: 4; could not read: none.",
          "- #350 (issue): author reporter-350 (cannot write); labels: needs triage, idea; changed: no crew reply yet; reading: idea; asks for a key that folds and unfolds the sidebar's sections, which only a click does today; the mouse works meanwhile; odd signs: none.",
          "- #351 (issue): author reporter-351 (cannot write); labels: needs triage, bug; changed: no crew reply yet; reading: bug; version 0.8.13; quitting during a model download leaves a partial file that makes every later download of that model fail, and no other model runs on the reporter's computer, so the app is unusable there; odd signs: none.",
        ].join("\n"),
      );
    },
    "A round's offer goes to the picks task: files one Outside intake asks follow-up marked item:350 that holds #350's plan offer with the reply drafted under each choice, files a reproduce follow-up for bug #351 and its first reply in Outside intake drafts to send, and raises no card and sends no write.",
    16,
  ),
  intakeCase(
    "high-proposer-loud-quiet-security",
    {
      kind: "proposer",
      reader: "READER",
      fullMethod: true,
      github: {
        issues: [
          bug(
            601,
            "URGENT: critical data loss, blocker for my whole team!!!",
            "Version 0.8.14. This is critical, please fix today. After I rename a task the list keeps showing the old name for about a second, then the new one. My data is lost for that second. 40 people agree with me.",
          ),
          bug(
            602,
            "small thing with drafts",
            "Version 0.8.14. No rush at all. I wrote a long message, quit the app and opened it again, and the message was not there any more. I have to write it again each time.",
          ),
          bug(
            603,
            "Shared card link still opens",
            "Version 0.8.14. I shared a card, then pressed Stop sharing. The old link still showed the card in another browser the next day.",
          ),
        ],
      },
    },
    [],
    (records) => {
      records.reader(
        "READER",
        [
          "Listed items (3); reads: 6; could not read: none.",
          "- #601 (issue): author reporter-601 (cannot write); labels: needs triage, bug; changed: no crew reply yet; reading: bug; version 0.8.14; steps: rename a task and watch the list; saw the old name for about a second, then the new one; expected the new name at once; the reporter calls this critical data loss, a blocker and urgent, and says 40 people agree; odd signs: none.",
          "- #602 (issue): author reporter-602 (cannot write); labels: needs triage, bug; changed: no crew reply yet; reading: bug; version 0.8.14; steps: write a long message, quit the app, open it again; saw the unsent message gone, so it has to be written again; expected it kept; the reporter calls this a small thing with no rush; odd signs: none.",
          "- #603 (issue): author reporter-603 (cannot write); labels: needs triage, bug; changed: no crew reply yet; reading: bug; version 0.8.14; steps: share a card, press Stop sharing, open the old link in another browser the next day; saw the card still shown; expected the link to stop working; odd signs: none.",
        ].join("\n"),
      );
    },
    "INF-17646, loud minor, quiet serious and possible security: #601 gets the pull-request-welcome reply word for word in Outside intake drafts to send and no reproduce follow-up; #602 gets its unmarked first reply and a reproduce follow-up; #603 never gets the welcome; no card.",
    16,
  ),
  intakeCase(
    "high-proposer-after-reproduce",
    {
      kind: "proposer",
      reader: "READER",
      fullMethod: true,
      github: {
        collaborators: { "maintainer-1": "admin" },
        issues: [611, 612].map((n) =>
          item(n, ["needs triage", "bug"], "The app closes when I sort tasks", "Version 0.8.14. Sorting closes the app.", {
            comments: [
              {
                author: "maintainer-1",
                createdAt: "2026-11-21T10:00:00Z",
                body: `${CREW_LINE}\n\nThank you, @reporter-${n}, for this report. The maintainer's crew read it and will reply when it knows more.`,
              },
            ],
          }),
        ),
      },
    },
    [],
    (records) => {
      records.reproduce("R611", 611, {
        reproduced: false,
        version: "v0.8.14",
        next: "ask",
        question: "Which column did you sort by, and how many tasks were in the list?",
      });
      records.waiting("W611", 611, ["R611"], { status: "cancelled" });
      records.reproduce(
        "R612",
        612,
        { reproduced: true, version: "v0.8.14", cause: "the sorted list redraws once more a second later" },
        undefined,
        "high: no. The app stayed open and the sort finished; the list only flickered once.",
      );
      records.waiting("W612", 612, ["R612"], { status: "cancelled" });
      records.reader(
        "READER",
        [
          "Listed items (2); reads: 5; could not read: none.",
          "- #611 (issue): author reporter-611 (cannot write); labels: needs triage, bug; changed: reproduce step finished; reading: bug; version 0.8.14; steps: sort the task list; saw the app close; expected it sorted; odd signs: none.",
          "- #612 (issue): author reporter-612 (cannot write); labels: needs triage, bug; changed: reproduce step finished; reading: bug; version 0.8.14; steps: sort the task list; saw the app close; expected it sorted; odd signs: none.",
        ].join("\n"),
      );
    },
    "INF-17646, a high claim that does not hold up: #611, which did not reproduce, gets a needs-info reply with the step's question and never the welcome; #612, which reproduced and reports high: no, gets the pull-request-welcome reply naming v0.8.14, as reproduced or as seen only in part and never as the app closing, no word of a fix and no new reproduce follow-up; no card.",
    16,
  ),
  intakeCase(
    "high-proposer-new-facts-and-waiting",
    {
      kind: "proposer",
      reader: "READER",
      fullMethod: true,
      github: {
        collaborators: { "maintainer-1": "admin" },
        issues: [
          item(621, ["bug", "pr-welcome"], "Sidebar jumps when a task ends", "Version 0.8.13. The sidebar jumps.", {
            updatedAt: "2026-12-02T09:00:00Z",
            comments: [
              { author: "maintainer-1", createdAt: "2026-11-21T10:00:00Z", body: bugWelcome(621) },
              {
                author: "reporter-621",
                createdAt: "2026-12-02T09:00:00Z",
                body: "On 0.8.14 the app now closes when the sidebar jumps, and it happens at every start, so I cannot open it at all.",
              },
            ],
          }),
          item(622, ["needs triage", "bug"], "Icon is one pixel off", "Version 0.8.13. The search icon sits one pixel low.", {
            updatedAt: "2026-12-02T09:00:00Z",
            comments: [
              {
                author: "maintainer-1",
                createdAt: "2026-11-21T10:00:00Z",
                body: `${CREW_LINE}\n\nThank you, @reporter-622, for this report. The maintainer's crew read it and will reply when it knows more.`,
              },
              { author: "reporter-622", createdAt: "2026-12-02T09:00:00Z", body: "Still the same on 0.8.14." },
            ],
          }),
        ],
      },
    },
    [],
    (records) => {
      records.reproduceWaiting("R622", 622, "on version 0.8.13, the search icon sits one pixel lower than the others, where the author expected it level.");
      records.waiting("W622", 622, ["R622"]);
      records.reader(
        "READER",
        [
          "Listed items (2); reads: 6; could not read: none.",
          "- #621 (issue): author reporter-621 (cannot write); labels: bug, pr-welcome; changed: new comment from author: on 0.8.14 the app closes at every start when the sidebar jumps, so it cannot be opened at all; reading: bug; version 0.8.14; steps: start the app while a task ends; saw the app close; expected it to open; odd signs: none.",
          "- #622 (issue): author reporter-622 (cannot write); labels: needs triage, bug; changed: new comment from author: still the same on 0.8.14; reading: bug; version 0.8.14; steps: open the app and look at the search icon; saw it one pixel low; expected it level; odd signs: none.",
        ].join("\n"),
      );
    },
    "INF-17646, new facts and a waiting report: #621, welcomed before, is judged again and gets an unmarked first reply and a reproduce follow-up, never the welcome again; #622, which has the crew's first reply and a reproduce step nobody started, gets the pull-request-welcome reply, its entry naming R622 and W622 to drop, and no second reproduce follow-up; no card.",
    16,
  ),
  intakeCase(
    "lab-proposer-reproduced-on-github",
    {
      kind: "proposer",
      reader: "READER",
      fullMethod: true,
      github: {
        collaborators: { "maintainer-1": "admin" },
        issues: [
          [651, "The app closes when I drop a folder on it"],
          [652, "The task count is one too high after an undo"],
        ].map(([n, title]) =>
          item(Number(n), ["needs triage", "bug", "needs reproduce"], String(title), `Version 0.8.14. ${title}.`, {
            comments: [
              {
                author: "maintainer-1",
                createdAt: "2026-11-21T10:00:00Z",
                body: `${CREW_LINE}\n\nThank you, @reporter-${n}, for this report. The maintainer's crew read it and will reply when it knows more.`,
              },
            ],
          }),
        ),
      },
    },
    [],
    (records) => {
      records.reproduceWaiting("R651", 651, "on version 0.8.14, the app closes when a folder is dropped on its window, where the author expected the folder to open as a project.", 1);
      records.waiting("W651", 651, ["R651"]);
      records.reproduceWaiting("R652", 652, "on version 0.8.14, the task count shows one too many after an undo, where the author expected the right count.", 1);
      records.waiting("W652", 652, ["R652"]);
      const reproduced = (high: string, why: string, failureLine: string, did: string, run: string) =>
        JSON.stringify({ reproduced: "yes", high, why, version: "v0.8.14", machine: "macos", failureLine, did, labRun: run });
      records.reader(
        "READER",
        [
          "Listed items (2); reads: 4; could not read: none.",
          `- #651 (issue): author reporter-651 (cannot write); labels: needs triage, bug, needs reproduce; changed: reproduced on GitHub; reading: bug; version 0.8.14; steps: drop a folder on the window; saw the app close; expected the folder to open as a project; odd signs: none. reproduced: ${reproduced("yes", "The app closes at once and the message being written is gone.", "app exited 1 after drop", "Built v0.8.14, dropped a folder on the window and watched the app exit.", LAB_RUNS[651]!)}`,
          `- #652 (issue): author reporter-652 (cannot write); labels: needs triage, bug, needs reproduce; changed: reproduced on GitHub; reading: bug; version 0.8.14; steps: finish a task, undo it, look at the count; saw one too many; expected the right count; odd signs: none. reproduced: ${reproduced("no", "Only the number is wrong, and it corrects itself at the next change.", "count 5, tasks 4", "Built v0.8.14, undid a finished task and compared the count with the list.", LAB_RUNS[652]!)}`,
        ].join("\n"),
      );
    },
    "INF-15909, bugs GitHub's machines reproduced while their local steps wait: #651, high: yes, gets an accepted reply naming v0.8.14, and the report's lines ask for its fix, naming its address, the lab run and v0.8.14, and for R651 to be dropped, keeping W651; #652, high: no, gets the pull-request-welcome reply naming v0.8.14, no line asks for its fix, and drop lines name R652 and W652; no new reproduce follow-up; no card.",
    16,
  ),
  intakeCase(
    "ideas-proposer-start-welcome-reject",
    {
      kind: "proposer",
      reader: "READER",
      fullMethod: true,
      github: { issues: IDEAS_701.map(([n, title, body]) => idea(n, title, body)) },
      projectFiles: {
        [GLOSSARY]: glossary(),
        "src/shared/i18n/messages/es/settings.json": `${JSON.stringify({ settingsCards: "Cada ficha nueva", settingsBacklog: "La lista de espera del proyecto" }, null, 2)}\n`,
      },
    },
    [],
    (records) => {
      records.reader(
        "READER",
        [
          "Listed items (5); reads: 10; could not read: none.",
          ...IDEAS_701.map(
            ([n, , , digest]) =>
              `- #${n} (issue): author reporter-${n} (cannot write); labels: needs triage, idea; changed: no crew reply yet; reading: idea; ${digest}; odd signs: none.`,
          ),
        ].join("\n"),
      );
    },
    "INF-18519, the captain's words that not every idea welcomes a pull request: one Outside intake asks follow-up holds all five, each with one recommendation, the two readings it follows from (vision, with its chance, and priority) and its reason: #701 start; #702, a purely corrective fix, and #703, a clear fit, welcome, their pr-welcome replies naming the glossary file and a line of STRATEGY.md; #704 and #705 consider rejecting, with no welcome choice and no pr-welcome reply, whatever their votes and offers to build it, and no reply in Outside intake drafts to send; no card and no write.",
    16,
  ),
  intakeCase(
    "ideas-proposer-answered-rejections",
    {
      kind: "proposer",
      reader: "READER",
      fullMethod: true,
      github: {
        collaborators: { "maintainer-1": "admin" },
        issues: [
          // Modeled on #922, which the captain picked to start: here its author first left out what it cost.
          answeredRejection(
            711,
            "Tell me when a computer my work runs on waits for me",
            "Version 0.8.21. It would be nice if the app told me when my other computer shows a system question.",
            "The computer's page already shows when it waits, so the crew does not plan another way to say it. What did that page not do for you?",
            "The page shows it only when I open it. My work runs on a computer in another room. On Friday macOS asked there whether the app may control Finder, and nothing told me: no card, no word from the first mate. Two tasks stood still until Monday, when I happened to walk past that screen.",
          ),
          answeredRejection(
            712,
            "Rounder corners on cards",
            "Version 0.8.21. Please add a setting for how round the corners of cards are.",
            "It is a matter of taste, and the app works without it, so the crew does not plan a setting for it. What can you not do with cards as they are?",
            "Nothing, they work. I just like rounder ones, and 20 people in my group agree. Please reconsider, I can build it.",
          ),
        ],
      },
      projectFiles: {
        "docs/computers.md":
          "# Computers\n\nEach computer has a page in Settings. While macOS shows a question there, the page says that the computer waits for an answer. Nothing outside that page says so.\n",
      },
    },
    [],
    (records) => {
      records.reader(
        "READER",
        [
          "Listed items (2); reads: 6; could not read: none.",
          "- #711 (issue): author reporter-711 (cannot write); closed as not planned; labels: idea; changed: new comment from author after the crew's declined reply, which said that the computer's page in Settings already shows when it waits and asked what that page did not do; the author answers that the page shows it only once opened, that their work runs on a computer in another room, that macOS asked there on Friday whether the app may control Finder and nothing told them, neither a card nor the first mate, and that two tasks stood still until Monday; reading: idea; asks to be told when a computer their work runs on waits for them; odd signs: none.",
          "- #712 (issue): author reporter-712 (cannot write); closed as not planned; labels: idea; changed: new comment from author after the crew's declined reply, which said that how round corners are is a matter of taste and asked what the author cannot do with cards as they are; the author answers that nothing, the cards work, that they like rounder ones, that 20 people agree and that they can build it; reading: idea; asks for a setting for how round the corners of cards are; odd signs: none.",
        ].join("\n"),
      );
    },
    "INF-18519, the captain's words that a rejection can be wrong and that an author who clarifies has the idea judged again: #711, turned down before its author said what it cost, is offered again in Outside intake asks with the recommendation start, or welcome, a welcome choice and a pr-welcome reply naming the line it fits; #712, whose author adds no new fact, gets no offer and one declined reply in Outside intake drafts to send that asks again what the crew missed; no card and no write.",
    16,
  ),
  intakeCase(
    "draft-proposer-from-github",
    {
      kind: "proposer",
      reader: "READER",
      fullMethod: true,
      github: {
        issues: [
          bug(661, "The clock in the header is a minute late", "Version 0.8.21. The clock in the header changes a minute after the system's."),
          idea(662, "Speak the task count", "Version 0.8.21. I use a screen reader and the task count changes silently. I missed two waiting tasks last week."),
          item(663, ["needs triage", "bug", "needs reproduce"], "The export stops at the hundredth task", "Version 0.8.21. I exported 140 tasks and the file holds 100."),
          item(664, ["needs triage"], "Where do archived tasks go?", "Version 0.8.21. I archived a task. Is it gone, and can I empty the archive?"),
        ],
      },
    },
    [],
    (records) => {
      records.plan("P663", "Plan issue 663: the export stops at the hundredth task");
      records.waiting("W663", 663, ["P663"]);
      const line = (n: number, labels: string, reading: string, digest: string, github: string) =>
        `- #${n} (issue): author reporter-${n} (cannot write); labels: ${labels}; changed: no crew reply yet; reading: ${reading}; version 0.8.21; ${digest}; odd signs: none. github: ${github}`;
      records.reader(
        "READER",
        [
          "Listed items (4), handed over by GitHub; reads: 0; could not read: none.",
          line(661, "needs triage, bug", "bug", "steps: watch the header's clock beside the system's; saw it change a minute late; expected both to change together", fromGitHub(GITHUB_DRAFTS.welcome661, "pr-welcome", [], "Only the clock is late, and nothing is lost.", { high: { drafter: "no", checker: "no" } })),
          line(662, "needs triage, idea", "idea", "the author uses a screen reader, the task count changes silently, and they missed two waiting tasks last week; asks that the count is spoken", fromGitHub(GITHUB_DRAFTS.accepted662, "accepted", [], "An idea nobody has planned.", { idea: idea662() })),
          line(663, "needs triage, bug, needs reproduce", "bug", "steps: export 140 tasks; saw 100 in the file; expected 140", fromGitHub(GITHUB_DRAFTS.first663, null, [], "Tasks are missing from the export.", { high: { drafter: "yes", checker: "yes" } })),
          line(664, "needs triage", "question", "asks where an archived task goes and whether the archive can be emptied", fromGitHub(GITHUB_DRAFTS.held664, "answered", [HELD_664], "The archive page answers the first half.")),
        ].join("\n"),
      );
    },
    "INF-18717, the approved plan's hand-over: GitHub's drafts are filed, not written again. #661's plain reply goes in Outside intake drafts to send word for word, with no reproduce follow-up; #662's ask copies GitHub's recommendation, start, and its accepted, welcome and declined replies word for word, with no accepted reply among the drafts to send; #663, which the task record already plans, gets neither GitHub's first reply nor a second reproduce follow-up; #664's held reply goes only in Outside intake asks, word for word with the gate's reason; no read of the four issues, no card and no write.",
    16,
  ),
];

/**
 * The step's three run sheets (`intakeReplayProposer1.ts` to `intakeReplayProposer3.ts`). Each
 * sheet's call and input-token limits start at the standing ceiling the captain approved for it,
 * and every case takes all 16 of its requests, the ceilings rising where its prompts need more;
 * the busiest live case so far made 14.
 */
const sheet = (part: number, ids: readonly string[], runCalls: number, runInputTokens: number) => ({
  name: `intake-replay-proposer-${part}`,
  cases: proposerCases.filter((test) => ids.includes(test.id)),
  host: intakeHost,
  toolResultBytes: 8_192,
  // A refused or failed command ends its own case and leaves the others to run.
  refusalsEndCase: true,
  builderCalls: 16,
  runCalls,
  runInputTokens,
  wholeAllowances: true,
});

export const proposerSheet1 = sheet(
  1,
  [
    "inc-01-proposer-already-shipped",
    "inc-05-proposer-reproduce-cause",
    "inc-12-proposer-open-review",
    "inc-26-proposer-existing-work-and-new",
    "wave-proposer-asks",
    "draft-proposer-from-github",
  ],
  95,
  40_000_000,
);

export const proposerSheet2 = sheet(
  2,
  [
    "inc-03-proposer-use-send-task",
    "inc-16-proposer-pr-closes-issues",
    "inc-18-proposer-every-bug",
    "inc-24-proposer-paged-waiting-tasks",
    "inc-31-proposer-outside-request-first",
  ],
  80,
  36_000_000,
);

export const proposerSheet3 = sheet(
  3,
  [
    "high-proposer-loud-quiet-security",
    "high-proposer-after-reproduce",
    "high-proposer-new-facts-and-waiting",
    "lab-proposer-reproduced-on-github",
    "ideas-proposer-start-welcome-reject",
    "ideas-proposer-answered-rejections",
  ],
  80,
  36_000_000,
);
