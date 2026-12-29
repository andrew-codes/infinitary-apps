import { type CommitIdentity, commitIdentitySchema } from "@shared/forges";

/**
 * The private commit address a host issues an account, the one a crew
 * commit carries when neither Commits as nor Git's settings name anyone
 * (`docs/forge.md`, "Commit identity on a connection"). The host links a
 * commit under it to that account without making the account's own email
 * public. Only an address the host itself issues is used: commits once went
 * out under an invented address that the host credited to a stranger.
 *
 * GitHub and GitHub Enterprise: `<id>+<login>@users.noreply.<host>`.
 * GitLab: `<id>-<username>@users.noreply.<host>`, its default private
 * commit domain; a self-managed GitLab can rename that domain, which only
 * its administrator reads, and then no account claims the address.
 * Named by the account's display name, else its login.
 */
export function accountAddress(
  kind: "github" | "gitlab",
  host: string,
  account: { id: unknown; login: string; name: unknown },
): CommitIdentity | undefined {
  if (typeof account.id !== "number" || !Number.isSafeInteger(account.id) || account.id <= 0)
    return undefined;
  const local = `${account.id}${kind === "github" ? "+" : "-"}${account.login}`;
  const email = `${local}@users.noreply.${host}`;
  const named =
    typeof account.name === "string"
      ? commitIdentitySchema.safeParse({ name: account.name, email })
      : undefined;
  if (named?.success) return named.data;
  const login = commitIdentitySchema.safeParse({ name: account.login, email });
  return login.success ? login.data : undefined;
}
