import { AUTOMATION_SEVERAL_TIMES } from "@core/connection/automationCompatibility";
import { contractChange, listsChange } from "@core/connection/contractChanges";
import type { HomeLinkState } from "@core/devices/homeLink";
import { hasSince16 } from "@shared/contractFeatures";
import { HOME } from "@shared/deviceNames";
import * as m from "@shared/i18n/messages.generated";
import type { CoreInvokeChannel } from "@shared/ipc";
import { noteWordsUnheard } from "./cardPressInput";
import { crewmateFilesUnheard, crewmateLineTooLong } from "./crewmateTabFiles";

/** A project's name and tags changed from here (`paired-project-edits.md`). */
const PAIRED_PROJECT_EDITS = contractChange("paired-project-edits");
/** A home that keeps a custom connection's allowance reader (`custom-allowance-reader.md`). */
const CUSTOM_ALLOWANCE_READER = contractChange("custom-allowance-reader");
/** A home that carries a work computer's sign-in with another account there (`computer-sign-in-another.md`). */
const COMPUTER_SIGN_IN_ANOTHER = contractChange("computer-sign-in-another");
/** An address the captain typed in a task's browser (`browser-typed-address.md`). */
const TYPED_ADDRESS = contractChange("browser-typed-address");
/** What a computer can do, chosen as it is added (`device-add-abilities.md`). */
const ADD_ABILITIES = contractChange("device-add-abilities");
/** The captain's Open over http in a task's browser (`browser-open-over-http.md`). */
const OVER_HTTP = contractChange("browser-open-over-http");
/** Check for new models on an account row (`model-check.md`). */
const MODEL_CHECK = contractChange("model-check");
/** A check naming a computer that runs work (`model-check-on-computers.md`). */
const MODEL_CHECK_ON_COMPUTERS = contractChange("model-check-on-computers");

/** Whether an add asks for what its form chose, which only a home with the change reads. */
function formChoseAbilities(channel: string, rawArgs: readonly unknown[]): boolean {
  const options = rawArgs[channel === "inf:devices:invite" ? 0 : 1];
  return typeof options === "object" && options !== null && "abilities" in options;
}

/** Whether a preview or save sends a schedule with further times of day. */
function timesSent(channel: string, args: readonly unknown[]): boolean {
  const first = args[0] as { alsoAt?: unknown; spec?: { alsoAt?: unknown } } | undefined;
  if (channel === "inf:automation:preview") return first?.alsoAt !== undefined;
  if (channel === "inf:automation:save") return first?.spec?.alsoAt !== undefined;
  return false;
}

/**
 * A request the first mate there is too old to read as this window means it,
 * refused here before it is sent (docs/view.md): thrown in words that say what
 * to update, or the refusal its own answer carries. Undefined when it may go.
 */
export function refusedForOlderHome(
  channel: CoreInvokeChannel,
  rawArgs: unknown[],
  home: Pick<HomeLinkState, "homeVersion" | "homeChanges">,
  homeName: () => string,
): { ok: false; text: string } | undefined {
  const { homeVersion, homeChanges } = home;
  // An older home strips unknown command settings, potentially preserving an old key.
  const commandInput =
    channel === "inf:accounts:custom:connect"
      ? rawArgs[0]
      : channel === "inf:devices:custom:connect"
        ? rawArgs[1]
        : undefined;
  if (
    commandInput &&
    typeof commandInput === "object" &&
    "tokenCommand" in commandInput &&
    !hasSince16(homeVersion, homeChanges, "custom-token-command")
  )
    throw new Error(`Update Infinitary on ${HOME.the} before saving a token command.`);
  if (
    commandInput &&
    typeof commandInput === "object" &&
    "allowanceReader" in commandInput &&
    !listsChange(homeChanges, CUSTOM_ALLOWANCE_READER)
  )
    throw new Error(`Update Infinitary on ${HOME.the} before saving an allowance reader.`);
  if (
    (channel === "inf:projects:rename" || channel === "inf:projects:tags") &&
    !listsChange(homeChanges, PAIRED_PROJECT_EDITS)
  )
    throw new Error(
      `Update Infinitary on ${HOME.the} before changing a project's name or tags here.`,
    );
  // An older home reads a schedule strictly, and would refuse further times in its own words.
  if (timesSent(channel, rawArgs) && !listsChange(homeChanges, AUTOMATION_SEVERAL_TIMES))
    throw new Error(m.settingsAutomationUpdateHomeForTimes());
  // An older home's request schema has no typed address, and would refuse it as malformed.
  if (
    channel === "inf:browser:input" &&
    (rawArgs[1] as { kind?: unknown } | undefined)?.kind === "open" &&
    !listsChange(homeChanges, TYPED_ADDRESS)
  )
    return {
      ok: false,
      text: m.viewBrowserAddressUpdateThere({ mac: homeName() }),
    };
  if (
    channel === "inf:browser:input" &&
    (rawArgs[1] as { kind?: unknown } | undefined)?.kind === "http" &&
    !listsChange(homeChanges, OVER_HTTP)
  )
    return {
      ok: false,
      text: m.viewBrowserHttpUpdateThere({ mac: homeName() }),
    };
  // An older home reads an add strictly, and would refuse what its form chose unnamed.
  if (
    (channel === "inf:devices:invite" || channel === "inf:devices:add") &&
    formChoseAbilities(channel, rawArgs) &&
    !listsChange(homeChanges, ADD_ABILITIES)
  )
    throw new Error(m.viewDevicesAddAbilitiesUpdateThere({ mac: homeName() }));
  // An older home has no such request, and would refuse it unnamed.
  if (channel === "inf:models:check" && !listsChange(homeChanges, MODEL_CHECK))
    throw new Error(m.viewModelCheckUpdateThere({ mac: homeName() }));
  // An older home reads the check strictly, and would refuse its computer unnamed.
  if (
    channel === "inf:models:check" &&
    typeof rawArgs[1] === "string" &&
    !listsChange(homeChanges, MODEL_CHECK_ON_COMPUTERS)
  )
    throw new Error(m.viewModelCheckUpdateThere({ mac: homeName() }));
  // An older home drops `another` for a work computer's account, which would use the sign-in already there.
  if (
    channel === "inf:accounts:sign-in" &&
    (rawArgs[1] as { another?: unknown; deviceId?: unknown } | undefined)?.another === true &&
    typeof (rawArgs[1] as { deviceId?: unknown }).deviceId === "string" &&
    !listsChange(homeChanges, COMPUTER_SIGN_IN_ANOTHER)
  )
    throw new Error(m.viewSignInAnotherUpdateThere({ mac: homeName() }));
  if (noteWordsUnheard(channel, rawArgs, homeChanges))
    throw new Error(
      `Update Infinitary on ${HOME.the} before words go with this button. Send them with Chat first.`,
    );
  if (crewmateFilesUnheard(channel, rawArgs, homeChanges))
    throw new Error(
      `Update Infinitary on ${HOME.the} before pictures or files go from the Crewmate tab.`,
    );
  if (crewmateLineTooLong(channel, rawArgs, homeChanges))
    throw new Error(
      `This message is too large to send to ${HOME.the}. Send fewer or smaller pictures or files.`,
    );
  return undefined;
}
