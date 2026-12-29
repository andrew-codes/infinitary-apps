import type { ForgeCheck } from "./forge";

/** A workflow a version's checks ran, by the host's id for it and the event that started it. */
export type HostWorkflow = { workflow: number; event: string; name: string };

/**
 * How long a version may still lack a run of a workflow it is expected to run before it is
 * read without it (docs/forge.md, "A test run not created yet" and "A batch's own workflows").
 * GitHub registers a pull request's `pull_request` runs only after it computed the pull
 * request's test merge, which took 92 seconds for a batch of 27 changes while its
 * `pull_request_target` runs had already passed; a workflow whose paths or branches leave a
 * version out never registers at all, and the two look the same until this passes.
 */
export const WORKFLOWS_WAIT_MS = 10 * 60_000;

const same = (a: { workflow?: number; event?: string }, b: HostWorkflow) =>
  a.workflow === b.workflow && a.event === b.event;

/** Whether a version the app has known since `since` may still get a run it lacks. */
export function mayStillRegister(since: number, now: number): boolean {
  return now - since < WORKFLOWS_WAIT_MS;
}

/**
 * The reading with one pending row for each workflow `expected` names that has no run in it
 * yet, while the version is younger than `WORKFLOWS_WAIT_MS`, so it is waited for. A row sums
 * up a workflow run (`ForgeCheck.summary`): no check is re-run by its name.
 */
export function awaitingWorkflows<T extends ForgeCheck>(
  items: readonly T[],
  expected: readonly HostWorkflow[] | undefined,
  since: number,
  now: number,
): (T | ForgeCheck)[] {
  if (!expected?.length || !mayStillRegister(since, now)) return [...items];
  const missing = expected.filter(
    (workflow, at) =>
      !items.some((item) => same(item, workflow)) &&
      expected.findIndex((other) => same(other, workflow)) === at,
  );
  return [
    ...items,
    ...missing.map(
      (workflow): ForgeCheck => ({
        // i18n-exempt: a check row named as the host's own unfinished run rows are
        name: `${workflow.name} (not started)`,
        state: "pending",
        awaited: true,
        summary: true,
        workflow: workflow.workflow,
        workflowName: workflow.name,
        event: workflow.event,
      }),
    ),
  ];
}
