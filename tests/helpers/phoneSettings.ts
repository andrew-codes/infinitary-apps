import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { Core } from "@core/index";
import { PluginRecords } from "@core/plugins/pluginRecords";
import { PROJECT_RUNBOOK_CONSENT } from "@core/projectFiles/projectRunbooks";
import { runbookConsentTitle } from "@core/runbooks/words";
import { openDatabase } from "@core/storage/db";
import { repoProjectId } from "@core/storage/projectStore";
import { UsageStore } from "@core/storage/usageStore";
import { seedTask } from "@core/tasks/seedTask";
import { TaskService } from "@core/tasks/taskService";
import type { AutomationSave } from "@shared/automation";
import type { FmEvent } from "@shared/events";
import { checkOwnTheme, type OwnThemeAsk } from "@shared/ownColorThemes";
import type { WorkKind } from "@shared/routingPolicy";
import { projectRunbookId } from "@shared/runbooks";
import {
  seedAccountAuth,
  seedAccountRegistry,
  seedAccountRoot,
  seedAccountStore,
} from "../e2e/accountFixtures";
import { redirectGitClones } from "../e2e/homeFixtures";
import { AUTHOR, authorRepository, listing, standInIndex } from "../e2e/listedItems";
import { seedHostedOrigins, seedProject } from "../e2e/projectSeed";
import { seedQuotaFixture } from "../e2e/quotaFixtures";
import { starterFor } from "../e2e/starters";

/**
 * INF-3563: what the phone check's computer holds for the phone's Settings
 * pages (docs/ios.md, "Settings pages in the computer's words"), each
 * written by the writer the app uses before the computer starts: three
 * accounts with their allowance readings, two projects, a few weeks of
 * recorded usage, and, once it runs, four automations. Only the part that
 * reads those pages starts its computer with them; every other part's
 * computer stays as it was.
 */

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

/** The stand-in accounts, in the order the computer's Intelligence lists them. */
export const PHONE_SETTINGS_ACCOUNTS = {
  personal: "acct_phone_personal",
  work: "acct_phone_work",
  team: "acct_phone_team",
  metered: "acct_phone_metered",
} as const;

export const PHONE_SETTINGS_PROJECTS = { website: "phone-website", app: "phone-app" } as const;

function gitRepo(dir: string): string {
  const git = (...args: string[]) => execFileSync("git", args, { stdio: "pipe" });
  git("init", "--initial-branch=main", dir);
  git("-C", dir, "config", "user.name", "Test");
  git("-C", dir, "config", "user.email", "test@localhost");
  git("-C", dir, "commit", "--allow-empty", "-m", "init");
  return dir;
}

/** Sign-ins as the vault lays them out, with invented credentials that expire long after the run. */
function seedAccounts(userData: string, now: number): void {
  const { personal, work, team, metered } = PHONE_SETTINGS_ACCOUNTS;
  seedAccountRoot(userData);
  const oauth = (id: string) => {
    seedAccountStore(userData, "openai-codex", id);
    seedAccountAuth(userData, "openai-codex", id, {
      "openai-codex": {
        type: "oauth",
        access: `invented-access-${id}`,
        refresh: `invented-refresh-${id}`,
        expires: now + 30 * DAY,
      },
    });
  };
  oauth(personal);
  oauth(work);
  seedAccountStore(userData, "xai", team);
  seedAccountAuth(userData, "xai", team, { xai: { type: "api_key", key: "xai-invented-key" } });
  seedAccountStore(userData, "openrouter", metered);
  seedAccountAuth(userData, "openrouter", metered, {
    openrouter: { type: "api_key", key: "openrouter-invented-key" },
  });
  seedAccountRegistry(userData, [
    {
      id: personal,
      providerId: "openai-codex",
      kind: "subscription_oauth",
      label: "Personal",
      enabled: true,
      createdAt: now - 60 * DAY,
    },
    {
      id: work,
      providerId: "openai-codex",
      kind: "subscription_oauth",
      label: "Work",
      enabled: true,
      createdAt: now - 40 * DAY,
    },
    {
      id: team,
      providerId: "xai",
      kind: "api_key",
      label: "Team",
      enabled: true,
      createdAt: now - 20 * DAY,
    },
    {
      id: metered,
      providerId: "openrouter",
      kind: "api_key",
      label: "Metered",
      enabled: true,
      createdAt: now - 10 * DAY,
    },
  ]);
}

/**
 * The allowance readings: one account well inside both of its windows, one
 * the provider says must sign in again, one whose last reading is stale.
 */
function seedAllowance(dir: string, now: number, session = 74): string {
  const { personal, work, team } = PHONE_SETTINGS_ACCOUNTS;
  return seedQuotaFixture(dir, {
    generatedAt: new Date(now).toISOString(),
    fetchedAt: now,
    providers: [
      {
        provider: "codex",
        label: "Codex",
        accountId: personal,
        accountLabel: "Personal",
        plan: "Plus",
        account: "ada@example.com",
        status: "ok",
        stale: false,
        windows: [
          {
            id: "session",
            label: "session",
            percentRemaining: session,
            resetText: "resets in 2h",
            pace: "behind",
            resetsAtMs: now + 2 * HOUR,
            windowSeconds: 18_000,
          },
          {
            id: "weekly",
            label: "weekly",
            percentRemaining: 62,
            resetText: "resets in 3d",
            pace: "behind",
            resetsAtMs: now + 3 * DAY,
            windowSeconds: 604_800,
          },
        ],
      },
      {
        provider: "codex",
        label: "Codex",
        accountId: work,
        accountLabel: "Work",
        status: "auth_required",
        stale: false,
        windows: [],
      },
      {
        provider: "grok",
        label: "Grok",
        accountId: team,
        accountLabel: "Team",
        plan: "SuperGrok",
        status: "ok",
        stale: true,
        windows: [{ id: "credits", label: "credits", percentRemaining: 57 }],
      },
    ],
  });
}

/** The recorded work: title, project, saved kind, tokens, estimate. */
const WORK: readonly [string, keyof typeof PHONE_SETTINGS_PROJECTS, WorkKind, number, number][] = [
  ["Refresh the homepage", "website", "implement", 2_100_000, 3.75],
  ["Repair the sign-up form", "app", "fix", 5_400_000, 8.2],
  ["Compare hosting options", "website", "research", 170_000, 0.26],
  ["Add offline drafts", "app", "implement", 6_800_000, 10.5],
  ["Review the page index", "website", "review", 140_000, 0.2],
  ["Plan the pricing page", "website", "plan", 280_000, 0.42],
  ["Fix the empty state", "app", "fix", 350_000, 0.51],
  ["Update dependencies", "app", "chore", 1_200_000, 1.9],
];

/**
 * Two projects and a few weeks of recorded usage, through the registry's
 * and the ledger's own writers: tasks a crewmate started and finished three
 * days apart, the first mate's own conversation and one model call made for
 * no task.
 */
function seedWork(userData: string, now: number): void {
  const db = openDatabase(userData);
  const { website, app } = PHONE_SETTINGS_PROJECTS;
  seedProject(db, {
    id: website,
    path: gitRepo(join(userData, "website")),
    name: "Website",
    origin: "https://github.com/example/website.git",
    runsOn: null,
    delivery: "direct-pr",
    addedAt: now - 50 * DAY,
    key: "WEB",
  });
  seedProject(db, {
    id: app,
    path: gitRepo(join(userData, "field-notes")),
    name: "Field notes",
    setupKind: "init",
    runsOn: null,
    delivery: "local-only",
    addedAt: now - 30 * DAY,
    key: "NOTE",
  });
  seedHostedOrigins(db, userData);
  mkdirSync(join(userData, "worktrees"), { recursive: true });
  let clock = now - (WORK.length * 3 + 1) * DAY;
  const tasks = new TaskService({ db, strict: true, now: () => clock });
  const usage = new UsageStore(db);
  const model = { provider: "openai-codex", id: starterFor("openai-codex", "medium") };
  WORK.forEach(([title, project, kind, tokens, usd], index) => {
    clock += 3 * DAY;
    const id = `phone-usage-${index}`;
    seedTask(tasks, {
      id,
      title,
      status: "completed",
      repoId: PHONE_SETTINGS_PROJECTS[project],
      shape: { kind },
      accountId: PHONE_SETTINGS_ACCOUNTS.personal,
      model,
    });
    tasks.close(id, { status: "done", reason: "finished", actor: "host" });
    usage.record({
      taskId: id,
      accountId: PHONE_SETTINGS_ACCOUNTS.personal,
      model,
      usage: {
        input: Math.round(tokens * 0.1),
        output: Math.round(tokens * 0.025),
        cacheRead: Math.round(tokens * 0.825),
        cacheWrite: Math.round(tokens * 0.05),
        cost: usd,
        costSource: "listed-prices",
        costParts: {
          input: usd * 0.1,
          output: usd * 0.05,
          cacheRead: usd * 0.8,
          cacheWrite: usd * 0.05,
        },
      },
      at: clock + 20 * 60_000,
    });
  });
  usage.record({
    taskId: "firstmate",
    accountId: PHONE_SETTINGS_ACCOUNTS.personal,
    model,
    usage: {
      input: 240_000,
      output: 60_000,
      cacheRead: 2_000_000,
      cacheWrite: 100_000,
      cost: 3.8,
      costSource: "listed-prices",
      costParts: { input: 0.6, output: 0.6, cacheRead: 2.5, cacheWrite: 0.1 },
    },
    at: now - 2 * HOUR,
  });
  // The pay-per-use account's month (INF-10022): one priced reply and one with no price, small enough
  // that the Usage page's totals read as before.
  const metered = { provider: "openrouter", id: "openai/gpt-4o-mini" };
  usage.record({
    taskId: "firstmate",
    accountId: PHONE_SETTINGS_ACCOUNTS.metered,
    model: metered,
    usage: { input: 1_500, output: 500, cost: 0.0036, costSource: "listed-prices" },
    at: now - 60_000,
  });
  usage.record({
    taskId: "firstmate",
    accountId: PHONE_SETTINGS_ACCOUNTS.metered,
    model: metered,
    usage: { input: 1_500, output: 500 },
    at: now - 60_000,
  });
  usage.record({
    taskId: "routing",
    model,
    usage: { input: 150_000, output: 10_000 },
    at: now - 3 * HOUR,
  });
  db.close();
}

const allowanceDir = (root: string) => join(root, "allowance");

/**
 * Before the computer starts: its accounts, their readings, its projects, its
 * recorded usage and a runbook added from Community. The answer ends what it
 * started and named in the environment.
 */
export async function seedPhoneSettings(
  root: string,
  userData: string,
): Promise<{ close(): Promise<void> }> {
  const now = Date.now();
  mkdirSync(userData, { recursive: true });
  seedAccounts(userData, now);
  // Read once the computer's allowance reader starts, in place of every provider's own address.
  process.env.INFINITARY_QUOTA_FIXTURE_DIR = seedAllowance(allowanceDir(root), now);
  seedWork(userData, now);
  const list = await seedAddedRunbook(root, userData, now);
  seedOtherComputer(userData, now);
  return {
    close: async () => {
      for (const name of ["INFINITARY_QUOTA_FIXTURE_DIR", ...Object.keys(list.env)])
        delete process.env[name];
      await list.close();
    },
  };
}

/**
 * A runbook added from Community at 1.0.0, whose list holds a newer version
 * (INF-17153's approved plan, part "updates-and-withdrawals"). The list and
 * the author's repository are this computer's own, so a phone's Update
 * fetches a real commit. The list's last answer is kept as the computer keeps
 * it, so the row has its mark from the start.
 */
export const PHONE_ADDED_RUNBOOK = "standup-notes";

async function seedAddedRunbook(root: string, userData: string, now: number) {
  const id = PHONE_ADDED_RUNBOOK;
  const author = authorRepository();
  const kept = join(userData, "plugins", id);
  cpSync(join(author.local, id), kept, { recursive: true });
  const manifest = JSON.parse(readFileSync(join(kept, "runbook.json"), "utf8"));
  writeFileSync(
    join(author.local, id, "runbook.json"),
    JSON.stringify({ ...manifest, version: "1.1.0" }),
  );
  writeFileSync(join(author.local, id, "guide.md"), "Name each blocker first.\n");
  const newer = author.commit("Name blockers first");
  const shared = shareItems(author);
  const listed = listing({
    id,
    kind: "runbook",
    name: manifest.name,
    description: manifest.description,
    versions: [
      { version: "1.0.0", commit: author.listed, listedOn: "2026-12-20" },
      { version: "1.1.0", commit: newer, listedOn: "2026-12-21" },
    ],
  });
  mkdirSync(join(userData, "cache"), { recursive: true });
  writeFileSync(
    join(userData, "cache", "listings.json"),
    JSON.stringify({ readAt: now, index: { version: 1, listings: [listed, ...shared] } }),
  );
  const index = await standInIndex([listed, ...shared]);
  redirectGitClones(root, [{ origin: author.address, local: author.local }]);
  const env = {
    INFINITARY_LISTINGS_URL: index.url,
    GIT_CONFIG_GLOBAL: join(root, ".gitconfig"),
    GIT_CONFIG_NOSYSTEM: "1",
  };
  Object.assign(process.env, env);
  const db = openDatabase(userData);
  new PluginRecords(db).commit(id, {
    kind: "runbook",
    source: "git",
    spec: `${author.address}#${author.listed}`,
    pinned: author.listed,
    name: AUTHOR,
    version: "1.0.0",
    title: manifest.name,
    capabilities: {},
    listing: {
      id,
      version: "1.0.0",
      author: AUTHOR,
      repositoryId: listed.repositoryId,
      folder: id,
    },
    stagedAt: now,
  });
  db.close();
  return { env, close: index.close };
}

/** What the same list offers this computer to add, by the id each item is listed under. */
export const PHONE_SHARED = {
  recap: "evening-recap",
  clock: "tokyo-clock",
  /** Listed at a commit its author's repository does not hold, so its Add is refused. */
  lost: "lost-clock",
} as const;

const RECAP_NAME = "Evening recap";

/**
 * The items the phone's Community page adds (INF-17153's approved plan, part
 * "phone-community"): a runbook of their own, so an add never meets the added
 * runbook's Update and Remove.
 */
function shareItems(author: ReturnType<typeof authorRepository>) {
  const description = "Gathers what each task did today into one evening note.";
  const folder = join(author.local, PHONE_SHARED.recap);
  mkdirSync(folder);
  writeFileSync(
    join(folder, "runbook.json"),
    JSON.stringify({
      id: PHONE_SHARED.recap,
      name: RECAP_NAME,
      description,
      author: "Ana",
      version: "1.0.0",
      firstmate: "guide.md",
    }),
  );
  writeFileSync(join(folder, "guide.md"), "Each evening, say what each task did today.\n");
  const at = (commit: string) => [{ version: "1.0.0", commit, listedOn: "2026-12-24" }];
  return [
    listing({
      id: PHONE_SHARED.recap,
      kind: "runbook",
      name: RECAP_NAME,
      description,
      versions: at(author.commit("Share the evening recap")),
    }),
    listing({ id: PHONE_SHARED.clock, kind: "panel", versions: at(author.listed) }),
    listing({
      id: PHONE_SHARED.lost,
      kind: "panel",
      name: "World clocks",
      description: "Four cities in one row.",
      versions: at("0".repeat(40)),
    }),
  ];
}

/** The computer that runs work beside the phone check's computer, by its id and name. */
export const PHONE_SETTINGS_COMPUTER = { id: "dev_phone_builder", name: "Builder Mac" } as const;

/**
 * A Mac that runs work, paired a week ago and out of reach since this
 * computer started, so Intelligence offers a pick of two computers and marks
 * the one it cannot reach (INF-16373's phone tabs). It has said nothing of its
 * sign-ins, as a computer this one has not reached since starting.
 */
function seedOtherComputer(userData: string, now: number): void {
  const dir = join(userData, "devices");
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, "devices.json"),
    JSON.stringify({
      version: 1,
      devices: [
        {
          id: PHONE_SETTINGS_COMPUTER.id,
          kind: "mac",
          name: PHONE_SETTINGS_COMPUTER.name,
          pairedAt: now - 7 * DAY,
          onThisMac: false,
          // An invented key pin of the saved list's shape; no computer holds it.
          keyPin: "phone-builder-invented-key-pin-000000000000",
        },
      ],
    }),
    { mode: 0o600 },
  );
}

/** INF-6888's own-theme fixture: the old green terminal, as the first mate's trial wrote it from one sentence. */
const OLD_TERMINAL: OwnThemeAsk = {
  name: "Old terminal",
  colors: {
    background: "#020a03",
    text: "#3ddc5a",
    accent: "#8dff9c",
    hot: "#ffd23d",
    danger: "#ff5a4d",
  },
};

/**
 * The test home's commands that set the computer's appearance: the music on,
 * which a panel reading settings.current shows, and INF-7024's own theme saved
 * and removed again, which the phone lists under Yours. Any other command goes
 * on to `next`.
 */
export async function phoneAppearanceCommand(
  core: Core,
  command: string,
  next: { command(command: string): Promise<unknown> },
): Promise<unknown> {
  const checked = checkOwnTheme(OLD_TERMINAL);
  if ("refusal" in checked) throw new Error(checked.refusal);
  // Own themes are the one list the first mate's computer keeps, saved and removed as the first mate and Settings do.
  if (command === "POST own-theme-save")
    return core.dispatch("inf:settings:own-list:set", [{ themes: [checked.theme] }]);
  if (command === "POST own-theme-remove")
    return core.dispatch("inf:settings:own-list:remove", [{ kind: "theme", id: checked.theme.id }]);
  if (command !== "POST panel-music-on") return next.command(command);
  const look = await core.dispatch("inf:settings:appearance:get", []);
  return core.dispatch("inf:settings:appearance:set", [{ ...look, ambientMusic: true }]);
}

/** What is left of the first account's session window once the computer reads its allowance again. */
export const PHONE_SETTINGS_SESSION_LATER = 41;

/**
 * The computer reads its allowance again, as it does on its own clock, and
 * finds the first account's session window further used.
 */
export async function readPhoneAllowanceAgain(core: Core, root: string): Promise<void> {
  seedAllowance(allowanceDir(root), Date.now(), PHONE_SETTINGS_SESSION_LATER);
  await core.dispatch("inf:quota:refresh", []);
}

/** The prompt of the one automation that has run, with the detail the computer fills in as it runs. */
export const PHONE_SETTINGS_REMINDER =
  "Remind me to send the release notes. It is {{scheduled time}}.";

/**
 * Resolves once a first mate turn has taken the rule's newest run and ended.
 * The turn waits out the inbox's gathering window first (`WAKE_COALESCE_MS`),
 * and it books the first mate's model in Usage even when it fails, as it does
 * on this computer's invented sign-in, so a page read while it is still to
 * come counts one model fewer than a page read after it.
 */
function firstmateTook(core: Core, ruleId: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const stop = core.events.subscribe((channel, payload) => {
      if (channel !== "inf:event") return;
      const event = payload as FmEvent;
      if (event.type !== "firstmate_state" || event.busy) return;
      core.dispatch("inf:automation:history", [ruleId]).then(([run]) => {
        if (run?.delivery === "waiting") return;
        stop();
        resolve();
      }, reject);
    });
  });
}

/**
 * The Morning summary's schedule, which the phones' journeys read as "Every
 * day at 8:00 AM", and its time zone. The rule is on, the computer keeps the real
 * clock, and every reader expects it to have no runs, so its next run must not
 * fall while a test or a phone journey runs. Los Angeles, unless its 8:00 AM is
 * under three hours away; then Manila, whose 8:00 AM is at least nine hours off
 * whenever that is so, since the two are 15 or 16 hours apart.
 */
export function morningSpec(now: number) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Los_Angeles",
    hour: "numeric",
    minute: "numeric",
    hourCycle: "h23",
  }).formatToParts(now);
  const part = (type: string) => Number(parts.find((one) => one.type === type)?.value);
  const minutes = part("hour") * 60 + part("minute");
  const ahead = (8 * 60 - minutes + 24 * 60) % (24 * 60);
  const timeZone = ahead < 3 * 60 ? "Asia/Manila" : "America/Los_Angeles";
  return { kind: "daily", hour: 8, minute: 0, timeZone } as const;
}

/**
 * Once the computer runs: its automations, each saved through the action
 * Settings → Automation saves with. One runs each morning, one is paused,
 * one is a draft waiting for its review, and one was due once and has run:
 * the computer's own schedule pass fires it at its minute, with no wait, and
 * the computer is handed on once the first mate's turn on it has ended.
 */
async function seedPhoneAutomations(core: Core): Promise<Record<string, string>> {
  // A rule names its project as the tasks do, by the project's own id.
  const website = repoProjectId(PHONE_SETTINGS_PROJECTS.website);
  const save = (rule: AutomationSave) => core.dispatch("inf:automation:save", [rule]);
  const morning = await save({
    name: "Morning summary",
    spec: morningSpec(Date.now()),
    prompt: "Summarize what changed in the project since yesterday. It is {{scheduled time}}.",
    projectId: website,
    enable: true,
  });
  const weekly = await save({
    name: "Check for outdated packages",
    spec: { kind: "weekly", days: [1], hour: 9, minute: 30, timeZone: "America/Los_Angeles" },
    prompt: "List the packages with a newer version and what each update changes.",
    projectId: website,
    enable: true,
  });
  await core.dispatch("inf:automation:state", [weekly.id, "pause"]);
  const draft = await save({
    name: "Friday wrap-up",
    spec: { kind: "weekly", days: [5], hour: 16, minute: 0, timeZone: "America/Los_Angeles" },
    prompt: "Write a short summary of this week's finished tasks.",
  });
  const due = Date.now() + 60_000;
  const once = await save({
    name: "Release notes reminder",
    spec: { kind: "once", at: due },
    prompt: PHONE_SETTINGS_REMINDER,
    enable: true,
  });
  const taken = firstmateTook(core, once.id);
  core.services.scheduler.tick(due + 1_000);
  await taken;
  return { morning: morning.id, weekly: weekly.id, draft: draft.id, once: once.id };
}

/** The website project's own runbooks: Release, added and on with a change waiting for Apply, and Review, only offered. */
export const PHONE_PROJECT_RUNBOOKS = {
  release: projectRunbookId(PHONE_SETTINGS_PROJECTS.website, "release"),
  review: projectRunbookId(PHONE_SETTINGS_PROJECTS.website, "review"),
} as const;

/**
 * Once the computer runs: the runbooks the website project's own files bring
 * (INF-14675's approved plan, part 1, done-when 7), read by the computer's
 * own reader. Release is added as its add card's Add it adds it, then
 * changed straight on the default branch, so its change waits for Apply.
 */
async function seedPhoneProjectRunbooks(core: Core): Promise<void> {
  const { projectFiles, projectRunbooks, repos } = core.services;
  const repoId = PHONE_SETTINGS_PROJECTS.website;
  const dir = repos.get(repoId)?.path;
  if (!dir) throw new Error("The website project has no folder here.");
  const commit = (files: Record<string, string>) => {
    for (const [path, body] of Object.entries(files)) {
      mkdirSync(dirname(join(dir, path)), { recursive: true });
      writeFileSync(join(dir, path), body);
    }
    execFileSync("git", ["-C", dir, "add", "-A"], { stdio: "pipe" });
    execFileSync("git", ["-C", dir, "commit", "-m", "Change the runbooks"], { stdio: "pipe" });
    return execFileSync("git", ["-C", dir, "rev-parse", "HEAD"], { encoding: "utf8" }).trim();
  };
  const manifest = (id: string, name: string, description: string) =>
    JSON.stringify({ id, name, description, crew: { file: "crew.md" } });
  const release = ".infinitary/runbooks/release";
  const review = ".infinitary/runbooks/review";
  const added = commit({
    [`${release}/runbook.json`]: manifest("release", "Release", "How a website release goes out."),
    [`${release}/crew.md`]: "Tag each release from main.\n",
    [`${review}/runbook.json`]: manifest("review", "Review", "What a website review looks at."),
    [`${review}/crew.md`]: "Read each page on a phone too.\n",
  });
  await projectFiles.read(repoId, { fetch: false });
  projectRunbooks.set(PHONE_PROJECT_RUNBOOKS.release, true);
  await projectRunbooks.add(`${PROJECT_RUNBOOK_CONSENT}${PHONE_PROJECT_RUNBOOKS.release}#${added}`);
  commit({ [`${release}/crew.md`]: "Tag each release from main after its checks pass.\n" });
  await projectFiles.read(repoId, { fetch: false });
}

/** What Settings needs seeded once the computer runs; answers the automations' ids by name. */
export async function seedRunningPhoneSettings(core: Core): Promise<Record<string, string>> {
  await seedPhoneProjectRunbooks(core);
  return seedPhoneAutomations(core);
}

/** What the computer holds now, for a journey to compare with what the phone asked it to change. */
export async function phoneSettingsState(core: Core, rules: Record<string, string>) {
  const list = await core.dispatch("inf:automation:list", []);
  const repos = await core.dispatch("inf:repos:list", []);
  const books = await core.dispatch("inf:settings:runbooks:get", []);
  const cards = await core.dispatch("inf:cards:list", []);
  const shared = await core.dispatch("inf:settings:listings:get", [false]);
  return {
    rules: Object.fromEntries(
      Object.entries(rules).map(([name, id]) => [
        name,
        { id, state: list.rules.find((rule) => rule.id === id)?.state ?? null },
      ]),
    ),
    projects: Object.fromEntries(
      repos.map((repo) => [
        repo.id,
        {
          delivery: repo.delivery,
          autonomy: repo.autonomy,
          decisionCards: repo.decisionCards ?? null,
          mergeNotes: repo.mergeNotes ?? null,
          rigor: repo.rigor ?? null,
          costLimit: repo.costLimit ?? null,
        },
      ]),
    ),
    runbooks: Object.fromEntries(books.map((book) => [book.id, book.enabled])),
    /** The version kept of each runbook added from elsewhere. */
    runbookVersions: Object.fromEntries(
      books.flatMap(({ id, added }) => (added ? [[id, added.version]] : [])),
    ),
    /** Whether each project runbook has a change waiting for Apply, by its folder's name. */
    runbookChanges: Object.fromEntries(
      books.flatMap(({ project }) =>
        project ? [[project.folder, project.waiting ? "waiting" : "none"]] : [],
      ),
    ),
    shared: {
      added: Object.fromEntries(
        Object.values(PHONE_SHARED).map((id) => [id, shared.added?.includes(id) ?? false]),
      ),
      /** How many cards ask to add the runbook a journey presses Add on. */
      asks: cards.filter((card) => card.title === runbookConsentTitle(RECAP_NAME)).length,
    },
  };
}
