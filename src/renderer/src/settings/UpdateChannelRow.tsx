import * as m from "@shared/i18n/messages.generated";
import type { UpdateChannel } from "@shared/update";
import { UPDATE_CHANNEL_NAMES, UPDATE_WORDS, updateWorded } from "@shared/updateWords";
import { useEffect } from "react";
import { followPolicyChanges } from "../app/followPolicy";
import { chooseHomeChannel, useHomeUpdateState } from "../app/homeUpdateState";
import {
  channelLocked,
  chooseUpdateChannel,
  refreshUpdateStatus,
  useUpdateState,
} from "../app/updateState";
import { GroupedPills } from "../design";
import type { ViewMac } from "../devices/viewWords";
import { homeChannel, homeChannelName, homeUpdateUnderWay } from "./homeUpdateWords";
import { PolicyLockedValue, PolicySourcesLine } from "./policyLock";
import { SETTINGS_QUIET_TEXT, SettingRow } from "./settingRows";

/**
 * INF-640: one installed app remembers Stable or Alpha, beside Version.
 * What the last check found, and every install or restart problem, is the
 * Version row's update line (UpdateCheck.tsx); this row shows only its own
 * problem, a failed channel change.
 */
const LOCK_DETAIL = {
  display: "block",
  marginTop: 4,
  fontSize: "var(--text-sm)",
  color: SETTINGS_QUIET_TEXT,
  overflowWrap: "anywhere",
} as const;

/**
 * Whether other computers follow this computer's version now, from the
 * reading the Version row above keeps: the row then says every computer
 * follows it.
 */
const useFollowedHere = (): boolean =>
  useHomeUpdateState((state) => (state.update?.followers?.length ?? 0) > 0);

export function UpdateChannelRow() {
  const state = useUpdateState();
  const followedHere = useFollowedHere();
  const { status, channelProblem } = state;
  // A policy that locks or lets go of the channel shows here at once.
  useEffect(() => followPolicyChanges(() => void refreshUpdateStatus()), []);
  const lock = status?.channelLock;
  // A channel the organization locks shows on every kind of copy, a
  // Homebrew or Linux one too, with what that copy follows.
  if (status && lock)
    return (
      <SettingRow
        id="update-channel"
        title={UPDATE_WORDS.channel}
        description={
          status.channel === "stable"
            ? m.settingsPolicyUpdateChannelStable()
            : m.settingsPolicyUpdateChannelAlpha()
        }
        detail={
          <>
            <PolicySourcesLine policyKey="updateChannel" sources={lock.sources} />
            {lock.cask ? (
              <span style={LOCK_DETAIL}>{m.settingsUpdateChannelCask({ cask: lock.cask })}</span>
            ) : null}
            {!status.channelChoice && status.upgradeCommand ? (
              <span style={LOCK_DETAIL}>
                {m.settingsUpdateChannelCommand()}{" "}
                <code style={{ fontFamily: "var(--font-mono)", overflowWrap: "anywhere" }}>
                  {status.upgradeCommand}
                </code>
              </span>
            ) : null}
          </>
        }
        control={<PolicyLockedValue>{UPDATE_CHANNEL_NAMES[status.channel]}</PolicyLockedValue>}
      />
    );
  if (!status?.channelChoice) return null;
  return (
    <SettingRow
      id="update-channel"
      title={UPDATE_WORDS.channel}
      description={
        followedHere
          ? `${m.settingsUpdateChannelAbout()} ${m.settingsUpdateChannelFollowsHere()}`
          : m.settingsUpdateChannelAbout()
      }
      error={channelProblem && updateWorded(channelProblem)}
      control={
        <GroupedPills<UpdateChannel>
          name={UPDATE_WORDS.channel}
          htmlName="update-channel"
          value={status.channel}
          disabled={channelLocked(state)}
          options={[
            { value: "stable", label: UPDATE_CHANNEL_NAMES.stable },
            { value: "alpha", label: UPDATE_CHANNEL_NAMES.alpha },
          ]}
          onChange={(next) => {
            void chooseUpdateChannel(next);
          }}
        />
      }
    />
  );
}

/**
 * The Update channel row on a computer that controls another (INF-14651's
 * plan): every computer runs the first mate's computer's version, so the
 * row shows and changes that computer's channel. Where that computer's copy
 * offers no choice from afar, or is out of reach, the row shows its channel
 * and changes nothing.
 */
export function HomeChannelRow({ mac, changes }: { mac: ViewMac; changes: boolean }) {
  const update = useHomeUpdateState((state) => state.update);
  const busy = useHomeUpdateState((state) => state.channelBusy);
  const problem = useHomeUpdateState((state) => state.channelProblem);
  if (!update) return null;
  const name = mac.name;
  const known = homeChannel(update.channel);
  const description = `${m.settingsUpdateChannelFollowsHome({ name })} ${m.settingsUpdateChannelAbout()}`;
  if (!changes || update.channelChoice !== true || known === null)
    return (
      <SettingRow
        id="update-channel"
        title={UPDATE_WORDS.channel}
        description={description}
        detail={<span style={LOCK_DETAIL}>{m.settingsUpdateChannelSetThere({ name })}</span>}
        control={<PolicyLockedValue>{homeChannelName(update.channel)}</PolicyLockedValue>}
      />
    );
  return (
    <SettingRow
      id="update-channel"
      title={UPDATE_WORDS.channel}
      description={description}
      error={problem}
      control={
        <GroupedPills<UpdateChannel>
          name={UPDATE_WORDS.channel}
          htmlName="update-channel"
          value={known}
          disabled={busy || mac.contact !== "in-reach" || homeUpdateUnderWay(update)}
          options={[
            { value: "stable", label: UPDATE_CHANNEL_NAMES.stable },
            { value: "alpha", label: UPDATE_CHANNEL_NAMES.alpha },
          ]}
          onChange={(next) => {
            void chooseHomeChannel(next);
          }}
        />
      }
    />
  );
}
