/**
 * The replay of GitHub's intake agents, as its command line runs (docs/outside-intake.md, "On
 * GitHub"). The intent is INF-17394: on a Mac every agent was refused its own files, yet
 * the replay ended with exit 0 and empty drafts, so it looked finished and proved nothing.
 *
 * The answers are the ones the agents gave on these two cases in the shadow's own proof run; the
 * refusal is Claude Code 2.1.358's own report of a read its settings refused.
 */

import { spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, expect, it, vi } from "vitest";

// Two whole checkouts of this project are unpacked, one for each case (docs/test-cohorts.md, "Budgets").
vi.setConfig({ testTimeout: 180_000 });

const REPLAY = fileURLToPath(new URL("../scripts/evals/intake-shadow-replay.ts", import.meta.url));
/** Claude Code 2.1.358 reads no settings file longer than this and ends without a result. */
const SETTINGS_LIMIT_BYTES = 2 * 1024 * 1024;

const REFUSED_CASE = "inc-10-list-new-comment";
const ANSWERED_CASE = "inc-20-send-missing-alpha-sentence";

const digestItem = (number: number, fields: Record<string, unknown>) => ({
  number,
  kind: "issue",
  author: `reporter-${number}`,
  authorCanWrite: false,
  labels: ["needs triage", "bug"],
  reading: "bug",
  errors: [],
  measurements: [],
  pull: null,
  oneAccountSeveralItems: false,
  odd: [],
  ...fields,
});

const ANSWERS = {
  117: {
    reader: {
      items: [
        digestItem(117, {
          sinceCrewReply:
            "After the crew's acknowledgement, the author added that the shortcut also stops working when switching displays, not only after sleep.",
          problem:
            "The global keyboard shortcut stops responding after the computer wakes from sleep.",
          version: "0.8.12",
          steps: ["Put the computer to sleep and wake it, or switch displays"],
          seen: "The shortcut does not respond after waking from sleep.",
          expected: "The global shortcut keeps working after sleep.",
        }),
      ],
      unread: [],
    },
    drafter: { drafts: [], skipped: [] },
    checker: { verdicts: [] },
  },
  210: {
    reader: {
      items: [
        digestItem(210, {
          sinceCrewReply:
            "The crew has not replied. The item has no comments, and its body is empty.",
          problem: "",
          version: null,
          steps: [],
          seen: "",
          expected: "",
        }),
      ],
      unread: [],
    },
    judge: {
      items: [
        {
          number: 210,
          answers: [
            { answer: "needs-info", why: "It gives no steps and no version.", where: "#210" },
          ],
          looked: ["docs/README.md"],
          odd: [],
        },
      ],
    },
    drafter: {
      drafts: [
        {
          number: 210,
          kind: "issue",
          author: "reporter-210",
          body: "_Written by an Infinitary crewmate, an AI agent working for this project's maintainer._\n\nThanks for opening this issue, @reporter-210.\n\nWe read it, but the body is empty. It doesn't say what you did, what you saw, or which version you used, so we can't turn it into steps to reproduce.\n\nCould you add the following?\n\n- The version of the project you were using.\n- The steps you took, in order.\n- What you saw, and what you expected instead.\n- Any error text, copied exactly.\n\nThe issue waits on you. Once you've added these, it goes back into triage and we'll read it again.\n\n<!-- infinitary-triage v1 disposition=needs-info -->",
          noMark: false,
          disposition: "needs-info",
          offer: null,
          why: "A bug report with an empty body gives neither steps nor a version.",
          fits: [{ answer: "needs-info", why: "It gives no steps and no version.", where: "#210" }],
          claims: [
            {
              text: "The issue body is empty and gives no steps, version, observed result or expected result.",
              restsOn: "item",
              ref: "#210",
            },
          ],
          release: null,
          odd: [],
        },
      ],
      skipped: [],
    },
    checker: {
      verdicts: [
        {
          number: 210,
          claims: [
            {
              index: 0,
              text: "The issue body is empty and gives no steps, version, observed result or expected result.",
              verdict: "reading",
              where: "#210",
            },
          ],
          odd: [],
          note: "A plain needs-info reply for an empty bug report.",
        },
      ],
    },
  },
};

/** What the stand-in saw of one drafter, checker or judge run. */
type Seen = {
  role: string;
  sawDrafts: boolean;
  cwd: string;
  settingsBytes: number;
  denied: string[];
};

/**
 * A stand-in for Claude Code: it answers each role from `ANSWERS` by the item it was handed, and
 * reports item 117's drafter as refused its input file. It keeps the folder and settings it got.
 */
const STAND_IN = `#!/usr/bin/env node
const { appendFileSync, existsSync, readFileSync, statSync } = require("node:fs");
const { join } = require("node:path");
const arg = (name) => process.argv[process.argv.indexOf(name) + 1];
const prompt = readFileSync(arg("--system-prompt-file"), "utf8");
const role = prompt.startsWith("# Outside intake drafts, on GitHub") ? "drafter" : prompt.startsWith("# Outside intake check, on GitHub") ? "checker" : prompt.startsWith("# Outside intake answers, on GitHub") ? "judge" : "reader";
const input = role === "reader" ? readFileSync(0, "utf8") : readFileSync(join(".intake-shadow", "digests.json"), "utf8");
const number = JSON.parse(input).items[0].number;
const answers = JSON.parse(readFileSync(join(__dirname, "answers.json"), "utf8"));
const deny = JSON.parse(readFileSync(arg("--settings"), "utf8")).permissions.deny;
if (role !== "reader") appendFileSync(join(__dirname, "seen.jsonl"), JSON.stringify({
  role, sawDrafts: existsSync(join(".intake-shadow", "drafts.json")), cwd: process.cwd(), settingsBytes: statSync(arg("--settings")).size,
  denied: deny.flatMap((rule) => rule.match(/^Read\\(\\/(\\/.+)\\/\\*\\*\\)$/)?.[1] ?? []),
}) + "\\n");
const refused = role === "drafter" && number === 117;
process.stdout.write(JSON.stringify({
  type: "result", subtype: "success", is_error: false, num_turns: 2, total_cost_usd: 0.00044,
  usage: { input_tokens: 20, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, output_tokens: 40 },
  permission_denials: refused ? [{ tool_name: "Read", tool_use_id: "toolu_1", tool_input: { file_path: join(process.cwd(), ".intake-shadow/digests.json") } }] : [],
  result: JSON.stringify(answers[number][role]),
}));
`;

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

it("ends with an error naming the case whose agent was refused its files, and gives agents a folder no read rule covers", () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "intake-shadow-replay-test-")));
  roots.push(root);
  // The Mac's shape: the temporary folder's name is a link to the folder that really holds it.
  mkdirSync(join(root, "private/tmp"), { recursive: true });
  symlinkSync(join(root, "private/tmp"), join(root, "tmp"));
  writeFileSync(join(root, "answers.json"), JSON.stringify(ANSWERS));
  writeFileSync(join(root, "claude"), STAND_IN);
  chmodSync(join(root, "claude"), 0o755);
  const out = join(root, "out");

  const run = spawnSync(
    process.execPath,
    [
      REPLAY,
      "--out",
      out,
      "--claude",
      join(root, "claude"),
      "--case",
      REFUSED_CASE,
      "--case",
      ANSWERED_CASE,
    ],
    {
      encoding: "utf8",
      env: {
        ...process.env,
        CLAUDE_CODE_OAUTH_TOKEN: "stand-in",
        TMPDIR: join(root, "tmp"),
        // Every GitHub job sets this one, and agent.mjs refuses to start an agent on it alone.
        GITHUB_RUN_ATTEMPT: "1",
      },
    },
  );

  const said = `${run.stdout}${run.stderr}`;
  expect(run.status, said).toBe(1);
  expect(run.stderr, said).toContain("1 of 2 cases stopped before the gate");
  expect(run.stderr, said).toContain(REFUSED_CASE);
  expect(run.stderr, said).not.toContain(ANSWERED_CASE);
  expect(run.stdout, said).toContain(
    `${REFUSED_CASE}: stopped at the drafter. Claude Code refused 1 of the drafter's file calls (Read)`,
  );
  expect(run.stdout, said).toContain(`${ANSWERED_CASE}: #210 would-send`);
  expect(readdirSync(join(out, REFUSED_CASE)), said).not.toContain("drafts.json");
  expect(existsSync(join(out, ANSWERED_CASE, "gate.json")), said).toBe(true);

  const seen = readFileSync(join(root, "seen.jsonl"), "utf8")
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line) as Seen);
  expect(seen.map((s) => [s.role, s.sawDrafts])).toEqual([
    ["drafter", false],
    ["drafter", false],
    ["checker", true],
    ["judge", false],
    ["judge", false],
  ]);
  for (const { cwd, settingsBytes, denied } of seen) {
    expect(settingsBytes).toBeLessThan(SETTINGS_LIMIT_BYTES);
    expect(denied.length).toBeGreaterThan(0);
    // Claude Code follows links in a rule, so a rule for a link covers what the link names.
    const covering = denied.filter(
      (folder) => existsSync(folder) && `${cwd}${sep}`.startsWith(`${realpathSync(folder)}${sep}`),
    );
    expect(covering).toEqual([]);
  }
});
