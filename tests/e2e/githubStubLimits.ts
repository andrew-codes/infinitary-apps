import type { GitHubStub } from "./githubStubTypes";

/** What GitHub answers a sign-in stopped by an organization that limits apps (`GitHubStub.limitApps`). */
export function appLimits() {
  let organizations: readonly string[] = [];
  let except: readonly string[] = [];
  const set: GitHubStub["limitApps"] = (limiting, letIn = []) => {
    organizations = limiting;
    except = letIn;
  };
  return {
    set,
    /** The refusal of a read of a project, or of the person's membership, in a limiting organization. */
    refusal(path: string, token: string): { status: number; message: string } | undefined {
      const [, read, organization = ""] =
        /^\/(repos|user\/memberships\/orgs)\/([^/]+)/.exec(path) ?? [];
      if (!read || !organizations.includes(organization) || except.includes(token))
        return undefined;
      return read === "repos"
        ? { status: 404, message: "Not Found" }
        : {
            status: 403,
            message: `Although you appear to have the correct authorization credentials, the \`${organization}\` organization has enabled OAuth App access restrictions, meaning that data access to third-parties is limited. For more information on these restrictions, including how to enable this app, visit https://docs.github.com/articles/restricting-access-to-your-organization-s-data/`,
          };
    },
  };
}
