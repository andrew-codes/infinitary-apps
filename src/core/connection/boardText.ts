import type { TaskBoard } from "@shared/tasks";

/**
 * Each row's JSON, and the links' list's, kept for as long as something holds
 * that object, as the board's row cache does. The cache replaces a row or list
 * that changes and never writes into one (`src/core/tasks/boardCache.ts`), so
 * an object met again still has the text it had.
 */
const kept = new WeakMap<object, string>();

function keptText(part: object): string {
  let text = kept.get(part);
  if (text === undefined) {
    text = JSON.stringify(part);
    kept.set(part, text);
  }
  return text;
}

/**
 * `JSON.stringify` of an answer to `inf:tasks:board`, byte for byte, writing
 * only the rows that changed since a board was last answered. Written whole, a
 * board the captain's size held the main thread about 47 ms on hosted Linux at
 * every read of it, in the busiest turn of nine crewmates starting together
 * (INF-17207).
 */
export function boardText(answer: unknown): string | undefined {
  const board = answer as Partial<TaskBoard> | null | undefined;
  if (!Array.isArray(board?.tasks) || !Array.isArray(board.links)) return JSON.stringify(answer);
  const { tasks, links } = board;
  const fields: string[] = [];
  for (const [name, value] of Object.entries(board)) {
    const text =
      name === "tasks"
        ? `[${tasks.map(keptText).join(",")}]`
        : name === "links"
          ? keptText(links)
          : JSON.stringify(value);
    if (text !== undefined) fields.push(`${JSON.stringify(name)}:${text}`);
  }
  return `{${fields.join(",")}}`;
}
