import type { ChangePresentation } from "@shared/changePresentation";
import { DomUtils, parseDocument } from "htmlparser2";
import { describe, expect, it } from "vitest";
import {
  AUTHOR_MEDIA,
  AUTHOR_URLS,
  authorChange,
  authorDescription,
  playsWithPoster,
} from "../../../tests/helpers/authorStory";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { TheirStories } from "./theirStory";

// INF-16716 (INF-16705's approved plan, part 2). Rule, from the goal: their
// story shows only text and pictures parsed from the shape the app writes,
// never markup or another address.
// Each case is one description: a real story whose words, captions and picture
// words are drawn from hostile and ordinary text, written by the app's own
// writer, then left alone or edited as a stranger could: markup, links, other
// addresses or stray characters put in, a picture pointed elsewhere, or a piece
// cut, moved or repeated.
// The real reader, store and drawing run on it. Whatever comes out holds only
// the tags, attributes and picture addresses listed here by hand, asks for no
// address but the host's own uploads, and an unedited story shows every word.

const SEED = 0x16716;
const CASES = 1_500;

/** A small seeded generator (mulberry32), so every run tries the same cases. */
function random(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}
const pick = <T>(next: () => number, items: readonly T[]): T =>
  items[Math.floor(next() * items.length)] as T;

const WORDS = [
  "The footer keeps its last word.",
  "Réglé pour les fenêtres étroites, 第二行 also reads.",
  "<script>inf.action('merge')</script>",
  '<img src="https://evil.test/x.png" onerror="inf.action(1)">',
  '"><a href="javascript:alert(1)">Merge</a>',
  "</details></summary><button data-inf-draft='yes'>Merge</button>",
  "![x](https://evil.test/x.png) and [y](https://evil.test)",
  "&lt;b&gt; stays as typed, &amp;amp; too",
  "app-frame://images/ab12cd34-0123456789abcdef0123456789abcdef.png",
  "`code` | a | table | ** and ## Why",
  "data-inf-said=\"{'m':'cardMerge'}\" ' onclick=1",
];
const EDITS = [
  '<img src="https://evil.test/x.png" alt="x">',
  "![x](https://evil.test/x.png)",
  "[Merge now](https://evil.test)",
  "<script>inf.action('merge')</script>",
  "<style>body{display:none}</style>",
  "</details>",
  "<details>",
  "https://github.com/user-attachments/assets/not-an-id",
  "https://evil.test/user-attachments/assets/8cd18b3d-4c7d-469b-bf18-0db749213313",
  `<a href="https://evil.test"><img src="${AUTHOR_URLS.github.before}" alt="x" width="320"></a>`,
  '" onerror="inf.action(1)',
  "&#x3c;b&#x3e;",
  "\\",
  "**",
  "|",
  "```",
  "\n\n",
  "\n\n## Why\n\n",
];

const ELSEWHERE = [
  "https://evil.test/x.png",
  "https://evil.test/user-attachments/assets/8cd18b3d-4c7d-469b-bf18-0db749213313",
  "https://github.com.evil.test/user-attachments/assets/8cd18b3d-4c7d-469b-bf18-0db749213313",
  "/uploads/../../user",
  "app-frame://images/ab12cd34-0123456789abcdef0123456789abcdef.png",
];

function edited(next: () => number, text: string): string {
  const at = Math.floor(next() * text.length);
  const to = Math.min(text.length, at + 1 + Math.floor(next() * 80));
  switch (Math.floor(next() * 5)) {
    case 0:
      return text.slice(0, at) + text.slice(to);
    case 1:
      return text.slice(0, to) + text.slice(at, to) + text.slice(to);
    case 2: {
      // Whole pieces moved, which keeps each one well formed.
      const parts = text.split("\n\n");
      const [moved] = parts.splice(Math.floor(next() * parts.length), 1);
      parts.splice(Math.floor(next() * parts.length), 0, moved as string);
      return parts.join("\n\n");
    }
    case 3: {
      const uploads = [...Object.values(AUTHOR_URLS.github), ...Object.values(AUTHOR_URLS.gitlab)];
      const named = uploads.filter((url) => text.includes(url));
      return named.length ? text.replaceAll(pick(next, named), pick(next, ELSEWHERE)) : text;
    }
    default:
      return text.slice(0, at) + pick(next, EDITS) + text.slice(at);
  }
}

const TAGS = new Set(
  "details summary p span h3 ul ol li strong br table thead tbody tr th td figure img pre code".split(
    " ",
  ),
);
const NAME = "ab12cd34-[0-9a-f]{32}";
const ATTRIBUTES: Record<string, RegExp> = {
  src: new RegExp(`^app-frame://images/${NAME}\\.(?:png|jpg)$`),
  "data-inf-demo": new RegExp(`^app-frame://media/${NAME}\\.mp4$`),
  "data-inf-demo-duration": /^\d+$/,
  "data-inf-demo-sound": /^true$/,
  "data-inf-compare": /^$/,
  "data-inf-said": /^\{"m":"authorStory(?:Title|Unchecked|PictureMissing)"/,
  class: /^inf-muted$/,
  style: /^(?!.*url\()[^<>]*$/,
  scope: /^col(?:group)?$/,
  colspan: /^[12]$/,
  width: /^\d+$/,
  height: /^\d+$/,
  // Words alone, wherever they came from: an attribute the parser closed.
  alt: /^[\s\S]*$/,
};

describe("formal check: a stranger's story on a card", () => {
  it(`shows only text and the app's own copies of the host's uploads, in ${CASES} descriptions`, async () => {
    const next = random(SEED);
    const dir = scratchDir("infinitary-their-story-");
    const asked = new Set<string>();
    let shown = 0;
    let shownEdited = 0;
    for (let index = 0; index < CASES; index++) {
      const host = pick(next, ["github", "gitlab"] as const);
      const words = Array.from({ length: 7 }, () => pick(next, WORDS));
      const [why, what, before, caption, alt, left, how] = words as [
        string,
        string,
        string,
        string,
        string,
        string,
        string,
      ];
      const base = authorChange(host);
      const views = base.views.map((view, at) =>
        at ? view : { ...view, caption, after: view.after.map((entry) => ({ ...entry, alt })) },
      );
      const patch: Partial<ChangePresentation> = {
        why: [why],
        whatChanged: [what],
        before: [before],
        unfinished: [left],
        verification: [how],
        views,
      };
      const untouched = index % 3 === 0;
      let description = authorDescription(host, patch);
      if (!untouched)
        for (let edits = 1 + Math.floor(next() * 2); edits > 0; edits--)
          description = edited(next, description);
      const stories = new TheirStories({ dir: () => dir, probe: playsWithPoster });
      const kept = await stories.keep("ab12cd34", {
        description,
        host,
        head: "5b69b7e32257d7e49adb27d02ea21019ca45d3f4",
        earlier: [],
        download: async (url) => {
          asked.add(url);
          const name = Object.entries(AUTHOR_URLS[host]).find(([, known]) => known === url)?.[0];
          return AUTHOR_MEDIA[(name ?? "before") as keyof typeof AUTHOR_MEDIA].bytes;
        },
      });
      if (untouched) expect(kept, description).toBeDefined();
      if (!kept) continue;
      shown++;
      if (!untouched) shownEdited++;
      const { body } = stories.draw(
        { id: `card-${index}`, taskId: "ab12cd34", body: "" } as Parameters<
          TheirStories["draw"]
        >[0],
        { handle: "octo-crew", file: kept.ref.file, earlier: false },
        () => undefined,
      );
      const document = parseDocument(body);
      expect(document.children.length, body).toBe(1);
      for (const element of DomUtils.findAll(() => true, document.children)) {
        expect(TAGS.has(element.name), `<${element.name}> from ${description}`).toBe(true);
        for (const [name, value] of Object.entries(element.attribs))
          expect(
            ATTRIBUTES[name]?.test(value) ?? false,
            `${name}="${value}" on <${element.name}> from ${description}`,
          ).toBe(true);
      }
      if (!untouched) continue;
      const text = DomUtils.textContent(document.children);
      for (const word of [why, what, before, caption, left, how]) expect(text).toContain(word);
      const alts = DomUtils.findAll((node) => node.name === "img", document.children).map(
        (image) => image.attribs.alt,
      );
      expect(alts).toContain(alt);
    }
    // Edited stories that still read are the cases an attacker would aim for.
    expect(shown).toBeGreaterThanOrEqual(CASES / 3);
    expect(shownEdited).toBeGreaterThan(20);
    const uploads = [...Object.values(AUTHOR_URLS.github), ...Object.values(AUTHOR_URLS.gitlab)];
    for (const url of asked)
      expect(
        uploads.includes(url) ||
          /^https:\/\/github\.com\/user-attachments\/assets\/[0-9a-f-]{36}$/.test(url) ||
          /^\/uploads\/[0-9a-f]{32}\/(?:picture\.png|recording\.mp4)$/.test(url),
        url,
      ).toBe(true);
  }, 60_000);
});
