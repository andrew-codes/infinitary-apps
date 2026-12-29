import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { PROJECT_RUNBOOK_CHANGE_TEXT } from "@shared/runbooks";

/**
 * What an update changes in an added runbook, for its card
 * (docs/runbooks.md, "Adding and removing"): every file that differs between
 * the copy that serves and the one fetched. None is left off, and one whose
 * text is not shown is `unshown`, so the card says so.
 */
export type ChangedFile = {
  path: string;
  change: "add" | "edit" | "remove";
  /** An edit's two texts hold only the part around its changes. */
  before?: string;
  after?: string;
  /** Unchanged lines of an edit are left out. */
  cut?: true;
  /** Not text, or more of it than a card shows. */
  unshown?: true;
};

/** The text all of a card's files show together, counted as shown: an edit's left-out lines take none of it. */
const CARD_TEXT = 6 * PROJECT_RUNBOOK_CHANGE_TEXT;

export async function changedFiles(before: string, after: string): Promise<ChangedFile[]> {
  const [was, now] = await Promise.all([filesOf(before), filesOf(after)]);
  let left = CARD_TEXT;
  return [...new Set([...was.keys(), ...now.keys()])].sort().flatMap((path): ChangedFile[] => {
    const old = was.get(path);
    const next = now.get(path);
    if (old && next && old.equals(next)) return [];
    const change = !old ? "add" : !next ? "remove" : "edit";
    const whole = { before: old && textOf(old), after: next && textOf(next) };
    const unread = (old && whole.before === undefined) || (next && whole.after === undefined);
    const { cut, ...sides } =
      whole.before !== undefined && whole.after !== undefined
        ? editedPart(whole.before, whole.after)
        : { ...whole, cut: false };
    const size = (sides.before?.length ?? 0) + (sides.after?.length ?? 0);
    if (unread || size > left) return [{ path, change, unshown: true }];
    left -= size;
    return [
      {
        path,
        change,
        ...(sides.before === undefined ? {} : { before: sides.before }),
        ...(sides.after === undefined ? {} : { after: sides.after }),
        ...(cut ? { cut } : {}),
      },
    ];
  });
}

async function filesOf(root: string): Promise<Map<string, Buffer>> {
  const entries = await readdir(root, { recursive: true, withFileTypes: true });
  const files = entries.filter((entry) => entry.isFile());
  return new Map(
    await Promise.all(
      files.map(async (entry): Promise<[string, Buffer]> => {
        const path = join(entry.parentPath, entry.name);
        const name = path.slice(root.length + 1).replaceAll("\\", "/");
        return [name, await readFile(path)];
      }),
    ),
  );
}

function textOf(bytes: Buffer): string | undefined {
  if (bytes.byteLength > PROJECT_RUNBOOK_CHANGE_TEXT) return undefined;
  const text = bytes.toString("utf8");
  return text.includes("\0") || text.includes("\uFFFD") ? undefined : text;
}

/** Unchanged lines kept on each side of an edit, so it reads in its place. */
const AROUND = 2;

/**
 * An edited file's two texts without the unchanged lines before the first
 * change and after the last, and whether any were left out.
 */
function editedPart(before: string, after: string) {
  const was = before.split("\n");
  const now = after.split("\n");
  const most = Math.min(was.length, now.length);
  let top = 0;
  while (top < most && was[top] === now[top]) top++;
  let end = 0;
  while (end < most - top && was[was.length - 1 - end] === now[now.length - 1 - end]) end++;
  const from = Math.max(0, top - AROUND);
  const to = Math.max(0, end - AROUND);
  const part = (lines: string[]) => lines.slice(from, lines.length - to).join("\n");
  return { before: part(was), after: part(now), cut: from > 0 || to > 0 };
}
