import { GITHUB_COM } from "@shared/forge";
import { type ProjectBlock, pageOn, restrictedOrganization } from "@shared/projectBlocks";
import type { ForgeApiResponse } from "../../api";
import type { ProjectReading } from "../../forge";
import { githubLimitOf } from "./failures";
import { GITHUB_OAUTH_CLIENT_ID } from "./oauth";

/** GitHub's page for a person's authorization of Infinitary: an owner approves it for an organization there, a member asks. */
const AUTHORIZATION_PAGE = `https://${GITHUB_COM}/settings/connections/applications/${GITHUB_OAUTH_CLIENT_ID}`;

/**
 * The single sign-on GitHub asks for in `X-GitHub-SSO: required; url=...`,
 * with its address only when that is GitHub's own single sign-on page. Its
 * other form, `partial-results; organizations=...`, refuses nothing.
 */
function singleSignOn(
  header: string | undefined,
  host: string,
  owner: string,
): ProjectBlock | undefined {
  const page = /^\s*required\s*;\s*url=(\S+)\s*$/i.exec(header ?? "")?.[1];
  if (!page || !pageOn(page, host)) return undefined;
  const named = /^\/(orgs|enterprises)\/([\w.-]+)\/sso$/.exec(new URL(page).pathname);
  if (!named) return undefined;
  // An enterprise's page names the enterprise; the person knows the project's organization.
  const organization = named[1] === "orgs" ? (named[2] ?? owner) : owner;
  return { kind: "sso", host, organization, page };
}

function messageOf(body: string): string {
  try {
    const { message } = JSON.parse(body) as { message?: unknown };
    return typeof message === "string" ? message : "";
  } catch {
    return "";
  }
}

function blockOf(answer: ForgeApiResponse, host: string, owner: string): ProjectBlock | undefined {
  if (answer.status !== 403) return undefined;
  const sso = singleSignOn(answer.sso, host, owner);
  if (sso) return sso;
  // Only github.com's sign-in is an OAuth App's; a server's is a key, which these restrictions do not name.
  const organization =
    host === GITHUB_COM ? restrictedOrganization(messageOf(answer.body)) : undefined;
  return organization
    ? { kind: "not-approved", host, organization, page: AUTHORIZATION_PAGE }
    : undefined;
}

/**
 * Whether a sign-in may open a project, and what stops it when GitHub names
 * it. GitHub answers a private project of an organization that has not
 * approved an app with the same 404 as one that does not exist, and names the
 * restriction only on a read of the organization, so a refused project is
 * followed by the person's own membership there. A rate limit, a 5xx or a
 * lost connection is unknown, never a verdict.
 */
export async function readProjectAccess(input: {
  host: string;
  owner: string;
  name: string;
  get: (path: string) => Promise<ForgeApiResponse>;
}): Promise<ProjectReading> {
  const { host, owner } = input;
  const read = async (path: string) => {
    const answer = await input.get(path).catch(() => undefined);
    return answer && !githubLimitOf(answer, "GET", path, Date.now()) ? answer : undefined;
  };
  const project = await read(
    `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(input.name)}`,
  );
  if (!project) return { reads: "unknown" };
  if (project.status === 200) return { reads: "opens" };
  const named = blockOf(project, host, owner);
  if (named) return { reads: "blocked", block: named };
  if (project.status !== 403 && project.status !== 404) return { reads: "unknown" };
  const membership = await read(`/user/memberships/orgs/${encodeURIComponent(owner)}`);
  if (!membership || membership.status === 401 || membership.status >= 500)
    return { reads: "unknown" };
  const block = blockOf(membership, host, owner);
  return block ? { reads: "blocked", block } : { reads: "hidden" };
}
