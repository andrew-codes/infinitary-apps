import type { BatchChange } from "@shared/batches";
import { afterAll, describe, expect, it, vi } from "vitest";
import { AT, type Host, host, PARSER, run, write } from "../../../tests/helpers/combineHost";
import { cleanupsSettled } from "../workspace/git";
import { type CombineInput, combine, missingCredit, pushBatch } from "./combine";

// This file chains real git and is not about the utility-QoS clamp, so what
// the product spawns runs at this run's own priority (tests/helpers/unclampedQos.ts).
vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

// Integration budget (docs/test-cohorts.md): real git against a bare host, as combine.test.ts.
vi.setConfig({ testTimeout: 10_000 });

// A fetch the combine makes leaves git's cleanup of the project running after
// its test returns; the file's end removes the folders, so it waits for that
// cleanup first, or the cleanup's warning lands after the test worker closed.
afterAll(cleanupsSettled);

// Intent: INF-7343's approved plan, part 1 and part 3, both ticked for Careful review by the
// captain: the batch's commit names the change's first author with a Co-authored-by line for
// every other author of its own commits, and after the merge the app checks the landed commit
// still names them.

const ALICE = { name: "Alice Moreno", email: "alice@meter.dev" };
const BOB = { name: "Bob Okafor", email: "bob@meter.dev" };
const CAROL = { name: "Carol Nguyen", email: "carol@lab.io" };
const DAN = { name: "Dan Weiss", email: "dan@meter.dev" };
const EVE = { name: "Eve Laurent", email: "eve@meter.dev" };

type Person = { name: string; email: string };

/** One commit in the working copy under `person`, writing `files`. */
function commitAs(at: Host, person: Person, message: string, files: Record<string, string>) {
  for (const [path, text] of Object.entries(files)) write(at.work, path, text);
  run(at.work, "add", "-A");
  run(
    at.work,
    "-c",
    `user.name=${person.name}`,
    "-c",
    `user.email=${person.email}`,
    "commit",
    "--allow-empty",
    "-m",
    message,
  );
}

/** Push the working copy's branch and answer it as an approved change. */
function approved(at: Host, taskId: string, fields: Partial<BatchChange> = {}): BatchChange {
  const branch = `fm/${taskId}`;
  run(at.work, "push", "--quiet", "--force", "origin", `HEAD:refs/heads/${branch}`);
  return {
    taskId,
    branch,
    head: run(at.work, "rev-parse", "HEAD"),
    title: PARSER.title,
    body: PARSER.body,
    at: 1_000,
    ...fields,
  };
}

/** The author and the trailers git parses from a commit's words. */
function written(at: Host, commit: string) {
  const message = run(at.home, "log", "-1", "--format=%B", commit);
  return {
    author: run(at.home, "log", "-1", "--format=%an <%ae>", commit),
    message,
    trailers: run(at.home, "log", "-1", "--format=%(trailers:only,unfold)", commit),
  };
}

describe("the credit on a batch's commit", () => {
  it("names the first author and credits everyone else who wrote the change's own commits", async () => {
    const at = host();
    run(at.work, "checkout", "--quiet", "-B", "fm/task-parser", "origin/main");
    commitAs(at, ALICE, "fix(parser): read the zone", { "src/parser.ts": "// zone\n" });
    commitAs(
      at,
      BOB,
      `fix(parser): keep the offset\n\nCo-authored-by: ${CAROL.name} <${CAROL.email}>\nCo-authored-by: Test Crew <crew@example.com>\nCo-authored-by: Claude <noreply@anthropic.com>`,
      { "src/offset.ts": "// offset\n" },
    );
    // The captain's answer to the review: a batch's commit credits people, never a model or a bot.
    commitAs(
      at,
      { name: "dependabot[bot]", email: "49699333+dependabot[bot]@users.noreply.github.com" },
      "chore(deps): bump the parser's date library",
      { "src/deps.ts": "// deps\n" },
    );
    // A crew commit under the app's own name, and the default branch merged in by a person.
    commitAs(at, { name: "Infinitary", email: "infinitary@localhost" }, "chore: crew note", {
      "src/note.ts": "// note\n",
    });
    run(at.work, "checkout", "--quiet", "main");
    commitAs(at, DAN, "docs: a line on main", { "README.md": "meter\n" });
    run(at.work, "push", "--quiet", "origin", "HEAD:refs/heads/main");
    run(at.work, "checkout", "--quiet", "fm/task-parser");
    run(
      at.work,
      "-c",
      `user.name=${EVE.name}`,
      "-c",
      `user.email=${EVE.email}`,
      "merge",
      "--quiet",
      "--no-edit",
      "main",
    );
    commitAs(at, BOB, "fix(parser): one more case", { "src/parser.ts": "// zone, twice\n" });
    const parser = approved(at, "task-parser");

    const result = await combine({
      repoDir: at.home,
      defaultBranch: "main",
      changes: [parser],
      at: AT,
    });

    const member = result.members[0];
    expect(member?.credit).toEqual({ author: ALICE, coAuthors: [BOB, CAROL] });
    const commit = written(at, result.head);
    expect(commit.author).toBe("Alice Moreno <alice@meter.dev>");
    // The credit is the last paragraph, after the breaking-change footer, so git reads it.
    expect(commit.message).toBe(
      [
        PARSER.title,
        "",
        "- Dates with a time zone are read as written.",
        "",
        "BREAKING CHANGE: a date without a zone is read as UTC.",
        "",
        "Co-authored-by: Bob Okafor <bob@meter.dev>",
        "Co-authored-by: Carol Nguyen <carol@lab.io>",
      ].join("\n"),
    );
    expect(commit.trailers).toBe(
      "Co-authored-by: Bob Okafor <bob@meter.dev>\nCo-authored-by: Carol Nguyen <carol@lab.io>",
    );
  });

  it("keeps the head's author and credits nobody when no commit has anyone to credit", async () => {
    const at = host();
    run(at.work, "checkout", "--quiet", "-B", "fm/task-parser", "origin/main");
    commitAs(at, { name: "Infinitary", email: "infinitary@localhost" }, "fix: crew", {
      "src/parser.ts": "// crew\n",
    });
    commitAs(at, { name: "Sam", email: "sam@Studio-iMac.local" }, "fix: guessed", {
      "src/parser.ts": "// guessed\n",
    });
    const parser = approved(at, "task-parser", { body: "- Dates read." });

    const result = await combine({
      repoDir: at.home,
      defaultBranch: "main",
      changes: [parser],
      at: AT,
    });

    expect(result.members[0]?.credit).toBeUndefined();
    const commit = written(at, result.head);
    expect(commit.author).toBe("Sam <sam@Studio-iMac.local>");
    expect(commit.message).toBe(`${PARSER.title}\n\n- Dates read.`);
  });

  // The independent review's finding: a name that starts with a dash once read as an option to
  // git and stopped every batch of the project from forming.
  it("credits a person whose name starts with a dash", async () => {
    const at = host();
    run(at.work, "checkout", "--quiet", "-B", "fm/task-parser", "origin/main");
    commitAs(at, BOB, "fix(parser): zone\n\nCo-authored-by: -x <x@meter.dev>", {
      "src/parser.ts": "// zone\n",
    });
    const parser = approved(at, "task-parser");

    const result = await combine({
      repoDir: at.home,
      defaultBranch: "main",
      changes: [parser],
      at: AT,
    });

    expect(result.members[0]?.credit).toEqual({
      author: BOB,
      coAuthors: [{ name: "-x", email: "x@meter.dev" }],
    });
  });

  it("credits only a change's own commits, never those of the change it builds on or ones already on the default branch", async () => {
    const at = host();
    run(at.work, "checkout", "--quiet", "-B", "fm/task-export", "origin/main");
    commitAs(at, DAN, "feat(export): rows", { "src/export.ts": "// rows\n" });
    const exported = approved(at, "task-export", { title: "feat(export): add a CSV export" });
    commitAs(at, BOB, "feat(export): header", { "src/header.ts": "// header\n" });
    const header = approved(at, "task-header", {
      title: "feat(export): name the columns",
      after: "task-export",
      base: exported.branch,
      at: 2_000,
    });
    // A third change stacked on the export's branch, with a commit someone already put on main.
    run(at.work, "checkout", "--quiet", "-B", "fm/task-totals", exported.head);
    commitAs(at, CAROL, "fix(report): a typo", {
      "src/report.ts": "export const rows = ['date'];\n",
    });
    const typo = run(at.work, "rev-parse", "HEAD");
    commitAs(at, EVE, "feat(report): totals", { "src/totals.ts": "// totals\n" });
    const totals = approved(at, "task-totals", {
      title: "feat(report): add totals",
      base: exported.branch,
      at: 3_000,
    });
    run(at.work, "checkout", "--quiet", "main");
    run(
      at.work,
      "-c",
      `user.name=${CAROL.name}`,
      "-c",
      `user.email=${CAROL.email}`,
      "cherry-pick",
      typo,
    );
    run(at.work, "push", "--quiet", "origin", "HEAD:refs/heads/main");

    const result = await combine({
      repoDir: at.home,
      defaultBranch: "main",
      changes: [exported, header, totals],
      at: AT,
    });

    expect(result.leftOut).toEqual([]);
    expect(result.members.map((member) => [member.taskId, member.credit])).toEqual([
      ["task-export", { author: DAN, coAuthors: [] }],
      ["task-header", { author: BOB, coAuthors: [] }],
      ["task-totals", { author: EVE, coAuthors: [] }],
    ]);
    const [, second, third] = result.members.map((member) => member.commit) as string[];
    expect(written(at, second as string).author).toBe("Bob Okafor <bob@meter.dev>");
    expect(written(at, third as string).trailers).toBe("");
  });

  it("credits a change rebuilt on an open batch, or a held batch's fix, with only its own commits, never the batch's", async () => {
    const at = host();
    const BATCH = "infinitary-batch/7c3d";
    run(at.work, "checkout", "--quiet", "-B", "fm/task-column", "origin/main");
    commitAs(at, ALICE, "feat(report): a zone column", { "src/zone.ts": "// zone\n" });
    const column = approved(at, "task-column", { title: "feat(report): add a zone column" });
    run(at.work, "checkout", "--quiet", "-B", "fm/task-page", "origin/main");
    commitAs(at, CAROL, "docs(report): the column page", { "docs/report.md": "| zone |\n" });
    const page = approved(at, "task-page", {
      title: "docs(report): add the column page",
      at: 2_000,
    });
    const first = await combine({
      repoDir: at.home,
      defaultBranch: "main",
      changes: [column, page],
      at: AT,
    });
    await pushBatch({ repoDir: at.home, branch: BATCH, head: first.head, expected: null });
    run(at.work, "fetch", "--quiet", "origin");
    // The batch's own commits, written under Alice's and Carol's names, sit under both branches.
    run(at.work, "checkout", "--quiet", "-B", "fm/task-count", `origin/${BATCH}`);
    commitAs(at, BOB, "feat(report): a count row", { "src/count.ts": "// count\n" });
    const onBatch = {
      head: first.head,
      members: [
        { taskId: column.taskId, head: column.head },
        { taskId: page.taskId, head: page.head },
      ],
    };
    const rebuilt = approved(at, "task-count", {
      title: "feat(report): add a count row",
      at: 3_000,
      onBatch,
    });
    run(at.work, "checkout", "--quiet", "-B", "fm/task-fix", `origin/${BATCH}`);
    commitAs(at, DAN, "fix(report): name the zone", { "src/zone-name.ts": "// name\n" });
    const fix = approved(at, "task-fix", {
      title: "fix(report): name the zone column",
      at: 4_000,
    });

    const result = await combine({
      repoDir: at.home,
      defaultBranch: "main",
      changes: [column, page, rebuilt, fix],
      fixTasks: new Set(["task-fix"]),
      at: AT + 60_000,
      held: [first.head],
      versions: [onBatch],
    });

    expect(result.leftOut).toEqual([]);
    expect(result.members.map((member) => [member.taskId, member.credit])).toEqual([
      ["task-column", { author: ALICE, coAuthors: [] }],
      ["task-page", { author: CAROL, coAuthors: [] }],
      ["task-count", { author: BOB, coAuthors: [] }],
      ["task-fix", { author: DAN, coAuthors: [] }],
    ]);
  });

  // Intent: a bug being fixed: a change approved again on the batch version that carried its
  // earlier version goes with that version's files, so the people who wrote them are credited
  // too, though their commits are under the batch version (docs/forge.md, "Credit on a batch's
  // commit").
  it("credits a change approved again on the batch version that carried it with its earlier version's people, never another change's", async () => {
    const at = host();
    const BATCH = "infinitary-batch/5b1e";
    run(at.work, "checkout", "--quiet", "-B", "fm/task-column", "origin/main");
    commitAs(at, ALICE, "feat(report): a zone column", { "src/zone.ts": "// zone\n" });
    const column = approved(at, "task-column", { title: "feat(report): add a zone column" });
    run(at.work, "checkout", "--quiet", "-B", "fm/task-count", "origin/main");
    commitAs(at, BOB, "feat(report): a count row", { "src/count.ts": "// count\n" });
    commitAs(at, CAROL, "test(report): count rows", { "src/count.test.ts": "// counted\n" });
    const count = approved(at, "task-count", { title: "feat(report): add a count row", at: 2_000 });
    const first = await combine({
      repoDir: at.home,
      defaultBranch: "main",
      changes: [column, count],
      at: AT,
    });
    await pushBatch({ repoDir: at.home, branch: BATCH, head: first.head, expected: null });
    run(at.work, "fetch", "--quiet", "origin");
    run(at.work, "checkout", "--quiet", "-B", "fm/task-count", `origin/${BATCH}`);
    commitAs(at, DAN, "fix(report): count blank rows", { "src/blank.ts": "// blank\n" });
    const members = [column, count].map(({ taskId, head }) => ({ taskId, head }));
    const again = approved(at, "task-count", { title: "feat(report): add a count row", at: 3_000 });

    const credited = async (change: BatchChange, input: Partial<CombineInput>) => {
      const result = await combine({
        repoDir: at.home,
        defaultBranch: "main",
        changes: [column, change],
        at: AT + 60_000,
        ...input,
      });
      return result.members.map((member) => [member.taskId, member.credit]);
    };
    const people = [
      ["task-column", { author: ALICE, coAuthors: [] }],
      ["task-count", { author: BOB, coAuthors: [CAROL, DAN] }],
    ];
    expect(await credited({ ...again, onBatch: { head: first.head, members } }, {})).toEqual(
      people,
    );
    expect(
      await credited(again, {
        fixTasks: new Set(["task-count"]),
        held: [first.head],
        versions: [{ head: first.head, members }],
      }),
    ).toEqual(people);
  });

  it("names people as the default branch's .mailmap does, never the one checked out at home", async () => {
    const at = host();
    write(at.work, ".mailmap", "Alice Moreno <alice@meter.dev> <a.moreno@old-mail.net>\n");
    run(at.work, "add", ".mailmap");
    run(at.work, "commit", "--quiet", "-m", "chore: map old addresses");
    run(at.work, "push", "--quiet", "origin", "HEAD:refs/heads/main");
    run(at.work, "checkout", "--quiet", "-B", "fm/task-parser", "main");
    commitAs(at, BOB, `fix(parser): zone\n\nCo-authored-by: A <a.moreno@old-mail.net>`, {
      "src/parser.ts": "// zone\n",
    });
    commitAs(at, { name: "A. Moreno", email: "a.moreno@old-mail.net" }, "fix(parser): offset", {
      "src/parser.ts": "// offset\n",
    });
    const parser = approved(at, "task-parser");
    // The folder at home has its own .mailmap checked out, saying something else.
    write(at.home, ".mailmap", "Someone Else <else@meter.dev> <bob@meter.dev>\n");

    const result = await combine({
      repoDir: at.home,
      defaultBranch: "main",
      changes: [parser],
      at: AT,
    });

    expect(result.members[0]?.credit).toEqual({ author: BOB, coAuthors: [ALICE] });
  });
});

describe("the credit check after a batch merged", () => {
  it("finds nobody missing where the landed commit kept the credit, and names who a squash lost", async () => {
    const at = host();
    run(at.work, "checkout", "--quiet", "-B", "fm/task-parser", "origin/main");
    commitAs(at, ALICE, "fix(parser): zone", { "src/parser.ts": "// zone\n" });
    commitAs(at, BOB, "fix(parser): offset", { "src/offset.ts": "// offset\n" });
    const parser = approved(at, "task-parser");
    const result = await combine({
      repoDir: at.home,
      defaultBranch: "main",
      changes: [parser],
      at: AT,
    });
    const member = result.members[0];
    if (!member) throw new Error("the change did not combine");
    // The batch's commit lands as written; another lands as a host's squash under its own words.
    run(at.home, "push", "--quiet", "origin", `${result.head}:refs/heads/main`);
    run(at.work, "fetch", "--quiet", "origin");
    run(at.work, "checkout", "--quiet", "-B", "squashed", "origin/main");
    commitAs(at, { name: "Bob Okafor", email: "41@users.noreply.github.com" }, PARSER.title, {
      "src/squash.ts": "// squash\n",
    });
    run(at.work, "push", "--quiet", "origin", "HEAD:refs/heads/main");
    const squash = run(at.work, "rev-parse", "HEAD");

    const lost = await missingCredit({
      repoDir: at.home,
      defaultBranch: "main",
      members: [
        { ...member, taskId: "kept" },
        { ...member, taskId: "squashed" },
      ],
      landed: new Map([
        ["kept", result.head],
        ["squashed", squash],
      ]),
    });

    // The squash was fetched to be read; the kept commit names both people.
    expect([...lost]).toEqual([["squashed", [ALICE, BOB]]]);
  });

  // The independent review's finding: a host's merge queue that squashes the batch under words
  // of its own leaves no member's commit to find, so the check reads the commit the merge wrote.
  it("reads a merge queue's squash against every member, and a merge commit or a rebase's last commit against none", async () => {
    const at = host();
    run(at.work, "checkout", "--quiet", "-B", "fm/task-parser", "origin/main");
    commitAs(at, ALICE, "fix(parser): zone", { "src/parser.ts": "// zone\n" });
    commitAs(at, BOB, "fix(parser): offset", { "src/offset.ts": "// offset\n" });
    const parser = approved(at, "task-parser");
    const result = await combine({
      repoDir: at.home,
      defaultBranch: "main",
      changes: [parser],
      at: AT,
    });
    const member = result.members[0];
    if (!member) throw new Error("the change did not combine");
    run(at.work, "checkout", "--quiet", "-B", "queued", "origin/main");
    commitAs(
      at,
      { name: "Bob Okafor", email: "41@users.noreply.github.com" },
      `${PARSER.title} (#7)`,
      {
        "src/squash.ts": "// squash\n",
      },
    );
    const squash = run(at.work, "rev-parse", "HEAD");
    run(
      at.work,
      "-c",
      "user.name=Bob Okafor",
      "-c",
      "user.email=41@users.noreply.github.com",
      "merge",
      "--quiet",
      "--no-ff",
      "-m",
      "Merge the batch",
      "fm/task-parser",
    );
    const mergeCommit = run(at.work, "rev-parse", "HEAD");
    run(at.work, "push", "--quiet", "origin", "HEAD:refs/heads/main");
    // A rebase merge's last commit, which the merged commits' reading could not match.
    run(at.work, "checkout", "--quiet", "-B", "rebased", "origin/main");
    commitAs(at, { name: "Bob Okafor", email: "41@users.noreply.github.com" }, PARSER.title, {
      "src/rebased.ts": "// rebased\n",
    });
    const rebasedLast = run(at.work, "rev-parse", "HEAD");
    run(at.work, "push", "--quiet", "origin", "HEAD:refs/heads/rebased");
    run(at.home, "fetch", "--quiet", "origin", "rebased");
    const nothingFound = new Map([[member.taskId, undefined]]);

    const squashed = await missingCredit({
      repoDir: at.home,
      defaultBranch: "main",
      members: [member],
      landed: nothingFound,
      merged: squash,
    });
    const merged = await missingCredit({
      repoDir: at.home,
      defaultBranch: "main",
      members: [member],
      landed: nothingFound,
      merged: mergeCommit,
    });

    const rebased = await missingCredit({
      repoDir: at.home,
      defaultBranch: "main",
      members: [member],
      landed: nothingFound,
      merged: rebasedLast,
    });

    expect([...squashed]).toEqual([["task-parser", [ALICE, BOB]]]);
    expect(merged.size).toBe(0);
    expect(rebased.size).toBe(0);
  });

  it("guesses nothing for a landed commit it cannot read", async () => {
    const at = host();
    const lost = await missingCredit({
      repoDir: at.home,
      defaultBranch: "main",
      members: [
        {
          taskId: "task-parser",
          branch: "fm/task-parser",
          head: "5f0c2a9e41b7d3c8a6e2f9b0d4c1a7e3b8f6d2c0",
          title: PARSER.title,
          body: PARSER.body,
          at: 1_000,
          commit: "9e2a56ce9d446ed8a962b76b4d19c0a2b6b70050",
          credit: { author: ALICE, coAuthors: [BOB] },
        },
      ],
      landed: new Map([["task-parser", "0123456789abcdef0123456789abcdef01234567"]]),
    });
    expect(lost.size).toBe(0);
  });
});
