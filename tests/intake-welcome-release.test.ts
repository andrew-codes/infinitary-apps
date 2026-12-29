import { describe, expect, it } from "vitest";
import { checkDraft, readMethodTemplates } from "../scripts/intake/draft-check.mjs";

const { crewmateLine, releasedMark } = readMethodTemplates();
const alpha =
  " That is an alpha release; an alpha release is usually promoted to stable within a day.";
const releasePage = "https://github.com/infinitary-labs/infinitary-apps/releases/tag";

// The approved follow-up for issue #2314; the stable row exercises the same rule without the alpha sentence.
describe("the maintainer-approved follow-up for a welcome before release", () => {
  for (const { tag, prerelease } of [
    { tag: "v0.8.23-alpha.278", prerelease: true },
    { tag: "v0.8.22", prerelease: false },
  ]) {
    const url = `${releasePage}/${tag}`;
    const body = (alphaLine: string) =>
      `@bulat-gar, part of this has shipped in [${tag}](${url}).${alphaLine} A pull request for the rest is still welcome, so this issue stays open.`;
    const exact = `${crewmateLine}\n\n${body(prerelease ? alpha : "")}`;
    for (const [variant, draft, status] of [
      ["exact reply", exact, 0],
      ["changed wording", exact.replace("still welcome", "welcome"), 1],
      ["wrong alpha sentence presence", `${crewmateLine}\n\n${body(prerelease ? "" : alpha)}`, 1],
      ["wrong release link", exact.replace(url, `${releasePage}/v0.8.20`), 1],
      [
        "extra paragraph",
        `${exact}\n\nIn Settings you can now choose a live call's voice and pace.`,
        1,
      ],
      ["closing mark", `${exact}\n\n${releasedMark}`, 1],
    ] as const) {
      it(`${tag}: ${variant}`, () => {
        const result = checkDraft({
          draft,
          welcomeRelease: true,
          itemKind: "issue",
          author: "bulat-gar",
          release: tag,
          releaseUrl: url,
          prerelease,
        });
        expect(result.ok, JSON.stringify(result.problems)).toBe(status === 0);
      });
    }
  }
});
