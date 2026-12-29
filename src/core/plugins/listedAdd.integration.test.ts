import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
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
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { consentCardId } from "./pluginInstaller";

vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

// The approved registry plan's part "add-from-registry", through the real installer; which commit
// is kept is listedAdd.bounded.test.ts's.
describe("adding by a listing", () => {
  it("names the author's GitHub login and the listing on the card, and keeps both with the record", async () => {
    const desk = authorDesk();
    const clock = desk.commit("tokyo-clock", itemFiles("panel", "tokyo-clock", "1.0.0", "x"));
    const notes = desk.commit("standup-notes", itemFiles("runbook", "standup-notes", "2.0.0", "x"));
    const h = await listedHarness(desk.dir);
    try {
      h.list(
        listed("panel", "tokyo-clock", [["1.0.0", clock]]),
        listed("runbook", "standup-notes", [["2.0.0", notes]]),
      );
      const card = async (id: string) => {
        await h.installer.install({ source: "listed", spec: id });
        const found = h.cards().find((one) => one.id === consentCardId(id));
        h.supervisor.cardActions.act(consentCardId(id), "add");
        await h.settled();
        return found;
      };
      const panel = await card("tokyo-clock");
      // The files say Acme made it; GitHub's account is what the card names.
      expect(panel?.title).toBe("Add the Token watch panel by ana-r?");
      expect(panel?.meta).toBe("ana-r 1.0.0");
      expect(panel?.body).toContain(
        // GitHub shows a folder only under a version's own page.
        `<b>ana-r</b> <code class="inf-grants-source"><a href="${DESK}/tree/${clock}/tokyo-clock">${DESK}/tokyo-clock</a></code>`,
      );
      expect(panel?.body).toContain("Listed in Community as tokyo-clock, version 1.0.0");
      expect(panel?.body).not.toContain("will follow its guidance");
      const runbook = await card("standup-notes");
      expect(runbook?.body).toContain("Listed in Community as standup-notes, version 2.0.0");
      expect(runbook?.body).toContain("Your first mate and crew will follow its guidance.");
      expect(h.feed()).toEqual([
        'added "Token watch", a panel by ana-r',
        'added "Standup notes", a runbook by ana-r',
      ]);
      expect(h.records.installed()).toMatchObject([
        {
          id: "standup-notes",
          kind: "runbook",
          spec: `${DESK}#${notes}`,
          name: "ana-r",
          listing: {
            id: "standup-notes",
            version: "2.0.0",
            author: "ana-r",
            repositoryId: 123_456_789,
            folder: "standup-notes",
          },
        },
        {
          id: "tokyo-clock",
          kind: "panel",
          spec: `${DESK}#${clock}`,
          name: "ana-r",
          listing: {
            id: "tokyo-clock",
            version: "1.0.0",
            author: "ana-r",
            repositoryId: 123_456_789,
            folder: "tokyo-clock",
          },
        },
      ]);
    } finally {
      h.personal.dispose();
    }
  });

  it.each([
    ["C# tools/standup-notes", "C%23%20tools/standup-notes"],
    // As written, a browser would read each "%2e%2e" as a step up and open github.com/other/repo.
    [
      "x/%2e%2e/%2e%2e/%2e%2e/%2e%2e/%2e%2e/other/repo/tree/main/standup-notes",
      "x/%252e%252e/%252e%252e/%252e%252e/%252e%252e/%252e%252e/other/repo/tree/main/standup-notes",
    ],
  ])("links the card to the listed folder itself, whatever its name: %s", async (folder, path) => {
    const desk = authorDesk();
    const commit = desk.commit(folder, itemFiles("runbook", "standup-notes", "1.0.0", "x"));
    const h = await listedHarness(desk.dir);
    try {
      h.list(listed("runbook", "standup-notes", [["1.0.0", commit]], { folder }));
      await h.installer.install({ source: "listed", spec: "standup-notes" });
      expect(h.cards()[0]?.body).toContain(`<a href="${DESK}/tree/${commit}/${path}">`);
    } finally {
      h.personal.dispose();
    }
  });

  it("is judged by an organization's sources as the GitHub repository it names, before anything is fetched", async () => {
    let policy: ManagedPolicy = UNMANAGED;
    const desk = authorDesk();
    const commit = desk.commit("tokyo-clock", itemFiles("panel", "tokyo-clock", "1.0.0", "x"));
    const h = await listedHarness(desk.dir, { policy: () => policy });
    try {
      h.list(listed("panel", "tokyo-clock", [["1.0.0", commit]]));
      // The list itself lives under infinitary-labs, which allows nothing it lists.
      policy = installSources(["git:github.com/infinitary-labs"]);
      const ask = () => h.installer.install({ source: "listed", spec: "tokyo-clock" });
      expect(await ask()).toContain("allows adding runbooks and panels only from");
      expect(h.state.fetched).toEqual([]);
      policy = installSources(["git:github.com/ana-r"]);
      expect(await ask()).toContain("The captain is asked on a card");
    } finally {
      h.personal.dispose();
    }
  });

  it.each([
    [
      "another id",
      { id: "world-clock", folder: "tokyo-clock" },
      "1.0.0",
      'the panel "tokyo-clock"',
    ],
    ["another kind", { kind: "runbook" }, "1.0.0", 'not the runbook "tokyo-clock"'],
    ["another version", {}, "3.0.0", "3.0.0 its listing names"],
  ] as const)("refuses files that are %s than listed", async (_, change, version, why) => {
    const desk = authorDesk();
    const commit = desk.commit("tokyo-clock", itemFiles("panel", "tokyo-clock", "1.0.0", "x"));
    const h = await listedHarness(desk.dir);
    try {
      const listing = listed("panel", "tokyo-clock", [[version, commit]], change);
      h.list(listing);
      expect(await h.installer.install({ source: "listed", spec: listing.id })).toContain(why);
      expect(h.cards()).toEqual([]);
      expect(existsSync(join(h.paths.pluginsStagingDir, "tokyo-clock"))).toBe(false);
    } finally {
      h.personal.dispose();
    }
  });

  it("says in plain words what the list says, or that it could not be read", async () => {
    const desk = authorDesk();
    const commit = desk.commit("tokyo-clock", itemFiles("panel", "tokyo-clock", "1.0.0", "x"));
    const h = await listedHarness(desk.dir);
    const ask = (spec: string) => h.installer.install({ source: "listed", spec });
    try {
      h.state.index = null;
      expect(await ask("tokyo-clock")).toContain("could not be read");
      h.state.index = { version: 2 };
      expect(await ask("tokyo-clock")).toContain("An update to Infinitary may");
      h.list(
        listed("panel", "tokyo-clock", [["1.0.0", commit]], { withdrawn: { reason: "gone" } }),
      );
      expect(await ask("tokyo-clock")).toContain("was withdrawn from the list");
      expect(await ask(`tokyo-clock#${commit}`)).toContain("Name a listing by its id alone");
      // A reading past its day may miss a withdrawal, so it adds nothing.
      h.list(listed("panel", "tokyo-clock", [["1.0.0", commit]]));
      expect(await ask("tokyo-clock")).toContain("The captain is asked on a card");
      h.state.index = null;
      h.state.now += 24 * 60 * 60 * 1000;
      expect(await ask("tokyo-clock")).toContain("could not be read");
    } finally {
      h.personal.dispose();
    }
  });

  it("saves the listing of a panel first added by its address", async () => {
    const desk = authorDesk();
    const commit = desk.commit("tokyo-clock", itemFiles("panel", "tokyo-clock", "1.0.0", "x"));
    const h = await listedHarness(desk.dir);
    try {
      h.list(listed("panel", "tokyo-clock", [["1.0.0", commit]]));
      await h.installer.install({ source: "listed", spec: "tokyo-clock" });
      h.supervisor.cardActions.act(consentCardId("tokyo-clock"), "add");
      await h.settled();
      h.db.prepare("UPDATE plugins SET listing_json = NULL").run();
      expect(h.records.get("tokyo-clock")?.listing).toBeNull();
      const again = () => h.installer.install({ source: "listed", spec: "tokyo-clock" });
      expect(await again()).toContain("asks for nothing new");
      expect(h.records.get("tokyo-clock")?.listing?.version).toBe("1.0.0");
      expect(await again()).toContain("nothing changed");
    } finally {
      h.personal.dispose();
    }
  });

  it.each(["panel", "runbook"] as const)(
    "takes a %s's next version from a renamed repository, and none from another with its id",
    async (kind) => {
      const desk = authorDesk();
      const id = `moved-${kind}`;
      const first = desk.commit(id, itemFiles(kind, id, "1.0.0", "x"));
      const next = desk.commit(id, itemFiles(kind, id, "2.0.0", "x"));
      const h = await listedHarness(desk.dir);
      const add = async () => {
        const said = await h.installer.install({ source: "listed", spec: id });
        h.supervisor.cardActions.act(consentCardId(id), "add");
        await h.settled();
        return said;
      };
      try {
        h.list(listed(kind, id, [["1.0.0", first]]));
        await add();
        const versions: [string, string][] = [
          ["1.0.0", first],
          ["2.0.0", next],
        ];
        const repository = "https://github.com/ana-renamed/desk";
        // The plan: "The listing keeps GitHub's numeric repository id, which survives a rename."
        for (const other of [{ repository }, {}]) {
          h.list(listed(kind, id, versions, { ...other, repositoryId: 987_654_321 }));
          expect(await add()).toContain("was already added from");
          expect(h.records.get(id)?.version).toBe("1.0.0");
        }
        h.list(listed(kind, id, versions, { repository, author: "ana-renamed" }));
        await add();
        expect(h.records.get(id)).toMatchObject({
          version: "2.0.0",
          name: "ana-renamed",
          spec: `${repository}#${next}`,
        });
      } finally {
        h.personal.dispose();
      }
    },
  );

  // The plan's spec: "The copy added is byte for byte the listed commit's files."
  it("keeps the committed bytes whatever this computer's git settings do to a checkout", async () => {
    const desk = authorDesk();
    const settings = join(scratchDir("infinitary-listed-git-"), "gitconfig");
    // Git for Windows' own default, and a filter as Git LFS adds one.
    writeFileSync(
      settings,
      '[core]\n\tautocrlf = true\n[filter "shout"]\n\tsmudge = tr a-z A-Z\n\tclean = cat\n',
    );
    writeFileSync(
      join(desk.dir, ".gitattributes"),
      "mark.txt ident filter=shout\nguide.md text eol=crlf\n",
    );
    const files = itemFiles("runbook", "standup-notes", "1.0.0", "one\ntwo $Id$\n");
    const commit = desk.commit("standup-notes", files);
    const h = await listedHarness(desk.dir);
    vi.stubEnv("GIT_CONFIG_GLOBAL", settings);
    try {
      h.list(listed("runbook", "standup-notes", [["1.0.0", commit]]));
      await h.installer.install({ source: "listed", spec: "standup-notes" });
      h.supervisor.cardActions.act(consentCardId("standup-notes"), "add");
      await h.settled();
      for (const [name, text] of Object.entries(files))
        expect(readFileSync(join(h.paths.pluginsDir, "standup-notes", name), "utf8"), name).toBe(
          text,
        );
    } finally {
      vi.unstubAllEnvs();
      h.personal.dispose();
    }
  });
});
