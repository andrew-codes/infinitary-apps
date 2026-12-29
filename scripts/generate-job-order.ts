import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { staleGeneratedFile } from "./github-errors.ts";

/**
 * Writes the stand-ins of release.yml and batch-checks.yml that ci.yml runs on
 * GitHub (docs/testing/job-order.md): each job keeps its id,
 * needs, condition and outputs, and does nothing. GitHub alone decides which
 * jobs a condition starts, so a job it would skip skips here too. A copy of
 * that rule in a test passed while alphas 249 to 252 published nothing. With
 * `--check`, which `pnpm check` runs, it writes nothing and fails when a file
 * differs. `--root` reads and writes another checkout's workflows.
 */
const HERE = fileURLToPath(new URL("..", import.meta.url));
const WORKFLOWS = ".github/workflows";
const CALLED = "job-order-called.generated.yml";
export const STAND_INS = [
  { source: "release.yml", output: "release-job-order.generated.yml" },
  { source: "batch-checks.yml", output: "batch-job-order.generated.yml" },
];

/**
 * The branch check's machines (ci.yml, "Which Linux machines"): an outside
 * contributor's pull request on GitHub's, anything else where the variables say.
 */
const RUNS_ON =
  "${{ github.event_name == 'pull_request' && github.event.pull_request.head.repo.full_name != github.repository && 'ubuntu-24.04' || fromJSON(vars.LINUX_QUEUES || '{}').typecheck || vars.LINUX_RUNNER || 'ubuntu-24.04' }}";

/** A stop job cancels the run's other jobs, which a stand-in must not do. */
const LEFT_OUT = new Set(["stop"]);
const RESULTS = "job-order-results";

type Job = {
  needs?: string | string[];
  if?: string;
  outputs?: Record<string, string>;
  uses?: string;
};
type Input = { type?: string };
type Workflow = {
  on: Record<string, { inputs?: Record<string, Input> } | null>;
  jobs: Record<string, Job>;
};

const require = createRequire(import.meta.url);
const yaml = createRequire(require.resolve("electron-builder/package.json"))("js-yaml") as {
  load: (input: string) => unknown;
  dump: (value: unknown, options: Record<string, unknown>) => string;
};

const told = (job: string) => `contains(fromJSON(inputs.stand_in_fail), '${job}')`;

/**
 * A job's condition as the stand-in reads it. A task branch's caller gives the
 * ref, so it can run as main does. A job told to fail skips instead: a real
 * failure would turn the change's own check red, and GitHub reads a failure it
 * tolerates (`continue-on-error`) as `success` to every job behind it. A skip,
 * like a failure, makes the implicit success() false behind it, so only the
 * results the conditions name need to read `failure`. failure() alone would
 * tell the two apart, so a condition using it is refused.
 */
function standInCondition(id: string, job: Job, needs: string[]): string {
  if (job.if === undefined) return `\${{ !${told(id)} }}`;
  const source = String(job.if)
    .trim()
    .replace(/^\$\{\{\s*([\s\S]*?)\s*\}\}$/, "$1");
  if (/\bfailure\(\)/.test(source))
    throw new Error(`Job ${id} reads failure(), which the stand-in cannot give`);
  const anyFailed = needs.map(told).join(" || ");
  const read = source
    .replace(/\bgithub\.ref(?![\w])/g, "inputs.stand_in_ref")
    .replace(
      /contains\(needs\.\*\.result,\s*'failure'\)/g,
      `(contains(needs.*.result, 'failure') || ${anyFailed || "false"})`,
    )
    .replace(
      /\bneeds\.([\w-]+)\.result\b/g,
      (_match, need: string) => `(${told(need)} && 'failure' || needs.${need}.result)`,
    );
  if (/needs\.\*(?!\.result, 'failure'\))/.test(read))
    throw new Error(`Job ${id} reads every need in a way the stand-in does not`);
  return `\${{ !${told(id)} && (${read}) }}`;
}

/** What the caller gives for a job's outputs, the first of them it names. */
const given = (job: string, outputs: string[]) =>
  `\${{ ${outputs.map((output) => `fromJSON(inputs.stand_in_outputs)['${job}']['${output}']`).join(" || ")} }}`;

/** Empty steps under the ids the job's outputs read, each writing the caller's values. */
function steps(id: string, outputs: Record<string, string>): Record<string, unknown>[] {
  // A step output may feed two job outputs, as the signed zip's artifact id does.
  const written = new Map<string, Map<string, string[]>>();
  for (const [output, expression] of Object.entries(outputs)) {
    const reads = [...expression.matchAll(/\bsteps\.([\w-]+)\.outputs\.([\w-]+)/g)];
    if (expression.includes("steps.") && reads.length === 0)
      throw new Error(`Job ${id}'s output ${output} reads a step in a way the stand-in does not`);
    for (const [, step = "", name = ""] of reads) {
      const names = written.get(step) ?? new Map<string, string[]>();
      written.set(step, names.set(name, [...(names.get(name) ?? []), output]));
    }
  }
  if (written.size === 0) return [{ run: "true" }];
  return [...written].map(([step, names]) => {
    const values = [...names].map(([name, fed], index) => ({
      name,
      variable: `VALUE_${index}`,
      value: given(id, fed),
    }));
    return {
      id: step,
      env: Object.fromEntries(values.map(({ variable, value }) => [variable, value])),
      run: [
        "{",
        ...values.map(({ name, variable }) => `  echo "${name}=$${variable}"`),
        '} >> "$GITHUB_OUTPUT"',
      ].join("\n"),
    };
  });
}

export function standIn(source: string, text: string): string {
  const workflow = yaml.load(text) as Workflow;
  const jobs: Record<string, unknown> = {};
  const kept = Object.entries(workflow.jobs).filter(([id]) => !LEFT_OUT.has(id));
  const read: string[] = [];
  for (const [id, job] of kept) {
    const needs = [job.needs ?? []].flat().filter((need) => !LEFT_OUT.has(need));
    const condition = standInCondition(id, job, needs);
    const outputs = job.outputs ?? {};
    read.push(condition, ...Object.values(outputs));
    for (const [, need = ""] of condition.matchAll(/\bneeds\.([\w-]+)\.outputs\./g)) {
      if (workflow.jobs[need]?.uses)
        throw new Error(`Job ${id} reads an output of the called workflow ${need}`);
    }
    jobs[id] = {
      name: `\${{ format('{0} · Stand-in ${id}', inputs.trigger) }}`,
      ...(needs.length > 0 ? { needs } : {}),
      if: condition,
      ...(job.uses
        ? {
            uses: `./${WORKFLOWS}/${CALLED}`,
            // GitHub starts no run whose called workflow asks, even at its
            // top, for more than the caller grants.
            permissions: { contents: "read" },
            with: { trigger: "${{ inputs.trigger }}" },
          }
        : {
            "runs-on": RUNS_ON,
            "timeout-minutes": 5,
            permissions: {},
            ...(Object.keys(outputs).length > 0 ? { outputs } : {}),
            steps: steps(id, outputs),
          }),
    };
  }
  jobs[RESULTS] = {
    name: "${{ format('{0} · Stand-in results', inputs.trigger) }}",
    needs: kept.map(([id]) => id),
    if: "${{ always() }}",
    "runs-on": RUNS_ON,
    "timeout-minutes": 5,
    permissions: {},
    outputs: { results: "${{ toJSON(needs) }}" },
    steps: [{ run: "true" }],
  };

  // The source's own inputs a kept expression reads, such as the release's channel.
  const sourceInputs = {
    ...workflow.on.workflow_call?.inputs,
    ...workflow.on.workflow_dispatch?.inputs,
  };
  const inputs: Record<string, unknown> = {
    trigger: { required: true, type: "string" },
    stand_in_ref: { required: true, type: "string" },
    stand_in_outputs: { required: true, type: "string" },
    stand_in_fail: { required: false, type: "string", default: "[]" },
  };
  for (const [, name = ""] of read.join("\n").matchAll(/\binputs\.([\w-]+)/g)) {
    if (name in inputs) continue;
    const type = sourceInputs[name]?.type;
    inputs[name] = {
      required: false,
      type: type === "boolean" || type === "number" ? type : "string",
    };
  }

  return render(source, {
    name: `${source.replace(/\.yml$/, "")}-job-order`,
    on: {
      workflow_call: {
        inputs,
        outputs: { results: { value: `\${{ jobs.${RESULTS}.outputs.results }}` } },
      },
    },
    // The project's rule for a workflow's top; each job holds nothing.
    permissions: { contents: "read" },
    jobs,
  });
}

/** The one job every called workflow of a source becomes. */
export function calledStandIn(): string {
  return render("a called workflow", {
    name: "job-order-called",
    on: { workflow_call: { inputs: { trigger: { required: true, type: "string" } } } },
    permissions: { contents: "read" },
    jobs: {
      called: {
        name: "${{ format('{0} · Stand-in called workflow', inputs.trigger) }}",
        "runs-on": RUNS_ON,
        "timeout-minutes": 5,
        permissions: {},
        steps: [{ run: "true" }],
      },
    },
  });
}

function render(source: string, workflow: Record<string, unknown>): string {
  return `# Generated by scripts/generate-job-order.ts from ${source}. Do not edit.\n${yaml.dump(
    workflow,
    { lineWidth: -1, noRefs: true },
  )}`;
}

export function standInFiles(root: string): [file: string, text: string][] {
  return [
    ...STAND_INS.map(({ source, output }): [string, string] => [
      `${WORKFLOWS}/${output}`,
      standIn(source, readFileSync(join(root, WORKFLOWS, source), "utf8")),
    ]),
    [`${WORKFLOWS}/${CALLED}`, calledStandIn()],
  ];
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const at = process.argv.indexOf("--root");
  const root = at < 0 ? HERE : (process.argv[at + 1] ?? HERE);
  for (const [file, text] of standInFiles(root)) {
    const path = join(root, file);
    if (!process.argv.includes("--check")) {
      writeFileSync(path, text);
      console.log(`wrote ${file}`);
    } else if (readFileSync(path, "utf8") !== text) {
      throw staleGeneratedFile(file, "node scripts/generate-job-order.ts");
    }
  }
}
