import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { openedPreview } from "../../../tests/helpers/openedPreview";
import { fitsPost, postWords, previewCode, sealPreview } from "./linkPreview";

/**
 * A shared link's own preview (docs/card-links.md, "Preview in posts and chats"), from the approved Invitation design:
 * it says who shared the card, whether it wants input, how many choices it holds and until when, in the card's
 * language, and never a word of the card or how many people voted.
 */

/** January 14, 2027, at noon UTC: the same day in every time zone the checks run in. */
const UNTIL = Date.parse("2027-01-14T12:00:00Z");
const QUESTION = `<fieldset><legend>How often?</legend>
<label><input type="radio" name="pace" value="monthly"> Once a month</label>
<label><input type="radio" name="pace" value="weekly"> Every week</label>
<label><input type="radio" name="pace" value="never"> Not at all</label></fieldset>`;
const PAIR =
  '<figure data-inf-compare=""><img src="data:," alt="Old cart"><img src="data:," alt="New cart"></figure>';
const BUTTONS = [
  { id: "once", label: "Round once" },
  { id: "both", label: "Keep both" },
];

const words = (
  copy: Partial<Parameters<typeof postWords>[0]>,
  facts: Partial<Parameters<typeof postWords>[1]> = {},
) =>
  postWords(
    { author: "Sam", language: "en", html: "<p>Tax is rounded twice.</p>", buttons: [], ...copy },
    { until: UNTIL, answered: false, hidden: () => false, ...facts },
  );

describe("a link's own preview", () => {
  it("says a card with a question wants input, with its choices and its last day", async () => {
    expect(await words({ html: QUESTION, buttons: BUTTONS })).toEqual({
      picture: {
        language: "en",
        name: "Sam",
        what: "wants your input",
        foot: "3 choices · Open until January 14",
      },
      post: {
        title: "Sam wants your input",
        titleOnX: "Open the card to answer",
        description: "3 choices · Open until January 14",
      },
    });
  });

  it("counts the buttons of a card without a question, and asks nothing where one button only acknowledges", async () => {
    const asked = await words({ buttons: BUTTONS });
    expect([asked.picture.what, asked.picture.foot]).toEqual([
      "wants your input",
      "2 choices · Open until January 14",
    ]);
    const told = await words({ buttons: BUTTONS.slice(0, 1) });
    expect([told.post.title, told.post.description, told.post.titleOnX]).toEqual([
      "Sam shared a card",
      "Open until January 14",
      "Open the card to read it",
    ]);
  });

  it("names a before and after, and asks for nothing once the author answered", async () => {
    expect((await words({ html: PAIR })).post.title).toBe("Sam shared a before and after");
    expect((await words({ html: QUESTION, buttons: BUTTONS }, { answered: true })).post.title).toBe(
      "Sam shared a card",
    );
  });

  it("leaves out a name the author did not type or that holds a hidden word", async () => {
    const nameless = await words({ author: undefined });
    expect(nameless.post.title).toBe("Someone shared a card");
    const hidden = await words(
      { author: "Sam of Northwind" },
      { hidden: (text) => text.includes("Northwind") },
    );
    expect(hidden).toEqual(nameless);
  });

  it("keeps a typed name to one line, with no character that could turn the words around", async () => {
    const { post } = await words({ author: "Sam\n\u202Eshared nothing" });
    expect(post.title).not.toMatch(/[\n\u202E]/u);
    expect(post.title).toMatch(/^Sam .*shared a card$/);
  });

  it("speaks the card's language", async () => {
    const japanese = await words({ language: "ja", buttons: BUTTONS });
    expect(japanese.picture.language).toBe("ja");
    expect(japanese.picture.foot).toContain("1月14日");
    const arabic = await words({ language: "ar", buttons: BUTTONS });
    expect(arabic.picture.what).toMatch(/\p{Script=Arabic}/u);
  });

  // INF-19366, the approved plan: Arabic runs right to left. A post, the panel and the iPhone take a line's direction
  // from its first letter, so a Latin name would turn the title around without the mark before it.
  it("leads an Arabic title that opens with a Latin name with a right-to-left mark", async () => {
    const latin = await words({ language: "ar", author: "Sam", buttons: BUTTONS });
    expect(latin.post.title).toBe("\u200FSam بانتظار رأيك");
    const arabic = await words({ language: "ar", author: "سامي", buttons: BUTTONS });
    expect(arabic.post.title).toBe("سامي بانتظار رأيك");
  });

  // The service's own reference sealer (the infinitary-infra repository's scripts/share-preview-seal.mjs) gives this
  // code for these bytes.
  it("opens with the code the share service works out, in the layout it reads", () => {
    const code = previewCode(Uint8Array.from({ length: 32 }, (_, at) => at));
    expect(code).toBe("Mdsu3ivMZ7Y8ByRGfEFT5A");
    const picture = readFileSync(join(import.meta.dirname, "../../main/linkPreview/sealed.jpg"));
    const post = {
      title: "Sam shared a card",
      titleOnX: "Open the card to read it",
      description: "Open until January 14 …",
    };
    const sealed = Buffer.from(sealPreview(code, post, picture));
    const read = openedPreview(
      sealed,
      `https://share.getinfinitary.com/c/${"A".repeat(22)}/${code}`,
    );
    expect(read.said).toEqual(post);
    expect(read.picture.equals(picture)).toBe(true);
  });

  it("takes only a JPEG of the size posts show", () => {
    const pictures = join(import.meta.dirname, "../../main/linkPreview");
    expect(fitsPost(readFileSync(join(pictures, "sealed.jpg")))).toBe(true);
    expect(fitsPost(readFileSync(join(pictures, "eclipse-dark.jpg")))).toBe(false);
    // The same picture with one side alone off by a pixel in its JPEG frame header: 2 bytes of height, then of width.
    const right = readFileSync(join(pictures, "sealed.jpg"));
    const sides = Buffer.from([0x02, 0x76, 0x04, 0xb0]);
    const at = right.indexOf(sides);
    for (const byte of [at + 1, at + 3]) {
      const wrong = Buffer.from(right);
      wrong[byte] = (wrong[byte] ?? 0) + 1;
      expect(fitsPost(wrong)).toBe(false);
    }
    expect(fitsPost(Buffer.from("not a picture"))).toBe(false);
  });
});
