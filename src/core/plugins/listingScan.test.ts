import { describe, expect, it } from "vitest";
import { scanForListing } from "./listingScan";

/**
 * A public listing refuses secrets, home-folder paths and a missing licence (the approved registry plan), naming
 * the file and line and never the find itself, since the answer is printed in a public log.
 */

const file = (path: string, text: string | Buffer) => ({ path, bytes: Buffer.from(text) });
const LICENCE = file("LICENSE.txt", "MIT License\n");
const scan = (text: string | Buffer) => scanForListing([LICENCE, file("panel.tsx", text)], "panel");

// Joined here so no scanner reads this file as holding a key.
const GITHUB_KEY = ["ghp", "16C7e42F292c6912E7710c838347Ae178B4a"].join("_");
const PRIVATE_KEY = ["-----BEGIN", "PRIVATE KEY-----"].join(" ");
const RSA_KEY = ["-----BEGIN", "RSA PRIVATE KEY-----"].join(" ");

describe("what a public listing refuses", () => {
  it.each([
    ["a GitHub key", GITHUB_KEY],
    ["a private key cut short", `${RSA_KEY}\nMIIEow`],
    ["a private key saved without its type", `${PRIVATE_KEY}\nMIIEvQ`],
  ])("refuses %s at its line and never prints it", (_, key) => {
    const found = scan(`const a = 1;\nconst key = "${key}";`);
    expect(found).toMatchObject([
      { refusal: "line 2 holds what reads as a secret key.", file: "panel.tsx" },
    ]);
    expect(JSON.stringify(found)).not.toContain(key.slice(0, 12));
  });

  it.each([
    "/Users/octocat/clock.json",
    "/home/octocat/clock.json",
    String.raw`C:\Users\octocat\clock.json`,
    String.raw`C:\\Users\\octocat\\clock.json`,
    "file:///Users/octocat/clock.json",
    "~/clock.json",
  ])("refuses the home-folder path %s and never prints it", (path) => {
    const found = scan(`const at = "${path}";`);
    expect(found).toMatchObject([
      { refusal: "line 1 holds a path in someone's home folder.", file: "panel.tsx" },
    ]);
    expect(JSON.stringify(found)).not.toContain("clock.json");
  });

  it.each([
    "import { rows } from '../home/rows';",
    "https://site.example/home/page",
    "https://site.example/~octocat/page",
    "const about = 1 / 2; // ~ 3/4",
    "/Users/Shared/clock.json",
  ])("lets through %s", (text) => {
    expect(scan(text)).toEqual([]);
  });

  it("reads no short path into a picture's bytes, and still finds a named one there", () => {
    expect(scan(Buffer.from('\x89PNG\0\0 ~/a "'))).toEqual([]);
    expect(scan(Buffer.from("\x89PNG\0\0 /Users/octocat/a.psd"))).toHaveLength(1);
  });

  it.each(["LICENSE", "LICENCE.md", "license.txt", "COPYING"])(
    "takes %s as the licence",
    (name) => {
      expect(scanForListing([file(name, "MIT License")], "panel")).toEqual([]);
    },
  );

  it("refuses no licence, an empty one, and one in a deeper folder only", () => {
    expect(scanForListing([], "panel")).toMatchObject([{ file: "LICENSE" }]);
    // A runbook holds no file without an ending, so its fix names one it takes.
    expect(scanForListing([], "runbook")).toMatchObject([{ file: "LICENSE.txt" }]);
    expect(scanForListing([file("LICENSE.md", " \n")], "panel")).toMatchObject([
      { refusal: "LICENSE.md is empty.", file: "LICENSE.md" },
    ]);
    expect(scanForListing([file("lib/LICENSE", "MIT License")], "panel")).toHaveLength(1);
  });
});
