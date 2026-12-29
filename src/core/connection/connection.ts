import type { IncomingMessage, ServerResponse } from "node:http";
import type { Server as NetServer, Socket } from "node:net";
import type { Duplex } from "node:stream";
import type { CardDraft } from "@shared/cardDrafts";
import {
  channelIn,
  FIRST_SPELLING,
  OWN_SPELLING,
  readSpellings,
  SPELLINGS,
  spellingFor,
} from "@shared/codeNames";
import {
  CATCH_UP_SHOWN,
  type ClientFrame,
  COMMAND_PATH,
  CONNECTION_CLOSE,
  CONNECTION_MAX_FRAME_BYTES,
  CONNECTION_PATH,
  CONNECTION_PORT,
  clientFrameSchema,
  FETCH_APP_PATH,
  FETCH_SOURCE_PATH,
  invokeArgs,
  listedChanges,
  PAIR_PATH,
  REPLACED_PUSH_CHANNEL,
} from "@shared/connection";
import { contractAccess, readsSharedCards, takesWork } from "@shared/contractFeatures";
import {
  type DeviceRole,
  deviceMayBe,
  deviceNameSchema,
  isPhone,
  isPhoneSystem,
} from "@shared/devices";
import { type FmEvent, isStreamedEvent } from "@shared/events";
import { changesFeed } from "@shared/feed";
import { HOME_MOVED_LIVE } from "@shared/homeMove";
import {
  type CoreInvokeChannel,
  isViewInvokeChannel,
  isWorkInvokeChannel,
  PROTOCOL_VERSION,
  VIEW_FLOOR,
} from "@shared/ipc";
import {
  allowListAdmits,
  NETWORK_KINDS,
  type RemoteAllows,
  type RemoteRoute,
  remoteAllowed,
  remoteMayConnect,
  someRemoteAllowedBy,
} from "@shared/remoteAccess";
import { HOME_GOODBYE_LIVE, HOME_ROUTES_LIVE } from "@shared/standby";
import type { TaskBrowserFrame } from "@shared/taskBrowser";
import { TERMINAL_HOME_ID } from "@shared/terminalStep";
import { WebSocket, WebSocketServer } from "ws";
import type { BrowserViewer } from "../browser/browserViews";
import { createKeyIdentity } from "../devices/identity";
import type { CoreActor } from "../dispatcher";
import type { LoopbackEnds } from "../placed/loopbackCaller";
import { LocalYesRefusal } from "../policy/localYes";
import { isLoopback, listenAddresses, listenOn } from "./addresses";
import { callLiveAbout } from "./callFrames";
import { CARD_DRAFTS_CHANGE, cardPushFor } from "./cardCompatibility";
import { describeCatchUp, watchCatchUp } from "./catchUpLog";
import { connectionContacts } from "./connectionContacts";
import { connectionCuts } from "./connectionCuts";
import type { Client, Listening, Run } from "./connectionState";
import {
  type ConnectionOptions,
  type HomeConnection,
  LOCAL_CLIENT,
  type PairedDevice,
  type RunningDeviceVersion,
} from "./connectionTypes";
import { CONTRACT_CHANGES, changeLists, contractChange, listsChange } from "./contractChanges";
import * as controlOff from "./controlOff";
import { bindConnectionListener } from "./deviceListener";
import { answerOutcome, answerRequest, type RequestAnswerSeams } from "./deviceRequest";
import { readsCallBetweenParts, readsFrameParts } from "./frameParts";
import { beat, newHeartbeat } from "./heartbeat";
import { heldAsks } from "./heldAsks";
import { answerApp } from "./homeApp";
import { answerSource } from "./homeSource";
import {
  DEFAULT_JOURNAL_LIMITS,
  EventJournal,
  type ReplayEntry,
  replacedFrame,
  replayBytes,
  replayOf,
} from "./journal";
import { cameThrough, type Listened, listenChange } from "./listenChange";
import { type OpenLocalDoor, openLocalDoor } from "./localDoor";
import { FIRST_REQUEST_ID, OrderTooLongError } from "./orderFrame";
import { answerPair } from "./pairRequest";
import { phoneNamedPush } from "./phoneNamed";
import { socketRoute } from "./remoteRoute";
import { readBody } from "./requestBody";
import { draftFor } from "./reviewModelDraftCompatibility";
import {
  TERMINAL_STEP,
  type TerminalStepReads,
  terminalStepFrames,
} from "./terminalStepCompatibility";

/** A phone says how long its catch-up took (`catch-up-shown.md`). */
const CATCH_UP_SHOWN_CHANGE = contractChange(CATCH_UP_SHOWN);
// Older views cannot read Secrets; phones approve uses without opening its Settings page.
const SECRETS_FROM_A_VIEW = contractChange("secrets-from-a-view");
const PAIRED_SECRET_COPY = contractChange("paired-secret-copy");
const ADMIN_STEPS = contractChange("admin-steps");
const SIGNED_SECRET_REMOVALS = contractChange("signed-secret-removals");
const SECRETS_PAGE: ReadonlySet<CoreInvokeChannel> = new Set<CoreInvokeChannel>([
  "inf:secrets:shown",
  "inf:secrets:view",
  "inf:secrets:entry",
  "inf:secrets:action",
  "inf:secrets:history",
]);

/** The name on the local door's own certificate. */
const LOCAL_DOOR_NAME = "Infinitary local door";

import { encodedOnce, type FrameAbout, Outbox, PHONE_PART_BYTES } from "./outbox";
import { RequestOutcomes } from "./requestOutcomes";
import { holdStaged } from "./stagedText";
import { actionReadsFor } from "./taskAllow";
import {
  COMPUTER_READINGS_LIVE,
  cardReadsFor,
  EVERY_VIEW_ASKS,
  STREAMED_EVENTS_LIVE,
  type Unnumbered,
  unnumberedFor,
  unreadLook,
  viewHas,
} from "./viewHello";

export type {
  ConnectionOptions,
  HomeConnection,
  PairedDevice,
  PairedDevices,
  PairOutcome,
  RunningDeviceVersion,
  ViewDeviceContact,
  WelcomedNow,
  WorkDeviceContact,
  WorkDeviceVersion,
} from "./connectionTypes";
export { LOCAL_CLIENT } from "./connectionTypes";
export type { HomeSource } from "./homeSource";

/** The push the computers' readings ride (`COMPUTER_READINGS_LIVE`). */
const READINGS_CHANNEL = "inf:computers:resources";

/**
 * The push a card's draft rides (`CARD_DRAFTS_CHANGE`): a window reads every
 * draft again at each welcome, so a change it missed while dropped is never
 * replayed, and a stream of picks and words never pushes a dropped view's
 * place out of the journal.
 */
const DRAFTS_CHANNEL = "inf:cards:draft";

const LOCAL_DEVICE: PairedDevice = { id: LOCAL_CLIENT, kind: "view" };

/** Each local door connection's two loopback ports, which name the program at its other end. */
const doorEnds = new WeakMap<object, LoopbackEnds>();

/**
 * The computers a window stands in front of, for Run in Terminal
 * (docs/required-actions.md, "A step that runs in your terminal"): the
 * home's own window and a view on the home's Mac stand in front of the home;
 * a paired window, of its own computer. A phone stands in front of none.
 */
function terminalReadsOf(client: {
  device: PairedDevice;
  changes: readonly string[] | undefined;
  phone?: boolean;
}): TerminalStepReads {
  const local = client.device === LOCAL_DEVICE;
  const here = client.phone
    ? []
    : local || client.device.onThisMac
      ? [TERMINAL_HOME_ID, ...(local ? [] : [client.device.id])]
      : [client.device.id];
  return { reads: local || listsChange(client.changes, TERMINAL_STEP), here };
}

/**
 * What a connection in each role may ask (docs/devices.md): a view the
 * channels whose reach is `views`, as the captain at another Mac, naming the
 * device so a phone's own usage events go under its own ID; a computer's work
 * the channels whose reach is `work`, as itself, about a conversation it
 * holds for this home (src/shared/work.ts).
 */
function askerOf(
  device: PairedDevice,
  role: DeviceRole,
  channel: CoreInvokeChannel,
  changes: readonly string[] | undefined,
  version: string,
  phone: boolean,
): CoreActor | null {
  if (
    (channel === "inf:secrets:paired-copy" || channel === "inf:admin-step:home") &&
    (role !== "view" ||
      device === LOCAL_DEVICE ||
      phone ||
      !listsChange(changes, channel === "inf:admin-step:home" ? ADMIN_STEPS : PAIRED_SECRET_COPY))
  )
    return null;
  // A client of the local door asks as the window on this computer always
  // has: everything but the work requests, as the captain himself.
  if (role === "view" && device === LOCAL_DEVICE)
    return isWorkInvokeChannel(channel) ? null : { kind: "captain" };
  if (
    role === "view" &&
    SECRETS_PAGE.has(channel) &&
    (phone || !listsChange(changes, SECRETS_FROM_A_VIEW))
  )
    return null;
  // A phone and a paired browser draw no bar to press, so neither is told a hidden secret (docs/private-details.md, "Showing a secret").
  if (phone && channel === "inf:tasks:secret") return null;
  if (role === "view")
    return isViewInvokeChannel(channel)
      ? {
          kind: "captain",
          view: device.id,
          viewVersion: version,
          ...(changes ? { viewChanges: changes } : {}),
        }
      : null;
  return isWorkInvokeChannel(channel) ? { kind: "device", deviceId: device.id } : null;
}

/**
 * A request the home could not put to a computer that runs work: it is not
 * connected, takes no work, or its connection went before it answered.
 * Nothing says whether it did the work, so the home asks again under the
 * same order id once it is back (src/shared/work.ts). A caller that knows
 * which computer it was names it (`deviceId`), so a start that lost it
 * waits for that computer (docs/helper.md, "Waiting").
 */
export class DeviceOutOfReachError extends Error {
  readonly deviceId: string | undefined;
  constructor(
    message = "That computer is out of reach, so nothing was sent.",
    options: { deviceId?: string; cause?: unknown } = {},
  ) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    this.name = "DeviceOutOfReachError";
    this.deviceId = options.deviceId;
  }
}

/**
 * What a view reads first on a reload (docs/connection.md, "Catching up"):
 * the card list, Activity, the whole board, the last reply, the conversation's
 * state and the computers in reach. A computer's window reads more besides.
 */
export const RELOAD_READS = [
  "inf:cards:list",
  "inf:feed:recent",
  "inf:tasks:board",
  "inf:conversation:last-turn",
  "inf:conversation:state",
  "inf:computers:presence",
] as const satisfies CoreInvokeChannel[];
const RELOAD_READ_SET: ReadonlySet<string> = new Set(RELOAD_READS);

/** The read of a reload whose answer a whole list's push is, as it would be read now. */
const WHOLE_LIST_READS: Partial<Record<string, (typeof RELOAD_READS)[number]>> = {
  "inf:cards": "inf:cards:list",
  "inf:tasks": "inf:tasks:board",
};

/** Whether a board read asks for it without its closed rows, as a phone's reload does (`tasks.board` in src/shared/reads.ts). */
const asksLightBoard = (args: unknown): boolean =>
  Array.isArray(args) && (args[0] as { closed?: unknown } | null)?.closed === false;

/** The heartbeat's own timer: an interval that never keeps the process running. */
function beatOnWallClock(beat: () => void, ms: number): () => void {
  const timer = setInterval(beat, ms);
  timer.unref();
  return () => clearInterval(timer);
}

/**
 * The home's side of the connection (docs/connection.md): the core's
 * requests and pushes served to paired devices over WebSocket. Like the
 * desktop adapter it names no channel - it forwards whatever the contract
 * lets a view ask to `dispatch`, as the captain, and numbers every push from
 * `events` once, so every device sees the same push under the same number.
 */
export function startConnection(options: ConnectionOptions): HomeConnection {
  const { dispatch, events, devices, browsers, policy, localYes } = options;
  // Listening on the device door still follows devices alone.
  const known = controlOff.withBrowsers(devices, browsers);
  // Which kinds of connection the organization's policy leaves open
  // (docs/connection.md, "Who gets in"): with none, nothing is listened for
  // but the local door; with no network kind, only this computer's loopback.
  const allows: RemoteAllows = (kind) =>
    policy === undefined || remoteAllowed(policy.current().effective, kind);
  const remoteOff = () => !someRemoteAllowedBy(allows);
  const networkOff = () => !someRemoteAllowedBy(allows, NETWORK_KINDS);
  /** Whether the policy still admits a device's connection, in its role once welcomed. */
  const admitted = (client: Client): boolean => {
    if (client.local) return true;
    const phone =
      client.browser !== true &&
      isPhone({ system: devices.systemOf(client.device.id) ?? client.helloSystem });
    const device = { phone, onThisMac: client.device.onThisMac };
    return client.role
      ? allowListAdmits(allows, { ...device, role: client.role, route: client.reached })
      : remoteMayConnect(allows, { ...device, kind: client.device.kind }, client.reached);
  };
  const remoteSockets = new Set<Socket>();
  const remoteServers = new Set<NetServer>();
  let remoteEpoch = 0;
  const heartbeatMs = options.heartbeatMs ?? 30_000;
  const beatEvery = options.beatEvery ?? beatOnWallClock;
  const removalGraceMs = options.removalGraceMs ?? 1_000;
  const maxBufferedBytes = options.maxBufferedBytes ?? 32 * 1024 * 1024;
  // Half the limit goes ahead of an answer at most, leaving the other half
  // for the one order that waits in the outbox (`whenClear`) and pushes.
  const pacing = {
    pieceBytes: options.pieceBytes ?? 4 * 1024,
    aheadTrips: options.aheadTrips ?? 2,
    aheadBytes: Math.floor(maxBufferedBytes / 2),
  };
  const onProblem = options.onProblem ?? ((text) => console.warn(`[connection] ${text}`));
  const onCatchUp =
    options.onCatchUp ?? ((catchUp) => console.info(`[connection] ${describeCatchUp(catchUp)}`));
  const homeVersion = options.protocolVersion ?? PROTOCOL_VERSION;
  const viewFloor = options.viewFloor ?? VIEW_FLOOR;
  const homeChanges = options.changes ?? CONTRACT_CHANGES.names;
  const speaks = options.speaks ?? OWN_SPELLING;
  let run: Run | null = null;
  let closed = false;
  let tail = Promise.resolve();
  let nextAsk = FIRST_REQUEST_ID;
  /** Why changes wait while the first mate moves to another computer; null otherwise. */
  let moving: string | null = null;
  const windowAsked = heldAsks<Client>();
  const listeningNow = () => [...(run?.addresses ?? [])];
  const contacts = connectionContacts({ listeningNow, onProblem });
  const { tellSent, tellVersion, tellWork, tellListening, tellView } = contacts;
  const { behind, cut, whoIs } = connectionCuts({
    devices,
    pacing,
    maxBufferedBytes,
    removalGraceMs,
    onProblem,
  });
  /**
   * The newest welcomed connection of a computer that takes work, if any;
   * with `anyVersion`, of one that takes no work too.
   */
  const workClient = (deviceId: string, anyVersion = false): Client | undefined =>
    [...(run?.clients ?? [])]
      .reverse()
      .find(
        (client) =>
          client.device.id === deviceId &&
          client.role === "work" &&
          client.welcomed &&
          !client.nameOnly &&
          (client.takesWork || anyVersion) &&
          !client.closing,
      );
  const listenList = (): Listening => {
    const read = typeof options.address === "function" ? options.address() : options.address;
    const every = Array.isArray(read)
      ? listenOn(read)
      : listenAddresses(typeof read === "string" ? read : undefined);
    const addresses = networkOff() ? every.filter((address) => isLoopback(address)) : every;
    return { key: addresses.join(" "), addresses, identity: "" };
  };
  // A name the welcome could not carry is no name: every device parses it.
  const homeName = (): string | undefined => {
    try {
      const parsed = deviceNameSchema.safeParse(options.name?.());
      return parsed.success ? parsed.data : undefined;
    } catch {
      return undefined;
    }
  };

  const local = options.localDoor;
  const follow = async () => {
    const paired = !closed && !remoteOff() && devices.any();
    // The local door keeps a run going while nothing is paired.
    if (closed || (!paired && !local)) {
      await stop(closed ? CONNECTION_CLOSE.closing : CONNECTION_CLOSE.unpaired);
      return;
    }
    let listed: Listening = { key: "", addresses: [], identity: "" };
    if (paired) {
      try {
        listed = listenList();
      } catch (refusal) {
        onProblem(`not listening: ${(refusal as Error).message}`);
        if (!local) {
          if (run) await stop(CONNECTION_CLOSE.closing);
          return;
        }
      }
    }
    // A new key to show is a new listening run too (`identityTag`).
    if (paired) {
      const identity = devices.identityTag?.() ?? "";
      listed = { ...listed, key: `${listed.key}|${identity}`, identity };
    }
    if (run && run.chosen !== listed.key) {
      // Only the devices' listeners change (`listenChange`). Without the local
      // door, a run left listening nowhere is none.
      await run.listen(listed);
      if (!local && run.servers.length === 0) await stop(CONNECTION_CLOSE.closing);
    }
    if (!run) run = await start(listed);
    controlOff.cutWhatTheListRefuses(run?.clients ?? [], known, cut, localYes);
    controlOff.tellOwnAbilities(run?.clients ?? [], known);
  };
  const reconcile = () => {
    tail = tail
      .then(async () => {
        const was = listeningNow().join(" ");
        try {
          await follow();
        } finally {
          if (listeningNow().join(" ") !== was) tellListening();
        }
      })
      .catch((error) => onProblem(`stopped following pairing: ${(error as Error).message}`));
    return tail;
  };
  // A device whose pairing went is cut in the same call that removed it
  // (docs/devices.md, "Remove"); listening follows on the chain.
  const unsubscribe = devices.subscribe(() => {
    controlOff.cutWhatTheListRefuses(run?.clients ?? [], known, cut, localYes);
    void reconcile();
  });
  // A yes ended or ran out, or the policy began to ask: each window it no longer covers is cut.
  // A browser whose pairing went is cut in the same call that removed it.
  const unsubscribeBrowsers = browsers?.subscribe(() =>
    controlOff.cutWhatTheListRefuses(run?.clients ?? [], known, cut, localYes),
  );
  const stopLocalYes = localYes?.subscribe(() =>
    controlOff.cutWhatTheListRefuses(run?.clients ?? [], known, cut, localYes),
  );
  // A kind the policy no longer allows is cut at once, before listening
  // follows: its sockets close and its devices are dropped mid-connection.
  const stopPolicy = policy?.subscribe(() => {
    if (remoteOff()) {
      remoteEpoch++;
      for (const server of remoteServers) server.close();
    }
    for (const socket of remoteSockets)
      if (remoteOff() || (networkOff() && socketRoute(socket) !== "here")) socket.destroy();
    for (const client of run?.clients ?? []) {
      if (!admitted(client)) {
        client.closing = true;
        client.ws.terminate();
      }
    }
    void reconcile();
  });
  void reconcile();

  async function start(listed: Listening): Promise<Run | null> {
    // The home's own key, read only once devices are listened for: pairing
    // writes nothing, not even that key, until the first link
    // (docs/devices.md). Without the local door it is read at once, as before.
    let homeIdentity: { key: string; cert: string } | null = null;
    const ownIdentity = () => {
      homeIdentity ??= devices.identity();
      return homeIdentity;
    };
    if (!local)
      try {
        ownIdentity();
      } catch (refusal) {
        onProblem(`not listening: ${(refusal as Error).message}`);
        return null;
      }
    let journal = new EventJournal(options.journal ?? DEFAULT_JOURNAL_LIMITS);
    // The bytes of the newest answer to each read a view's reload makes first.
    const reloadWeights = new Map<string, number>();
    const outcomes = new RequestOutcomes();
    // A phone's reload reads the board without its closed rows, which on a long
    // record weighs a fraction of the whole board, so it is weighed apart; a
    // whole board pushed never sets it. A computer's window keeps `reloadWeights`.
    let lightBoardWeight: number | undefined;
    const clients = new Set<Client>();
    const sockets = new WebSocketServer({
      noServer: true,
      clientTracking: false,
      perMessageDeflate: false,
      maxPayload: CONNECTION_MAX_FRAME_BYTES,
    });
    const send = (
      client: Client,
      frame: string,
      about?: FrameAbout,
      encoded?: (text: string) => Buffer,
    ) => {
      if (client.closing || client.ws.readyState !== WebSocket.OPEN) return;
      if (behind(client)) {
        cut(client, CONNECTION_CLOSE.behind, "behind");
        return;
      }
      client.out.send(encoded ? encoded(frame) : frame, undefined, about);
    };
    /** A frame of a phone's catch-up, counted toward it; then, once all is written, its answer. */
    const sendCatchUp = (client: Client, frame: string, about?: FrameAbout) => {
      client.catchUp?.sent(frame);
      send(client, frame, about);
    };
    const settleCatchUp = (client: Client) =>
      client.out.whenAnswered((answered) => client.catchUp?.end(answered));
    // What is happening in a turn now (`isStreamedEvent`), and the
    // computers' readings: outside the numbering, so a stream of them never
    // pushes a dropped view's place out of the journal, and only to the views
    // that read them.
    const sendUnnumbered = (
      channel: string,
      sent: unknown,
      how: (client: Client) => Unnumbered,
    ) => {
      for (const client of clients) {
        if (!client.welcomed || client.role !== "view") continue;
        const mode = how(client);
        if (mode === "none") continue;
        const spelled = channelIn(channel, client.spelling);
        const payload =
          channel === DRAFTS_CHANNEL ? draftFor(sent as CardDraft, client.changes) : sent;
        if (mode === "live") {
          send(client, JSON.stringify({ t: "live", channel: spelled, payload }), "live");
          continue;
        }
        // A view from before the change reads only numbered pushes: the newest
        // number again moves its cursor nowhere, so a replay still has no hole.
        const { seq } = journal;
        const about = { seq, channel, spelling: client.spelling };
        if (seq > 0)
          send(client, JSON.stringify({ t: "push", seq, channel: spelled, payload }), about);
      }
    };
    // Never throws into the core's emit. A push that cannot be written would
    // leave every device with a hole it cannot see, so they all start over.
    const detach = events.subscribe((channel, payload) => {
      const unnumbered =
        channel === "inf:event" && isStreamedEvent(payload as FmEvent)
          ? (client: Client) => client.streamed
          : channel === READINGS_CHANNEL
            ? (client: Client) => client.readings
            : channel === DRAFTS_CHANNEL
              ? (client: Client) => client.drafts
              : null;
      if (unnumbered) {
        try {
          sendUnnumbered(channel, payload, unnumbered);
        } catch (error) {
          onProblem(`could not send ${channel}: ${(error as Error).message}`);
        }
        return;
      }
      try {
        // Kept for catch-up only while something is paired: with nothing
        // paired only the local door's clients, on this computer, dial, and
        // one that dropped reads everything again (docs/connection.md).
        // The phones read Activity again on this stamp alone (`feed-push-stamp.md`).
        const stamp =
          channel === "inf:event" && changesFeed(payload as FmEvent)
            ? ({ changesFeed: true } as const)
            : {};
        const entry = journal.record(
          (seq) => JSON.stringify({ t: "push", seq, channel, payload, ...stamp }),
          channel,
          devices.any() || (browsers?.any() ?? false),
        );
        // A whole list pushed is what a reload would read of it now.
        const read = WHOLE_LIST_READS[channel];
        if (read) reloadWeights.set(read, entry.bytes);
        const terminalSteps = terminalStepFrames(entry, { payload, ...stamp });
        const encoded = encodedOnce();
        for (const client of clients)
          if (client.welcomed && client.role === "view")
            send(
              client,
              phoneNamedPush(
                client,
                channel,
                terminalSteps(
                  cardPushFor(
                    entry,
                    client.spelling,
                    client.cardReads,
                    client.sharedCards,
                    client.actionReads,
                    client.unreadLook,
                  ),
                  client.spelling,
                  terminalReadsOf(client),
                ),
                homeName(),
              ),
              { seq: entry.seq, channel, spelling: client.spelling },
              encoded,
            );
      } catch (error) {
        onProblem(`could not send ${channel}: ${(error as Error).message}`);
        journal = new EventJournal(options.journal ?? DEFAULT_JOURNAL_LIMITS);
        for (const client of clients) cut(client, CONNECTION_CLOSE.behind, "behind");
      }
    });

    // A picture of a page a view watches (docs/connection.md, "Live
    // pushes"): to that connection alone, unnumbered and never kept. While
    // one is still being written, only the newest that comes meanwhile
    // follows, so a slow link shows the page as it is now, never a queue.
    // Answers once this one is written, which a paced watch waits for.
    const showLive = async (client: Client, frame: TaskBrowserFrame): Promise<void> => {
      const writing = client.pictures.get(frame.taskId);
      if (writing) {
        writing.next = frame;
        return;
      }
      if (client.closing || client.ws.readyState !== WebSocket.OPEN) return;
      if (behind(client)) {
        cut(client, CONNECTION_CLOSE.behind, "behind");
        return;
      }
      const slot: { next?: TaskBrowserFrame } = {};
      client.pictures.set(frame.taskId, slot);
      const text = JSON.stringify({
        t: "live",
        channel: channelIn("inf:browser:frame", client.spelling),
        payload: frame,
      });
      await new Promise<void>((written) => {
        client.out.live(text, () => {
          written();
          if (client.pictures.get(frame.taskId) !== slot) return;
          client.pictures.delete(frame.taskId);
          if (slot.next) void showLive(client, slot.next);
        });
      });
    };
    const viewerOf = (client: Client): BrowserViewer => {
      client.viewer ??= {
        show: (frame) => showLive(client, frame),
        // A call's state and speech, in order and never dropped: a missing
        // piece of speech would be heard as a gap (docs/live-voice.md).
        hear: (live) => {
          if (client.closing || client.ws.readyState !== WebSocket.OPEN) return;
          if (behind(client)) {
            cut(client, CONNECTION_CLOSE.behind, "behind");
            return;
          }
          client.out.send(
            JSON.stringify({
              t: "live",
              channel: channelIn("inf:call:live", client.spelling),
              payload: live,
            }),
            undefined,
            callLiveAbout(live),
          );
        },
        onGone: (listener) => client.gone.push(listener),
        get changes() {
          return client.changes;
        },
        get phone() {
          return client.phone === true;
        },
        get browser() {
          return client.browser ? client.device.id : undefined;
        },
      };
      return client.viewer;
    };

    const roleOf = (client: Client, hello: Extract<ClientFrame, { t: "hello" }>): DeviceRole =>
      // A Mac that does both runs its work unless it says it controls.
      hello.as ?? (client.device.kind === "view" ? "view" : "work");

    /**
     * What a view's replay would send, or null when its cursor cannot be
     * caught up: only a view is sent pushes, so only a view catches up on them.
     */
    const replayFor = (
      role: DeviceRole,
      hello: Extract<ClientFrame, { t: "hello" }>,
    ): ReplayEntry[] | null => {
      const missed = hello.cursor && role === "view" ? journal.since(hello.cursor) : null;
      return missed ? replayOf(missed) : null;
    };

    /**
     * What a view's reload would read first, weighed from the newest answer
     * to each this home wrote in this run, or the newest whole list it pushed
     * since; a phone's board by the newest light board answered, never a
     * pushed one. Undefined while any of them has not been written, and a view
     * then replays (docs/connection.md, "Catching up").
     */
    const reloadBytes = (phone: boolean): number | undefined => {
      let total = 0;
      for (const channel of RELOAD_READS) {
        const bytes =
          phone && channel === "inf:tasks:board" ? lightBoardWeight : reloadWeights.get(channel);
        if (bytes === undefined) return undefined;
        total += bytes;
      }
      return total;
    };

    const welcome = (client: Client, hello: Extract<ClientFrame, { t: "hello" }>) => {
      const helloAt = Date.now();
      const role = roleOf(client, hello);
      if (!deviceMayBe(client.device.kind, role)) {
        cut(client, CONNECTION_CLOSE.protocol, `a ${client.device.kind} device is never a ${role}`);
        return;
      }
      client.role = role;
      client.helloSystem = hello.system;
      if (!admitted(client)) {
        client.closing = true;
        client.ws.terminate();
        return;
      }
      if (
        controlOff.mayNoLongerControl(client, known) ||
        controlOff.waitsForLocalYes(
          client,
          localYes,
          options.deviceName?.(client.device.id) ?? client.device.id,
        )
      )
        return controlOff.refuseControl(client, cut, hello.changes);
      // A replay that would weigh more than what a reload reads first reloads instead.
      const replay = replayFor(role, hello);
      // Phone class comes from the kept pairing record, never a later hello's claim;
      // a device paired before systems were kept fixes its class on its first hello.
      const phone =
        role === "view" &&
        client.browser !== true &&
        isPhone({ system: devices.systemOf(client.device.id) ?? hello.system });
      const reload = replay ? reloadBytes(phone) : undefined;
      const missed =
        replay && (reload === undefined || replayBytes(replay) <= reload) ? replay : null;
      client.speaks = hello.protocolVersion;
      client.spelling = spellingFor(readSpellings(hello.spellings), speaks);
      client.appVersion = hello.appVersion;
      client.changes = hello.changes;
      client.unreadLook = unreadLook(hello);
      client.cardReads = cardReadsFor(hello);
      client.sharedCards =
        isPhoneSystem(hello.system) || readsSharedCards(hello.protocolVersion, hello.changes);
      client.actionReads = actionReadsFor(hello);
      client.streamed = unnumberedFor(hello, STREAMED_EVENTS_LIVE);
      client.readings = unnumberedFor(hello, COMPUTER_READINGS_LIVE);
      client.drafts = listsChange(hello.changes, CARD_DRAFTS_CHANGE) ? "live" : "none";
      // From the welcome on, a long frame goes as parts to a device that reads them.
      client.out.parts = readsFrameParts(hello.protocolVersion, hello.changes);
      client.out.callsBetween = readsCallBetweenParts(hello.protocolVersion, hello.changes);
      if (phone) client.out.longestPart = PHONE_PART_BYTES;
      // A view changes things across majors its floor allows; work only on this home's own.
      // A computer viewing from before the floor (its hello says none) reads closed lists
      // strictly, so like work it changes things only on this home's major (INF-1649 review
      // R4, the captain's "Keep version-11 views read-only"); a phone reads them as text.
      const floored =
        role === "view" && (hello.viewFloor !== undefined || isPhoneSystem(hello.system));
      // A local client is this computer's own build at this computer's own
      // home (docs/connection.md, "The local door"): it changes things,
      // whatever version either says.
      client.access = client.local
        ? "full"
        : contractAccess(
            hello.protocolVersion,
            homeVersion,
            floored ? { clientFloor: hello.viewFloor, homeFloor: viewFloor } : undefined,
          );
      const takes = role === "work" && takesWork(hello.protocolVersion, homeVersion);
      // A join hearing the name is welcomed as any connection is, and is
      // nothing more: never that computer in reach, so Devices can tell one
      // whose work never reached this Mac since it joined (docs/devices.md).
      client.nameOnly = role === "work" && hello.nameOnly === true;
      client.takesWork = takes && !client.nameOnly;
      client.phone = phone;
      const name = homeName();
      const takeOverId = devices.takeOver?.() ?? null;
      const frameKey = client.browser ? (browsers?.frameKey?.(client.device.id) ?? null) : null;
      if (client.phone)
        client.catchUp = watchCatchUp({
          lost: hello.cursor ? journal.lost(hello.cursor) : "no-place",
          replay,
          replaying: Boolean(missed),
          weight: replay ? reload : reloadBytes(true),
          remote: client.remote,
          appVersion: hello.appVersion,
          helloAt,
          reads: RELOAD_READS,
          saysShown: listsChange(hello.changes, CATCH_UP_SHOWN_CHANGE),
          tell: onCatchUp,
        });
      sendCatchUp(
        client,
        JSON.stringify({
          t: "welcome",
          protocolVersion: homeVersion,
          epoch: journal.epoch,
          seq: journal.seq,
          catchUp: missed ? "replay" : "reload",
          access: client.access,
          ...(name ? { name } : {}),
          ...(devices.welcomeTargets
            ? { addresses: devices.welcomeTargets(true) }
            : devices.offerTargets
              ? { addresses: devices.offerTargets(true) }
              : {}),
          ...(devices.homeNumber ? { homeNumber: devices.homeNumber() } : {}),
          ...(takeOverId ? { takeOver: takeOverId } : {}),
          ...(client.phone && devices.phoneStandbys ? { standbys: devices.phoneStandbys() } : {}),
          // A computer that runs work takes new work only on this home's own
          // major (docs/helper.md); a view is never sent work.
          ...(role === "work" ? { takesWork: takes } : {}),
          ...(frameKey ? { frameKey } : {}),
          // An update there asks its person, naming both versions (`local-yes`).
          ...(role === "work" && options.appVersion ? { appVersion: options.appVersion } : {}),
          // Where its work runs decides that work's priority there: the home
          // says what its list found, and the computer keeps it on its grant.
          ...(role === "work" && client.device.onThisMac !== undefined
            ? { onHomeMac: client.device.onThisMac }
            : {}),
          ...controlOff.welcomeAbilities(client, hello.changes, known),
          // A view from before one rule for every view still waits to hear this
          // before it asks the wider set.
          ...(role === "view" && !viewHas(hello, EVERY_VIEW_ASKS)
            ? { startedByCommand: true }
            : {}),
          spellings: SPELLINGS,
          ...changeLists(homeChanges),
        }),
      );
      const { spelling } = client;
      for (const { entry, replaced } of missed ?? [])
        sendCatchUp(
          client,
          replaced
            ? replacedFrame(entry.seq, channelIn(REPLACED_PUSH_CHANNEL, client.spelling))
            : phoneNamedPush(
                client,
                entry.channel,
                terminalStepFrames(entry)(
                  cardPushFor(
                    entry,
                    client.spelling,
                    client.cardReads,
                    client.sharedCards,
                    client.actionReads,
                    client.unreadLook,
                  ),
                  client.spelling,
                  terminalReadsOf(client),
                ),
                name,
              ),
          { seq: entry.seq, channel: replaced ? REPLACED_PUSH_CHANNEL : entry.channel, spelling },
        );
      client.welcomed = true;
      if (client.catchUp && !client.catchUp.waiting) settleCatchUp(client);
      if (client.local) return; // The local door is not a paired device.
      if (hello.system || hello.chip || hello.automaticStartup)
        devices.noteSystem?.(client.device.id, {
          ...(hello.system ? { system: hello.system } : {}),
          ...(hello.chip ? { chip: hello.chip } : {}),
          ...(hello.automaticStartup ? { automaticStartup: hello.automaticStartup } : {}),
        });
      if (role === "work" && !client.nameOnly)
        tellVersion(client.device.id, {
          contract: hello.protocolVersion,
          ...(hello.appVersion ? { app: hello.appVersion } : {}),
          takesWork: client.takesWork,
          ...(hello.changes?.length ? { changes: hello.changes } : {}),
          ...(hello.failedUpdate ? { failedUpdate: hello.failedUpdate } : {}),
          ...(hello.systemPackage && hello.canKeepCopy ? { canKeepCopy: true } : {}),
          ...(hello.keepsOwnCopy ? { keepsOwnCopy: true } : {}),
          ...(hello.systemPackage ? { systemPackage: hello.systemPackage } : {}),
          ...(hello.systemPackage && hello.packageKind ? { packageKind: hello.packageKind } : {}),
          ...(hello.build ? { build: hello.build } : {}),
        });
      if (client.takesWork) tellWork({ deviceId: client.device.id, contact: "in-reach" });
      if (role === "view") tellView({ deviceId: client.device.id, contact: "in-reach" });
    };

    // An answer's bytes, kept toward what a reload reads first (`reloadBytes`).
    const weigh = (channel: string, args: unknown, wholeBytes: number) => {
      if (RELOAD_READ_SET.has(channel)) reloadWeights.set(channel, wholeBytes);
      if (channel === "inf:tasks:board" && asksLightBoard(args)) lightBoardWeight = wholeBytes;
    };
    const requestSeams: RequestAnswerSeams = {
      dispatch,
      options,
      homeVersion,
      movingNow: () => moving,
      windowAsked,
      doorEnds,
      askerOf,
      terminalReadsOf,
      send,
      settleCatchUp,
      weigh,
      viewerOf,
      homeName,
      outcomes,
    };
    const answer = (client: Client, asked: Extract<ClientFrame, { t: "invoke" }>) =>
      answerRequest(client, asked, requestSeams);

    // Leave (docs/devices.md): the device asks to come off the list, and
    // pairing's change cuts it as `unpaired` before this returns.
    const leave = (client: Client) => {
      // A client of the local door is on no list, so it has nothing to leave.
      if (client.local) {
        cut(client, CONNECTION_CLOSE.protocol, "nothing to leave");
        return;
      }
      try {
        // A browser is on the browsers list, not the devices list.
        if (client.browser) browsers?.remove(client.device.id);
        else devices.leave(client.device.id);
      } catch (error) {
        onProblem(`a device could not leave: ${(error as Error).message}`);
      }
      cut(client, CONNECTION_CLOSE.unpaired, "unpaired");
    };

    const attach = (
      ws: WebSocket,
      wire: Client["wire"],
      device: PairedDevice,
      viaDoor: boolean,
      remote?: string,
      reached: RemoteRoute = "here",
      browser = false,
    ) => {
      const client: Client = {
        ws,
        wire,
        remote,
        reached,
        device,
        local: viaDoor,
        welcomed: false,
        role: null,
        speaks: "",
        spelling: FIRST_SPELLING,
        appVersion: undefined,
        changes: undefined,
        unreadLook: unreadLook({ protocolVersion: "" }),
        cardReads: {
          updates: false,
          ended: false,
          annotations: false,
          files: false,
          fileOrigins: false,
          fileKinds: false,
          through: false,
          skipped: false,
          places: false,
          liveReads: false,
          answeredByCrewmate: false,
          sent: false,
          planSteps: false,
          askedReplied: false,
        },
        sharedCards: false,
        actionReads: {
          taskAllow: false,
          keepGoing: false,
          secretKeep: false,
          eventScreen: false,
          secretBring: false,
          savedReset: false,
          autoSavedResets: false,
          runCard: false,
          openWrapped: false,
          settingPress: false,
        },
        streamed: "none",
        readings: "none",
        drafts: "none",
        access: "read",
        closing: false,
        out: new Outbox(ws, pacing),
        heart: newHeartbeat(),
        takesWork: false,
        nameOnly: false,
        phone: false,
        ...(browser ? { browser: true } : {}),
        gone: [],
        pictures: new Map(),
        asked: new Map(),
      };
      clients.add(client);
      if (!viaDoor && !known.holds(device.id)) cut(client, CONNECTION_CLOSE.unpaired, "unpaired");
      ws.on("close", () => {
        clients.delete(client);
        client.catchUp?.gone();
        windowAsked.left(client);
        const heard = client.gone;
        client.gone = [];
        client.pictures.clear();
        for (const listener of heard) {
          try {
            listener();
          } catch (error) {
            onProblem(`a watch could not end: ${(error as Error).message}`);
          }
        }
        const waiting = [...client.asked.values()];
        client.asked.clear();
        for (const entry of waiting)
          entry.reject(
            new DeviceOutOfReachError("The connection to that computer went mid-request."),
          );
        const stillHere = [...clients].some(
          (other) => other.device.id === client.device.id && other.welcomed && other.takesWork,
        );
        if (client.welcomed && client.takesWork && !stillHere)
          tellWork({ deviceId: client.device.id, contact: "gone" });
        const stillViewing = [...clients].some(
          (other) =>
            other.device.id === client.device.id &&
            !other.local &&
            other.welcomed &&
            other.role === "view",
        );
        if (client.welcomed && client.role === "view" && !client.local) {
          // One app fewer may move what its apps say together, such as the older of two versions.
          tellView({ deviceId: client.device.id, contact: stillViewing ? "in-reach" : "gone" });
          if (stillViewing && listsChange(client.changes, SIGNED_SECRET_REMOVALS))
            events.emit("inf:secrets:changed", {});
        }
        // What it said of its version holds while any connection of it does.
        if (client.welcomed && client.role === "work" && !client.nameOnly) {
          const newest = [...clients]
            .reverse()
            .find(
              (other) =>
                other.device.id === client.device.id &&
                other.welcomed &&
                other.role === "work" &&
                !other.nameOnly,
            );
          if (!newest) tellVersion(client.device.id, null);
        }
      });
      // The close that follows an error is what removes the client.
      ws.on("error", () => {});
      ws.on("message", (raw, isBinary) => {
        if (client.closing) return;
        if (!client.local && !known.holds(client.device.id)) {
          cut(client, CONNECTION_CLOSE.unpaired, "unpaired");
          return;
        }
        if (controlOff.mayNoLongerControl(client, known, localYes))
          return controlOff.refuseControl(client, cut);
        let frame: ClientFrame;
        try {
          if (isBinary) throw new Error("binary");
          frame = clientFrameSchema.parse(JSON.parse(String(raw)));
        } catch {
          cut(client, CONNECTION_CLOSE.protocol, "malformed frame");
          return;
        }
        if (frame.t === "hello") {
          if (client.welcomed) cut(client, CONNECTION_CLOSE.protocol, "one hello per connection");
          else welcome(client, listedChanges(frame));
        } else if (!client.welcomed) cut(client, CONNECTION_CLOSE.protocol, "hello first");
        else if (frame.t === "leave") leave(client);
        else if (frame.t === "shown") client.catchUp?.shown(frame.ms);
        else if (frame.t === "stage") holdStaged(client, client.role === "view", frame);
        else if (frame.t === "outcome") answerOutcome(client, frame, requestSeams);
        else if (frame.t === "result") {
          // The answer to something the home asked; one it did not ask is ignored.
          const waiting = client.asked.get(Number(frame.id));
          if (!waiting) return;
          client.asked.delete(Number(frame.id));
          if (frame.ok) waiting.resolve(frame.value);
          // A computer's person has not said yes, or said Not now (`local-yes`).
          else if (frame.refusal) waiting.reject(new LocalYesRefusal(frame.refusal));
          else waiting.reject(new Error(frame.error));
        } else void answer(client, frame);
      });
    };

    const refuse = (socket: Duplex, status: string) => {
      socket.end(`HTTP/1.1 ${status}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
    };
    const answerJson = (response: ServerResponse, status: number, body: unknown) => {
      response
        .writeHead(status, {
          "Content-Type": "application/json",
          "Cache-Control": "no-store",
          Connection: "close",
        })
        .end(JSON.stringify(body));
    };
    const pair = (request: IncomingMessage, response: ServerResponse) =>
      answerPair(request, response, { devices, readBody, answerJson, onProblem });
    const fetchApp = (request: IncomingMessage, response: ServerResponse) =>
      answerApp(request, response, { devices, options, readBody, answerJson, tellSent, onProblem });
    // A computer this home asks to build its source gets the committed tree
    // at the commit it runs, with its own key (docs/devices.md, "Matching
    // the home's build"): one gzipped tar made as it is sent, counted as an
    // update's copy is. Never the uncommitted edits, nor another commit.
    const fetchSource = (request: IncomingMessage, response: ServerResponse) =>
      answerSource(request, response, {
        admit: (asked) => devices.admit(asked),
        readBody,
        answerJson,
        source: options.source,
        tellSent,
        onProblem,
      });
    // A device's upgrade proves it by pairing; one on the local door's own
    // listener by the door's key alone, and nothing else is answered there.
    const upgrade = async (
      request: IncomingMessage,
      socket: Duplex,
      head: Buffer,
      door: { open: OpenLocalDoor | null } | null,
    ) => {
      socket.on("error", () => {});
      // A browser always sends an Origin; no web page reaches the home.
      if (request.headers.origin !== undefined || (!door && remoteOff()))
        return refuse(socket, "403 Forbidden");
      if (new URL(request.url ?? "/", "http://home").pathname !== CONNECTION_PATH)
        return refuse(socket, "404 Not Found");
      if (door) {
        // The door's own listener admits by its key alone, never by pairing.
        if (!door.open?.admits(request) || run?.clients !== clients)
          return refuse(socket, "401 Unauthorized");
        sockets.handleUpgrade(request, socket, head, (ws) => {
          doorEnds.set(ws, {
            clientPort: Number(request.socket.remotePort),
            serverPort: Number(request.socket.localPort),
          });
          attach(ws, request.socket, LOCAL_DEVICE, true);
        });
        return;
      }
      let device: PairedDevice | null;
      try {
        device = await devices.admit(request);
      } catch {
        device = null;
      }
      if (remoteOff() || !device || run?.clients !== clients || !devices.holds(device.id))
        return refuse(socket, "401 Unauthorized");
      const admitted = device;
      sockets.handleUpgrade(request, socket, head, (ws) =>
        attach(
          ws,
          request.socket,
          admitted,
          false,
          request.socket.remoteAddress,
          socketRoute(request.socket),
        ),
      );
    };

    // The captain's own command on the door's listener: by the door's key
    // alone, as an upgrade is, and never from a web page.
    const command = (
      request: IncomingMessage,
      response: ServerResponse,
      door: { open: OpenLocalDoor | null },
    ) => {
      const refuse = (status: number, words: string) => {
        request.resume();
        response
          .writeHead(status, { "content-type": "text/plain; charset=utf-8", Connection: "close" })
          .end(`1\nerror: ${words}\ncode: NO_CHANNEL\n`);
      };
      if (request.headers.origin !== undefined)
        return refuse(403, "No web page reaches this door.");
      if (request.method !== "POST") return refuse(405, "The command posts its request.");
      if (!door.open?.admits(request) || !run)
        return refuse(
          401,
          "This key opens nothing now: Infinitary started again since it was read.",
        );
      options.command?.(request, response);
    };

    const bind = (
      host: string,
      at: number,
      door: { open: OpenLocalDoor | null } | null,
      identity: { key: string; cert: string },
    ) =>
      bindConnectionListener({
        host,
        at,
        identity,
        devices: door ? undefined : devices,
        remoteOff,
        ...(door ? {} : { remoteServers, remoteSockets }),
        request: (request, response) => {
          const path = new URL(request.url ?? "/", "https://home").pathname;
          if (door && path === COMMAND_PATH && options.command) command(request, response, door);
          else if (!door && path === PAIR_PATH) void pair(request, response);
          else if (!door && path === FETCH_APP_PATH) void fetchApp(request, response);
          else if (!door && path === FETCH_SOURCE_PATH) void fetchSource(request, response);
          else
            response.writeHead(path === CONNECTION_PATH ? 426 : 404, { Connection: "close" }).end();
        },
        upgrade: (request, socket, head) => void upgrade(request, socket, head, door),
      });

    // The local door: a loopback port the system chooses, so two accounts
    // on one computer each open their own, and its three files.
    let localPart: Run["local"] = null;
    if (local) {
      const held: { open: OpenLocalDoor | null } = { open: null };
      let server: NetServer | null = null;
      try {
        // A key of its own, kept only in memory and new each run: its pin
        // is in the door's folder, and the home's key stays unwritten until
        // the first link.
        const doorIdentity = createKeyIdentity(LOCAL_DOOR_NAME);
        const bound = await bind("127.0.0.1", 0, held, doorIdentity);
        server = bound.server;
        held.open = openLocalDoor(
          local,
          `127.0.0.1:${bound.port}`,
          doorIdentity.cert,
          options.localDoorRun,
        );
        localPart = { server, door: held.open };
        options.localDoorOpened?.();
      } catch (error) {
        server?.close();
        onProblem(`could not open the local door: ${(error as Error).message}`);
      }
    }

    // A beat that fell due while this process was held runs as it wakes, before the event loop has read what the
    // devices sent meanwhile, so a device whose answer waits in its socket would read as silent. The beat judges in
    // `setImmediate`, which runs after the event loop's next read of every socket.
    let judging: ReturnType<typeof setImmediate> | undefined;
    const stopBeat = beatEvery(() => {
      judging ??= setImmediate(() => {
        judging = undefined;
        for (const client of clients) {
          const heard = beat(client.heart, client.wire.bytesRead, client.welcomed);
          if (heard === "silent") {
            // i18n-exempt: the home's log line, which only a developer reads
            onProblem(`cut ${whoIs(client)} as silent: nothing heard for ${heartbeatMs / 1000} s`);
            client.closing = true;
            client.ws.terminate();
          } else if (heard === "no-hello") cut(client, CONNECTION_CLOSE.protocol, "hello first");
          else client.out.mark();
        }
      });
    }, heartbeatMs);
    const stopHeartbeat = () => {
      stopBeat();
      if (judging) clearImmediate(judging);
      judging = undefined;
    };

    // The device listeners by the address each listens on, all at one port.
    let held = new Map<string, NetServer>();
    let heldPort = options.port ?? CONNECTION_PORT;
    let listened: Listened | null = null;
    const started: Run = {
      servers: [],
      chosen: "",
      addresses: [],
      local: localPart,
      clients,
      detach,
      stopHeartbeat,
      browser: (request, socket, head, id) => {
        socket.on("error", () => {});
        // The browser door checked its Origin, Host and key; this checks it is still held.
        if (closed || remoteOff() || !browsers?.holds(id))
          // i18n-exempt: an HTTP status line, which no person reads
          return refuse(socket, "401 Unauthorized");
        sockets.handleUpgrade(request, socket, head, (ws) =>
          attach(
            ws,
            request.socket,
            { id, kind: "view" },
            false,
            request.socket.remoteAddress,
            socketRoute(request.socket),
            true,
          ),
        );
      },
      listen: async (want) => {
        const change = listenChange(listened, want);
        const kept = new Map([...held].filter(([address]) => change.keep.includes(address)));
        for (const [address, server] of held) if (!kept.has(address)) server.close();
        const hadAny = held.size > 0;
        held = kept;
        listened = { addresses: change.keep, identity: want.identity };
        const show = () => {
          started.servers = [...held.values()];
          started.addresses = [...held.keys()].map(
            (address) => `${address.includes(":") ? `[${address}]` : address}:${heldPort}`,
          );
        };
        show();
        started.chosen = want.key;
        // A device that came in on an address still listened on stays; one
        // listened for elsewhere comes back where it is listened for now.
        if (hadAny)
          for (const client of clients)
            if (!client.local && !cameThrough(client.wire.localAddress, change.keep))
              cut(client, CONNECTION_CLOSE.closing, "closing");
        // Every listener shares one port, the one devices already dial.
        if (held.size === 0) heldPort = options.port ?? CONNECTION_PORT;
        const opened = new Map<string, NetServer>();
        const epoch = remoteEpoch;
        try {
          // Read again at each listen: the key `identityTag` names may have changed.
          homeIdentity = null;
          for (const address of change.open) {
            if (remoteOff() || epoch !== remoteEpoch) break;
            const made = await bind(address, heldPort, null, ownIdentity());
            opened.set(address, made.server);
            if (remoteOff() || epoch !== remoteEpoch) {
              for (const server of opened.values()) server.close();
              started.chosen = "";
              return;
            }
            heldPort = made.port;
          }
        } catch (error) {
          for (const server of opened.values()) server.close();
          // Tried again at the next change to what is paired.
          started.chosen = "";
          onProblem(`could not listen: ${(error as Error).message}`);
          return;
        }
        held = new Map(
          want.addresses.flatMap((address) => {
            const server = held.get(address) ?? opened.get(address);
            return server ? [[address, server] as const] : [];
          }),
        );
        listened = { addresses: [...held.keys()], identity: want.identity };
        show();
      },
    };
    await started.listen(listed);
    // Without the local door, a run that could not listen for devices is none.
    if (!localPart && started.servers.length === 0) {
      stopHeartbeat();
      detach();
      sockets.close();
      return null;
    }
    return started;
  }

  async function stop(code: number) {
    const ending = run;
    run = null;
    if (!ending) return;
    ending.detach();
    ending.stopHeartbeat();
    // Stop accepting at once. HTTP requests do not hold quit open; upgraded
    // device sockets get their own bounded close handshake below.
    for (const server of ending.servers) server.close();
    ending.local?.server.close();
    ending.local?.door.close();
    const drained = [...ending.clients].map(
      ({ ws }) =>
        new Promise<void>((resolve) => {
          if (ws.readyState === WebSocket.CLOSED) resolve();
          else ws.once("close", () => resolve());
        }),
    );
    // Writing 1001 is not delivery: exiting now can turn an intentional
    // quit into 1006 (lost) at a busy view. All devices close concurrently;
    // a device that never replies cannot hold quit open indefinitely.
    const deadline = setTimeout(() => {
      for (const client of ending.clients) client.ws.terminate();
    }, 2_000);
    try {
      for (const client of ending.clients) cut(client, code, "closing");
      await Promise.all(drained);
    } finally {
      clearTimeout(deadline);
    }
  }

  /**
   * A live frame to every welcomed device, this computer's own window too;
   * resolves once each is on its way, or after a short wait.
   */
  const liveToAll = async (
    channel: string,
    payload: unknown | ((client: Client) => unknown),
  ): Promise<void> => {
    const sent = [...(run?.clients ?? [])]
      .filter((client) => client.welcomed && !client.closing)
      .map(
        (client) =>
          new Promise<void>((resolve) => {
            try {
              client.out.live(
                JSON.stringify({
                  t: "live",
                  channel: channelIn(channel, client.spelling),
                  payload: typeof payload === "function" ? payload(client) : payload,
                }),
                () => resolve(),
              );
            } catch {
              resolve();
            }
          }),
      );
    await Promise.race([
      Promise.all(sent),
      new Promise((resolve) => setTimeout(resolve, 2_000).unref?.()),
    ]);
  };

  return {
    listening: listeningNow,
    ...contacts.watching,
    localDoor: () => run?.local?.door.address ?? null,
    runningVersions: () => {
      const versions = new Map<string, RunningDeviceVersion>();
      for (const client of run?.clients ?? []) {
        if (!client.welcomed || client.closing || client.nameOnly || !client.role || client.local)
          continue;
        versions.set(JSON.stringify([client.device.id, client.role, client.appVersion ?? null]), {
          deviceId: client.device.id,
          role: client.role,
          version: client.appVersion ?? null,
        });
      }
      return [...versions.values()];
    },
    framing: (deviceId, channel) => {
      const client = workClient(deviceId, false);
      return client ? { id: nextAsk, spelled: channelIn(channel, client.spelling) } : undefined;
    },
    ask: (deviceId, channel, args, askOptions) => {
      const client = workClient(deviceId, askOptions?.anyVersion === true);
      if (!client) return Promise.reject(new DeviceOutOfReachError());
      const id = nextAsk++;
      const frame = () =>
        JSON.stringify({
          t: "invoke",
          id,
          channel: channelIn(channel, client.spelling),
          args: invokeArgs(args),
        });
      let text: string | undefined;
      try {
        if (!askOptions?.secret) text = frame();
      } catch (error) {
        return Promise.reject(error instanceof Error ? error : new Error(String(error)));
      }
      // The computer cuts the link on a longer frame, losing every order on it; this one alone is
      // refused, and its sender keeps what it carried. A secret's order is framed only as it goes.
      const bytes = text === undefined ? 0 : Buffer.byteLength(text, "utf8");
      if (bytes > CONNECTION_MAX_FRAME_BYTES) return Promise.reject(new OrderTooLongError(bytes));
      return new Promise((resolve, reject) => {
        client.asked.set(id, { resolve, reject });
        // An order waits its turn for room rather than piling up behind the
        // others (docs/connection.md, "Pacing and liveness"): many tasks
        // starting at once each send a piece of a file, and together they
        // would pass `maxBufferedBytes` and cut a connection that works.
        client.out.whenClear(() => {
          if (!client.asked.has(id)) return;
          if (behind(client)) {
            client.asked.delete(id);
            reject(new DeviceOutOfReachError());
            cut(client, CONNECTION_CLOSE.behind, "behind");
            return;
          }
          const sent = (error?: Error) => {
            if (!error || !client.asked.has(id)) return;
            client.asked.delete(id);
            reject(new DeviceOutOfReachError());
          };
          if (text !== undefined) {
            client.out.sendOrder(text, sent);
            return;
          }
          // A credential's frame is made only now, never held while it waits its turn.
          let bytes: Buffer;
          try {
            bytes = Buffer.from(frame(), "utf8");
          } catch (error) {
            client.asked.delete(id);
            reject(error instanceof Error ? error : new Error(String(error)));
            return;
          }
          if (client.out.sendSecretOrder(bytes, sent)) return;
          client.asked.delete(id);
          reject(new Error("A credential's order is longer than SECRET_ORDER_MAX_BYTES."));
        });
      });
    },
    viewSupports: (device, change) =>
      windowAsked
        .sendTo(run?.clients, [device, "", null, change])
        .some(({ access, local, phone }) => access === "full" && !local && !phone),
    phoneSupports: (device, change) =>
      windowAsked
        .sendTo(run?.clients, [device, "", null, change])
        .some(({ access, phone }) => access === "full" && phone),
    hold: (why) => {
      moving = why;
    },
    moved: (payload) => liveToAll(HOME_MOVED_LIVE, payload),
    goodbye: () => liveToAll(HOME_GOODBYE_LIVE, {}),
    liveToView: (...args) => {
      const [, channel, payload] = args;
      const windows = windowAsked.sendTo(run?.clients, args);
      for (const client of windows)
        client.out.live(
          JSON.stringify({ t: "live", channel: channelIn(channel, client.spelling), payload }),
        );
      return windows.length > 0;
    },
    routes: () => {
      const addresses = devices.welcomeTargets?.(true) ?? devices.offerTargets?.(true) ?? [];
      const standbys = devices.phoneStandbys?.();
      return liveToAll(HOME_ROUTES_LIVE, (client: Client) => ({
        addresses,
        ...(client.phone && standbys ? { standbys } : {}),
      }));
    },
    settled: () => tail,
    acceptBrowser: (request, socket, head, browserId) => {
      if (!run) {
        socket.destroy();
        return false;
      }
      run.browser(request, socket, head, browserId);
      return true;
    },
    acceptSocket: (socket: Socket) => {
      const target = run?.servers[0];
      // Tailscale's forward carries phones and other computers, never this computer's accounts.
      if (networkOff() || !target || !devices.any()) {
        socket.destroy();
        return false;
      }
      target.emit("connection", socket);
      return true;
    },
    close: async () => {
      closed = true;
      unsubscribe();
      unsubscribeBrowsers?.();
      stopLocalYes?.();
      stopPolicy?.();
      await reconcile();
    },
  };
}
