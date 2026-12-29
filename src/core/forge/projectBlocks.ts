import { forgeOf, type KnownForgeHost } from "@shared/forge";
import type { HeldAccount, ProjectAccount } from "@shared/forgeAccounts";
import { type ProjectBlock, projectBlockText } from "@shared/projectBlocks";
import { type Forge, ForgeAllowanceSpent, ForgeError, type ProjectReading } from "./forge";
import { GitHubForge, githubApiBaseFor } from "./providers/github/githubForge";
import type { ForgeSignIns } from "./signIns";

/** How long an answer serves later asks: a placement read cut short finds it on its next try. */
const KEPT_MS = 60_000;

export type ProjectAsk = {
  /** The project's account where its host holds several; its sign-in alone is asked. */
  account?: string;
  /** One sign-in by its key, for a project no account is recorded for yet. */
  signIn?: string;
  /** Ask the host again whatever is kept: a recheck, after the person may have acted. */
  fresh?: boolean;
};

/**
 * What stops one computer's sign-ins from opening a project on GitHub
 * (docs/forge.md, "An organization that blocks the app"): the one asker for
 * Add project, a start and the first mate. A merge and a check reading hold
 * the project's forge already and ask it (`failureWithBlock`); both go
 * through that host's one reading, `Forge.projectAccess`. Only GitHub names such a block; every other host, and a
 * host with no sign-in here, reads unknown.
 */
export class ProjectBlocks {
  private readonly kept = new Map<string, { at: number; reading: Promise<ProjectReading> }>();

  constructor(
    private readonly options: {
      signIns: {
        knownHosts(): readonly KnownForgeHost[];
        accounts(host: string): HeldAccount[];
        keyServing(project: ProjectAccount): string | undefined;
      } & Pick<ForgeSignIns, "token" | "rejected">;
      packaged: boolean;
      /** Counts the calls of the sign-in they go through (`HostCalls.hearing`). */
      fetchFor?: (signIn: string, apiBaseUrl: string) => typeof fetch;
      now?: () => number;
    },
  ) {}

  async read(origin: string | null | undefined, ask: ProjectAsk = {}): Promise<ProjectReading> {
    const { signIns, packaged, fetchFor } = this.options;
    const where = forgeOf(origin, signIns.knownHosts());
    if (where.kind !== "github" || !where.host || !where.owner || !where.name)
      return { reads: "unknown" };
    const { host, owner, name } = where;
    const key = ask.signIn ?? signIns.keyServing({ host, account: ask.account });
    const held = signIns.accounts(host).find((account) => account.key === key);
    if (!key || !held) return { reads: "unknown" };
    const now = this.options.now ?? Date.now;
    // A sign-in made anew, as through GitHub CLI, is another answer.
    const asked = JSON.stringify([key, held.createdAt, owner, name]).toLowerCase();
    const kept = this.kept.get(asked);
    if (kept && !ask.fresh && now() - kept.at < KEPT_MS) return kept.reading;
    const apiBaseUrl = githubApiBaseFor(host, { packaged });
    const reading = new GitHubForge(
      { kind: "github", host, owner, name, dir: "", signIn: key },
      {
        token: () => signIns.token(key),
        onSignInRejected: () => signIns.rejected(key),
        apiBaseUrl,
        ...(fetchFor ? { fetch: fetchFor(key, apiBaseUrl) } : {}),
      },
    ).projectAccess();
    for (const [old, { at }] of this.kept) if (now() - at >= KEPT_MS) this.kept.delete(old);
    this.kept.set(asked, { at: now(), reading });
    const answer = await reading;
    // Nothing was learned, so the next ask is made anew.
    if (answer.reads === "unknown" && this.kept.get(asked)?.reading === reading)
      this.kept.delete(asked);
    return answer;
  }

  /** The block alone, for a reader that acts on nothing else. */
  async on(origin: string | null | undefined, ask?: ProjectAsk): Promise<ProjectBlock | undefined> {
    const reading = await this.read(origin, ask);
    return reading.reads === "blocked" ? reading.block : undefined;
  }
}

/**
 * A forge failure's words, with the organization that blocks the app named
 * where the host names one: a hidden project's own answer is a plain 404.
 */
export async function failureWithBlock(
  forge: Pick<Forge, "projectAccess">,
  caught: unknown,
): Promise<string> {
  const message = caught instanceof Error ? caught.message : String(caught);
  const refused =
    caught instanceof ForgeError &&
    !(caught instanceof ForgeAllowanceSpent) &&
    (caught.failure === "not-found" || caught.failure === "permission");
  if (!refused || !forge.projectAccess) return message;
  const reading = await forge.projectAccess().catch(() => undefined);
  return reading?.reads === "blocked" ? `${message}. ${projectBlockText(reading.block)}` : message;
}
