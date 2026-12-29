import { saidLine } from "@shared/i18n/said";
import { AutoSavedResets, type SavedResetModels } from "../codex/autoSavedResets";
import {
  lateSavedResetCalls,
  SavedResets,
  savedResetReach,
  takesSavedReset,
} from "../codex/savedResets";
import type { ComputerPort } from "../computers/computers";
import type { CoreServices } from "../coreServices";
import type { DeviceSignIns } from "../devices/deviceSignIns";
import type { EventSeam } from "../eventSeam";
import { creditsOfferCardId } from "../orchestrator/hostCards";
import type { OfferAnswers } from "../orchestrator/offerAnswers";
import type { AccountVault } from "../pi/accountVault";
import { CreditsCards, type CreditsCardsOptions } from "./creditsCards";
import type { HomeQuota } from "./homeQuota";
import type { QuotaService } from "./quotaService";

/**
 * The home's run-out cards and saved-reset use (docs/quota.md, "Keep going
 * on credits" and "Use saved resets"): what a spent allowance, a new reading
 * and a computer's sign-ins set off. The caller wires the returned hooks
 * where the quota, routing and devices that call them are built.
 */
export function startHomeCredits(options: {
  homeQuota: Pick<HomeQuota, "noteCredits">;
  vault: AccountVault;
  quota: Pick<QuotaService, "latest" | "refresh">;
  deviceSignIns: DeviceSignIns;
  computerPort: Pick<ComputerPort, "at">;
  cards: CreditsCardsOptions["cards"];
  models: SavedResetModels;
  version: string;
  broadcastEvent: EventSeam["broadcastEvent"];
  offerAnswers?: Pick<OfferAnswers, "isDeclined" | "clear">;
}) {
  const {
    homeQuota,
    vault,
    quota,
    deviceSignIns,
    computerPort,
    cards,
    models,
    version,
    offerAnswers,
  } = options;
  const { broadcastEvent } = options;
  const creditsCards = new CreditsCards({
    at: (deviceId) => computerPort.at(deviceId),
    onHere: (accountId) => vault.keepsGoingOnCredits(accountId),
    latest: () => quota.latest(),
    noteHere: (snapshot) => homeQuota.noteCredits(snapshot),
    computers: deviceSignIns,
    offersAutoResets: (accountId, deviceId) => {
      if (!deviceId) {
        const account = vault.get(accountId);
        return (
          Boolean(account && takesSavedReset(account.providerId)) &&
          !vault.usesSavedResets(accountId)
        );
      }
      const account = deviceSignIns
        .lastSaid(deviceId)
        ?.accounts.find((entry) => entry.id === accountId);
      return (
        deviceSignIns.takesAutoSavedResets(deviceId) &&
        Boolean(account && takesSavedReset(account.providerId)) &&
        account?.useSavedResets !== true
      );
    },
    cards,
    note: (text) => broadcastEvent({ type: "firstmate_note", text }),
    offerAnswers,
    now: Date.now,
  });
  const setKeepGoingOnCredits: CoreServices["setKeepGoingOnCredits"] = (accountId, on, deviceId) =>
    creditsCards.setKeepGoing(accountId, on, deviceId);
  const savedResets = new SavedResets({
    vault,
    reach: savedResetReach(vault, version),
    computers: {
      redeemSavedReset: (deviceId, accountId, signIn) =>
        deviceSignIns.redeemSavedReset(deviceId, accountId, signIn),
      accountOf: (deviceId, accountId) =>
        deviceSignIns.lastSaid(deviceId)?.accounts.find((account) => account.id === accountId),
      setUseSavedResets: (deviceId, accountId, on, signIn) =>
        deviceSignIns.setUseSavedResets(deviceId, accountId, on, signIn),
    },
    note: (fact) => broadcastEvent({ type: "firstmate_note", ...saidLine(fact) }),
    recheck: () => void quota.refresh("demand"),
    used: (accountId, deviceId) =>
      cards.withdrawHostCard(creditsOfferCardId(accountId, deviceId), "saved-reset-used"),
  });
  const autoSavedResets = new AutoSavedResets({
    models,
    switchOn: (accountId, deviceId) =>
      deviceId
        ? deviceSignIns
            .lastSaid(deviceId)
            ?.accounts.some((account) => account.id === accountId && account.useSavedResets) ===
          true
        : vault.usesSavedResets(accountId),
    latest: (deviceId) =>
      deviceId ? (deviceSignIns.lastSaid(deviceId)?.quota ?? undefined) : quota.latest(),
    canUse: (deviceId) =>
      deviceSignIns.canUseSavedReset(deviceId) && deviceSignIns.takesAutoSavedResets(deviceId),
    use: (accountId, deviceId) =>
      savedResets.use(accountId, { ...(deviceId ? { deviceId } : {}), auto: true }),
    note: (text) => broadcastEvent({ type: "firstmate_note", text }),
    now: Date.now,
  });
  const onSpentAt = (piProviders: string[], deviceId?: string) => {
    creditsCards.spentAt(piProviders, deviceId);
    // i18n-exempt: a fact served to the decision model, not shown to a person
    void autoSavedResets.spentAt(piProviders, "crew task", deviceId);
  };
  const onCreditsAt = (piProviders: string[], deviceId?: string) =>
    // i18n-exempt: a fact served to the decision model, not shown to a person
    void autoSavedResets.spentAt(piProviders, "crew task", deviceId);
  const savedResetsSpent = (accountId: string) => void autoSavedResets.spentHere(accountId);
  const onDeviceCredits = (deviceId: string) => {
    creditsCards.readThere(deviceId);
    autoSavedResets.read(deviceId);
  };
  return {
    creditsCards,
    savedResets,
    autoSavedResets,
    setKeepGoingOnCredits,
    onSpentAt,
    onCreditsAt,
    savedResetsSpent,
    onDeviceCredits,
  };
}

/**
 * `startHomeCredits`' calls for the quota, routing and devices built before
 * it: until `attach`, a spent allowance or a reading sets nothing off and a
 * saved-reset use is refused as still starting.
 */
export function lateHomeCredits() {
  let started: ReturnType<typeof startHomeCredits> | undefined;
  const setKeepGoingOnCredits: CoreServices["setKeepGoingOnCredits"] = async (...args) =>
    started?.setKeepGoingOnCredits(...args);
  return {
    onSpentAt: (piProviders: string[], deviceId?: string): void =>
      started?.onSpentAt(piProviders, deviceId),
    onCreditsAt: (piProviders: string[], deviceId?: string): void =>
      started?.onCreditsAt(piProviders, deviceId),
    savedResetsSpent: (accountId: string): void => started?.savedResetsSpent(accountId),
    onDeviceCredits: (deviceId: string): void => started?.onDeviceCredits(deviceId),
    setKeepGoingOnCredits,
    ...lateSavedResetCalls(() => started?.savedResets),
    attach: (credits: ReturnType<typeof startHomeCredits>): void => {
      started = credits;
    },
  };
}
