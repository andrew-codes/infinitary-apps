import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { inSeatCommands } from "../../src/core/axi/appToolWords";
import { KnowledgeService } from "../../src/core/knowledge/knowledgeService";
import {
  DELIVERY_CHANGES,
  DELIVERY_COMPACT,
  DELIVERY_COMPLETE,
} from "../../src/core/orchestrator/contextDelivery";
import { CardStore } from "../../src/core/storage/cardStore";
import { openDatabase } from "../../src/core/storage/db";
import { SettingsStore } from "../../src/core/storage/settingsStore";
import { seedTask } from "../../src/core/tasks/seedTask";
import { TaskService } from "../../src/core/tasks/taskService";
import {
  CONTEXT_LINE_IDS,
  CONTEXT_LINES,
  CONTEXT_ROW_IDS,
  CONTEXT_TURN_ONLY,
  projectRows,
  readDirections,
} from "../helpers/contextReader";
import { scratchDir } from "../helpers/scratchDirs";
import { askFirstmate } from "./lastTurn";
import { type LaunchedApp, launchApp } from "./launch";
import { type MockProviderServer, type Scenario, startMockProvider } from "./mockProvider";
import { seedProject } from "./projectSeed";
import { servedContext, servedInstructions } from "./providerRequest";
import { CONTEXT_OVERFLOW_PROMPT_MARKER, contextOverflow } from "./scenarios/contextOverflow";
import { RENAME_TASK_MARKER, renameTask } from "./scenarios/renameTask";

/**
 * INF-16813's approved plan, part 4, and the captain's words on it: "need to
 * make sure after compact the first mate still has at least the same
 * instructions as a fresh new session". A conversation the service refuses as
 * too long folds into a summary; the request after it carries one block that
 * says quiet work as lines, a task changed since comes whole, and a new
 * conversation over the same record gets the whole context, with no
 * instruction the block after the fold did not carry.
 */

const REPO = "repo-tidelab";
const DIRECTION = "Always squash-merge a finished change.";
const METER_ASK = "Steady the meter and keep watching it.";
const RENAMED = "Fix the harbor gauge";

function seed(userDataDir: string): void {
  const dir = join(userDataDir, "tidelab");
  mkdirSync(dir, { recursive: true });
  const git = (...args: string[]) => execFileSync("git", ["-C", dir, ...args]);
  git("init", "--initial-branch=main");
  git("config", "user.name", "Test");
  git("config", "user.email", "test@localhost");
  git("commit", "--allow-empty", "-m", "chore: seed the tide charts");
  const db = openDatabase(userDataDir);
  try {
    seedProject(db, {
      id: REPO,
      path: dir,
      name: "tidelab",
      setupKind: "init",
      origin: null,
      runsOn: null,
      delivery: "local-only",
      autonomy: false,
      rigor: "quick",
      addedAt: 1,
    });
    const tasks = new TaskService({ db, strict: true });
    // Taken up again at launch; `keepsWorking` holds its turn open, so it is under way.
    seedTask(tasks, {
      id: "meter",
      title: "Steady the meter",
      prompt: METER_ASK,
      repoId: REPO,
      status: "running",
    });
    // A quiet task has a working copy and a report; without them it goes back to the backlog at launch.
    for (const [id, title] of [
      ["gauge", "Fix the gauge"],
      ["hinge", "Oil the hinge"],
    ] as const) {
      const worktreeDir = join(userDataDir, "worktrees", id);
      mkdirSync(worktreeDir, { recursive: true });
      seedTask(tasks, { id, title, repoId: REPO, status: "idle", worktreeDir });
      tasks.turns.recordReport(id, { text: "Looked it over." });
    }
    new CardStore(db).upsert({
      id: "card-hinge-oil",
      taskId: "hinge",
      author: "crewmate",
      meta: "hinge",
      priority: 20,
      title: "Which oil for the hinge?",
      body: "<p>Two oils would do.</p>",
      status: "ready",
      createdAt: Date.now(),
      actions: [
        { id: "thin", label: "Thin oil", default: true },
        { id: "thick", label: "Thick oil" },
      ],
    });
  } finally {
    db.close();
  }
  const knowledge = new KnowledgeService({
    dir: join(userDataDir, "knowledge"),
    projects: { list: () => [], get: () => undefined },
  });
  try {
    knowledge.directions.change({
      op: "add",
      id: "squash",
      text: DIRECTION,
      reason: "The captain set this direction.",
    });
  } finally {
    knowledge.close();
  }
}

/** The meter's crewmate, whose turn never ends. */
const keepsWorking: Scenario =
  () =>
  ({ isFirstmate, body }) =>
    !isFirstmate && body.includes(METER_ASK) && !body.includes("What kind of work is this?")
      ? { held: true }
      : undefined;

type Row = Record<string, unknown>;
type Context = Record<string, unknown>;

/** Ask, and read the contexts the first mate's requests carried for it, oldest first. */
async function ask(page: Page, provider: MockProviderServer, words: string) {
  const before = provider.requestBodies().length;
  await askFirstmate(page, words, 60_000);
  return provider
    .requestBodies()
    .slice(before)
    .flatMap((body) => {
      const context = servedContext(body);
      return context ? [{ body, context }] : [];
    });
}

const rowsOf = (context: Context, name: string) => (context[name] ?? []) as Row[];
const toolsOf = (body: string) => (JSON.parse(body) as { tools?: unknown }).tools;

test("a fold is followed by one compact context that keeps every instruction, and a new conversation gets it whole", async () => {
  const userDataDir = scratchDir("infinitary-fold-context-");
  seed(userDataDir);
  const provider = await startMockProvider({
    scenarios: [contextOverflow, renameTask, keepsWorking],
  });
  const seen: { step: string; contexts: Context[] }[] = [];
  const record = async (page: Page, step: string, words: string) => {
    const served = await ask(page, provider, words);
    seen.push({ step, contexts: served.map(({ context }) => context) });
    return served;
  };
  let launched: LaunchedApp | undefined;
  try {
    launched = await launchApp({ reuseMockProvider: provider, userDataDir });
    let { page } = launched;
    await expect.poll(() => provider.heldRequests(), { timeout: 30_000 }).toBe(1);
    const opening = (await record(page, "first", "hello"))[0];
    expect(opening?.context.delivery).toBe(inSeatCommands(DELIVERY_COMPLETE));
    expect(rowsOf(opening?.context ?? {}, "crew").map((row) => row.task_id)).toEqual(
      expect.arrayContaining(["meter", "gauge", "hinge"]),
    );

    // Together past what a fold keeps word for word (20,000 tokens), so there is something to
    // summarize; one message holds at most 20,000 characters.
    const log = "12:04 the tide gauge read 3.2 meters and held steady. ".repeat(350);
    for (let day = 1; day <= 6; day++)
      await record(page, `log ${day}`, `The tide log of day ${day}.\n${log}`);

    await record(page, "folding", `please ${CONTEXT_OVERFLOW_PROMPT_MARKER}`);
    await record(page, "after the fold", "what is open?");
    const later = seen
      .slice(seen.findIndex(({ step }) => step === "folding"))
      .flatMap(({ contexts }) => contexts);
    const at = later.findIndex((context) => context.delivery === inSeatCommands(DELIVERY_COMPACT));
    expect(at, "a compact context follows the fold").toBeGreaterThanOrEqual(0);
    const folded = later[at] as Context;
    expect(rowsOf(folded, "crew").map((row) => row.task_id)).toEqual(["meter"]);
    expect(rowsOf(folded, "crew_lines").map((row) => row.title)).toEqual(
      expect.arrayContaining(["Fix the gauge", "Oil the hinge"]),
    );
    expect(rowsOf(folded, "crew_lines").find((row) => row.title === "Oil the hinge")).toMatchObject(
      { waits_on: "its open card" },
    );
    expect(rowsOf(folded, "open_card_lines")).toEqual([
      expect.objectContaining({ card_id: "card-hinge-oil", title: "Which oil for the hinge?" }),
    ]);
    expect(rowsOf(folded, "open_ask_lines").length).toBeGreaterThan(0);
    expect(String(folded.recovery)).not.toContain("--index");
    const foldedBody = provider
      .requestBodies()
      .find((body) => servedContext(body)?.delivery === inSeatCommands(DELIVERY_COMPACT)) as string;

    // The first change after the fold sends the changed task's whole row; nothing else goes again.
    await record(page, "renaming", `${RENAME_TASK_MARKER} gauge: ${RENAMED}`);
    await record(page, "after the rename", "anything new?");
    const changes = seen
      .slice(seen.findIndex(({ step }) => step === "renaming"))
      .flatMap(({ contexts }) => contexts);
    expect(changes.every((context) => context.delivery === DELIVERY_CHANGES)).toBe(true);
    const gauge = changes
      .flatMap(({ crew }) => (crew as { changed?: Row[] } | undefined)?.changed ?? [])
      .filter((row) => row.task_id === "gauge");
    expect(gauge[0]).toMatchObject({ title: RENAMED, status: "idle", repo: "tidelab" });

    await launched.close();
    launched = undefined;
    launched = await launchApp({ reuseMockProvider: provider, userDataDir });
    page = launched.page;
    const restarted = (await record(page, "after a restart", "back after the restart?"))[0];
    expect(restarted?.context.delivery).toBe(inSeatCommands(DELIVERY_COMPLETE));
    expect(restarted?.context).not.toHaveProperty("crew_lines");
    await launched.close();
    launched = undefined;

    // With no conversation on record, the first mate starts a new one.
    const db = openDatabase(userDataDir);
    try {
      new SettingsStore(db).setFirstmateSessionFile(null);
    } finally {
      db.close();
    }
    launched = await launchApp({ reuseMockProvider: provider, userDataDir });
    const fresh = (await record(launched.page, "a new conversation", "hello again"))[0];
    if (!fresh) throw new Error("The new conversation sent no context.");
    expect(fresh.context.delivery).toBe(inSeatCommands(DELIVERY_COMPLETE));
    expect(fresh.context).not.toHaveProperty("recovery");
    for (const lines of Object.values(CONTEXT_LINES))
      expect(fresh.context).not.toHaveProperty(lines);

    // Every instruction the new conversation starts on was held after the fold.
    expect(servedInstructions(foldedBody)).toBe(servedInstructions(fresh.body));
    expect(toolsOf(foldedBody)).toEqual(toolsOf(fresh.body));
    expect(String(fresh.context.directions)).toContain(DIRECTION);
    for (const [name, value] of Object.entries(fresh.context)) {
      if (CONTEXT_TURN_ONLY.includes(name) || name.startsWith("open_asks")) continue;
      // How far each panel is drawn follows the window, which a relaunch draws anew.
      if (name === "surfaces") {
        expect(folded).toHaveProperty(name);
        continue;
      }
      if (name === "directions") {
        expect(readDirections(folded[name])).toEqual(readDirections(value));
        continue;
      }
      if (name === "project_scopes") {
        expect((folded[name] as { note: string }).note).toBe((value as { note: string }).note);
        expect(projectRows(folded)).toEqual(
          (value as { projects: Row[] }).projects.map((project) =>
            expect.objectContaining(project),
          ),
        );
        continue;
      }
      if (name === "repos") {
        const repoIds = (rows: Row[]) => rows.map((row) => String(row.repo_id)).sort();
        expect(repoIds([...rowsOf(folded, name), ...projectRows(folded)])).toEqual(
          repoIds(value as Row[]),
        );
        continue;
      }
      const lines = CONTEXT_LINES[name];
      if (!lines) {
        expect(folded[name], name).toEqual(value);
        continue;
      }
      const id = CONTEXT_LINE_IDS[name] ?? (CONTEXT_ROW_IDS[name] as string);
      const ids = (rows: Row[]) => rows.map((row) => String(row[id])).sort();
      expect(ids([...rowsOf(folded, name), ...rowsOf(folded, lines)]), name).toEqual(
        ids(value as Row[]),
      );
    }
  } finally {
    writeFileSync(test.info().outputPath("contexts.json"), JSON.stringify(seen, null, 2));
    await launched?.close();
    await provider.close();
  }
});
