import { execFileSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { AddedListings } from "@core/plugins/addedListings";
import { ListingIndex } from "@core/plugins/listingIndex";
import { readTitle } from "@core/plugins/pluginInstaller";
import { fetchPluginSource, type PluginFetchRequest } from "@core/plugins/pluginSource";
import type { Listing } from "@shared/listings";
import type { ManagedPolicy } from "@shared/managedPolicy";
import { harness, manifest, PANEL } from "./pluginInstallerHarness";
import { scratchDir } from "./scratchDirs";

export const DESK = "https://github.com/ana-r/desk";
export const NOW = Date.UTC(2026, 11, 26, 9);

/** The files of a small panel or runbook that says `version` and carries `mark`, so what was kept names its commit. */
export function itemFiles(
  kind: "panel" | "runbook",
  id: string,
  version: string,
  mark: string,
): Record<string, string> {
  return kind === "panel"
    ? {
        "manifest.json": manifest({ version, sql: undefined }),
        "panel.tsx": PANEL,
        "mark.txt": mark,
      }
    : {
        "runbook.json": JSON.stringify({
          id,
          name: "Standup notes",
          description: "Gathers yesterday into one note.",
          author: "Ana",
          version,
          firstmate: "guide.md",
          crew: { file: "crew.md" },
        }),
        "guide.md": "Gather yesterday.\n",
        "crew.md": "End each report with a line for the notes.\n",
        "mark.txt": mark,
      };
}

/** An author's repository on disk, each `commit` replacing one item's whole folder; `""` is the repository's own top. */
export function authorDesk() {
  const dir = scratchDir("infinitary-listed-desk-");
  const git = (...args: string[]) =>
    execFileSync(
      "git",
      [
        "-C",
        dir,
        "-c",
        "user.name=t",
        "-c",
        "user.email=t@t",
        "-c",
        "commit.gpgsign=false",
        ...args,
      ],
      { encoding: "utf8" },
    ).trim();
  git("init", "-q", "-b", "main");
  return {
    dir,
    commit(folder: string, files: Record<string, string>): string {
      if (folder) rmSync(join(dir, folder), { recursive: true, force: true });
      mkdirSync(join(dir, folder), { recursive: true });
      for (const [name, text] of Object.entries(files)) {
        const file = join(dir, folder, name);
        mkdirSync(dirname(file), { recursive: true });
        writeFileSync(file, text);
      }
      git("add", "-A");
      git("commit", "-q", "--allow-empty", "-m", "next");
      return git("rev-parse", "HEAD");
    },
  };
}

export function listed(
  kind: Listing["kind"],
  id: string,
  versions: [version: string, commit: string][],
  change: Partial<Listing> = {},
): Listing {
  return {
    id,
    kind,
    name: "Tokyo clock",
    description: "The time in Tokyo, beside your own.",
    author: "ana-r",
    repository: DESK,
    repositoryId: 123_456_789,
    folder: id,
    license: "MIT",
    versions: versions.map(([version, commit]) => ({ version, commit, listedOn: "2026-12-24" })),
    ...change,
  };
}

/**
 * The real installer over the real list reader and real git: GitHub's two
 * answers are this computer's, the index `state.index` holds (null: no answer)
 * and the repository `dir` at any GitHub address, which `state.answers` can make answer another commit.
 */
export async function listedHarness(dir: string, options: { policy?: () => ManagedPolicy } = {}) {
  const state: {
    index: unknown;
    answers: (commit: string) => string;
    fetched: PluginFetchRequest[];
    now: number;
  } = { index: { version: 1, listings: [] }, answers: (commit) => commit, fetched: [], now: NOW };
  const heard: { by?: AddedListings } = {};
  const listings = new ListingIndex({
    file: join(scratchDir("infinitary-listings-"), "listings.json"),
    now: () => state.now,
    fetchImpl: async () => {
      if (state.index === null) throw new TypeError("fetch failed");
      return Response.json(state.index);
    },
    read: async (list) => heard.by?.read(list),
  });
  const h = await harness({
    ...options,
    gitAddress: async (address) => address,
    fetch: async (request) => {
      state.fetched.push(request);
      const [address = "", commit = ""] = request.spec.split("#");
      const local = address.startsWith("https://github.com/")
        ? `${dir}#${state.answers(commit)}`
        : request.spec;
      const got = await fetchPluginSource({ ...request, spec: local });
      return { ...got, identity: address };
    },
    listings,
  });
  const added = new AddedListings({
    records: h.records,
    runbooks: {
      servingChanged: () => h.books.servingChanged(),
      turnBackOn: (id) => void h.books.set(id, true),
    },
    titleOf: (id) => readTitle(join(h.paths.pluginsDir, id), id, h.records.get(id)?.kind),
    refresh: () => h.personal.refresh(),
    cards: {
      raise: (card) => h.supervisor.cards.hostCards.raiseHostCard(card),
      withdraw: (id, reason) => h.supervisor.cards.hostCards.withdrawHostCard(id, reason),
    },
    broadcast: (event) => h.events.push(event),
    changed: () => {},
  });
  heard.by = added;
  /** The index is asked for and answered, as the daily read or an open window does. */
  const read = () => listings.view(true);
  const list = (...listings: Listing[]) => {
    state.index = { version: 1, listings };
  };
  return { ...h, listings, state, list, added, read };
}
