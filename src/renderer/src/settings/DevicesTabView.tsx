import { anotherUserHere } from "@shared/deviceNames";
import {
  type DeviceView,
  deviceRunsWork,
  isPhone,
  ownNameOf,
  wordedDeviceLabel,
} from "@shared/devices";
import { type MoveLeave, moveCandidates, runFixedFor } from "@shared/firstMateRoles";
import { formatNumber } from "@shared/i18n/format";
import * as m from "@shared/i18n/messages.generated";
import type { RemoteKind } from "@shared/remoteAccess";
import { remoteAllowsLine } from "@shared/remoteAccessWords";
import { Fragment, useEffect, useRef, useState } from "react";
import { MacPrompt, MacQuestions } from "../devices/MacPrompt";
import { addOpen, RemoteAllowsNotice } from "./remoteAllows";
import "../accounts/connectChips.css";
import { useShellStore } from "../app/store";
import { RowMenu } from "../design";
import { thisDesktop } from "../design/core/desktop";
import { AdminStep } from "../devices/AdminStep";
import { useFirstMateName, useHereAs } from "../devices/useFirstMatePlace";
import { changesOff, isView } from "../devices/viewWords";
import { DeviceAbilities, type FirstMateSwitches, HOME_ABILITIES } from "./DeviceAbilities";
import { RenameQuestion, THIS_ROW } from "./DeviceRename";
import { AddressChange, CarryQuestion, DeviceRow, RemoveQuestion } from "./DeviceRow";
import {
  AddingRow,
  AddressQuestion,
  ConfirmQuestion,
  LeaveQuestion,
  PasswordQuestion,
} from "./DevicesAdd";
import {
  FirewallLine,
  homeFirewallOf,
  LinkPanelView,
  panelForAnotherComputer,
  usePanelReveal,
  WaysSection,
} from "./DevicesLinks";
import { DeviceTopology } from "./DeviceTopology";
import { DirectedLine } from "./DirectedLine";
import { readTailnets } from "./deviceTailnet";
import { HomeMoveQuestion, useHomeMove } from "./HomeMove";
import { ThisComputerAlone } from "./LocalTailscaleRow";
import { StandbyQuestion, useStandbyViews } from "./Standby";
import { KeepHomeQuestion } from "./TakeOverSection";
import { TakeoverAddresses } from "./TakeoverAddresses";
import { WorkHoursLine } from "./WorkHoursLine";
import "./devices.css";
import { AddedAddresses } from "./AddedAddresses";
import { BrowsersSection } from "./BrowsersSection";
import type { DevicesTabViewProps } from "./devicesState";
import { thisFacts, useOwnComputerNames } from "./ownComputerNames";
import { SECTION_GAP, SectionLabel, SettingError } from "./settingRows";
import { WhileItWorks } from "./WhileItWorks";

/**
 * Settings -> Devices as drawn from its props (design skill
 * components/devices/DevicesTab, docs/devices.md): this computer's row, the
 * map, the inspector with the question that holds it, and the add buttons.
 * `DevicesTab.tsx` reads the stores and answers that fill the props.
 */

const plusIcon = (
  <svg
    width="12"
    height="12"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.5"
    strokeLinecap="round"
    aria-hidden="true"
  >
    <path d="M12 5v14M5 12h14" />
  </svg>
);

export function canEditAddress(device: DeviceView): boolean {
  return Boolean(device.remoteLogin || device.heldOnLocalNetwork);
}

export function DevicesTabView(
  given: DevicesTabViewProps & {
    remoteOff?: boolean;
    /** The kinds the organization's list leaves open, when it limits them (docs/managed-policy.md). */
    remoteAllows?: readonly RemoteKind[];
    policyPending?: boolean;
    policyFailed?: boolean;
    selection?: string | null;
    onSelect?: (id: string | null) => void;
  },
) {
  // One the home follows the update of reads as one updating at a click here,
  // even when Devices opened mid-update (`computer-updating.md`).
  const followed = given.devices
    .filter((device) => device.updating && !given.updating.includes(device.id))
    .map((device) => device.id);
  const here = useHereAs();
  const firstMateName = useFirstMateName();
  const thisMac = useShellStore((s) => s.thisMac);
  const fromAView = isView(thisMac);
  const canMove = !fromAView || (thisMac.moveFromView === true && !changesOff(thisMac));
  const props: typeof given = {
    ...given,
    ...(followed.length > 0 ? { updating: [...given.updating, ...followed] } : {}),
    tailnets: readTailnets(
      given.tailscale,
      given.addresses?.addresses.some((entry) => entry.network === "private") ?? false,
      given.deviceTailscales,
    ),
    homePlace: firstMateName ?? m.placeThisComputer(),
  };
  const { addresses, busy, problem } = props;
  const devices = props.devices;
  const firewall = homeFirewallOf(addresses);
  const browserFirewall = addresses?.browserFirewall;
  // An open browser link at the door's port, whose panel then holds what may keep a browser out.
  const [browserLinkAtPort, setBrowserLinkAtPort] = useState(false);
  const homeMove = useHomeMove(devices, canMove);
  const reveal = usePanelReveal(props);
  const standbyViews = useStandbyViews();
  const standbys = new Map(standbyViews.standbys.map((view) => [view.deviceId, view]));
  const [standbyAsking, setStandbyAsking] = useState<string | null>(null);
  useEffect(() => {
    setStandbyAsking((id) => (devices.some((device) => device.id === id) ? id : null));
  }, [devices]);
  const [renaming, setRenaming] = useState<string | null>(null);
  useEffect(() => {
    setRenaming((id) =>
      id === THIS_ROW || devices.some((device) => device.id === id) ? id : null,
    );
  }, [devices]);
  const [ownNames, readOwnNames] = useOwnComputerNames(devices);
  const home = firstMateName ?? m.settingsDevicesThisComputerAlone();
  const localUsers = devices.filter((device) => deviceRunsWork(device.kind) && device.onThisMac);
  const peers = devices.filter((device) => !localUsers.includes(device));
  const changing = devices.find(
    (device) => device.id === props.changing && canEditAddress(device),
  )?.id;
  // A question can hold selection only while its inspector can still render it.
  const packageOwner = devices.find((device) => device.id === props.packageUpdate?.id)?.id;
  const cancelWorker = () => props.onCancelWorkerUpdate?.();
  const carryRow = props.carrying?.row;
  const question = [
    packageOwner,
    props.removing,
    carryRow,
    changing,
    canMove ? standbyAsking : null,
    canMove ? homeMove.asking : null,
    renaming,
  ].find((id) => id === THIS_ROW || devices.some((device) => device.id === id));
  const selected = devices.find((device) => device.id === (question ?? props.selection));
  const selectedPeer = selected && !localUsers.includes(selected) ? selected : null;
  const inspector = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLElement | null>(null);
  // The row whose ⋯ opened the question: a rename redraws that ⋯ under a new label.
  const triggerRow = useRef<string | null>(null);
  const select = (id: string | null) => {
    // Keep an open question and its side effects owned by the same inspector.
    if (
      (question || inspector.current?.querySelector('[data-secret-question="device"]')) &&
      id !== (selectedPeer?.id ?? null)
    )
      return;
    props.onSelect?.(id);
  };
  useEffect(() => {
    if (!question && trigger.current) {
      const source = trigger.current;
      const row = triggerRow.current;
      trigger.current = null;
      triggerRow.current = null;
      const replacement = source.isConnected
        ? source
        : (Array.from(inspector.current?.querySelectorAll<HTMLElement>("button") ?? []).find(
            (button) =>
              button.getAttribute("aria-label") === source.getAttribute("aria-label") &&
              button.textContent === source.textContent,
          ) ??
          (row
            ? inspector.current?.querySelector<HTMLElement>(
                `[data-device-row="${CSS.escape(row)}"] [aria-haspopup="menu"]`,
              )
            : undefined));
      replacement?.focus();
    }
  }, [question]);
  const ask =
    <T,>(open: (id: T | null) => void) =>
    (id: T | null) => {
      if (id && packageOwner) return;
      if (
        id &&
        document.activeElement instanceof HTMLElement &&
        inspector.current?.contains(document.activeElement)
      ) {
        trigger.current = document.activeElement;
        triggerRow.current =
          document.activeElement.closest("[data-device-row]")?.getAttribute("data-device-row") ??
          null;
      }
      open(id);
    };
  const moveTo = (deviceId: string, leave: MoveLeave) =>
    ask((id: string | null) => homeMove.ask(id, leave))(deviceId);
  const firstMateOf = (device: DeviceView): FirstMateSwitches | undefined => {
    // A work service whose work could not join the first mate beside it is on that same computer.
    if (!canMove || device.joinFailed) return undefined;
    const standby = standbys.get(device.id);
    const fixed = standby ? undefined : runFixedFor(device);
    return {
      run: { on: standby !== undefined, ...(fixed ? { fixed } : {}) },
      runs: false,
      standby,
      now: props.now,
      onRun: (on) => window.infinitary.devices.standby.name(device.id, on),
      onMove: moveTo,
      onReady: () => ask(setStandbyAsking)(device.id),
    };
  };
  // Its own name, never "This computer": each language's sentences take a name in place.
  const ownLabel = ownNames ? (ownNames.chosen ?? ownNames.name) : home;
  const ownWhile = (
    <WhileItWorks
      computerId={null}
      label={ownLabel}
      awake={ownNames?.awake}
      scheduler={ownNames?.scheduler}
      onChanged={readOwnNames}
    />
  );
  const ownRow =
    renaming === THIS_ROW && ownNames ? (
      <RenameQuestion
        row={THIS_ROW}
        ownName={ownNames.name}
        shown={ownNames.chosen ?? ownNames.name}
        onClose={(saved) => {
          if (saved) readOwnNames();
          setRenaming(null);
        }}
      />
    ) : (
      <div className="fm-devices-row" data-device-row={THIS_ROW}>
        <span className="fm-devices-dot" data-tone="ok" />
        <span className="fm-devices-text">
          <span className="fm-devices-name">{home}</span>
          <span className="fm-devices-detail">{thisFacts(fromAView, ownNames)}</span>
          <DirectedLine directions={props.directions} computerId={null} />
        </span>
        {ownNames && (
          <RowMenu
            className="fm-devices-more"
            label={
              firstMateName
                ? m.settingsDevicesRowActions({ device: firstMateName })
                : m.settingsDevicesRowActionsHere()
            }
            items={[
              {
                id: "rename",
                label: m.settingsDevicesRename(),
                onSelect: () => ask(setRenaming)(THIS_ROW),
              },
            ]}
          />
        )}
      </div>
    );
  if (given.remoteOff)
    return (
      <div data-devices="" ref={reveal.tab}>
        <SectionLabel>{m.settingsDevicesLabel()}</SectionLabel>
        {(!given.policyPending || given.policyFailed) && (
          <div className="fm-devices-say" data-devices-remote-policy="" role="status">
            {given.policyFailed ? m.settingsPolicyUnreadable() : remoteAllowsLine([])}
          </div>
        )}
        {problem && <SettingError error={here(problem)} surface="devices" />}
        {canMove && standbyViews.twoHomes && (
          <KeepHomeQuestion other={standbyViews.twoHomes} localOnly />
        )}
        <div className="fm-devices-box" data-devices-list="">
          {ownRow}
          {renaming !== THIS_ROW && ownWhile}
          {devices.map((device) => (
            <div className="fm-devices-row" data-device-row={device.id} key={device.id}>
              <span className="fm-devices-dot" />
              <span className="fm-devices-text">
                <span className="fm-devices-name">{wordedDeviceLabel(device)}</span>
              </span>
            </div>
          ))}
        </div>
        {homeMove.progress?.startHere &&
          devices
            .filter((device) => device.id === homeMove.progress?.deviceId)
            .map((device) => (
              <HomeMoveQuestion
                key={device.id}
                device={device}
                progress={homeMove.progress}
                onClose={() => homeMove.ask(null)}
              />
            ))}
      </div>
    );

  const homeFirstMate: FirstMateSwitches | undefined = !canMove
    ? undefined
    : {
        run: { on: true },
        runs: true,
        now: props.now,
        candidates: moveCandidates(devices),
        onMove: moveTo,
      };
  return (
    <div data-devices="" ref={reveal.tab}>
      <LinkPanelView {...props} />
      {problem && (
        <div style={{ marginBottom: 16 }}>
          <SettingError error={here(problem)} surface="devices" />
        </div>
      )}
      {canMove && standbyViews.twoHomes && <KeepHomeQuestion other={standbyViews.twoHomes} />}
      <SectionLabel>{m.settingsDevicesLabel()}</SectionLabel>
      {props.remoteAllows && <RemoteAllowsNotice allows={props.remoteAllows} />}
      <div className="fm-devices-say" data-devices-intro="">
        {here(devicesIntro(fromAView))}
      </div>
      <MacPrompt />
      <MacQuestions />
      <DeviceTopology
        home={home}
        peers={peers}
        selected={selectedPeer?.id ?? null}
        tailnets={props.tailnets ?? readTailnets(null, false, undefined)}
        progressFor={(device) => {
          const adding = props.adding.find((each) => each.deviceId === device.id);
          const download = (adding?.copy ?? props.updateCopy?.[device.id])?.download;
          if (download?.total && download.total > 0)
            return m.settingsDevicesMapDownloading({
              percent: formatNumber(Math.min(1, download.received / download.total), {
                style: "percent",
              }),
            });
          if (device.restarting) return m.settingsDevicesMapRestarting();
          if (props.updating.includes(device.id)) return m.settingsDevicesMapUpdating();
          if (
            adding ||
            props.moving.some((each) => each.deviceId === device.id) ||
            device.workSetup?.state === "starting"
          )
            return m.settingsDevicesSettingUp();
          return null;
        }}
        onSelect={select}
      />
      <div className="fm-devices-box" data-devices-list="" style={{ marginBottom: SECTION_GAP }}>
        {/* biome-ignore lint/a11y/noStaticElementInteractions: Escape bubbles from the inspector controls. */}
        <div
          ref={inspector}
          data-device-inspector=""
          onKeyDown={(event) => {
            if (event.key !== "Escape" || (question === homeMove.asking && homeMove.progress))
              return;
            // A row's ⋯ menu owns its own Escape: it closes the menu, never the question beside it.
            const from = event.target as HTMLElement;
            if (from.closest('[role="menu"]') || from.getAttribute("aria-expanded") === "true")
              return;
            const approval = inspector.current?.querySelector<HTMLButtonElement>(
              '[data-secret-question="device"] button',
            );
            if (question === packageOwner && packageOwner) {
              if (!props.workerAskingAddress && !props.workerConfirming && !props.workerPasswording)
                return;
              event.stopPropagation();
              props.onCancelWorkerUpdate?.();
              return;
            }
            if (!question && !approval) return;
            event.stopPropagation();
            if (approval) {
              approval.click();
              return;
            }
            if (question === props.removing) props.onAskRemove(null);
            else if (question === carryRow) props.onAskCarry?.(null);
            else if (question === changing) props.onAskChangeAddress(null);
            else if (question === standbyAsking) setStandbyAsking(null);
            else if (question === renaming) setRenaming(null);
            else homeMove.ask(null);
          }}
        >
          {!selectedPeer && (
            <>
              {ownRow}
              {renaming !== THIS_ROW && (
                <DeviceAbilities abilities={HOME_ABILITIES} firstMate={homeFirstMate} />
              )}
              {renaming !== THIS_ROW && (
                <WorkHoursLine
                  computerId={null}
                  device={ownLabel}
                  hours={ownNames?.workHours}
                  onSaved={readOwnNames}
                />
              )}
              {renaming !== THIS_ROW && ownWhile}
              <AdminStep source={{ kind: "linger" }} />
              <WaysSection {...props} />
              <FirewallLine
                firewall={panelForAnotherComputer(props.panel) ? undefined : firewall}
                browsers={browserLinkAtPort ? undefined : browserFirewall}
                under="address"
              />
              <AddedAddresses addresses={addresses} />
              {localUsers.length > 0 && (
                <div className="fm-devices-local-users">{m.settingsDevicesLocalUsers()}</div>
              )}
              {props.thisComputerAlone && <ThisComputerAlone home={home} />}
            </>
          )}
          {(selectedPeer ? [selectedPeer] : localUsers).map((device) => (
            <Fragment key={device.id}>
              {props.removing === device.id ? (
                <RemoveQuestion device={device} {...props} />
              ) : props.carrying && carryRow === device.id ? (
                <CarryQuestion {...props} ask={props.carrying} />
              ) : changing === device.id ? (
                <AddressChange device={device} {...props} />
              ) : renaming === device.id ? (
                <RenameQuestion
                  row={device.id}
                  ownName={wordedDeviceLabel({
                    ...device,
                    name: ownNameOf(device),
                    ownName: undefined,
                  })}
                  shown={wordedDeviceLabel(device)}
                  onClose={() => setRenaming(null)}
                />
              ) : (
                <>
                  <DeviceRow
                    {...props}
                    device={device}
                    busy={packageOwner ? "link" : props.busy}
                    onAskRemove={ask(props.onAskRemove)}
                    onAskCarry={props.onAskCarry ? ask(props.onAskCarry) : undefined}
                    onAskChangeAddress={ask(props.onAskChangeAddress)}
                    standby={standbys.get(device.id)}
                    firstMate={firstMateOf(device)}
                    onAskRename={ownNames ? ask(setRenaming) : undefined}
                    askAbility={
                      props.abilityAsk?.deviceId === device.id
                        ? props.abilityAsk.ability
                        : undefined
                    }
                    onAbilityAsked={props.onAbilityAsked}
                  />
                  {props.packageUpdate?.id === device.id &&
                    (props.workerAskingAddress ||
                      props.workerConfirming ||
                      props.workerPasswording) && (
                      <div className="fm-devices-worker-update" data-worker-update={device.id}>
                        {props.workerAskingAddress && (
                          <AddressQuestion
                            {...props}
                            addressDraft={props.workerAddressDraft ?? ""}
                            portDraft={props.workerPortDraft ?? ""}
                            addressRefusal={props.workerAddressRefusal ?? null}
                            onAddressDraft={props.onWorkerAddressDraft ?? (() => undefined)}
                            onPortDraft={props.onWorkerPortDraft ?? (() => undefined)}
                            onCancelAddress={cancelWorker}
                          />
                        )}
                        {props.workerConfirming && (
                          <ConfirmQuestion
                            {...props}
                            question={props.workerConfirming}
                            onCancelConfirm={cancelWorker}
                          />
                        )}
                        {props.workerPasswording && (
                          <PasswordQuestion
                            {...props}
                            question={props.workerPasswording}
                            onCancelPassword={cancelWorker}
                          />
                        )}
                      </div>
                    )}
                  {canMove && standbyAsking === device.id && (
                    <StandbyQuestion
                      device={device}
                      view={standbys.get(device.id)}
                      onClose={() => setStandbyAsking(null)}
                    />
                  )}
                  {canMove && homeMove.asking === device.id && (
                    <HomeMoveQuestion
                      device={device}
                      leave={homeMove.leave}
                      progress={homeMove.progress}
                      onClose={() => homeMove.ask(null)}
                    />
                  )}
                </>
              )}
              {selectedPeer && !fromAView && standbys.has(device.id) && (
                <TakeoverAddresses key={device.id} deviceId={device.id} observed={standbyViews} />
              )}
            </Fragment>
          ))}
        </div>
        {peers
          .filter(
            (device) =>
              device.id !== selectedPeer?.id &&
              (props.adding.some((mac) => mac.deviceId === device.id) ||
                props.updating.includes(device.id) ||
                props.moving.some((mac) => mac.deviceId === device.id) ||
                device.removal === "bringing-work" ||
                device.removal === "cleaning-up"),
          )
          .map((device) => (
            <button
              type="button"
              className="fm-device-progress-link"
              key={device.id}
              onClick={() => select(device.id)}
            >
              {wordedDeviceLabel(device)} · {m.settingsDevicesShowProgress()}
            </button>
          ))}
        {props.adding
          .filter((mac) => !props.devices.some((device) => device.id === mac.deviceId))
          .map((mac) => (
            <AddingRow key={mac.address} mac={mac} />
          ))}
        <div className="fm-devices-foot">
          <span className="fm-devices-foot-label">{m.settingsDevicesAdd()}</span>
          {addOpen(props.remoteAllows, "mac") && (
            <button
              type="button"
              className="fm-connect-chip"
              data-device-add="mac"
              aria-expanded={props.askingAddress && !props.packageUpdate}
              disabled={busy === "link" || !!packageOwner}
              onClick={props.onAddMac}
            >
              {plusIcon}
              <span>{m.settingsDevicesAddComputer()}</span>
            </button>
          )}
          {addOpen(props.remoteAllows, "phone") && (
            <button
              type="button"
              className="fm-connect-chip"
              data-device-add="phone"
              disabled={busy === "link" || !!packageOwner}
              onClick={() => reveal.onPhoneStep(props.devices.some(isPhone) ? "join" : "app")}
            >
              {plusIcon}
              <span>{m.settingsDevicesAddPhone()}</span>
            </button>
          )}
          {addOpen(props.remoteAllows, "user") && (
            <button
              type="button"
              className="fm-connect-chip"
              data-device-add="user"
              disabled={busy === "link" || !!packageOwner}
              onClick={() => reveal.onMake("user-command")}
            >
              {plusIcon}
              <span>{m.settingsDevicesAddUser()}</span>
            </button>
          )}
        </div>
        {props.askingAddress && !props.packageUpdate && (
          <AddressQuestion {...props} onMake={reveal.onMake} />
        )}
        {props.confirming && <ConfirmQuestion question={props.confirming} {...props} />}
        {props.passwording && <PasswordQuestion question={props.passwording} {...props} />}
        {props.leaving && <LeaveQuestion question={props.leaving} {...props} />}
      </div>
      <BrowsersSection
        fromAView={fromAView}
        firewall={browserFirewall}
        onLinkAtPort={setBrowserLinkAtPort}
      />
    </div>
  );
}

/**
 * What Your devices says first. On a computer that controls the first mate,
 * "here" would name the wrong computer, so it names that one instead.
 */
function devicesIntro(fromAView: boolean): string {
  // A computer that controls the first mate does not know that computer's
  // system, so it says the sentence that holds on each.
  const reads = fromAView
    ? m.settingsDevicesUserReadsThere()
    : anotherUserHere(thisDesktop().mac ? "darwin" : thisDesktop().windows ? "win32" : "linux")
        .readsHere;
  return fromAView ? m.settingsDevicesIntroThere({ reads }) : m.settingsDevicesIntroHere({ reads });
}
