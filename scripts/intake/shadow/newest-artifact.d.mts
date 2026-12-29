import type { GitHubReader } from "./github.mjs";
export type Artifact = {
  id: number;
  created_at: string;
  expired: boolean;
  workflow_run: { id: number } | null;
};
export type OwnRunFacts = {
  path: string;
  head_branch: string;
  event: string;
  repository: { id: number };
  head_repository: { id: number } | null;
};
export function isOwnRun(run: OwnRunFacts, workflow: string): boolean;
export function newestFirst(rows: Artifact[]): Artifact[];
export function newestArtifact(gh: GitHubReader, name: string, workflow: string): Promise<Artifact | null>;
