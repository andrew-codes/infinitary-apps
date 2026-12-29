import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { expect, test } from "@playwright/test";
import { openDatabase } from "../../src/core/storage/db";
import { seedTask } from "../../src/core/tasks/seedTask";
import { TaskService } from "../../src/core/tasks/taskService";
import { secretName } from "../../src/shared/secretNames";
import { SECRET_APPROVAL_CARD_WORDS, SECRETS_WORDS } from "../../src/shared/secrets";
import { scratchDir } from "../helpers/scratchDirs";
import { cardBody } from "./frames";
import { seedProject } from "./projectSeed";
import { launchSecrets, type SecretsJourneyGlobal } from "./secretsHarness";
import { shownCard } from "./stack";
import { pressKey, runFromSearch } from "./windowKeys";

// Intent: INF-15946's plan, part 1, from the captain's ask for "a setting
// that makes a secret never ask the user for approval (always allow for any
// usage from within infinitary)": Always allow on a run inside a task's
// working copy sets the key to Always allowed, so a later task of the same
// project, other arguments, another project and an edited script all run with
// no card and no confirmation. (Before it, INF-7339's plan, piece 5, saved one
// exact run that followed the project; settings.forProject.test.ts keeps such
// an earlier decision matching.)
// Data: two seeded projects and three tasks, each with a working copy in the
// app's own working copies folder holding the same real `/bin/sh` script and
// an invented key; the app, renderer, card, protected owner and sealed files
// are real over `launchSecrets`' disposable custody and confirmation stand-in.
// Completion: each run's state as Secrets reports it, the confirmations
// counted, and the lines the script wrote in each copy.

const ENTRY = { ref: "website-deploy", label: "Website deployment", environment: "Staging" };
/** The project's deploy script: the same bytes in every task's copy, writing where it runs. */
const DEPLOY = 'test -n "$DEPLOY_TOKEN" && echo "$*" >> "$PWD/ran"\n';
// A run names the real file behind its program: on Debian and Ubuntu /bin/sh is dash.
const SH = basename(realpathSync("/bin/sh"));
const TITLE = SECRET_APPROVAL_CARD_WORDS.titleProgram([secretName([ENTRY], ENTRY.ref)], SH);

test("Always allow in one task sets the key to Always allowed, so any later run of it needs no card", async () => {
  const userDataDir = scratchDir("infinitary-secret-project-");
  const worktrees = join(userDataDir, "worktrees");
  const db = openDatabase(userDataDir);
  const now = Date.now();
  for (const [id, name, key] of [
    ["repo-website", "Website", "WEB"],
    ["repo-docs", "Docs", "DOC"],
  ] as const) {
    const path = join(userDataDir, id);
    execFileSync("git", ["init", "--initial-branch=main", path], { stdio: "pipe" });
    seedProject(db, { id, path, name, setupKind: "adopt", addedAt: now, key });
  }
  const tasks = new TaskService({ db, strict: true, now: () => now });
  const copies: Record<string, string> = {};
  for (const [id, repoId, title] of [
    ["deploy-monday", "repo-website", "Deploy Monday's fixes"],
    ["deploy-tuesday", "repo-website", "Deploy Tuesday's fixes"],
    ["docs-deploy", "repo-docs", "Deploy the docs"],
  ] as const) {
    const worktreeDir = join(worktrees, id);
    mkdirSync(worktreeDir, { recursive: true });
    writeFileSync(join(worktreeDir, "deploy.sh"), DEPLOY);
    seedTask(tasks, { id, repoId, title, status: "completed", worktreeDir });
    copies[id] = realpathSync(worktreeDir);
  }
  db.close();

  const { app, page, close } = await launchSecrets({ userDataDir });
  const run = (task: string, id: string, args: string[]) =>
    app.evaluate(
      (_electron, use) =>
        (globalThis as SecretsJourneyGlobal).secretsJourney.onTurn(async (core) =>
          core.services.secrets.commandFor({ task: use.task }).inject(use.input),
        ),
      {
        task,
        input: {
          id,
          reason: "Deploy the website to staging",
          env: { DEPLOY_TOKEN: ENTRY.ref },
          argv: ["/bin/sh", join(copies[task] ?? "", "deploy.sh"), ...args],
          cwd: copies[task] ?? "",
        },
      },
    );
  const state = (request: string) =>
    app.evaluate(
      (_electron, request) =>
        (globalThis as SecretsJourneyGlobal).secretsJourney.onTurn(async (core) => {
          const f = (globalThis as SecretsJourneyGlobal).secretsJourney;
          const view = await core.services.secrets.view();
          return {
            state:
              view.uses.find((use) => use.request === request)?.state ??
              view.history.find((item) => item.request === request)?.state,
            confirmations: f.confirmations,
          };
        }),
      request,
    );
  const view = () =>
    app.evaluate(() =>
      (globalThis as SecretsJourneyGlobal).secretsJourney.onTurn(async (core) =>
        core.services.secrets.view(),
      ),
    );
  const ran = (task: string) => {
    try {
      return readFileSync(join(copies[task] ?? "", "ran"), "utf8");
    } catch {
      return "";
    }
  };
  try {
    await app.evaluate(
      (_electron, entry) =>
        (globalThis as SecretsJourneyGlobal).secretsJourney.onTurn(async (core) => {
          await core.services.secrets.put({
            ...entry,
            value: "invented-website-deploy-token",
            expectedVersion: 0,
            expectedRevision: null,
          });
        }),
      ENTRY,
    );

    const first = await run("deploy-monday", "deploy-1", ["--staging"]);
    expect(first.state).toBe("waiting");
    await expect(cardBody(shownCard(page, TITLE), TITLE).locator("body")).toBeVisible();
    await runFromSearch(app, page, "focus.card-actions");
    await pressKey(
      shownCard(page, TITLE).getByRole("button", { name: SECRETS_WORDS.always, exact: true }),
      "Enter",
    );
    await expect.poll(() => state(first.request)).toEqual({ state: "completed", confirmations: 1 });
    await expect.poll(async () => (await view()).alwaysAllowed).toEqual([ENTRY.ref]);
    expect((await view()).rules).toEqual([]);

    // Tuesday's task is another copy of the same project: the same run needs no card.
    const later = await run("deploy-tuesday", "deploy-2", ["--staging"]);
    await expect.poll(() => state(later.request)).toEqual({ state: "completed", confirmations: 1 });
    await expect(shownCard(page, TITLE)).toHaveCount(0);
    expect(ran("deploy-tuesday")).toBe("--staging\n");

    // Other arguments, another project and an edited script need none either.
    const other = await run("deploy-tuesday", "deploy-3", ["--production"]);
    await expect.poll(() => state(other.request)).toEqual({ state: "completed", confirmations: 1 });
    const docs = await run("docs-deploy", "deploy-4", ["--staging"]);
    await expect.poll(() => state(docs.request)).toEqual({ state: "completed", confirmations: 1 });
    writeFileSync(join(copies["deploy-tuesday"] ?? "", "deploy.sh"), `${DEPLOY}echo edited\n`);
    const edited = await run("deploy-tuesday", "deploy-5", ["--staging"]);
    await expect
      .poll(() => state(edited.request))
      .toEqual({ state: "completed", confirmations: 1 });
    await expect(shownCard(page, TITLE)).toHaveCount(0);
    expect(ran("docs-deploy")).toBe("--staging\n");
    expect(ran("deploy-tuesday")).toBe("--staging\n--production\n--staging\n");
    expect((await view()).history.filter((item) => item.bySetting)).toHaveLength(4);
  } finally {
    await close();
  }
});
