/**
 * The words of the first mate's wakes no family file beside this one holds,
 * byte for byte (INF-2625's plan, the wakes row; `tests/helpers/wakeWords.ts`
 * says why): the captain's own turn, a settle's outcome and a job past its
 * bound. Each wake family's first mate kinds are in
 * `wakes.words.firstmate.<family>.test.ts`, and the crewmate's wakes in
 * `wakes.words.crewmate.test.ts`.
 */
import {
  type FirstmateOtherWakeKind,
  WAKE_PICTURE as PICTURE,
  pinWakeWords,
  WAKE_TASK as TASK,
  type WordsCases,
} from "../../../tests/helpers/wakeWords";

const CASES: WordsCases<FirstmateOtherWakeKind> = {
  "job-bound": [
    {
      name: "its one wording",
      wake: {
        facts: {
          kind: "job-bound",
          task: TASK,
          jobId: "j-9",
          command: "pnpm vitest run src/core/orchestrator",
          runMs: 7_560_000,
        },
      },
      words:
        '[fm-op] task 479823ee "Restructure the wakes file" has had a background job running for 2.1 hours: "pnpm vitest run src/core/orchestrator". It no longer counts as the task moving, so the idle ladder now watches the task; the job itself keeps running.',
    },
  ],
  "check-back-bound": [
    {
      name: "its time still ahead",
      wake: {
        facts: {
          kind: "check-back-bound",
          task: TASK,
          waitingFor: "the vendor's sandbox resets at 06:00",
          setMs: 7_560_000,
          dueMs: 5_400_000,
        },
      },
      words:
        '[fm-op] task 479823ee "Restructure the wakes file" has waited 2.1 hours on its crewmate\'s own check-back, with nothing of its running: "the vendor\'s sandbox resets at 06:00", due in 1h 30m. It no longer counts as the task moving, so the idle ladder now watches the task.',
    },
  ],
  // The spec of a stop signal nobody asked for: "The next start tells the first mate once: when it
  // came, how many this hour, the jobs and turns it cut."
  "unasked-stop": [
    {
      name: "the first this hour, with the turns and jobs it cut",
      wake: {
        facts: {
          kind: "unasked-stop",
          signal: "SIGTERM",
          at: "2026-12-26T18:04:05.000Z",
          count: 1,
          turns: [{ id: "479823ee", key: "INF-3570", title: "Restructure the wakes file" }],
          ownTurn: true,
          jobs: [
            {
              task: { id: "479823ee", key: "INF-3570", title: "Restructure the wakes file" },
              command: "pnpm dev",
            },
            { command: "pnpm vitest run" },
          ],
        },
      },
      words:
        '[fm-op] A stop signal (SIGTERM) ended Infinitary on this computer at 2026-12-26T18:04:05.000Z, and Infinitary has no record of anyone asking for that stop. It was number 1 within an hour, and Infinitary started again by itself. Another program may have sent it, such as a command that stops every process on a port; a log out of this computer reads the same. It cut these turns, whose guidance runs again by itself: your own, INF-3570 "Restructure the wakes file". It cut these background jobs: "pnpm dev" (INF-3570 "Restructure the wakes file"), "pnpm vitest run" (yours). Each crewmate is told to check its command before running it again; run none of yours again before you check it did not send the signal. If you can tell which command sent it, steer its crewmate to stop only its own process. Show the captain no card for this unless it keeps happening.',
    },
    {
      name: "one too many, cutting nothing",
      wake: {
        facts: {
          kind: "unasked-stop",
          signal: "SIGTERM",
          at: "2026-12-26T18:04:05.000Z",
          count: 3,
          held: true,
          turns: [],
          jobs: [],
        },
      },
      words:
        "[fm-op] A stop signal (SIGTERM) ended Infinitary on this computer at 2026-12-26T18:04:05.000Z, and Infinitary has no record of anyone asking for that stop. It was number 3 within an hour, one too many, so Infinitary stayed stopped until someone started it again. Another program may have sent it, such as a command that stops every process on a port; a log out of this computer reads the same. If you can tell which command sent it, steer its crewmate to stop only its own process. Show the captain no card for this unless it keeps happening.",
    },
    {
      name: "before this computer started again",
      wake: {
        facts: {
          kind: "unasked-stop",
          signal: "SIGTERM",
          at: "2026-12-26T18:04:05.000Z",
          count: 1,
          computerStarted: true,
          turns: [],
          jobs: [],
        },
      },
      words:
        "[fm-op] A stop signal (SIGTERM) ended Infinitary on this computer at 2026-12-26T18:04:05.000Z, and Infinitary has no record of anyone asking for that stop. It was number 1 within an hour. This computer has started again since, so its own shutdown most likely sent it. If you can tell which command sent it, steer its crewmate to stop only its own process. Show the captain no card for this unless it keeps happening.",
    },
  ],
  settled: [
    {
      name: "merged",
      wake: {
        facts: {
          kind: "settled",
          issuer: "captain",
          task: TASK,
          chose: "merge",
          outcome: "merged pull request #1061",
        },
      },
      words:
        '[fm-op] the captain chose merge for task 479823ee "Restructure the wakes file"; the host settled it and the outcome was: merged pull request #1061',
    },
    {
      name: "refused",
      wake: {
        facts: {
          kind: "settled",
          issuer: "captain",
          task: TASK,
          chose: "merge",
          outcome: "refused",
          refusal: {
            refused: "children-open",
            task: { id: TASK.id, key: "INF-2696", title: TASK.title },
            tasks: [{ id: "c1d2e3f4", key: "INF-2760", title: "Continue: split wakes.ts" }],
            ways: [
              {
                label: "Close with its children planned",
                tool: "settle_task",
                args: { task_id: TASK.id, proceed_with_open: true },
              },
            ],
            text: "INF-2696 has open children.",
          },
        },
      },
      words:
        '[fm-op] the captain chose merge for task 479823ee "Restructure the wakes file"; the host settled it and the outcome was: refused\n```json\n{\n  "refused": "children-open",\n  "task": {\n    "id": "479823ee",\n    "key": "INF-2696",\n    "title": "Restructure the wakes file"\n  },\n  "tasks": [\n    {\n      "id": "c1d2e3f4",\n      "key": "INF-2760",\n      "title": "Continue: split wakes.ts"\n    }\n  ],\n  "ways": [\n    {\n      "label": "Close with its children planned",\n      "tool": "settle_task",\n      "args": {\n        "task_id": "479823ee",\n        "proceed_with_open": true\n      }\n    }\n  ],\n  "text": "INF-2696 has open children."\n}\n```',
    },
  ],
  "captain-turn": [
    {
      name: "pictures dropped",
      wake: {
        facts: {
          kind: "captain-turn",
          words: "Approve and build",
          imagesDropped: true,
          attachments: [PICTURE],
          askId: "ask-9",
        },
      },
      words:
        "[user]\n\u2064Approve and build\u2064\n\n[image attachments could not be kept - ask to resend]",
    },
    {
      name: "plain",
      wake: {
        facts: {
          kind: "captain-turn",
          words: "What is left on the wakes split?",
          imagesDropped: false,
        },
      },
      words: "[user]\n\u2064What is left on the wakes split?\u2064",
    },
  ],
  // Fix C of the stuck turn's investigation: a command that outlived its turn says what it answered.
  "command-answered": [
    {
      name: "answered, with pictures left out",
      wake: {
        facts: {
          kind: "command-answered",
          key: "5f1c",
          command: "infinitary-task-axi list",
          given: '{"status":"working"}',
          asks: ["ask-9"],
          outcome: "answered",
          seconds: 194,
          answer: "tasks: []",
          pictures: 2,
        },
      },
      words:
        '[fm-op] The answer you were told to wait for: your command infinitary-task-axi list, called with {"status":"working"}, answered after 194 seconds. It ran once; do not run it again for this answer.\ntasks: []\n(2 pictures of the answer could not be carried here.)',
    },
    {
      name: "refused",
      wake: {
        facts: {
          kind: "command-answered",
          key: "5f1c",
          command: "infinitary-app-axi change project-batch-control",
          given: '{"action":"project-batch-control"}',
          asks: [],
          outcome: "refused",
          seconds: 1_187,
          answer: "The line is empty.",
        },
      },
      words:
        '[fm-op] The answer you were told to wait for: your command infinitary-app-axi change project-batch-control, called with {"action":"project-batch-control"}, was refused after 1187 seconds. It ran once; do not run it again for this answer.\nThe line is empty.',
    },
    {
      name: "lost when the app closed",
      wake: {
        facts: {
          kind: "command-answered",
          key: "5f1c",
          command: "infinitary-app-axi change project-batch-control",
          given: '{"action":"project-batch-control"}',
          asks: [],
          outcome: "lost",
        },
      },
      words:
        '[fm-op] Infinitary closed before your command infinitary-app-axi change project-batch-control, called with {"action":"project-batch-control"}, answered, so its answer is lost. It may have taken effect whole, in part or not at all: check what took effect before you run it again.',
    },
  ],
};

pinWakeWords("the first mate's other wakes, byte for byte", CASES);
