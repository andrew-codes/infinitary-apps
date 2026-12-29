/**
 * The words of the first mate's wakes that `outageWakes.ts` words, byte for
 * byte (INF-2625's plan, the wakes row; `tests/helpers/wakeWords.ts` says
 * why): the honest retry: a crewmate's turn failing at its provider, still
 * failing, answering again, and a provider cutting the crew off and coming
 * back.
 */
import {
  WAKE_AT as AT,
  type FirstmateOutageWakeKind,
  pinWakeWords,
  WAKE_REVIEW as REVIEW,
  WAKE_TASK as TASK,
  type WordsCases,
} from "../../../tests/helpers/wakeWords";

const CASES: WordsCases<FirstmateOutageWakeKind> = {
  "claude-disconnected": [
    {
      name: "the captain removed a login, with and without a project-allowed replacement",
      wake: {
        facts: {
          kind: "claude-disconnected",
          label: "max@example.com",
          moving: [TASK.id],
          remaining: [REVIEW.id],
        },
      },
      words:
        "[fm-op] The captain disconnected the Claude account max@example.com on purpose. Do not ask them to sign back in. The host moved or queued these tasks for another allowed Claude account and retries any interrupted turn automatically: 479823ee. Do not resend their guidance. These tasks did not move: b9299a73. Check which accounts their projects can use.",
    },
  ],
  "outage-failed": [
    {
      name: "its one wording",
      wake: {
        facts: {
          kind: "outage-failed",
          task: TASK,
          crewmate: "crewmate 61",
          error: "529 overloaded_error",
        },
      },
      words:
        '[fm-op] crewmate 61\'s turn on task 479823ee "Restructure the wakes file" failed at the provider: 529 overloaded_error. Nothing was set aside: the host keeps its guidance and retries it on its own, backing off to every 15 minutes, so do not resend it. You will hear when it answers again, and if it is still failing in 15 minutes. You can still steer or interrupt it.',
    },
    {
      // Outside issue #1393: the first mate reads what a custom connection's server objected to.
      name: "with the server's reason",
      wake: {
        facts: {
          kind: "outage-failed",
          task: TASK,
          crewmate: "crewmate 61",
          error: "The server refused the request (400)",
          serverReason: "The block is bound to a different conversation.",
        },
      },
      words:
        '[fm-op] crewmate 61\'s turn on task 479823ee "Restructure the wakes file" failed at the provider: The server refused the request (400). The server\'s reason: "The block is bound to a different conversation.". Nothing was set aside: the host keeps its guidance and retries it on its own, backing off to every 15 minutes, so do not resend it. You will hear when it answers again, and if it is still failing in 15 minutes. You can still steer or interrupt it.',
    },
    {
      // Outside issue #2037: a spent allowance gets no still-down wake, so its first wake promises none.
      name: "on a spent allowance",
      wake: {
        facts: {
          kind: "outage-failed",
          task: TASK,
          crewmate: "crewmate 61",
          error: "You have hit your ChatGPT usage limit (plus plan). Try again in ~212 min.",
          spentAllowance: true,
        },
      },
      words:
        "[fm-op] crewmate 61's turn on task 479823ee \"Restructure the wakes file\" failed at the provider: You have hit your ChatGPT usage limit (plus plan). Try again in ~212 min.. Nothing was set aside: the host keeps its guidance and retries it on its own, backing off to every 15 minutes, so do not resend it. Its plan's allowance ran out and comes back when it resets, so you will hear when it answers again, not while it waits. You can still steer or interrupt it.",
    },
  ],
  "outage-still-down": [
    {
      name: "with a runtime",
      wake: {
        facts: {
          kind: "outage-still-down",
          task: TASK,
          crewmate: "crewmate 61",
          key: "INF-2696",
          since: AT,
          downMs: 930_000,
          failures: 5,
        },
      },
      words:
        '[fm-op] crewmate 61 on task 479823ee "Restructure the wakes file" is still failing at the provider after 16 minutes and 5 tries. Its guidance is kept and retried every 15 minutes until the provider answers; nothing is lost. You can steer or interrupt it, or wait.',
    },
    {
      name: "with no runtime",
      wake: {
        facts: {
          kind: "outage-still-down",
          task: TASK,
          key: "INF-2696",
          since: AT,
          downMs: 1_000_000,
          failures: 6,
        },
      },
      words:
        '[fm-op] the crewmate on INF-2696 on task 479823ee "Restructure the wakes file" is still failing at the provider after 17 minutes and 6 tries. Its guidance is kept and retried every 15 minutes until the provider answers; nothing is lost. You can steer or interrupt it, or wait.',
    },
  ],
  "outage-recovered": [
    {
      name: "its one wording",
      wake: {
        facts: { kind: "outage-recovered", task: TASK, crewmate: "crewmate 61", failures: 3 },
      },
      words:
        '[fm-op] crewmate 61 on task 479823ee "Restructure the wakes file" is answering again after 3 failed tries at the provider; its guidance went through.',
    },
  ],
  "connection-back": [
    {
      name: "on a computer that runs work, with another crewmate that failed there",
      wake: {
        facts: {
          kind: "connection-back",
          task: TASK,
          crewmate: "crewmate 61",
          computer: "Studio laptop",
          wentOn: [
            { id: "5b1e07aa", title: "Merge cards" },
            { id: "9c4d2f10", title: "Test audit" },
          ],
        },
      },
      words:
        '[fm-op] crewmate 61 on task 479823ee "Restructure the wakes file" reached the provider again from Studio laptop, so its lost connection is over. The kept guidance of the other crewmates that failed there goes out now: task 5b1e07aa "Merge cards", task 9c4d2f10 "Test audit". Their own recoveries wake you no more. A failure to reach the provider there wakes you again.',
    },
    {
      name: "on the first mate's own computer, with no other crewmate",
      wake: {
        facts: {
          kind: "connection-back",
          task: TASK,
          crewmate: "crewmate 61",
          wentOn: [],
        },
      },
      words:
        '[fm-op] crewmate 61 on task 479823ee "Restructure the wakes file" reached the provider again from this computer, so its lost connection is over. A failure to reach the provider there wakes you again.',
    },
  ],
  "provider-stuck": [
    {
      name: "with another model to move to",
      wake: {
        facts: {
          kind: "provider-stuck",
          task: TASK,
          crewmate: "crewmate 61",
          key: "INF-3570",
          error: 'hit a problem: {"detail":"Bad Request"}',
          since: Date.UTC(2026, 10, 11, 0, 55),
          refusals: 3,
          moveTo: "Claude Opus 5.5",
          provider: "OpenAI",
        },
      },
      words:
        '[fm-op] crewmate 61 on task 479823ee "Restructure the wakes file" is stuck at its provider: the provider refused its request the same way 3 times in a row since 2026-11-11T00:55:00.000Z: hit a problem: {"detail":"Bad Request"}. The host stopped retrying and keeps its guidance; nothing is lost. Answer it one way: infinitary-crew-axi steer with new words; infinitary-task-axi update task INF-3570 unstick restart, to continue in a fresh conversation from its brief and record; or infinitary-task-axi update task INF-3570 unstick move, to move it to Claude Opus 5.5 off OpenAI. If the answer meets the same refusal, you hear at once. Until you answer it counts as idle.',
    },
    {
      name: "with no move that can work",
      wake: {
        facts: {
          kind: "provider-stuck",
          task: TASK,
          crewmate: "crewmate 61",
          key: "INF-3570",
          error: "Bad Request",
          since: Date.UTC(2026, 10, 11, 0, 55),
          refusals: 4,
        },
      },
      words:
        '[fm-op] crewmate 61 on task 479823ee "Restructure the wakes file" is stuck at its provider: the provider refused its request the same way 4 times in a row since 2026-11-11T00:55:00.000Z: Bad Request. The host stopped retrying and keeps its guidance; nothing is lost. Answer it one way: infinitary-crew-axi steer with new words; infinitary-task-axi update task INF-3570 unstick restart, to continue in a fresh conversation from its brief and record. If the answer meets the same refusal, you hear at once. Until you answer it counts as idle.',
    },
    {
      // Outside issue #1393: the stuck wake quotes what the server objected to.
      name: "with the server's reason",
      wake: {
        facts: {
          kind: "provider-stuck",
          task: TASK,
          crewmate: "crewmate 61",
          key: "INF-3570",
          error: "The server refused the request (400)",
          serverReason: "The block is bound to a different conversation.",
          since: Date.UTC(2026, 10, 11, 0, 55),
          refusals: 3,
        },
      },
      words:
        '[fm-op] crewmate 61 on task 479823ee "Restructure the wakes file" is stuck at its provider: the provider refused its request the same way 3 times in a row since 2026-11-11T00:55:00.000Z: The server refused the request (400). The server\'s reason: "The block is bound to a different conversation.". The host stopped retrying and keeps its guidance; nothing is lost. Answer it one way: infinitary-crew-axi steer with new words; infinitary-task-axi update task INF-3570 unstick restart, to continue in a fresh conversation from its brief and record. If the answer meets the same refusal, you hear at once. Until you answer it counts as idle.',
    },
    {
      // Outside issue #1350: the app's own refusal is said as its own, by its rule.
      name: "when the app itself refused the model's reply",
      wake: {
        facts: {
          kind: "provider-stuck",
          task: TASK,
          crewmate: "crewmate 61",
          key: "INF-3570",
          error:
            "The model called a tool by a name over 64 characters, the most Infinitary accepts.",
          replyRefused: { rule: "tool-name-long" },
          since: Date.UTC(2026, 10, 11, 0, 55),
          refusals: 3,
        },
      },
      words:
        '[fm-op] crewmate 61 on task 479823ee "Restructure the wakes file" is stuck on its custom connection: the app itself refused its model\'s reply by one rule, 3 times in a row since 2026-11-11T00:55:00.000Z: The model called a tool by a name over 64 characters, the most Infinitary accepts. The host stopped retrying and keeps its guidance; nothing is lost. Answer it one way: infinitary-crew-axi steer with new words; infinitary-task-axi update task INF-3570 unstick restart, to continue in a fresh conversation from its brief and record. If the answer meets the same refusal, you hear at once. Until you answer it counts as idle.',
    },
    {
      name: "when the app cannot send the conversation at all",
      wake: {
        facts: {
          kind: "provider-stuck",
          task: TASK,
          crewmate: "crewmate 61",
          key: "INF-3570",
          error: "The model sent a tool call id it had already used in this conversation.",
          replyRefused: { rule: "call-id-reused", conversation: true },
          since: Date.UTC(2026, 10, 11, 0, 55),
          refusals: 1,
          moveTo: "Claude Opus 5.5",
          provider: "Work proxy",
        },
      },
      words:
        '[fm-op] crewmate 61 on task 479823ee "Restructure the wakes file" is stuck on its custom connection: the app itself refuses to send its conversation, since 2026-11-11T00:55:00.000Z: The model sent a tool call id it had already used in this conversation. No later try in that conversation can pass, so new words would meet it too. The host stopped retrying and keeps its guidance; nothing is lost. Answer it one way: infinitary-task-axi update task INF-3570 unstick restart, to continue in a fresh conversation from its brief and record; or infinitary-task-axi update task INF-3570 unstick move, to move it to Claude Opus 5.5 off Work proxy. If the answer meets the same refusal, you hear at once. Until you answer it counts as idle.',
    },
  ],
  "crash-held": [
    {
      name: "on this computer, with another model to move to",
      wake: {
        facts: {
          kind: "crash-held",
          task: TASK,
          crewmate: "crewmate 61",
          key: "INF-9997",
          since: Date.UTC(2026, 11, 7, 1, 30),
          crashes: 2,
          moveTo: "Claude Opus 5.5",
          provider: "OpenAI",
        },
      },
      words:
        '[fm-op] crewmate 61 on task 479823ee "Restructure the wakes file" is held: the app stopped unexpectedly twice in a row while its turn ran, so its turn may be what takes it down, such as a build or test that uses up the computer\'s memory. The host stopped running that turn and keeps its guidance; nothing is lost, and the other crewmates carry on. Answer it one way: infinitary-crew-axi steer with new words that avoid what brought it down; infinitary-task-axi update task INF-9997 unstick restart, to continue in a fresh conversation from its brief and record; or infinitary-task-axi update task INF-9997 unstick move, to move it to Claude Opus 5.5 off OpenAI. If the app stops under its turn again before a turn ends, you hear again. Until you answer it counts as idle.',
    },
    {
      name: "at boot on a computer that runs work, with no move that can work",
      wake: {
        facts: {
          kind: "crash-held",
          task: TASK,
          key: "INF-9997",
          since: Date.UTC(2026, 11, 7, 1, 30),
          crashes: 2,
          computer: "Mac mini",
        },
      },
      words:
        '[fm-op] The crewmate on INF-9997 on task 479823ee "Restructure the wakes file" is held: Mac mini stopped unexpectedly twice in a row while its turn ran, so its turn may be what takes it down, such as a build or test that uses up the computer\'s memory. The host stopped running that turn and keeps its guidance; nothing is lost, and the other crewmates carry on. Answer it one way: infinitary-crew-axi steer with new words that avoid what brought it down; infinitary-task-axi update task INF-9997 unstick restart, to continue in a fresh conversation from its brief and record. If Mac mini stops under its turn again before a turn ends, you hear again. Until you answer it counts as idle.',
    },
  ],
  "provider-cut-off": [
    {
      name: "refused",
      wake: {
        facts: {
          kind: "provider-cut-off",
          provider: "Claude",
          class: "refused",
          since: AT,
          tasks: [TASK, REVIEW],
        },
      },
      words:
        '[fm-op] Claude is refusing this sign-in, so the crewmates on it are paused: task 479823ee "Restructure the wakes file", task b9299a73 "Review: Restructure the wakes file". Their guidance is kept, and nothing is sent to Claude until a different Claude account is signed in, its app is updated, or the captain asks to try again; you will hear when it answers again. Nothing moves a crewmate to another model on its own: to go on sooner, spawn a follow-up on another model.',
    },
    {
      name: "signed out",
      wake: {
        facts: {
          kind: "provider-cut-off",
          provider: "Codex",
          class: "signed_out",
          since: AT,
          tasks: [TASK],
        },
      },
      words:
        '[fm-op] Codex needs the captain to sign in again, so the crewmates on it are paused: task 479823ee "Restructure the wakes file". Their guidance is kept, and nothing is sent to Codex until the captain signs in again; you will hear when it answers again. Nothing moves a crewmate to another model on its own: to go on sooner, spawn a follow-up on another model.',
    },
    {
      name: "no headroom with its reset",
      wake: {
        facts: {
          kind: "provider-cut-off",
          provider: "Claude",
          class: "no_headroom",
          since: AT,
          resetsAt: AT + 7_200_000,
          tasks: [TASK],
        },
      },
      words:
        "[fm-op] Claude has used up this plan's allowance, so the crewmates on it are paused: task 479823ee \"Restructure the wakes file\". Their guidance is kept, and nothing is sent to Claude before it resets at Thu, Nov 5, 12:32 PM PST; you will hear when it answers again. Nothing moves a crewmate to another model on its own; that is yours to weigh, task by task, and the goal is that its work goes on. When the wait is long for that work and a model is named for it, infinitary-task-axi update its key unstick move carries it on in place, at its level, with its branch, working copy and record. When the reset is near, waiting can cost less than a change of model, which may start its conversation over. The captain's own choices come first: a standing direction to wait, or their Wait on the card for this allowance, already answers for the task, so it waits and you do not ask them again. Ask them first when a direction says to ask, or when the wait is long and they named the task's model. A task with no model named here waits for the reset.",
    },
    {
      name: "no headroom with no reset",
      wake: {
        facts: {
          kind: "provider-cut-off",
          provider: "Grok",
          class: "no_headroom",
          since: AT,
          tasks: [TASK],
        },
      },
      words:
        "[fm-op] Grok has used up this plan's allowance, so the crewmates on it are paused: task 479823ee \"Restructure the wakes file\". Their guidance is kept, and nothing is sent to Grok before it resets; you will hear when it answers again. Nothing moves a crewmate to another model on its own; that is yours to weigh, task by task, and the goal is that its work goes on. When the wait is long for that work and a model is named for it, infinitary-task-axi update its key unstick move carries it on in place, at its level, with its branch, working copy and record. When the reset is near, waiting can cost less than a change of model, which may start its conversation over. The captain's own choices come first: a standing direction to wait, or their Wait on the card for this allowance, already answers for the task, so it waits and you do not ask them again. Ask them first when a direction says to ask, or when the wait is long and they named the task's model. A task with no model named here waits for the reset.",
    },
    {
      name: "one model held for usage credits",
      wake: {
        facts: {
          kind: "provider-cut-off",
          provider: "Claude",
          class: "no_headroom",
          since: AT,
          resetsAt: AT + 7_200_000,
          model: "claude-fable-5-2",
          tasks: [TASK],
        },
      },
      words:
        "[fm-op] Claude needs usage credits for claude-fable-5-2, and they are used up, so the crewmates on that model are paused while its other models serve: task 479823ee \"Restructure the wakes file\". Their guidance is kept, and nothing is sent to claude-fable-5-2 until a reading shows usage credits again or it resets at Thu, Nov 5, 12:32 PM PST; you will hear when it answers again. Nothing moves a crewmate to another model on its own; that is yours to weigh, task by task, and the goal is that its work goes on. When the wait is long for that work and a model is named for it, infinitary-task-axi update its key unstick move carries it on in place, at its level, with its branch, working copy and record. When the reset is near, waiting can cost less than a change of model, which may start its conversation over. The captain's own choices come first: a standing direction to wait, or their Wait on the card for this allowance, already answers for the task, so it waits and you do not ask them again. Ask them first when a direction says to ask, or when the wait is long and they named the task's model. A task with no model named here waits for the reset.",
    },
    {
      // #982: an Antigravity model group's own weekly limit, spent.
      name: "one model group's own limit used up",
      wake: {
        facts: {
          kind: "provider-cut-off",
          provider: "Antigravity",
          class: "no_headroom",
          since: AT,
          resetsAt: AT + 7_200_000,
          model: "claude-opus-5-5",
          limit: "Claude and GPT models",
          tasks: [TASK],
        },
      },
      words:
        "[fm-op] Antigravity's own limit for its Claude and GPT models group, which claude-opus-5-5 is in, is used up, so the crewmates on that group's models are paused while its other models serve: task 479823ee \"Restructure the wakes file\". Their guidance is kept, and nothing is sent to claude-opus-5-5 until a reading shows room in that limit again or it resets at Thu, Nov 5, 12:32 PM PST; you will hear when it answers again. Nothing moves a crewmate to another model on its own; that is yours to weigh, task by task, and the goal is that its work goes on. When the wait is long for that work and a model is named for it, infinitary-task-axi update its key unstick move carries it on in place, at its level, with its branch, working copy and record. When the reset is near, waiting can cost less than a change of model, which may start its conversation over. The captain's own choices come first: a standing direction to wait, or their Wait on the card for this allowance, already answers for the task, so it waits and you do not ask them again. Ask them first when a direction says to ask, or when the wait is long and they named the task's model. A task with no model named here waits for the reset.",
    },
    {
      // #657: a week away, with room at the level elsewhere (INF-17071's approved plan).
      name: "a spent allowance names each task's move, its level and the captain's own choices",
      wake: {
        facts: {
          kind: "provider-cut-off",
          provider: "Grok",
          class: "no_headroom",
          since: AT,
          resetsAt: AT + 604_800_000,
          waitMs: 604_800_000,
          tasks: [
            { ...TASK, key: "INF-9997", level: "high", moveTo: "GPT-6.1 Sol" },
            { ...REVIEW, key: "INF-9998", level: "medium" },
            {
              id: "c0ffee12",
              title: "Port the settings screen",
              key: "INF-9999",
              level: "high",
              moveTo: "GPT-6.1 Sol",
              captainWaits: true,
              captainModel: "xai/grok-4.7",
            },
          ],
        },
      },
      words:
        '[fm-op] Grok has used up this plan\'s allowance, so the crewmates on it are paused: task 479823ee "Restructure the wakes file" (INF-9997, high work; unstick move carries it on with GPT-6.1 Sol), task b9299a73 "Review: Restructure the wakes file" (INF-9998, medium work; no model found that can take it now), task c0ffee12 "Port the settings screen" (INF-9999, high work; unstick move carries it on with GPT-6.1 Sol; the captain chose Wait on this allowance\'s card; the captain named its model, xai/grok-4.7). Their guidance is kept, and nothing is sent to Grok before it resets at Thu, Nov 12, 10:32 AM PST, 7d after this notice; you will hear when it answers again. Nothing moves a crewmate to another model on its own; that is yours to weigh, task by task, and the goal is that its work goes on. When the wait is long for that work and a model is named for it, infinitary-task-axi update its key unstick move carries it on in place, at its level, with its branch, working copy and record. When the reset is near, waiting can cost less than a change of model, which may start its conversation over. The captain\'s own choices come first: a standing direction to wait, or their Wait on the card for this allowance, already answers for the task, so it waits and you do not ask them again. Ask them first when a direction says to ask, or when the wait is long and they named the task\'s model. A task with no model named here waits for the reset.',
    },
  ],
  "provider-back": [
    {
      name: "with crewmates waiting",
      wake: {
        facts: { kind: "provider-back", provider: "Claude", since: AT, tasks: [TASK, REVIEW] },
      },
      words:
        '[fm-op] Claude is answering again, so the crewmates paused on it go on: task 479823ee "Restructure the wakes file", task b9299a73 "Review: Restructure the wakes file". Their kept guidance goes out now.',
    },
    {
      name: "a held model serves again",
      wake: {
        facts: {
          kind: "provider-back",
          provider: "Claude",
          since: AT,
          model: "claude-fable-5-2",
          tasks: [TASK],
        },
      },
      words:
        '[fm-op] Claude serves claude-fable-5-2 again, so the crewmates paused on it go on: task 479823ee "Restructure the wakes file". Their kept guidance goes out now.',
    },
    {
      name: "with none",
      wake: { facts: { kind: "provider-back", provider: "Claude", since: AT, tasks: [] } },
      words: "[fm-op] Claude is answering again; no crewmate is left waiting on it.",
    },
  ],
};

pinWakeWords("the first mate's outage wakes, byte for byte", CASES, "America/Los_Angeles");
