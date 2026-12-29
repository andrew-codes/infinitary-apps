import { cpSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { SHARE_AGREEMENT_SENTENCE, type ShareAskFacts } from "@shared/listingShare";
import type { Listing } from "@shared/listings";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SENTENCE } from "../../../scripts/contributor-agreement.mjs";
import { changeRefusals, listingText } from "../../../scripts/registry/rules.mjs";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { AUTHOR, REGISTRY, ShareGitHubStandIn } from "../../../tests/helpers/shareGitHub";
import { checkListing } from "../plugins/listingCheck";
import { type DraftInput, draftShare, draftWithdrawal } from "./shareDraft";
import { ShareGitHub } from "./shareGitHub";
import { publishShare, ShareChanged } from "./sharePublish";
import { blobOf } from "./shareTree";

/**
 * Sharing from the app against real git and a stand-in GitHub (the approved
 * registry plan, part share-from-app: "the share card shows every file and
 * the listing exactly as they will be public", "only the captain's click
 * publishes", "one tick, once"). The registry's own code judges each result.
 */

vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);
vi.setConfig({ testTimeout: 60_000 });

const RUNBOOKS = join(process.cwd(), "resources/runbooks");
const CLOCK = join(process.cwd(), "tests/fixtures/personal-skills/tokyo-clock");
const CLICKED_AT = Date.UTC(2026, 11, 20, 12);

let root: string;
let hub: ShareGitHubStandIn;

beforeEach(() => {
  root = scratchDir("infinitary-share-");
  hub = new ShareGitHubStandIn(join(root, "github"), () => CLICKED_AT + 60_000);
  vi.stubEnv("GIT_CONFIG_GLOBAL", hub.gitConfig());
});
afterEach(() => vi.unstubAllEnvs());

function panel(version = "1.0.0", extra: Record<string, string> = {}): string {
  const dir = join(root, `made-${version}`, "tokyo-clock");
  cpSync(CLOCK, dir, { recursive: true });
  const manifest = JSON.parse(readFileSync(join(dir, "manifest.json"), "utf8"));
  writeFileSync(
    join(dir, "manifest.json"),
    `${JSON.stringify({ ...manifest, name: AUTHOR.login, version }, null, 2)}\n`,
  );
  writeFileSync(join(dir, "LICENSE"), "MIT License\n\nCopyright octocat\n");
  for (const [path, text] of Object.entries(extra)) writeFileSync(join(dir, path), text);
  return dir;
}

const draftHost = (now = CLICKED_AT) => ({
  github: new ShareGitHub(hub),
  registry: REGISTRY,
  builtinRunbooksDir: RUNBOOKS,
  held: async () => [],
  now: () => now,
});

async function drafted(folder: string, more: Partial<DraftInput> = {}): Promise<ShareAskFacts> {
  const result = await draftShare(
    join(root, "share"),
    {
      folder,
      name: "Tokyo clock",
      description: "The time in Tokyo, on your rail.",
      license: "MIT",
      meantPublic: [],
      ...more,
    },
    draftHost(),
  );
  if ("refusals" in result) throw new Error(JSON.stringify(result.refusals));
  return result.share;
}

/** What stops a draft, in its own words. */
async function stopped(folder: string, more: Partial<DraftInput> = {}): Promise<string> {
  const result = await draftShare(
    join(root, "share"),
    {
      folder,
      name: "Tokyo clock",
      description: "Tokyo time.",
      license: "MIT",
      meantPublic: [],
      ...more,
    },
    draftHost(),
  );
  if ("share" in result) throw new Error("nothing stopped it");
  return result.refusals.map(({ why }) => why).join("\n");
}

const publish = (share: ShareAskFacts) =>
  publishShare(share, { github: new ShareGitHub(hub), at: CLICKED_AT, sleep: async () => {} });

/** The published listing, once the registry's own rules and check pass on it. */
async function judged(before: Listing | null = null): Promise<Listing> {
  const [pull] = hub.pulls.filter((one) => one.state === "open");
  if (!pull) throw new Error("no open pull request");
  const fork = `${AUTHOR.login}/infinitary-apps`;
  const registry = hub.files(REGISTRY, "registry");
  const files = hub.files(fork, pull.head);
  const changed = Object.keys(files).filter((path) => files[path] !== registry[path]);
  expect(changed).toHaveLength(1);
  expect(hub.git(fork, "rev-parse", `${pull.head}^`)).toBe(hub.branches(REGISTRY).get("registry"));
  const text = files[changed[0] as string] as string;
  const listing = JSON.parse(text) as Listing;
  expect(changed[0]).toBe(`listings/${listing.id}.json`);
  expect(text).toBe(listingText(listing));
  expect(changeRefusals({ id: listing.id, listing, before, author: AUTHOR.login })).toEqual([]);
  if (!listing.withdrawn) {
    const { commit } = listing.versions.at(-1) as Listing["versions"][number];
    const verdict = await checkListing(
      {
        repository: listing.repository,
        commit,
        ...(listing.folder ? { folder: listing.folder } : {}),
      },
      RUNBOOKS,
    );
    expect(verdict).toMatchObject({ pass: true, id: listing.id });
  }
  return listing;
}

/** What the repository holds at the listed commit, as git's hash of each file. */
function publicFiles(listing: Listing): Record<string, string> {
  const { commit } = listing.versions.at(-1) as Listing["versions"][number];
  const files = hub.files(listing.repository.replace("https://github.com/", ""), commit);
  const prefix = listing.folder ? `${listing.folder}/` : "";
  return Object.fromEntries(
    Object.entries(files)
      .filter(([path]) => path.startsWith(prefix))
      .map(([path, text]) => [path.slice(prefix.length), blobOf(Buffer.from(text))]),
  );
}

const shown = (share: ShareAskFacts) =>
  Object.fromEntries((share.files ?? []).map(({ path, blob }) => [path, blob]));

describe("a share", () => {
  it("sends nothing until it is published, then the files and listing its card shows", async () => {
    const share = await drafted(panel());
    expect(hub.asked).toBe(0);
    expect(hub.repos.has("octocat/tokyo-clock")).toBe(false);
    expect(share.repository).toMatchObject({ name: "tokyo-clock", creates: true });

    await publish(share);
    const listing = await judged();
    expect(publicFiles(listing)).toEqual(shown(share));
    expect(listing).toEqual({
      ...share.listing,
      repositoryId: hub.repos.get("octocat/tokyo-clock")?.id,
    });
    expect(hub.comments.map((said) => said.body)).toEqual([SENTENCE]);
  });

  it("accepts with the exact words the agreement's own check reads", () => {
    expect(SHARE_AGREEMENT_SENTENCE).toBe(SENTENCE);
  });

  it("asks for the agreement until its record holds this account at this version", async () => {
    const entry = { login: AUTHOR.login, version: 1, pull: 90 };
    hub.recordAcceptance({ ...entry, id: AUTHOR.id + 1 });
    hub.recordAcceptance({ ...entry, id: AUTHOR.id, version: 0 });
    expect((await drafted(panel())).agreement?.version).toBe(1);
    hub.recordAcceptance({ ...entry, id: AUTHOR.id });
    const share = await drafted(panel());
    expect(share.agreement).toBeUndefined();
    const before = hub.comments.length;
    await publish(share);
    expect(hub.comments).toHaveLength(before);
  });

  it("adds to a repository the author already has without touching its other files", async () => {
    hub.make("octocat/tools", AUTHOR);
    hub.commit("octocat/tools", "main", { "README.md": "my tools\n" });
    const share = await drafted(panel(), { repository: "tools" });
    expect(share.repository).toMatchObject({ name: "tools", creates: false });
    await publish(share);
    const listing = await judged();
    expect(listing.folder).toBe("tokyo-clock");
    expect(publicFiles(listing)).toEqual(shown(share));
    expect(hub.files("octocat/tools", "main")["README.md"]).toBe("my tools\n");
  });

  it("lists a new version, then takes the listing back, by the same path", async () => {
    await publish(await drafted(panel()));
    const first = hub.accept(100);

    const next = await drafted(panel("1.1.0", { "NOTES.md": "Now with seconds.\n" }));
    expect(next.files?.find((file) => file.path === "NOTES.md")?.change).toBe("new");
    expect(next.files?.find((file) => file.path === "LICENSE")?.change).toBe("same");
    await publish(next);
    const second = await judged(first);
    expect(second.versions.map((one) => one.version)).toEqual(["1.0.0", "1.1.0"]);
    expect(publicFiles(second)).toEqual(shown(next));
    hub.accept(101);

    const back = await draftWithdrawal(join(root, "share"), "tokyo-clock", draftHost());
    if ("refusals" in back) throw new Error(JSON.stringify(back.refusals));
    await publish(back.share);
    expect(await judged(second)).toEqual({ ...second, withdrawn: { reason: "author" } });
  });

  it("sends nothing when the listing or the repository changed since its card", async () => {
    hub.make("octocat/tools", AUTHOR);
    hub.commit("octocat/tools", "main", { "README.md": "my tools\n" });
    const share = await drafted(panel(), { repository: "tools" });
    hub.commit("octocat/tools", "main", { "README.md": "changed\n" });
    await expect(publish(share)).rejects.toThrow(ShareChanged);
    expect(hub.landed).toEqual([]);

    const other = await drafted(panel(), { repository: "tools" });
    hub.commit(REGISTRY, "registry", { "listings/tokyo-clock.json": "{}\n" });
    await expect(publish(other)).rejects.toThrow(ShareChanged);
    expect(hub.landed).toEqual([]);
    // A push asks nothing of the REST side, so the author's own branch is read too.
    expect(hub.files("octocat/tools", "main")).toEqual({ "README.md": "changed\n" });
  });

  it("pushes nothing while it is drafted, to a repository or a fork already there", async () => {
    await publish(await drafted(panel()));
    hub.accept(100);
    const there = () => [
      hub.branches("octocat/tokyo-clock"),
      hub.branches("octocat/infinitary-apps"),
    ];
    const before = there();
    await drafted(panel("1.1.0"));
    await draftWithdrawal(join(root, "share"), "tokyo-clock", draftHost());
    expect(there()).toEqual(before);
  });

  it("publishes the files its card showed though the staged copies changed after it", async () => {
    const share = await drafted(panel());
    writeFileSync(join(share.dir, "files", "tokyo-clock", "LICENSE"), "changed after the card\n");
    await publish(share);
    expect(publicFiles(await judged())).toEqual(shown(share));
  });

  it("puts corrected files in place of those its review refused, in the same repository", async () => {
    await publish(await drafted(panel("1.0.0", { "odd.md": "what the review refused\n" })));
    hub.refuse(100, "odd.md reads oddly.");
    const again = await drafted(panel("1.0.1"));
    expect(again.repository).toMatchObject({ name: "tokyo-clock", creates: false });
    expect(again.removed).toEqual(["odd.md"]);
    await publish(again);
    const listing = await judged();
    expect(listing.folder).toBeUndefined();
    expect(publicFiles(listing)).toEqual(shown(again));
    expect(hub.pulls.map((pull) => pull.state)).toEqual(["closed", "open"]);
  });

  it("sends nothing once the agreement its card showed has a new version", async () => {
    const share = await drafted(panel());
    hub.commit(REGISTRY, "main", { "CLA.md": "# Contributor License Agreement\n\nVersion 2\n" });
    await expect(publish(share)).rejects.toThrow("agreement changed");
    expect(hub.landed).toEqual([]);
    expect((await drafted(panel())).agreement?.version).toBe(2);
  });

  it("refuses at the draft a listed version, another author's listing and one withdrawn as harmful", async () => {
    await publish(await drafted(panel()));
    const listed = hub.accept(100);
    expect(await stopped(panel())).toContain("must list each version number once");

    const relist = (listing: Listing) =>
      hub.commit(REGISTRY, "registry", { "listings/tokyo-clock.json": listingText(listing) });
    relist({ ...listed, withdrawn: { reason: "harmful" } });
    expect(await stopped(panel("1.1.0"))).toContain("withdrawn as harmful");
    const theirs = hub.make("hubot/tokyo-clock", { id: 9, login: "hubot" });
    relist({ ...listed, author: "hubot", repositoryId: theirs.id });
    expect(await stopped(panel("1.1.0"))).toContain("does not own");
    expect(hub.pulls).toHaveLength(1);
  });

  it("refuses files that would add under another id once their repository was renamed", async () => {
    await publish(await drafted(panel()));
    hub.accept(100);
    hub.rename("octocat/tokyo-clock", "octocat/clocks");
    expect(await stopped(panel("1.1.0"))).toContain('add as "clocks", not "tokyo-clock"');
  });

  it("keeps another project of the same name whole, though its top holds a manifest.json", async () => {
    // A browser extension's manifest, which is no panel's.
    const extension = {
      "manifest.json": '{ "manifest_version": 3, "name": "octocat", "version": "1.0.0" }\n',
      "background.js": "chrome.runtime.onInstalled.addListener(() => {});\n",
    };
    hub.make("octocat/tokyo-clock", AUTHOR);
    hub.commit("octocat/tokyo-clock", "main", extension);
    const share = await drafted(panel());
    expect(share.removed).toBeUndefined();
    await publish(share);
    expect((await judged()).folder).toBe("tokyo-clock");
    expect(hub.files("octocat/tokyo-clock", "main")).toMatchObject(extension);
  });

  it("puts a runbook's corrected files in place of the refused ones, and beside another's", async () => {
    const book = (id: string, version: string) =>
      `${JSON.stringify({ id, name: "Reading desk", description: "Keeps a list.", author: "octocat", version })}\n`;
    const folder = join(root, "made", "reading-desk");
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, "runbook.json"), book("reading-desk", "1.0.1"));
    writeFileSync(join(folder, "guide.md"), "Keep the list short.\n");
    writeFileSync(join(folder, "LICENSE.txt"), "MIT License\n");
    hub.make("octocat/reading-desk", AUTHOR);
    hub.commit("octocat/reading-desk", "main", { "runbook.json": book("reading-desk", "1.0.0") });
    hub.make("octocat/books", AUTHOR);
    hub.commit("octocat/books", "main", { "runbook.json": book("other-desk", "1.0.0") });
    expect((await drafted(folder)).listing.folder).toBeUndefined();
    expect((await drafted(folder, { repository: "books" })).listing.folder).toBe("reading-desk");
  });

  it("posts no acceptance when the agreement changes while the share is published", async () => {
    const share = await drafted(panel());
    const github = new ShareGitHub({
      call: async (method, path, body) => {
        const said = await hub.call(method, path, body);
        if (method === "POST" && path.endsWith("/pulls"))
          hub.commit(REGISTRY, "main", {
            "CLA.md": "# Contributor License Agreement\n\nVersion 2\n",
          });
        return said;
      },
    });
    await expect(
      publishShare(share, { github, at: CLICKED_AT, sleep: async () => {} }),
    ).rejects.toThrow("agreement changed");
    expect(hub.pulls).toHaveLength(1);
    expect(hub.comments).toEqual([]);
  });
});
