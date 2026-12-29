import type { QuotaSnapshotView } from "@shared/quota";
import type { ComputerSignIns } from "@shared/signIns";
import type { OwnAccounts } from "../accounts/ownAccounts";
import type { CoreEventSink } from "../events";
import type { StepRunner } from "../freeze/passSteps";
import type { AppPaths } from "../paths";
import type { StandIns } from "../standIns";
import type { AppDatabase } from "../storage/db";
import type { SettingsStore } from "../storage/settingsStore";
import { withBudgetRows } from "./budgetRows";
import { startHomeQuota } from "./homeQuota";

type QuotaOptions = Parameters<typeof startHomeQuota>[0];

/**
 * The home's quota sensor with what hears each reading (docs/quota.md): the
 * placed-work scores, the caller and the windows. Antigravity's own readings
 * reach the same store, and `laidBudgets` lays the budget rows on a
 * computer's sign-ins.
 */
export function startHomeQuotaReadings({
  paths,
  standIns,
  db,
  placedWork,
  settings,
  own,
  auth,
  ticker,
  step,
  emit,
  onRefreshed,
  copies,
  computers,
}: {
  paths: Pick<AppPaths, "accountsDir">;
  standIns: StandIns;
  db: AppDatabase;
  placedWork: { observe: (computer: "home", snapshot: QuotaSnapshotView) => void };
  settings: SettingsStore;
  own: OwnAccounts;
  auth: QuotaOptions["auth"];
  ticker: { now: () => number };
  step: StepRunner;
  emit: CoreEventSink;
  /** After each new snapshot is scored, before the windows hear of it. */
  onRefreshed: () => void;
  copies: QuotaOptions["copies"];
  computers: QuotaOptions["computers"];
}) {
  const { vault, served, antigravity } = own;
  // The quota sensor, its catalog and the readings sessions push (docs/quota.md).
  const homeQuota = startHomeQuota({
    standIns,
    db,
    own,
    auth,
    broadcast: (snapshot) =>
      step("quota-snapshot", () => {
        placedWork.observe("home", snapshot);
        onRefreshed();
        emit("inf:quota", snapshot);
      }),
    allowanceReaderOffers: () => settings.allowanceReaderOffers(),
    step,
    copies,
    computers,
  });
  const quota = homeQuota.quota;
  const laidBudgets = (signIns: ComputerSignIns | null) =>
    withBudgetRows(signIns, homeQuota.budgetRowOf, (id) => vault.cutOff(id), ticker.now());
  antigravity.connect(vault, homeQuota.pushed, quota, homeQuota.noteCutOff, {
    served,
    accountsDir: paths.accountsDir,
  });
  const savedQuota = quota.latest();
  if (savedQuota) placedWork.observe("home", savedQuota);
  return { homeQuota, laidBudgets };
}
