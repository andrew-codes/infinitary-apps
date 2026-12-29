import { readFileSync } from "node:fs";
import { join } from "node:path";
import vm from "node:vm";
import { computeNextFire } from "@core/orchestrator/scheduleTimes";
import type { AutomationList } from "@shared/automation";
import type { ListedAddAnswer, ListingsView } from "@shared/listings";
import type { RunbookView } from "@shared/runbooks";
import { expect, test, vi } from "vitest";
import { startPhoneHome } from "./helpers/phoneHome";
import {
  morningSpec,
  PHONE_ADDED_RUNBOOK,
  PHONE_PROJECT_RUNBOOKS,
  PHONE_SETTINGS_ACCOUNTS,
  PHONE_SETTINGS_PROJECTS,
  PHONE_SHARED,
} from "./helpers/phoneSettings";
import { scratchDir } from "./helpers/scratchDirs";

// INF-3563 puts Intelligence, Automation, Usage, Projects and Runbooks in the phone's Settings, each
// saying what the computer holds in the computer's own words: the phone reads the computer's answers
// and hands them to one script built from the computer's own row rules (docs/ios.md, "Settings pages
// in the computer's words"). This file owns that composition: the answers a paired phone may ask for,
// as they travel, become the pages the plan describes.
// Fixture: the phone check's own stand-in computer (tests/helpers/phoneSettings.ts), every answer read
// as a paired phone reads it, over the published contract, so an answer a phone may not ask refuses
// here. The script is the written file the phone ships, run with nothing but the language itself,
// as the phone runs it.
// Budget: one local TLS home with two small git folders and a paired client, and the first mate's turn
// on the reminder, which starts only after the inbox's fixed 3 s gathering window; the Mac's fastest
// of ten runs took 5.8 s and its slowest 10.0 s.
const HOME = "Test Mac mini";

// What this file reads of each page the script answers (src/renderer/src/settings/phonePages.ts owns the whole).
type Fact = { term: string; value: string; lines?: string[] };
type Choice = { value: string };
type PhoneIntelligence = {
  summary: string;
  groups: {
    rows: {
      id: string;
      signIn?: string;
      state?: { text: string };
      meters: { label: string; text: string; reset?: string; stale: boolean }[];
    }[];
  }[];
};
type PhoneAutomation = {
  summary: string;
  rules: {
    title: string;
    when: string;
    next: { term?: string; value: string };
    action?: { id: string };
  }[];
  pauseAll: { enabled: boolean };
};
type PhoneRule = {
  id: string;
  facts: Fact[];
  action?: { id: string };
  review?: { facts: Fact[] };
  history: { runs: { prompt: string }[] };
};
type PhoneUsage = {
  summary: string;
  empty?: unknown;
  readouts: { value: string }[];
  daily: { bars: unknown[] };
  where: { rows: { name: string; depth: number }[] };
};
type PhoneProjects = {
  summary: string;
  projects: {
    id: string;
    delivery: { choices: Choice[] };
    decisionCards?: { choices: (Choice & { label: string })[] };
  }[];
};
type PhoneRunbooks = {
  summary: string;
  groups: {
    label: string;
    books: {
      id: string;
      enabled: boolean;
      from?: string;
      notes?: string[];
      apply?: { commit: string; label: string };
    }[];
  }[];
};
type PhoneCommunity = {
  summary: string;
  shared?: {
    none?: string;
    sections: {
      id: string;
      label: string;
      items: { id: string; name: string; by: string; add?: unknown; error?: string }[];
    }[];
  };
  notice?: { text: string; retry?: string };
  links: { rows: { id: string; line: string; url: string }[] };
};

test("the phone's Settings pages say what the computer holds, in the computer's words", async () => {
  vi.stubEnv("PI_OFFLINE", "1");
  for (const name of ["INFINITARY_CONNECTION_LOOPBACK_PORT", "INFINITARY_DNS_SD"])
    vi.stubEnv(name, process.env[name]);
  const home = await startPhoneHome(scratchDir("infinitary-phone-settings-"), undefined, {
    settings: true,
  });
  try {
    const context = vm.createContext({});
    vm.runInContext(
      readFileSync(
        join(import.meta.dirname, "../ios/Infinitary/InfinitaryApp/SettingsWords.generated.js"),
        "utf8",
      ),
      context,
    );
    const build = vm.runInContext("PhoneSettingsWords.page", context) as (
      name: string,
      input: string,
    ) => string;
    const page = <Page>(name: string, input: unknown) =>
      JSON.parse(build(name, JSON.stringify(input))) as Page;

    const pages = await home.asPhone(async (ask) => {
      const read = async <Value = unknown>(channel: string, args: unknown[] = []) => {
        const line = await ask(channel, args);
        if (line.ok !== true) throw new Error(`${channel}: ${JSON.stringify(line)}`);
        return line.value as Value;
      };
      const now = Date.now();
      const list = await read<AutomationList>("inf:automation:list");
      const projects = await read("inf:projects:list");
      const books = await read<RunbookView[]>("inf:settings:runbooks:get");
      const usage = await read("inf:usage:summary", [{ period: "30d", scope: "all" }]);
      const rules: Record<string, PhoneRule> = {};
      for (const rule of list.rules) {
        const { dates } = await read<{ dates: number[] }>("inf:automation:preview", [rule.spec]);
        rules[rule.name ?? rule.id] = page<PhoneRule>("automationRule", {
          rule,
          dates,
          runs: await read("inf:automation:history", [rule.id]),
          projects,
          integrations: null,
          home: HOME,
          now,
        });
      }
      // Community, as the phone asks it: the list once the page is opened, and Add on two of its items.
      const shared = await read<ListingsView>("inf:settings:listings:get", [true]);
      const { starred } = await read<{ starred: boolean }>("inf:star:get");
      const lost = await read<ListedAddAnswer>("inf:settings:listings:add", [PHONE_SHARED.lost]);
      const recap = await read<ListedAddAnswer>("inf:settings:listings:add", [PHONE_SHARED.recap]);
      const cards = await read<{ id: string; title: string }[]>("inf:cards:list");
      const community = (change: Record<string, unknown>) =>
        page<PhoneCommunity>("community", {
          view: shared,
          reach: "ready",
          asking: false,
          failed: false,
          starred,
          words: "",
          shown: {},
          refused: {},
          home: HOME,
          now,
          ...change,
        });
      return {
        books,
        rules,
        usage,
        community,
        lost,
        recap,
        cards,
        intelligence: page<PhoneIntelligence>("intelligence", {
          accounts: await read("inf:accounts:list"),
          snapshot: await read("inf:quota:snapshot"),
          providers: await read("inf:auth:providers"),
          devices: [],
          firstmateAccount: await read("inf:settings:firstmate-account:get"),
          home: HOME,
          now,
        }),
        automation: page<PhoneAutomation>("automation", { list, home: HOME }),
        tokens: page<PhoneUsage>("usage", { summary: usage, unit: "tokens", home: HOME }),
        dollars: page<PhoneUsage>("usage", { summary: usage, unit: "usd", home: HOME }),
        projects: page<PhoneProjects>("projects", {
          repos: await read("inf:repos:list"),
          projects,
          folder: (await read<{ path: string }>("inf:repos:folder")).path,
          devices: null,
          home: HOME,
        }),
        runbooks: page<PhoneRunbooks>("runbooks", { books, home: HOME }),
      };
    });

    const { intelligence } = pages;
    expect(intelligence.summary).toBe("4 accounts · 1 needs a sign-in");
    expect(intelligence.groups).toHaveLength(1);
    const [personal, work, team, metered] = intelligence.groups[0]?.rows ?? [];
    expect([personal?.id, work?.id, team?.id, metered?.id]).toEqual(
      Object.values(PHONE_SETTINGS_ACCOUNTS),
    );
    expect(personal).toMatchObject({
      provider: "Codex",
      name: "Personal",
      sub: "Plus · ada@example.com",
      dot: "ok",
      verdict: { tone: "ok" },
    });
    expect(personal?.meters.map(({ label, text, reset }) => [label, text, reset])).toEqual([
      ["session", "74%", "resets in 2h"],
      ["weekly", "62%", "resets in 3d"],
    ]);
    expect(personal?.signIn).toBeUndefined();
    expect(work).toMatchObject({ name: "Work", dot: "danger", meters: [] });
    expect(work?.signIn).toBe(`Sign in on ${HOME}.`);
    expect(team).toMatchObject({ provider: "Grok", dot: "warn", verdict: { tone: "warn" } });
    expect(team?.meters).toMatchObject([{ text: "57%", stale: true }]);
    // INF-10022: a pay-per-use account with no allowance reader says its month, its replies with no price counted.
    expect(metered?.state?.text).toBe(
      "API key set · Infinitary doesn't read the allowance for this provider. About $0.0036 this month, estimated · 1 reply had no price",
    );

    // Automation: each rule's state and the one thing the phone may do to it.
    const { automation, rules } = pages;
    expect(automation.summary).toBe("1 active · 1 paused");
    expect(automation.rules.map((rule) => [rule.title, rule.action?.id])).toEqual([
      ["Morning summary", "pause"],
      ["Check for outdated packages", "resume"],
      ["Friday wrap-up", "review"],
      ["Release notes reminder", undefined],
    ]);
    // Each row says its schedule, then its next run under its term, or its state alone when it has none.
    expect(automation.rules.map((rule) => rule.when)).toEqual([
      "Every day at 8:00 AM",
      "Mondays at 9:30 AM",
      "Fridays at 4:00 PM",
      expect.stringMatching(/^Once, /),
    ]);
    expect(automation.rules.map((rule) => rule.next)).toEqual([
      { term: "Next run", value: expect.stringMatching(/^\w+, \w+ \d+, /) },
      { value: "Paused" },
      { value: "Draft" },
      { value: "Done" },
    ]);
    expect(automation.pauseAll.enabled).toBe(true);
    const fact = (rule: PhoneRule | undefined, term: string) =>
      rule?.facts.find((one) => one.term === term)?.value;
    // A rule's project is named as the computer's Automation names it.
    expect(fact(rules["Morning summary"], "Project")).toBe("Website");
    // A rule that is on names its next run; one that is not leaves that to its state.
    expect(fact(rules["Morning summary"], "Next run")).toMatch(/^\w+, \w+ \d+, /);
    expect(fact(rules["Check for outdated packages"], "Next run")).toBeUndefined();
    // A draft turns on only after the computer's review: what it will do, and the next times it runs.
    const draft = rules["Friday wrap-up"];
    expect(draft?.action?.id).toBe("review");
    expect(draft?.review).toMatchObject({
      canTurnOn: true,
      save: { id: draft?.id, name: "Friday wrap-up", enable: true },
    });
    expect(draft?.review?.facts.find((one) => one.term === "Next runs")?.lines).toHaveLength(3);
    expect(rules["Morning summary"]?.review).toBeUndefined();
    // A rule that ran shows the run, with the prompt as the first mate got it.
    const [run] = rules["Release notes reminder"]?.history.runs ?? [];
    expect(rules["Release notes reminder"]?.history.runs).toHaveLength(1);
    expect(run?.prompt).toMatch(
      /^Remind me to send the release notes\. It is \w+, \w+ \d+, \d{4} /,
    );
    // A rule that ran once names that one time in its prompt, with nothing left to fill in.
    expect(fact(rules["Release notes reminder"], "Your first mate gets")).toBe(run?.prompt);
    expect(rules["Morning summary"]?.history.runs).toEqual([]);

    const { tokens, dollars } = pages;
    // Three models: the two the fixture booked, and the first mate's own, booked with no tokens by
    // its turn on the reminder, which fails on the invented sign-in and ends before the phone reads.
    expect(tokens.readouts.map((readout) => readout.value)).toEqual(["19.00M", "8", "3"]);
    expect(dollars.readouts[0]?.value).toBe("$29.54");
    expect(tokens.empty).toBeUndefined();
    expect(tokens.daily.bars).toHaveLength(30);
    expect(tokens.where.rows.filter((row) => row.depth === 0).map((row) => row.name)).toEqual([
      "First mate",
      "Field notes",
      "Website",
      "Other work",
    ]);

    // Projects: each project's standing choices; one that lives only on the computer merges there.
    const { projects } = pages;
    expect(projects.summary).toBe("2 projects");
    const project = (id: string) => projects.projects.find((one) => one.id === id);
    expect(project(PHONE_SETTINGS_PROJECTS.website)).toMatchObject({
      name: "Website",
      delivery: { value: "direct-pr" },
      asks: { asksFirst: true, fixed: false },
      // Every project starts at Ask me (the approved plan for issue #287).
      decisionCards: { value: "ask" },
      // On until a person turns it off, its tooltip saying both (the approved plan for issue #1391).
      mergeNotes: {
        title: "Show a note when work merges on its own",
        info: "On, work that merges on its own leaves you a note about what changed. Off, it leaves none: the merge shows in Activity and on its task. Anything that fails or needs you comes as a card either way.",
        on: true,
      },
      rigor: { value: "standard" },
      cost: { value: "follow" },
    });
    expect(
      project(PHONE_SETTINGS_PROJECTS.website)?.decisionCards?.choices.map(
        (choice) => choice.label,
      ),
    ).toEqual(["Ask me", "Recommend defaults", "Decide automatically"]);
    expect(
      project(PHONE_SETTINGS_PROJECTS.website)?.delivery.choices.map((choice) => choice.value),
    ).toEqual(["local-only", "direct-pr"]);
    expect(
      project(PHONE_SETTINGS_PROJECTS.app)?.delivery.choices.map((choice) => choice.value),
    ).toEqual(["local-only"]);

    const { runbooks, books } = pages;
    expect(books.length).toBeGreaterThan(0);
    expect(
      runbooks.groups.flatMap((group) => group.books.map((book) => [book.id, book.enabled])),
    ).toEqual(books.map((book) => [book.id, book.enabled]));
    const on = books.filter((book) => book.enabled).length;
    expect(runbooks.summary).toContain(`${on} on`);
    // INF-14675's approved plan, part 1, done-when 7: a project's own runbooks are a group of their
    // own, each naming its repository and commit, and one whose change waits carries Apply at it.
    const waiting = books.find((book) => book.id === PHONE_PROJECT_RUNBOOKS.release)?.project;
    const commit = waiting?.waiting?.commit ?? "";
    expect(commit).toMatch(/^[0-9a-f]{40}$/);
    expect(runbooks.groups.at(-1)?.label).toBe("From your projects: Website");
    const [release, review] = runbooks.groups.at(-1)?.books ?? [];
    expect(release).toMatchObject({
      id: PHONE_PROJECT_RUNBOOKS.release,
      enabled: true,
      from: `From Website at ${waiting?.commit?.slice(0, 7)}`,
      notes: [
        `Its folder changed at ${commit.slice(0, 7)} in a change you did not merge. The version you added serves until you apply this change.`,
        ".infinitary/runbooks/release/crew.md changed",
        // Apply on the phone serves this text, so the phone shows it, as the desktop does.
        "Before\nTag each release from main.\n",
        "After\nTag each release from main after its checks pass.\n",
      ],
      apply: { commit, label: "Apply" },
    });
    expect(review).toMatchObject({ id: PHONE_PROJECT_RUNBOOKS.review, enabled: false });
    expect(review).not.toHaveProperty("apply");

    // INF-17153's approved plan, "Community on the phone apps": what people share, each row with its
    // name, author, version and description, then the project's pages.
    const { community, lost, recap, cards } = pages;
    const open = community({});
    expect(open.summary).toBe("Runbooks and panels people share");
    expect(open.notice).toBeUndefined();
    expect(open.shared?.sections).toMatchObject([
      {
        label: "Runbooks",
        items: [
          {
            id: PHONE_SHARED.recap,
            name: "Evening recap",
            by: "by ana-r · v1.0.0",
            description: "Gathers what each task did today into one evening note.",
            add: { label: "Add", name: "Add Evening recap" },
          },
          { id: PHONE_ADDED_RUNBOOK, name: "Standup notes", state: "Added" },
        ],
      },
      { label: "Panels", items: [{ name: "Tokyo clock" }, { name: "World clocks" }] },
    ]);
    expect(open.links.rows.map((row) => [row.id, new URL(row.url).host])).toEqual([
      ["github", "github.com"],
      ["discord", "discord.gg"],
      ["x", "x.com"],
    ]);
    const names = (from: PhoneCommunity) =>
      from.shared?.sections.flatMap((one) => one.items.map((item) => item.name));
    expect(names(community({ words: "tokyo CLOCK" }))).toEqual(["Tokyo clock"]);
    expect(community({ words: "abacus" }).shared).toMatchObject({
      none: "Nothing shared matches “abacus”.",
      sections: [],
    });
    // Add puts up the consent card the first mate's computer raises, and adds nothing itself.
    const card = recap.state === "asking" ? recap.cardId : undefined;
    expect(cards.find((one) => one.id === card)?.title).toBe("Add Evening recap?");
    expect(lost).toEqual({ state: "refused", why: "unfetched" });
    const refused = community({ refused: { [PHONE_SHARED.lost]: "unfetched" } });
    expect(refused.shared?.sections[1]?.items[1]).toMatchObject({
      id: PHONE_SHARED.lost,
      error: "Its files could not be fetched. Try again later.",
    });
    // The links need no computer: they stand with nothing read, whatever is between the phone and the list.
    for (const [reach, says] of [
      ["away", `${HOME} is out of reach. What people share shows once it is back.`],
      ["older", `Update Infinitary on ${HOME} to see what people share.`],
      ["sample", undefined],
    ] as const) {
      const bare = community({ view: null, reach });
      expect(bare.links, reach).toEqual(open.links);
      expect(bare.notice?.text, reach).toBe(says);
      expect(names(bare) ?? [], reach).toEqual([]);
    }
    // Out of reach, what was read stays and the page says why nothing can be added.
    const away = community({ reach: "away" });
    expect(names(away)).toEqual(names(open));
    expect(away.notice).toEqual({
      text: `${HOME} is out of reach, so nothing can be added now.`,
    });
    // INF-17593's goal: in Arabic the app's own lines read right to left even when they open with a
    // Latin word. iOS gives a line the direction of its first letter, here the M of 19.00M, so the
    // script leads the line with a right-to-left mark; a figure with no Arabic in it takes none.
    vm.runInContext('PhoneSettingsWords.language("ar")', context);
    const arabic = page<PhoneUsage>("usage", { summary: pages.usage, unit: "tokens", home: HOME });
    expect(arabic.summary).toBe("\u200F19.00M رمز · آخر 30 يومًا");
    expect(arabic.readouts[0]?.value).toBe("19.00M");
  } finally {
    await home.close();
    vi.unstubAllEnvs();
  }
}, 20_000);

test("the Morning summary's next run is at least three hours off, whenever the home starts", () => {
  const HOUR = 3_600_000;
  // A winter and a summer day, so Los Angeles' daylight saving time is covered, every five minutes.
  for (const day of [Date.UTC(2026, 11, 26), Date.UTC(2027, 6, 1)]) {
    for (let now = day; now < day + 24 * HOUR; now += 5 * 60_000) {
      const spec = morningSpec(now);
      expect(spec).toMatchObject({ hour: 8, minute: 0 });
      expect(computeNextFire(spec, now) - now, new Date(now).toISOString()).toBeGreaterThanOrEqual(
        3 * HOUR,
      );
    }
  }
});
