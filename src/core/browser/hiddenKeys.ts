import { createHmac, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { cutText } from "@shared/textCut";
import { KEY_HIDDEN } from "../keyFormats";
import type { BoundPage, TaskPageKeys } from "../secrets/bringSource";
import {
  addressOf,
  type Browser,
  type BrowsersCore,
  type PageEntry,
  signedIn,
  titleOf,
} from "./browserRecord";
import { browserCommand } from "./commandWords";
import {
  type KeyRefusal,
  type PageKeyRule,
  pageKeyRule,
  type SoleKey,
  soleKeyIn,
} from "./keyShapes";
import { type BrowserNode, frameHost, keysHidden, typedHidden, typedInto } from "./outline";

/**
 * A key a signed-in page shows, moved into Secrets on the captain's press
 * with its crewmate never reading it (docs/secrets.md, "Bringing a key a
 * website shows"). A crewmate names a line its own answer hid a key in;
 * `bind` keeps, in this process alone, which page, element, words and key
 * that was, and hands the card the words without the key; `read` finds the
 * same place again at the press and gives the key up only while every one of
 * those still holds.
 *
 * Text someone typed never qualifies: it reads `(value hidden)`, and may be
 * a card number, a code or a password.
 */

/** Brings of one task that may wait at once and still find their place. */
const PLACES_KEPT = 20;
/** How long a page may take to be read before the press or the ask gives up. */
const READ_MS = 30_000;
/** How many pieces of text before a key its card shows beside it, and one further back when none of these says anything. */
const BESIDE_PIECES = 2;
const PIECE_SHOWN = 80;
const BESIDE_SHOWN = 240;
const TITLE_SHOWN = 160;

/** Two boxes nearer than this many page pixels show their text with no space between. */
const TOUCHING_PX = 2;

/** What only wraps or styles words, so a page may use one for each line of one key. */
const PLAIN = new Set(["generic", "none"]);
const WRAPS_LINES = new Set([...PLAIN, "paragraph", "code", "strong", "emphasis", "mark"]);

/** Hidden words with no letter or digit between them and the end, or the start, of their text. */
const HIDDEN = KEY_HIDDEN.replace(/[[\]]/g, "\\$&");
const ENDS_HIDDEN = new RegExp(`${HIDDEN}[^\\p{L}\\p{N}]*$`, "u");
const STARTS_HIDDEN = new RegExp(`^[^\\p{L}\\p{N}]*${HIDDEN}`, "u");

type KeyPlace = {
  browser: Browser;
  entry: PageEntry;
  address: string;
  target: number;
  shown: Omit<BoundPage, "kind" | "place">;
  role: string;
  /** Keyed by a secret of this process, so what it keeps of the key tells nothing about it. */
  digest: Buffer;
};

type Found = Pick<KeyPlace, "shown" | "role"> & { value: string };
type Refusal = KeyRefusal | "typed" | "open" | "not-hidden" | "gone" | "slow" | "no-site";

// i18n-exempt: served to the asking crewmate, which reads English
const LOOK = `Run ${browserCommand("snapshot")} for the page's refs now`;

// i18n-exempt: served to the asking crewmate, which reads English
const REFUSED: Record<Refusal, string> = {
  none: `Nothing in that line reads ${KEY_HIDDEN}, so nothing was asked. Point at the line whose own words read ${KEY_HIDDEN}: a key only in a link's address, a tooltip or a field's value cannot be moved this way.`,
  several: `That line hides more than one key, so nothing was asked: point at a line that shows one key alone, such as after opening that key's own page. One recovery code written with a space inside reads this way too: when no line shows it alone, ask the captain on a card to keep it.`,
  joined:
    "The hidden words there run on into other characters, or into more hidden words on the line before or after, so where the key starts or ends cannot be told, and nothing was asked. If the page can show the key alone, such as in its own dialog, open that and point there; otherwise ask the captain on a card to keep it.",
  address:
    "The key there is part of an address, not shown alone, so nothing was asked. Point at a place that shows the key by itself, or ask the captain on a card to keep it.",
  masked:
    "The page shows only part of that key, so nothing was asked. Show the whole key with the page's own control, such as Reveal, then point at it again.",
  broken:
    "The key there has spaces or line breaks inside, so it cannot be read whole off the page, and nothing was asked. Ask the captain on a card to keep it.",
  typed:
    "That place is a field or an editable part of the page, or its name repeats words the page does not show there as its own text, which may be what someone typed, so it is never read out or moved and nothing was asked. If the page also shows the key as plain text, point there; otherwise ask the captain on a card to keep it.",
  open: `Your answers hide keys only once the captain has handed this browser back or it uses a saved sign-in, so nothing here reads ${KEY_HIDDEN} and nothing was asked.`,
  "not-hidden": `Nothing at that ref reads ${KEY_HIDDEN}, so nothing was asked. ${LOOK}.`,
  gone: `The page moved while it was read, so nothing was asked. ${LOOK}, then ask again.`,
  "no-site":
    "This page has no website address of its own, so the card could not name its site, and nothing was asked. If the site also shows the key on a page with an address, open that and point there; otherwise ask the captain on a card to keep it.",
  slow: "The page did not answer in time, so nothing was asked. Try again once it has settled.",
};

const flat = (text: string) => text.replace(/\s+/g, " ").trim();
const clipped = (text: string, max: number) =>
  text.length > max ? `${cutText(text, max - 1)}…` : text;

/** A page's nodes in reading order, each with what it sits in. */
class PageReading {
  readonly parents = new Map<string, BrowserNode>();
  /** Every piece of text outside a field or an editable part, a button's or link's own included, in reading order. */
  readonly text: BrowserNode[] = [];
  /** The pieces a line break comes just after. */
  private readonly broken = new Set<string>();

  constructor(readonly nodes: readonly BrowserNode[]) {
    const byId = new Map(nodes.map((node) => [node.id, node]));
    const children = new Set(nodes.flatMap((node) => node.childIds));
    const seen = new Set<string>();
    const visit = (node: BrowserNode, typed: boolean): void => {
      if (seen.has(node.id)) return;
      seen.add(node.id);
      const last = this.text.at(-1);
      if (node.role === "LineBreak" && last) this.broken.add(last.id);
      const within = typed || typedInto(node);
      if (node.role === "StaticText" && !within && node.name !== "") this.text.push(node);
      for (const id of node.childIds) {
        const child = byId.get(id);
        if (!child) continue;
        this.parents.set(child.id, node);
        visit(child, within);
      }
    };
    for (const node of nodes) if (!children.has(node.id)) visit(node, false);
  }

  /** The node and everything it sits in, from it outward. */
  *around(node: BrowserNode): Generator<BrowserNode> {
    const seen = new Set<string>();
    let at: BrowserNode | undefined = node;
    while (at && !seen.has(at.id)) {
      seen.add(at.id);
      yield at;
      at = this.parents.get(at.id);
    }
  }

  /** What the page shows run together with a piece of text, on each side. */
  touching(node: BrowserNode): { before?: string; after?: string } {
    const at = this.text.indexOf(node);
    if (at < 0) return {};
    const before = this.text[at - 1];
    const after = this.text[at + 1];
    return {
      ...(before && this.runsOn(before, node) ? { before: before.name } : {}),
      ...(after && this.runsOn(node, after) ? { after: after.name } : {}),
    };
  }

  private runsOn(first: BrowserNode, second: BrowserNode): boolean {
    if (this.broken.has(first.id)) return false;
    if (this.parents.get(first.id) === this.parents.get(second.id)) return true;
    if (this.frame(first) !== this.frame(second)) return false;
    const [a, b] = [first.layout, second.layout];
    // Where the browser gave no layout, text in one part of the page may run together.
    if (!a || !b) return this.part(first) === this.part(second);
    const sameLine = a.y < b.y + b.height && b.y < a.y + a.height;
    return sameLine && Math.abs(b.x - (a.x + a.width)) < TOUCHING_PX;
  }

  /** The frame a node is in: each frame's document measures from its own corner. */
  private frame(node: BrowserNode): BrowserNode | undefined {
    for (const one of this.around(node)) if (one !== node && one.frameUrl) return one;
    return undefined;
  }

  /**
   * Whether the text just before or after a key goes on hiding with no word
   * between, as when a page breaks one key over lines: each line may be
   * shaped like a whole key, and two keys stacked so read the same.
   */
  goesOn(node: BrowserNode, line: string, hidden: ReadonlyMap<string, string>): boolean {
    const words = (one: BrowserNode) => hidden.get(one.id) ?? "";
    const beside = this.text.filter((one) => one === node || words(one).trim() !== "");
    const at = beside.indexOf(node);
    const here = this.part(node, WRAPS_LINES);
    const [before, after] = [beside[at - 1], beside[at + 1]].map((one) =>
      one && this.part(one, WRAPS_LINES) === here ? words(one) : "",
    ) as [string, string];
    return (
      (STARTS_HIDDEN.test(line) && ENDS_HIDDEN.test(before)) ||
      (ENDS_HIDDEN.test(line) && STARTS_HIDDEN.test(after))
    );
  }

  /** Whether a piece's words, read with its keys hidden, say what stands near them: a button's say what it does. */
  says(piece: BrowserNode, words: string): boolean {
    if (!/\p{L}/u.test(words.replaceAll(KEY_HIDDEN, ""))) return false;
    for (const one of this.around(piece)) if (one.role === "button") return false;
    return true;
  }

  /** The nearest thing the page names that holds a node, passing over the wrappers given. */
  private part(node: BrowserNode, wrappers: ReadonlySet<string> = PLAIN): BrowserNode | undefined {
    for (const one of this.around(node))
      if (one !== node && !one.ignored && !wrappers.has(one.role)) return one;
    return undefined;
  }
}

export class HiddenKeys {
  private readonly places = new Map<string, Map<string, KeyPlace>>();
  private readonly secret = randomBytes(32);

  constructor(private readonly core: BrowsersCore) {}

  /** One task's own browser alone: the task is the channel's, never the request's words. */
  forTask(task: string): TaskPageKeys {
    return {
      bind: (ref) => this.bind(task, ref),
      read: async (page) => {
        const value = await this.read(task, page);
        return value === undefined ? "changed" : { output: Buffer.from(value, "utf8") };
      },
    };
  }

  /** The task's browser went: nothing it showed can be read again. */
  forget(task: string): void {
    this.places.delete(task);
  }

  private bind(task: string, ref: string): Promise<BoundPage | { refused: string }> {
    return this.core.serial(task, async () => {
      const browser = this.core.browsers.get(task);
      if (!browser) return { refused: this.core.commands.noBrowser(task).text };
      if (browser.control !== "crewmate")
        return {
          // i18n-exempt: served to the asking crewmate, which reads English
          refused:
            "The captain has this task's browser or was asked to take it, so nothing was asked. Ask once it is handed back and you have taken a fresh look.",
        };
      this.core.touch(task, browser);
      const entry = browser.current;
      const known = entry.refs.resolve(ref);
      if (!known) return { refused: this.core.commands.refusedRef(task, browser, ref) };
      if (!signedIn(browser)) return { refused: REFUSED.open };
      const address = addressOf(browser, entry);
      const found = await this.find(browser, entry, known.target);
      if (typeof found === "string") return { refused: REFUSED[found] };
      if (this.core.browsers.get(task) !== browser || addressOf(browser, entry) !== address)
        return { refused: REFUSED.gone };
      const place = randomUUID();
      const kept = this.places.get(task) ?? new Map<string, KeyPlace>();
      this.places.set(task, kept);
      kept.set(place, {
        browser,
        entry,
        address,
        target: known.target,
        shown: found.shown,
        role: found.role,
        digest: this.digest(found.value),
      });
      for (const old of kept.keys()) {
        if (kept.size <= PLACES_KEPT) break;
        kept.delete(old);
      }
      return { kind: "page", place, ...found.shown };
    });
  }

  /**
   * The key, while the page is as the card showed it. The captain may hold
   * the browser as they press, such as to look at the page first: that alone
   * changes nothing here, since it is their press.
   */
  private read(task: string, page: BoundPage): Promise<string | undefined> {
    return this.core.serial(task, async () => {
      const kept = this.places.get(task)?.get(page.place);
      if (!kept || !sameWords(kept.shown, page)) return undefined;
      const { browser, entry } = kept;
      const standing = () =>
        this.core.browsers.get(task) === browser &&
        browser.pages.includes(entry) &&
        signedIn(browser) &&
        addressOf(browser, entry) === kept.address;
      if (!standing()) return undefined;
      const found = await this.find(browser, entry, kept.target);
      if (typeof found === "string" || !standing()) return undefined;
      if (found.role !== kept.role || !sameWords(found.shown, kept.shown)) return undefined;
      return timingSafeEqual(this.digest(found.value), kept.digest) ? found.value : undefined;
    });
  }

  private digest(value: string): Buffer {
    return createHmac("sha256", this.secret).update(value).digest();
  }

  /** The one hidden key at an element now, with the words its card shows, or why there is none. */
  private async find(browser: Browser, entry: PageEntry, target: number): Promise<Found | Refusal> {
    const raw = await this.nodesOf(entry);
    if (!raw) return "slow";
    const { nodes } = typedHidden(raw);
    const at = nodes.findIndex((one) => one.target === target);
    const node = nodes[at];
    if (!node) return "not-hidden";
    const page = new PageReading(nodes);
    const site = frameHost(addressOf(browser, entry));
    if (!site) return "no-site";
    const rule = pageKeyRule(nodes);
    const key = soleKeyIn(node.name, rule(node, node.name), page.touching(node));
    if (key === "none" && node.name !== raw[at]?.name) return "typed";
    if (typeof key === "string") return key;
    const piece = pieceShowing(page, node, rule, key.value);
    if (typeof piece === "string") return piece;
    const hidden = new Map(keysHidden(nodes).nodes.map((one) => [one.id, one.name]));
    if (page.goesOn(piece.text, piece.key.line, hidden)) return "joined";
    const pieces: string[] = [];
    // In a list of codes the pieces just before one are other codes, bullets and Copy buttons.
    let told = false;
    for (const one of page.text.slice(0, page.text.indexOf(piece.text)).reverse()) {
      const words = flat(hidden.get(one.id) ?? "");
      const says = page.says(one, words);
      if (words && (says || pieces.length < BESIDE_PIECES))
        pieces.unshift(clipped(words, PIECE_SHOWN));
      told ||= says;
      if (told && pieces.length >= BESIDE_PIECES) break;
    }
    // Only a web host is named: a frame's own `data:` address holds its whole content.
    const frame = [...page.around(node)].map((one) => frameHost(one.frameUrl)).find(Boolean);
    return {
      value: piece.key.value,
      role: node.role,
      shown: {
        site,
        ...(frame && frame !== site ? { frame } : {}),
        title: clipped(flat(titleOf(browser, entry)), TITLE_SHOWN),
        beside: clipped([...pieces, flat(piece.key.line)].join(" · "), BESIDE_SHOWN),
      },
    };
  }

  private async nodesOf(entry: PageEntry): Promise<BrowserNode[] | undefined> {
    let cancel: (() => void) | undefined;
    const bound = new Promise<undefined>((resolve) => {
      cancel = this.core.timer(READ_MS, () => resolve(undefined));
    });
    try {
      return await Promise.race([entry.page.nodes().catch(() => undefined), bound]);
    } finally {
      cancel?.();
    }
  }
}

/**
 * The page's own text at an element that shows its key. A field's own name
 * and a name the page wrote out itself, such as an `aria-label`, are no text
 * the page shows, so a name alone never says the page shows the key.
 */
function pieceShowing(
  page: PageReading,
  node: BrowserNode,
  rule: PageKeyRule,
  value: string,
): { text: BrowserNode; key: SoleKey } | KeyRefusal | "typed" {
  let refused: KeyRefusal | undefined;
  for (const text of page.text) {
    if (![...page.around(text)].includes(node)) continue;
    const key = soleKeyIn(text.name, rule(text, text.name), page.touching(text));
    if (typeof key !== "string") {
      if (key.value === value) return { text, key };
    } else if (key !== "none") refused ??= key;
  }
  return refused ?? "typed";
}

function sameWords(a: KeyPlace["shown"], b: KeyPlace["shown"]): boolean {
  return a.site === b.site && a.frame === b.frame && a.title === b.title && a.beside === b.beside;
}
