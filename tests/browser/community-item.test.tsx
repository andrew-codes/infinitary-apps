import type { AddedPanelView } from "@shared/addedItems";
import * as m from "@shared/i18n/messages.generated";
import type { ListedLook, Listing } from "@shared/listings";
import { beforeAll, beforeEach, expect, test } from "vitest";
import { page, userEvent } from "vitest/browser";
import { useShellStore } from "../../src/renderer/src/app/store";
import { settingsPlaceState } from "../../src/renderer/src/plugins/point/settingsPlace";
import { type FakeBridge, fakeBridge } from "./bridge";
import { button, gone, shown } from "./devicesTab";
import { freshHome } from "./freshHome";
import { aboutIn, foundIn, type SharedList } from "./sharedList";
import { openSize, openWindow } from "./window";

/**
 * A shared item's page in Settings, Community (its approved plan: "open each
 * shared item on a page of its own", with what a runbook holds and a panel
 * reaches, "always drawn as text", versions with their days, the license, the
 * repository, Report, Add or Update and more by the same person; "Find, Added
 * and Mine open the page; Back and Escape return to the same row, scroll and
 * search words"; "Windows from before this change keep their answers").
 * What the home answers is given here; tests/e2e/community-lists.spec.ts opens
 * the pages of real files.
 */

const day = (version: string, listedOn: string) => ({
  version,
  commit: version.padEnd(40, "0").replaceAll(".", "a"),
  listedOn,
});
const item = (kind: Listing["kind"], id: string, change: Partial<Listing> = {}): Listing => ({
  id,
  kind,
  name: id.replaceAll("-", " "),
  description: `What ${id} is for.`,
  author: "ana-r",
  repository: "https://github.com/ana-r/desk",
  repositoryId: 123_456_789,
  folder: id,
  license: "MIT",
  versions: [day("1.0.0", "2026-12-20")],
  ...change,
});

const COACH = item("runbook", "study-coach", {
  name: "Study coach",
  versions: [
    day("0.1.0", "2026-08-31"),
    day("0.2.0", "2026-09-01"),
    day("0.3.0", "2026-10-02"),
    day("0.4.0", "2026-11-03"),
    day("0.5.0", "2026-12-04"),
    day("0.6.0", "2026-12-26"),
  ],
});
const CLOCK = item("panel", "tokyo-clock", { name: "Tokyo clock", author: "sam-r" });
const LISTED: SharedList = {
  state: "ready",
  readAt: Date.now(),
  listings: [
    COACH,
    CLOCK,
    item("panel", "older-clock", { author: "sam-r", versions: [day("1.2.0", "2026-12-21")] }),
    item("panel", "blocked-clock", { author: "lee-k" }),
    item("panel", "taken-clock", { author: "lee-k", withdrawn: { reason: "author" } }),
    // First listed before the coach, so the coach is among the newest Find opens on.
    ...Array.from({ length: 24 }, (_, at) =>
      item("runbook", `reading-notes-${at + 1}`, { versions: [day("1.0.0", "2026-08-01")] }),
    ),
  ],
  behind: ["older-clock"],
  blocked: ["blocked-clock"],
};

/** Words a hostile author could write; nothing of them may become a page's own markup. */
const HOSTILE = '<img src="x" onerror="alert(1)"> Asks ten questions.';
const QUIZ = "---\ndescription: quiz\n---\n\n<b>Ask one question at a time.</b>\n";
const COACH_LOOK: ListedLook = {
  state: "runbook",
  files: [
    { name: "guide.md", size: 27, text: "Ask what the exam covers.\n" },
    { name: "logo.png", size: 2048 },
    { name: "parts/score.html", size: 30, text: "<table>Right</table>\n" },
    { name: "skills/quiz/SKILL.md", size: QUIZ.length, text: QUIZ },
  ],
  inside: {
    guide: "an ask to learn a subject.",
    crew: {
      sections: [
        [
          { by: "kind", values: ["review"] },
          { by: "changes", values: ["lessons/*.md"] },
        ],
      ],
    },
    skills: [{ name: "quiz", file: "skills/quiz/SKILL.md", line: HOSTILE }],
    parts: ["parts/score.html"],
    panels: ["Study streak"],
    turnsOff: { id: "lessons", name: "Lessons" },
  },
  about: aboutIn(LISTED, "study-coach"),
};
const REACH: Extract<ListedLook, { state: "panel" }>["reach"] = {
  reads: ["tasks.board"],
  views: ["v_usage_v1"],
  integrations: [{ integration: "Linear", actions: ["list_issues"], why: "To count issues" }],
  storageBytes: 4096,
  moves: true,
  actions: ["theme"],
};

const active = () => document.activeElement as HTMLElement;
const door = async (id: string) =>
  (await shown(`[data-shared-item="${id}"] [data-shared-open]`)) as HTMLButtonElement;
const itemPage = (id: string) => shown(`[data-community-item="${id}"]`);
const inside = (root: Element, mark: string) =>
  root.querySelector(`[data-inside="${mark}"]`) as HTMLElement;
/** What a person reads there: a button also holds its hidden pending label. */
const words = (element: Element | null) => {
  const copy = element?.cloneNode(true) as Element | undefined;
  for (const hidden of copy?.querySelectorAll('[aria-hidden="true"]') ?? []) hidden.remove();
  return copy?.textContent;
};
const facts = (root: Element) =>
  [...root.querySelectorAll("dt")].map((term) => [
    term.textContent,
    words(term.nextElementSibling),
  ]);
const scroller = () => {
  let box = document.querySelector("[data-community]")?.parentElement ?? null;
  while (box && !/auto|scroll/.test(getComputedStyle(box).overflowY)) box = box.parentElement;
  if (!box) throw new Error("Nothing around Community scrolls");
  return box;
};

/** One window for the whole file, as `openWindow` draws it; each test opens Community anew. */
let bridge: FakeBridge;
let opened: string[] = [];
beforeAll(async () => {
  bridge = fakeBridge(freshHome());
  bridge.answer("inf:app:open-external", (url) => {
    opened.push(url);
    return { ok: true };
  });
  bridge.answer("inf:settings:listings:find", (ask) => foundIn(LISTED, ask));
  await openSize();
  await openWindow(bridge);
});
beforeEach(async () => {
  opened = [];
  useShellStore.getState().setView("home");
  await gone("[data-community]");
});
const looked = () => bridge.requests("inf:settings:listings:look").map(([id]) => id);
const look = (answers: Record<string, ListedLook>) =>
  bridge.answer(
    "inf:settings:listings:look",
    (id): ListedLook => answers[id] ?? { state: "refused", why: "unfetched" },
  );
async function openCommunity() {
  await userEvent.click(page.getByRole("button", { name: "Settings", exact: true }));
  await userEvent.click(page.getByRole("tab", { name: "Community", exact: true }));
  (await shown('[data-community-tab="find"]')).click();
}

test("a runbook's page says what its files hold, as text, and goes back to the row it was opened from", async () => {
  look({ "study-coach": COACH_LOOK });
  await openCommunity();
  const find = (await shown("[data-community-find]")) as HTMLInputElement;
  await userEvent.click(page.getByRole("button", { name: "Show all 25 runbooks", exact: true }));
  await userEvent.fill(find, "for");
  await expect
    .poll(() => document.querySelectorAll("[data-shared-item]").length)
    .toBeGreaterThan(10);
  const coach = await door("study-coach");
  coach.focus();
  scroller().scrollTop = 60;
  await userEvent.keyboard("{Enter}");
  const it = await itemPage("study-coach");
  await shown('[data-shared-details="runbook"]');
  expect(active().dataset.communityBack).toBe("");
  expect(scroller().scrollTop).toBe(0);
  expect(document.querySelector("[data-community-lists]")?.checkVisibility()).toBe(false);

  expect(facts(it)).toEqual([
    [m.communityGuideWhen(), "an ask to learn a subject."],
    [
      m.communityCrewWho(),
      `${m.communityCrewSkills()}${m.communityCrewCondition({ what: m.communityCrewKind(), values: m.settingsUsageKindReview() })}${m.communityCrewChanges({ files: "lessons/*.md" })}`,
    ],
    ["1 skill", `quiz ${HOSTILE}`],
    ["1 card part", "parts/score.html"],
    ["1 panel", "Study streak"],
    ["Turns off", "Lessons"],
    ["All files", "4 files"],
    ["Versions", expect.stringContaining("0.6.0")],
    ["License", "MIT"],
    ["Repository", "github.com/ana-r/desk"],
  ]);
  expect(it.querySelector("img")).toBeNull();
  // It holds a panel, which runs, so the page never says the runbook runs nothing.
  expect(it.querySelector("[data-inside-runs]")?.textContent).not.toBe(m.cardConsentGuidanceOnly());

  // A skill opens its own text; the reader's Escape is its own.
  const skill = button(inside(it, "skills"), `quiz ${HOSTILE}`);
  skill.focus();
  await userEvent.keyboard("{Enter}");
  expect((await shown("[data-runbook-reader]")).querySelector("pre")?.textContent).toBe(QUIZ);
  await userEvent.keyboard("{Escape}");
  await gone("[data-runbook-reader]");
  expect(it.isConnected).toBe(true);
  await expect.poll(active).toBe(skill);

  // Every file, with the ones that are no text named.
  const files = inside(it, "files");
  button(files, "4 files").click();
  await expect.poll(() => files.textContent).toContain("Not shown as text: logo.png (2 KB).");
  button(files, "guide.md");

  // The newest four versions with their days, then all.
  const versions = inside(it, "versions");
  const days = () => [...versions.querySelectorAll("p")].map((one) => one.textContent);
  expect(days()).toHaveLength(4);
  expect(days()[0]).toBe(m.communityVersionShared({ version: "0.6.0", day: "Dec 26, 2026" }));
  button(versions, "Show all 6 versions").click();
  await expect.poll(days).toHaveLength(6);
  expect(days()[5]).toBe(m.communityVersionShared({ version: "0.1.0", day: "Aug 31, 2026" }));

  // Another item by the same person opens in its place, and Back still returns to the first row.
  const more = await shown("[data-shared-more]");
  expect(more.querySelector('[data-shared-more-item="tokyo-clock"]')).toBeNull();
  (more.querySelector("[data-shared-more-item]") as HTMLElement).click();
  await gone('[data-community-item="study-coach"]');
  await shown("[data-community-item]");
  await userEvent.keyboard("{Escape}");
  await gone("[data-community-item]");
  expect(active()).toBe(coach);
  expect(scroller().scrollTop).toBe(60);
  expect(find.value).toBe("for");
  await shown('[data-settings-section="community"]');

  // By pointer, Back does the same.
  await userEvent.click(coach);
  await itemPage("study-coach");
  await userEvent.click(page.getByRole("button", { name: "Back to Find", exact: true }));
  await gone("[data-community-item]");
  await expect.poll(active).toBe(coach);
});

test("a panel's page says what it reaches, and Update and Report act on it", async () => {
  look({
    "tokyo-clock": { state: "panel", reach: REACH, about: aboutIn(LISTED, "tokyo-clock") },
    "older-clock": { state: "panel", reach: REACH, about: aboutIn(LISTED, "older-clock") },
  });
  bridge.answer("inf:settings:listings:add", () => ({ state: "refused", why: "moved" }) as const);
  bridge.answer("inf:settings:added:update", { went: "refused" });
  await openCommunity();
  (await door("tokyo-clock")).click();
  let it = await itemPage("tokyo-clock");
  await shown('[data-shared-details="panel"]');
  expect(facts(it)).toEqual([
    ["Reads", "Your tasks and the tokens each task used"],
    ["Uses", "Linear: list_issues. Why, in its words: “To count issues”"],
    ["Moves", "Your tasks when you click: queue, start and drop"],
    ["Changes", m.panelChangeTheme()],
    ["Keeps", "Up to 4 KB of data of its own"],
    ["Version", expect.stringContaining("Dec 20, 2026")],
    ["License", "MIT"],
    ["Repository", "github.com/ana-r/desk"],
  ]);
  button(it, "github.com/ana-r/desk").click();
  button(it, "Report Tokyo clock").click();
  await expect
    .poll(() => opened)
    .toEqual([
      `https://github.com/ana-r/desk/tree/${CLOCK.versions[0]?.commit}/tokyo-clock`,
      "https://github.com/infinitary-labs/infinitary-apps/issues/new?template=listing-report.yml&listing=tokyo-clock&version=1.0.0",
    ]);

  // Add says why nothing is asked on the page itself, and keeps its focus.
  const add = button(it, "Add Tokyo clock");
  add.focus();
  await userEvent.keyboard("{Enter}");
  await expect
    .poll(() => it.querySelector('[role="alert"]')?.textContent)
    .toBe(m.communityWhyMoved());
  await expect.poll(active).toBe(add);

  (it.querySelector('[data-shared-more-item="older-clock"]') as HTMLElement).click();
  it = await itemPage("older-clock");
  button(it, "Update older clock to version 1.2.0").click();
  await expect
    .poll(() => it.querySelector('[role="alert"]')?.textContent)
    .toBe(m.settingsAddedUpdateFailed());
  expect(bridge.requests("inf:settings:added:update")).toEqual([["older-clock"]]);
});

test("a page says why nothing is shown: blocked, unreadable, or taken back", async () => {
  const taken: AddedPanelView = {
    title: "taken clock",
    added: {
      id: "taken-clock",
      author: "lee-k",
      source: "https://github.com/ana-r/desk/taken-clock",
      version: "1.0.0",
      commit: "a".repeat(40),
      withdrawn: "author",
    },
  };
  bridge.answer("inf:settings:added-panels:get", [taken]);
  look({
    "taken-clock": { state: "refused", why: "withdrawn", about: aboutIn(LISTED, "taken-clock") },
  });
  await openCommunity();

  // One its organization blocks is never fetched.
  const before = looked().length;
  (await door("blocked-clock")).click();
  const blocked = await itemPage("blocked-clock");
  expect(blocked.querySelector('[data-shared-details="refused"]')?.textContent).toBe(
    m.settingsPolicyBlocked(),
  );
  expect(blocked.querySelector('[aria-label="Add blocked clock"]')).toBeNull();
  await userEvent.keyboard("{Escape}");
  await gone("[data-community-item]");
  expect(looked()).toHaveLength(before);

  // Files that did not come can be asked for again; the button goes, so Back takes its focus.
  (await door("tokyo-clock")).click();
  const failed = await shown('[data-shared-details="refused"]');
  expect(failed.textContent).toContain("Its files could not be fetched. Try again later.");
  look({
    "tokyo-clock": { state: "panel", reach: REACH, about: aboutIn(LISTED, "tokyo-clock") },
    "taken-clock": { state: "refused", why: "withdrawn", about: aboutIn(LISTED, "taken-clock") },
  });
  button(failed, "Try again").click();
  await shown('[data-shared-details="panel"]');
  expect(active().dataset.communityBack).toBe("");
  await userEvent.keyboard("{Escape}");

  // One taken back opens from Added, offers no Add and no Try again, and Escape returns there.
  await userEvent.click(page.getByRole("tab", { name: "Added", exact: true }));
  const title = button(await shown('[data-setting="community-added-taken-clock"]'), "taken clock");
  title.focus();
  await userEvent.keyboard("{Enter}");
  const it = await itemPage("taken-clock");
  await shown('[data-shared-details="refused"]');
  expect(it.textContent).toContain("by lee-k");
  expect(it.querySelector('[aria-label="Add taken clock"]')).toBeNull();
  expect([...it.querySelectorAll("button")].map((one) => one.textContent)).not.toContain(
    "Try again",
  );
  await userEvent.keyboard("{Escape}");
  await gone("[data-community-item]");
  expect(active()).toBe(title);
  await shown('[data-community-panel="added"]:not([hidden])');
});

test("a first mate's computer from before item pages still shows the files and what the row knew", async () => {
  look({
    "study-coach": { state: "runbook", files: [{ name: "guide.md", size: 3, text: "ok\n" }] },
  });
  await openCommunity();
  (await door("study-coach")).click();
  const it = await itemPage("study-coach");
  await shown('[data-shared-details="runbook"]');
  button(inside(it, "files"), "guide.md");
  expect(inside(it, "versions").textContent).toBe("0.6.0");
  expect(inside(it, "skills")).toBeNull();
  expect(it.querySelector("[data-shared-more]")).toBeNull();

  // A place that opens Community's list shows the list, not the page left there.
  useShellStore.setState(settingsPlaceState({ section: "community", item: "community-panels" }));
  await gone("[data-community-item]");
  await shown("[data-community-lists]");
});
