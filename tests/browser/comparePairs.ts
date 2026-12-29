import { bodyDrawn, inCardBody, showCard, stageAtRest } from "./stack";

/**
 * The saved story both comparison files draw (its seeded home is
 * tests/helpers/browserHomes/story-layout.ts): a changed view with two
 * Before and After pairs of real release-note pictures and a new view, as the
 * legacy drawing, as the table, and one pair marked in a figure of its own.
 */
export const TABLE = "fix(cards): compare each view in one place";
export const LEGACY = "fix(cards): compare each view in one place, as saved before the table";
export const CAPTION = "The reply view in two themes";
export const NEW_CAPTION = "The choice keys in two themes";
export const FIGURE = "The reply view, marked as one pair";
export const VIEWS = [
  {
    caption: CAPTION,
    before: ["action-reply-line-dark", "action-reply-line-light"],
    after: ["anything-else-box-dark", "anything-else-box-light"],
  },
  {
    caption: NEW_CAPTION,
    before: [],
    after: ["card-choice-keys-dark", "card-choice-keys-light"],
    fresh: true,
  },
];

/** What the seeded home reads. */
export const STORY = { legacy: LEGACY, table: TABLE, figure: FIGURE, views: VIEWS };

/** The body frame's title and the selectors of the table card's pairs, for the browser's own input. */
export const BODY = `${TABLE} body`;
export const STAGE = (pair: number) => `.inf-compare-stage >> nth=${pair}`;
export const SWITCH = (pair: number, to: "slider" | "side") =>
  `.inf-compare >> nth=${pair} >> [data-inf-compare-to="${to}"]`;

export async function showDrawnCard(title: string): Promise<void> {
  await showCard(title);
  await bodyDrawn(title);
  await stageAtRest();
}

/** Returns once every picture in the card's body has decoded, so each holds its whole size. */
export async function picturesDecoded(title: string): Promise<number> {
  return inCardBody(title, async () => {
    const images = [...document.images];
    await Promise.all(images.map((image) => image.decode()));
    if (!images.every((image) => image.naturalWidth > 0)) throw new Error("A picture is empty");
    return images.length;
  });
}

/** Every pair the card draws: its mode, header, switch, stage, pictures and end notes. */
export function comparePairs(title: string) {
  return inCardBody(title, () =>
    [...document.querySelectorAll<HTMLElement>(".inf-compare")].map((block) => {
      const stage = block.querySelector<HTMLElement>(".inf-compare-stage");
      const box = (element: Element | null | undefined) => {
        const rect = element?.getBoundingClientRect();
        return rect && rect.width > 0
          ? { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom }
          : null;
      };
      const switcher = block.querySelector(".inf-compare-switch");
      const head = block.querySelector(".inf-compare-head");
      return {
        mode: block.getAttribute("data-inf-compare-mode"),
        labels: [...block.querySelectorAll("[data-inf-compare-label]")].map((label) => ({
          word: label.getAttribute("data-inf-word"),
          box: box(label),
        })),
        switch: [...block.querySelectorAll("[data-inf-compare-to]")].map((button) => ({
          word: button.getAttribute("data-inf-word"),
          checked: button.getAttribute("aria-checked"),
          focused: document.activeElement === button,
        })),
        switchBox: box(switcher),
        headBox: box(head),
        stage: stage && {
          role: stage.getAttribute("role"),
          now: Number(stage.getAttribute("aria-valuenow")),
          text: stage.getAttribute("aria-valuetext"),
          box: box(stage),
          touch: getComputedStyle(stage).touchAction,
        },
        pictures: [...block.querySelectorAll("img")].map((image) => ({
          alt: image.alt,
          natural: { w: image.naturalWidth, h: image.naturalHeight },
          box: box(image),
        })),
        ends: [...block.querySelectorAll<HTMLElement>(".inf-compare-ends")].map((note) =>
          note.hidden ? null : { word: note.getAttribute("data-inf-word"), box: box(note) },
        ),
      };
    }),
  );
}
