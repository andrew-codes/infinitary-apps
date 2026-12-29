import { awayWord } from "@shared/devices";
import * as m from "@shared/i18n/messages.generated";
import type { ProjectAccountRef } from "@shared/repos";
import { signInPlace, wordedPlace } from "@shared/signIns";
import { namedProjectAccount } from "./projectAccountsWords";
import { useProjectAccountRows } from "./useProjectAccountRows";

export type ProjectAccountChoice = { account: ProjectAccountRef; label: string };

type ChoiceRow = ProjectAccountChoice & { off?: string };

function choiceKey({ deviceId, accountId }: ProjectAccountRef) {
  return JSON.stringify([deviceId, accountId]);
}

export function ProjectAccountChoices({
  chosen,
  onChoose,
  busy,
}: {
  chosen: readonly ProjectAccountChoice[];
  onChoose: (chosen: ProjectAccountChoice[]) => void;
  busy: boolean;
}) {
  const { own, computers } = useProjectAccountRows();
  const rows: ChoiceRow[] = own.flatMap((account) =>
    account.useOn
      ? [{ account: { accountId: account.id }, label: namedProjectAccount(account) }]
      : [],
  );
  for (const device of computers) {
    const { where } = wordedPlace(signInPlace(device));
    const off =
      device.reach !== "in-reach"
        ? awayWord(device.reach === "connecting", device.updating, device.restarting)
        : !device.allowNewProject
          ? m.settingsDevicesSignInsKeepGoingUpdate()
          : undefined;
    for (const account of device.signIns?.accounts ?? []) {
      if (account.useOn)
        rows.push({
          account: { deviceId: device.deviceId, accountId: account.id },
          label: namedProjectAccount(account, where),
          ...(off ? { off } : {}),
        });
    }
  }
  if (rows.length === 0) return null;
  return (
    <fieldset
      data-project-account-choices=""
      disabled={busy}
      style={{
        border: "none",
        padding: 0,
        margin: "var(--space-3) 0 0",
        display: "flex",
        flexDirection: "column",
        gap: "var(--space-1)",
        color: "var(--fg-2)",
      }}
    >
      <legend style={{ padding: 0, marginBottom: "var(--space-1)" }}>
        {m.settingsAddProjectLimitedAccounts()}
      </legend>
      {rows.map(({ account, label, off }) => {
        const key = choiceKey(account);
        return (
          <label
            key={key}
            style={{ display: "flex", gap: "var(--space-2)", alignItems: "baseline" }}
          >
            <input
              type="checkbox"
              disabled={Boolean(off)}
              checked={chosen.some((value) => choiceKey(value.account) === key)}
              onChange={(event) =>
                onChoose(
                  event.target.checked
                    ? [...chosen, { account, label }]
                    : chosen.filter((value) => choiceKey(value.account) !== key),
                )
              }
            />
            <span>
              {label}
              {off && (
                <span style={{ color: "var(--fg-3)", marginInlineStart: "var(--space-2)" }}>
                  {off}
                </span>
              )}
            </span>
          </label>
        );
      })}
    </fieldset>
  );
}
