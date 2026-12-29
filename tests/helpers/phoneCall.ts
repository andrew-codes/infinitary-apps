import { VoiceStandIn } from "@core/call/voiceStandIn";
import { contractChange } from "@core/connection/contractChanges";
import { LIVE_VOICE_SOURCES_CHANGE } from "@core/connection/liveVoiceSourcesCompatibility";
import { LIVE_VOICE_CALLS } from "@core/connection/secretConsumersCompatibility";
import type { Core } from "@core/index";
import { CHOICE_ATTACHMENTS } from "@shared/choiceCarried";
import {
  DEFAULT_LIVE_VOICE,
  GROK_VOICE_MODEL,
  LIVE_VOICE_APPROVAL_VERSION,
} from "@shared/liveVoice";
import type { MockProviderServer } from "../e2e/mockProvider";
import { callFinished, callNamed } from "../e2e/scenarios/callFinished";
import { cardHandle, resultOf, seedGrokVoicePicked } from "./liveVoiceHome";

/** How the first mate answers the requests the journey says on a call: each waits until the journey lets it go. */
export const callAsks = ({ call }: { call?: boolean }) => (call ? [callFinished, callNamed] : []);

/** The changes a computer from before calls leaves out of its welcome, with the choice attachments that came before them. */
export const BEFORE_CALLS = [
  contractChange(CHOICE_ATTACHMENTS),
  LIVE_VOICE_CALLS,
  contractChange("calls-offered"),
  LIVE_VOICE_SOURCES_CHANGE,
];

/**
 * The computer's side of the call part (scripts/phone-test-plan.ts; docs/live-voice.md, "From a phone"): the voice a
 * call from the phone opens, standing in for xAI's realtime address, and what the journey has it hear and say. Every
 * answer is fixed, so it shows what the phone and its computer send and draw, never what a real voice says.
 */
export async function startPhoneCall(userData: string, firstMate: MockProviderServer) {
  seedGrokVoicePicked(userData);
  const voice = new VoiceStandIn();
  process.env.INFINITARY_LIVE_VOICE_GROK_URL = await voice.start();
  let controls: ReturnType<typeof phoneCallControls> | undefined;
  return {
    command: (core: Core, command: string, body: () => Promise<string>) => {
      controls ??= phoneCallControls(core, voice, firstMate);
      return controls(command, body);
    },
    stop: () => {
      delete process.env.INFINITARY_LIVE_VOICE_GROK_URL;
      return voice.stop();
    },
  };
}

/** A piece of 16-bit speech as loud as the phone's test tone, against the silence a muted phone sends. */
const loud = (pcm: Buffer) => {
  for (let at = 0; at + 1 < pcm.length; at += 2)
    if (Math.abs(pcm.readInt16LE(at)) > 1_000) return true;
  return false;
};

/** The version the voice was last told for the card in front, as it names it back. */
const versionTold = (voice: VoiceStandIn) =>
  /Version: (\S+)\. /.exec(voice.instructions() ?? "")?.[1] ?? "";

function phoneCallControls(core: Core, voice: VoiceStandIn, firstMate: MockProviderServer) {
  // A first mate's computer from before turns sends a call's words alone, whatever the phone lists.
  const { calls } = core.services;
  const start = calls.start.bind(calls);
  let sendsTurns = true;
  // The turns the phone was sent that still take words: what is said next joins one (src/core/call/callTurns.ts).
  const open = new Set<string>();
  calls.start = (input, listener) =>
    start(input, {
      ...listener,
      ...(sendsTurns ? {} : { turns: false }),
      hear: (live) => {
        if (live.kind === "turn") {
          if (live.turn.closed) open.delete(live.turn.key);
          else open.add(live.turn.key);
        }
        listener.hear(live);
      },
    });
  // The voice's newest go-to, so a later request can read its result.
  let goTo = "";
  const pick = (picked: boolean) => {
    core.services.settings.setLiveVoice({
      ...DEFAULT_LIVE_VOICE,
      pick: picked ? { source: "xai", model: GROK_VOICE_MODEL } : null,
      approvals: { xai: LIVE_VOICE_APPROVAL_VERSION },
    });
    return { picked };
  };
  const state = () => {
    const speech = voice.received
      .filter((sent) => sent.type === "input_audio_buffer.append")
      .map((sent) => Buffer.from(String(sent.audio), "base64"));
    return {
      opened: voice.urls.length,
      closed: voice.closes,
      instructions: voice.instructions() ?? "",
      pieces: speech.length,
      loud: speech.filter(loud).length,
      pressed: resultOf(voice, goTo) ?? "",
      turnOpen: open.size > 0,
    };
  };
  /** Answers one of this part's commands; undefined for any other. */
  return async (command: string, body: () => Promise<string>): Promise<unknown> => {
    switch (command) {
      case "GET call-state":
        return state();
      case "POST call-voice-picked":
        return pick(true);
      case "POST call-voice-unpicked":
        return pick(false);
      // The captain's words, as a provider writes them out: the turn it took them as, then their words, which
      // may change until it is done with them.
      case "POST call-takes":
        voice.takesTurn(await body());
        return state();
      case "POST call-writes": {
        const { words, item } = JSON.parse(await body()) as { words: string; item: string };
        voice.writes(words, item);
        return state();
      }
      case "POST call-heard": {
        const { words, item } = JSON.parse(await body()) as { words: string; item: string };
        voice.hears(words, item);
        return state();
      }
      case "POST call-say": {
        const { words, seconds } = JSON.parse(await body()) as { words: string; seconds?: number };
        voice.say(words, seconds);
        return state();
      }
      case "POST call-talk-over":
        voice.talkOver();
        return state();
      case "POST call-ask":
        voice.askForWork(await body());
        return state();
      // Asked aloud for it, the voice picks the card with this title from the cards list and goes to it by its handle, as a real voice does.
      case "POST call-go-to": {
        const title = await body();
        const handle = cardHandle(voice, title);
        if (!handle) throw new Error(`The cards list names no card titled "${title}"`);
        voice.hears(`Show me ${title}`);
        goTo = voice.press("cards.go-to", handle);
        return state();
      }
      // The whole of a request whose first part went at a pause.
      case "POST call-finish":
        voice.askForWork(await body(), true);
        return state();
      case "POST call-press":
        voice.press("card.press", undefined, {
          button: await body(),
          version: versionTold(voice),
        });
        return state();
      case "GET call-held":
        return { held: firstMate.heldThreadAnswers() };
      case "POST call-answer":
        firstMate.releaseThreadAnswer();
        return state();
      case "POST call-without-turns":
        sendsTurns = false;
        return state();
      case "POST call-with-turns":
        sendsTurns = true;
        return state();
      case "POST call-hang-up":
        voice.hangUp();
        return state();
      // A second card beside the join's own, so the captain can look at another one during a call.
      case "POST call-card":
        core.services.supervisor.addFirstmateCard({
          id: "phone-call-card",
          title: "Name the harbour",
          body: "<p>Two names fit the new harbour.</p>",
          actions: [{ id: "ok", label: "Use it", default: true }],
        });
        return { title: "Name the harbour" };
    }
  };
}
