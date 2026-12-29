import { SECRETS_WORDS } from "@shared/secrets";
import { describe, expect, it } from "vitest";
import type { Rule } from "./authority";
import type { ProtectedSecrets } from "./protected";
import { elsewhereOperations, type RecipientFacts, type RunsInside } from "./recipient";
import { type ElsewhereUse, SECRET_REQUEST_LIFETIME_MS } from "./requests";
import { fixture } from "./settingsTestKit";

/**
 * Intent: INF-18983's goal: "One rule is checked by machine across cases: no
 * saved decision ever authorizes a run in a cloud sandbox." A saved Never
 * still refuses it.
 *
 * A bounded check on the real owner, `ProtectedSecrets`, over its use and its
 * check. Each run's facts arrive as a computer that runs work sends them, so
 * every case is decided by the same code as a run bound here, with no program
 * started.
 *
 * Bound: every key state (a Never on this run or none; an Ask on this run or
 * none; an exact-run Allow or none; Always allowed or not: 16 keys), every
 * run naming one key or two different ones (136), asked by a task that holds
 * Allow for this task on every key and by one that holds none, with the
 * policy that applies Always allowed on and off, at a provider and in a local
 * container: 1,088 cases, each saving its use to disk, about 13 seconds.
 */

type State = { ref: string; never: boolean; ask: boolean; allow: boolean; always: boolean };
const FLAGS = [false, true];
const STATES: State[] = FLAGS.flatMap((never) =>
  FLAGS.flatMap((ask) =>
    FLAGS.flatMap((allow) =>
      FLAGS.map((always) => ({
        ref: `key-${[never && "never", ask && "ask", allow && "allow", always && "always"].filter(Boolean).join("-") || "new"}`,
        never,
        ask,
        allow,
        always,
      })),
    ),
  ),
);
const RUNS: State[][] = [
  ...STATES.map((one) => [one]),
  ...STATES.flatMap((one, index) => STATES.slice(index + 1).map((two) => [one, two])),
];
const CLOUD: RunsInside = { name: "Stand-in sandbox", provider: "Stand-in Cloud" };
const LOCAL: RunsInside = { name: "Docker" };
const COMPUTER = { id: "work-mac-1", label: "Build Mac", inPlace: true as const };
const HOLDS = "task-with-a-yes";
const TASKS = [HOLDS, "another-task"];

const factsOf = (refs: readonly string[], environment: RunsInside): RecipientFacts => ({
  executable: { path: "/usr/bin/env", sha256: "a".repeat(64), copied: false },
  argv: ["env"],
  inputs: [],
  cwd: "/work",
  env: Object.fromEntries(refs.map((ref, index) => [`KEY_${index}`, ref])),
  delivery: "environment",
  environment,
});

const inputOf = (id: string, facts: RecipientFacts): ElsewhereUse => ({
  id,
  reason: "Read the report",
  facts,
  computer: COMPUTER,
  hand: async () => "changed",
});

/** Every saved rule on each run's own operation, and the setting, as one confirmed record. */
async function save(owner: ProtectedSecrets): Promise<void> {
  const authority = owner.authority();
  if (!authority) throw new Error("No authority.");
  const rules: Rule[] = [];
  for (const run of RUNS)
    for (const environment of [CLOUD, LOCAL]) {
      const { operation } = elsewhereOperations(
        COMPUTER.id,
        factsOf(
          run.map(({ ref }) => ref),
          environment,
        ),
      );
      for (const state of run)
        for (const effect of ["never", "ask", "allow"] as const)
          if (state[effect])
            rules.push({ id: `${effect}-${rules.length}`, effect, secret: state.ref, operation });
    }
  const proposal = owner.proposeAuthority({
    rules,
    devices: authority.devices,
    alwaysAllowed: STATES.filter(({ always }) => always).map(({ ref }) => ref),
  });
  if (!proposal) throw new Error("No proposal.");
  const until = Date.now() + SECRET_REQUEST_LIFETIME_MS;
  const proof = await owner.confirmAuthority(proposal.digest, until, "Save every decision");
  expect(await owner.saveAuthority(proposal.authority, proof)).toBe("stored");
}

describe("no saved decision authorizes a run in a cloud sandbox", () => {
  it("asks or refuses there in every case, where the same saved decisions do allow a local run", {
    timeout: 60_000,
  }, async () => {
    let standing = true;
    const f = fixture({ standing: () => standing });
    for (const { ref } of STATES) await f.put(ref);
    // One card's Allow for this task over every key, given in a local container before anything is saved.
    const every = factsOf(
      STATES.map(({ ref }) => ref),
      LOCAL,
    );
    const { id, reason, computer } = inputOf("every", every);
    const there = { task: HOLDS, computer };
    const asked = await f.settings.elsewhere(there, { op: "inject", id, reason, facts: every });
    if (!("receipt" in asked) || !asked.receipt) throw new Error("Nothing was asked.");
    const { request: first } = asked.receipt;
    // The click settles once that computer has taken the values and said how its run ended.
    await Promise.all([
      f.click(SECRETS_WORDS.task, f.up().at(-1)),
      f.settings
        .take(there, first, "take")
        .then(() =>
          f.settings.elsewhere(there, { op: "ended", request: first, result: { exitCode: 0 } }),
        ),
    ]);
    const owner = f.owner();
    await save(owner);

    let cases = 0;
    const allowedLocally = new Set<string>();
    for (const run of RUNS)
      for (const task of TASKS)
        for (const policy of [true, false])
          for (const environment of [CLOUD, LOCAL]) {
            standing = policy;
            const facts = factsOf(
              run.map(({ ref }) => ref),
              environment,
            );
            cases += 1;
            const request = `request-${cases}`;
            const prepared = await owner.prepareElsewhere(inputOf(request, facts), request, 0, {
              task,
            });
            const check = await owner.checkElsewhere(COMPUTER, facts, { task });
            if (!prepared || "refused" in prepared || "problem" in check)
              throw new Error("A case was not decided.");
            if (environment === LOCAL) {
              if (prepared.rule !== "allow") continue;
              allowedLocally.add(
                prepared.allowedBy ?? (run.every(({ allow }) => allow) ? "exact run" : "task"),
              );
              continue;
            }
            const expected = run.some(({ never }) => never) ? "never" : "ask";
            const label = `${run.map(({ ref }) => ref).join(" + ")} for ${task}, policy ${policy}`;
            expect([prepared.rule, check.decision], label).toEqual([expected, expected]);
            expect(check, label).not.toHaveProperty("firstInPlace");
          }
    expect(cases).toBe(136 * 2 * 2 * 2);
    // Each kind of saved yes was really there to be refused.
    expect([...allowedLocally].sort()).toEqual(["exact run", "setting", "task"]);
  });
});
