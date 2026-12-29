import { gitHubReader } from "../../scripts/intake/shadow/github.mjs";
import type { Artifact } from "../../scripts/intake/shadow/newest-artifact.mjs";

/** The fields of GitHub's answer for a workflow run that say whose run it is. */
export type ListedRun = {
  path: string;
  head_branch: string;
  event: string;
  conclusion: string | null;
  repository: { id: number };
  head_repository: { id: number } | null;
};

/** Run 51540246865 of 2026-12-24 as GitHub gives it: an intake shadow run on main. */
export const OWN_RUN: ListedRun = {
  path: ".github/workflows/intake-shadow.yml",
  head_branch: "main",
  event: "issue_comment",
  conclusion: "success",
  repository: { id: 1464393445 },
  head_repository: { id: 1464393445 },
};

/**
 * Run 51492174363 of 2026-12-24 as GitHub gives it: the project's checks on an outside pull request,
 * which a maintainer let run. GitHub lists it, and the artifacts it uploaded, under the project.
 */
export const OUTSIDE_RUN: ListedRun = {
  path: ".github/workflows/contributors.yml",
  head_branch: "inf/claude-code-otlp-parity-29f8",
  event: "pull_request",
  conclusion: "success",
  repository: { id: 1464393445 },
  head_repository: { id: 1469791349 },
};

/**
 * A reader of a GitHub that lists `rows` in the order given, `perPage` a page, and answers each run
 * from `runs` by its id.
 */
export function artifactReader(
  rows: Artifact[],
  { runs, perPage = 100 }: { runs: Record<number, ListedRun>; perPage?: number },
) {
  return gitHubReader({
    repository: "infinitary-labs/infinitary-apps",
    token: "",
    fetchImpl: (async (url: string) => {
      const run = /\/actions\/runs\/(\d+)$/.exec(url)?.[1];
      const page = Number(/&page=(\d+)/.exec(url)?.[1] ?? 1);
      const next = `<${url.replace(/&page=\d+/, "")}&page=${page + 1}>; rel="next"`;
      const more = !run && rows.length > page * perPage;
      return {
        ok: run === undefined || runs[Number(run)] !== undefined,
        status: 404,
        json: async () =>
          run ? runs[Number(run)] : { artifacts: rows.slice((page - 1) * perPage, page * perPage) },
        headers: { get: () => (more ? next : "") },
      };
    }) as unknown as typeof fetch,
  });
}
