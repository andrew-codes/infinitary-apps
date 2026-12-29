import { describe, expect, it } from "vitest";
import { codeOfLink } from "./homeScreen";

/**
 * A page on a Home Screen takes the link Control from a web browser made, pasted
 * (docs/browser-door.md, "On an iPhone or iPad"), from the approved plan for
 * notifications in a paired browser.
 */
describe("a link pasted on a Home Screen", () => {
  const code = "q3v8Jm0xV2kT9eYbW4nR7aLp1sDf6gHc5zXu0iOyEw8";

  it("gives its code, whichever of the computer's names it is at", () => {
    expect(codeOfLink(`https://studio-mac.tail4f2a9c.ts.net:47624/pair#${code}`)).toBe(code);
    expect(codeOfLink(`  http://localhost:47624/pair#${code}\n`)).toBe(code);
  });

  it("gives none for anything else", () => {
    for (const pasted of [
      "",
      code,
      `https://studio-mac.tail4f2a9c.ts.net:47624/#${code}`,
      "https://studio-mac.tail4f2a9c.ts.net:47624/pair",
      `https://studio-mac.tail4f2a9c.ts.net:47624/pair#${code}x`,
    ])
      expect(codeOfLink(pasted)).toBeNull();
  });
});
