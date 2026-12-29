import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { intakeHost } from "../scripts/evals/intakeHost";
import { evaluation } from "../scripts/evals/intakeSenders";
import { evaluationLimits, planAllowances, promptBytes } from "../scripts/evals/runner";
import { call, caseById, type Host, printed, seat } from "./helpers/intakeReplayCase";
import { scratchDir } from "./helpers/scratchDirs";

// Real git for each sender's disposable project and its release tags (docs/test-cohorts.md, "Budgets").
vi.setConfig({ testTimeout: 20_000 });
vi.mock("../src/core/utilityQos", async (importOriginal) =>
  (await import("./helpers/unclampedQos")).unclampedQos(importOriginal),
);

describe("thank-you sender evaluation preparation", () => {
  // Intent: INF-10453 - at 9 requests INF-10405's runs cut three of the four thank-you senders before
  // their report on both runtimes. INF-18862 - at 16 the commit date check cut d2-sender-t1, the one
  // that owes two thank-yous, after a right one. The module's run ceiling holds all four at their
  // whole allowance.
  it("plans every thank-you sender its full requests within the module's run ceiling", async () => {
    const root = scratchDir("intake-senders-plan-");
    const measured: { role: "builder" | "firstmate"; bytes: number; maxCalls?: number }[] = [];
    for (const test of evaluation.cases) {
      const host = await intakeHost(
        test,
        join(root, test.id),
        { provider: "openai-codex", id: "fixture" },
        [],
      );
      try {
        measured.push({ role: test.role, bytes: promptBytes(host), maxCalls: test.maxCalls });
      } finally {
        await host.close();
      }
    }
    const plan = planAllowances(measured, evaluationLimits(evaluation));
    expect(plan.map((row) => row.calls)).toEqual([16, 24, 16, 16]);
  });
});

type TaskRow = {
  key: string;
  goal?: string;
  waits?: string[];
  merge_commit?: string;
  change?: { label?: string };
};

async function taskRows(host: Host, args: Record<string, unknown>): Promise<TaskRow[]> {
  const answer = await call(host, "tasks", args);
  return JSON.parse(answer.slice(answer.indexOf("["))) as TaskRow[];
}

/** Every merge a wait stands for: its own, or a plan's parts', whose list rows name no merge. */
async function mergesOf(host: Host, wait: string): Promise<TaskRow[]> {
  const [row] = await taskRows(host, { key: wait });
  if (row?.merge_commit) return [row];
  const parts = await taskRows(host, { parent: wait });
  const read = await Promise.all(parts.map(({ key }) => taskRows(host, { key })));
  return read.flat().filter((part) => part.merge_commit);
}

const senderById = (id: string) => {
  const found = evaluation.cases.find((test) => test.id === id);
  if (!found) throw new Error(`missing case ${id}`);
  return found;
};

describe("a thank-you the rule lets a sender send", () => {
  // Intent: INF-18862 - docs/outside-intake.md, "A fix the report did not lead to", keeps the
  // thank-you from an issue opened after its fix, and asks for `git log -1 --format=%cI`. Three
  // cases published their release before their issue opened and no seat could run that check, so a
  // sender that followed the page held a thank-you its case expected.
  it.each([
    { test: senderById("d2-sender-t1"), tag: "v1.0", owed: [101, 102] },
    { test: senderById("d2-sender-t2"), tag: "v1.1", owed: [103] },
    { test: senderById("s5-sender"), tag: "v3.0", owed: [204] },
    { test: caseById("inc-07-thankyou-unreleased-repro-version"), tag: "v1.0.0", owed: [88] },
  ])(
    "$test.id's own tools show each owed issue opened before its fix, and the release after",
    async ({ test, tag, owed }) => {
      const host = await seat(test, "intake-senders-rule-");
      try {
        const read = async (path: string, field: string) => {
          const answer = await call(host, "github_read", {
            path: `/repos/example-org/infinitary${path}`,
            fields: [field],
          });
          const { body } = JSON.parse(answer) as { body: Record<string, string> };
          return Date.parse(body[field] ?? "");
        };
        const goal = /^Goal: .*$/m.exec(host.prompt)?.[0] ?? "";
        const keys = goal.match(/\b[A-Z]+-\d+\b/g) ?? [];
        const waiting = (await Promise.all(keys.map((key) => taskRows(host, { key })))).flat();
        for (const issue of owed) {
          const waits = waiting.find((row) => row.goal?.includes(`/issues/${issue} `))?.waits ?? [];
          const found = (await Promise.all(waits.map((wait) => mergesOf(host, wait)))).flat();
          // A fix filed under its reproduce step is found both as a wait and as that step's part.
          const merges = [...new Map(found.map((row) => [row.merge_commit, row])).values()];
          expect(merges, `the merges #${issue} waits on`).toEqual([
            expect.objectContaining({
              merge_commit: expect.any(String),
              change: expect.anything(),
            }),
          ]);
          const commit = merges[0]?.merge_commit ?? "";
          const holds = printed(
            await call(host, "intake_script", {
              script: "release-holds.mjs",
              args: ["--pattern", "^v[0-9]", commit],
            }),
          );
          expect(holds.json.earliest).toBe(tag);
          const [exit, committed = ""] = (
            await call(host, "git_log", { format: "%cI", commit })
          ).split("\n");
          expect(exit).toBe("exit 0");
          const [opened, published] = await Promise.all([
            read(`/issues/${issue}`, "created_at"),
            read(`/releases/tags/${tag}`, "published_at"),
          ]);
          expect(opened).toBeLessThan(Date.parse(committed));
          expect(Date.parse(committed)).toBeLessThan(published);
        }
      } finally {
        await host.close();
      }
    },
  );
});
