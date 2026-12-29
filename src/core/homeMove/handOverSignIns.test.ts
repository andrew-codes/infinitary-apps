import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { LINK_ROWS, outside, snapshot, writeFiles } from "../../../tests/helpers/folderTrip";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { KEPT_PARTITION_FOLDER } from "../keptProfiles";
import { HandOverJournal } from "./handOverJournal";
import {
  handOverAccounts,
  handOverForges,
  handOverWebSignIns,
  REGISTRY_FILE,
} from "./handOverSignIns";

/**
 * Part copies-never-follow-links of the approved structural-cures plan: the
 * sign-ins one half of a computer hands the other are real folders and
 * files. A link at a host's, kept profile's or site record's name is none
 * of them, so it stays where it is and what it points to is never moved.
 */

const journal = (root: string) => new HandOverJournal([], () => {}, join(root, "made-since"));

describe("handing sign-ins over past links", () => {
  it.each(LINK_ROWS.filter(({ plain }) => !plain))(
    "moves a host's real sign-in folder and leaves $row at another host's name",
    ({ plant }) => {
      const root = scratchDir("sign-ins-forges-");
      const outsideDir = outside(root);
      const before = snapshot(outsideDir);
      const from = join(root, "work", "forges");
      writeFiles(join(from, "github.com"), ["sign-in.json"]);
      plant(join(from, "gitlab.com"), outsideDir);
      const to = join(root, "home", "forges");
      mkdirSync(to, { recursive: true });

      const moved = handOverForges(from, to, journal(root));

      expect(moved).toEqual({ moved: ["github.com"], kept: [] });
      expect(snapshot(to)).toEqual({
        "github.com": "folder",
        "github.com/sign-in.json": "file content of sign-in.json\n",
      });
      expect(snapshot(outsideDir)).toEqual(before);
    },
  );

  it.each(LINK_ROWS.filter(({ plain }) => !plain))(
    "moves a real kept profile and its sites' records, leaving $row at a profile's and a record's name",
    ({ plant }) => {
      const root = scratchDir("sign-ins-web-");
      const outsideDir = outside(root);
      const before = snapshot(outsideDir);
      const from = { profiles: join(root, "work", "chromium"), sites: join(root, "work", "sites") };
      const to = { profiles: join(root, "home"), sites: join(root, "home", "sites") };
      writeFiles(join(from.profiles, "task-browser-a1-kept"), ["Cookies"]);
      plant(join(from.profiles, "task-browser-b2-kept"), outsideDir);
      writeFiles(from.sites, ["example.com.json"]);
      plant(join(from.sites, "linked.com.json"), outsideDir);
      mkdirSync(to.sites, { recursive: true });

      const moved = handOverWebSignIns(from, to, journal(root));

      expect(moved).toEqual({ profiles: ["task-browser-a1-kept"], sites: ["example.com.json"] });
      expect(snapshot(outsideDir)).toEqual(before);
    },
  );

  // Review of part copies-never-follow-links: the kept partition was listed without reading its kind.
  it.each(LINK_ROWS.filter(({ plain }) => !plain))(
    "leaves $row at the kept partition's name",
    ({ plant }) => {
      const root = scratchDir("sign-ins-partition-");
      const outsideDir = outside(root);
      const before = snapshot(outsideDir);
      const from = { profiles: join(root, "work", "chromium"), sites: join(root, "work", "sites") };
      const to = { profiles: join(root, "home"), sites: join(root, "home", "sites") };
      mkdirSync(join(from.profiles, KEPT_PARTITION_FOLDER, ".."), { recursive: true });
      plant(join(from.profiles, KEPT_PARTITION_FOLDER), outsideDir);

      const moved = handOverWebSignIns(from, to, journal(root));

      expect(moved).toEqual({ profiles: [], sites: [] });
      expect(snapshot(outsideDir)).toEqual(before);
    },
  );

  it("leaves a link at the partitions folder and the partition it points to", () => {
    const root = scratchDir("sign-ins-partitions-");
    const outsideDir = outside(root);
    const [partitions = "", partition = ""] = KEPT_PARTITION_FOLDER.split(/[\\/]/);
    writeFiles(join(outsideDir, "folder", partition), ["Cookies"]);
    const before = snapshot(outsideDir);
    const from = { profiles: join(root, "work", "chromium"), sites: join(root, "work", "sites") };
    const to = { profiles: join(root, "home"), sites: join(root, "home", "sites") };
    mkdirSync(from.profiles, { recursive: true });
    symlinkSync(join(outsideDir, "folder"), join(from.profiles, partitions), "junction");

    const moved = handOverWebSignIns(from, to, journal(root));

    expect(moved).toEqual({ profiles: [], sites: [] });
    expect(snapshot(outsideDir)).toEqual(before);
  });

  it("leaves an account whose provider's folder is a link, and the account it points to", () => {
    const root = scratchDir("sign-ins-accounts-");
    const outsideDir = outside(root);
    writeFiles(join(outsideDir, "folder", "acct-1"), ["config.json"]);
    const before = snapshot(outsideDir);
    const from = join(root, "work", "accounts");
    const to = join(root, "home", "accounts");
    mkdirSync(from, { recursive: true });
    writeFileSync(
      join(from, REGISTRY_FILE),
      JSON.stringify({ version: 1, accounts: [{ id: "acct-1", providerId: "claude" }], pins: {} }),
    );
    symlinkSync(join(outsideDir, "folder"), join(from, "claude"), "junction");

    handOverAccounts(from, to, journal(root));

    expect(snapshot(outsideDir)).toEqual(before);
  });
});
