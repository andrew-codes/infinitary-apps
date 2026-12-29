import type { RecordedRound } from "../../scripts/evals/claudeCodeCompareChange.ts";

/**
 * A made-up recorded round, for checking the arithmetic only: no run stands behind it, and it says
 * nothing about Infinitary or Claude Code. A real round is private and never committed.
 *
 * A plain run reads one base amount. Infinitary's middle repeat takes twice that on odd tasks and half
 * on even ones, so the round's geometric mean is 1; its first mate takes a tenth of it. Its repeats
 * spread from 0.7 to 1.4 times the middle one, but agree within 1% on t01.
 */
const BASE = [20, 100, 1_000_000, 0, 50_000, 10_000];
const BASE_MS = 200_000;

export function madeUpRound(): RecordedRound {
  const tasks = Array.from({ length: 12 }, (_, i) => `t${String(i + 1).padStart(2, "0")}`);
  const outcome = { ending: "complete", acceptance: "pass", usageComplete: true } as const;
  const usage = (share: number) =>
    BASE.map((value) => Math.round(value * share)) as RecordedRound["trials"][number]["builder"];
  return {
    version: "a".repeat(40),
    clientVersion: "2.1.356",
    model: "claude-opus-5-5",
    computer: { cpu: "Apple M4", cores: 10, memoryGb: 16 },
    tasks: Object.fromEntries(tasks.map((task, i) => [task, (i + 1).toString(16).repeat(64)])),
    trials: tasks.flatMap((task, i) =>
      [1, 2, 3].flatMap((repeat) => {
        const effort = i % 2 === 0 ? 2 : 0.5;
        const share = effort * ((i === 0 ? [0.99, 1, 1.01] : [0.7, 1, 1.4])[repeat - 1] ?? 1);
        return [
          {
            ...outcome,
            task,
            repeat,
            side: "infinitary" as const,
            wallMs: Math.round(BASE_MS * share),
            firstmateMs: Math.round(BASE_MS * share * 0.1),
            firstmate: usage(share * 0.1),
            builder: usage(share * 0.9),
          },
          {
            ...outcome,
            task,
            repeat,
            side: "plain" as const,
            wallMs: BASE_MS,
            firstmateMs: 0,
            builder: usage(1),
          },
        ];
      }),
    ),
  };
}
