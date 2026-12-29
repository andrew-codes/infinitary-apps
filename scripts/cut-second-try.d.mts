import type { SECOND_TRIES } from "./batch-stop.mjs";

/** Writes one output for each of `calls`: its failed first tries as the second try's matrix rows, or throws. */
export function readFirstTries(options: {
  github: unknown;
  context: { repo: { owner: string; repo: string }; runId: number };
  core: { info(text: string): void; warning(text: string): void; setOutput(name: string, value: string): void };
  attempt: number;
  calls: readonly (keyof typeof SECOND_TRIES)[];
  everyMs?: number;
  patienceMs?: number;
}): Promise<void>;
