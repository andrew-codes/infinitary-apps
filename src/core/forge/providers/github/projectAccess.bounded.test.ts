import { describe, expect, it } from "vitest";
import { heldAfter } from "../../../orchestrator/organizationWaits";
import { projectReadingOf } from "../../../placed/placementFacts";
import type { ForgeApiResponse } from "../../api";
import type { ProjectReading } from "../../forge";
import { readProjectAccess } from "./projectAccess";

/**
 * Two rules of the plan for outside issue #679 (docs/forge.md, "An
 * organization that blocks the app"), checked over every pair of GitHub's
 * answers below to the two reads:
 *
 * 1. A project reads blocked only when GitHub's own answer names the
 *    organization's restriction or its single sign-on.
 * 2. A task held on an organization is let go only by an answer that no
 *    longer names a block, never by one that says nothing.
 *
 * What each answer says is typed beside it, from GitHub's documents and its
 * answers to an OAuth app's sign-in, so nothing here asks the code what to
 * expect.
 */

/** What an answer says: it opens, refuses without a reason, names a reason, or says nothing. */
type Says = "opens" | "refuses" | "nothing" | "restricted" | "sso" | "enterprise-sso";
type Answer = { name: string; says: Says; response?: Partial<ForgeApiResponse> };

const DOCS =
  "For more information on these restrictions, including how to enable this app, visit https://docs.github.com/articles/restricting-access-to-your-organization-s-data/";
const said = (message: string) => JSON.stringify({ message });
const SSO_PAGE =
  "https://github.com/orgs/acme/sso?authorization_request=AZSCKtL4U8yX1H3sCQIVnVgmjmon5fWxks5YrqhJgah0b2tlbl9pZM4EuMz4";
const ENTERPRISE_PAGE =
  "https://github.com/enterprises/acme-group/sso?authorization_request=AZSCKtL4";

const ANSWERS: Answer[] = [
  { name: "200", says: "opens", response: { status: 200, body: "{}" } },
  {
    name: "200 with partial single sign-on results",
    says: "opens",
    response: { status: 200, body: "{}", sso: "partial-results; organizations=21955855,20582480" },
  },
  { name: "404", says: "refuses", response: { status: 404, body: said("Not Found") } },
  {
    name: "403 for a missing scope",
    says: "refuses",
    response: { status: 403, body: said("Resource not accessible by integration") },
  },
  {
    name: "403 for the organization's IP allow list",
    says: "refuses",
    response: {
      status: 403,
      body: said(
        "Although you appear to have the correct authorization credentials, the `acme` organization has an IP allow list enabled, and your IP address is not permitted to access this resource.",
      ),
    },
  },
  {
    name: "403 with a page that is not GitHub's",
    says: "refuses",
    response: {
      status: 403,
      body: said("Resource protected by organization SAML enforcement."),
      sso: "required; url=https://github.com.example.net/orgs/acme/sso",
    },
  },
  {
    name: "403 for the organization's app restrictions",
    says: "restricted",
    response: {
      status: 403,
      body: said(
        `Although you appear to have the correct authorization credentials, the \`acme\` organization has enabled OAuth App access restrictions, meaning that data access to third-parties is limited. ${DOCS}`,
      ),
    },
  },
  {
    name: "403 for the organization's single sign-on",
    says: "sso",
    response: {
      status: 403,
      body: said(
        "Resource protected by organization SAML enforcement. You must grant your OAuth token access to this organization.",
      ),
      sso: `required; url=${SSO_PAGE}`,
    },
  },
  {
    name: "403 for its enterprise's single sign-on",
    says: "enterprise-sso",
    response: {
      status: 403,
      body: said("Resource protected by organization SAML enforcement."),
      sso: `required; url=${ENTERPRISE_PAGE}`,
    },
  },
  {
    name: "403 for a spent allowance",
    says: "nothing",
    response: {
      status: 403,
      rateLimit: { remaining: 0, resetAt: "2026-12-27T22:00:00Z" },
      body: said("API rate limit exceeded for user ID 5821403."),
    },
  },
  {
    name: "403 for a secondary limit",
    says: "nothing",
    response: {
      status: 403,
      retryAfterSeconds: 60,
      body: said("You have exceeded a secondary rate limit. Please wait a few minutes."),
    },
  },
  { name: "429", says: "nothing", response: { status: 429, body: said("Too many requests") } },
  { name: "401", says: "nothing", response: { status: 401, body: said("Bad credentials") } },
  { name: "500", says: "nothing", response: { status: 500, body: "" } },
  { name: "502 as a page", says: "nothing", response: { status: 502, body: "<html></html>" } },
  { name: "no connection", says: "nothing" },
];

const NAMED: Partial<Record<Says, ProjectReading>> = {
  restricted: {
    reads: "blocked",
    block: {
      kind: "not-approved",
      host: "github.com",
      organization: "acme",
      page: "https://github.com/settings/connections/applications/Ov23li7sdJT3pjNDf3E7",
    },
  },
  sso: {
    reads: "blocked",
    block: { kind: "sso", host: "github.com", organization: "acme", page: SSO_PAGE },
  },
  // The page names the enterprise; the person knows the project's organization.
  "enterprise-sso": {
    reads: "blocked",
    block: { kind: "sso", host: "github.com", organization: "Acme", page: ENTERPRISE_PAGE },
  },
};

const answered = (answer: Answer): Promise<ForgeApiResponse> =>
  answer.response
    ? Promise.resolve({
        status: 200,
        requestId: null,
        rateLimit: { remaining: 4_990, resetAt: "2026-12-27T22:00:00Z" },
        retryAfterSeconds: null,
        link: null,
        body: "",
        ...answer.response,
      })
    : Promise.reject(new TypeError("fetch failed"));

const PAIRS = ANSWERS.flatMap((project) => ANSWERS.map((membership) => ({ project, membership })));

/** The project's own answer settles it unless it refuses with no reason, when the membership's does. */
function expected({ project, membership }: (typeof PAIRS)[number]): ProjectReading {
  if (project.says === "opens") return { reads: "opens" };
  if (project.says === "nothing") return { reads: "unknown" };
  const settles = project.says === "refuses" ? membership : project;
  if (settles.says === "nothing") return { reads: "unknown" };
  return NAMED[settles.says] ?? { reads: "hidden" };
}

const read = (pair: (typeof PAIRS)[number], asked: string[] = []) =>
  readProjectAccess({
    host: "github.com",
    owner: "Acme",
    name: "ledger",
    get: (path) => {
      asked.push(path);
      if (path === "/repos/Acme/ledger") return answered(pair.project);
      if (path === "/user/memberships/orgs/Acme") return answered(pair.membership);
      throw new Error(`nothing else is asked: ${path}`);
    },
  });

describe("what GitHub's answers say of a project", () => {
  it("reads blocked only when an answer names the organization's block", async () => {
    for (const pair of PAIRS)
      expect(await read(pair), `${pair.project.name}, then ${pair.membership.name}`).toEqual(
        expected(pair),
      );
  });

  it("asks nothing more of a project that opens", async () => {
    const asked: string[] = [];
    const [opens] = PAIRS;
    if (!opens) throw new Error("no pair");
    await read(opens, asked);
    expect(asked).toEqual(["/repos/Acme/ledger"]);
  });

  it("lets a held task go only when GitHub no longer names a block", async () => {
    for (const pair of PAIRS) {
      const { project, membership } = pair;
      const silent = (says: Says) => says === "opens" || says === "refuses";
      const lets =
        project.says === "opens" || (project.says === "refuses" && silent(membership.says));
      expect(heldAfter(await read(pair)).end, `${project.name}, then ${membership.name}`).toBe(
        lets ? "lift" : "keep",
      );
    }
  });

  it("lets a task held on another computer go only when that computer's answer names no block and no doubt", () => {
    const restricted = NAMED.restricted;
    if (restricted?.reads !== "blocked") throw new Error("no block");
    expect(heldAfter(projectReadingOf(undefined)).end).toBe("keep");
    for (const projectAccess of ["available", "unavailable", "unknown"] as const)
      for (const projectSignIn of [undefined, "github.com"])
        for (const projectBlock of [undefined, restricted.block]) {
          const lets = !projectBlock && (projectAccess === "available" || !!projectSignIn);
          const facts = {
            projectAccess,
            ...(projectSignIn ? { projectSignIn } : {}),
            ...(projectBlock ? { projectBlock } : {}),
          };
          expect(heldAfter(projectReadingOf(facts)).end, JSON.stringify(facts)).toBe(
            lets ? "lift" : "keep",
          );
        }
  });
});
