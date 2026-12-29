import { execFile, execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Job } from "../scripts/phone-daily";
import { root } from "./helpers/releaseWorkflows";

// The ask (DOP-535's part daily-phone-run, a repo rule): "Skip a day when no phone input changed since the last full
// pass, or when a phone release already ran every part at that version ... On a failure, rerun the failed part once to
// tell a flake from a break; a break opens one task that names the part, the device and the changes merged since the
// last full pass." Both commands run as the workflows run them, on a small history of main and GitHub's run records.

describe("the daily phone run's two commands", () => {
  const RUN = 60000000001;
  const RELEASE = 51653564547;
  type Listed = Pick<Job, "id" | "name" | "conclusion"> & Partial<Job>;
  let dir: string;
  let server: ReturnType<typeof createServer>;
  let daily: { id: number; sha: string; attempts: Listed[][] }[];
  let releases: typeof daily;
  let logs: Record<number, string>;
  let reruns: string[];
  let refuse: number | undefined;
  const git = (...args: string[]) =>
    execFileSync(
      "git",
      [
        "-c",
        "user.name=t",
        "-c",
        "user.email=t@example.com",
        "-c",
        "commit.gpgsign=false",
        ...args,
      ],
      { cwd: dir, encoding: "utf8" },
    ).trim();
  const merge = (path: string, subject: string) => {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), subject);
    git("add", "-A");
    git("commit", "-qm", subject);
    return git("rev-parse", "HEAD");
  };
  // Two dealt jobs as GitHub lists them, the second failed when `failed` says so.
  const deal = (trigger: string, id: number, failed = false): Listed[] =>
    ["iPhone", "iPad"].map((device, at) => ({
      id: id + at,
      name: `${trigger} · Phone checks / ${trigger} · Phone checks (job ${at + 1} of 2: ${device})`,
      conclusion: failed && at === 1 ? "failure" : "success",
      runner_id: 11_760 + at,
      created_at: "2026-12-24T11:08:00Z",
      started_at: `2026-12-24T11:${at ? 38 : 18}:00Z`,
      completed_at: `2026-12-24T11:${at ? 58 : 33}:00Z`,
    }));

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), "phone-daily-"));
    git("init", "-q");
    [daily, releases, logs, reruns, refuse] = [[], [], {}, [], undefined];
    server = createServer((request, response) => {
      const path = new URL(request.url!, "http://github").pathname.replace(
        "/repos/infinitary-labs/infinitary-apps/actions",
        "",
      );
      const all = [...daily, ...releases];
      const shown = (run: (typeof all)[number]) => ({
        id: run.id,
        head_sha: run.sha,
        created_at: new Date(run.id).toISOString(),
        status: "completed",
        run_attempt: run.attempts.length,
        html_url: `https://github.com/run/${run.id}`,
      });
      const answer = (): unknown => {
        if (path === "/workflows/phone-daily.yml/runs") return { workflow_runs: daily.map(shown) };
        if (path === "/workflows/ios-release.yml/runs")
          return { workflow_runs: releases.map(shown) };
        const log = /^\/jobs\/(\d+)\/logs$/.exec(path);
        if (log) return logs[Number(log[1])];
        const [, id, , attempt, what] =
          /^\/runs\/(\d+)(\/attempts\/(\d+))?(?:\/([\w-]+))?$/.exec(path) ?? [];
        const run = all.find((each) => each.id === Number(id));
        if (what === "rerun-failed-jobs" && request.method === "POST")
          return reruns.push(id!) && {};
        if (what === "jobs")
          return { jobs: attempt ? run?.attempts[Number(attempt) - 1] : run?.attempts.at(-1) };
        return run && shown(run);
      };
      const body = refuse ? undefined : answer();
      response.statusCode = body === undefined ? (refuse ?? 404) : 200;
      response.end(typeof body === "string" ? body : JSON.stringify(body ?? {}));
    });
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  });
  afterEach(() => {
    server.close();
    rmSync(dir, { recursive: true, force: true });
  });

  const command = (name: string, env: Record<string, string>) =>
    new Promise<{ code: number; words: string; output: string }>((done) => {
      const output = join(dir, ".git", "output");
      writeFileSync(output, "");
      execFile(
        process.execPath,
        [join(root, "scripts/phone-daily.ts"), name],
        {
          cwd: dir,
          env: {
            PATH: process.env.PATH,
            GITHUB_REPOSITORY: "infinitary-labs/infinitary-apps",
            RUNS_TOKEN: "token",
            PAUSE_MS: "1",
            GITHUB_API_URL: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
            GITHUB_OUTPUT: output,
            ...env,
          },
        },
        (error, stdout, stderr) =>
          done({
            code: Number(error?.code ?? 0),
            words: stdout + stderr,
            output: readFileSync(output, "utf8").trim(),
          }),
      );
    });
  const choose = async (sha: string) => (await command("choose", { GITHUB_SHA: sha })).output;
  const result = (attempt: number) =>
    command("result", { RUN: String(RUN), ATTEMPT: String(attempt) });

  it("skips a day only when nothing changed a phone input since the last full pass, or a release ran every part", async () => {
    const passed = merge("ios/Infinitary/App.swift", "feat(ios): draw a card");
    expect(await choose(passed)).toBe("run=true");
    releases = [{ id: RELEASE, sha: passed, attempts: [deal("Requested TestFlight", 10)] }];
    const desktop = merge("src/main/window.ts", "fix(window): keep its size");
    expect(await choose(desktop)).toBe("run=false");
    const phone = merge("ios/Infinitary/App.swift", "fix(ios): draw it once");
    expect(await choose(phone)).toBe("run=true");
    // A day's run that failed a part is no full pass, and a release that ran every part leaves nothing to run.
    daily = [{ id: RUN, sha: phone, attempts: [deal("Daily", 20, true)] }];
    expect(await choose(phone)).toBe("run=true");
    releases.push({
      id: RELEASE + 1,
      sha: phone,
      attempts: [deal("Requested TestFlight", 30, true)],
    });
    expect(await choose(phone)).toBe("run=false");
    // Part of a deal ran nothing whole, and a record GitHub does not answer for skips nothing.
    releases[1]!.attempts = [deal("Requested TestFlight", 30).slice(1)];
    expect(await choose(phone)).toBe("run=true");
    refuse = 403;
    expect(await choose(desktop)).toBe("run=true");
  });

  it("reruns a failed part once, then names the part, the device and the changes since the last full pass", async () => {
    const passed = merge("ios/Infinitary/App.swift", "feat(ios): draw a card");
    releases = [{ id: RELEASE, sha: passed, attempts: [deal("Requested TestFlight", 10)] }];
    merge("src/main/window.ts", "fix(window): keep its size");
    const sha = merge("ios/Infinitary/Votes.swift", "feat(ios): show a card's votes");
    const gate =
      "2026-12-24T11:58:00.0000000Z Error: The phone gate failed: ipad cards-share; see its results in /x\n";
    logs = { 21: gate, 41: gate };
    daily = [{ id: RUN, sha, attempts: [deal("Daily", 20, true)] }];

    const first = await result(1);
    expect(first).toMatchObject({ code: 0 });
    expect(reruns).toEqual([String(RUN)]);
    // Typed from the two jobs above: 15 and 20 minutes, reached after 10 and 30.
    expect(first.words).toContain(
      "2 phone jobs took 35 minutes of Mac time. The first reached a Mac after 10 minutes",
    );

    daily[0]!.attempts.push(deal("Daily", 40, true));
    const broke = await result(2);
    expect(broke.code).toBe(1);
    expect(reruns).toHaveLength(1);
    expect(broke.words).toContain("::error title=A phone part broke on main::ipad cards-share");
    expect(broke.words).toContain(`${sha.slice(0, 11)} feat(ios): show a card's votes`);
    expect(broke.words).toContain("1 more changed no phone input");
    expect(broke.words).not.toContain("keep its size");
    expect(broke.words).not.toContain("draw a card");

    daily[0]!.attempts[1] = deal("Daily", 40);
    const flake = await result(2);
    expect(flake).toMatchObject({ code: 0 });
    expect(flake.words).toContain("these only when rerun:\n- ipad cards-share");
    expect(reruns).toHaveLength(1);
  });

  // The ask (the approved plan INF-16784, part 1): git holds no generated phone file, and "scripts/affected-phone.ts and
  // scripts/affected-android.ts compare the generators' output" so a change still reaches the phone. This run reads
  // commits alone, so it counts the sources the phone files are written from.
  it("counts a change to what the phone files are written from, and names it in a break", async () => {
    const passed = merge("ios/Infinitary/App.swift", "feat(ios): draw a card");
    releases = [{ id: RELEASE, sha: passed, attempts: [deal("Requested TestFlight", 10)] }];
    const sources = [
      ["src/shared/i18n/messages/en/ui.json", "fix(words): rename the pause button"],
      ["src/renderer/src/cards/cardGeometry.ts", "fix(cards): keep a card in its column"],
      ["docs/contract.json", "feat(contract): add a view"],
      [".claude/skills/infinitary-design/tokens/colors.css", "fix(design): darken the accent"],
    ];
    let sha = passed;
    for (const [path, subject] of sources) {
      const before = sha;
      releases[0]!.sha = before;
      sha = merge(path!, subject!);
      expect(await choose(sha), path).toBe("run=true");
    }
    releases[0]!.sha = passed;
    const gate =
      "2026-12-24T11:58:00.0000000Z Error: The phone gate failed: ipad cards-share; see its results in /x\n";
    logs = { 21: gate, 41: gate };
    daily = [{ id: RUN, sha, attempts: [deal("Daily", 20, true), deal("Daily", 40, true)] }];
    const broke = await result(2);
    expect(broke.code).toBe(1);
    for (const [, subject] of sources) expect(broke.words).toContain(subject);
  });

  it("calls a job GitHub never gave a Mac neither a pass nor a break", async () => {
    const sha = merge("ios/Infinitary/App.swift", "feat(ios): draw a card");
    const jobs = deal("Daily", 20);
    jobs[1] = { ...jobs[1]!, conclusion: "cancelled", runner_id: 0 };
    daily = [{ id: RUN, sha, attempts: [jobs] }];
    const read = await result(1);
    expect(read).toMatchObject({ code: 0 });
    expect(read.words).toContain("no full pass");
    expect(reruns).toEqual([]);
    expect(await choose(sha)).toBe("run=true");
  });
});
