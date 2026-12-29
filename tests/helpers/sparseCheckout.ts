import { existsSync, readFileSync } from "node:fs";
import { dirname, join, normalize } from "node:path";

type Step = { uses?: string; run?: string; with?: Record<string, unknown> };

const importsOf = (file: string): string[] =>
  [...readFileSync(file, "utf8").matchAll(/(?:from|import)\s*\(?\s*"(\.{1,2}\/[^"]+)"/g)].map((m) =>
    normalize(join(dirname(file), m[1]!)),
  );

/**
 * The scripts a job runs, and each file they import that the job's sparse checkout leaves out or
 * that does not exist; null for a job that checks out everything or nothing. A job that keeps this
 * repository's scripts in a folder of its own names it as the checkout's `path`.
 */
export function sparseCheckoutGaps(job: {
  steps: Step[];
}): { scripts: string[]; gaps: string[] } | null {
  const checkout = job.steps.find(
    (step) => step.uses?.startsWith("actions/checkout@") && step.with?.["sparse-checkout"],
  );
  const sparse = String(checkout?.with?.["sparse-checkout"] ?? "")
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  if (!sparse.length) return null;
  const covered = (file: string) =>
    sparse.some((entry) => file === entry || file.startsWith(`${entry}/`));
  const scripts = job.steps.flatMap((step) =>
    [
      ...(step.run ?? "").matchAll(
        /\b(?:node|bash) (?:(?:\.\.\/)?method\/)?(scripts\/\S+\.(?:mjs|sh))/g,
      ),
      ...String(step.with?.script ?? "").matchAll(/GITHUB_WORKSPACE\}\/(scripts\/\S+?\.mjs)/g),
    ].map((m) => m[1]!),
  );
  const seen = new Set<string>();
  const gaps: string[] = [];
  const queue = [...scripts];
  while (queue.length) {
    const file = queue.pop()!;
    if (seen.has(file)) continue;
    seen.add(file);
    if (!existsSync(file)) gaps.push(`${file} does not exist`);
    else if (!covered(file)) gaps.push(`${file} is outside the sparse checkout`);
    else queue.push(...importsOf(file));
  }
  return { scripts, gaps };
}
