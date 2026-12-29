import type { ForgesView } from "@shared/forges";
import * as m from "@shared/i18n/messages.generated";
import { FIRSTMATE_SELECT_STYLE } from "./GeneralTab";

/**
 * The accounts an Account choice offers: those on hosts that hold two or
 * more, with the host's number, which the core needs to tell them apart.
 */
export function choosableAccounts(forges: ForgesView | null, host?: string | null) {
  const signIns = (forges?.signIns ?? []).filter(
    (entry): entry is typeof entry & { user: string } =>
      !!entry.user && (host === undefined || entry.host === host),
  );
  return signIns.filter((entry) => signIns.filter((other) => other.host === entry.host).length > 1);
}

/**
 * The person's Account choice for a project whose account the core works out
 * (docs/forge.md, "Several accounts on one host"): it decides only when more
 * than one account could serve the project; left on its first option, the
 * core asks for one then.
 */
export function AccountChoice({
  id,
  accounts,
  forges,
  value,
  onChange,
  disabled,
}: {
  id: string;
  accounts: ReturnType<typeof choosableAccounts>;
  forges: ForgesView | null;
  value: string;
  onChange: (user: string) => void;
  disabled?: boolean;
}) {
  const hosts = new Set(accounts.map((entry) => entry.host));
  const hostName = (host: string) =>
    forges?.hosts.find((entry) => entry.host === host)?.name ?? host;
  return (
    <p data-account-choice="">
      <label htmlFor={id}>{m.settingsAddProjectAccount()}</label>{" "}
      <select
        id={id}
        value={value}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value)}
        style={{ ...FIRSTMATE_SELECT_STYLE, fontFamily: "var(--font-ui)" }}
      >
        <option value="">{m.settingsAddProjectAccountAutomatic()}</option>
        {accounts.map((entry) => (
          <option key={entry.key ?? entry.host} value={entry.user}>
            {hosts.size > 1
              ? `${entry.login ?? entry.user} (${hostName(entry.host)})`
              : (entry.login ?? entry.user)}
          </option>
        ))}
      </select>
    </p>
  );
}
