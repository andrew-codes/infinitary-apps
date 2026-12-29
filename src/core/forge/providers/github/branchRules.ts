import { allowanceResetOf, isSignInForgeFailure, isTransientForgeFailure } from "../../forge";

/**
 * What the active rule sets on a branch ask of a pull request's checks
 * (`GET /rules/branches/{branch}`, readable with read access): each status
 * check context a `required_status_checks` rule names, and each tool a
 * `code_scanning` rule waits on. A branch protection rule is no rule set, so
 * its required checks are not here.
 */
export type BranchCheckRules = { required: string[]; codeScanning: string[] };

type RuleJson = {
  type?: string;
  parameters?: {
    required_status_checks?: { context?: unknown }[];
    code_scanning_tools?: { tool?: unknown }[];
  };
};

const NONE: BranchCheckRules = { required: [], codeScanning: [] };

/**
 * `pages` is the forge's own paged GET. A list GitHub refuses, does not
 * know (an older Enterprise Server) or cuts short says nothing, so it reads
 * as no rules; a passing hiccup, a spent allowance or a refused sign-in
 * fails the caller's reading instead, as its other reads do.
 */
export async function readBranchCheckRules(
  repoPath: string,
  branch: string,
  pages: <T>(
    path: string,
    itemsOf: (page: unknown) => T[],
  ) => Promise<{ items: T[]; complete: boolean }>,
): Promise<BranchCheckRules> {
  const encoded = branch.split("/").map(encodeURIComponent).join("/");
  let listed: { items: RuleJson[]; complete: boolean };
  try {
    listed = await pages<RuleJson>(`${repoPath}/rules/branches/${encoded}`, (page) =>
      Array.isArray(page) ? (page as RuleJson[]) : [],
    );
  } catch (caught) {
    if (
      isSignInForgeFailure(caught) ||
      isTransientForgeFailure(caught) ||
      allowanceResetOf(caught) !== undefined
    )
      throw caught;
    return NONE;
  }
  if (!listed.complete) return NONE;
  const required = new Set<string>();
  const codeScanning = new Set<string>();
  for (const rule of listed.items) {
    if (rule.type === "required_status_checks")
      for (const check of rule.parameters?.required_status_checks ?? [])
        if (typeof check.context === "string" && check.context) required.add(check.context);
    if (rule.type === "code_scanning")
      for (const tool of rule.parameters?.code_scanning_tools ?? [])
        if (typeof tool.tool === "string" && tool.tool) codeScanning.add(tool.tool);
  }
  return { required: [...required], codeScanning: [...codeScanning] };
}
