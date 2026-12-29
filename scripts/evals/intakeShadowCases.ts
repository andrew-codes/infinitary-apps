/**
 * The replay set's cases that hold a stand-in GitHub issue: the ones GitHub's intake agents replay
 * (docs/outside-intake.md, "Before a method change merges"). The replay runs them and the section
 * map lists them, so both take them from here.
 */
import type { IntakeCase } from "./intakeHost.ts";
import type { StandInGithubSpec } from "./intakeGithub.ts";
import * as list from "./intakeReplayList.ts";
import * as proposer from "./intakeReplayProposer.ts";
import * as reader from "./intakeReplayReader.ts";
import * as send from "./intakeReplaySend.ts";

export function githubOf(c: IntakeCase): StandInGithubSpec | undefined {
  const turn = c.turn as { github?: StandInGithubSpec };
  return turn.github?.issues?.length ? turn.github : undefined;
}

export function shadowCases(): IntakeCase[] {
  const modules: Record<string, unknown>[] = [list, reader, proposer, send];
  const all = modules.flatMap((module) =>
    Object.entries(module).flatMap(([name, value]) => (name.endsWith("Cases") && Array.isArray(value) ? (value as IntakeCase[]) : [])),
  );
  return all.filter((c) => githubOf(c));
}
