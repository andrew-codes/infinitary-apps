import { TIERED_STORY_HEADINGS } from "@shared/cardHeadings";
import { cardMediaUrl, cardPictureUrl } from "@shared/cardPictures";
import { said, saidMark } from "@shared/i18n/said";
import type { AuthorStoryBlock, AuthorStoryMedia, AuthorStorySpan } from "../forge/authorStory";
import { presentationHtmlText as html } from "../forge/presentationText";
import { STORY_CHANGED_HEAD, storyNewHead, storyViewTable } from "../forge/presentationTiers";
import type { KeptAuthorStory } from "./theirStory";

/**
 * Someone else's own story as the views draw it on a card (docs/forge.md,
 * "Someone else's own story"): one closed fold titled with their handle, laid
 * out as a merge card lays out its own. Every tag here is this file's own;
 * the author's words go in only through `html`, and a picture only as the
 * app's own copy of it. Their risk table stays text, so the card's own
 * assessment is the only one drawn as the app's.
 */
export function theirStoryFold(
  kept: KeptAuthorStory,
  { handle, earlier }: { handle: string; earlier: boolean },
): string {
  const { story, media } = kept;
  const draw = (blocks: readonly AuthorStoryBlock[]) => blocksOf(blocks, media);
  const fold = (title: string, content: string) =>
    content ? `<details><summary>${title}</summary>${content}</details>` : "";
  const [why, whatChanged, beforeAndAfter, checked] = TIERED_STORY_HEADINGS;
  return [
    "<details>",
    saidMark(said("authorStoryTitle", { handle }), "summary"),
    `<p class="inf-muted">${saidMark(said("authorStoryUnchecked", { handle }))}${earlier ? ` ${saidMark(said("authorStoryEarlier"))}` : ""}</p>`,
    `<h3>${why}</h3>`,
    draw(story.why),
    `<h3>${whatChanged}</h3>`,
    draw(story.whatChanged),
    `<h3>${beforeAndAfter}</h3>`,
    draw(story.beforeAndAfter),
    `<h3>${checked}</h3>`,
    draw(story.checked),
    // i18n-exempt: a story's own heading, English wherever the app draws one
    fold("How it was checked", draw(story.howChecked)),
    ...story.sections.map(({ title, blocks }) => `<h3>${html(title)}</h3>${draw(blocks)}`),
    "<h3>Risk</h3>",
    `<p>${html(story.riskLine)}</p>`,
    // i18n-exempt: a story's own heading, English wherever the app draws one
    fold(
      "Full risk assessment",
      tableOf(
        ["Dimension", "Level", "Why"],
        story.risk.map(({ label, level, why: reason }) => [html(label), html(level), html(reason)]),
      ),
    ),
    story.requiredActions.length ? `<h3>Required actions</h3>${draw(story.requiredActions)}` : "",
    // i18n-exempt: a story's own heading, English wherever the app draws one
    fold("Not done", story.notDone.map((line) => `<p>${html(line)}</p>`).join("")),
    "</details>",
  ].join("");
}

type Media = KeptAuthorStory["media"];

const words = (spans: readonly AuthorStorySpan[]) =>
  spans
    .map(({ text, strong }) => {
      const escaped = html(text).replaceAll("\n", "<br>");
      return strong ? `<strong>${escaped}</strong>` : escaped;
    })
    .join("");

const tableOf = (head: readonly string[], rows: readonly string[][]) =>
  `<table><thead><tr>${head.map((cell) => `<th scope="col">${cell}</th>`).join("")}</tr></thead><tbody>${rows.map((row) => `<tr>${row.map((cell) => `<td>${cell}</td>`).join("")}</tr>`).join("")}</tbody></table>`;

function mediaOf({ url, alt }: AuthorStoryMedia, media: Media): string {
  const kept = Object.hasOwn(media, url) ? media[url] : undefined;
  if (!kept)
    return `<p class="inf-muted">${saidMark(said("authorStoryPictureMissing"))} ${html(alt)}</p>`;
  const shown = kept.kind === "picture" ? kept.file : kept.poster;
  const demo =
    kept.kind === "recording"
      ? // i18n-exempt: attributes, no words
        ` data-inf-demo="${html(named(kept.file, cardMediaUrl))}" data-inf-demo-duration="${kept.durationMs}"${kept.sound ? ' data-inf-demo-sound="true"' : ""}`
      : "";
  return `<figure${demo} style="margin:0"><img src="${html(named(shown, cardPictureUrl))}" alt="${html(alt)}" width="${kept.width}" height="${kept.height}"></figure>`;
}

/** A kept copy's address on the frame scheme, from the file name the kept story's schema already checked. */
function named<Extension extends string>(
  file: string,
  url: (id: string, extension: Extension) => string,
): string {
  const dot = file.lastIndexOf(".");
  return url(file.slice(0, dot), file.slice(dot + 1) as Extension);
}

/** A changed view whose pictures are all there is drawn as one picture split by a line, as the card's own are. */
function changedView(
  before: readonly AuthorStoryMedia[],
  after: readonly AuthorStoryMedia[],
  media: Media,
): string {
  const rows = Array.from({ length: Math.max(before.length, after.length) }, (_, index) =>
    [before[index], after[index]].map((entry) => (entry ? mediaOf(entry, media) : "")),
  );
  const pictures = [...before, ...after].every(
    ({ url }) => Object.hasOwn(media, url) && media[url]?.kind === "picture",
  );
  return storyViewTable(STORY_CHANGED_HEAD, rows, pictures);
}

/** Whether a block is the bold word the app puts over one side of a view it does not pair. */
const side = (block: AuthorStoryBlock | undefined, word: string) =>
  block?.kind === "text" &&
  block.spans.length === 1 &&
  block.spans[0]?.strong === true &&
  block.spans[0].text === word;

function blocksOf(blocks: readonly AuthorStoryBlock[], media: Media): string {
  const drawn: string[] = [];
  let at = 0;
  const run = () => {
    const found: AuthorStoryMedia[] = [];
    for (let next = blocks[at]; next?.kind === "media"; next = blocks[++at]) found.push(next.media);
    return found;
  };
  while (at < blocks.length) {
    const block = blocks[at++] as AuthorStoryBlock;
    if (block.kind !== "heading") {
      drawn.push(blockOf(block, media));
      continue;
    }
    drawn.push(`<p>${html(block.text)}</p>`);
    const next = blocks[at];
    if (block.isNew && next?.kind === "row") {
      at++;
      drawn.push(newView(next.pictures, 2, media));
      continue;
    }
    // A view the app did not pair on the page, such as one of recordings, is still one view here.
    const from = at;
    let before: AuthorStoryMedia[] = [];
    // i18n-exempt: the word the description holds
    if (side(blocks[at], "Before")) {
      at++;
      before = run();
    }
    let after: AuthorStoryMedia[] = [];
    // i18n-exempt: the word the description holds
    if (side(blocks[at], "After")) {
      at++;
      after = run();
    }
    if (!after.length) at = from;
    else drawn.push(block.isNew ? newView(after, 1, media) : changedView(before, after, media));
  }
  return drawn.join("");
}

function newView(pictures: readonly AuthorStoryMedia[], columns: number, media: Media): string {
  const rows = Array.from({ length: Math.ceil(pictures.length / columns) }, (_, index) =>
    pictures.slice(index * columns, (index + 1) * columns).map((entry) => mediaOf(entry, media)),
  );
  return storyViewTable(storyNewHead(columns), rows);
}

function blockOf(block: AuthorStoryBlock, media: Media): string {
  switch (block.kind) {
    case "text":
      return `<p>${words(block.spans)}</p>`;
    case "code":
      return `<pre><code>${html(block.text)}</code></pre>`;
    case "heading":
      return `<p>${html(block.text)}</p>`;
    case "table":
      return tableOf(
        block.head.map(words),
        block.rows.map((row) => row.map(words)),
      );
    case "media":
      return mediaOf(block.media, media);
    case "pair":
      return changedView(block.before, block.after, media);
    case "row":
      return storyViewTable(`<th scope="colgroup" colspan="${block.pictures.length}">After</th>`, [
        block.pictures.map((entry) => mediaOf(entry, media)),
      ]);
    case "list":
      return listOf(block);
  }
}

function listOf(block: Extract<AuthorStoryBlock, { kind: "list" }>): string {
  const items: { own: string; under: string[] }[] = [];
  for (const { spans, nested, checked } of block.items) {
    const own = `${checked ? "✓ " : ""}${words(spans)}`;
    const over = items.at(-1);
    if (nested && over) over.under.push(`<li>${own}</li>`);
    else items.push({ own, under: [] });
  }
  const tag = block.ordered ? "ol" : "ul";
  return `<${tag}>${items.map(({ own, under }) => `<li>${own}${under.length ? `<ul>${under.join("")}</ul>` : ""}</li>`).join("")}</${tag}>`;
}
