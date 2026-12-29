import { existsSync, readdirSync } from "node:fs";
import type { ListedFound } from "@shared/listings";
import { type ManagedPolicy, UNMANAGED } from "@shared/managedPolicy";
import { describe, expect, it, vi } from "vitest";
import {
  authorDesk,
  DESK,
  itemFiles,
  listed,
  listedHarness,
} from "../../../tests/helpers/listedAdds";
import { installSources } from "../../../tests/helpers/pluginInstallerHarness";
import { communityLists } from "./communityLists";
import { consentCardId } from "./pluginInstaller";

vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

// INF-17153's approved plan, part "community-lists": rows from the index read, "a runbook's files as
// text or a panel's reach", Add raising "the same consent card as asking the first mate", "already
// added" and "Blocked by your organization", through the real installer. Which commit a look shows is
// listedAdd.bounded.test.ts's. INF-19239's approved plan: Find answers "each with added, blocked, mine
// and update state".
async function community(
  policy: { now: ManagedPolicy } = { now: UNMANAGED },
  made: Parameters<typeof communityLists>[0]["made"] = {
    items: async () => [],
    login: () => undefined,
  },
) {
  const desk = authorDesk();
  const h = await listedHarness(desk.dir, { policy: () => policy.now });
  const lists = communityLists({
    listings: h.listings,
    installer: h.installer,
    records: h.records,
    made,
    policy: () => policy.now,
  });
  return { desk, h, lists };
}

/** How each found row stands, as Find draws it. */
const stands = ({ rows }: ListedFound) =>
  Object.fromEntries(
    rows.map(({ id, added, blocked, mine, update }) => [id, { added, blocked, mine, update }]),
  );

describe("Community's lists", () => {
  it("shows a runbook's files as text and what a panel's files reach, and keeps nothing", async () => {
    const { desk, h, lists } = await community();
    try {
      const notes = desk.commit("standup-notes", {
        ...itemFiles("runbook", "standup-notes", "1.0.0", "x"),
        "logo.png": "\u0089PNG\u0000",
        "parts/morning.md": "# Morning\n",
      });
      const clock = desk.commit("tokyo-clock", itemFiles("panel", "tokyo-clock", "1.0.0", "x"));
      h.list(
        listed("runbook", "standup-notes", [["1.0.0", notes]]),
        listed("panel", "tokyo-clock", [["1.0.0", clock]], {
          description: "Reads nothing of yours.",
        }),
      );
      const look = await lists.look("standup-notes");
      expect(look.state === "runbook" && look.files.map((file) => [file.name, file.text])).toEqual([
        ["crew.md", "End each report with a line for the notes.\n"],
        ["guide.md", "Gather yesterday.\n"],
        ["logo.png", undefined],
        ["mark.txt", "x"],
        ["parts/morning.md", "# Morning\n"],
        ["runbook.json", itemFiles("runbook", "standup-notes", "1.0.0", "x")["runbook.json"]],
      ]);
      expect(await lists.look("tokyo-clock")).toMatchObject({
        state: "panel",
        reach: { reads: ["tasks.board"], moves: false },
      });
      expect(h.cards()).toEqual([]);
      expect(h.records.get("standup-notes")).toBeUndefined();
      expect(h.records.get("tokyo-clock")).toBeUndefined();
      const staging = h.paths.pluginsStagingDir;
      expect(
        existsSync(staging) ? readdirSync(staging).filter((n) => n.startsWith(".look")) : [],
      ).toEqual([]);
    } finally {
      h.personal.dispose();
    }
  });

  it("adds through the card asking the first mate raises, and then says it is added", async () => {
    const { desk, h, lists } = await community();
    try {
      const clock = desk.commit("tokyo-clock", itemFiles("panel", "tokyo-clock", "1.0.0", "x"));
      h.list(listed("panel", "tokyo-clock", [["1.0.0", clock]]));
      const card = () => h.cards().find((one) => one.id === consentCardId("tokyo-clock"));
      const told = ({ title, meta, body, actions }: NonNullable<ReturnType<typeof card>>) => ({
        title,
        meta,
        body,
        actions,
      });
      await h.installer.install({ source: "listed", spec: "tokyo-clock" });
      const asked = card();
      h.supervisor.cardActions.act(consentCardId("tokyo-clock"), "decline");
      await h.settled();
      expect(card()).toBeUndefined();

      expect(await lists.add("tokyo-clock")).toEqual({
        state: "asking",
        cardId: "card-plugin-tokyo-clock",
      });
      const pressed = card();
      if (!asked || !pressed) throw new Error("no consent card was raised");
      expect(told(pressed)).toEqual(told(asked));
      expect((await lists.view(false)).added).toEqual([]);
      h.supervisor.cardActions.act(consentCardId("tokyo-clock"), "add");
      await h.settled();
      expect((await lists.view(false)).added).toEqual(["tokyo-clock"]);
      expect(h.records.view("tokyo-clock")?.commit).toBe(clock);
      const second = desk.commit("tokyo-clock", itemFiles("panel", "tokyo-clock", "1.1.0", "x"));
      const both: [string, string][] = [
        ["1.0.0", clock],
        ["1.1.0", second],
      ];
      expect(stands(await lists.find({ words: "" }))).toEqual({ "tokyo-clock": { added: true } });
      h.list(listed("panel", "tokyo-clock", both));
      // A key typed reads the list as it was; opening Find asks for the newest.
      expect(stands(await lists.find({ words: "" }))).toEqual({ "tokyo-clock": { added: true } });
      expect(await lists.find({ words: "", read: "newest" })).toMatchObject({
        shared: { panel: 1, runbook: 0 },
        rows: [{ version: "1.1.0", commit: second, added: true, update: "1.1.0" }],
      });
      h.list(listed("panel", "tokyo-clock", [["1.0.0", clock]]));
      await lists.view(true);
      expect(await lists.add("tokyo-clock")).toEqual({ state: "added" });

      // Another author's listing under the id is not the one added, and says the name is taken.
      h.list(
        listed("panel", "tokyo-clock", [["1.0.0", clock]], {
          repository: "https://github.com/sam-r/desk",
          repositoryId: 987_654_321,
          author: "sam-r",
        }),
      );
      expect((await lists.view(true)).added).toEqual([]);
      const other = desk.commit("tokyo-clock", itemFiles("panel", "tokyo-clock", "1.1.0", "y"));
      h.list(
        listed("panel", "tokyo-clock", [["1.1.0", other]], {
          repository: "https://github.com/sam-r/desk",
          repositoryId: 987_654_321,
          author: "sam-r",
        }),
      );
      expect(await lists.add("tokyo-clock")).toEqual({ state: "refused", why: "taken" });
    } finally {
      h.personal.dispose();
    }
  });

  // The approved plan for an item's page: "each skill with its line and its text, its card parts
  // and panels, the built-in it turns off", read "from the listed commit", as adding it serves them.
  it("says what a runbook holds from its files at the listed commit, as adding it then serves", async () => {
    const { desk, h, lists } = await community();
    try {
      const replaced = h.books.builtins().find(({ id }) => h.books.isOn(id));
      if (!replaced) throw new Error("no built-in runbook is on");
      const skill = "---\ndescription: Asks three questions.\n---\n\nAsk, then wait.\n";
      const commit = desk.commit("standup-notes", {
        "runbook.json": JSON.stringify({
          id: "standup-notes",
          name: "Standup notes",
          description: "Holds forty skills and no panels.",
          author: "Ana",
          version: "1.0.0",
          firstmate: "guide.md",
          firstmateWhen: "When someone asks for a note",
          crew: { file: "crew.md", when: { kind: ["review"] } },
          skills: "skills",
          parts: "parts",
          panels: ["panels/clock"],
          replaces: replaced.id,
        }),
        "guide.md": "Gather yesterday.\n",
        "crew.md": "End each report with a line for the notes.\n",
        "skills/quiz/SKILL.md": skill,
        "parts/receipt.html": "<p>Receipt</p>",
        ...Object.fromEntries(
          Object.entries(itemFiles("panel", "clock", "1.0.0", "x")).map(([name, text]) => [
            `panels/clock/${name}`,
            text,
          ]),
        ),
      });
      h.list(listed("runbook", "standup-notes", [["1.0.0", commit]]));
      const look = await lists.look("standup-notes");
      if (look.state !== "runbook" || !look.inside) throw new Error(JSON.stringify(look));
      expect(look.inside).toMatchObject({
        guide: "When someone asks for a note",
        crew: { sections: [[{ by: "kind", values: ["review"] }]] },
        skills: [{ name: "quiz", file: "skills/quiz/SKILL.md", line: "Asks three questions." }],
        parts: ["parts/receipt.html"],
        turnsOff: { id: replaced.id, name: replaced.name },
      });
      expect(look.files.find(({ name }) => name === "skills/quiz/SKILL.md")?.text).toBe(skill);

      expect(h.books.isOn(replaced.id)).toBe(true);
      await lists.add("standup-notes");
      h.supervisor.cardActions.act(consentCardId("standup-notes"), "add");
      await h.settled();
      expect(h.books.isOn(replaced.id)).toBe(false);
      const added = h.books.list().find(({ id }) => id === "standup-notes");
      expect(added?.panels?.map(({ title }) => title)).toEqual(look.inside.panels);
      expect(look.inside.panels).toHaveLength(1);
    } finally {
      h.personal.dispose();
    }
  });

  // The same plan: "Both show versions with their days, the license, the clickable repository
  // address ... and more by the same person", and a withdrawn item's page.
  it("says what the list knows of an item, whether or not its files can be shown", async () => {
    const { desk, h, lists } = await community();
    try {
      const clock = desk.commit("tokyo-clock", itemFiles("panel", "tokyo-clock", "1.1.0", "x"));
      const day = (version: string, listedOn: string) => ({ version, commit: clock, listedOn });
      const other = (id: string, listedOn: string, change = {}) =>
        listed("panel", id, [], { versions: [day("1.0.0", listedOn)], ...change });
      h.list(
        listed("panel", "tokyo-clock", [], {
          versions: [day("1.0.0", "2026-11-02"), day("1.1.0", "2026-12-20")],
        }),
        other("early-clock", "2026-10-01"),
        other("late-clock", "2026-12-01", { author: "Ana-R" }),
        other("sams-clock", "2026-12-02", { author: "sam-r" }),
        other("bad-clock", "2026-12-03", { withdrawn: { reason: "harmful" } }),
      );
      const { state, about } = await lists.look("tokyo-clock");
      expect(state).toBe("panel");
      expect(about).toMatchObject({
        row: { id: "tokyo-clock", version: "1.1.0", license: "MIT", repository: DESK },
        versions: [
          { version: "1.1.0", listedOn: "2026-12-20" },
          { version: "1.0.0", listedOn: "2026-11-02" },
        ],
      });
      expect(about?.withdrawn).toBeUndefined();
      expect(about?.more.map(({ id }) => id)).toEqual(["late-clock", "early-clock"]);
      expect(await lists.look("bad-clock")).toMatchObject({
        state: "refused",
        why: "withdrawn",
        about: { row: { id: "bad-clock" }, withdrawn: { reason: "harmful" } },
      });
      expect(h.state.fetched).toHaveLength(1);
      expect((await lists.look("no-such-clock")).about).toBeUndefined();
    } finally {
      h.personal.dispose();
    }
  });

  it("marks what the organization blocks, and never fetches it to look or to add", async () => {
    const policy = { now: installSources(["git:github.com/sam-r"]) };
    const { desk, h, lists } = await community(policy);
    try {
      const clock = desk.commit("tokyo-clock", itemFiles("panel", "tokyo-clock", "1.0.0", "x"));
      const own = { repository: "https://github.com/sam-r/desk", author: "sam-r" };
      h.list(
        listed("panel", "tokyo-clock", [["1.0.0", clock]]),
        listed("panel", "sams-clock", [["1.0.0", clock]], own),
      );
      expect((await lists.view(true)).blocked).toEqual(["tokyo-clock"]);
      expect(stands(await lists.find({ words: "" }))).toEqual({
        "sams-clock": {},
        "tokyo-clock": { blocked: true },
      });
      expect(await lists.look("tokyo-clock")).toMatchObject({
        state: "refused",
        why: "blocked",
        about: { row: { id: "tokyo-clock", blocked: true } },
      });
      expect(await lists.add("tokyo-clock")).toEqual({ state: "refused", why: "blocked" });
      expect(h.state.fetched).toEqual([]);
      policy.now = UNMANAGED;
      expect((await lists.view(false)).blocked).toEqual([]);
      expect(await lists.look("tokyo-clock")).toMatchObject({ state: "panel" });
      expect(h.state.fetched[0]?.spec).toBe(`${DESK}#${clock}`);
    } finally {
      h.personal.dispose();
    }
  });

  it("says which listings are the captain's own, by their sign-in in any letter case", async () => {
    const item = { kind: "panel" as const, name: "Clock", folder: "/panels/clock" };
    const { h, lists } = await community(undefined, {
      items: async () => [
        { ...item, id: "tokyo-clock" },
        { ...item, id: "sams-clock" },
      ],
      login: () => "Ana-R",
    });
    try {
      h.list(
        listed("panel", "tokyo-clock", [["1.0.0", "a".repeat(40)]]),
        listed("runbook", "standup-notes", [["1.0.0", "a".repeat(40)]]),
        listed("panel", "sams-clock", [["1.0.0", "a".repeat(40)]], { author: "sam-r" }),
      );
      expect(stands(await lists.find({ words: "", read: "newest" }))).toEqual({
        "sams-clock": {},
        "standup-notes": {},
        "tokyo-clock": { mine: true },
      });
    } finally {
      h.personal.dispose();
    }
  });

  it("says why nothing can be shown or added", async () => {
    const { desk, h, lists } = await community();
    try {
      const clock = desk.commit("tokyo-clock", itemFiles("panel", "tokyo-clock", "1.0.0", "x"));
      const both = async (id: string) => {
        const { about: _, ...look } = await lists.look(id);
        return [look, await lists.add(id)];
      };
      const why = (reason: string) => [
        { state: "refused", why: reason },
        { state: "refused", why: reason },
      ];
      h.list(
        listed("panel", "lost-clock", [["1.0.0", "0".repeat(40)]]),
        listed("panel", "bad-clock", [["1.0.0", clock]], { withdrawn: { reason: "harmful" } }),
        listed("panel", "tokyo-clock", [["2.0.0", clock]]),
      );
      expect(await both("no-such-clock")).toEqual(why("unlisted"));
      expect(await both("bad-clock")).toEqual(why("withdrawn"));
      expect(await both("lost-clock")).toEqual(why("unfetched"));
      expect(await both("tokyo-clock")).toEqual(why("unusable"));
      h.state.index = { version: 2, items: [] };
      h.state.now += 25 * 60 * 60 * 1000;
      expect(await both("tokyo-clock")).toEqual(why("unreadable"));
      h.state.index = null;
      expect(await both("tokyo-clock")).toEqual(why("out-of-reach"));
      expect(h.cards()).toEqual([]);
    } finally {
      h.personal.dispose();
    }
  });
});
