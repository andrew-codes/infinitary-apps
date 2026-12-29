import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { errorLine } from "./github-errors.ts";

/**
 * Compares which jobs a stand-in run ran (ci.yml, "Job order"; docs/testing/job-order.md) with the list its kind must run: each listed job
 * passes and every other job skips, one told to fail included. Plain Node.
 */
export function jobOrderProblems(
  results: Record<string, { result: string }>,
  mustRun: readonly string[],
): string[] {
  return [...new Set([...Object.keys(results), ...mustRun])].flatMap((id) => {
    const result = results[id]?.result;
    if (result === undefined) return [`${id} is listed, and the workflow has no such job`];
    if (result === (mustRun.includes(id) ? "success" : "skipped")) return [];
    if (result === "skipped") return [`${id} was skipped, and it must run`];
    if (result === "success") return [`${id} ran, and it must be skipped`];
    return [`${id} ended ${result}`];
  });
}

const words = (text: string | undefined) => (text ?? "").split(/\s+/).filter(Boolean);

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { KIND = "run", RESULTS = "", MUST_RUN } = process.env;
  const problems = RESULTS
    ? jobOrderProblems(JSON.parse(RESULTS), words(MUST_RUN))
    : ["the stand-in reported no results"];
  for (const problem of problems)
    console.error(errorLine(`${KIND}: ${problem}`, { title: "Job order" }));
  if (problems.length > 0) process.exit(1);
  console.log(`${KIND}: every job ran or was skipped as its list says.`);
}
