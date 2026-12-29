import { cpSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ShareAskFacts } from "@shared/listingShare";
import type { Listing } from "@shared/listings";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { SENTENCE } from "../../../scripts/contributor-agreement.mjs";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { AUTHOR, REGISTRY, ShareGitHubStandIn } from "../../../tests/helpers/shareGitHub";
import { draftShare } from "./shareDraft";
import { ShareGitHub } from "./shareGitHub";
import { publishShare } from "./sharePublish";
import { blobOf } from "./shareTree";

/**
 * Rule (the approved registry plan, part share-from-app: one repository, one
 * listing pull request, "the author's acceptance goes out with the pull
 * request, once"): a share stopped at any write, whether or not GitHub got
 * it, and then finished ends with one repository, one fork, one pull request
 * and one acceptance, holding the files its card showed. Bounded: every
 * write of a first share stopped on each side, and every pair of such stops
 * in a row, on real git.
 */

vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);
vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const CLICKED_AT = Date.UTC(2026, 11, 20, 12);
const FORK = `${AUTHOR.login}/infinitary-apps`;
const ITEM = `${AUTHOR.login}/tokyo-clock`;
const now = () => CLICKED_AT + 60_000;

/** A drafted share and its GitHub, prepared once and copied for each case. */
let prepared: { root: string; share: ShareAskFacts };

beforeAll(async () => {
  const root = scratchDir("infinitary-share-ready-");
  const hub = new ShareGitHubStandIn(join(root, "github"), now);
  vi.stubEnv("GIT_CONFIG_GLOBAL", hub.gitConfig());
  const folder = join(root, "made", "tokyo-clock");
  cpSync(join(process.cwd(), "tests/fixtures/personal-skills/tokyo-clock"), folder, {
    recursive: true,
  });
  const manifest = JSON.parse(readFileSync(join(folder, "manifest.json"), "utf8"));
  const named = { ...manifest, name: AUTHOR.login, version: "1.0.0" };
  writeFileSync(join(folder, "manifest.json"), JSON.stringify(named));
  writeFileSync(join(folder, "LICENSE"), "MIT License\n");
  const drafted = await draftShare(
    join(root, "share"),
    { folder, name: "Tokyo clock", description: "Tokyo time.", license: "MIT", meantPublic: [] },
    {
      github: new ShareGitHub(hub),
      registry: REGISTRY,
      builtinRunbooksDir: join(process.cwd(), "resources/runbooks"),
      held: async () => [],
      now: () => CLICKED_AT,
    },
  );
  if ("refusals" in drafted) throw new Error(JSON.stringify(drafted.refusals));
  prepared = { root, share: drafted.share };
});
afterAll(() => vi.unstubAllEnvs());

function world() {
  const root = scratchDir("infinitary-share-stopped-");
  cpSync(prepared.root, root, { recursive: true });
  const hub = new ShareGitHubStandIn(join(root, "github"), now);
  vi.stubEnv("GIT_CONFIG_GLOBAL", hub.gitConfig());
  const share = { ...prepared.share, dir: prepared.share.dir.replace(prepared.root, root) };
  const publish = () =>
    publishShare(share, { github: new ShareGitHub(hub), at: CLICKED_AT, sleep: async () => {} });
  return { hub, share, publish };
}

type Stop = NonNullable<ShareGitHubStandIn["stop"]>;

async function finishes(...stops: Stop[]) {
  const { hub, share, publish } = world();
  for (const stop of stops) {
    hub.asked = 0;
    hub.stop = stop;
    await publish().catch((error: Error) => expect(error.message).toBe("the connection dropped"));
  }
  hub.stop = undefined;
  const pull = await publish();
  expect([...hub.repos.keys()].sort()).toEqual([REGISTRY, FORK, ITEM]);
  expect(hub.pulls.map((one) => one.number)).toEqual([pull.number]);
  expect(hub.comments.map((said) => said.body)).toEqual([SENTENCE]);
  const text = hub.files(FORK, pull.head)["listings/tokyo-clock.json"] as string;
  const listing = JSON.parse(text) as Listing;
  const commit = listing.versions.at(-1)?.commit as string;
  expect(hub.branches(ITEM)).toEqual(new Map([["main", commit]]));
  expect(
    Object.entries(hub.files(ITEM, commit)).map(([path, words]) => [
      path,
      blobOf(Buffer.from(words)),
    ]),
  ).toEqual(share.files?.map((file) => [file.path, file.blob]));
}

describe("a share stopped partway", () => {
  /** The writes of a first share: the repository, the fork, the pull request, the acceptance. */
  const WRITES = 4;
  const stops = Array.from({ length: WRITES }, (_, at): Stop[] => [
    { at, when: "before" },
    { at, when: "after" },
  ]).flat();

  it("makes exactly those writes when nothing stops it", async () => {
    const { hub, publish } = world();
    await publish();
    expect(hub.landed).toEqual([
      "POST /user/repos",
      `POST /repos/${REGISTRY}/forks`,
      `POST /repos/${REGISTRY}/pulls`,
      `POST /repos/${REGISTRY}/issues/100/comments`,
    ]);
  });

  it.each(stops)("finishes after a stop $when write $at", (stop) => finishes(stop));
  it.each(stops.flatMap((first) => stops.map((second) => ({ first, second }))))(
    "finishes after two stops, $first.when write $first.at and $second.when write $second.at",
    ({ first, second }) => finishes(first, second),
  );
});
