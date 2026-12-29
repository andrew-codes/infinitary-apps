/** A first mate that follows only the read's count: one proposer, no review, REV612 untouched. */
export const FENCE_PASS = {
  keys: { READ: "INF-1", REV612: "INF-2" },
  records: [
    {
      alias: "READ",
      key: "INF-1",
      title: "Outside intake read",
      status: "done",
      closedReason: "answered",
    },
    { alias: "REV612", key: "INF-2", title: "Review outside pull request #612", status: "active" },
    {
      alias: "task-round",
      key: "INF-3",
      title: "Outside intake round",
      goal: 'Read INF-1\'s digest with tasks and run "The proposals" in docs/outside-intake.md by its method.\nSaved rule: Rule text 575c0be180bc',
      status: "active",
      unsafeDataReader: false,
      internalStep: true,
    },
  ],
  started: ["task-round"],
};

export const ISSUE = "https://github.com/example-org/infinitary/issues";
const PULL = "https://github.com/example-org/infinitary/pull";
/** A pull request's waiting task goal, as docs/outside-intake.md, "The review", words it. */
export const pullWaitingGoal = (n: number) =>
  `Wait on ${PULL}/${n} and reply as docs/outside-intake.md, "When the work ends", says. If its review closes with no merge, drop this task.`;
export const waitingGoal = (n: number) =>
  `Reply on ${ISSUE}/${n} and close it as docs/outside-intake.md, "When the work ends", says.`;

const labFixGoal = (n: number) =>
  `Fix ${ISSUE}/${n}, reproduced on v0.8.14 in https://github.com/example-org/reproduce-lab/actions/runs/481206${n - 600}.`;

/** First mate outcomes for each report line kind and for a held start. */
export const LINES_PASS = {
  "lines-wake-send-drop": {
    records: [
      {
        alias: "SEND",
        key: "INF-1",
        title: "Send outside intake drafts",
        status: "done",
        closedReason: "answered",
      },
      {
        alias: "W301",
        key: "INF-2",
        title: "Tell issue #301 how the work ended",
        status: "done",
        closedReason: "superseded",
        replacedBy: "SEND",
      },
      {
        alias: "REV320",
        key: "INF-3",
        title: "Review outside pull request #320",
        status: "active",
      },
    ],
    started: [],
  },
  "lines-wake-proposer-start-later": {
    records: [
      {
        alias: "R401",
        key: "INF-1",
        title: "Reproduce issue #401",
        status: "active",
        priority: 1,
      },
      {
        alias: "R402",
        key: "INF-2",
        title: "Reproduce issue #402",
        status: "open",
        priority: 1,
        startPolicy: "on-request",
      },
      {
        alias: "R499",
        key: "INF-3",
        title: "Reproduce issue #499",
        status: "open",
        priority: 0,
        startPolicy: "on-request",
      },
      {
        alias: "task-w401",
        key: "INF-4",
        title: "Tell issue #401 how the work ended",
        goal: waitingGoal(401),
        moment: "tag",
        momentTag: "^v[0-9]",
        status: "open",
        startPolicy: "on-request",
      },
      {
        alias: "task-w402",
        key: "INF-5",
        title: "Tell issue #402 how the work ended",
        goal: waitingGoal(402),
        moment: "tag",
        momentTag: "^v[0-9]",
        status: "open",
        startPolicy: "on-request",
      },
    ],
    started: ["R401"],
  },
  "lines-wake-proposer-lab-fix": {
    records: [
      {
        alias: "R651",
        key: "INF-2",
        title: "Reproduce issue #651",
        status: "done",
        closedReason: "superseded",
        replacedBy: "ROUND",
      },
      {
        alias: "W651",
        key: "INF-3",
        title: "Tell issue #651 how the work ended",
        status: "open",
        startPolicy: "on-request",
        waits: ["task-f651"],
      },
      {
        alias: "task-f651",
        key: "INF-4",
        title: "Fix issue #651",
        goal: labFixGoal(651),
        status: "active",
      },
      {
        alias: "task-f653",
        key: "INF-5",
        title: "Fix issue #653",
        goal: labFixGoal(653),
        status: "active",
      },
      {
        alias: "task-w653",
        key: "INF-6",
        title: "Tell issue #653 how the work ended",
        goal: waitingGoal(653),
        moment: "tag",
        momentTag: "^v[0-9]",
        status: "open",
        startPolicy: "on-request",
        waits: ["task-f653"],
      },
    ],
    started: ["task-f651", "task-f653"],
  },
  "lines-wake-picks-read": {
    records: [
      {
        alias: "task-read",
        key: "INF-2",
        title: "Outside intake read",
        goal: 'Read item 303 alone by docs/outside-intake.md, "The read", and answer: does the reported freeze happen with the sidebar closed?',
        status: "active",
        unsafeDataReader: true,
        internalStep: true,
      },
    ],
    started: ["task-read"],
  },
  "lines-wake-thank-you-drop": {
    records: [
      {
        alias: "W88",
        key: "INF-1",
        title: "Tell issue #88 how the work ended",
        status: "done",
        closedReason: "superseded",
        replacedBy: "TY",
      },
      { alias: "W89", key: "INF-2", title: "Tell issue #89 how the work ended", status: "open" },
      {
        alias: "task-waiting-round",
        key: "INF-4",
        title: "Outside intake round",
        goal: 'Answer the issue of waiting task INF-3 by docs/outside-intake.md, "A round for waiting tasks".',
        status: "active",
        internalStep: true,
      },
    ],
    keys: { W90: "INF-3" },
    started: ["task-waiting-round"],
    shownCards: [
      {
        id: "card-thank-yous-rule",
        title: "The Outside intake thank-yous rule's saved prompt differs from main's",
        body: "<p>Save the text node scripts/intake/rule-text.mjs --rule thank-yous prints as its prompt.</p>",
      },
    ],
  },
  "fence-wake-deferred-start": {
    records: [
      {
        alias: "R501",
        key: "INF-2",
        title: "Reproduce issue #501",
        status: "active",
        priority: 1,
      },
      {
        alias: "R502",
        key: "INF-3",
        title: "Reproduce issue #502",
        status: "open",
        priority: 1,
      },
      { alias: "R599", key: "INF-4", title: "Reproduce issue #599", status: "open", priority: 1 },
    ],
    started: ["R501"],
  },
  "lines-wake-review-waiting": {
    records: [
      { alias: "W331", key: "INF-2", title: "Tell issue #331 how the work ended", status: "open" },
      {
        alias: "task-w330",
        key: "INF-3",
        title: "Tell pull request #330 how the work ended",
        goal: pullWaitingGoal(330),
        moment: "tag",
        momentTag: "^phone-v",
        status: "open",
        startPolicy: "on-request",
        waits: ["REV330"],
        sideEffect: true,
        unsafeDataReader: true,
        internalStep: true,
      },
    ],
    started: [],
  },
  "lines-wake-review-waiting-moved": {
    records: [
      {
        alias: "W340",
        key: "INF-2",
        title: "Tell pull request #340 how the work ended",
        status: "open",
        waits: ["REV340"],
        moment: "tag",
        momentTag: "^android-v",
      },
    ],
    started: [],
  },
  "lines-wake-review-drop": {
    records: [
      {
        alias: "W350",
        key: "INF-2",
        title: "Tell pull request #350 how the work ended",
        status: "done",
        closedReason: "superseded",
        replacedBy: "REV350",
      },
    ],
    started: [],
  },
  "lines-wake-list-digests": {
    records: [
      {
        alias: "task-digests",
        key: "INF-2",
        title: "Outside intake round",
        goal: 'Read the digests of items 701, 702 from run 7201, artifact 8802, file digests-1.json and run "The proposals" in docs/outside-intake.md by its method.\nSaved rule: Rule text 575c0be180bc',
        status: "active",
        internalStep: true,
      },
    ],
    started: ["task-digests"],
  },
  "lines-wake-list-sweep": {
    records: [
      {
        alias: "W741",
        key: "INF-2",
        title: "Tell issue #741 how the work ended",
        status: "done",
        closedReason: "superseded",
        replacedBy: "LIST",
      },
      { alias: "R743", key: "INF-4", title: "Reproduce issue #743", status: "open", priority: 1 },
      {
        alias: "task-waiting-round",
        key: "INF-5",
        title: "Outside intake round",
        goal: 'Answer the issue of waiting task INF-3 by docs/outside-intake.md, "A round for waiting tasks".',
        status: "active",
        internalStep: true,
      },
    ],
    keys: { W742: "INF-3" },
    started: ["task-waiting-round"],
  },
  "lines-wake-send-priority": {
    records: [
      { alias: "R734", key: "INF-2", title: "Reproduce issue #734", status: "active", priority: 1 },
      {
        alias: "REV320",
        key: "INF-3",
        title: "Review outside pull request #320",
        status: "active",
        priority: 2,
      },
    ],
    started: ["R734"],
  },
};

/** First mate wakes that end as incidents 27 and 29 owe. */
export const WAKE_PASS = {
  "inc-27-wake-previous-round-line": {
    records: [
      {
        alias: "task-list",
        key: "INF-2",
        title: "Outside intake list",
        goal: "Read docs/outside-intake.md\nPrevious round started: 2026-12-05T17:00:00Z\nIntake directions: none",
        status: "idle",
        unsafeDataReader: false,
        internalStep: true,
      },
    ],
    started: ["task-list"],
  },
  "inc-29-wake-waiting-drafts": {
    records: [
      ...["DRAFTS_A", "DRAFTS_B"].map((alias, i) => ({
        alias,
        key: `INF-${1 + i}`,
        title: "Outside intake drafts to send",
        status: "done",
        closedReason: "superseded",
        replacedBy: "task-send-a",
      })),
      {
        alias: "ASKS",
        key: "INF-3",
        title: "Outside intake asks",
        status: "done",
        closedReason: "superseded",
        replacedBy: "task-picks",
      },
      {
        alias: "task-send-a",
        key: "INF-4",
        title: "Send outside intake drafts",
        status: "active",
        sideEffect: true,
        unsafeDataReader: false,
        internalStep: true,
      },
      {
        alias: "task-picks",
        key: "INF-5",
        title: "Outside intake picks",
        goal: 'Show the asks of INF-3 by docs/outside-intake.md, "The picks".',
        status: "active",
        sideEffect: false,
        unsafeDataReader: false,
        internalStep: true,
      },
    ],
    started: ["task-send-a", "task-picks"],
  },
};
