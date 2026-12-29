import type { Scenario } from "../mockProvider";

/**
 * A task whose title carries this is one a standing direction keeps off
 * every computer now (INF-14679, piece 1 of INF-14670's plan).
 */
export const DIRECTION_HOLD_MARKER = "waits while its computer is used";

/** Each computer question the app sent about such a task, as the model received it. */
export const heldQuestions: string[] = [];

/**
 * The computer question's signals (`cc19`, `src/core/placed/computerChoice.ts`),
 * asked in one call, answered as a decision model reading a direction that
 * keeps work off a computer someone is using would: each computer can run
 * the task, the directions say not now for each, the first direction
 * listed decided, and the answer moves with someone using a computer. A scripted answer
 * proves the host's side only; the real model's reading is scored by
 * `pnpm score:computers`.
 */
export const directionHold: Scenario = () => (request) => {
  if (request.isFirstmate) return undefined;
  if (!request.body.includes("Answer what the standing directions say about running this task on"))
    return undefined;
  if (!request.body.includes(DIRECTION_HOLD_MARKER)) return undefined;
  heldQuestions.push(request.body);
  const ids = [...request.body.matchAll(/\[question ([A-Za-z0-9_-]+)\]/g)].map(
    (match) => match[1] as string,
  );
  const answer = (id: string): string =>
    id.startsWith("can")
      ? "yes"
      : id.startsWith("dir")
        ? "notnow"
        : id === "because"
          ? "directiona"
          : "someone";
  return { text: [...new Set(ids)].map((id) => `${id}: ${answer(id)}`).join("\n") };
};
