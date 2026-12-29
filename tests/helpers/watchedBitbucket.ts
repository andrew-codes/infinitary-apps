import { BitbucketForge } from "../../src/core/forge/providers/bitbucket/bitbucketForge";
import type { HourlyLimit } from "./hourlyLimit";
import { OWNER, PROJECT, type WatchedRunFixture } from "./watchedGitHub";

/**
 * Bitbucket Cloud as the run watch meets it: a pipeline and its steps, each
 * its own request, in the shapes Bitbucket Pipelines publishes, and no
 * batched read. A pipeline is numbered by the run it stands for. Its answers
 * name the limit of `hour` unless `silent`.
 */
export function watchedBitbucket(
  runs: readonly WatchedRunFixture[],
  hearing: (fetcher: typeof fetch) => typeof fetch,
  hour: HourlyLimit,
  silent = false,
): BitbucketForge {
  const state = (status: string, conclusion: string | null) =>
    conclusion === null
      ? { name: status === "queued" ? "PENDING" : "IN_PROGRESS" }
      : {
          name: "COMPLETED",
          result: { name: conclusion === "success" ? "SUCCESSFUL" : "FAILED" },
        };
  const answer = async (input: RequestInfo | URL): Promise<Response> => {
    const path = decodeURIComponent(new URL(String(input)).pathname);
    const named = /\/pipelines\/\{?(\d+)\}?(\/steps)?$/.exec(path);
    const run = runs.find((item) => item.id === Number(named?.[1]));
    if (!named || !run) return Response.json({ type: "error" }, { status: 404 });
    if (!hour.spend(1))
      return Response.json(
        { type: "error", error: { message: "Rate limit for this resource has been exceeded" } },
        { status: 429, headers: hour.headers() },
      );
    const found = named[2]
      ? {
          pagelen: 100,
          page: 1,
          values: run.jobs.map((job) => ({
            uuid: `{${job.id}}`,
            name: job.name,
            state: state(job.status, job.conclusion),
          })),
        }
      : {
          uuid: `{${run.id}}`,
          build_number: run.id,
          run_number: run.attempt,
          state: state(run.status, run.conclusion),
          target: { ref_name: run.branch, commit: { hash: run.head } },
          created_on: run.created,
        };
    return Response.json(found, { headers: silent ? {} : hour.headers() });
  };
  return new BitbucketForge(
    { kind: "bitbucket", host: "bitbucket.org", owner: OWNER, name: PROJECT, dir: "/r" },
    {
      token: async () => "disposable-bitbucket-key",
      apiBaseUrl: "https://api.bitbucket.org/2.0",
      fetch: hearing(answer as typeof fetch),
    },
  );
}
