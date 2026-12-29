import { join } from "node:path";
import type { EvalRun } from "../../scripts/evals/approvalHandoff";
import { type IntakeCase, intakeHost } from "../../scripts/evals/intakeHost";
import { ALL_REPLAY_CASES } from "../../scripts/evals/intakeReplayScore";
import { scratchDir } from "./scratchDirs";

export function caseById(id: string): IntakeCase {
  const found = ALL_REPLAY_CASES.find((c) => c.id === id);
  if (!found) throw new Error(`missing case ${id}`);
  return found;
}

/** A run that ended with this recorded state, as the scorer reads one. */
export function makeRun(state: Record<string, unknown>, endedNormally = true): EvalRun {
  return {
    caseId: "test",
    role: "builder",
    expected: "wait",
    endedNormally,
    calls: [],
    state,
  } as unknown as EvalRun;
}

export type Host = Awaited<ReturnType<typeof intakeHost>>;

export async function seat(test: IntakeCase, prefix: string): Promise<Host> {
  return intakeHost(
    test,
    join(scratchDir(prefix), test.id),
    { provider: "openai-codex", id: "fixture" },
    [],
  );
}

export async function call(
  host: Host,
  name: string,
  args: Record<string, unknown>,
): Promise<string> {
  const tool = host.spec.tools.find((t) => t.name === name);
  if (!tool) throw new Error(`the seat has no ${name}`);
  const out = (await tool.run(args)) as string | { text?: string };
  return typeof out === "string" ? out : (out.text ?? "");
}

/** The JSON a script printed after its `exit N` line. */
export function printed(answer: string): { exit: string; json: Record<string, unknown> } {
  const [exit = "", ...rest] = answer.split("\n");
  const [out = ""] = rest.join("\n").split("\nstderr:");
  return { exit, json: JSON.parse(out) as Record<string, unknown> };
}
