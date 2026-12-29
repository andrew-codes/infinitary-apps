import { execFileSync } from "node:child_process";
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { presentationCommitMessage } from "../../src/core/forge";
import { openDatabase } from "../../src/core/storage/db";
import { TaskStore } from "../../src/core/storage/taskRecords";
import { MERGE_NOT_NOW_WORDS, MERGE_WORDS } from "../../src/shared/vocabulary";
import { scratchDir } from "../helpers/scratchDirs";
import { hostRepo, seedGitHubSignIn, startGitHubStub } from "./githubStub";
import { launchApp } from "./launch";
import { SPAWN_PROMPT_MARKER } from "./mockProvider";
import { regionShot } from "./pictures";
import { seedHostedOrigins, seedProject } from "./projectSeed";
import { promptInput } from "./prompt";
import { readSavedData } from "./savedData";
import { MOCK_GITHUB_STORY } from "./scenarios/changeStory";
import {
  CONTINUED_MERGE_MARKER,
  CONTINUED_MERGE_TITLE,
  CONTINUED_PULL,
  continuedMerge,
} from "./scenarios/continuedMerge";
import {
  CONTRIBUTOR_STORY_MARKER,
  CONTRIBUTOR_STORY_TITLE,
  contributorStory,
} from "./scenarios/contributorStory";
import { contributorUpdate } from "./scenarios/contributorUpdate";
import {
  OWN_STORY_TITLE,
  STORIED_BRANCH,
  STORIED_CARD_TITLE,
  STORIED_CHANGES_MARKER,
  STORIED_STORY,
  STORIED_STORY_TITLE,
  storiedChanges,
} from "./scenarios/storiedChanges";
import { crewCardReady, shownCard } from "./stack";
import { pressKey } from "./windowKeys";

/**
 * INF-1246: the task follows another task's PR and a single keyboard merge
 * survives a conflict. Real git supplies the original and unchanged repair;
 * a disposable GitHub serves checks and the accepted merge receipt.
 * Completion is one squash at the repaired commit and a still-open task.
 * Requires desktop Electron and local git; no real sign-in or shared PR.
 */
test("a continued pull request shows its checks and merges an unchanged conflict repair on the original click", async () => {
  const userDataDir = scratchDir("infinitary-continued-merge-");
  const repoDir = join(userDataDir, "shipyard");
  const git = (...args: string[]) => execFileSync("git", args, { stdio: "pipe" }).toString().trim();
  git("init", "--initial-branch=main", repoDir);
  const run = (...args: string[]) => git("-C", repoDir, ...args);
  run("config", "user.name", "Test");
  run("config", "user.email", "test@localhost");
  // e2e-fixture: input -- Author the real project files this journey commits, preserves or merges.
  writeFileSync(join(repoDir, "reading.txt"), "The task reads its own branch.\n");
  run("add", ".");
  run("commit", "-m", "chore: initial reading");
  const branch = "fm/task-earlier";
  run("checkout", "-b", branch);
  // e2e-fixture: input -- Author the real project files this journey commits, preserves or merges.
  writeFileSync(join(repoDir, "reading.txt"), "The task reads the selected pull request.\n");
  run("add", ".");
  run("commit", "-m", "fix: read the continued pull request");
  const approved = run("rev-parse", "HEAD");
  run("checkout", "main");
  // e2e-fixture: input -- Author the real project files this journey commits, preserves or merges.
  writeFileSync(join(repoDir, "guide.txt"), "The captain chooses when to merge.\n");
  run("add", ".");
  run("commit", "-m", "docs: describe the merge choice");
  const base = run("rev-parse", "HEAD");
  run("checkout", branch);
  run("rebase", "main");
  const repaired = run("rev-parse", "HEAD");
  run("checkout", "main");
  const github = await startGitHubStub();
  const pull = {
    number: CONTINUED_PULL,
    branch,
    title: "fix: read the continued pull request",
    headSha: approved,
  };
  github.serveNumbered(pull);
  github.setChecks([{ name: "unit-tests", status: "completed", conclusion: "success" }]);
  seedGitHubSignIn(userDataDir);
  const db = openDatabase(userDataDir);
  seedProject(db, {
    id: "repo-shipyard",
    path: repoDir,
    name: "shipyard",
    setupKind: "clone",
    origin: "https://github.com/octo/shipyard.git",
    runsOn: null,
    delivery: "direct-pr",
    rigor: "quick",
  });
  seedHostedOrigins(db, userDataDir);
  db.close();
  const launched = await launchApp({
    withMockProvider: true,
    userDataDir,
    env: github.env,
    scenarios: [
      continuedMerge(
        {
          fromHead: approved,
          toHead: repaired,
          newBase: base,
          impact: "none",
          changedPaths: [],
          evidence: "The same reading change sits on main's separate guide addition.",
          validation: "The selected pull request's checks passed after the unchanged repair.",
        },
        () => github.serveNumbered({ ...pull, headSha: repaired }),
      ),
    ],
  });
  try {
    const { page } = launched;
    const title = `shipyard ${CONTINUED_MERGE_MARKER}`;
    const input = promptInput(page);
    await input.fill(`${SPAWN_PROMPT_MARKER} ${title}`);
    await input.press("Enter");
    await crewCardReady(page, CONTINUED_MERGE_TITLE);
    const card = shownCard(page, CONTINUED_MERGE_TITLE);
    await expect(card).toBeVisible();
    const saved = () =>
      readSavedData(userDataDir, (savedDb) =>
        new TaskStore(savedDb).list().find((task) => task.title === title),
      );
    await expect
      .poll(saved)
      .toMatchObject({ delivery: { prNumber: CONTINUED_PULL, ci: "green", headSha: approved } });
    expect(github.merges()).toEqual([]);
    // INF-2744: a merge that continues the task gets the app's Not now beside
    // it, never Discard, which would drop the task's own working copy.
    await expect(
      card.getByRole("button", { name: MERGE_NOT_NOW_WORDS, exact: true }),
    ).toBeVisible();
    await expect(card.getByRole("button", { name: "Discard", exact: true })).toHaveCount(0);
    await regionShot(card, test.info().outputPath("continued-review.png"));
    github.serveNumbered({ ...pull, mergeableState: "dirty" });
    await pressKey(
      page.getByRole("button", { name: MERGE_WORDS["merge-pr"], exact: true }),
      "Enter",
    );
    // GitHub refused the first merge, so the crewmate's next turn declares its repair before this one.
    await expect
      .poll(() => github.merges(), { timeout: 45_000 })
      .toEqual([
        { number: CONTINUED_PULL, sha: repaired, method: "squash", title: pull.title, message: "" },
      ]);
    // INF-1478: the stand-in records the merge before replying; the app saves
    // the receipt and consumes the approval only after it receives that reply.
    await expect.poll(saved).toMatchObject({
      status: "active",
      delivery: {
        prNumber: CONTINUED_PULL,
        headSha: repaired,
        mergeAuthorization: {
          status: "consumed",
          approvedHead: approved,
          receipt: { head: repaired },
        },
      },
    });
    const task = await saved();
    expect(task?.worktreeDir && existsSync(task.worktreeDir)).toBe(true);
    const proof = {
      checks: task?.delivery?.ci,
      pull: task?.delivery?.prNumber,
      approval: task?.delivery?.mergeAuthorization,
      merges: github.merges(),
      status: task?.status,
    };
    writeFileSync(test.info().outputPath("continued-merge.json"), JSON.stringify(proof, null, 2));
    console.log("Continued pull request proof", JSON.stringify(proof));
  } finally {
    await launched.close();
    await github.close();
  }
});

/**
 * INF-2546 (R2, R9), under the captain's "a new list of every pull request
 * on the task": the task's own pull request and a second one it opens from
 * an existing branch each keep their own saved story, so publishing the
 * second leaves the first's description as it was; and the captain's one
 * click on the second, kept through a conflict and an unchanged repair,
 * republishes its story at the repaired version before the merge. Real git supplies both branches and
 * the repair; a disposable GitHub serves the descriptions, checks and merge.
 * Requires desktop Electron and local git; no real sign-in or shared PR.
 */
test("each pull request keeps its own saved story, and a kept approval republishes the second one's at its unchanged repair before merging it (INF-2546)", async () => {
  // Its two waits of up to a minute, for the card and then the merge, both fit inside this limit.
  test.setTimeout(3 * 60_000);
  const userDataDir = scratchDir("infinitary-storied-changes-");
  const repoDir = join(userDataDir, "shipyard");
  const git = (...args: string[]) => execFileSync("git", args, { stdio: "pipe" }).toString().trim();
  git("init", "--initial-branch=main", repoDir);
  const run = (...args: string[]) => git("-C", repoDir, ...args);
  run("config", "user.name", "Test");
  run("config", "user.email", "test@localhost");
  // e2e-fixture: input -- Author the real project files this journey commits, preserves or merges.
  writeFileSync(join(repoDir, "reading.txt"), "The task reads its own branch.\n");
  run("add", ".");
  run("commit", "-m", "chore: initial reading");
  run("checkout", "-b", STORIED_BRANCH);
  // e2e-fixture: input -- Author the real project files this journey commits, preserves or merges.
  writeFileSync(join(repoDir, "reading.txt"), "The task reads the selected pull request.\n");
  run("add", ".");
  run("commit", "-m", STORIED_STORY_TITLE);
  const approved = run("rev-parse", "HEAD");
  run("checkout", "main");
  // e2e-fixture: input -- Author the real project files this journey commits, preserves or merges.
  writeFileSync(join(repoDir, "guide.txt"), "The captain chooses when to merge.\n");
  run("add", ".");
  run("commit", "-m", "docs: describe the merge choice");
  const base = run("rev-parse", "HEAD");
  // The same change on main's newer version, kept aside until the crewmate
  // moves the branch to it. A cherry-pick leaves the branch where it is,
  // whatever this computer's git does to other branches on a rebase.
  run("checkout", "-b", "repaired", "main");
  run("cherry-pick", approved);
  const repaired = run("rev-parse", "HEAD");
  run("checkout", "main");
  const github = await startGitHubStub();
  // Every branch's version where the project lives is its version here.
  github.headOf((branch) => run("rev-parse", `refs/heads/${branch}`));
  github.setChecks([{ name: "unit-tests", status: "completed", conclusion: "success" }]);
  // GitHub refuses the approved version once main moved: it conflicts.
  github.conflicts((head) => head === approved);
  seedGitHubSignIn(userDataDir);
  const db = openDatabase(userDataDir);
  seedProject(db, {
    id: "repo-shipyard",
    path: repoDir,
    name: "shipyard",
    setupKind: "clone",
    origin: "https://github.com/octo/shipyard.git",
    runsOn: null,
    delivery: "direct-pr",
    rigor: "quick",
  });
  seedHostedOrigins(db, userDataDir);
  db.close();
  const launched = await launchApp({
    withMockProvider: true,
    userDataDir,
    env: github.env,
    scenarios: [
      storiedChanges(() => ({
        fromHead: approved,
        toHead: repaired,
        newBase: base,
        impact: "none",
        changedPaths: [],
        evidence: "The same reading change sits on main's separate guide addition.",
        validation: "The pull request's checks passed after the unchanged repair.",
      })),
    ],
  });
  const descriptionWrites = (number: number) =>
    github.requests().filter((request) => request === `PATCH /repos/octo/shipyard/pulls/${number}`)
      .length;
  try {
    const { page } = launched;
    const title = `shipyard ${STORIED_CHANGES_MARKER}`;
    const input = promptInput(page);
    await input.fill(`${SPAWN_PROMPT_MARKER} ${title}`);
    await input.press("Enter");
    const card = shownCard(page, STORIED_CARD_TITLE);
    await expect(card).toBeVisible({ timeout: 60_000 });
    const saved = () =>
      readSavedData(userDataDir, (savedDb) =>
        new TaskStore(savedDb).list().find((task) => task.title === title),
      );
    // Each change keeps its own story: the second pull request's is the
    // current one, and the task's own stays published on its own number.
    const task = await saved();
    const own = task?.delivery?.presentations?.find((ledger) => ledger.branch === task.branch);
    const ownNumber = own?.published?.number as number;
    expect(own?.revisions.at(-1)?.title).toBe(OWN_STORY_TITLE);
    const second = task?.delivery?.presentation;
    const secondNumber = second?.published?.number as number;
    expect(second).toMatchObject({ branch: STORIED_BRANCH, published: { head: approved } });
    expect(second?.revisions.at(-1)?.title).toBe(STORIED_STORY_TITLE);
    expect([ownNumber, secondNumber].every(Number.isInteger)).toBe(true);
    expect(secondNumber).not.toBe(ownNumber);
    // Each opened with its own story, and neither description was written since.
    expect(descriptionWrites(ownNumber)).toBe(0);
    expect(descriptionWrites(secondNumber)).toBe(0);
    expect(github.merges()).toEqual([]);
    await regionShot(card, test.info().outputPath("storied-review.png"));
    // INF-7476, the user: "My pull requests need to read as plain, clean work". A person
    // writes around the story on GitHub; the republish finds the story with no hidden
    // line, replaces it alone, and the squash keeps the person's footer.
    const above = "Reviewed with the meter team.";
    const footer = "BREAKING CHANGE: the old reading is gone.";
    github.editDescription(secondNumber, (body) => `${above}\n\n${body}\n\n${footer}`);

    await pressKey(
      page.getByRole("button", { name: MERGE_WORDS["merge-pr"], exact: true }),
      "Enter",
    );
    // GitHub refused the approved version; the crewmate's unchanged repair
    // kept the click, the story went up again at the repair, then it merged.
    await expect
      .poll(() => github.merges(), { timeout: 60_000 })
      .toEqual([
        {
          number: secondNumber,
          sha: repaired,
          method: "squash",
          title: STORIED_STORY_TITLE,
          message: `${STORIED_STORY.whatChanged.join("\n\n")}\n\n${footer}`,
        },
      ]);
    expect(descriptionWrites(secondNumber)).toBe(1);
    const republished = github.requestText(secondNumber)?.description ?? "";
    expect(republished.startsWith(`${above}\n\n`)).toBe(true);
    expect(republished.endsWith(`\n\n${footer}`)).toBe(true);
    expect(republished).not.toContain("<!--");
    expect(republished.split("## Why")).toHaveLength(2);
    expect(descriptionWrites(ownNumber)).toBe(0);
    await expect.poll(saved).toMatchObject({
      status: "active",
      delivery: {
        mergeAuthorization: {
          status: "consumed",
          approvedHead: approved,
          receipt: { head: repaired },
        },
      },
    });
    const after = await saved();
    expect(after?.delivery?.presentation?.published).toMatchObject({
      number: secondNumber,
      head: repaired,
    });
    writeFileSync(
      test.info().outputPath("storied-changes.json"),
      JSON.stringify(
        {
          own: after?.delivery?.presentations,
          current: after?.delivery?.presentation,
          approval: after?.delivery?.mergeAuthorization,
          requests: github.requests(),
          merges: github.merges(),
          status: after?.status,
        },
        null,
        2,
      ),
    );
  } finally {
    await launched.close();
    await github.close();
  }
});

/**
 * INF-17445, seen on an outside pull request approved on its saved-story card: the kept approval
 * covered the crew's declared update, yet every merge was refused as "The contributor's source or
 * version changed". One keyboard click, a conflict once main moved and the crew's merge of main
 * pushed to the contributor's branch end in one squash at that update, its story's one comment
 * kept, and no second card. Real git holds main's newer commit and the update only where the
 * project lives; a disposable GitHub serves the pull request, its checks and the merge.
 * Requires desktop Electron and local git; no real sign-in or shared PR.
 */
test("an outside pull request approved on its saved-story card merges at the crew's declared update on the original click", async () => {
  test.setTimeout(3 * 60_000);
  const userDataDir = scratchDir("infinitary-outside-update-");
  const repoDir = join(userDataDir, "meterlab");
  const run = (dir: string, ...args: string[]) =>
    execFileSync("git", ["-C", dir, ...args], { stdio: "pipe" })
      .toString()
      .trim();
  const number = 441;
  execFileSync("git", ["init", "--initial-branch=main", repoDir], { stdio: "pipe" });
  run(repoDir, "config", "user.name", "Test");
  run(repoDir, "config", "user.email", "test@localhost");
  run(repoDir, "commit", "--allow-empty", "-m", "chore: seed the meter");
  run(repoDir, "switch", "--quiet", "-c", "contribution");
  // e2e-fixture: input -- The contributor's own commit, which the scripted reviewer reads.
  writeFileSync(join(repoDir, "meter.txt"), "The meter reads on time.\n");
  run(repoDir, "add", "meter.txt");
  run(repoDir, "commit", "-m", "fix: keep the meter reading current");
  const approved = run(repoDir, "rev-parse", "HEAD");
  run(repoDir, "switch", "--quiet", "main");
  const origin = "https://github.com/o/r.git";
  const github = await startGitHubStub();
  const hosted = hostRepo(github, repoDir, origin);
  // GitHub keeps a fork's pull request in the project as this ref.
  hosted("update-ref", `refs/pull/${number}/head`, approved);
  const elsewhere = join(userDataDir, "elsewhere");
  run(userDataDir, "clone", "--quiet", hosted("rev-parse", "--absolute-git-dir"), elsewhere);
  run(elsewhere, "config", "user.name", "Test");
  run(elsewhere, "config", "user.email", "test@localhost");
  // e2e-fixture: input -- Main's newer commit, made in another clone while the card waits.
  writeFileSync(join(elsewhere, "guide.txt"), "The captain chooses when to merge.\n");
  run(elsewhere, "add", "guide.txt");
  run(elsewhere, "commit", "-m", "docs: describe the merge choice");
  const newBase = run(elsewhere, "rev-parse", "HEAD");
  run(elsewhere, "switch", "--quiet", "contribution");
  run(elsewhere, "merge", "--quiet", "--no-edit", "main");
  const update = run(elsewhere, "rev-parse", "HEAD");
  github.serveNumbered({
    number,
    branch: "contribution",
    title: "Fix typo",
    body: "The contributor's original explanation stays here.",
    headSha: approved,
    headRepo: "contributor/r",
    headRepoId: 912,
  });
  github.setChecks([{ name: "build", status: "completed", conclusion: "success" }]);
  // A project allowing no merge commit merges an outside pull request alone, never in a batch.
  github.setMergeButtons({ squash: true, merge: false, rebase: true });
  // GitHub refuses the approved version once main moved: it conflicts.
  github.conflicts((head) => head === approved);
  seedGitHubSignIn(userDataDir);
  const db = openDatabase(userDataDir);
  seedProject(db, {
    id: "repo-meterlab",
    path: repoDir,
    name: "meterlab",
    setupKind: "clone",
    origin,
    runsOn: null,
    delivery: "queue-pr",
    rigor: "quick",
  });
  seedHostedOrigins(db, userDataDir);
  db.close();
  const launched = await launchApp({
    withMockProvider: true,
    userDataDir,
    env: github.env,
    scenarios: [
      contributorUpdate(
        {
          fromHead: approved,
          toHead: update,
          newBase,
          impact: "none",
          changedPaths: [],
          evidence: "A merge of main, whose guide the contributor's change never touches.",
          validation: "The pull request's checks passed at the update.",
        },
        () =>
          run(
            elsewhere,
            "push",
            "--quiet",
            "origin",
            "contribution",
            `contribution:refs/pull/${number}/head`,
          ),
      ),
      contributorStory(number, "close"),
    ],
  });
  try {
    const { page } = launched;
    const input = promptInput(page);
    await input.fill(`${SPAWN_PROMPT_MARKER} meterlab ${CONTRIBUTOR_STORY_MARKER}`);
    await input.press("Enter");
    const card = shownCard(page, CONTRIBUTOR_STORY_TITLE);
    await expect(card).toBeVisible({ timeout: 60_000 });
    const board = await page.evaluate(() => window.infinitary.tasks.board());
    const taskId = board.tasks.find((task) => task.title.includes(CONTRIBUTOR_STORY_MARKER))?.id;
    if (!taskId) throw new Error("The review task was not recorded");
    const saved = () => readSavedData(userDataDir, (savedDb) => new TaskStore(savedDb).get(taskId));
    const [story] = github.comments(number);
    expect(story?.body).toContain(CONTRIBUTOR_STORY_TITLE);
    expect(github.merges()).toEqual([]);
    await regionShot(card, test.info().outputPath("outside-update-card.png"));
    run(elsewhere, "push", "--quiet", "origin", "main");
    await pressKey(
      page.getByRole("button", { name: MERGE_WORDS["merge-pr"], exact: true }),
      "Enter",
    );
    await expect
      .poll(() => github.merges(), { timeout: 90_000 })
      .toEqual([
        {
          number,
          sha: update,
          method: "squash",
          title: CONTRIBUTOR_STORY_TITLE,
          message: presentationCommitMessage(MOCK_GITHUB_STORY),
        },
      ]);
    await expect.poll(saved, { timeout: 30_000 }).toMatchObject({
      status: "done",
      closedReason: "merged",
      delivery: {
        mergeAuthorization: {
          status: "consumed",
          approvedHead: approved,
          lineage: [{ fromHead: approved, toHead: update, impact: "none" }],
          receipt: { head: update },
        },
      },
    });
    // One refused request and one accepted: never a merge sent twice.
    expect(github.mergeRequests()).toHaveLength(2);
    expect(github.comments(number).map((comment) => comment.id)).toEqual([story?.id]);
    // The one card the task ever showed is the one clicked: no second ask.
    const cards = readSavedData(userDataDir, (savedDb) =>
      savedDb.prepare("SELECT title FROM cards WHERE task_id = ?").all(taskId),
    );
    expect(cards).toEqual([{ title: CONTRIBUTOR_STORY_TITLE }]);
    writeFileSync(
      test.info().outputPath("outside-update.json"),
      JSON.stringify(
        {
          approved,
          update,
          approval: saved()?.delivery?.mergeAuthorization,
          comments: github.comments(number),
          merges: github.merges(),
          requests: github.requests(),
        },
        null,
        2,
      ),
    );
  } finally {
    await launched.close();
    await github.close();
  }
});
