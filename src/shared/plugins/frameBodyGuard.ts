import { ElementType, parseDocument } from "htmlparser2";
import { CARD_BINARY_TYPE, cardLibraryName, mayNameCardLibrary } from "../cardPictures";
import { scriptSafeJson } from "./frameDocument";
import { CLASSIC_WEBRTC_GUARD, guardPlace, guardScript } from "./frameWebRtc";

/**
 * The type strings a browser runs as a classic script (the HTML standard's
 * JavaScript MIME type essence matches), compared after trimming and
 * lowercasing as it does.
 */
const CLASSIC_TYPES = new Set([
  "application/ecmascript",
  "application/javascript",
  "application/x-ecmascript",
  "application/x-javascript",
  "text/ecmascript",
  "text/javascript",
  "text/javascript1.0",
  "text/javascript1.1",
  "text/javascript1.2",
  "text/javascript1.3",
  "text/javascript1.4",
  "text/javascript1.5",
  "text/jscript",
  "text/livescript",
  "text/x-ecmascript",
  "text/x-javascript",
]);

const ASCII_WHITESPACE_ENDS = /^[\t\n\f\r ]+|[\t\n\f\r ]+$/g;

/**
 * Whether a `<script>` with these attributes runs as a classic script, a
 * module, or not at all (the HTML standard's "prepare the script element",
 * its type string). Every other type is a data block, which no browser runs
 * and so no frame pins: an import map, speculation rules and JSON included,
 * as a frame can load nothing they could name.
 */
export function scriptKind(attributes: Record<string, string>): "classic" | "module" | null {
  const { type, language } = attributes;
  if (type === "" || (type === undefined && (language === undefined || language === ""))) {
    return "classic";
  }
  const named = (type ?? `text/${language}`).replace(ASCII_WHITESPACE_ENDS, "").toLowerCase();
  if (CLASSIC_TYPES.has(named)) return "classic";
  return named === "module" ? "module" : null;
}

/** A kept file one `<script>` names, when it is written as the host writes one (docs/card-authoring.md, "Code and binary files by reference"). */
function namedLibrary(
  attributes: Record<string, string>,
): { kind: "js" | "bin"; name: string } | undefined {
  const { src, type } = attributes;
  if (src === undefined) return undefined;
  const kind =
    scriptKind(attributes) === "classic"
      ? "js"
      : (type ?? "").trim().toLowerCase() === CARD_BINARY_TYPE
        ? "bin"
        : undefined;
  const name = kind && cardLibraryName(src, kind);
  return kind && name ? { kind, name } : undefined;
}

/** The kept code libraries and binary files a card body names, each once, by file name. */
export type CardLibraryNames = { code: string[]; binary: string[] };

type Nodes = ReturnType<typeof parseDocument>["children"];
type ScriptNode = Extract<Nodes[number], { attribs: object }>;

function eachScript(nodes: Nodes, visit: (script: ScriptNode) => void): void {
  for (const node of nodes) {
    if (node.type === ElementType.Script) visit(node);
    else if ("children" in node) eachScript(node.children, visit);
  }
}

/**
 * The kept files a card body's own `<script>` elements name: the only
 * libraries its frame runs, the only binary files its frame may ask the
 * bridge for (`inf.bytes`), and the files a computer that runs work sends
 * its home before the card (docs/helper.md). Read by the parser that guards
 * the body, so an address in words, a comment or an attribute names nothing.
 */
export function cardLibraryNames(body: string): CardLibraryNames {
  const code = new Set<string>();
  const binary = new Set<string>();
  if (mayNameCardLibrary(body)) {
    eachScript(parseDocument(body).children, (script) => {
      const library = namedLibrary(script.attribs);
      if (library) (library.kind === "js" ? code : binary).add(library.name);
    });
  }
  return { code: [...code], binary: [...binary] };
}

/**
 * Runs the library whose text is in the data block before it, then takes
 * all of it out of the page, which a copy of the body would carry again. A library is far too long to write into the markup
 * as a script: `</script>` or `<!--` in its text would end or change it, and
 * no escape is safe in every place JavaScript allows them. Set as text on a
 * new script, it runs exactly as kept, by its own hash.
 */
// i18n-exempt: script a frame runs, never shown to a person
export const LIBRARY_LOADER_SCRIPT = `${CLASSIC_WEBRTC_GUARD}(function(){var at=document.currentScript,held=at.previousElementSibling,run=document.createElement("script");run.textContent=JSON.parse(held.textContent);held.remove();at.replaceWith(run);run.remove();})();`;

export type GuardedFrameScripts = {
  /** The markup with each script's guard written into it. */
  html: string;
  /** Each script's text as the frame's parser reads it, guard included, in document order: what the policy pins. */
  scripts: string[];
  /** Whether the body names a kept binary file, the one thing that lets its page compile WebAssembly (`frameCsp`). */
  webAssembly: boolean;
};

/**
 * A frame body's markup with a guard opening each inline script a browser
 * would run, and those scripts' texts to pin. A script whose `src` names a
 * kept library in `code` becomes that library's guarded text and the loader
 * that runs it in place; any other script with `src` is left alone: it loads
 * nothing under the frame policy, so its text never runs. An empty one is
 * left alone for the same reason, and a data block because it never runs.
 * The texts keep line endings as the browser's parser normalizes them, so the
 * policy's hashes cover what the browser executes; a library's keeps its own,
 * since it never passes through the parser as a script.
 */
export function guardFrameScripts(
  html: string,
  code: ReadonlyMap<string, string> = new Map(),
): GuardedFrameScripts {
  const pieces: string[] = [];
  const scripts: string[] = [];
  const mayName = mayNameCardLibrary(html);
  let webAssembly = false;
  let copied = 0;
  eachScript(
    parseDocument(html, { withStartIndices: true, withEndIndices: true }).children,
    (node) => {
      const library = mayName ? namedLibrary(node.attribs) : undefined;
      if (library?.kind === "bin") webAssembly = true;
      const kept = library?.kind === "js" ? code.get(library.name) : undefined;
      if (kept !== undefined && node.startIndex !== null && node.endIndex !== null) {
        const text = guardScript("classic", kept);
        pieces.push(
          html.slice(copied, node.startIndex),
          `<script type="application/json">${scriptSafeJson(text)}</script><script>${LIBRARY_LOADER_SCRIPT}</script>`,
        );
        copied = node.endIndex + 1;
        scripts.push(LIBRARY_LOADER_SCRIPT, text);
        return;
      }
      const kind = "src" in node.attribs ? null : scriptKind(node.attribs);
      const start = node.children[0]?.startIndex;
      const end = node.children.at(-1)?.endIndex;
      const text = node.children.map((child) => ("data" in child ? child.data : "")).join("");
      // Without its place in the markup a script gets no guard, so it is not pinned and never runs.
      if (!kind || typeof start !== "number" || typeof end !== "number" || text.length === 0) {
        return;
      }
      // An SVG script's text is its markup with character references decoded, so its offsets
      // are not the markup's: its guard opens it, where the two agree.
      const place =
        html.slice(start, end + 1) === text
          ? guardPlace(kind, text)
          : { at: 0, guard: guardPlace(kind, "").guard };
      pieces.push(html.slice(copied, start + place.at), place.guard);
      copied = start + place.at;
      scripts.push(
        (text.slice(0, place.at) + place.guard + text.slice(place.at)).replace(/\r\n?/g, "\n"),
      );
    },
  );
  pieces.push(html.slice(copied));
  return { html: pieces.join(""), scripts, webAssembly };
}
