import { ownChannel } from "@shared/codeNames";
import type { ClientFrame } from "@shared/connection";
import { asksWhileReading } from "@shared/contractFeatures";
import { HOME } from "@shared/deviceNames";
import type { DeviceRole } from "@shared/devices";
import { HOME_MOVE_START_HERE } from "@shared/homeMove";
import {
  CORE_INVOKE_CHANNELS,
  type CoreInvokeChannel,
  invokeContract,
  isWorkInvokeChannel,
  PERSON_HERE_CHANNELS,
} from "@shared/ipc";
import type { BrowserViewer } from "../browser/browserViews";
import type { CoreActor, CoreDispatch } from "../dispatcher";
import { asMade } from "../dispatcher/onceOnDisk";
import type { LoopbackEnds } from "../placed/loopbackCaller";
import { atOnce, inTurns, type Parts } from "../turnParts";
import { whileAnswering } from "./answerNote";
import { automationFor } from "./automationCompatibility";
import { answerAbout } from "./callFrames";
import {
  carriesFileKinds,
  decisionsFor,
  legacyCardSnapshot,
  lookFor,
  pastCardFor,
  threadAnswerFor,
  withoutFileKinds,
} from "./cardCompatibility";
import type { Client } from "./connectionState";
import type { ConnectionOptions, PairedDevice } from "./connectionTypes";
import { grokPicturesFor } from "./grokPicturesCompatibility";
import { answerPieces, type Outcome, refusalText, resultParts } from "./heldAnswers";
import { keptFilesSavedFor } from "./keptFilesCompatibility";
import { liveVoiceCatalogFor } from "./liveVoiceCatalogCompatibility";
import { liveVoiceGeminiListFor } from "./liveVoiceGeminiListCompatibility";
import { liveVoiceSampleFor } from "./liveVoiceSampleCompatibility";
import { liveVoiceSourcesFor } from "./liveVoiceSourcesCompatibility";
import { liveVoiceStyleFor } from "./liveVoiceStyleCompatibility";
import { liveVoiceTriedFor } from "./liveVoiceTriedCompatibility";
import type { FrameAbout } from "./outbox";
import { phoneNamed } from "./phoneNamed";
import { reposFor } from "./projectFileCompatibility";
import type { RequestOutcomes } from "./requestOutcomes";
import { draftsFor } from "./reviewModelDraftCompatibility";
import { secretConsumersFor } from "./secretConsumersCompatibility";
import { readRequest } from "./stagedText";
import { withoutUnreadActions } from "./taskAllow";
import {
  carriesTerminalStep,
  type TerminalStepReads,
  terminalStepFor,
} from "./terminalStepCompatibility";
import { webSearchServicesFor } from "./webSearchServicesCompatibility";

// i18n-exempt: an error for a program, never shown.
const CREW_AT_DOOR_UNREAD = "Infinitary could not tell which program asked, so nothing changed.";

const CORE_CHANNELS = new Set<string>(CORE_INVOKE_CHANNELS);

/**
 * The answers written over the main thread's turns, since they can run to
 * megabytes: a push may leave ahead of one, so only a read whose readers
 * check what they heard while it was under way against it is here
 * (`ReadExecutor`). An answer numbered pushes fold onto, as the board, is not.
 */
const OVER_TURNS = new Set<string>(["inf:tasks:detail"]);

/**
 * The frame that answers request `id`, for a view with its terminal steps as
 * it reads them (`terminalStepFor`): only an answer whose text may hold one
 * is walked, so any other is written once and read no further. A view that
 * names the answer it holds hears only that it stands (`held-answers`).
 */
function* answerParts(
  id: string | number,
  channel: string,
  outcome: Outcome,
  held: string | undefined,
  reads?: TerminalStepReads,
): Parts<{ text: string; wholeBytes: number }> {
  if (!outcome.ok) return refusalText(id, outcome.error);
  let pieces = yield* answerPieces(channel, outcome.value);
  if (reads && pieces.some(carriesTerminalStep)) {
    const value = terminalStepFor(outcome.value, reads);
    if (value !== outcome.value) pieces = yield* answerPieces(channel, value);
  }
  return yield* resultParts(id, pieces, held, outcome.unconfirmed);
}

/** What answering a device's request reaches of the connection's run. */
export type RequestAnswerSeams = {
  dispatch: CoreDispatch;
  options: Pick<ConnectionOptions, "crewAtDoor">;
  homeVersion: string;
  /** Why changes wait while the first mate moves to another computer; null otherwise. */
  movingNow: () => string | null;
  windowAsked: { stray(channel: string, args: unknown, client: Client): boolean };
  doorEnds: Pick<WeakMap<object, LoopbackEnds>, "get">;
  askerOf: (
    device: PairedDevice,
    role: DeviceRole,
    channel: CoreInvokeChannel,
    changes: readonly string[] | undefined,
    version: string,
    phone: boolean,
  ) => CoreActor | null;
  terminalReadsOf: (client: Client) => TerminalStepReads;
  send: (client: Client, frame: string, about?: FrameAbout) => void;
  settleCatchUp: (client: Client) => void;
  /** Keeps an answer's bytes toward what a reload reads first. */
  weigh: (channel: string, args: unknown, wholeBytes: number) => void;
  viewerOf: (client: Client) => BrowserViewer;
  homeName: () => string | undefined;
  /** What became of each request a view named (`request-outcomes`). */
  outcomes: RequestOutcomes;
};

/** A view asks what became of a message whose answer was lost (docs/connection.md, "A message whose answer was lost"). */
export function answerOutcome(
  client: Client,
  asked: Extract<ClientFrame, { t: "outcome" }>,
  { outcomes, send }: Pick<RequestAnswerSeams, "outcomes" | "send">,
): void {
  if (client.role !== "view") return;
  outcomes.tell(client.device.id, asked.of, asked.id, (told) => send(client, told, "result"));
}

/**
 * A device's request (docs/connection.md, "Requests"): read in this home's
 * own spelling, refused or forwarded to the core as the asker its role makes
 * it, and answered as that device reads the answer. The connection's run
 * holds what this reads and hands it over as `RequestAnswerSeams`.
 */
export async function answerRequest(
  client: Client,
  asked: Extract<ClientFrame, { t: "invoke" }>,
  seams: RequestAnswerSeams,
): Promise<void> {
  const {
    dispatch,
    options,
    homeVersion,
    movingNow,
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
  } = seams;
  const settled =
    asked.once && client.role === "view" ? outcomes.take(client.device.id, asked.once) : undefined;
  // Its view was told it never arrived, or it already arrived: carrying it out would do it twice.
  if (settled === null) return;
  // Read in this home's own spelling, whichever the device wrote, with each string sent ahead in place.
  const { frame, refused } = readRequest(client, asked, ownChannel, CORE_CHANNELS);
  // A channel the device made up is never noted (`whileAnswering`).
  const noted = <T>(make: () => T): T => (refused ? make() : whileAnswering(frame.channel, make));
  // Written and sent on this turn, so nothing pushed after an answer was read goes ahead of it,
  // but for the answers whose reader takes that in (`OVER_TURNS`).
  const reply = async (outcome: Outcome, reads?: TerminalStepReads) => {
    let answer: { text: string; wholeBytes: number };
    try {
      const parts = answerParts(frame.id, frame.channel, outcome, frame.held, reads);
      answer = OVER_TURNS.has(frame.channel)
        ? await inTurns(parts, { turn: noted })
        : noted(() => atOnce(parts));
    } catch {
      const error = `The answer to ${frame.channel} could not be sent.`;
      answer = atOnce(answerParts(frame.id, frame.channel, { ok: false, error }, undefined));
    }
    noted(() => {
      settled?.(answer.text);
      if (outcome.ok) weigh(frame.channel, frame.args, answer.wholeBytes);
      send(client, answer.text, answerAbout(frame.channel));
      if (client.catchUp?.answered(frame.channel, answer.text)) settleCatchUp(client);
    });
  };
  if (refused) return reply({ ok: false, error: refused });
  const channel = frame.channel as CoreInvokeChannel;
  const actor = client.role
    ? askerOf(
        client.device,
        client.role,
        channel,
        client.changes,
        client.speaks,
        client.phone || client.browser === true,
      )
    : null;
  if (!actor) {
    return reply({
      ok: false,
      error: isWorkInvokeChannel(channel)
        ? `${channel} is asked only by a computer that runs work.`
        : `${channel} is answered only on ${HOME.the}.`,
    });
  }
  // The first mate is moving to another computer (docs/devices.md,
  // "Moving the first mate"): work asked now is never answered here, so
  // the computer asks it again of the new home, which answers it once;
  // a change from a view is refused, and reads still answer. Start my
  // first mate here again passes: it is how the captain ends a move whose
  // destination never answers.
  const moving = movingNow();
  if (moving) {
    if (actor.kind === "device") return;
    if (invokeContract[channel].effect === "change" && channel !== HOME_MOVE_START_HERE) {
      return reply({ ok: false, error: moving });
    }
  }
  if (actor.kind === "device" && !client.takesWork) {
    return reply({
      ok: false,
      error: `${channel} is work, and a computer on contract ${client.speaks} takes no work from a home on ${homeVersion} until it is updated.`,
    });
  }
  // The version rule (docs/contract.md): outside the window a device
  // reads, and changes nothing until it is updated, but a paired view
  // still says plain words to the first mate (`READ_ONLY_ASKS`).
  if (
    client.access === "read" &&
    invokeContract[channel].effect === "change" &&
    !(client.role === "view" && asksWhileReading(channel, frame.args))
  ) {
    return reply({
      ok: false,
      error: `${channel} changes something, and a device on contract ${client.speaks} only reads from a home on ${homeVersion} until it is updated.`,
    });
  }
  // Only the person at this computer answers its yes: a program the crew
  // started that reached the local door is refused (docs/managed-policy.md,
  // "A yes on this computer").
  if (client.local && PERSON_HERE_CHANNELS.has(channel) && options.crewAtDoor) {
    const ends = doorEnds.get(client.ws);
    const crew = ends ? await options.crewAtDoor(ends) : CREW_AT_DOOR_UNREAD;
    if (crew) return reply({ ok: false, error: crew });
  }
  if (windowAsked.stray(channel, frame.args, client))
    return reply({ ok: true, value: { ok: true } });
  try {
    // A paired view is the captain at another Mac: the same actor the
    // desktop adapter stamps, with the contract's reach as the limit, so
    // the words it types are his own words (the captain's pick, FI3-709).
    // A computer that runs work asks as itself, by the pairing it proved.
    let unconfirmed = false;
    const answer = dispatch(
      channel,
      frame.args,
      actor,
      client.role === "view" ? viewerOf(client) : undefined,
    );
    // A view shows the change made and says the rest. A computer that runs work keeps what
    // it told until the home holds it, so for it an unconfirmed save stays a refusal.
    const answered = await (client.role === "view"
      ? asMade(answer, () => {
          unconfirmed = true;
        })
      : answer);
    const looked = lookFor(
      channel,
      channel.startsWith("inf:cards")
        ? withoutUnreadActions(draftsFor(channel, answered, client.changes), client.actionReads)
        : automationFor(
            channel,
            reposFor(
              channel,
              grokPicturesFor(
                channel,
                webSearchServicesFor(
                  channel,
                  liveVoiceSourcesFor(
                    channel,
                    liveVoiceTriedFor(
                      channel,
                      liveVoiceCatalogFor(
                        channel,
                        liveVoiceStyleFor(
                          channel,
                          liveVoiceSampleFor(
                            channel,
                            liveVoiceGeminiListFor(
                              channel,
                              secretConsumersFor(
                                channel,
                                keptFilesSavedFor(channel, answered, client.changes),
                                client.changes,
                              ),
                              client.changes,
                            ),
                            client.changes,
                          ),
                          client.changes,
                        ),
                        client.changes,
                      ),
                      client.changes,
                    ),
                    client.changes,
                  ),
                  client.changes,
                ),
                client.changes,
              ),
              client.changes,
            ),
            client.changes,
          ),
      client.unreadLook,
    );
    const value = decisionsFor(
      channel,
      pastCardFor(channel, looked, client.changes, client.cardReads.modelEffort),
      client.changes,
    );
    const read =
      channel === "inf:cards:list"
        ? legacyCardSnapshot(value, client.cardReads)
        : threadAnswerFor(channel, value, client.cardReads, client.sharedCards);
    const kinds = phoneNamed(
      client,
      channel,
      client.cardReads.fileKinds || !carriesFileKinds(channel) ? read : withoutFileKinds(read),
      homeName(),
    );
    await reply(
      { ok: true, value: kinds, unconfirmed },
      client.role === "view" ? terminalReadsOf(client) : undefined,
    );
  } catch (error) {
    await reply({ ok: false, error: error instanceof Error ? error.message : String(error) });
  }
}
