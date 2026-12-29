import { z } from "zod";
import { forgePlace } from "./forge.ts";
import { type SaidPart, saidPart } from "./i18n/said.ts";

/**
 * Why a project's host refuses it to a sign-in that works elsewhere
 * (docs/forge.md, "An organization that blocks the app"): the organization
 * limits which apps may open its projects and has not approved Infinitary,
 * or it wants its own single sign-on first. Read only from the host's own
 * answer (`readProjectAccess`), never from a missing project.
 */
export const projectBlockSchema = z
  .object({
    kind: z.enum(["not-approved", "sso"]),
    host: z.string().min(1).max(255),
    /** The organization by the name the host gave it. */
    organization: z.string().regex(/^[\w.-]{1,100}$/),
    /** Where a person ends it: the host's page for Infinitary's authorization, or its single sign-on. */
    page: z.string().max(2048),
  })
  .refine((block) => pageOn(block.page, block.host), {
    // i18n-exempt: a schema's own refusal, never shown to a person
    message: "the page is not the host's own",
  });
export type ProjectBlock = z.infer<typeof projectBlockSchema>;

/** Whether an address is an https page of `host` itself, with no sign-in in it. */
export function pageOn(page: string, host: string): boolean {
  if (!URL.canParse(page)) return false;
  const url = new URL(page);
  return url.protocol === "https:" && url.host === host && !url.username && !url.password;
}

/** The person's word for the host a block is on. */
export function blockPlace(block: Pick<ProjectBlock, "host">): string {
  return forgePlace({ kind: "github", host: block.host }) ?? block.host;
}

/** The block as one English sentence: what a refusal served to a model says, and what `blockSaidIn` reads. */
export function projectBlockText(block: Pick<ProjectBlock, "kind" | "host" | "organization">) {
  const place = blockPlace(block);
  // i18n-exempt: served to a model, and read back into the catalog's words by `blockSaidIn`
  return block.kind === "sso"
    ? `${place} says the ${block.organization} organization needs its single sign-on before Infinitary can open its projects.`
    : `${place} says the ${block.organization} organization limits which apps can open its projects, and it has not approved Infinitary.`;
}

const SAID_BLOCK =
  /(\S+) says the ([\w.-]+) organization (needs its single sign-on|limits which apps can open its projects)/;
/**
 * GitHub's own words, from its API and from git: "Although you appear to have
 * the correct authorization credentials, the `acme` organization has enabled
 * OAuth App access restrictions, ...". An IP allow list's refusal opens the
 * same way and is no block of this kind.
 */
const RESTRICTED =
  /the [`'"]([A-Za-z0-9][A-Za-z0-9-]*)[`'"] organization has enabled OAuth App access restrictions/;

/** The organization GitHub's words say has not approved the app; undefined for any other words. */
export function restrictedOrganization(words: string): string | undefined {
  return RESTRICTED.exec(words)?.[1];
}

/** The line a failure's words give where they name a block, in the app's own words. */
export function blockSaidIn(words: string): SaidPart | undefined {
  const restricted = restrictedOrganization(words);
  if (restricted)
    return saidPart("settleProblemNotApproved", { organization: restricted, host: "GitHub" });
  const [, host, organization, how] = SAID_BLOCK.exec(words) ?? [];
  if (!host || !organization) return undefined;
  return how === "needs its single sign-on"
    ? saidPart("settleProblemSingleSignOn", { organization, host })
    : saidPart("settleProblemNotApproved", { organization, host });
}

/** What a task held for a block waits behind: the organization, on this computer or on `computerId`. */
export function organizationGateRef(
  block: Pick<ProjectBlock, "host" | "organization">,
  computerId: string | null,
): string {
  const at = `forge-org:${block.host}/${block.organization.toLowerCase()}`;
  return computerId ? `${at}@${computerId}` : at;
}

/** The computer an organization's gate is on, null for the first mate's; undefined for any other gate. */
export function organizationGateComputer(
  ref: string | undefined,
): { computerId: string | null } | undefined {
  const found = /^forge-org:[^/@]+\/[^/@]+(?:@(.+))?$/.exec(ref ?? "");
  return found ? { computerId: found[1] ?? null } : undefined;
}

/** The one card a gate's waiting tasks share. */
export function organizationCardId(ref: string): string {
  return `card-${ref.replace(/[^A-Za-z0-9.-]+/g, "-")}`;
}
