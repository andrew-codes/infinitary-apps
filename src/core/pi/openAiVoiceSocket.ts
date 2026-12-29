import { isIP } from "node:net";
import { rootCertificates } from "node:tls";
import { OPENAI_VOICE_ADDRESS } from "@shared/liveVoice";
import { WebSocket } from "ws";
import { assertCustomApiAddresses } from "./customApiPolicy";
import { type CustomApiResolver, lookupAll } from "./customApiTransport";

/**
 * The live voice connection of an OpenAI connection (docs/live-voice.md,
 * "OpenAI"). Only the owner of that connection's key opens one, so the key
 * stays with it, and it goes to the two voice addresses below OpenAI's own
 * API address and nowhere else, under the same network and certificate
 * checks as the connection's other requests.
 */

/** OpenAI's own API address, as a connection to it is saved. */
export const OPENAI_API_URL = OPENAI_VOICE_ADDRESS;

/** The protocol a voice speaks, which is its address under OpenAI's. */
export type OpenAiVoice = { protocol: "live" } | { protocol: "realtime"; model: string };

const CONNECT_MS = 10_000;

/**
 * Opens it with the key in its Authorization header. `standIn` is a stand-in
 * voice's address on this computer, which a packaged app never has.
 */
export async function openOpenAiVoiceSocket(input: {
  voice: OpenAiVoice;
  key: string;
  headers: readonly { name: string; value: string }[];
  resolve?: CustomApiResolver | undefined;
  standIn?: string | undefined;
}): Promise<WebSocket> {
  const { voice } = input;
  const base = input.standIn ?? OPENAI_API_URL.replace(/^http/, "ws");
  const url = new URL(
    voice.protocol === "live"
      ? `${base}/live/sessions`
      : `${base}/realtime?model=${encodeURIComponent(voice.model)}`,
  );
  const headers = {
    ...Object.fromEntries(input.headers.map((header) => [header.name, header.value])),
    // i18n-exempt: an HTTP header
    Authorization: `Bearer ${input.key}`,
  };
  if (input.standIn) return new WebSocket(url, { headers });
  const addresses = [...(await (input.resolve ?? lookupAll)(url.hostname))];
  assertCustomApiAddresses(addresses, "public");
  return new WebSocket(url, {
    headers,
    handshakeTimeout: CONNECT_MS,
    ca: [...rootCertificates],
    // The answers just checked are the ones it connects to, with no second lookup.
    lookup: (_hostname, options, callback) => {
      const answers = addresses.map((address) => ({ address, family: isIP(address) }));
      if (options.all) callback(null, answers);
      else callback(null, answers[0]?.address ?? "", answers[0]?.family ?? 4);
    },
  });
}
