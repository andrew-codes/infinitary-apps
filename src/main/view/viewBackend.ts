import type { BrowserViewer } from "@core/browser/browserViews";
import { previewArgsFor } from "@core/connection/automationCompatibility";
import { HOME_ADDED_ADDRESSES } from "@core/connection/cardCompatibility";
import { contractChange, listsChange } from "@core/connection/contractChanges";
import {
  BROWSER_FROM_ANY_VIEW,
  DEVICES_FROM_A_VIEW,
  EVERY_VIEW_ASKS,
} from "@core/connection/viewHello";
import { computerName } from "@core/devices/computerName";
import { dialHome } from "@core/devices/dial";
import { HomeLink, type HomeLinkOptions, type HomeLinkState } from "@core/devices/homeLink";
import type { Joined, JoinedHome } from "@core/devices/joinedHome";
import { answerReachAsk, pinnedReach, pinnedReachThrough } from "@core/homeMove/reach";
import type { HostNotifications, HostSecretsRecovery } from "@core/host";
import { hostPlatform } from "@core/platform";
import type { FreshAuthentication } from "@core/secrets/approvals";
import { SIGN_IN_RETURN } from "@core/signInReturns";
import {
  followPrivateNetwork,
  holdsPrivateNetwork,
  tailscaleReport,
} from "@core/tailscale/privateNetwork";
import { AppFollowsHome } from "@core/update/appFollowsHome";
import type { UpdateChecker } from "@core/update/updateChecker";
import {
  APP_FOLLOW_HOME_FIRST,
  APP_FOLLOWS_HOME,
  APP_UPDATE_LIVE,
  appUpdateAskSchema,
} from "@shared/appFollow";
import {
  type FoldedInto16,
  hasSince16,
  homeAnswersUpdate,
  homeHearsWhileReading,
  sideToUpdate,
} from "@shared/contractFeatures";
import { HOME } from "@shared/deviceNames";
import { type DeviceFold, splitDialAddress, type ThisMac } from "@shared/devices";
import { replayedPointing } from "@shared/events";
import { homeTakes } from "@shared/homeTakes";
import { HOME_UPDATE_STATUS, homeUpdateSchema } from "@shared/homeUpdate";
import * as m from "@shared/i18n/messages.generated";
import {
  type CoreInvokeChannel,
  type InvokeResponse,
  isViewInvokeChannel,
  PROTOCOL_VERSION,
  type PushChannel,
  parseInvokeRequest,
} from "@shared/ipc";
import { namedCards } from "@shared/namedCards";
import { personalSnapshotSchema } from "@shared/personal/manifest";
import { recoveryOperation } from "@shared/recoveryWindow";
import type { SecretBringInput } from "@shared/secretBring";
import {
  SECRET_COPY_WORDS,
  type SecretsView,
  secretActionSchema,
  secretEntryInputSchema,
} from "@shared/secrets";
import { HOME_GOODBYE_LIVE } from "@shared/standby";
import type { TailscaleStatus } from "@shared/tailscale";
import { VIEW_PUSHES } from "@shared/viewPushes";
import {
  answerKeyReminders,
  answerLocalTailscale,
  answerWindowAsk,
  asksLocalTailscale,
  isLocalTailscaleWindowChannel,
  type WindowKeyReminders,
} from "@shared/windowAnswer";
import {
  isWindowDictation,
  WINDOW_ASK_LIVE,
  WINDOW_ASK_WORDS,
  WINDOW_ONLY_CHANNELS,
  type WindowDictationChannel,
} from "@shared/windowAsks";
import {
  type DeviceWorkSetup,
  deviceWorkSetupSchema,
  WORK_SETUP_LIVE,
  type WorkSetupReport,
  workSetupAskSchema,
} from "@shared/workSetup";
import type { MacApproverHost } from "../../core/secrets/approverKey";
import type { SecretClipboard } from "../../core/secrets/clipboard";
import { CallsOverLink } from "../callsHere";
import { BrowserPicks } from "./browserPicks";
import { BrowserWatches, isBrowserWatchChannel } from "./browserWatches";
import { skippedAnswersFor } from "./cardAnswerSkipped";
import { pressInputFor } from "./cardPressInput";
import { crewTranscriptArgsFor } from "./crewTranscriptHeld";
import { HeardCards } from "./heardCards";
import { HomePages } from "./homePages";
import { HomePictures } from "./homePictures";
import { signInRequestForHome } from "./legacySignInChannels";
import { MacApprover } from "./macApprover";
import { namedHere, namedHereError } from "./namedHere";
import { refusedForOlderHome } from "./olderHomeRefusal";
import { answerOwnApp, OWN_APP } from "./ownApp";
import { PairedClipboard } from "./pairedClipboard";
import { PairedRecovery } from "./pairedRecovery";
import { panelReadArgsFor } from "./panelReadNames";
import { projectsListedFrom } from "./projectsListed";
import { taskUseReadArgsFor } from "./taskUseReadings";
import { FollowedLook, ViewLook } from "./viewLook";
import type { ViewNetworkOptions } from "./viewNetworkOptions";
import { ViewNotices } from "./viewNotices";
import { type TakeOverOutcome, ViewTakeOver, viewTakeOverWords } from "./viewTakeOver";
import { ViewWorkHere } from "./viewWorkHere";
import { OWN_LOOK, settingsNowWithLook } from "./windowLook";

const COMMUNITY_FIND = contractChange("community-find");
const COMMUNITY_TABS = contractChange("community-tabs");
const MOVE_FROM_A_VIEW = contractChange("move-from-a-view");
/** Settings -> Secrets from a view (`secrets-from-a-view.md`). */
const SECRETS_FROM_A_VIEW = contractChange("secrets-from-a-view");
const SIGNED_SECRET_UPKEEP = contractChange("signed-secret-upkeep");
const PAIRED_SECRET_COPY = contractChange("paired-secret-copy");
const SIGNED_SECRET_SETTINGS = contractChange("signed-secret-settings");
const SIGNED_SECRET_REMOVALS = contractChange("signed-secret-removals");
const SECRET_APPROVER_FROM_CONTROLLER = contractChange("secret-approver-from-controller");
/** Settings -> Secrets' requests, which a first mate there answers from here only with `secrets-from-a-view`. */
const SECRETS_PAGE: ReadonlySet<CoreInvokeChannel> = new Set<CoreInvokeChannel>([
  "inf:secrets:shown",
  "inf:secrets:view",
  "inf:secrets:entry",
  "inf:secrets:action",
  "inf:secrets:history",
]);

/**
 * The app as a view of another Mac (docs/view.md): the main process's
 * stand-in for the core it no longer runs. The window keeps every call it
 * makes; this decides who answers each one.
 *
 * - The core channels a view may ask (`reach: "views"`) go to the other Mac
 *   over the connection (`HomeLink`), as the captain at another Mac, and a
 *   page it would open for one of them opens here.
 * - This Mac's own look is answered here (`ViewLook`), and so is its own
 *   update notice: this Mac's installed app and the release page it opens.
 * - A task's browser is watched over that connection too, as one viewer for
 *   every window here: the other Mac sends this connection its pictures, and
 *   each goes to the windows that watch that task (docs/view.md, "A task's
 *   browser on a view").
 * - The shell answers dictation here. A Secrets use's rehearsal, panels and
 *   Observe are refused here without being sent.
 *
 * Only the pushes a view shows reach the window; the other Mac's own look
 * is never one of them. A change asked while that Mac is out of reach is
 * refused at once and never sent later.
 *
 * Its cards notify on this Mac as they do on the other (docs/view.md,
 * "Notifications"): the same notifier reads the same card pushes, while
 * this Mac's window is in the background and the other Mac's own switch
 * is on.
 */

/** A panel being built shows only in a window on the first mate's own computer. */
function withoutDrafts(payload: unknown): unknown {
  const snapshot = personalSnapshotSchema.safeParse(payload);
  if (!snapshot.success) return payload;
  const { drafts: _drafts, ...shown } = snapshot.data;
  return shown;
}

/** The home folds a Mac's two entries into one (`devices-fold.md`). */
const DEVICES_FOLD = contractChange("devices-fold");

type Link = Pick<HomeLink, "start" | "invoke" | "state" | "leave" | "close"> &
  Partial<Pick<HomeLink, "reachAt" | "reachedAddress">>;

export type ViewBackendOptions = ViewNetworkOptions & {
  joined: JoinedHome;
  /** The shell answers on this computer, including while its own core is running. */
  dictation?: (channel: WindowDictationChannel, args: unknown[]) => Promise<unknown>;
  /**
   * Where this computer's own look is kept, when not beside `joined`: one
   * look for every first mate a computer with several keeps (docs/view.md,
   * "Several first mates").
   */
  lookStore?: JoinedHome;
  record: Joined;
  /** Hands a push to this Mac's windows. */
  broadcast: (channel: PushChannel, payload: unknown) => void;
  /** This Mac's Notification Center, and whether its window is in front. */
  notifications: HostNotifications;
  /** What this app is changed; the window follows it. */
  onThisMac: (thisMac: ThisMac) => void;
  /** The other Mac took this one off its list. */
  onRemoved: () => void;
  /**
   * The first mate moved to this computer (docs/devices.md, "Moving the
   * first mate"): the window starts over as this computer's own first mate.
   */
  onMovedHere?: () => void;
  /** This Mac's own installed app's update checker. */
  updates: UpdateChecker;
  /**
   * Opens a page in this computer's browser: one the first mate would have
   * opened there (`inf:app:open-page`). Absent, such a page is not opened.
   */
  openPage?: (url: string) => Promise<void>;
  /**
   * The loopback address this computer catches a sign-in's return on
   * (docs/view.md, "A sign-in that returns to the first mate's computer"):
   * 127.0.0.1, as the provider sends the browser there; a test playing two
   * computers on one Linux PC gives another of its own addresses.
   */
  returnHost?: string;
  /**
   * The request that folds this window's entry into the one this Mac's work
   * keeps (`foldProof`, docs/devices.md, "One computer, one entry"), asked
   * once a welcome lists `devices-fold`; the home then removes this entry
   * and the window carries on as the other.
   */
  fold?: DeviceFold;
  /** Opens the link to the other Mac; tests stand in their own. */
  link?: (options: HomeLinkOptions) => Link;
  /**
   * What this Mac approves the other computer's Secrets uses with, made when
   * first needed (docs/secrets.md, "Remote decisions"); none, and an Allow
   * pressed here is refused with where to set this Mac up.
   */
  approver?: () => MacApproverHost | undefined;
  secretClipboard?: SecretClipboard;
  secretRecovery?: HostSecretsRecovery;
  /**
   * The controlling computer confirms the first device with Touch ID or a
   * Mac's password, Windows Hello or a Windows password.
   * A Windows PC also confirms Take over with it, since a copy there approves no
   * other computer's uses (docs/devices.md, "Taking over"); elsewhere Take over
   * asks the approver's Touch ID or password.
   */
  ownAuthentication?: () => FreshAuthentication | undefined;
  /** The system this computer runs, whose words Take over says; this process's own by default. */
  platform?: NodeJS.Platform;
  /** This Mac's own name, as it joined the other computer (`ownComputerName`); macOS's name for it by default. */
  name?: () => Promise<string>;
  /**
   * The version of Infinitary this app is, which its hello tells the other
   * computer (docs/devices.md, "Each copy's version"); unsaid when absent.
   */
  appVersion?: string;
  /**
   * When this window carried on as the entry its Mac's work keeps, after the
   * entry it held was removed (`Shell`); the window says so.
   */
  carriedOn?: number;
  /**
   * The view this one carries on from (`Shell`): its catch-up count, so the
   * windows here catch up again at this connection's first welcome, and its
   * watches of tasks' browsers, asked again there.
   */
  from?: ViewBackend;
  /**
   * This Mac's own work folder, where it keeps a copy of the first mate's
   * record when the captain named it (docs/devices.md, "Taking over"); none
   * for a Mac that runs no work.
   */
  workDir?: string;
  /**
   * Each time the other Mac answers this one as a computer on its list, at
   * the start too: the link is caught up, or only its window was refused for
   * Can control being off. A Mac that runs work checks its work half then
   * (docs/view.md, "Setting its work up again").
   */
  onListed?: () => void;
  /** The other Mac's Fix it on this Mac's row: check the work half again. */
  onSetUpWork?: () => void;
  chooseBrowserFiles?: import("@core/host").HostTaskBrowser["chooseFiles"];
  /** This Mac's own key reminder, which the first mate there may ask this window to switch. */
  keyReminders?: () => WindowKeyReminders | null;
  /**
   * Whether nobody uses this app now (docs/view.md, "Following the home's
   * version"): no window of it in front and none holding words not yet sent.
   * Absent, someone always does, so the app starts again only when asked.
   */
  nobodyHere?: () => boolean;
  /**
   * Whether a window of this app holds words not yet sent, which the home's
   * Update app waits for too. Absent, some always may, so it never starts again.
   */
  wordsLeft?: () => boolean;
  /** The first mate there said the captain acted on a phone (`inf:window:captain-on-phone`). */
  phoneActed?: () => void;
  /**
   * A link kept to a first mate the window does not show (docs/view.md,
   * "Several first mates"): until `showing(true)` it opens no page, catches
   * no sign-in's return, follows no version of its own accord, writes no
   * look and answers no ask about the window but a switch, sign-out or
   * status read of this computer's own built-in Tailscale, since the window
   * is another first mate's. Its cards still notify, and Update app pressed on
   * this computer's row there still catches up to that computer's version.
   */
  background?: boolean;
};

/** What this Mac's window found of its work half, told to its home (`work-setup.md`). */
const WORK_SETUP = contractChange("work-setup");
/** Newer saved work and a copy that was gone, in a work report (`work-setup-newer-work.md`). */
const WORK_SETUP_NEWER = contractChange("work-setup-newer-work");
/** Work Windows has not started, in a work report (`work-setup-not-started.md`). */
const WORK_SETUP_NOT_STARTED = contractChange("work-setup-not-started");

/** A work report as a home reads it: one from before hears neither newer saved work, a copy that was gone, nor work Windows has not started. */
function toldHome(
  report: WorkSetupReport,
  changes: Parameters<typeof listsChange>[0],
): WorkSetupReport {
  // The nearest it knows: its line for a start the system refused says the work cannot start.
  if (report.reason === "not-started" && !listsChange(changes, WORK_SETUP_NOT_STARTED))
    return toldHome({ ...report, reason: "background-off" }, changes);
  if (listsChange(changes, WORK_SETUP_NEWER)) return report;
  const { copyGone: _gone, ...before } = report;
  return before.reason === "newer-work" ? { ...before, reason: "not-reached" } : before;
}

/** A window that says whether it is in front (`window-front.md`). */
const WINDOW_FRONT = contractChange("window-front");

/** A window that says whether someone is at its computer (`someone-here.md`). */
const SOMEONE_HERE = contractChange("someone-here");

/** A Mac approver's own Touch ID or password; a Windows PC's signer lends no confirmation. */
function macAuthentication(host: MacApproverHost | undefined) {
  return host && "authentication" in host ? host.authentication : undefined;
}

const POLICY_LOCKED_VALUES = contractChange("policy-locked-values");
const HOME_FIRST = contractChange(APP_FOLLOW_HOME_FIRST);

export class ViewBackend {
  readonly look: ViewLook;
  /** The first mate's card pictures, project fonts and recordings, read from there. */
  readonly pictures: HomePictures;
  private readonly followedLook: FollowedLook;
  private readonly link: Link;
  private readonly notices: ViewNotices;
  private readonly approver: MacApprover;
  private readonly recovery: PairedRecovery;
  private readonly pairedClipboard: PairedClipboard | undefined;
  private pairedCopyView: SecretsView | undefined;
  private readonly cardsHeard = new HeardCards((cards) => this.approver.shown(cards));
  private readonly joined: JoinedHome;
  private readonly record: Joined;
  /**
   * The address Try it reached the first mate at with its key, until this
   * window's next welcome: the window gives it to the home when that
   * connection reached the home there (docs/view.md, "Out of reach: another
   * address").
   */
  private giving: string | null = null;
  private caughtUp = 0;
  /** The times the link came back after a drop, replayed or not (`ThisMac`'s `linkBack`). */
  private linkBack = 0;
  /** Whether the link was welcomed before, so the next welcome is a return. */
  private welcomedOnce = false;
  /** A return counted that the window has not been told yet. */
  private linkBackUntold = false;
  /** The pushes a replaying welcome sent again are still arriving. */
  private replaying = false;
  private disposed = false;
  private readonly unsubLocalTailscale?: () => void;
  private readonly unfollowNetwork?: () => void;
  private readonly privateNetwork: () => boolean;
  /** Whether this Mac's window is in front, as it last said (`front`). */
  private inFront = false;
  /** Whether someone is at this Mac, as its program last read it (`here`). */
  private someoneHere: boolean | null = null;
  /** The fold was asked on this view (`foldOnce`). */
  private folded = false;
  /**
   * Each task's browser a window here watches: the other Mac hears one
   * watch per task, asked again whenever this connection is welcomed again.
   */
  private readonly browsers: BrowserWatches;
  private readonly calls: CallsOverLink;
  /** The pages the first mate opens here, and the sign-in return this computer waits for. */
  private readonly pages: HomePages;
  /** Take over from the copy this Mac keeps, while the first mate is out of reach. */
  private readonly taking: ViewTakeOver | null;
  /** What this Mac's own check last found of its work half (`workSetupFound`). */
  private workFound: WorkSetupReport | null = null;
  /** The work beside a window refused for Can control being off, which hears no list. */
  private readonly workHere: ViewWorkHere | null;
  /** The other Mac answered this launch as to a computer on its list (`listed`). */
  private heardListed = false;
  /** The link's last word was that Can control is off, so only a new refusal is heard. */
  private controlRefused = false;
  /** What the other Mac's list says of this Mac's work: whether it is in reach, and why not. */
  private workThere: { inReach: boolean; workSetup?: DeviceWorkSetup } | null = null;
  /** This app catching up with the other Mac's version (docs/view.md, "Following the home's version"). */
  private readonly follows: AppFollowsHome;
  /** The version the first mate's computer last said it runs, kept while it is out of reach. */
  private homeSaid: string | null = null;
  /** The window shows another first mate (`ViewBackendOptions.background`). */
  private background: boolean;

  private picks: BrowserPicks;

  private releasePicks(): void {
    this.picks.dispose();
    this.picks = new BrowserPicks(this.options.chooseBrowserFiles);
  }

  constructor(private readonly options: ViewBackendOptions) {
    this.picks = new BrowserPicks(options.chooseBrowserFiles);
    this.privateNetwork = options.privateNetwork ?? (() => holdsPrivateNetwork());
    this.joined = options.joined;
    this.record = options.record;
    this.background = options.background ?? false;
    this.look = new ViewLook(
      options.lookStore ?? options.joined,
      (value) => options.broadcast("inf:shell:preferences", value),
      () => this.followedLook.listShared(),
      options.joined,
    );
    this.followedLook = new FollowedLook(
      this.look,
      this.joined,
      {
        invoke: (channel, args) => this.link.invoke(channel, args),
        changes: () => this.link.state().homeChanges,
        has: (name) => this.homeHas(name),
        name: () => this.homeName(),
      },
      { background: () => this.background, disposed: () => this.disposed },
    );
    this.pictures = new HomePictures((channel, args) => this.link.invoke(channel, args));
    this.pages = new HomePages({
      invoke: (channel, args) => this.link.invoke(channel, args),
      ...(options.openPage ? { openPage: options.openPage } : {}),
      ...(options.returnHost ? { returnHost: options.returnHost } : {}),
      background: () => this.background,
      disposed: () => this.disposed,
      changed: () => this.changed(),
    });
    this.notices = new ViewNotices(options.notifications, (channel, args) =>
      this.link.invoke(channel, args),
    );
    this.pairedClipboard = options.secretClipboard?.concealed
      ? new PairedClipboard(options.secretClipboard, () =>
          options.broadcast("inf:secrets:changed", {}),
        )
      : undefined;
    this.approver = new MacApprover({
      host: () => options.approver?.(),
      label: () => (options.name ? options.name() : computerName()),
      home: () => this.homeName(),
      invoke: (channel, args) => this.link.invoke(channel, args),
      authentication: () =>
        options.ownAuthentication?.() ?? macAuthentication(options.approver?.()),
      // The window's cards follow whether this Mac approves and which waiting brings hand kept keys.
      changed: () => {
        const again = this.cardsHeard.again();
        if (again !== undefined) options.broadcast("inf:cards", again);
        options.broadcast("inf:secrets:changed", {});
      },
    });
    this.recovery = new PairedRecovery(this.approver, () => this.homeName());
    this.browsers = new BrowserWatches(
      (channel, args) => this.link.invoke(channel, args),
      () => this.homeLacks(BROWSER_FROM_ANY_VIEW),
    );
    if (options.from) {
      this.caughtUp = options.from.caughtUp;
      this.linkBack = options.from.linkBack;
      options.from.browsers.handTo(this.browsers);
    }
    this.taking =
      options.workDir && options.record.grant.kind === "mac"
        ? new ViewTakeOver({
            workDir: options.workDir,
            deviceId: options.record.grant.deviceId,
            authentication: () =>
              ((options.platform ?? hostPlatform()) === "win32"
                ? options.ownAuthentication?.()
                : undefined) ?? macAuthentication(options.approver?.()),
            words: viewTakeOverWords(options.platform ?? hostPlatform()),
            started: () => options.onMovedHere?.(),
            changed: () => this.changed(),
          })
        : null;
    this.taking?.watchReach();
    this.workHere =
      options.workDir && options.record.grant.kind === "mac"
        ? new ViewWorkHere({
            workDir: options.workDir,
            deviceId: options.record.grant.deviceId,
            host: () => this.homeAddress(),
            platform: options.platform ?? hostPlatform(),
            changed: () => this.changed(),
          })
        : null;
    this.follows = new AppFollowsHome({
      updates: options.updates,
      homeVersion: () => this.homeAppVersion(),
      tell: (report) => {
        const { homeVersion, homeChanges } = this.link.state();
        if (this.disposed || !homeAnswersUpdate(homeVersion, homeChanges, APP_FOLLOWS_HOME)) return;
        this.link.invoke("inf:devices:app-follow", [report]).catch((error: unknown) => {
          console.warn(
            `[view] could not tell the other Mac how this app catches up: ${String(error)}`,
          );
        });
      },
      nobodyHere: () => options.nobodyHere?.() ?? false,
      wordsLeft: () => options.wordsLeft?.() ?? true,
      hearsPolicy: () => listsChange(this.link.state().homeChanges, POLICY_LOCKED_VALUES),
      hearsHomeFirst: () => listsChange(this.link.state().homeChanges, HOME_FIRST),
    });
    this.calls = new CallsOverLink(
      (live) => options.broadcast("inf:call:live", live),
      (callId) => this.link.invoke("inf:call:end", [callId]),
    );
    const open = options.link ?? ((linkOptions) => new HomeLink(linkOptions));
    this.link = open({
      grant: options.record.grant,
      // A Mac that also runs this home's work says this connection controls it.
      as: "view",
      ...(options.appVersion ? { appVersion: options.appVersion } : {}),
      dial:
        options.dial ??
        ((grant, reached, signal) =>
          dialHome(grant, {
            reached,
            signal:
              options.remoteAccessSignal && signal
                ? AbortSignal.any([options.remoteAccessSignal, signal])
                : (options.remoteAccessSignal ?? signal),
            ...(options.find ? { find: options.find } : {}),
            ...(options.dialTailscale ? { dialTailscale: options.dialTailscale } : {}),
          })),
      // Where a move, or that Mac between welcomes, says it listens now, kept
      // for the next time this Mac starts.
      onRoutes: (routes) => {
        try {
          this.joined.routes(routes.at, routes.also);
        } catch (error) {
          console.warn(`[view] could not keep where the other computer listens: ${String(error)}`);
        }
      },
      // What each welcome said - every address that Mac offers, and its name -
      // kept for the next time this Mac starts, in one write: Windows refuses
      // to replace a file another program opened right after the write before
      // (docs/windows.md, "Joining another computer"). Every welcome tells all
      // of it again, so one that cannot be kept is kept at the next.
      onWelcome: (said) => {
        try {
          this.joined.heard({
            ...(said.routes ? { routes: said.routes } : {}),
            ...(said.name ? { name: said.name } : {}),
          });
        } catch (error) {
          console.warn(
            `[view] could not keep what the other computer said when it answered: ${String(error)}`,
          );
        }
      },
      // A home a move left behind is never this Mac's again; a move is followed.
      homeNumber: options.joined.homeNumber(),
      onHomeNumber: (homeNumber) => {
        try {
          this.joined.keepHomeNumber(homeNumber);
        } catch (error) {
          console.warn(`[view] could not keep the home number: ${String(error)}`);
        }
      },
      // A second home with the same number but another takeover is refused and asked about.
      heardTakeOver: options.joined.heardTakeOver(),
      onTakeOver: (heard) => {
        try {
          this.joined.keepHeardTakeOver(heard);
        } catch (error) {
          console.warn(`[view] could not keep the takeover: ${String(error)}`);
        }
      },
      onMoved: (moved) => {
        if (moved.to === options.record.grant.deviceId) options.onMovedHere?.();
      },
      onSaveUnconfirmed: () => options.broadcast("inf:save:unconfirmed", {}),
      onPush: (channel, pushed, replayed) => {
        // The first mate's own cards name its computer where they say this computer.
        const payload =
          channel === "inf:cards"
            ? this.cardsHeard.pushed(namedCards(pushed, () => this.homeName()))
            : pushed;
        // A use or the captain's switch for this Mac changed there.
        if (channel === "inf:secrets:changed") void this.approver.refresh();
        if (channel === "inf:cards") this.notices.observe(payload);
        if (channel === "inf:app:open-page") this.pages.openPage(payload, replayed);
        if (channel === "inf:window:captain-on-phone" && !replayed) options.phoneActed?.();
        if (channel === "inf:app:sign-in-page") void this.pages.openSignInPage(payload, replayed);
        if (channel === "inf:app:sign-in-ended") this.pages.signInEnded(payload);
        // The first mate's look stays its own; only its panels switch is heard here.
        if (channel === "inf:shell:preferences") {
          this.followedLook.heardPanels(payload);
          this.followedLook.heardOwnList(payload);
        }
        if (channel === "inf:devices") this.heardDevices(payload);
        if (VIEW_PUSHES.has(channel as PushChannel) && !replayedPointing(channel, pushed, replayed))
          options.broadcast(
            channel as PushChannel,
            channel === "inf:plugins:personal" ? withoutDrafts(payload) : payload,
          );
      },
      onLive: (channel, payload) => {
        if (channel === "inf:browser:frame") this.browsers.show(payload);
        // A call's state and speech: the window that started it plays it, by its call's id.
        if (channel === "inf:call:live") this.calls.heard(payload);
        // The first mate's computer is going to sleep: Take over says so.
        if (channel === HOME_GOODBYE_LIVE) this.taking?.heardGoodbye();
        // Update app on this app's row there: catch up now, and start again once no words are left unsent.
        if (channel === APP_UPDATE_LIVE) {
          const ask = appUpdateAskSchema.safeParse(payload);
          if (ask.success && ask.data.deviceId === options.record.grant.deviceId)
            this.follows.askedNow();
        }
        // Fix it on this Mac's row there.
        if (channel === WORK_SETUP_LIVE) {
          const ask = workSetupAskSchema.safeParse(payload);
          if (ask.success && ask.data.deviceId === options.record.grant.deviceId)
            options.onSetUpWork?.();
        }
        // A Settings change the first mate there asked of this Mac's own window. Kept in the
        // background, it answers only asks of this Mac's own built-in Tailscale, which its row
        // there offers live from the status this link pushes; every other ask stays unanswered.
        if (channel === WINDOW_ASK_LIVE && (!this.background || asksLocalTailscale(payload)))
          void answerWindowAsk(
            payload,
            options.record.grant.deviceId,
            async (asked, args) => {
              if (isWindowDictation(asked)) {
                if (!options.dictation) throw new Error(WINDOW_ASK_WORDS.notAsked);
                return options.dictation(asked, [...args]);
              }
              if (isLocalTailscaleWindowChannel(asked))
                return answerLocalTailscale(options.localTailscale, asked, args);
              if (asked === "inf:devices:secret-recovery")
                return this.recovery.answer(parseInvokeRequest(asked, args)[0]);
              if (asked === "inf:devices:confirm-move")
                return this.approver.confirmMove(
                  parseInvokeRequest(asked, args)[0],
                  options.record.grant.deviceId,
                );
              if (asked === "inf:devices:browser-files") return this.picks.answer(args);
              if (asked === "inf:devices:reach")
                return answerReachAsk(
                  args,
                  options.reachDial ?? pinnedReach,
                  options.dialTailscale ? pinnedReachThrough(options.dialTailscale) : null,
                  options.remoteAccessSignal,
                );
              return WINDOW_ONLY_CHANNELS.has(asked)
                ? Promise.resolve(answerKeyReminders(options.keyReminders?.(), asked, args))
                : this.dispatch(asked as CoreInvokeChannel, [...args]);
            },
            (id, answer) => this.link.invoke("inf:view:answer", [id, answer]),
          );
        // A streamed reply piece or a tool's start or end, outside the numbering.
        if (channel === "inf:event") options.broadcast("inf:event", payload);
        // The computers' live readings, outside the numbering.
        if (channel === "inf:computers:resources")
          options.broadcast("inf:computers:resources", payload);
        // An open card's draft another window changed, outside the numbering.
        if (channel === "inf:cards:draft") options.broadcast("inf:cards:draft", payload);
      },
      // Counted before the state turns in reach, and said with it, so the
      // window goes from out of reach to catching up with no moment of live
      // between.
      onWelcoming: (catchUp, missed) => {
        this.replaying = catchUp === "replay" && missed > 0;
        if (catchUp === "reload") this.caughtUp += 1;
        // A return, replayed or not and however short the drop: the window
        // asks its one-time reads again, live pushes it missed among them.
        if (this.welcomedOnce) {
          this.linkBack += 1;
          this.linkBackUntold = true;
        }
        this.welcomedOnce = true;
      },
      onCaughtUp: (catchUp) => {
        // A return within the link's grace changes no state, so it is said here.
        if (this.linkBackUntold) this.changed();
        this.giveAddress();
        this.taking?.heardAgain();
        // The first mate there forgot it with the last connection.
        if (this.inFront) this.sayFront(true);
        if (this.someoneHere !== null) this.sayHere(this.someoneHere);
        this.followedLook.followLook();
        void this.followedLook.readPanels();
        void this.approver.refresh();
        // A new connection: the other Mac forgot every watch with the last one.
        this.browsers.again();
        this.heardAsListed();
        // A home on a newer version has this app follow it, while the window shows it.
        if (!this.background) this.follows.connected();
        if (options.localTailscale) this.sayTailscale(options.localTailscale.status());
        // Read again whole - at the start too - what the other Mac holds is
        // old news here, as restored cards are there. A replay needs
        // nothing: the missed pushes follow, and a card that became ready
        // while this Mac could not hear it is news.
        if (catchUp === "reload") {
          // Whether the sign-in there still waits is not known: its page again starts anew.
          this.pages.endSignInReturn();
          this.notices.startOver();
        }
      },
      // Catching up with the other Mac's version ends with the connection it read it on.
      onDropped: () => {
        this.releasePicks();
        this.calls.dropped();
        this.follows.lost();
      },
      onReplayed: () => {
        if (!this.replaying) return;
        this.replaying = false;
        this.changed();
      },
      onState: (state) => this.followed(state),
    });
    this.unsubLocalTailscale = options.localTailscale?.subscribe((status) => {
      if (!this.disposed && this.link.state().contact === "in-reach") this.sayTailscale(status);
    });
    const localTailscale = options.localTailscale;
    this.unfollowNetwork = localTailscale
      ? followPrivateNetwork(
          this.privateNetwork,
          () => {
            if (!this.disposed && this.link.state().contact === "in-reach")
              this.sayTailscale(localTailscale.status());
          },
          options.privateNetworkLook,
        )
      : undefined;
    this.link.start(options.remoteAccessSignal);
  }

  // Its home hears its own private network beside the status once it lists the change.
  private sayTailscale(status: TailscaleStatus): void {
    void this.link
      .invoke(
        "inf:view:tailscale",
        tailscaleReport(status, this.link.state().homeChanges, this.privateNetwork),
      )
      .catch(() => undefined);
  }

  /**
   * Try it answered at `at` with the first mate's key, which this computer
   * kept: the link dials there now, and the home is given it once the
   * connection there is welcomed (docs/view.md, "Out of reach: another
   * address").
   */
  reachAt(at: string): void {
    if (this.disposed || !this.link.reachAt) return;
    this.giving = at;
    this.link.reachAt(at);
  }

  /**
   * Gives the home the address Try it kept, once: only when this welcomed
   * connection was dialed there, which the dial pinned to the home's key,
   * and only to a home that keeps one (`home-added-addresses`).
   */
  private giveAddress(): void {
    const at = this.giving;
    if (!at) return;
    this.giving = null;
    if (this.link.reachedAddress?.() !== at) return;
    if (!listsChange(this.link.state().homeChanges, HOME_ADDED_ADDRESSES)) return;
    void this.link.invoke("inf:devices:added-address:add", [at]).catch((error: unknown) => {
      console.warn(`[view] the first mate did not keep the address it was given: ${String(error)}`);
    });
  }

  private homeAddress(): string {
    const at = this.joined.read()?.grant.at ?? this.record.grant.at;
    return splitDialAddress(at)?.host ?? at;
  }

  /** The other Mac's name: as it says it, as it was saved when this Mac joined, or its address. */
  private homeName(): string {
    return (
      this.link.state().name ?? this.joined.read()?.name ?? this.record.name ?? this.homeAddress()
    );
  }

  thisMac(): ThisMac {
    const state = this.link.state();
    return {
      role: "view",
      deviceId: this.record.grant.deviceId,
      name: this.homeName(),
      address: this.homeAddress(),
      joinedAt: this.record.joinedAt,
      contact: state.contact,
      ...(state.controlOff ? { controlOff: true as const } : {}),
      readOnly: readOnly(state),
      ...(readOnly(state) !== null &&
      homeHearsWhileReading(state.homeVersion ?? undefined, state.homeChanges)
        ? { messagesWhileReading: true as const }
        : {}),
      ...homeTakes(state.homeVersion, state.homeChanges),
      heardAt: state.heardAt,
      caughtUp: this.caughtUp,
      ...(this.linkBack > 0 ? { linkBack: this.linkBack } : {}),
      ...(this.replaying ? { replaying: true as const } : {}),
      ...(this.record.grant.kind === "mac" ? { runsWork: true } : {}),
      ...(state.controlOff || this.record.grant.via === "ssh"
        ? {}
        : { reachesAnother: true as const }),
      ...(this.options.carriedOn !== undefined
        ? { carriedOn: { at: this.options.carriedOn } }
        : {}),
      ...(state.controlOff ? this.workHere?.reading() : this.workSetup()),
      ...(this.homeLacks(EVERY_VIEW_ASKS) ? { needsUpdateThere: true as const } : {}),
      ...(this.homeLacks(BROWSER_FROM_ANY_VIEW) ? { browserNeedsUpdateThere: true as const } : {}),
      ...(this.homeLacks(DEVICES_FROM_A_VIEW) ? { devicesNeedUpdateThere: true as const } : {}),
      ...(state.homeChanges !== null && !listsChange(state.homeChanges, SECRETS_FROM_A_VIEW)
        ? { secretsNeedUpdateThere: true as const }
        : {}),
      ...(state.homeChanges !== null && !listsChange(state.homeChanges, COMMUNITY_FIND)
        ? { communityNeedsUpdateThere: true as const }
        : {}),
      ...(state.homeChanges !== null && !listsChange(state.homeChanges, COMMUNITY_TABS)
        ? { communityTabsNeedUpdateThere: true as const }
        : {}),
      ...(this.homeLacks(SIGN_IN_RETURN) ? { returnsNeedUpdateThere: true as const } : {}),
      ...(() => {
        const signInReturn = this.pages.waiting();
        return signInReturn ? { signInReturn } : {};
      })(),
      ...(() => {
        const takeOver = this.taking?.offer(state.contact, state.controlOff === true);
        return takeOver ? { takeOver } : {};
      })(),
      ...(state.twoHomes ? { twoHomes: { name: state.twoHomes.name } } : {}),
      ...(() => {
        const steppedDown = this.joined.steppedDown();
        return steppedDown ? { steppedDown } : {};
      })(),
    };
  }

  /**
   * The captain's Take over (docs/devices.md, "Taking over"), confirmed with
   * Touch ID or the password, then asked of this Mac's own work.
   */
  async takeOver(): Promise<TakeOverOutcome> {
    if (!this.taking)
      return {
        ok: false,
        text: viewTakeOverWords(this.options.platform ?? hostPlatform()).noOffer,
      };
    const state = this.link.state();
    return this.taking.takeOver(state.contact, this.homeName(), state.controlOff === true);
  }

  async dispatch<C extends CoreInvokeChannel>(
    channel: C,
    rawArgs: unknown[],
    viewer?: BrowserViewer,
  ): Promise<InvokeResponse<C>> {
    if (OWN_LOOK.has(channel))
      return (await this.followedLook.ownLook(channel, rawArgs)) as InvokeResponse<C>;
    if (channel === "inf:settings:own-list:get") return this.look.ownList() as InvokeResponse<C>;
    if (channel === "inf:settings:own-list:remove")
      return (await this.followedLook.removeOwn(rawArgs)) as InvokeResponse<C>;
    if (channel === "inf:settings:current")
      return (await settingsNowWithLook(
        rawArgs,
        (there) => this.link.invoke("inf:settings:current", [there]),
        (look) => this.followedLook.ownLook(look, []),
      )) as InvokeResponse<C>;
    if (OWN_APP.has(channel)) return (await this.ownApp(channel, rawArgs)) as InvokeResponse<C>;
    if (viewer && isBrowserWatchChannel(channel))
      return (await this.browsers.view(channel, rawArgs, viewer)) as InvokeResponse<C>;
    if (channel === "inf:secrets:action" && this.pairedClipboard?.copied && this.pairedCopyView) {
      const input = secretActionSchema.safeParse(rawArgs[0]);
      if (input.success && input.data.kind === "clear-copy") {
        await this.pairedClipboard.clear();
        const { copied: _copied, ...view } = this.pairedCopyView;
        this.pairedCopyView = undefined;
        return namedHere(channel, { ...view, message: SECRET_COPY_WORDS.cleared }, () =>
          this.homeName(),
        ) as InvokeResponse<C>;
      }
    }
    // A first mate there without the change refuses Secrets from here: the tab
    // still shows, saying to update it there, and nothing is sent.
    if (
      SECRETS_PAGE.has(channel) &&
      !listsChange(this.link.state().homeChanges, SECRETS_FROM_A_VIEW)
    ) {
      if (channel === "inf:secrets:shown") return { shown: true } as InvokeResponse<C>;
      throw new Error(m.viewSecretsUpdateThere({ mac: this.homeName() }));
    }
    if (!isViewInvokeChannel(channel))
      throw new Error(`${channel} is answered only on ${HOME.the}.`);
    // An Allow on a Secrets use is this Mac's own signed answer, never a press there.
    if (
      channel === "inf:cards:act" &&
      typeof rawArgs[0] === "string" &&
      typeof rawArgs[1] === "string"
    ) {
      const answered = await this.approver.act(rawArgs[0], rawArgs[1], rawArgs[3]);
      // A stale button can survive reconnecting to a home that no longer lists its format.
      if (answered?.reason === "older") {
        void this.approver.refresh();
        return { refusal: answered.refusal } as InvokeResponse<C>;
      }
      if (answered) return answered as InvokeResponse<C>;
    }
    // A bring that gives kept keys to its program goes with this Mac's own signed Allow.
    let forwarded = rawArgs;
    if (channel === "inf:secrets:bring" && rawArgs[0] && typeof rawArgs[0] === "object") {
      const signed = await this.approver.bring(rawArgs[0] as SecretBringInput);
      if ("answer" in signed) return signed.answer as InvokeResponse<C>;
      forwarded = [signed.input];
    }
    const refused = refusedForOlderHome(channel, rawArgs, this.link.state(), () => this.homeName());
    if (refused) return refused as InvokeResponse<C>;
    // The window's preload reads the answer against the contract, as it reads this Mac's own,
    // with the other Mac's own words naming it where they say this computer.
    const name = () => this.homeName();
    const reading = this.cardsHeard.reading();
    try {
      const homeChanges = this.link.state().homeChanges;
      if (channel === "inf:forges:projects-listed")
        return namedHere(
          channel,
          await projectsListedFrom(homeChanges, rawArgs[0], {
            listed: (args) =>
              this.link.invoke(channel, args) as Promise<
                InvokeResponse<"inf:forges:projects-listed">
              >,
            projects: (args) =>
              this.link.invoke("inf:forges:projects", args) as Promise<
                InvokeResponse<"inf:forges:projects">
              >,
          }),
          name,
        ) as InvokeResponse<C>;
      const args = panelReadArgsFor(
        channel,
        taskUseReadArgsFor(
          channel,
          crewTranscriptArgsFor(
            channel,
            skippedAnswersFor(
              channel,
              pressInputFor(channel, previewArgsFor(channel, forwarded, homeChanges), homeChanges),
              homeChanges,
            ),
            homeChanges,
          ),
          homeChanges,
        ),
        homeChanges,
      );
      const signedRemovals = listsChange(homeChanges, SIGNED_SECRET_REMOVALS);
      const pairedCopy = listsChange(homeChanges, PAIRED_SECRET_COPY)
        ? this.pairedClipboard
        : undefined;
      const setUp = listsChange(homeChanges, SECRET_APPROVER_FROM_CONTROLLER);
      const upkeep = listsChange(homeChanges, SIGNED_SECRET_UPKEEP);
      const paired = this.record.grant.deviceId;
      let answer: unknown;
      if ((signedRemovals || pairedCopy || upkeep) && channel === "inf:secrets:action") {
        const input = secretActionSchema.parse(args[0]);
        const read = () => this.link.invoke("inf:secrets:view", []) as Promise<SecretsView>;
        if (signedRemovals && input.kind === "answer" && !input.proof)
          answer = await this.approver.answerRemoval(input);
        if (upkeep && this.options.secretRecovery && recoveryOperation(input.kind)) {
          answer = await this.recovery.start(
            input.kind,
            await read(),
            paired,
            this.options.secretRecovery,
            async () => (await this.link.invoke("inf:secrets:action", [input])) as SecretsView,
          );
        }
        if (pairedCopy && input.kind === "copy")
          answer = await pairedCopy.copy(this.approver, input, paired, read);
      }
      if (answer === undefined) {
        const sent = await signInRequestForHome(
          channel,
          args,
          homeChanges,
          () =>
            this.link.invoke("inf:devices:sign-ins", []) as Promise<
              InvokeResponse<"inf:devices:sign-ins">
            >,
        );
        const ask = () => this.link.invoke(sent.channel, sent.args);
        if (channel === "inf:home-move:start" && listsChange(homeChanges, MOVE_FROM_A_VIEW)) {
          const [destination] = parseInvokeRequest("inf:home-move:start", args);
          answer = await this.approver.startingMove(destination, ask);
        } else
          answer = channel === "inf:call:start" ? await this.calls.start(ask, viewer) : await ask();
      }
      if (
        (signedRemovals || pairedCopy || setUp || upkeep) &&
        (channel === "inf:secrets:action" ||
          channel === "inf:secrets:view" ||
          channel === "inf:secrets:entry")
      ) {
        let view = answer as SecretsView;
        // Add secret already had the person pick the setting. Confirm only the question
        // for that newly written key, not a question left on another row.
        if (
          channel === "inf:secrets:entry" &&
          view.saved &&
          view.question?.about.kind === "always" &&
          view.question.about.ref === view.saved.ref &&
          view.question.removal?.request.startsWith("always-on:") &&
          listsChange(homeChanges, SIGNED_SECRET_SETTINGS) &&
          secretEntryInputSchema.parse(args[0]).alwaysAllowed
        ) {
          const { saved, question } = view;
          const input = { kind: "answer" as const, pass: question.confirm.pass };
          const changed =
            (await this.approver.answerRemoval(input)) ??
            ((await this.link.invoke("inf:secrets:action", [input])) as SecretsView);
          view = {
            ...changed,
            saved,
            ...(!changed.alwaysAllowed?.includes(saved.ref)
              ? { message: m.settingsSecretsSavedStillAsks() }
              : {}),
          };
        }
        const here = pairedCopy && (await this.approver.canCopy(view, paired));
        const copied = pairedCopy?.copied;
        const signs = signedRemovals && (await this.approver.canSignRemoval(view, paired));
        answer = {
          ...view,
          ...(await this.approver.upkeepHere(
            view,
            paired,
            setUp,
            upkeep,
            !!this.options.secretRecovery,
          )),
          ...(signedRemovals
            ? {
                signedRemovalsHere: signs,
                signedSettingsHere: signs && listsChange(homeChanges, SIGNED_SECRET_SETTINGS),
              }
            : {}),
          ...(here ? { pairedCopyHere: true } : {}),
          ...(copied ? { copied } : {}),
        };
        if (copied) this.pairedCopyView = answer as SecretsView;
      }
      const named = namedHere(channel, answer, name);
      // The window's first drawing is shaped as a push's: a use card offers only this Mac's answers,
      // a setup card carries this Mac's code and Confirm here, a key bring card where to set it up.
      return (
        channel === "inf:cards:list" ? this.cardsHeard.listed(named, reading) : named
      ) as InvokeResponse<C>;
    } catch (caught) {
      throw namedHereError(caught, name);
    }
  }

  /**
   * Leave: tells the other Mac when it is in reach, then stops. True when
   * that Mac heard it.
   */
  async leave(): Promise<boolean> {
    if (this.disposed) return false;
    return this.link.leave();
  }

  dispose(): void {
    this.picks.dispose();
    this.pairedClipboard?.close();
    if (this.disposed) return;
    this.disposed = true;
    this.unsubLocalTailscale?.();
    this.unfollowNetwork?.();
    this.taking?.dispose();
    this.workHere?.rest();
    // Only the shown link's follow is the updater's; one in the background stepped aside already.
    this.follows.dispose(!this.background);
    this.notices.stop();
    this.browsers.clear();
    this.calls.dropped();
    this.pages.dispose();
    this.link.close();
  }

  /**
   * Whether the first mate there has an addition major 16 folded in: it
   * speaks that major, or it is on major 15 and lists the addition's name
   * (`hasSince16`). False before any welcome.
   */
  private homeHas(name: FoldedInto16): boolean {
    const state = this.link.state();
    return hasSince16(state.homeVersion, state.homeChanges, name);
  }

  /**
   * This Mac's window came to the front or left it: a first mate there from
   * before `inf:window:someone-here` holds a card's push to a phone while it
   * is in front (docs/phone-push.md); a newer one goes by `here`. Said again
   * at each welcome, since the first mate forgets it as the connection drops.
   */
  front(inFront: boolean): void {
    this.inFront = inFront;
    this.sayFront(inFront);
    this.approver.front(inFront);
    if (!inFront) this.follows.noticed();
  }

  /**
   * The window shows this first mate now, or another (docs/view.md, "Several
   * first mates"): only the shown one's link follows its version unasked, so
   * a first mate kept in the background starts this app over only when
   * Update app is pressed on this computer's row there.
   */
  showing(shown: boolean): void {
    if (this.background !== shown || this.disposed) return;
    this.background = !shown;
    if (!shown) {
      this.releasePicks();
      this.follows.stepAside();
      // Only the shown first mate's pictures are drawn; the next showing asks again.
      this.pictures.forget();
      return;
    }
    // Every first mate shares this computer's one look, which another may have changed meanwhile.
    this.look.reread();
    if (this.link.state().contact !== "in-reach") return;
    this.follows.connected();
    this.followedLook.followLook();
  }

  /**
   * Who uses this app may have changed, such as a window's words sent: a
   * version waiting for nobody to use it starts now if nobody does.
   */
  noticed(): void {
    this.follows.noticed();
  }

  /**
   * The version of Infinitary the other Mac runs, as its own update status
   * says it (`inf:home-update:status`, asked on every major); null from a
   * home too old to answer it.
   */
  private async homeAppVersion(): Promise<string | null> {
    const state = this.link.state();
    if (!homeAnswersUpdate(state.homeVersion, state.homeChanges)) return null;
    const parsed = homeUpdateSchema.safeParse(await this.link.invoke(HOME_UPDATE_STATUS, []));
    if (parsed.success) this.homeSaid = parsed.data.version;
    return parsed.success ? parsed.data.version : null;
  }

  /**
   * The version the first mate's computer runs, read now, or the last one it
   * said while it is out of reach: this copy never goes past it.
   */
  private async homeVersionSaid(): Promise<string | null> {
    try {
      return (await this.homeAppVersion()) ?? this.homeSaid;
    } catch {
      return this.homeSaid;
    }
  }

  /**
   * Whether someone is at this Mac changed (../attendance.ts): the first
   * mate there holds a card's push to a phone while someone is
   * (docs/phone-push.md), and forgets it when this connection drops, so the
   * next welcome says it again.
   */
  here(someoneHere: boolean): void {
    this.someoneHere = someoneHere;
    this.sayHere(someoneHere);
  }

  /** A first mate from before the request is not told, and holds its phone only on the front. */
  private sayHere(someoneHere: boolean): void {
    if (this.disposed || !listsChange(this.link.state().homeChanges, SOMEONE_HERE)) return;
    this.link.invoke("inf:window:someone-here", [someoneHere]).catch(() => {
      // Out of reach: the first mate forgot it, and the next welcome says it again.
    });
  }

  /** A first mate from before the request is not told, and its phone pushes as it did. */
  private sayFront(inFront: boolean): void {
    if (this.disposed || !listsChange(this.link.state().homeChanges, WINDOW_FRONT)) return;
    this.link.invoke("inf:window:front", [inFront]).catch(() => {
      // Out of reach: the first mate forgot it, and the next welcome says it again.
    });
  }

  /**
   * What this Mac's own check found of its work half (`setUpWork`): kept for
   * the window's notice, and told to the other Mac for its row when it
   * listens for it (`work-setup.md`). Null when there is nothing to say.
   */
  workSetupFound(report: WorkSetupReport | null): void {
    this.workFound = report;
    this.workHere?.checked(report);
    this.changed();
    const changes = this.link.state().homeChanges;
    if (!report || !listsChange(changes, WORK_SETUP)) return;
    this.link
      .invoke("inf:devices:work-setup", [toldHome(report, changes)])
      .catch((error: unknown) => {
        console.warn(`[view] could not say what this Mac found of its work: ${String(error)}`);
      });
  }

  /**
   * What the window says of this Mac's work half: nothing once the other
   * Mac has it in reach; otherwise why this Mac's own check could not set it
   * up, or why the other Mac finds it has not reached it.
   */
  private workSetup(): { workSetup?: DeviceWorkSetup } {
    if (this.record.grant.kind !== "mac" || this.workThere?.inReach) return {};
    if (this.workFound?.state === "blocked")
      return { workSetup: { state: "blocked", reason: this.workFound.reason ?? "not-reached" } };
    if (this.workThere?.workSetup) return { workSetup: this.workThere.workSetup };
    return this.workFound?.state === "starting" ? { workSetup: { state: "starting" } } : {};
  }

  /**
   * Whether the other Mac has this one on its list, as it said this launch:
   * it welcomed the window, or refused it for Can control alone, which it
   * does only to a computer it admitted.
   */
  listed(): boolean {
    return this.heardListed && !this.link.state().removed;
  }

  private heardAsListed(): void {
    this.heardListed = true;
    this.options.onListed?.();
  }

  private heardDevices(payload: unknown): void {
    if (!Array.isArray(payload)) return;
    const id = this.record.grant.deviceId;
    const row = payload.find(
      (entry): entry is { id: string; inReach?: unknown; workSetup?: unknown } =>
        typeof entry === "object" && entry !== null && (entry as { id?: unknown }).id === id,
    );
    const parsed = deviceWorkSetupSchema.safeParse(row?.workSetup);
    this.workThere = row
      ? { inReach: row.inReach === true, ...(parsed.success ? { workSetup: parsed.data } : {}) }
      : null;
    this.changed();
  }

  /** A first mate there that is known, from its welcome, not to have such an addition. */
  private homeLacks(name: FoldedInto16): boolean {
    return this.link.state().homeChanges !== null && !this.homeHas(name);
  }

  /**
   * This Mac's own update notice, never the other Mac's: a newer Firstmate
   * there asks this Mac to update, and this is where it finds how.
   */
  private ownApp(channel: CoreInvokeChannel, rawArgs: unknown[]): Promise<unknown> {
    return answerOwnApp(this.options.updates, channel, rawArgs, {
      version: () => this.homeVersionSaid(),
      follow: () => this.follows.askedNow(),
    });
  }

  private followed(state: HomeLinkState): void {
    if (state.removed) {
      this.options.onRemoved();
      return;
    }
    if (state.contact === "in-reach") this.foldOnce(state);
    // A replay cut short ends with the connection; the next welcome says again.
    if (state.contact === "lost" || state.contact === "closed") this.replaying = false;
    const refused = state.controlOff === true && !this.controlRefused;
    this.controlRefused = state.controlOff === true;
    if (this.controlRefused) this.workHere?.watch();
    else this.workHere?.rest();
    this.changed();
    if (refused) this.heardAsListed();
  }

  /** Asks the fold once per view, of a home that lists it; a refusal leaves both entries as they are. */
  private foldOnce(state: HomeLinkState): void {
    const fold = this.options.fold;
    if (!fold || this.folded || !listsChange(state.homeChanges, DEVICES_FOLD)) return;
    this.folded = true;
    this.link.invoke("inf:devices:fold", [fold]).catch(() => {
      // Refused or out of reach: the next launch asks again.
    });
  }

  private changed(): void {
    this.linkBackUntold = false;
    if (!this.disposed) this.options.onThisMac(this.thisMac());
  }
}
/** Whether the two Firstmates are too far apart for this Mac to make changes, and which is newer. */
function readOnly(state: HomeLinkState): "newer-there" | "older-there" | null {
  if (!state.access || !state.homeVersion) return null;
  const side = sideToUpdate(state.access, PROTOCOL_VERSION, state.homeVersion);
  return side === "home" ? "older-there" : side === "this" ? "newer-there" : null;
}
