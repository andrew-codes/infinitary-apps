/**
 * One scroll bar (design skill readme, "Scroll bars"): every scrolling place
 * draws the bar of `src/renderer/src/design/tokens/scrollbars.css`, so no
 * other stylesheet, page, inline style or markup string of the app styles
 * one. The parts are `::-webkit-scrollbar`, `scrollbar-color` and
 * `scrollbar-width`; a non-auto width or color also turns the shared bar off
 * where it is set. `scrollbar-width: none` stays allowed: it hides a bar on
 * purpose and draws no second one. The design skill's copy of the sheet is
 * the same text.
 *
 *   node scripts/scroll-bars.ts   exits 1 naming each second style
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

export const SHEET = "src/renderer/src/design/tokens/scrollbars.css";
export const SKILL_SHEET = ".claude/skills/infinitary-design/tokens/scrollbars.css";
const ROOTS = ["src/", "resources/", ".claude/skills/infinitary-design/"];
const READ = /\.(css|html|[jt]sx?|mjs)$/;
const NOT_READ = /\.(test|spec)\.[jt]sx?$|\.generated\.|\/vendor\//;

const BAR = /::-webkit-scrollbar|\bscrollbar-?color\b["']?\s*:|\bscrollbar-?width\b["']?\s*:(?!\s*["']?none\b)/i;

/** The text with its comments blanked, each line kept in its place. */
function withoutComments(text: string): string {
  return text.replace(/\/\*[\s\S]*?\*\/|<!--[\s\S]*?-->|^\s*\/\/.*$/gm, (comment) =>
    comment.replace(/[^\n]/g, " "),
  );
}

export function scrollBarProblems(files: Record<string, string>): string[] {
  const problems: string[] = [];
  for (const [path, text] of Object.entries(files)) {
    if (path === SHEET || path === SKILL_SHEET) continue;
    if (!ROOTS.some((root) => path.startsWith(root)) || !READ.test(path) || NOT_READ.test(path)) continue;
    withoutComments(text)
      .split("\n")
      .forEach((line, index) => {
        if (BAR.test(line))
          problems.push(
            `${path}:${index + 1}: ${line.trim().slice(0, 120)} styles a scroll bar; every place draws the shared one (${SHEET}), so remove it, or hide a bar on purpose with scrollbar-width: none`,
          );
      });
  }
  if (files[SHEET] !== files[SKILL_SHEET])
    problems.push(`${SKILL_SHEET}: differs from ${SHEET}; copy the app's sheet over it`);
  return problems;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const paths = execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard", ...ROOTS], {
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  })
    .split("\n")
    .filter((path) => READ.test(path));
  const files: Record<string, string> = {};
  for (const path of paths) {
    try {
      files[path] = readFileSync(path, "utf8");
    } catch {}
  }
  const problems = scrollBarProblems(files);
  if (problems.length) {
    console.error(problems.join("\n"));
    process.exitCode = 1;
  }
}
