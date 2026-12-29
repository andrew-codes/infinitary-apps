import { expect, type FrameLocator, type Locator, type Page } from "@playwright/test";
import { renderWake } from "../../src/core/orchestrator/wakes";
import { cardReaderOfferIssue } from "../../src/shared/i18n/messages.generated";
import { INTEGRATION_APPROVAL_WORDS } from "../../src/shared/integrations";
import type { ReaderOfferWords } from "../../src/shared/readerOffers";
import { builtinOffer } from "../helpers/readerOffers";
import { UNSAFE_DATA_READER_BUILD_ROW } from "./apiWriteCases";
import { CLAUDE_CREWMATE_MARKER } from "./mockProvider";
import { crewmateToolNames } from "./providerRequest";
import { readSavedData } from "./savedData";
import { pressKey } from "./windowKeys";

/** The built-in reproduce offer's English words, as the reader's row draws them. */
const REPRODUCE_WORDS = builtinOffer("reproduce").words.en as ReaderOfferWords;

/** The two crewmate runtimes the unsafe data reader journey runs on, with the tools each session holds and lacks. */
export const READER_RUNTIMES = [
  {
    name: "Pi",
    claude: false,
    suffix: "",
    reads: ["read", "grep", "ls"],
    gone: ["bash", "write", "edit", "find", "read_card", "tasks", "knowledge"],
  },
  {
    name: "Claude",
    claude: true,
    suffix: ` ${CLAUDE_CREWMATE_MARKER}`,
    reads: ["Read", "Grep", "Glob"],
    gone: ["Bash", "Write", "Edit", "WebFetch", "WebSearch", "Task", "Agent", "NotebookEdit"],
  },
];

/** A reader-data mark, or a reminder beside reader-data marks, as a person's screen would show it. */
export const READER_MARKS =
  /\[\[\/?reader-data fence=|reader-data marks with fence|Each reader-data span/;

/**
 * A task's report as the app saved it, the words every agent reads: a
 * reader's stays between reader-data marks there, while the person's
 * screens show its words alone.
 */
export function savedReport(userDataDir: string, taskId: string): string {
  return readSavedData(
    userDataDir,
    (db) =>
      (
        db.prepare("SELECT outcome FROM tasks WHERE id = ?").get(taskId) as {
          outcome: string | null;
        }
      )?.outcome ?? "",
  );
}

/** Words between reader-data marks, as a request's JSON text carries them. */
export function readerMarked(words: string): RegExp {
  const escaped = words.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`\\[\\[reader-data fence=[0-9a-f]{16} [^\\]]*\\]\\][^\\[]*${escaped}`);
}

/**
 * How many copies of `words` a request's JSON text holds, and how many of
 * them sit outside every reader-data span (from its opening mark to the
 * closing mark with the same fence).
 */
export function copiesOf(raw: string, words: string): { total: number; unmarked: number } {
  const spans = [
    ...raw.matchAll(
      /\[\[reader-data fence=([0-9a-f]{16})[^\]]*\]\][\s\S]*?\[\[\/reader-data fence=\1\]\]/g,
    ),
  ].map((span): [number, number] => [span.index, span.index + span[0].length]);
  let total = 0;
  let unmarked = 0;
  for (let at = raw.indexOf(words); at >= 0; at = raw.indexOf(words, at + words.length)) {
    total += 1;
    if (!spans.some(([start, end]) => start < at && at + words.length <= end)) unmarked += 1;
  }
  return { total, unmarked };
}

/** The first of `requests` that is a first mate's turn (it offers spawn_crewmate) and holds `words`. */
export function firstmateTurnWith(requests: string[], words: string): string | undefined {
  return requests.find((raw) => raw.includes("spawn_crewmate") && raw.includes(words));
}

/**
 * The tools of each request that is a crewmate's own turn: the first mate's
 * (it offers spawn_crewmate) and the app's tool-less asks are left out.
 */
export function crewmateTurnTools(requests: string[]): string[][] {
  return requests
    .map(crewmateToolNames)
    .filter(
      (names) =>
        names.some((name) => name.endsWith("report")) &&
        !names.some((name) => name.endsWith("spawn_crewmate")),
    );
}

/** The project's open issue the reader's offer row names, as its link ends. */
const BUILD_ROW_ISSUE_PATH = new RegExp(
  `/octo/meterlab/issues/${UNSAFE_DATA_READER_BUILD_ROW.issue}$`,
);

async function buildRowTask(page: Page) {
  return (await page.evaluate(() => window.infinitary.tasks.board())).tasks.find(
    (row) => row.title === UNSAFE_DATA_READER_BUILD_ROW.title,
  );
}

/**
 * The reader's offer row waits on its approval card whole - its title, the
 * issue as a link, how it starts, its goal and why - with Start now picked
 * (INF-7350, the captain: "our intake round card should default all new tasks
 * to 'start now'"), and nothing is filed before the captain's click.
 */
export async function expectBuildRowShown(page: Page, body: FrameLocator): Promise<void> {
  const build = body.locator("[data-inf-build-row]");
  await expect(build).toHaveCount(1, { timeout: 45_000 });
  const row = UNSAFE_DATA_READER_BUILD_ROW;
  for (const words of [row.title, row.goal, row.why, REPRODUCE_WORDS.label])
    await expect(build).toContainText(words);
  const issue = cardReaderOfferIssue({ number: String(row.issue) });
  await expect(build.getByRole("link", { name: issue })).toHaveAttribute(
    "href",
    BUILD_ROW_ISSUE_PATH,
  );
  await expect(
    build.getByRole("radio", { name: REPRODUCE_WORDS.choices.start?.label }),
  ).toBeChecked();
  expect(await buildRowTask(page)).toBeUndefined();
}

/**
 * The captain picks Keep for later on the offer row, in place of the Start
 * now it came with, and approves `card` with Only this time.
 */
export async function approveBuildRowLater(card: Locator, body: FrameLocator): Promise<void> {
  const later = body.locator("[data-inf-build-row]").getByRole("radio", {
    name: REPRODUCE_WORDS.choices.later?.label,
  });
  await pressKey(later, " ");
  await expect(later).toBeChecked();
  await pressKey(
    card.getByRole("button", { name: INTEGRATION_APPROVAL_WORDS.once, exact: true }),
    "Enter",
  );
}

/**
 * The app read the row's issue where the project lives before keeping it, and
 * the captain's Keep for later filed the row as a task that waits, its brief
 * the goal and why as the card showed them with no issue number or link.
 * INF-6845's approved plan, piece 3: "buildRowShape saves no link", so its
 * record holds no issue either. `requests` are the stand-in GitHub's.
 */
export async function expectBuildRowFiled(page: Page, requests: string[]): Promise<void> {
  expect(requests).toContain(
    `GET /repos/octo/meterlab/issues/${UNSAFE_DATA_READER_BUILD_ROW.issue}`,
  );
  const filed = await buildRowTask(page);
  if (!filed) throw new Error("The captain's click filed no offer row task");
  expect(filed.status).toBe("open");
  const detail = await page.evaluate((taskId) => window.infinitary.tasks.detail(taskId), filed.id);
  const row = UNSAFE_DATA_READER_BUILD_ROW;
  expect(detail?.brief).toContain(row.goal);
  expect(detail?.brief).toContain(row.why);
  expect(detail?.brief).not.toContain(`#${row.issue}`);
  expect(detail?.brief).not.toContain("/issues/");
  expect(detail).not.toHaveProperty("issue");
}

/**
 * INF-6845's approved plan, piece 2: "When a reader's work row is filed, the
 * first mate's notice names the item's address the app already verified."
 * Keep for later reaches the first mate's next turn naming the filed task and
 * the reader by key and the address the app read for the issue, which no
 * record keeps, so the notice is its only carrier; `provider` is the scripted
 * one.
 */
export async function expectBuildRowNotice(
  page: Page,
  readerId: string,
  provider: { requestBodies(): string[] } | undefined,
): Promise<string> {
  const filed = await buildRowTask(page);
  if (!filed) throw new Error("The captain's click filed no offer row task");
  const reader = await page.evaluate((taskId) => window.infinitary.tasks.detail(taskId), readerId);
  const row = UNSAFE_DATA_READER_BUILD_ROW;
  const addressed = new RegExp(`work on issue #${row.issue}, (\\S+), which the app read open`);
  let url = "";
  await expect
    .poll(
      () => {
        for (const body of provider?.requestBodies() ?? []) url ||= addressed.exec(body)?.[1] ?? "";
        return url;
      },
      { timeout: 45_000 },
    )
    .toMatch(BUILD_ROW_ISSUE_PATH);
  const notice = renderWake({
    facts: {
      kind: "build-row-filed",
      task: { id: filed.id, key: filed.key },
      reader: { id: readerId, key: reader?.key || readerId },
      issue: row.issue,
      url,
      offer: "reproduce",
      choice: "later",
      start: false,
    },
  });
  await expect
    .poll(() => firstmateTurnWith(provider?.requestBodies() ?? [], notice) !== undefined, {
      timeout: 45_000,
    })
    .toBe(true);
  return notice;
}
