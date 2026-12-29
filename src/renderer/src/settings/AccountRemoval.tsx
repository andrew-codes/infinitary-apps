import type { ForgeSignInView } from "@shared/forges";
import { formatList } from "@shared/i18n/format";
import * as m from "@shared/i18n/messages.generated";
import type { RepoView } from "@shared/repos";
import { useState } from "react";
import { Button } from "../design";

/**
 * The projects that use one code-host account, as Remove reads them
 * (docs/forge.md, "Several accounts on one host"): those that record it,
 * and, for the host's first account, those that record none.
 */
export function projectsUsing(account: ForgeSignInView, repos: readonly RepoView[]): RepoView[] {
  const first = (account.key ?? account.host) === account.host;
  return repos.filter(
    (repo) =>
      repo.kind !== "personal" &&
      repo.host?.name === account.host &&
      (repo.forgeAccount ? repo.forgeAccount === account.user : first),
  );
}

/**
 * Remove for one of several accounts on a host that projects use: it names
 * those projects and offers to move them to another account there, or to
 * leave them waiting for this one to sign in again.
 */
export function AccountRemoval({
  account,
  others,
  projects,
  onDone,
  onCancel,
}: {
  account: ForgeSignInView;
  /** The other accounts on the host a project can move to. */
  others: readonly (ForgeSignInView & { user: string })[];
  projects: readonly RepoView[];
  /** Removes the account, once its projects are moved or left waiting. */
  onDone: () => void;
  onCancel: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const name = account.login ?? account.host;
  const moveTo = async (to: string) => {
    setBusy(true);
    setError(null);
    try {
      for (const repo of projects)
        await window.infinitary.repos.configure(repo.id, { forgeAccount: to });
      onDone();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
      setBusy(false);
    }
  };
  return (
    <section
      aria-label={m.settingsIntegrationsAccountRemoval({ account: name })}
      data-account-removal={account.key ?? account.host}
      className="fm-integrations-renamed"
    >
      <p>
        {m.settingsIntegrationsAccountProjects({
          account: name,
          projects: formatList(projects.map((repo) => repo.name)),
        })}
      </p>
      <div style={{ display: "flex", flexWrap: "wrap", gap: "var(--space-2)" }}>
        {others.map((other) => (
          <Button
            key={other.user}
            size="sm"
            variant="secondary"
            disabled={busy}
            data-account-move={other.user}
            onClick={() => void moveTo(other.user)}
          >
            {m.settingsIntegrationsMoveProjects({ account: other.login ?? other.user })}
          </Button>
        ))}
        <Button
          size="sm"
          variant="secondary"
          disabled={busy}
          data-account-leave=""
          onClick={onDone}
        >
          {m.settingsIntegrationsLeaveProjectsWaiting()}
        </Button>
        <Button size="sm" variant="ghost" disabled={busy} onClick={onCancel}>
          {m.settingsIntegrationsKeepAccount()}
        </Button>
      </div>
      {error && (
        <p role="alert" style={{ color: "var(--danger)" }}>
          {error}
        </p>
      )}
    </section>
  );
}
