import { describe, expect, it } from "vitest";
import { listingSchema, readListingIndex } from "./listings";

/**
 * What a listing in the public registry must hold (the approved registry plan: an id, its kind, name, one line, the
 * author, the repository with GitHub's own number for it, its licence, whole commits, and why one was withdrawn).
 */

const LISTING = {
  id: "tokyo-clock",
  kind: "panel",
  name: "Tokyo clock",
  description: "The time in Tokyo beside your tasks.",
  author: "octocat",
  repository: "https://github.com/octocat/infinitary-panels",
  repositoryId: 1296269,
  folder: "panels/tokyo-clock",
  license: "MIT",
  versions: [
    {
      version: "1.0.0",
      commit: "7fd1a60b01f91b314f59955a4e4d4e80d8edf11d",
      listedOn: "2026-12-20",
    },
    {
      version: "1.1.0",
      commit: "553c2077f0edc3d5dc5d17262f6aa498e69d6f8e",
      listedOn: "2026-12-23",
    },
  ],
};
const [first] = LISTING.versions;

describe("a registry listing", () => {
  it.each([
    ["a panel in a folder with two versions", {}],
    ["one at the repository's top", { folder: undefined }],
    [
      "a runbook with a one-part version",
      { kind: "runbook", versions: [{ ...first, version: "1" }] },
    ],
    ["one withdrawn as harmful", { withdrawn: { reason: "harmful" } }],
    ["one its author withdrew", { withdrawn: { reason: "author" } }],
    ["one whose repository is gone", { withdrawn: { reason: "gone" } }],
    ["a choice of licences", { license: "MIT OR Apache-2.0" }],
  ])("reads %s", (_, change) => {
    expect(listingSchema.safeParse({ ...LISTING, ...change }).error).toBeUndefined();
  });

  it.each([
    ["a short commit", { versions: [{ ...first, commit: "7fd1a60" }] }, "versions.0.commit"],
    ["a branch for a commit", { versions: [{ ...first, commit: "main" }] }, "versions.0.commit"],
    ["the same version twice", { versions: [first, first] }, "versions"],
    ["no version", { versions: [] }, "versions"],
    [
      "a day that never was",
      { versions: [{ ...first, listedOn: "2026-02-30" }] },
      "versions.0.listedOn",
    ],
    ["a repository elsewhere", { repository: "https://example.com/octocat/clock" }, "repository"],
    [
      "a page inside a repository",
      { repository: "https://github.com/octocat/clock/tree/main" },
      "repository",
    ],
    ["no repository number", { repositoryId: undefined }, "repositoryId"],
    ["a folder outside the repository", { folder: "../clock" }, "folder"],
    ["a folder from the disk's top", { folder: "/clock" }, "folder"],
    ["a description of two lines", { description: "One.\nTwo." }, "description"],
    ["a name that reorders its text", { name: "Clock \u202Egnihton" }, "name"],
    ["an id with capitals", { id: "Tokyo-Clock" }, "id"],
    ["an author that is no login", { author: "octo cat" }, "author"],
    ["no licence", { license: undefined }, "license"],
    ["an unknown reason", { withdrawn: { reason: "bored" } }, "withdrawn.reason"],
    ["a field no listing has", { stars: 5 }, ""],
  ])("refuses %s", (_, change, path) => {
    const { error } = listingSchema.safeParse({ ...LISTING, ...change });
    expect(error?.issues.map((issue) => issue.path.join("."))).toEqual([path]);
  });
});

// "With unknown schema versions ignored", and one listing no app version should hide the rest by.
describe("the index", () => {
  const other = { ...LISTING, id: "paris-clock" };

  it.each([
    ["every listing it can read", [LISTING, other], ["tokyo-clock", "paris-clock"]],
    [
      "the others beside one written a later way",
      [{ ...LISTING, stars: 5 }, other],
      ["paris-clock"],
    ],
    [
      "neither of two that claim one id",
      [LISTING, { ...LISTING, name: "Clock" }, other],
      ["paris-clock"],
    ],
    ["none", [], []],
  ])("holds %s", (_, listings, ids) => {
    expect(readListingIndex({ version: 1, listings })?.map((one) => one.id)).toEqual(ids);
  });

  it.each([
    ["a later version", { version: 2, listings: [LISTING] }],
    ["no list", { version: 1 }],
    ["not JSON", undefined],
  ])("is not read as %s", (_, index) => {
    expect(readListingIndex(index)).toBeNull();
  });
});
