import { forgeOf, forgePlace, GITHUB_COM, type KnownForgeHost } from "@shared/forge";
import { signInHost, signsInTo } from "@shared/forgeKinds";
import { type ProjectBlock, projectBlockText } from "@shared/projectBlocks";

/** A host refusal that the app's own sign-in for that host can recover. */
export class ForgeAuthRequiredError extends Error {
  constructor(
    message: string,
    /** The host whose sign-in is needed: the task waits behind `forge-sign-in:<host>`. */
    readonly host: string = GITHUB_COM,
    /** The person's word for it: "GitHub", or the host's own address. */
    readonly place: string = "GitHub",
  ) {
    super(message);
    this.name = "ForgeAuthRequiredError";
  }
}

/** A host refused a project to a sign-in that works elsewhere, for the organization it names. */
export class OrganizationBlocksError extends Error {
  constructor(readonly block: ProjectBlock) {
    super(projectBlockText(block));
    this.name = "OrganizationBlocksError";
  }
}

/** Everything a failed git command printed. */
function gitWords(caught: unknown): string {
  const failure = caught as { stderr?: unknown; message?: unknown };
  return [failure?.stderr, failure?.message]
    .filter((part): part is string => typeof part === "string")
    .join("\n");
}

/**
 * A host's own HTTPS address, or the app's git endpoint's for it
 * (`gitEndpoint/`), which git names when the host refused the sign-in the
 * endpoint added.
 */
function httpsOf(name: string): RegExp {
  const host = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(
    `(?:https://(?:[^\\s/'@]+@)?${host}(?::\\d+)?|http://127\\.0\\.0\\.1:\\d+/forge/${host})(?:/|['"\\s])`,
    "i",
  );
}

/**
 * Whether git says, over HTTPS, that the project's host answered and
 * refused it to the sign-in it was asked with: GitHub's 404 for a project the
 * sign-in may not see, or its 403. The host's API can then say why
 * (`ProjectBlocks`). An SSH address uses the person's own key, which no
 * organization's app restriction reaches, and a lost connection says nothing.
 */
export function projectRefused(
  origin: string | null | undefined,
  caught: unknown,
  known: readonly KnownForgeHost[] = [],
): boolean {
  const where = forgeOf(origin, known);
  if (!signsInTo(where.kind) || !where.host) return false;
  const words = gitWords(caught);
  return (
    httpsOf(where.host).test(words) &&
    /repository '[^']+' not found|The requested URL returned error: 40[34]\b/i.test(words)
  );
}

/**
 * Classify only git's definitive HTTPS credential prompts/refusals for an
 * origin on a host the app signs in to - github.com, or a host on the
 * person's own server it knows (`known`). Connection, DNS, timeout, SSH
 * and other-host failures remain ordinary fetch failures.
 */
export function forgeAuthRequired(
  origin: string | null | undefined,
  caught: unknown,
  known: readonly KnownForgeHost[] = [],
): ForgeAuthRequiredError | undefined {
  const where = forgeOf(origin, known);
  // The kinds of host the app signs in to itself, whose git refusal its own
  // sign-in can recover: GitHub, on github.com and on the person's own
  // server, GitLab on gitlab.com or a known self-hosted server, and
  // Bitbucket on bitbucket.org.
  if (!signsInTo(where.kind) || !where.host) return undefined;
  // A kind such as GitLab or Bitbucket is held only where the caller knows it as that
  // kind (its public host or a sign-in on file); never hold it for a sign-in
  // it cannot make.
  if (
    signInHost(where.kind)?.holdsOnlyKnownHosts &&
    !known.some((entry) => entry.host === where.host && entry.kind === where.kind)
  )
    return undefined;
  const message = gitWords(caught);
  const https = httpsOf(where.host);
  // No credential helper answers a host the app signs in to but has no
  // sign-in for yet, and git may not ask the person.
  const unableToPrompt =
    /could not read Username for/i.test(message) &&
    https.test(message) &&
    /terminal prompts disabled/i.test(message);
  const rejectedCredential = /Authentication failed for/i.test(message) && https.test(message);
  if (!unableToPrompt && !rejectedCredential) return undefined;
  const place = forgePlace(where) ?? where.host;
  return new ForgeAuthRequiredError(
    `${place} requires sign-in to fetch this project.`,
    where.host,
    place,
  );
}
