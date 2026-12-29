/**
 * The intake shadow's steps that decide whether an agent starts, run for real
 * (docs/outside-intake.md, "On GitHub"): start-check.mjs and agent.mjs against a stand-in
 * Claude Code, and the workflow's own shell steps that skip a batch. The intent is INF-17236: run
 * 51522606652 counted 25 batches though Claude Code could not start, 18 of its 25 readers crashed on
 * the broken pipe with no reason or usage record, and every draft and check job failed on a
 * missing file.
 */

import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { ROLES } from "../scripts/intake/shadow/agent.mjs";
import { loadYamlFile } from "./helpers/releaseWorkflows";

type Step = { id?: string; if?: string; run?: string };
const { jobs } = loadYamlFile(".github/workflows/intake-shadow.yml") as {
  jobs: Record<string, { steps: Step[] }>;
};

const dirs: string[] = [];
afterEach(() => {
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true });
});

describe("a batch the step before failed", () => {
  // Intent: after a failed read there is nothing to draft or check, and no plan allowance to spend.
  it.each([
    ["draft", "digest", "digest-7.json", "the read step left no digest", 3],
    ["check", "drafts", "drafts-7.json", "the draft step left no drafts", 4],
    ["judge", "picked", "to-judge-7.json", "the check step picked nothing for this batch", 3],
  ])(
    "skips the %s of a batch the step before left nothing for, and says so",
    (id, look, file, words, skippable) => {
      const steps = jobs[id]!.steps;
      const step = steps.findIndex((s) => s.id === look);
      const temp = mkdtempSync(join(tmpdir(), "intake-skip-"));
      dirs.push(temp);
      const run = () => {
        const output = join(temp, "output");
        writeFileSync(output, "");
        const ran = spawnSync("bash", ["-e", "-c", steps[step]!.run!], {
          encoding: "utf8",
          env: { PATH: process.env.PATH, RUNNER_TEMP: temp, INDEX: "7", GITHUB_OUTPUT: output },
        });
        expect(ran.status).toBe(0);
        return { said: ran.stdout, output: readFileSync(output, "utf8").trim() };
      };
      const skipped = run();
      expect(skipped.output).toBe("");
      expect(skipped.said).toContain(words);
      mkdirSync(join(temp, "in"));
      writeFileSync(join(temp, "in", file), "{}");
      expect(run()).toEqual({ said: "", output: "found=true" });
      const later = steps.slice(step + 1).filter((s) => s.run);
      expect(later).toHaveLength(skippable);
      for (const s of later)
        expect(s.if).toBe(["${{ steps.", look, ".outputs.found == 'true' }}"].join(""));
    },
  );
});

describe("start-check.mjs", () => {
  /** Runs the check against a stand-in Claude Code that prints what the real one printed on Linux. */
  function check(script: string) {
    const dir = mkdtempSync(join(tmpdir(), "intake-start-"));
    dirs.push(dir);
    const claude = join(dir, "claude");
    writeFileSync(claude, `#!/bin/sh\ncat >/dev/null\n${script}\n`, { mode: 0o755 });
    return spawnSync(
      process.execPath,
      [
        "scripts/intake/shadow/start-check.mjs",
        "--claude",
        claude,
        "--cwd",
        join(dir, "cwd"),
        "--home",
        join(dir, "home"),
      ],
      { encoding: "utf8", env: { PATH: process.env.PATH, CLAUDE_CODE_OAUTH_TOKEN: "job-token" } },
    );
  }
  const NO_CREDENTIAL = `echo '{"type":"result","is_error":true,"api_error":"no_credential","result":"Not logged in · Please run /login"}'`;

  it("passes a Claude Code that starts and stops for want of a sign-in, handing it no token", () => {
    const ran = check(`[ -z "$CLAUDE_CODE_OAUTH_TOKEN" ] || exit 9\n${NO_CREDENTIAL}\nexit 1`);
    expect(ran.status).toBe(0);
    for (const role of Object.keys(ROLES))
      expect(ran.stdout).toContain(`${role}: Claude Code starts.`);
  });

  it("fails with a fixed reason when Claude Code cannot start, and when it answers without a sign-in", () => {
    const missing = check(
      `echo "Claude Code could not start: bubblewrap is required for subprocess env scrubbing and isolation." >&2\nexit 1`,
    );
    expect(missing.status).toBe(1);
    expect(missing.stdout).toContain(
      "reader: Claude Code could not start: bubblewrap is not installed.",
    );
    expect(check(`echo '{"type":"result","is_error":false,"result":"hello"}'`).status).toBe(1);
  });
});

describe("agent.mjs", () => {
  it("names the reason and keeps the usage record when Claude Code exits before reading a large prompt", () => {
    const dir = mkdtempSync(join(tmpdir(), "intake-agent-"));
    dirs.push(dir);
    const file = (name: string) => join(dir, name);
    writeFileSync(
      file("claude"),
      `#!/bin/sh\necho "Claude Code could not start: bubblewrap is required for subprocess env scrubbing and isolation." >&2\nexit 1\n`,
      { mode: 0o755 },
    );
    // Batch 1 of the proof runs was 833 KB, far past what a pipe holds unread.
    writeFileSync(file("items.json"), JSON.stringify({ items: ["x".repeat(833_000)] }));
    const args = ["--role", "reader", "--batch", "330,350", "--input", file("items.json")];
    args.push("--cwd", dir, "--home", file("home"), "--claude", file("claude"));
    args.push("--out", file("reader.json"), "--usage", file("usage.json"));
    const ran = spawnSync(process.execPath, ["scripts/intake/shadow/agent.mjs", ...args], {
      encoding: "utf8",
      env: { PATH: process.env.PATH, CLAUDE_CODE_OAUTH_TOKEN: "plan-token" },
    });
    expect(ran.stderr.trim()).toBe(
      "The reader gave no answer: Claude Code could not start: bubblewrap is not installed.",
    );
    expect(ran.status).toBe(5);
    expect(JSON.parse(readFileSync(file("usage.json"), "utf8"))).toMatchObject({
      batch: [330, 350],
      exitCode: 1,
      error: "Claude Code could not start: bubblewrap is not installed",
    });
  });

  // Intent: an answer no mend can read stopped its batch's drafts (INF-19152). The drafter is asked
  // once more, both attempts count in the usage record, and an answer still unread writes no drafts.
  describe("a drafter whose answer is not one JSON object", () => {
    function run(answers: string[]) {
      const dir = mkdtempSync(join(tmpdir(), "intake-agent-"));
      dirs.push(dir);
      const file = (name: string) => join(dir, name);
      writeFileSync(file("answers.json"), JSON.stringify(answers));
      const stand = [
        `#!${process.execPath}`,
        'const fs = require("node:fs");',
        `const count = ${JSON.stringify(file("count"))};`,
        "const n = fs.existsSync(count) ? Number(fs.readFileSync(count, 'utf8')) : 0;",
        "fs.writeFileSync(count, String(n + 1));",
        `const answers = JSON.parse(fs.readFileSync(${JSON.stringify(file("answers.json"))}, "utf8"));`,
        "process.stdin.resume();",
        "process.stdin.on('end', () => console.log(JSON.stringify({ type: 'result', is_error: false, num_turns: 3, total_cost_usd: 0.5,",
        "  usage: { input_tokens: 10, output_tokens: 100, cache_read_input_tokens: 1000, cache_creation_input_tokens: 0 }, result: answers[n] })));",
      ];
      writeFileSync(file("claude"), `${stand.join("\n")}\n`, { mode: 0o755 });
      writeFileSync(file("ask.txt"), "Draft the replies.");
      const args = ["--role", "drafter", "--batch", "633", "--input", file("ask.txt")];
      args.push("--cwd", dir, "--home", file("home"), "--claude", file("claude"));
      args.push("--out", file("drafts.json"), "--usage", file("usage.json"));
      const ran = spawnSync(process.execPath, ["scripts/intake/shadow/agent.mjs", ...args], {
        encoding: "utf8",
        env: { PATH: process.env.PATH, CLAUDE_CODE_OAUTH_TOKEN: "plan-token" },
      });
      const drafts = existsSync(file("drafts.json"))
        ? JSON.parse(readFileSync(file("drafts.json"), "utf8"))
        : null;
      return {
        ran,
        drafts,
        usage: JSON.parse(readFileSync(file("usage.json"), "utf8")),
        runs: Number(readFileSync(file("count"), "utf8")),
      };
    }
    const broken = '{"drafts": [{"number": 633, "body": "Thank you."}, "odd": []}';
    const good = '{"drafts": [{"number": 633, "body": "Thank you."}], "skipped": []}';

    it("asks once more and keeps the second answer, counting both attempts", () => {
      const { ran, drafts, usage, runs } = run([broken, good]);
      expect(ran.status).toBe(0);
      expect(ran.stdout).toContain(
        "The drafter's answer was not one JSON object; asking once more.",
      );
      expect(runs).toBe(2);
      expect(drafts).toEqual(JSON.parse(good));
      expect(usage).toMatchObject({
        attempts: 2,
        error: null,
        turns: 6,
        costUsd: 1,
        tokens: { input: 20, output: 200, cacheRead: 2000, cacheWrite: 0 },
      });
    });

    it("writes no drafts when the second answer is not one JSON object either", () => {
      const { ran, drafts, usage, runs } = run([broken, broken, good]);
      expect(ran.status).toBe(5);
      expect(ran.stderr.trim()).toBe(
        "The drafter gave no answer: the answer is not one JSON object.",
      );
      expect(runs).toBe(2);
      expect(drafts).toBeNull();
      expect(usage).toMatchObject({
        attempts: 2,
        error: "the answer is not one JSON object",
        turns: 6,
      });
    });

    it("asks no more when the first answer reads", () => {
      const { ran, usage, runs } = run([good, good]);
      expect(ran.status).toBe(0);
      expect(runs).toBe(1);
      expect(usage).toMatchObject({ attempts: 1, turns: 3 });
    });
  });
});
