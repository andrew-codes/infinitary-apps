import { describe, expect, it } from "vitest";
import { AUTHOR_URLS, authorDescription } from "../../../tests/helpers/authorStory";
import { authorStoryMedia, readAuthorStory } from "./authorStory";

// Intent: INF-16705's approved plan, part 2, for the captain's question "would we be able to
// make the merge card show what their merge card showed": the author's own story is read back
// only from the shape their Infinitary writes; "a hand edit, an older shape or any other
// description yields no story, and the card stays as now".
describe("the author's own story in a description", () => {
  it.each(["github", "gitlab"] as const)("reads back every part %s was given", (host) => {
    const story = readAuthorStory(authorDescription(host), host);
    expect(story?.why).toEqual([
      {
        kind: "text",
        spans: [{ text: "The footer cut its last word on narrow windows (seen at 1,280 px)." }],
      },
    ]);
    expect(story?.whatChanged).toEqual([
      {
        kind: "list",
        items: [
          { spans: [{ text: "The footer takes the free width first, then a second line." }] },
        ],
      },
    ]);
    expect(story?.beforeAndAfter).toContainEqual({
      kind: "pair",
      before: [
        {
          kind: "picture",
          url: AUTHOR_URLS[host].before,
          alt: "The footer with its last word cut",
        },
      ],
      after: [
        { kind: "picture", url: AUTHOR_URLS[host].after, alt: "The footer with its whole line" },
      ],
    });
    expect(JSON.stringify([story?.checked, story?.howChecked])).toContain(
      "Resized the window from 1,440 px to 900 px and read the footer.",
    );
    expect(story?.risk[0]).toMatchObject({
      level: "medium",
      why: "Every card draws this footer.",
    });
    expect(story?.notDone).toEqual(["The Android footer keeps its own layout."]);
    expect(story && authorStoryMedia(story).map(({ kind, url }) => [kind, url])).toEqual([
      ["picture", AUTHOR_URLS[host].before],
      ["picture", AUTHOR_URLS[host].after],
      ["recording", AUTHOR_URLS[host].drag],
    ]);
  });

  // Intent: INF-15990's approved plan, "One story, one report": a short story's description says
  // why and what changed once, so it holds no Before and After sentences to read back.
  it.each(["github", "gitlab"] as const)("reads back a short story on %s", (host) => {
    const text = authorDescription(host, { brief: true });
    expect(text).not.toMatch(/\*\*(?:Before|After):\*\*/);
    const story = readAuthorStory(text, host);
    expect(story?.why).toEqual(readAuthorStory(authorDescription(host), host)?.why);
    expect(story && authorStoryMedia(story).map(({ url }) => url)).toEqual([
      AUTHOR_URLS[host].before,
      AUTHOR_URLS[host].after,
      AUTHOR_URLS[host].drag,
    ]);
  });

  it("reads a description GitHub's web editor saved with its own line ends", () => {
    const text = authorDescription();
    expect(readAuthorStory(text.replaceAll("\n", "\r\n"), "github")).toEqual(
      readAuthorStory(text, "github"),
    );
  });

  it.each<[string, (text: string) => string]>([
    ["a person's own description", () => "Fixes the footer.\n\n- wraps the last word"],
    ["an older story with no Checked part", (text) => text.replace("## Checked", "## Tested")],
    ["a hand-written link", (text) => text.replace("The whole line", "[The line](https://a.test)")],
    [
      "a bare tag before a sentence",
      (text) => text.replace("The whole line", "<br>The whole line"),
    ],
    ["a tag written into a sentence", (text) => text.replace("The whole line", "<b>The line</b>")],
    [
      "a picture at another address",
      (text) => text.replaceAll(AUTHOR_URLS.github.before, "https://a.test/before.png"),
    ],
    [
      "a risk level edited in one place",
      (text) => text.replace("| medium | Every", "| low | Every"),
    ],
    ["a second story below the first", (text) => `${text}\n\n${text}`],
    ["a story inside a comment", (text) => `<!--\n\n${text}\n\n-->`],
    ["a story cut short", (text) => text.slice(0, text.indexOf("### Risk"))],
  ])("reads no story from %s", (_, edit) => {
    const text = authorDescription();
    expect(edit(text)).not.toBe(text);
    expect(readAuthorStory(edit(text), "github")).toBeUndefined();
  });

  it("reads no story from the other host's upload addresses", () => {
    expect(readAuthorStory(authorDescription("gitlab"), "github")).toBeUndefined();
    expect(readAuthorStory(authorDescription("github"), "gitlab")).toBeUndefined();
  });
});
