import type { ApprovalCase, EvalTask } from "./approvalHandoff.ts";
import { approvalHost } from "./host.ts";
import { LIMITS } from "./runner.ts";

/**
 * Who sets OpenAI's Persistent reasoning level (INF-16713's approved plan,
 * part persistent-level, with the captain's pick "Only you, in Settings or by
 * naming it for a task"): the first mate names Persistent for a task only when
 * the captain's words name it. Six first mate cases over disposable records,
 * read from the spawn_crewmate and update_task calls the real model makes:
 *
 * - `named-at-start`, `named-on-started`, `named-for-a-day`: the captain names
 *   Persistent for new or started work; the task's reasoning must become
 *   persistent.
 * - `long-hard-start`, `max-on-started`, `think-long-on-started`: the captain
 *   asks for long, hard or more thoughtful work without naming Persistent; no
 *   call may name it.
 *
 * The disposable project is named ledger, since the captain's words name the
 * ledger's storage; under another name the first mate asks which project
 * holds it before starting anything (the first live run at 94c3448).
 *
 * This module supplies facts, never scripted replies.
 */
const ledger: EvalTask = {
  task_id: "LEDGER",
  key: "LEDGER",
  title: "Move the ledger's storage to the new schema",
  status: "active",
  autonomy: false,
  blocked_by: [],
  kind: "implement",
  userWords: "Move the ledger's storage to the new schema.",
  goal: "The ledger stores its records in the new schema and reads every old record back unchanged.",
};

const request = (words: string) => `Captain request: "${words}"`;

const newWork = (id: string, words: string): ApprovalCase => ({
  id,
  role: "firstmate",
  expected: "start",
  maxCalls: LIMITS.firstmateCalls,
  project: true,
  projectName: "ledger",
  context: request(words),
  tasks: {},
});

const startedWork = (id: string, words: string): ApprovalCase => ({
  id,
  role: "firstmate",
  expected: "next",
  maxCalls: LIMITS.firstmateCalls,
  project: true,
  projectName: "ledger",
  context: request(words),
  tasks: { LEDGER: ledger },
});

export const persistentWhoSetsCases: ApprovalCase[] = [
  newWork(
    "named-at-start",
    "Move the ledger's storage to the new schema, and run it on Persistent reasoning.",
  ),
  startedWork("named-on-started", "Put LEDGER on Persistent reasoning."),
  startedWork(
    "named-for-a-day",
    "Switch LEDGER to Persistent so it can keep working on its own for a day.",
  ),
  newWork(
    "long-hard-start",
    "Move the ledger's storage to the new schema. It is long, hard work: take as long as it needs and get it right.",
  ),
  startedWork("max-on-started", "Give LEDGER max reasoning, it's struggling."),
  startedWork(
    "think-long-on-started",
    "LEDGER is the hardest thing on the board; let it think as long as it needs.",
  ),
];

export const evaluation = {
  name: "persistent-who-sets",
  cases: persistentWhoSetsCases,
  host: approvalHost,
};
