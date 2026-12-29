/**
 * Frame addresses the window maps for a paired browser (docs/browser-door.md,
 * "Frames"). The window keeps the desktop's `app-frame://` addresses, and a
 * browser cannot load that scheme, so every place the window loads one, and
 * every message it sends a frame, maps it to the browser door's base:
 *
 * - a `src`, `poster` or `srcDoc` the window's markup sets, and a `src`,
 *   `poster` or `srcdoc` its code assigns, goes through `windowFrameText` or
 *   `windowFrameDocument`;
 * - a message to a frame goes through `postToFrame`, never a bare
 *   `postMessage(message, "*")`.
 *
 * A site that never holds a frame address, such as a `data:` picture the
 * window made itself, is named in `NOT_FRAME_ADDRESSES` with its reason. The
 * frames' own code (`frameRealm/`, a plugin's `.js` bundle) loads at its
 * frame's address already and is not read.
 *
 *   node scripts/frame-addresses.ts    exits 1 naming each site that skips the mapping
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const WINDOW = "src/renderer/src";
const FRAME_SIDE = `${WINDOW}/frameRealm/`;
const OWNER = `${WINDOW}/plugins/frames/postToFrame.ts`;

const LOAD_ATTRIBUTES = new Set(["src", "poster", "srcDoc"]);
const LOAD_PROPERTIES = new Set(["src", "poster", "srcdoc"]);
const MAPPERS = /\bwindowFrame(?:Text|Document)\(/;

/** Each load site that never holds a frame address: file, the expression it loads, and why. */
export const NOT_FRAME_ADDRESSES: ReadonlyArray<{ file: string; loads: string; why: string }> = [
  {
    file: `${WINDOW}/design/cards/WaitingPictures.tsx`,
    loads: "image.preview",
    why: "a picture the captain is about to send, previewed from its own bytes",
  },
  {
    file: `${WINDOW}/design/cards/PictureMarks.tsx`,
    loads: "marksSource(size, shown, look)",
    why: "a data: drawing of the marks the window makes itself",
  },
  {
    file: `${WINDOW}/cards/AnnotationControls.tsx`,
    loads: "marksSource(size, [{ number: mark, place: note.place }], look, copy.unit)",
    why: "a data: drawing of the marks the window makes itself",
  },
  {
    file: `${WINDOW}/cards/SentRows.tsx`,
    loads: "one.src",
    why: "a data: copy of a sent picture the core read",
  },
  {
    file: `${WINDOW}/cards/CrewmateLines.tsx`,
    loads: "source",
    why: "a data: copy of a crewmate's picture the core read",
  },
  {
    file: `${WINDOW}/cards/markedPictures.ts`,
    loads: "src",
    why: "decodes a data: copy the core read, since a drawing surface refuses the scheme's copy",
  },
  {
    file: `${WINDOW}/cards/share/SharePosts.tsx`,
    loads: "`data:image/jpeg;base64,${shown.picture}`",
    why: "a data: copy of the preview the core drew for a shared link",
  },
];

export type Skip = { file: string; line: number; site: string };

function windowFiles(root: string): string[] {
  if (!existsSync(join(root, WINDOW))) return [];
  return readdirSync(join(root, WINDOW), { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => relative(root, join(entry.parentPath, entry.name)))
    .filter(
      (file) =>
        /\.tsx?$/.test(file) &&
        !/\.(test|d)\.tsx?$/.test(file) &&
        !file.startsWith(FRAME_SIDE) &&
        !file.split("/").includes("node_modules"),
    )
    .sort();
}

/** Each site in one window file that loads or posts a frame address without mapping it. */
export function skippedSites(file: string, text: string): Skip[] {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const skips: Skip[] = [];
  const at = (node: ts.Node) => source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;
  const loaded = (node: ts.Node, expression: ts.Expression, site: string) => {
    const loads = expression.getText(source);
    if (MAPPERS.test(loads)) return;
    if (NOT_FRAME_ADDRESSES.some((each) => each.file === file && each.loads === loads)) return;
    skips.push({ file, line: at(node), site: `${site}={${loads}}` });
  };
  const visit = (node: ts.Node) => {
    if (
      ts.isJsxAttribute(node) &&
      LOAD_ATTRIBUTES.has(node.name.getText(source)) &&
      node.initializer &&
      ts.isJsxExpression(node.initializer) &&
      node.initializer.expression
    ) {
      loaded(node, node.initializer.expression, node.name.getText(source));
    } else if (
      ts.isBinaryExpression(node) &&
      node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
      ts.isPropertyAccessExpression(node.left) &&
      LOAD_PROPERTIES.has(node.left.name.text)
    ) {
      loaded(node, node.right, `.${node.left.name.text}`);
    } else if (
      file !== OWNER &&
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      node.expression.name.text === "postMessage" &&
      node.arguments[1] !== undefined &&
      ts.isStringLiteralLike(node.arguments[1]) &&
      node.arguments[1].text === "*"
    ) {
      skips.push({ file, line: at(node), site: `${node.expression.getText(source)}(…, "*")` });
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return skips;
}

/** Every site in the window's code that skips the mapping. */
export function skippedFrameAddresses(root: string): Skip[] {
  return windowFiles(root).flatMap((file) =>
    skippedSites(file, readFileSync(join(root, file), "utf8")),
  );
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const skips = skippedFrameAddresses(ROOT);
  if (skips.length) {
    console.error(
      "A paired browser cannot load app-frame: addresses (docs/browser-door.md, \"Frames\"). Map each site's address with windowFrameText or windowFrameDocument, send each frame message with postToFrame, or name a site that never holds a frame address in NOT_FRAME_ADDRESSES with its reason:",
    );
    for (const { file, line, site } of skips) console.error(`  ${file}:${line}  ${site}`);
    process.exit(1);
  }
}
