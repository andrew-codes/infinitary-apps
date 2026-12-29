import { mkdirSync } from "node:fs";
import { join } from "node:path";
import type { Card } from "@shared/cards";
import { inLanguage } from "@shared/i18n/current";
import { wordSaidMarks } from "@shared/i18n/said";
import type { RepoHost, RepoSetupSpec } from "@shared/repos";
import { describe, expect, it, vi } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { FIND_ELSEWHERE_MS, ProjectSetups } from "./projectSetups";

/**
 * INF-15297's approved plan, part folder-elsewhere: a folder on a computer
 * that runs work, proposed by that computer's name. The card names the
 * computer and says the folder there stays as it is, and a folder that is
 * not there is refused with the folders of a similar name on each computer.
 */
describe("a proposed folder on another computer", () => {
  const MINI = { id: "mini-1", kind: "work" as const, name: "Mac mini", pairedAt: 1 };
  const FOUND = "/Users/sam/code/bakery";
  const proposer = (
    home: string,
    there: {
      git?: boolean;
      find?: (name: string) => Promise<string[]>;
      folderOrigin?: { name: string; url: string };
    } = {},
  ) => {
    const checked: RepoSetupSpec[] = [];
    const cards: Omit<Card, "author" | "priority" | "status" | "createdAt">[] = [];
    const asked: string[] = [];
    const setups = new ProjectSetups({
      repos: {
        check: async (spec) => {
          checked.push(spec);
          return {
            name: "bakery",
            origin: there.folderOrigin ? null : "https://github.com/bakery/site.git",
            host: there.folderOrigin ? null : ({ kind: "github", name: "github.com" } as RepoHost),
            startsGit: false,
            ...(spec.kind === "adopt" && spec.computer
              ? {
                  from: {
                    computer: "Mac mini",
                    folder: FOUND,
                    git: there.git ?? true,
                    ...(there.folderOrigin ? { folderOrigin: there.folderOrigin } : {}),
                  },
                }
              : {}),
          };
        },
        batchesOffered: () => false,
        list: () => [],
      },
      devices: () => [MINI],
      raiseCard: (card) => cards.push(card),
      tell: () => undefined,
      broadcast: () => undefined,
      home,
      // Past FIND_ELSEWHERE_MS: a case that jumps the fake clock past that wait would otherwise
      // also pass the folder-read limit before the scratch folder's real read is in.
      folderReadLimitMs: 60_000,
    });
    setups.bindFolders({
      at: (id) => ({
        id,
        name: "Mac mini",
        folders: {
          find: async (name: string) => {
            asked.push(name);
            if (there.find) return there.find(name);
            return name === "bakery" ? [FOUND] : [];
          },
        } as never,
      }),
      reachable: () => [{ id: MINI.id, name: MINI.name }],
      homeName: () => "Studio",
    });
    return { setups, checked, cards, asked };
  };

  it("names the computer by id in the setup, keeps the path as that computer reads it, and offers no clone", async () => {
    const { setups, checked, cards } = proposer(scratchDir("infinitary-setup-home-"));
    await setups.propose({ kind: "adopt", path: "~/code/bakery", computer: "mac mini" });

    expect(checked).toEqual([{ kind: "adopt", path: "~/code/bakery", computer: MINI.id }]);
    const [card] = cards;
    const effect = card?.actions?.[0]?.effect;
    const offer = JSON.parse(effect?.kind === "host" ? (effect.arg ?? "") : "");
    expect(offer.setup).toEqual({ kind: "adopt", path: "~/code/bakery", computer: MINI.id });
    expect(offer.clone).toBeUndefined();
    const body = card?.body ?? "";
    expect(body).toContain(FOUND);
    expect(body).toContain("Copied into your projects folder");
    expect(body).toContain(
      "The folder on Mac mini stays as it is and gets none of the crew's work.",
    );
    // A catalog sentence, so every window and phone words it in its own language.
    inLanguage("de", () => {
      expect(wordSaidMarks(body)).toContain(
        "Der Ordner auf Mac mini bleibt, wie er ist, und bekommt nichts von der Arbeit der Crew.",
      );
    });
  });

  it("reads a computer naming the home as a folder on the home", async () => {
    const home = scratchDir("infinitary-setup-home-");
    mkdirSync(join(home, "bakery"));
    const { setups, checked } = proposer(home);
    await setups.propose({ kind: "adopt", path: "~/bakery", computer: "Studio" });
    expect(checked).toEqual([{ kind: "adopt", path: join(home, "bakery") }]);
  });

  it("refuses a folder not on the home with the folders of a similar name on each computer and the call that brings one", async () => {
    const home = scratchDir("infinitary-setup-home-");
    const { setups, checked, asked } = proposer(home);
    const refusal = await setups.propose({ kind: "adopt", path: "~/code/bakery" }).then(
      () => "",
      (error: Error) => error.message,
    );
    expect(asked).toEqual(["bakery"]);
    expect(refusal).toContain(`No folder exists at ${join(home, "code", "bakery")}.`);
    expect(refusal).toContain(`- On Mac mini: ${FOUND}`);
    expect(refusal).toContain(
      "Propose one of those with project-setup adopt, its path and its computer by name",
    );
    expect(checked).toEqual([]);
  });

  it("says a folder without git arrives as one first commit and keeps only what its .gitignore names", async () => {
    const { setups, cards } = proposer(scratchDir("infinitary-setup-home-"), { git: false });
    await setups.propose({ kind: "adopt", path: "~/notes", computer: "Mac mini" });
    const body = cards[0]?.body ?? "";
    expect(body).toContain("its files as the copy's first commit");
    expect(body).toContain("Only files its .gitignore names stay there.");
    expect(body).not.toContain("every branch and tag");
  });

  it("says an origin that is a folder on that computer is kept as another remote and the project starts with Local merge", async () => {
    const { setups, cards } = proposer(scratchDir("infinitary-setup-home-"), {
      folderOrigin: { name: "origin-on-mac-mini", url: "/Users/sam/backups/bakery.git" },
    });
    await setups.propose({ kind: "adopt", path: "~/code/bakery", computer: "Mac mini" });
    expect(cards[0]?.body ?? "").toContain(
      "Its origin, /Users/sam/backups/bakery.git, is a folder on Mac mini, so the copy keeps it as the remote origin-on-mac-mini and starts with Local merge.",
    );
  });

  it("still refuses a folder not on the home when a computer's search never answers, naming no folders there", async () => {
    vi.useFakeTimers();
    try {
      const home = scratchDir("infinitary-setup-home-");
      const { setups, asked } = proposer(home, { find: () => new Promise<string[]>(() => {}) });
      const refused = setups.propose({ kind: "adopt", path: "~/code/bakery" }).then(
        () => "",
        (error: Error) => error.message,
      );
      // The folder check reads the disk first, so the search starts only once that read is in.
      await vi.waitFor(() => expect(asked).toEqual(["bakery"]));
      await vi.advanceTimersByTimeAsync(FIND_ELSEWHERE_MS);
      const refusal = await refused;
      expect(refusal).toContain(
        `No folder exists at ${join(home, "code", "bakery")}, and no folder with a similar name was found.`,
      );
      expect(refusal).not.toContain("On Mac mini");
    } finally {
      vi.useRealTimers();
    }
  });

  it("puts a folder on another computer on a batch card beside a home folder, its setup naming the computer", async () => {
    const home = scratchDir("infinitary-setup-home-");
    mkdirSync(join(home, "site"));
    const { setups, checked, cards } = proposer(home);
    await setups.propose({
      kind: "batch",
      projects: [
        { kind: "adopt", path: "~/code/bakery", computer: "Mac mini" },
        { kind: "adopt", path: "~/site" },
      ],
    });
    expect(checked).toEqual([
      { kind: "adopt", path: "~/code/bakery", computer: MINI.id },
      { kind: "adopt", path: join(home, "site") },
    ]);
    expect(cards).toHaveLength(1);
    const body = cards[0]?.body ?? "";
    expect(body).toContain(`Mac mini: ${FOUND}`);
    expect(body).toContain(
      "The folder on Mac mini stays as it is and gets none of the crew's work.",
    );
    const effect = cards[0]?.actions?.[0]?.effect;
    const offer = JSON.parse(effect?.kind === "host" ? (effect.arg ?? "") : "");
    expect(offer.items.map((item: { setup: RepoSetupSpec }) => item.setup)).toEqual([
      { kind: "adopt", path: "~/code/bakery", computer: MINI.id },
      { kind: "adopt", path: join(home, "site") },
    ]);
  });

  it("refuses a computer no computer that runs work is named", async () => {
    const { setups } = proposer(scratchDir("infinitary-setup-home-"));
    await expect(
      setups.propose({ kind: "adopt", path: "~/code/bakery", computer: "Laptop" }),
    ).rejects.toThrow("No computer that runs work has that deviceId.");
  });
});

/**
 * INF-14675's approved plan, part 1: the setup card for a folder whose own
 * `.infinitary/runbooks/` brings runbooks says how many, and that they arrive
 * off; a folder bringing none, or one git cannot read, gets no such line.
 */
