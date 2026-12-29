/**
 * The list step's closed-check scripts (docs/outside-intake.md, "The list", "What a round lists"
 * and "The rule"): owed-items.mjs, which decides from metadata alone which outside items a round
 * owes a look and splits them into batches, and rule-text.mjs, the intake prompts' one home.
 * The intent is the maintainer's ask that each round handle every owed item with no cap (INF-11447),
 * and the listing incidents 10, 25 and 30 the reader's replay cases recorded before the list step.
 * What a round lists beside GitHub's own side is INF-15909's approved plan, part intake-send.
 * What an earlier round owed nothing (INF-20677) is tests/intake-nothing-owed.test.ts's, but for
 * the comparison with main and the command line, which need child processes.
 */

import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { extractRulePrompt, loadIntakePage } from "../scripts/evals/intakeFixture.ts";
import { readMethodTemplates } from "../scripts/intake/draft-check.mjs";
import type { Saved, SavedComment, SavedItem } from "../scripts/intake/owed-items.mjs";
import {
  BATCH_SIZE,
  botCommentsToRead,
  loginsToRead,
  movedByMain,
  owedItems,
  readSaved,
  readsToSave,
  splitDigests,
} from "../scripts/intake/owed-items.mjs";
import { directionMismatches } from "../scripts/intake/rule-text.mjs";
import { WHY } from "../scripts/intake/whose-turn.mjs";
import { renderAppToolReply } from "../src/core/axi/appToolCommands.ts";

const OWED_CLI = fileURLToPath(new URL("../scripts/intake/owed-items.mjs", import.meta.url));
const RULE_CLI = fileURLToPath(new URL("../scripts/intake/rule-text.mjs", import.meta.url));
const PAGE = fileURLToPath(new URL("../docs/outside-intake.md", import.meta.url));
const REPO = "https://api.github.com/repos/example-org/infinitary";

const dirs: string[] = [];
afterEach(() => {
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true });
});

const MAINTAINER = { login: "maintainer-1", association: "OWNER" };
const PERMISSIONS = { "maintainer-1": "admin" };

function item(
  number: number,
  created: string,
  extra: {
    author?: string;
    association?: string;
    labels?: string[];
    comments?: number;
    pull?: boolean;
    closed?: string;
    type?: string;
  } = {},
): SavedItem {
  return {
    number,
    created_at: created,
    updated_at: created,
    comments: extra.comments ?? 0,
    user: { login: extra.author ?? `reporter-${number}`, type: extra.type ?? "User" },
    author_association: extra.association ?? "NONE",
    labels: (extra.labels ?? ["needs triage", "bug"]).map((name) => ({ name })),
    ...(extra.pull ? { pull_request: { url: `${REPO}/pulls/${number}` } } : {}),
    ...(extra.closed ? { closed_at: extra.closed } : {}),
  };
}

function comment(
  number: number,
  created: string,
  login: string,
  association = "NONE",
  type = "User",
): SavedComment {
  return {
    issue_url: `${REPO}/issues/${number}`,
    created_at: created,
    user: { login, type },
    author_association: association,
  };
}
const crew = (number: number, created: string) =>
  comment(number, created, MAINTAINER.login, MAINTAINER.association);

/** What `infinitary-forge-axi read` prints for a gateway answer with this body, through the app's own renderer. */
function printedRead(path: string, fields: string[], body: unknown, status = 200): string {
  const text = JSON.stringify({
    status,
    ok: status < 300,
    requestId: "REQ-1",
    nextPath: null,
    body,
  });
  return renderAppToolReply(
    "infinitary-forge-axi",
    "read",
    { kind: "answer", answer: { text } },
    [],
    { toolName: "github_read", params: { path, fields } },
  );
}

/** GitHub list reads that found nothing, each as infinitary-forge-axi read saves an empty page. */
function saveEmpty(dir: string, files: string[]): void {
  for (const file of files) writeFileSync(join(dir, file), printedRead(`/${file}`, ["number"], []));
}

/** What the reads of GitHub's two indexes answer before its side ever handed an issue over or rechecked a turn. */
function saveNoIndexes(dir: string) {
  for (const kind of ["handoff", "turns"]) {
    writeFileSync(
      join(dir, `${kind}-run`),
      printedRead(`/${kind}-run`, ["workflow_runs.id"], { total_count: 0, workflow_runs: [] }),
    );
    writeFileSync(
      join(dir, `${kind}-artifact`),
      printedRead(`/${kind}-artifact`, ["artifacts.id"], { total_count: 0, artifacts: [] }),
    );
  }
}

/** A pushes read that found no run, as infinitary-forge-axi read saves it. */
function saveNoPushes(dir: string): void {
  writeFileSync(
    join(dir, "pushes-1"),
    printedRead("/runs", ["workflow_runs.head_sha"], { total_count: 0, workflow_runs: [] }),
  );
}

/** The task record list reads a round owes with nothing handed over, each as the command prints a search that matched nothing. */
function saveNoneInFlight(dir: string): void {
  const none = "matching: 0\ntasks: 0 matching tasks\n";
  for (const kind of ["items", "news"]) writeFileSync(join(dir, `tasks-${kind}-1`), none);
}

describe("owed-items.mjs, what a round lists", () => {
  it("lists an item its reporter commented on after the crew's reply, and not one the crew answered last (incident 10)", () => {
    const result = owedItems({
      since: "2026-12-04T17:00:00Z",
      open: [
        item(115, "2026-12-03T12:00:00Z", { comments: 1 }),
        item(117, "2026-12-03T14:00:00Z", { comments: 2 }),
      ],
      comments: [
        crew(115, "2026-12-04T17:30:00Z"),
        crew(117, "2026-12-04T17:10:00Z"),
        comment(117, "2026-12-04T19:30:00Z", "reporter-117"),
      ],
      permissions: PERMISSIONS,
    });
    expect(result.batches).toEqual([[117]]);
    expect(result.skipped.unchanged).toBe(1);
  });

  it("lists every owed item with no cap, no-reply items oldest first, in batches of at most 20 (incident 25)", () => {
    const fresh = Array.from({ length: 30 }, (_, i) =>
      item(298 + i, `2026-12-0${1 + Math.floor(i / 10)}T1${i % 10}:00:00Z`),
    );
    const follow = Array.from({ length: 4 }, (_, i) =>
      item(210 + i, `2026-11-28T1${i}:00:00Z`, { comments: 2, labels: ["needs triage", "idea"] }),
    );
    const comments = follow.flatMap((f, i) => [
      crew(f.number, `2026-11-29T1${i}:00:00Z`),
      comment(f.number, `2026-12-04T2${3 - i}:00:00Z`, `reporter-${f.number}`),
    ]);
    const result = owedItems({
      since: null,
      open: [...follow, ...fresh],
      comments,
      permissions: PERMISSIONS,
    });
    expect(result.listed).toBe(34);
    expect(result.noReply).toBe(30);
    expect(result.batches.map((b) => b.length)).toEqual([20, 14]);
    // The no-reply lane first, oldest filed first; then the item whose reporter acted longest ago.
    expect(result.batches.flat().slice(0, 30)).toEqual(
      Array.from({ length: 30 }, (_, i) => 298 + i),
    );
    expect(result.batches.flat().slice(30)).toEqual([213, 212, 211, 210]);
  });

  it("lists the oldest item with no crew reply on the day's first round, never deferring it (incident 30)", () => {
    const result = owedItems({
      since: null,
      open: [item(340, "2026-12-05T08:00:00Z"), item(173, "2026-12-01T08:00:00Z", { comments: 1 })],
      comments: [comment(173, "2026-12-01T09:00:00Z", "reporter-173")],
      permissions: PERMISSIONS,
    });
    expect(result.batches).toEqual([[173, 340]]);
  });

  it("leaves an earlier item with comments but nothing new for the day's first round", () => {
    const result = owedItems({
      since: "2026-12-05T17:00:00Z",
      open: [item(173, "2026-12-01T08:00:00Z", { comments: 3 })],
      permissions: PERMISSIONS,
    });
    expect(result.listed).toBe(0);
    expect(result.skipped.unchanged).toBe(1);
  });

  it("never lists what waits on its author, what a writer or an automation opened, or what is in flight", () => {
    const result = owedItems({
      since: null,
      open: [
        item(1, "2026-12-01T08:00:00Z", { labels: ["bug", "waiting on author"] }),
        item(2, "2026-12-01T08:00:00Z", {
          author: "maintainer-1",
          association: "OWNER",
          labels: ["bug"],
        }),
        item(3, "2026-12-01T08:00:00Z", {
          author: "maintainer-1",
          association: "OWNER",
          labels: ["bug", "from-app"],
        }),
        item(4, "2026-12-01T08:00:00Z", { author: "dependabot[bot]", type: "Bot", pull: true }),
        item(5, "2026-12-01T08:00:00Z"),
        item(6, "2026-12-01T09:00:00Z"),
      ],
      permissions: PERMISSIONS,
      inFlight: [5],
    });
    expect(result.batches).toEqual([[3, 6]]);
    expect(result.skipped).toEqual({
      registry: 0,
      waitingOnAuthor: 1,
      canWrite: 1,
      automation: 1,
      inFlight: 1,
      unchanged: 0,
    });
  });

  it("counts a member without write permission as an outside account", () => {
    const result = owedItems({
      since: "2026-12-04T00:00:00Z",
      open: [item(8, "2026-12-01T08:00:00Z", { comments: 2 })],
      comments: [
        crew(8, "2026-12-04T01:00:00Z"),
        comment(8, "2026-12-04T02:00:00Z", "member-2", "MEMBER"),
      ],
      permissions: { ...PERMISSIONS, "member-2": "read" },
    });
    expect(result.batches).toEqual([[8]]);
  });

  // Formal verification, bounded check. Rule: an account GitHub names owner, member, collaborator or
  // contributor counts as the crew exactly when its collaborator permission can write, whichever of
  // the four names it carries. Intent: the shadow's first run on GitHub listed 1,659 items, 592 of
  // them already answered, because a workflow's token cannot see a private membership and reads the
  // crew's own comments as CONTRIBUTOR.
  it("counts an account as the crew by its permission alone, over every association that may write and every permission", () => {
    let cases = 0;
    for (const association of ["OWNER", "MEMBER", "COLLABORATOR", "CONTRIBUTOR"])
      for (const permission of ["admin", "write", "read", "none"])
        for (const reporter of ["NONE", "FIRST_TIME_CONTRIBUTOR", "CONTRIBUTOR"])
          for (const replyIsNewest of [true, false]) {
            const crewCanWrite = permission === "admin" || permission === "write";
            const saved = {
              open: [
                item(700, "2026-12-01T00:00:00Z", { association: reporter, comments: 2 }),
                item(701, "2026-12-01T01:00:00Z", { author: "account-1", association }),
              ],
              comments: [
                comment(
                  700,
                  "2026-12-02T00:00:00Z",
                  replyIsNewest ? "reporter-700" : "account-1",
                  replyIsNewest ? reporter : association,
                ),
                comment(
                  700,
                  "2026-12-03T00:00:00Z",
                  replyIsNewest ? "account-1" : "reporter-700",
                  replyIsNewest ? association : reporter,
                ),
              ],
            };
            const label = JSON.stringify({ association, permission, reporter, replyIsNewest });
            expect(loginsToRead(saved), label).toEqual(
              reporter === "CONTRIBUTOR" ? ["account-1", "reporter-700"] : ["account-1"],
            );
            const listed = owedItems({
              ...saved,
              permissions: { "account-1": permission, "reporter-700": "read" },
            }).batches.flat();
            // 700 is answered only when the newest act is a crew reply; 701 is the crew's own item.
            expect(listed.includes(700), label).toBe(!(crewCanWrite && replyIsNewest));
            expect(listed.includes(701), label).toBe(!crewCanWrite);
            cases++;
          }
    expect(cases).toBe(96);
  });

  it("lists a pull request its author pushed to after the crew's reply, and every open accepted one", () => {
    const result = owedItems({
      since: "2026-12-04T00:00:00Z",
      open: [
        item(20, "2026-12-01T08:00:00Z", { pull: true, comments: 1, labels: ["needs triage"] }),
        item(21, "2026-12-01T09:00:00Z", { pull: true, comments: 1, labels: ["accepted"] }),
        item(22, "2026-12-01T10:00:00Z", { pull: true, comments: 1, labels: ["needs triage"] }),
      ],
      comments: [
        crew(20, "2026-12-04T01:00:00Z"),
        crew(21, "2026-12-04T01:00:00Z"),
        crew(22, "2026-12-04T03:00:00Z"),
      ],
      pulls: [
        { number: 20, head: { sha: "a".repeat(40) } },
        { number: 22, head: { sha: "b".repeat(40) } },
      ],
      pushes: [
        { head_sha: "a".repeat(40), created_at: "2026-12-04T02:00:00Z" },
        { head_sha: "b".repeat(40), created_at: "2026-12-04T02:00:00Z" },
      ],
      permissions: PERMISSIONS,
    });
    expect(result.batches).toEqual([[21, 20]]);
  });

  it("lists a closed item only when an outside account commented after it closed", () => {
    const result = owedItems({
      since: "2026-12-04T00:00:00Z",
      closed: [
        item(30, "2026-11-20T08:00:00Z", { closed: "2026-12-04T01:00:00Z", comments: 2 }),
        item(31, "2026-11-20T08:00:00Z", { closed: "2026-12-04T05:00:00Z", comments: 2 }),
      ],
      comments: [
        comment(30, "2026-12-04T03:00:00Z", "reporter-30"),
        comment(31, "2026-12-04T03:00:00Z", "reporter-31"),
      ],
      permissions: PERMISSIONS,
    });
    expect(result.batches).toEqual([[30]]);
  });

  it("refuses until each account that may write has its permission saved, and names them", () => {
    const saved = {
      open: [item(9, "2026-12-01T08:00:00Z", { comments: 1 })],
      comments: [crew(9, "2026-12-04T01:00:00Z")],
    };
    expect(loginsToRead(saved)).toEqual(["maintainer-1"]);
    expect(() => owedItems({ ...saved, since: null })).toThrow(/maintainer-1/);
  });

  it("reads the answers infinitary-forge-axi read saves, and prints batches from the command line", () => {
    const dir = mkdtempSync(join(tmpdir(), "owed-items-"));
    dirs.push(dir);
    // The shape infinitary-forge-axi read prints, with fields picked: status lines, the items, the next page.
    writeFileSync(
      join(dir, "open-1"),
      [
        "status: 200",
        "ok: true",
        "nextPath: /repositories/1/issues?state=open&page=2",
        "count: 2",
        "items[2]:",
        "  - number: 97",
        "    user:",
        "      login: reporter-97",
        "      type: User",
        "    labels[2]{name}:",
        "      bug",
        "      needs triage",
        "    comments: 1",
        '    created_at: "2026-11-25T17:17:33Z"',
        "    author_association: NONE",
        "  - number: 99",
        "    user:",
        "      login: reporter-99",
        "      type: User",
        "    labels[1]{name}:",
        "      bug",
        "    comments: 0",
        '    created_at: "2026-11-25T18:25:53Z"',
        "    author_association: CONTRIBUTOR",
        'help[1]: "Run `infinitary-forge-axi read` for the next page"',
      ].join("\n"),
    );
    writeFileSync(
      join(dir, "comments-1"),
      [
        "status: 200",
        "ok: true",
        "count: 1",
        "items[1]:",
        `  - issue_url: "${REPO}/issues/97"`,
        "    user:",
        "      login: maintainer-1",
        "      type: User",
        '    created_at: "2026-11-26T10:00:00Z"',
        "    author_association: OWNER",
      ].join("\n"),
    );
    saveNoneInFlight(dir);
    saveEmpty(dir, ["closed-1", "pulls-1"]);
    saveNoPushes(dir);
    saveNoIndexes(dir);
    const logins = execFileSync(process.execPath, [OWED_CLI, "logins", "--dir", dir], {
      encoding: "utf8",
    });
    expect(logins.trim()).toBe("maintainer-1\nreporter-99");
    const refused = spawnSync(
      process.execPath,
      [OWED_CLI, "batches", "--dir", dir, "--since", "none today"],
      { encoding: "utf8" },
    );
    expect(refused.status).toBe(2);
    expect(refused.stderr).toContain(
      "2 GitHub reads are not saved, such as permission-maintainer-1: run owed-items.mjs reads",
    );
    writeFileSync(
      join(dir, "permission-maintainer-1"),
      "status: 200\nok: true\npermission: admin\n",
    );
    writeFileSync(join(dir, "permission-reporter-99"), "status: 200\nok: true\npermission: read\n");
    expect(readSaved(dir).permissions).toEqual({ "maintainer-1": "admin", "reporter-99": "read" });
    const out = execFileSync(
      process.execPath,
      [OWED_CLI, "batches", "--dir", dir, "--since", "none today"],
      { encoding: "utf8" },
    );
    expect(out).toContain("Listed 1 (1 with no crew reply) in 1 batches");
    expect(out).toContain("Batch 1: 99");
    expect(out).not.toContain("Accepted items");
    writeFileSync(join(dir, "pulls-1"), "status: 403\nok: false\nerror: rate limited\n");
    const failed = spawnSync(
      process.execPath,
      [OWED_CLI, "batches", "--dir", dir, "--since", "none today"],
      { encoding: "utf8" },
    );
    expect(failed.status).toBe(2);
    expect(failed.stderr).toContain("pulls-1 holds a refused read");
  });

  // INF-13758: INF-13753's list read the task record by hand, found no in-flight task though 94
  // were live, and relisted 662 items. The script now reads the saved answers itself.
  it("refuses batches until the task record reads are saved, then leaves out the items they hold", () => {
    const dir = mkdtempSync(join(tmpdir(), "owed-items-flight-"));
    dirs.push(dir);
    writeFileSync(
      join(dir, "open-1"),
      [
        "status: 200",
        "ok: true",
        "count: 3",
        "items[3]:",
        ...[1539, 1540, 1542].flatMap((number, i) => [
          `  - number: ${number}`,
          "    user:",
          `      login: reporter-${number}`,
          "      type: User",
          "    labels[2]{name}:",
          "      bug",
          "      needs triage",
          "    comments: 0",
          `    created_at: "2026-12-14T1${i}:00:00Z"`,
          "    author_association: NONE",
        ]),
      ].join("\n"),
    );
    const refused = spawnSync(
      process.execPath,
      [OWED_CLI, "batches", "--dir", dir, "--since", "none today"],
      { encoding: "utf8" },
    );
    expect(refused.status).toBe(2);
    expect(refused.stderr).toContain("2 task record reads are not saved, such as tasks-items-1");
    const inFlight = () =>
      execFileSync(
        process.execPath,
        [OWED_CLI, "in-flight", "--dir", dir, "--since", "none today"],
        { encoding: "utf8" },
      );
    expect(inFlight().split("\n")[0]).toBe(
      `infinitary-task-axi tasks --status live --marker-prefix item: --limit 25 > ${join(dir, "tasks-items-1")}`,
    );
    saveNoneInFlight(dir);
    writeFileSync(
      join(dir, "tasks-items-1"),
      [
        "shown: 1",
        "total: 1",
        "tasks[1]:",
        "  - key: INF-13649",
        "    status: open",
        "    title: Outside intake asks",
        '    waiting: "Waits for your Start · since Dec 14, 8:59 PM"',
        "    matching_markers[2]{marker}:",
        '      "item:1540"',
        '      "item:1553"',
      ].join("\n"),
    );
    expect(inFlight()).toBe("In flight: 2 items from 1 live tasks; news on 0.\n");
    saveEmpty(dir, ["closed-1", "comments-1", "pulls-1"]);
    saveNoPushes(dir);
    saveNoIndexes(dir);
    const out = execFileSync(
      process.execPath,
      [OWED_CLI, "batches", "--dir", dir, "--since", "none today"],
      { encoding: "utf8" },
    );
    expect(out).toContain("Listed 2 (2 with no crew reply) in 1 batches;");
    expect(out).toContain(" 1 in flight,");
    expect(out).toContain("Batch 1: 1539, 1542\n");
  });

  // The approved plan's part for whose turn it is.
  it("names the accepted items no open task holds in the day's first round, and in no later one", () => {
    const dir = mkdtempSync(join(tmpdir(), "owed-items-unheld-"));
    dirs.push(dir);
    const accepted = (number: number, ...labels: string[]) =>
      item(number, "2026-12-14T10:00:00Z", { labels: ["accepted", ...labels] });
    writeFileSync(
      join(dir, "open-1"),
      printedRead(
        "/issues",
        ["number"],
        [
          accepted(371),
          accepted(413, "waiting on author"),
          accepted(509),
          item(510, "2026-12-14T10:00:00Z"),
        ],
      ),
    );
    const run = (command: string, since: string) =>
      execFileSync(process.execPath, [OWED_CLI, command, "--dir", dir, "--since", since], {
        encoding: "utf8",
      });
    // One waiting on its author is the author's to move, so no task is missing.
    expect(run("in-flight", "none today")).toContain("json_each('[371,509]')");
    const later = "2026-12-14T12:00:00Z";
    expect(run("in-flight", later)).not.toContain("tasks-unheld");
    saveNoneInFlight(dir);
    writeFileSync(
      join(dir, "tasks-unheld-1"),
      "columns[1]: item\nrow_count: 1\nrows[1]{item}:\n  371\n",
    );
    saveEmpty(dir, ["closed-1", "comments-1", "pulls-1"]);
    saveNoPushes(dir);
    saveNoIndexes(dir);
    expect(run("batches", "none today")).toContain("Accepted items no open task holds (1): 371\n");
    expect(run("batches", later)).not.toContain("Accepted items");
  });

  // INF-15873: the list seat never prints a saved file, so it could not learn the oldest open item's
  // filing to write the comments read; it printed a read or skipped the comments, and bounded out.
  it("names each GitHub read still to save as a command, comments from the oldest open item, until every page is saved", () => {
    const base = mkdtempSync(join(tmpdir(), "owed-items-reads-"));
    dirs.push(base);
    // The list step runs `reads` first, before its folder exists; a shell's `> FILE` makes none.
    const dir = join(base, "list");
    const reads = (...extra: string[]) =>
      spawnSync(
        process.execPath,
        [
          OWED_CLI,
          "reads",
          "--dir",
          dir,
          "--repo",
          "example-org/infinitary",
          "--since",
          "none today",
          ...extra,
        ],
        { encoding: "utf8" },
      );
    const files = (out: string) =>
      out
        .trim()
        .split("\n")
        .map((line) => line.replace(/^.* > /, ""));
    const open =
      "/repos/example-org/infinitary/issues?state=open&sort=created&direction=asc&per_page=100";
    const itemFields = [
      "number",
      "created_at",
      "updated_at",
      "comments",
      "user.login",
      "user.type",
      "author_association",
      "labels.name",
      "pull_request.url",
    ];
    const first = reads();
    expect(first.status).toBe(0);
    expect(existsSync(dir)).toBe(true);
    // Comments wait for the first open page, which names the oldest open item. The hand-off's two
    // reads are named while GitHub's side hands issues over ("The hand-off"), and the recheck's two
    // always ("Whose turn it is").
    const indexes = ["handoff-run", "handoff-artifact", "turns-run", "turns-artifact"];
    expect(files(first.stdout)).toEqual(
      ["open-1", "closed-1", "pulls-1", "pushes-1", ...indexes].map((f) => join(dir, f)),
    );
    // A recheck that passed over a refused item fails with its index saved, so its failed runs count.
    expect(first.stdout).toContain(
      `infinitary-forge-axi read --path '/repos/example-org/infinitary/actions/workflows/whose-turn.yml/runs?branch=main&event=schedule&status=completed&per_page=100' --fields workflow_runs.id > ${join(dir, "turns-run")}\n`,
    );
    saveNoIndexes(dir);
    expect(first.stdout.split("\n")[0]).toBe(
      `infinitary-forge-axi read --path '${open}&page=1' ${itemFields.map((f) => `--fields ${f}`).join(" ")} > ${join(dir, "open-1")}`,
    );
    expect(first.stdout).toMatch(
      /\/runs\?created=%3E%3D\d{4}-\d\d-\d\dT\d\d:00:00Z&per_page=100&page=1' /,
    );

    // A full first page, oldest filed 2026-11-02T08:00:00Z, owes a second.
    const full = Array.from({ length: 100 }, (_, i) =>
      item(400 + i, new Date(Date.parse("2026-11-02T08:00:00Z") + i * 3_600_000).toISOString(), {
        comments: i === 0 ? 1 : 0,
      }),
    );
    writeFileSync(join(dir, "open-1"), printedRead(`${open}&page=1`, itemFields, full));
    const second = reads();
    expect(files(second.stdout)).toEqual(
      ["open-2", "closed-1", "comments-1", "pulls-1", "pushes-1"].map((f) => join(dir, f)),
    );
    expect(second.stdout).toContain(
      "/issues/comments?since=2026-11-02T08:00:00Z&sort=created&direction=asc&per_page=100&page=1' --fields issue_url",
    );

    // Empty pages print as the app prints them, `0 items` and `0 workflow_runs`.
    writeFileSync(
      join(dir, "open-2"),
      printedRead(`${open}&page=2`, itemFields, [item(500, "2026-12-01T08:00:00Z")]),
    );
    writeFileSync(join(dir, "closed-1"), printedRead("/closed", itemFields, []));
    writeFileSync(
      join(dir, "comments-1"),
      printedRead("/comments", ["issue_url"], [crew(400, "2026-11-03T08:00:00Z")]),
    );
    writeFileSync(join(dir, "pulls-1"), printedRead("/pulls", ["number", "head.sha"], []));
    writeFileSync(
      join(dir, "pushes-1"),
      printedRead("/runs", ["workflow_runs.head_sha"], { total_count: 0, workflow_runs: [] }),
    );
    expect(readFileSync(join(dir, "pulls-1"), "utf8")).toContain("items: 0 items");
    const third = reads();
    expect(third.stdout).toBe(
      `infinitary-forge-axi read --path /repos/example-org/infinitary/collaborators/maintainer-1/permission --fields permission > ${join(dir, "permission-maintainer-1")}\n`,
    );

    // A refused read is named and printed again, so the list step reads it once more.
    writeFileSync(
      join(dir, "permission-maintainer-1"),
      printedRead("/permission", ["permission"], { message: "Not Found" }, 404),
    );
    const again = reads();
    expect(again.stdout.split("\n")[0]).toBe(
      "permission-maintainer-1 holds a refused read (status 404), so it counts as not saved.",
    );
    expect(files(again.stdout).slice(1)).toEqual([join(dir, "permission-maintainer-1")]);
    writeFileSync(
      join(dir, "permission-maintainer-1"),
      printedRead("/permission", ["permission"], { permission: "admin" }),
    );
    expect(reads().stdout).toBe("All 11 GitHub reads are saved.\n");

    saveNoneInFlight(dir);
    const out = execFileSync(
      process.execPath,
      [OWED_CLI, "batches", "--dir", dir, "--since", "none today"],
      {
        encoding: "utf8",
      },
    );
    expect(out).toContain("Listed 100 (100 with no crew reply) in 5 batches");

    const noRepo = spawnSync(
      process.execPath,
      [OWED_CLI, "reads", "--dir", dir, "--since", "none today"],
      {
        encoding: "utf8",
      },
    );
    expect(noRepo.status).toBe(2);
    expect(noRepo.stderr).toContain("--repo takes OWNER/REPO");
    const help = spawnSync(process.execPath, [OWED_CLI, "--help"], { encoding: "utf8" });
    expect(help.status).toBe(0);
    expect(help.stdout).toContain("owed-items.mjs reads --dir DIR --repo OWNER/REPO --since");
  });

  // INF-17395: `Date.parse` reads INF-9394 as the year 9394, so a brief naming the earlier list's
  // key in place of its start time would have the round find no comment newer than that.
  it("reads --since as the brief's line gives it, and refuses a task key in its place", () => {
    const dir = mkdtempSync(join(tmpdir(), "owed-items-since-"));
    dirs.push(dir);
    writeFileSync(join(dir, "open-1"), "status: 200\nok: true\ncount: 0\nitems: 0 items\n");
    const reads = (since: string) =>
      spawnSync(
        process.execPath,
        [OWED_CLI, "reads", "--dir", dir, "--repo", "example-org/infinitary", "--since", since],
        { encoding: "utf8" },
      );
    expect(reads("2026-12-24 09:56 UTC (INF-13590)").stdout).toContain(
      // The window opens 6 hours earlier while GitHub's side hands issues over ("What a round lists").
      "/issues/comments?since=2026-12-24T03:56:00Z&",
    );
    const key = reads("INF-9394");
    expect(key.status).toBe(2);
    expect(key.stderr).toContain("--since INF-9394 is not a time with its date");
  });

  // A live list run saved the runs read with fields head_sha and created_at, which match nothing
  // under a runs answer's workflow_runs, and the script crashed instead of naming the read.
  it("reads a saved workflow runs answer's nested list, and refuses one whose fields matched nothing", () => {
    const dir = mkdtempSync(join(tmpdir(), "owed-items-runs-"));
    dirs.push(dir);
    // As infinitary-forge-axi read printed check-file-flag.yml's runs with workflow_runs.head_sha and .created_at.
    writeFileSync(
      join(dir, "pushes-1"),
      [
        "status: 200",
        "ok: true",
        "nextPath: /repositories/1/actions/workflows/check-file-flag.yml/runs?per_page=2&page=2",
        "count: 2",
        "body:",
        "  workflow_runs[2]{head_sha,created_at}:",
        '    9061ba679644714d69e7089496ccbdcdf53215c8,"2026-12-10T09:56:12Z"',
        '    222a2278a3bf7e77f5024fe64eb44a60aeb200d9,"2026-12-10T09:49:51Z"',
      ].join("\n"),
    );
    expect(readSaved(dir).pushes).toEqual([
      { head_sha: "9061ba679644714d69e7089496ccbdcdf53215c8", created_at: "2026-12-10T09:56:12Z" },
      { head_sha: "222a2278a3bf7e77f5024fe64eb44a60aeb200d9", created_at: "2026-12-10T09:49:51Z" },
    ]);
    // The same read with fields head_sha and created_at, as it printed.
    writeFileSync(
      join(dir, "pushes-1"),
      [
        "status: 200",
        "ok: true",
        "nextPath: /repositories/1/actions/workflows/check-file-flag.yml/runs?per_page=2&page=2",
        'note: "Nothing in the answer matched head_sha, created_at."',
        "body:",
      ].join("\n"),
    );
    expect(() => readSaved(dir)).toThrow(
      /pushes-1 holds no list \(Nothing in the answer matched head_sha, created_at\.\)/,
    );
  });
});

describe("what GitHub's recheck of whose turn it is changes in the list", () => {
  // The approved plan's part for whose turn it is: a reply made while a required check fails was
  // listed and then skipped by its reader (docs/outside-intake.md, "What a round lists").
  const sha = "a".repeat(40);
  const replied = "2026-12-05T10:00:00Z";
  const pullRequest = {
    since: "2026-12-05T08:00:00Z",
    open: [item(2050, "2026-12-02T08:00:00Z", { pull: true, comments: 2 })],
    comments: [comment(2050, replied, "reporter-2050")],
    permissions: PERMISSIONS,
    pulls: [{ number: 2050, head: { sha } }],
  };
  const entry = {
    number: 2050,
    turn: "author" as const,
    why: WHY.requiredFails,
    since: "2026-12-04T08:00:00.000Z",
    head: sha,
    actAt: "2026-12-05T10:00:00.000Z" as string | null,
  };
  const index = (change: Partial<typeof entry> = {}, readAt = "2026-12-05T11:11:00.000Z") => ({
    readAt,
    items: [{ ...entry, ...change }],
  });

  it("leaves out a reply on a pull request whose check fails, as waiting on its author", () => {
    expect(owedItems(pullRequest).batches).toEqual([[2050]]);
    for (const why of [WHY.requiredFails, WHY.checksFailed]) {
      const listed = owedItems({ ...pullRequest, turns: index({ why }) });
      expect(listed.batches, why).toEqual([]);
      expect(listed.skipped.waitingOnAuthor, why).toBe(1);
    }
  });

  it("reads an index up to 3 hours old, and lists as it does without one past that", () => {
    const dir = mkdtempSync(join(tmpdir(), "owed-items-turns-"));
    dirs.push(dir);
    const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
    writeFileSync(
      join(dir, "open-1"),
      printedRead("/issues", ["number"], [item(2050, minutesAgo(3 * 24 * 60), { pull: true })]),
    );
    writeFileSync(
      join(dir, "pulls-1"),
      printedRead("/pulls", ["number"], [{ number: 2050, head: { sha } }]),
    );
    saveEmpty(dir, ["closed-1", "comments-1"]);
    saveNoPushes(dir);
    saveNoneInFlight(dir);
    saveNoIndexes(dir);
    writeFileSync(
      join(dir, "turns-run"),
      printedRead("/runs", ["workflow_runs.id"], { total_count: 1, workflow_runs: [{ id: 81 }] }),
    );
    writeFileSync(
      join(dir, "turns-artifact"),
      printedRead("/artifacts", ["artifacts.id"], {
        total_count: 1,
        artifacts: [
          { id: 91, expired: false, created_at: minutesAgo(5), workflow_run: { id: 81 } },
        ],
      }),
    );
    writeFileSync(join(dir, "turns-index"), JSON.stringify({ path: join(dir, "turns.json") }));
    const batches = (readAt: string) => {
      writeFileSync(join(dir, "turns.json"), JSON.stringify(index({ actAt: null }, readAt)));
      return execFileSync(
        process.execPath,
        [OWED_CLI, "batches", "--dir", dir, "--since", "none today"],
        { encoding: "utf8" },
      );
    };
    expect(batches(minutesAgo(170))).toContain("1 waiting on author");
    const stale = batches(minutesAgo(190));
    expect(stale).toContain("0 waiting on author");
    expect(stale).toContain("Batch 1: 2050\n");
  });

  it("still lists it for a newer version, for words the recheck had not read, and when only an answer was owed", () => {
    for (const turns of [
      index({ head: "b".repeat(40) }),
      index({}, "2026-12-05T09:41:00.000Z"),
      index({ why: WHY.asked }),
    ])
      expect(owedItems({ ...pullRequest, turns }).batches).toEqual([[2050]]);
  });

  it("lists an item its author answered by an edit, which no other saved read shows, until the crew replies", () => {
    const asked = "2026-12-04T10:00:00Z";
    const edited = "2026-12-05T09:30:00.000Z";
    const input = {
      since: null,
      open: [item(891, "2026-12-02T08:00:00Z", { comments: 1 })],
      comments: [crew(891, asked)],
      permissions: PERMISSIONS,
      turns: {
        readAt: "2026-12-05T11:11:00.000Z",
        items: [
          {
            number: 891,
            turn: "us" as const,
            why: WHY.answered,
            since: edited,
            head: null,
            actAt: edited,
          },
        ],
      },
    };
    const listed = owedItems(input);
    expect(listed.batches).toEqual([[891]]);
    expect(listed.acts[891]).toBe(edited);
    expect(owedItems({ ...input, turns: null }).batches).toEqual([]);
    const answered = [...input.comments, crew(891, "2026-12-05T10:00:00Z")];
    expect(owedItems({ ...input, comments: answered }).batches).toEqual([]);
    // A round after the one that listed it sees only what happened since.
    expect(owedItems({ ...input, since: "2026-12-05T10:30:00Z", comments: [] }).batches).toEqual(
      [],
    );
  });
});

describe("what a local round lists beside GitHub's side", () => {
  const NOW = Date.parse("2026-12-24T18:00:00Z");
  const hoursAgo = (hours: number) => new Date(NOW - hours * 3_600_000).toISOString();
  const beside = (extra: { news?: { number: number; at: string }[]; waiting?: number[] } = {}) => ({
    now: NOW,
    sends: true,
    ...extra,
  });
  const byBot = (number: number, created: string, crewReply: boolean): SavedComment => ({
    ...comment(number, created, "github-actions[bot]", "NONE", "Bot"),
    id: number * 10,
    ...(crewReply ? { crewReply } : {}),
  });

  it("leaves an unlabeled issue to GitHub for six hours after it was filed or written on, and a pull request never", () => {
    const listed = (sends: boolean) =>
      owedItems({
        open: [
          item(1701, hoursAgo(5.9)),
          item(1702, hoursAgo(6)),
          item(1703, hoursAgo(90), { comments: 2 }),
          item(1704, hoursAgo(90), { comments: 3 }),
          item(1705, hoursAgo(1), { pull: true }),
        ],
        comments: [
          crew(1703, hoursAgo(80)),
          comment(1703, hoursAgo(5), "reporter-1703"),
          crew(1704, hoursAgo(80)),
          comment(1704, hoursAgo(7), "reporter-1704"),
          comment(1704, hoursAgo(1), "reporter-1704"),
        ],
        permissions: PERMISSIONS,
        local: { now: NOW, sends },
      });
    expect(listed(true).batches).toEqual([[1702, 1705, 1704]]);
    expect(listed(true).skipped.onGitHub).toBe(2);
    expect(listed(false).batches).toEqual([[1702, 1701, 1705, 1703, 1704]]);
  });

  // The review of INF-17646's rule: GitHub never takes such an issue, so waiting for it gains nothing.
  it("lists an issue labeled pr-welcome as soon as its author writes, and not once the crew answered", () => {
    const listed = (...replies: SavedComment[]) =>
      owedItems({
        open: [item(1706, hoursAgo(90), { labels: ["bug", "pr-welcome"], comments: 2 })],
        comments: [
          crew(1706, hoursAgo(80)),
          comment(1706, hoursAgo(2), "reporter-1706"),
          ...replies,
        ],
        permissions: PERMISSIONS,
        local: beside(),
      }).batches;
    expect(listed()).toEqual([[1706]]);
    expect(listed(crew(1706, hoursAgo(1)))).toEqual([]);
  });

  it("lists a handed-over issue at once until a waiting task carries it, and again when its author writes", () => {
    const open = [
      item(1711, hoursAgo(1), { labels: ["bug", "needs reproduce"], comments: 1 }),
      item(1712, hoursAgo(1), { labels: ["idea", "needs maintainer"] }),
    ];
    const comments = [byBot(1711, hoursAgo(0.9), false)];
    const listed = (waiting: number[], later: SavedComment[] = []) =>
      owedItems({ open, comments: [...comments, ...later], local: beside({ waiting }) });
    expect(listed([]).batches).toEqual([[1712, 1711]]);
    expect(listed([]).fresh).toEqual([1712]);
    expect(listed([1711]).batches).toEqual([[1712]]);
    expect(listed([1711], [comment(1711, hoursAgo(0.5), "reporter-1711")]).batches).toEqual([
      [1712, 1711],
    ]);
  });

  // The review of the sending part: a bug GitHub answered hears what its reproduce step found.
  it("lists a handed-over issue a waiting task carries once a step on it finished after the crew's reply", () => {
    const listed = (finished: string) =>
      owedItems({
        open: [item(1715, hoursAgo(20), { labels: ["bug", "needs reproduce"], comments: 1 })],
        comments: [byBot(1715, hoursAgo(19), false)],
        local: beside({ waiting: [1715], news: [{ number: 1715, at: finished }] }),
      }).batches;
    expect(listed(hoursAgo(2))).toEqual([[1715]]);
    expect(listed(hoursAgo(19.5))).toEqual([]);
  });

  it("counts the workflow account's crew reply as the crew's, and none of its other comments", () => {
    const listed = (crewReply: boolean) =>
      owedItems({
        open: [item(1721, hoursAgo(20), { labels: ["question"], comments: 1 })],
        comments: [byBot(1721, hoursAgo(19), crewReply)],
        local: beside(),
      }).batches;
    expect(listed(true)).toEqual([]);
    expect(listed(false)).toEqual([[1721]]);
    const undecided = {
      open: [
        item(1721, hoursAgo(20)),
        item(1722, hoursAgo(20), { labels: ["needs reproduce"] }),
        item(1723, hoursAgo(20), { labels: ["waiting on author"] }),
        item(1724, hoursAgo(20), { pull: true }),
      ],
      comments: [1721, 1722, 1723, 1724].map((number) => byBot(number, hoursAgo(19), false)),
    };
    expect(botCommentsToRead(undecided)).toEqual([17210]);
  });

  // INF-19370: on the first full sweep after GitHub's side went live, 208 such comments on six
  // issues no round lists used up the list step's GitHub calls, so it could give no batch.
  it("reads no workflow comment that cannot change the list, and still refuses while one that can is unread", () => {
    const dir = mkdtempSync(join(tmpdir(), "intake-bot-comments-"));
    dirs.push(dir);
    const save = (file: string, body: unknown) =>
      writeFileSync(join(dir, file), printedRead(`/${file}`, ["number"], body));
    const from = (number: number, id: number, created: string): SavedComment => ({
      ...byBot(number, created, false),
      id,
    });
    const many = (number: number, count: number) =>
      Array.from({ length: count }, (_, i) => from(number, number * 1000 + i, hoursAgo(40)));
    save("open-1", [
      item(1751, hoursAgo(50), { author: "github-actions[bot]", type: "Bot", labels: [] }),
      item(1752, hoursAgo(50), { author: "maintainer-1", association: "OWNER", labels: [] }),
      item(1753, hoursAgo(50), { labels: ["bug", "pr-welcome"] }),
      item(1754, hoursAgo(50), { labels: ["bug", "pr-welcome"] }),
      item(1755, hoursAgo(50)),
      item(1756, hoursAgo(50)),
    ]);
    save("comments-1", [
      ...many(1751, 40),
      ...many(1752, 40),
      from(1753, 1, hoursAgo(45)),
      from(1754, 2, hoursAgo(45)),
      comment(1754, hoursAgo(9), "reporter-1754"),
      from(1755, 3, hoursAgo(45)),
      crew(1755, hoursAgo(44)),
      crew(1756, hoursAgo(45)),
      comment(1756, hoursAgo(12), "reporter-1756"),
      from(1756, 4, hoursAgo(11)),
    ]);
    saveEmpty(dir, ["closed-1", "pulls-1"]);
    saveNoPushes(dir);
    saveNoIndexes(dir);
    saveNoneInFlight(dir);
    const run = (command: string, ...extra: string[]) =>
      spawnSync(
        process.execPath,
        [OWED_CLI, command, "--dir", dir, "--since", "none today", ...extra],
        { encoding: "utf8" },
      );
    const files = () =>
      run("reads", "--repo", "example-org/infinitary")
        .stdout.trim()
        .split("\n")
        .map((line) => line.replace(/^.* > .*\//, ""));
    expect(files()).toEqual(["permission-maintainer-1"]);
    save("permission-maintainer-1", { permission: "admin" });
    expect(files()).toEqual(["botcomment-4"]);

    const refusal = run("batches");
    expect(refusal.status).toBe(2);
    expect(refusal.stdout).toBe("");
    expect(refusal.stderr).toContain("1 GitHub read is not saved, such as botcomment-4");

    save("botcomment-4", { body: "A check's note, in no reply's words." });
    expect(files()).toEqual(["All 11 GitHub reads are saved."]);
    expect(run("batches").stdout).toContain("Batch 1: 1756, 1754");
    save("botcomment-4", { body: `${readMethodTemplates().crewmateLine}\n\nThanks.` });
    expect(run("batches").stdout).toContain("Batch 1: 1754");
  });

  it("lists an answered issue once a step on it finished after the crew's reply", () => {
    const listed = (finished: string) =>
      owedItems({
        open: [item(1731, hoursAgo(50), { comments: 1 })],
        comments: [crew(1731, hoursAgo(40))],
        permissions: PERMISSIONS,
        local: beside({ news: [{ number: 1731, at: finished }] }),
      }).batches;
    expect(listed(hoursAgo(2))).toEqual([[1731]]);
    expect(listed(hoursAgo(45))).toEqual([]);
  });

  it("takes an issue out of the read batches only for a digest as new as its newest act", () => {
    const listing = {
      batches: [[1741, 1742, 1743, 1744]],
      acts: Object.fromEntries(
        [1741, 1742, 1743, 1744].map((n) => [n, "2026-12-24T12:00:00.000Z"]),
      ),
    };
    const items = [
      { number: 1741, actAt: "2026-12-24T12:00:00Z", file: "digests-1.json" },
      { number: 1742, actAt: "2026-12-24T11:59:59Z", file: "digests-1.json" },
      { number: 1743, actAt: null, file: null },
    ];
    const split = splitDigests(listing, { run: 51, artifact: 72, items });
    expect(split.digests).toEqual([
      { run: 51, artifact: 72, file: "digests-1.json", items: [1741] },
    ]);
    expect(split.batches).toEqual([[1742, 1743, 1744]]);
    expect(splitDigests(listing, null).batches).toEqual(listing.batches);
  });

  it("takes the newest hand-off its workflow's own runs made, wherever GitHub lists it, then reads its index, and drops one it cannot read", () => {
    const dir = mkdtempSync(join(tmpdir(), "intake-handoff-"));
    dirs.push(dir);
    const next = () =>
      readsToSave(readSaved(dir), {
        repo: "example-org/infinitary",
        since: hoursAgo(8),
        handoff: true,
      }).filter((read) => read.file.startsWith("handoff-"));
    const run = next();
    expect(run.map((read) => ("path" in read ? read.path : read.command))).toEqual([
      "/repos/example-org/infinitary/actions/workflows/intake-handoff.yml/runs?branch=main&event=workflow_dispatch&status=success&per_page=100",
      "/repos/example-org/infinitary/actions/artifacts?name=intake-handoff&per_page=100",
    ]);
    const save = (file: string, fields: string[], body: unknown) =>
      writeFileSync(join(dir, file), printedRead(`/${file}`, fields, body));
    save("handoff-run", ["workflow_runs.id"], {
      total_count: 2,
      workflow_runs: [{ id: 52 }, { id: 51 }],
    });
    expect(next().map((read) => read.file)).toEqual(["handoff-artifact"]);
    // Run 51, started again after run 52, made the newest list, and its id sorts below. Run 60 is not
    // the workflow's own, and 74 has expired.
    const row = (id: number, created_at: string, run: number, expired = false) => ({
      id,
      expired,
      created_at,
      workflow_run: { id: run },
    });
    save(
      "handoff-artifact",
      ["artifacts.id", "artifacts.expired", "artifacts.created_at", "artifacts.workflow_run.id"],
      {
        total_count: 4,
        artifacts: [
          row(75, "2026-12-24T09:30:00Z", 60),
          row(74, "2026-12-24T09:20:00Z", 52, true),
          row(73, "2026-12-24T08:10:08Z", 52),
          row(72, "2026-12-24T08:13:44Z", 51),
        ],
      },
    );
    expect(next()).toEqual([
      {
        file: "handoff-index",
        command: "infinitary-forge-axi artifact --run-id 51 --artifact-id 72 --file index.json",
      },
    ]);
    const index = [{ number: 1741, actAt: "2026-12-24T12:00:00Z", file: "digests-1.json" }];
    writeFileSync(join(dir, "unpacked.json"), JSON.stringify({ items: index }));
    writeFileSync(join(dir, "handoff-index"), JSON.stringify({ path: join(dir, "unpacked.json") }));
    expect(readSaved(dir).handoff).toEqual({ run: 51, artifact: 72, index });
    writeFileSync(join(dir, "unpacked.json"), "not JSON");
    expect(readSaved(dir).handoff).toMatchObject({ index: null });
    expect(next()).toEqual([]);
  });
});

// INF-20677: an accepted pull request nothing moved on is read again only once main's own move
// changed it. INF-20891 found #2839 and #2568 that way: main had changed the lines they change.
describe("items a round owed nothing, against where main is now", () => {
  const LISTED = Date.parse("2026-12-28T05:28:33Z");
  const HOUR = 3_600_000;
  const GIT_ENV = {
    ...process.env,
    GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_AUTHOR_NAME: "Test",
    GIT_AUTHOR_EMAIL: "test@example.com",
    GIT_COMMITTER_NAME: "Test",
    GIT_COMMITTER_EMAIL: "test@example.com",
  };

  /** Where the project lives, and a checkout of it that has fetched nothing since it was made. */
  function project() {
    const root = mkdtempSync(join(tmpdir(), "owed-items-main-"));
    dirs.push(root);
    const origin = join(root, "origin");
    const checkout = join(root, "checkout");
    const git = (cwd: string, args: string[], env = {}) =>
      execFileSync("git", args, { cwd, encoding: "utf8", env: { ...GIT_ENV, ...env } }).trim();
    git(root, ["init", "-q", "-b", "main", origin]);
    /** A commit of `files` on the branch checked out, dated `at`; its sha. */
    const commit = (files: Record<string, string>, at: number) => {
      for (const [name, text] of Object.entries(files)) writeFileSync(join(origin, name), text);
      git(origin, ["add", "-A"]);
      const date = new Date(at).toISOString();
      git(origin, ["commit", "-qm", "change"], { GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date });
      return git(origin, ["rev-parse", "HEAD"]);
    };
    /** A pull request's version: `files` changed from `main` as it is now. */
    const pull = (number: number, files: Record<string, string>) => {
      git(origin, ["switch", "-qc", `pull-${number}`]);
      const head = commit(files, LISTED - HOUR);
      git(origin, ["switch", "-q", "main"]);
      return { number, holder: null, review: true, since: LISTED - 60_000, head };
    };
    commit(
      {
        ".gitattributes": "words.json linguist-generated=true\n",
        "clone.ts": "retry once\n",
        "menu.ts": "open on hover\n",
        "words.json": "{}\n",
      },
      LISTED - 48 * HOUR,
    );
    git(root, ["clone", "-q", origin, checkout]);
    return { origin, checkout, commit, pull };
  }

  it("names the one whose lines main changed since, not one that merges cleanly, conflicted before or conflicts in a generated file alone", async () => {
    const { checkout, commit, pull } = project();
    const conflicted = pull(2881, { "menu.ts": "open on press\n" });
    commit({ "menu.ts": "open on focus\n" }, LISTED - 24 * HOUR);
    const fixedOnMain = pull(2568, { "clone.ts": "retry three times\n", "words.json": "[1]\n" });
    const clean = pull(2874, { "sound.ts": "quiet\n" });
    const generated = pull(2890, { "words.json": "[2]\n" });
    commit({ "clone.ts": "retry twice\n", "words.json": "[3]\n" }, LISTED + HOUR);

    const items = [conflicted, fixedOnMain, clean, generated];
    expect(await movedByMain(items, checkout)).toEqual({
      moved: new Set([2568]),
      untold: new Set(),
    });
  });

  it("names every one git cannot compare, so it is listed again", async () => {
    const { origin, checkout, commit, pull } = project();
    const known = pull(2874, { "sound.ts": "quiet\n" });
    const gone = { ...known, number: 2900, head: "c".repeat(40) };
    const other = pull(2881, { "menu.ts": "open on press\n" });
    commit({ "clone.ts": "retry twice\n" }, LISTED + HOUR);
    expect(await movedByMain([known, gone, other], checkout)).toEqual({
      moved: new Set([2900]),
      untold: new Set([2900]),
    });
    rmSync(origin, { recursive: true });
    expect(await movedByMain([known], checkout)).toEqual({
      moved: new Set([2874]),
      untold: new Set([2874]),
    });
  });

  it("asks the record for its rounds, then leaves what they owed nothing out of the batches and asks the reviews no live task holds back", () => {
    const { checkout, commit, pull } = project();
    const waits = pull(2848, { "sound.ts": "quiet\n" });
    const moved = pull(2568, { "clone.ts": "retry three times\n" });
    commit({ "clone.ts": "retry twice\n" }, LISTED + HOUR);
    const dir = mkdtempSync(join(tmpdir(), "owed-items-quiet-"));
    dirs.push(dir);
    const cli = (command: string, ...more: string[]) =>
      execFileSync(
        process.execPath,
        [OWED_CLI, command, "--dir", dir, "--since", "none today", ...more],
        { encoding: "utf8", cwd: checkout },
      );
    const accepted = [waits, moved, { number: 2943 }, { number: 2874 }].map(({ number }) =>
      item(number, "2026-12-20T08:00:00Z", { pull: true, labels: ["accepted"] }),
    );
    writeFileSync(join(dir, "open-1"), printedRead("/open", ["number"], accepted));
    const heads = [waits, moved, { ...waits, number: 2943 }, { ...waits, number: 2874 }].map(
      ({ number, head }) => ({
        number,
        head: { sha: head },
        base: { ref: "main" },
      }),
    );
    writeFileSync(join(dir, "pulls-1"), printedRead("/pulls", ["number"], heads));
    saveEmpty(dir, ["closed-1", "comments-1"]);
    saveNoneInFlight(dir);
    // Its accepted reply is still a draft, and its review waits for that.
    writeFileSync(
      join(dir, "tasks-items-1"),
      'shown: 1\ntotal: 1\ntasks[1]:\n  - key: INF-4\n    status: open\n    title: Outside intake drafts to send\n    matching_markers[1]{marker}:\n      "item:2874"\n',
    );
    writeFileSync(join(dir, "tasks-unheld-1"), "columns[1]: item\nrow_count: 0\nrows[0]:\n");
    saveNoPushes(dir);
    saveNoIndexes(dir);

    const asked = cli("in-flight").trim();
    const rows = join(dir, "rounds-1.jsonl");
    expect(asked).toMatch(/^infinitary-task-axi sql --query "WITH [^"$`\\]+" --out /);
    expect(asked.endsWith(` --out ${rows} > ${join(dir, "tasks-rounds-1")}`)).toBe(true);
    const goal = 'Read items 2848, 2568, 2874 and return their digests alone, by "The read".';
    const line =
      "Nothing owed: #2848 waits for review, #2568 waits for review, #2874 waits for review";
    writeFileSync(
      rows,
      [
        { step: "round", at: LISTED + 9_000, key: "INF-3", goal, said_at: LISTED + 99_000, line },
        { step: "read", at: LISTED + 5_000, key: "INF-2", goal },
        { step: "list", at: LISTED, key: "INF-1" },
      ]
        .map((row) => `${JSON.stringify(row)}\n`)
        .join(""),
    );
    writeFileSync(join(dir, "tasks-rounds-1"), `written: 3\nfile: ${rows}\n`);
    const out = cli("batches");
    expect(out).toContain(" 1 in flight,");
    expect(out).toContain(" 1 unmoved since a round owed them nothing,");
    expect(out).toContain("Batch 1: 2568, 2943\n");
    expect(out.trimEnd().endsWith("\nFor the first mate: review #2848")).toBe(true);

    writeFileSync(join(dir, "tasks-rounds-1"), "error: the record is busy\n");
    rmSync(rows);
    const unread = cli("batches");
    expect(unread).toContain("earlier rounds could not be read");
    expect(unread).toContain("Batch 1: 2568, 2848, 2943\n");
  });
});

describe("owed-items.mjs property (fixed seed): every owed item lands in exactly one batch, and nothing else", () => {
  // Rule, from docs/outside-intake.md, "What a round lists": on the day's first round, an open item
  // is listed exactly when it is not waiting on its author, not opened by an automation account or
  // (outside `from-app`) by an account that can write, not in flight, and it has no crew reply, its
  // newest outside act is newer than the crew's newest reply, or it is an accepted pull request; each
  // listed item sits in exactly one batch of at most 20, the no-reply ones before the rest.
  function mulberry32(seed: string) {
    let h = 2166136261;
    for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 16777619);
    let a = h >>> 0;
    return () => {
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  const SEED = "inf-11460-owed-items-v1";
  const ROUNDS = 400;

  it(`holds over ${ROUNDS} generated rounds (seed ${SEED})`, () => {
    const rand = mulberry32(SEED);
    const chance = (p: number) => rand() < p;
    const base = Date.parse("2026-11-20T00:00:00Z");
    const iso = (hours: number) => new Date(base + hours * 3_600_000).toISOString();
    const writers = ["maintainer-1", "maintainer-2"];
    let listedTotal = 0;
    for (let round = 0; round < ROUNDS; round++) {
      const count = Math.floor(rand() * 70);
      const open: SavedItem[] = [];
      const comments: SavedComment[] = [];
      const pulls: { number: number; head: { sha: string } }[] = [];
      const pushes: { head_sha: string; created_at: string }[] = [];
      const inFlight: number[] = [];
      const expected = new Map<number, "fresh" | "follow">();
      for (let n = 1; n <= count; n++) {
        const created = Math.floor(rand() * 400);
        const byWriter = chance(0.1);
        const bot = !byWriter && chance(0.05);
        const labels = [chance(0.5) ? "bug" : "idea"];
        if (chance(0.1)) labels.push("waiting on author");
        if (chance(0.15)) labels.push("from-app");
        const pull = chance(0.3);
        if (pull && chance(0.3)) labels.push("accepted");
        const acts: { at: number; crew: boolean }[] = [];
        for (let c = Math.floor(rand() * 5); c > 0; c--) {
          const at = created + 1 + Math.floor(rand() * 100);
          const isCrew = chance(0.5);
          const who = isCrew
            ? writers[Math.floor(rand() * 2)]!
            : chance(0.2)
              ? "dependabot[bot]"
              : `reporter-${n}-${c}`;
          const botComment = who.endsWith("[bot]");
          comments.push(
            comment(n, iso(at), who, isCrew ? "MEMBER" : "NONE", botComment ? "Bot" : "User"),
          );
          if (!botComment) acts.push({ at, crew: isCrew });
        }
        const author = byWriter ? "maintainer-2" : bot ? "renovate[bot]" : `reporter-${n}`;
        open.push(
          item(n, iso(created), {
            author,
            association: byWriter ? "MEMBER" : "NONE",
            type: bot ? "Bot" : "User",
            labels,
            pull,
            comments: comments.filter((c) => c.issue_url!.endsWith(`/issues/${n}`)).length,
          }),
        );
        if (pull) {
          const sha = n.toString(16).padStart(40, "0");
          pulls.push({ number: n, head: { sha } });
          if (chance(0.4)) {
            const at = created + Math.floor(rand() * 100);
            pushes.push({ head_sha: sha, created_at: iso(at) });
            acts.push({ at, crew: false });
          }
        }
        const flying = chance(0.1);
        if (flying) inFlight.push(n);
        // The expected answer, worked out from the rule's words over what was generated.
        if (
          labels.includes("waiting on author") ||
          bot ||
          (byWriter && !labels.includes("from-app")) ||
          flying
        )
          continue;
        const crewTimes = acts.filter((a) => a.crew).map((a) => a.at);
        const outsideTimes = acts.filter((a) => !a.crew).map((a) => a.at);
        const newestCrew = crewTimes.length ? Math.max(...crewTimes) : null;
        const newestOutside = outsideTimes.length ? Math.max(...outsideTimes) : null;
        if (newestCrew === null) expected.set(n, "fresh");
        else if (
          (newestOutside !== null && newestOutside > newestCrew) ||
          (pull && labels.includes("accepted"))
        )
          expected.set(n, "follow");
      }
      const result = owedItems({
        since: null,
        open,
        comments,
        pulls,
        pushes,
        inFlight,
        permissions: { "maintainer-1": "admin", "maintainer-2": "write" },
      });
      const flat = result.batches.flat();
      expect(new Set(flat).size, `round ${round}: an item sits in two batches`).toBe(flat.length);
      expect(
        result.batches.every((b) => b.length > 0 && b.length <= BATCH_SIZE),
        `round ${round}: batch size`,
      ).toBe(true);
      expect(
        [...flat].sort((a, b) => a - b),
        `round ${round}: listed set`,
      ).toEqual([...expected.keys()].sort((a, b) => a - b));
      const firstFollow = flat.findIndex((n) => expected.get(n) === "follow");
      if (firstFollow >= 0)
        expect(
          flat.slice(firstFollow).every((n) => expected.get(n) === "follow"),
          `round ${round}: lane order`,
        ).toBe(true);
      listedTotal += flat.length;
    }
    // The generator reaches the interesting cases: many rounds list several batches.
    expect(listedTotal).toBeGreaterThan(ROUNDS * 10);
  });
});

describe("owed-items.mjs property (every case): a workflow comment left unread never changes the list", () => {
  // Rule, from docs/outside-intake.md, "The list": the comments `botCommentsToRead` leaves out are
  // those whose first line cannot change what the round lists. So for every issue of up to three
  // comments by its reporter, the crew or the workflow account, under each author and label the
  // rules name, the listing with every reply of that account known equals the one with only the
  // asked ones known.
  const NOW = Date.parse("2026-12-26T21:00:00Z");
  const iso = (hour: number) => new Date(NOW + (hour - 100) * 3_600_000).toISOString();
  const KINDS = ["reporter", "crew", "reply", "note"] as const;
  const histories = [0, 1, 2, 3].flatMap((length) =>
    Array.from({ length: KINDS.length ** length }, (_, code) =>
      Array.from({ length }, (_, i) => KINDS[Math.floor(code / KINDS.length ** i) % KINDS.length]!),
    ),
  );
  const LABELS = [
    [],
    ["accepted"],
    ["waiting on author"],
    ["needs reproduce"],
    ["needs maintainer"],
    ["pr-welcome"],
    ["listing report"],
    ["from-app"],
  ];
  const AUTHORS = [
    { author: "reporter-9" },
    { author: "maintainer-1", association: "OWNER" },
    { author: "github-actions[bot]", type: "Bot" },
  ];

  it("holds for every history, label, author, window and GitHub setting", () => {
    let cases = 0;
    let unread = 0;
    let asked = 0;
    for (const history of histories)
      for (const labels of LABELS)
        for (const who of AUTHORS)
          for (const since of [null, iso(15)])
            for (const sends of [true, false])
              for (const news of [[], [{ number: 9, at: iso(25) }]]) {
                const open = [item(9, iso(0), { ...who, labels, comments: history.length })];
                const known = history.map((kind, i) => {
                  const at = iso(10 * (i + 1));
                  if (kind === "reporter") return comment(9, at, "reporter-9");
                  if (kind === "crew") return crew(9, at);
                  const bot = comment(9, at, "github-actions[bot]", "NONE", "Bot");
                  return { ...bot, id: i + 1, ...(kind === "reply" ? { crewReply: true } : {}) };
                }) as SavedComment[];
                const comments = known.filter((c) => since === null || c.created_at >= since);
                const ask = new Set(
                  botCommentsToRead({ open, comments, permissions: PERMISSIONS }),
                );
                const listed = (seen: SavedComment[]) =>
                  owedItems({
                    since,
                    open,
                    comments: seen,
                    permissions: PERMISSIONS,
                    local: { now: NOW, sends, news },
                  });
                const partly = comments.map(({ crewReply, ...c }) =>
                  crewReply && ask.has(c.id!) ? { ...c, crewReply } : c,
                );
                expect(
                  listed(partly),
                  JSON.stringify({ history, labels, who, since, sends, news }),
                ).toEqual(listed(comments));
                asked += ask.size;
                unread += comments.filter((c) => c.id && !ask.has(c.id)).length;
                cases++;
              }
    expect(cases).toBe(histories.length * LABELS.length * AUTHORS.length * 8);
    expect(Math.min(asked, unread)).toBeGreaterThan(1000);
  });
});

describe("owed-items.mjs reads, bounded: following it saves every page the round needs", () => {
  // Rule, from docs/outside-intake.md, "The list": running each read `reads` prints, and `reads`
  // again until it prints none, always ends with every page saved of the open items, the comments
  // since the previous round (on the day's first round, since the oldest open item was filed), the
  // open pull requests and the pushes since the previous round (else the hour a day before), and the
  // permission of each login whose author association could hold write access, on a saved item or
  // comment; `batches` refuses while `reads` still names one. Pages hold 3 items here so every
  // count from 0 to 7 crosses one or two page ends.
  const PAGE = 3;
  const MAX = 7;
  const NOW = Date.parse("2026-12-05T12:30:00Z");
  const REPO_PATH = "/repos/example-org/infinitary";
  const hours = (h: number) =>
    new Date(Date.parse("2026-12-01T00:00:00Z") + h * 3_600_000)
      .toISOString()
      .replace(".000Z", "Z");

  /** GitHub as the reads page it: each list by `per_page` and `page`, filtered by `since` and `created`. */
  function serve(
    github: Required<Pick<Saved, "open" | "closed" | "comments" | "pulls" | "pushes">>,
    path: string,
  ) {
    const [route, query = ""] = path.slice(REPO_PATH.length).split("?");
    const params = new URLSearchParams(query);
    const per = Number(params.get("per_page"));
    const page = Number(params.get("page") ?? 1);
    const slice = <T>(list: T[]) => list.slice((page - 1) * per, page * per);
    if (route === "/issues" && params.get("state") === "open") return slice(github.open);
    if (route === "/issues") return slice(github.closed);
    if (route === "/issues/comments")
      return slice(github.comments.filter((c) => c.created_at >= (params.get("since") ?? "")));
    if (route === "/pulls") return slice(github.pulls);
    const from = (params.get("created") ?? "").replace(/^>=/, "");
    return slice(github.pushes.filter((run) => run.created_at >= from));
  }

  it(`holds for every count from 0 to ${MAX} of open items, comments, pull requests and pushes, on either kind of round`, () => {
    let cases = 0;
    for (const since of [null, "2026-12-01T12:00:00Z"])
      for (let openCount = 0; openCount <= MAX; openCount++)
        for (let commentCount = 0; commentCount <= MAX; commentCount++)
          for (let pullCount = 0; pullCount <= MAX; pullCount++)
            for (let pushCount = 0; pushCount <= MAX; pushCount++) {
              // Open items filed from day 1, hours apart, the second by a member who may write; one
              // closed item filed on day 0.
              const open = Array.from({ length: openCount }, (_, i) =>
                item(
                  10 + i,
                  hours(i * 5),
                  i === 1 ? { author: "member-2", association: "MEMBER" } : {},
                ),
              );
              const closed = [item(1, hours(-24), { closed: hours(-2) })];
              // Comments alternate crew and reporter: the first on the closed item before any open
              // item was filed, the rest on the open items, each after its item's filing, so some
              // fall between the oldest and the newest filing; oldest first, as GitHub lists them.
              const comments = Array.from({ length: commentCount }, (_, i) => {
                const on = i === 0 || openCount === 0 ? 1 : 10 + (i % openCount);
                const time = on === 1 ? hours(i - 1) : hours(5 * (i % openCount) + 1 + i);
                return i % 2 === 0
                  ? crew(on, time)
                  : comment(on, time, `reporter-${i}`, i === 1 ? "CONTRIBUTOR" : "NONE");
              }).sort((a, b) => a.created_at.localeCompare(b.created_at));
              const pulls = Array.from({ length: pullCount }, (_, i) => ({
                number: 100 + i,
                head: { sha: String(i).padStart(40, "0") },
              }));
              // Two pushes before either window, one after the previous round but before the hour a
              // day before NOW (2026-12-04T12:00:00Z), and the rest inside both.
              const pushes = [
                ...Array.from({ length: 2 }, (_, i) => ({
                  head_sha: "f".repeat(40),
                  created_at: hours(-48 - i),
                })),
                { head_sha: "e".repeat(40), created_at: hours(60) },
                ...Array.from({ length: pushCount }, (_, i) => ({
                  head_sha: String(i).padStart(40, "0"),
                  created_at: hours(108 + i),
                })),
              ];
              const github = { open, closed, comments, pulls, pushes };

              const saved: Required<Saved> = {
                open: [],
                closed: [],
                comments: [],
                pulls: [],
                pushes: [],
                permissions: {},
                pages: {},
                handoff: {},
                turns: {},
              };
              let rounds = 0;
              for (;;) {
                const reads = readsToSave(saved, {
                  repo: "example-org/infinitary",
                  since,
                  now: NOW,
                  pageSize: PAGE,
                });
                if (reads.length === 0) break;
                rounds++;
                expect(rounds, `case ${cases}: still reading`).toBeLessThanOrEqual(
                  Math.ceil((MAX + 1) / PAGE) + 3,
                );
                for (const read of reads) {
                  if (!("path" in read)) throw new Error(`${read.file} is no GitHub read`);
                  const login = read.path.match(/\/collaborators\/([^/]+)\/permission$/)?.[1];
                  if (login) {
                    saved.permissions[login] = "admin";
                    saved.pages[read.file] = 1;
                    continue;
                  }
                  const list = serve(github, read.path) as never[];
                  const kind = read.file.replace(/-\d+$/, "") as
                    | "open"
                    | "closed"
                    | "comments"
                    | "pulls"
                    | "pushes";
                  (saved[kind] as never[]).push(...list);
                  saved.pages[read.file] = list.length;
                }
              }

              // What the rule's words say each list must hold, worked out from the generated data.
              const commentsFrom = since ?? open[0]?.created_at ?? "2026-12-04T12:00:00Z";
              const pushesFrom = since ?? "2026-12-04T12:00:00Z";
              const label = `case ${cases}: ${JSON.stringify({ since, openCount, commentCount, pullCount, pushCount })}`;
              expect(
                saved.open.map((i) => i.number),
                label,
              ).toEqual(open.map((i) => i.number));
              expect(
                saved.closed.map((i) => i.number),
                label,
              ).toEqual([1]);
              expect(saved.comments, label).toEqual(
                comments.filter((c) => c.created_at >= commentsFrom),
              );
              expect(saved.pulls, label).toEqual(pulls);
              expect(saved.pushes, label).toEqual(
                pushes.filter((run) => run.created_at >= pushesFrom),
              );
              const writers = [
                ...new Set(
                  [...open, ...closed, ...comments.filter((c) => c.created_at >= commentsFrom)]
                    .filter((t) =>
                      ["OWNER", "MEMBER", "COLLABORATOR", "CONTRIBUTOR"].includes(
                        String(t.author_association),
                      ),
                    )
                    .map((t) => String(t.user?.login)),
                ),
              ].sort();
              expect(Object.keys(saved.permissions).sort(), label).toEqual(writers);
              cases++;
            }
    expect(cases).toBe(2 * (MAX + 1) ** 4);
  });
});

// The intake prompts are short pointers whose one home is rule-text.mjs, which prints the text to
// save with a closing `Rule text <hash>` line, and the page quotes them from the script, never a
// hand copy (INF-9438's approved plan, part prompt-pointer).
describe("rule-text.mjs, the intake prompts' one home", () => {
  const RULE_LINE = /^Rule text ([0-9a-f]{12})$/;
  const printed = (rule: string) =>
    execFileSync(process.execPath, [RULE_CLI, "--rule", rule], { encoding: "utf8" })
      .trimEnd()
      .split("\n");

  it("prints each prompt ending with the hash of every line above it, as the page quotes it", () => {
    const page = readFileSync(PAGE, "utf8");
    for (const [rule, first] of [
      ["round", "Outside intake round."],
      ["thank-yous", "Outside intake thank-yous."],
    ] as const) {
      const lines = printed(rule);
      expect(lines[0]).toBe(first);
      const hash = lines.at(-1)?.match(RULE_LINE)?.[1];
      expect(hash, rule).toBe(
        createHash("sha256").update(lines.slice(0, -1).join("\n")).digest("hex").slice(0, 12),
      );
      expect(page, rule).toContain(lines.map((line) => `> ${line}`).join("\n"));
    }
    expect(extractRulePrompt(loadIntakePage())).toBe(printed("round").join("\n"));
  });

  it("fails a page whose quote was edited by hand until --write-page quotes the script again", () => {
    const dir = mkdtempSync(join(tmpdir(), "rule-text-"));
    dirs.push(dir);
    const page = readFileSync(PAGE, "utf8");
    const edited = join(dir, "page.md");
    const handEdit = page.replace("\n> - Drop: from ", "\n> - Drop: also from ");
    expect(handEdit).not.toBe(page);
    writeFileSync(edited, handEdit);
    const stale = spawnSync(process.execPath, [RULE_CLI, "--check", "--page", edited], {
      encoding: "utf8",
    });
    expect(stale.status).toBe(1);
    expect(stale.stdout).toContain("Page mismatch");
    execFileSync(process.execPath, [RULE_CLI, "--write-page", "--page", edited]);
    expect(readFileSync(edited, "utf8")).toBe(page);
  });

  it("answers whether a saved prompt's Rule text line is main's, for each rule", () => {
    for (const rule of ["round", "thank-yous"]) {
      const hash = printed(rule).at(-1)?.match(RULE_LINE)?.[1] ?? "";
      const stale = spawnSync(
        process.execPath,
        [RULE_CLI, "--rule", rule, "--check", "--saved", "Rule text 0123456789ab"],
        {
          encoding: "utf8",
        },
      );
      expect(stale.status, rule).toBe(1);
      expect(stale.stdout).toContain(`main's is ${hash}`);
      // A task's goal ends with the whole "Saved rule:" line, which the page has its crewmate pass.
      for (const saved of [`Rule text ${hash}`, `Saved rule: Rule text ${hash}`]) {
        const same = spawnSync(
          process.execPath,
          [RULE_CLI, "--rule", rule, "--check", "--saved", saved],
          { encoding: "utf8" },
        );
        expect(same.status, `${rule}: ${saved}`).toBe(0);
      }
    }
  });

  // INF-18781: the list step reports a direction the brief carries that the page does not hold.
  it("fails a brief whose intake direction the page lacks or holds at an older revision", () => {
    const check = (directions: string) =>
      spawnSync(process.execPath, [RULE_CLI, "--check", "--directions", directions], {
        encoding: "utf8",
      });
    expect(check("d:d-iv2d2b 4, d:d-m261wr 4").status).toBe(0);
    expect(check("none").status).toBe(0);
    // The page has the list step pass the brief's whole line.
    expect(check("Intake directions: d:d-iv2d2b 4, d:d-m261wr 4").status).toBe(0);
    expect(check("Intake directions: none").status).toBe(0);
    const behind = check("d:d-iv2d2b 5, d:d-m261wr 5, d:d-zz9999 1");
    expect(behind.status).toBe(1);
    expect(behind.stdout.trim().split("\n")).toEqual([
      "Direction mismatch: d:d-iv2d2b is at revision 5, and the page holds 4.",
      "Direction mismatch: d:d-m261wr is at revision 5, and the page holds 4.",
      "Direction mismatch: the page does not list d:d-zz9999 (revision 1).",
    ]);
    const unread = check("d:d-m261wr revision 4");
    expect(unread.status).toBe(1);
    expect(unread.stdout).toContain("cannot read");
  });

  // INF-18781: the list step reports each direction the brief carries that the page lacks or holds older.
  it("reports each lacked or older direction for every page and brief of three directions", () => {
    const ids = ["d:d-aa", "d:d-bb", "d:d-cc"];
    const every = (choices: number[]) =>
      ids.reduce<number[][]>((all) => all.flatMap((row) => choices.map((c) => [...row, c])), [[]]);
    // 0 is absent; the brief carries one revision past any the page holds.
    for (const held of every([0, 1, 2]))
      for (const carried of every([0, 1, 2, 3])) {
        const page = ids
          .map((id, i) => (held[i] ? `| \`${id}\` | ${held[i]} | A section |` : ""))
          .join("\n");
        const brief =
          ids.flatMap((id, i) => (carried[i] ? [`${id} ${carried[i]}`] : [])).join(", ") || "none";
        const named = directionMismatches(page, brief).map((line) => line.match(/d:d-[a-z]+/)![0]);
        expect(named, `${page}\n${brief}`).toEqual(ids.filter((_, i) => carried[i]! > held[i]!));
      }
  });
});
