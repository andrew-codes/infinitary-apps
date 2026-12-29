import type { Card } from "@shared/cards";
import { inLanguage } from "@shared/i18n/current";
import { wordSaidBody } from "@shared/i18n/said";
import type { MergeReview } from "@shared/mergeReview";
import { splitSettleFacts } from "@shared/settleFacts";
import { describe, expect, it, vi } from "vitest";
import {
  AUTHOR_MEDIA,
  AUTHOR_URLS,
  authorDescription,
  playsWithPoster,
} from "../../../tests/helpers/authorStory";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { TheirStories } from "./theirStory";

const FIRST = "9c551a6d0b2f4e1a8c3d5b7e9f1a2c4e6b8d0f13";
const LATER = "5b69b7e32257d7e49adb27d02ea21019ca45d3f4";
const FACTS = '<div class="inf-facts" data-facts><span>checks passed</span></div>';

const bytesOf = (url: string) => {
  const name = Object.entries(AUTHOR_URLS.github).find(([, known]) => known === url)?.[0];
  return AUTHOR_MEDIA[name as keyof typeof AUTHOR_MEDIA].bytes;
};
/** Asked for only by a card drawn before its story was read back from its file. */
const redraw = vi.fn();
const card = (body = `<p>The crew's story.</p>${FACTS}`) =>
  ({ id: "merge", taskId: "ab12cd34", body }) as Card;

// Intent: INF-16705's approved plan, part 2: the host draws the author's own story "in a closed
// fold after the crew's story, titled with their handle", its pictures "downloaded under the
// captain's sign-in into the card's own files, since card frames have no network".
describe("someone else's own story on a card", () => {
  const arrange = () => {
    const dir = scratchDir("infinitary-their-story-");
    const download = vi.fn(async (url: string, _max: number): Promise<Uint8Array> => bytesOf(url));
    const keep = (
      stories: TheirStories,
      patch: Partial<Parameters<TheirStories["keep"]>[1]> = {},
    ) =>
      stories.keep("ab12cd34", {
        description: authorDescription(),
        host: "github",
        head: FIRST,
        earlier: [],
        download,
        ...patch,
      });
    return {
      dir,
      download,
      keep,
      stories: new TheirStories({ dir: () => dir, probe: playsWithPoster }),
    };
  };

  it("draws a closed fold after the crew's story and before the fact strip, with the app's copies", async () => {
    const { stories, keep } = arrange();
    const kept = await keep(stories);
    const file = kept?.ref.file as string;
    const { body } = stories.draw(card(), { handle: "octo-crew", file, earlier: false }, redraw);
    expect(body.startsWith("<p>The crew's story.</p><details><summary")).toBe(true);
    expect(body).toContain(">@octo-crew's own story</summary>");
    expect(body).toContain("These are @octo-crew's words. The app has not checked them.");
    expect(body).not.toContain("earlier version");
    expect(splitSettleFacts(body)?.facts).toBe(FACTS);
    expect(body.endsWith(FACTS)).toBe(true);
    expect(body.match(/data-inf-compare/g)).toHaveLength(1);
    expect(body.match(/data-inf-demo="app-frame:\/\/media\/[^"]+\.mp4"/g)).toHaveLength(1);
    expect(kept?.missing).toBe(0);
    expect(inLanguage("de", () => wordSaidBody(body).body)).toContain(
      ">Eigene Beschreibung von @octo-crew</summary>",
    );
  });

  it("says a story at an earlier version is one", async () => {
    const { stories, keep } = arrange();
    const file = (await keep(stories))?.ref.file as string;
    const { body } = stories.draw(card(), { handle: "octo-crew", file, earlier: true }, redraw);
    expect(body).toContain("They are about an earlier version than this card's.");
  });

  it("keeps an unchanged story's first version and copies, and reads a changed one afresh", async () => {
    const { dir, stories, keep, download } = arrange();
    const first = await keep(stories);
    expect(download).toHaveBeenCalledTimes(3);
    const earlier = [{ authorStory: first?.ref } as MergeReview];
    // As after a restart: nothing in memory, only the kept files.
    const restarted = new TheirStories({ dir: () => dir, probe: playsWithPoster });
    expect((await keep(restarted, { head: LATER, earlier }))?.ref).toEqual(first?.ref);
    expect(download).toHaveBeenCalledTimes(3);
    const changed = await keep(restarted, {
      head: LATER,
      earlier,
      description: authorDescription("github", { unfinished: ["Nothing is left."] }),
    });
    expect(changed?.ref.head).toBe(LATER);
  });

  it("shows a picture that could not be fetched as its words, and tries it again", async () => {
    const { stories, keep, download } = arrange();
    download.mockRejectedValueOnce(new Error("GitHub answered 404 for the attachment."));
    const first = await keep(stories);
    expect(first?.missing).toBe(1);
    const file = first?.ref.file as string;
    const { body } = stories.draw(card(), { handle: "octo-crew", file, earlier: false }, redraw);
    expect(body).toContain("Not loaded:</span> The footer with its last word cut");
    expect(body).not.toContain("github.com");
    const again = await keep(stories, { earlier: [{ authorStory: first?.ref } as MergeReview] });
    expect(again?.missing).toBe(0);
    expect(download).toHaveBeenCalledTimes(4);
  });

  it("keeps nothing for a file that is not the picture its address says", async () => {
    const { stories, keep, download } = arrange();
    download.mockResolvedValue(Buffer.from("<html>Sign in to GitHub</html>"));
    expect((await keep(stories))?.missing).toBe(3);
  });

  it("leaves the card as it is when the kept story is gone or the two would not open together", async () => {
    const { stories, keep } = arrange();
    const file = (await keep(stories))?.ref.file as string;
    const theirs = { handle: "octo-crew", file, earlier: false };
    const plain = card();
    expect(stories.draw(plain, undefined, redraw)).toBe(plain);
    const gone = { ...theirs, file: "ab12cd34-gone.json" };
    expect(stories.draw(plain, gone, redraw)).toBe(plain);
    // The window opens a frame of at most 524,288 characters.
    const long = card(`<p>${"a".repeat(523_000)}</p>${FACTS}`);
    expect(stories.draw(long, theirs, redraw).body).toBe(long.body);
  });

  // Intent: the same plan: "Desktop, iPhone, iPad and Android draw it alike". The iPhone app keeps
  // a drawn body under one offer, so a story joining or changing there is seen only by its name.
  it("names the story the body draws, another name for each one it can draw", async () => {
    const { stories, keep } = arrange();
    const mark = { handle: "octo-crew", host: "github.com", request: "pull" } as const;
    const marked = { ...card(), theirs: mark } as Card;
    const first = (await keep(stories))?.ref.file as string;
    const edited = authorDescription("github", { unfinished: ["Nothing is left."] });
    const second = (await keep(stories, { description: edited }))?.ref.file as string;
    const named = (file: string, patch: { earlier?: boolean; handle?: string } = {}) =>
      stories.draw(marked, { handle: "octo-crew", file, earlier: false, ...patch }, redraw).theirs
        ?.story;
    const names = [
      named(first),
      named(second),
      named(first, { earlier: true }),
      named(first, { handle: "octo-renamed" }),
    ];
    expect(names).toEqual(Array(4).fill(expect.stringMatching(/^[0-9a-f]{32}$/)));
    expect(new Set(names).size).toBe(4);
    expect(named(first)).toBe(names[0]);
    const undrawn = stories.draw(
      marked,
      { handle: "octo-crew", file: "ab12cd34-gone.json", earlier: false },
      redraw,
    );
    expect(undrawn.theirs).toEqual(mark);
  });

  it("reads a kept story back after a restart and asks for the card again", async () => {
    const { dir, stories, keep } = arrange();
    const file = (await keep(stories))?.ref.file as string;
    const theirs = { handle: "octo-crew", file, earlier: false };
    const restarted = new TheirStories({ dir: () => dir, probe: playsWithPoster });
    const plain = card();
    await new Promise<void>((loaded) => {
      expect(restarted.draw(plain, theirs, loaded)).toBe(plain);
    });
    expect(restarted.draw(plain, theirs, redraw).body).toContain(
      "@octo-crew's own story</summary>",
    );
  });
});
