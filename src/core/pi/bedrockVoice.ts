import {
  BedrockRuntimeClient,
  InvokeModelWithBidirectionalStreamCommand,
  type InvokeModelWithBidirectionalStreamOutput,
} from "@aws-sdk/client-bedrock-runtime";
import { fromIni } from "@aws-sdk/credential-provider-ini";
import { NOVA_VOICE_REGIONS } from "@shared/liveVoice";
import { computerRoots } from "../trustedRoots";
import { bedrockEndpoint, savedBedrockAddress } from "./bedrock";
import { bedrockProfileFailure } from "./bedrockProfile";

/**
 * The AWS account's own two-way stream for Nova Sonic (docs/live-voice.md,
 * "Nova Sonic"), signed here with the account's AWS profile, as its other
 * requests are, so no credential leaves this module.
 */

const NOVA_REGIONS: ReadonlySet<string> = new Set(NOVA_VOICE_REGIONS);

/** One message of the stream, as Bedrock carries it in either direction. */
export type NovaEvent = Record<string, Record<string, unknown>>;

/** Opens one stream: what is sent goes in as it is made, and the answer is what comes back. */
export type ConnectNova = (sent: AsyncIterable<NovaEvent>) => Promise<AsyncIterable<NovaEvent>>;

export type BedrockVoicePlace = { region: string; profile: string };

/**
 * Where an account's saved settings let it open a Nova stream, if anywhere:
 * AWS takes a signed two-way stream, so an account with only a Bedrock key
 * has none, and an organization's address is approved for its own requests.
 */
export function bedrockVoicePlace(
  env: Record<string, string> | undefined,
): BedrockVoicePlace | undefined {
  const region = env?.AWS_REGION;
  const profile = env?.AWS_PROFILE;
  const saved = savedBedrockAddress(env);
  if (!region || !profile || !saved || saved.address || !NOVA_REGIONS.has(region)) return;
  return { region, profile };
}

/** Why an account's saved settings open no Nova stream (`LiveVoiceLock`). */
export type BedrockVoiceMiss = "no-profile" | "region" | "custom-address";

/**
 * Why `bedrockVoicePlace` finds no place for an account whose saved settings
 * it can read: no AWS profile (a Bedrock key alone), an organization's own
 * address, or a region Nova Sonic is not served from.
 */
export function bedrockVoiceMiss(
  env: Record<string, string> | undefined,
): BedrockVoiceMiss | undefined {
  if (!env || bedrockVoicePlace(env)) return undefined;
  if (!env.AWS_PROFILE) return "no-profile";
  if (savedBedrockAddress(env)?.address) return "custom-address";
  if (env.AWS_REGION && !NOVA_REGIONS.has(env.AWS_REGION)) return "region";
  return undefined;
}

async function* asChunks(sent: AsyncIterable<NovaEvent>) {
  const encoder = new TextEncoder();
  for await (const event of sent)
    yield { chunk: { bytes: encoder.encode(JSON.stringify({ event })) } };
}

async function* asEvents(
  answer: Promise<AsyncIterable<InvokeModelWithBidirectionalStreamOutput>>,
  done: () => void,
): AsyncGenerator<NovaEvent> {
  const decoder = new TextDecoder();
  try {
    for await (const piece of await answer) {
      const bytes = piece.chunk?.bytes;
      if (bytes) {
        const event = (JSON.parse(decoder.decode(bytes)) as { event?: NovaEvent }).event;
        if (event) yield event;
        continue;
      }
      const failed = Object.values(piece).find((value) => value instanceof Error);
      if (failed) throw failed;
    }
  } finally {
    done();
  }
}

/**
 * Why AWS would not open the stream, in the words the call reads: the HTTP
 * status a provider's refusal carries, or that it refused the request itself.
 */
function refusal(error: unknown): Error {
  const status = (error as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode;
  const name = error instanceof Error ? error.name : "";
  if (name.startsWith("BedrockProfile"))
    // i18n-exempt: never shown; the call reads its status alone
    return new Error("401 the AWS sign-in could not be used");
  return new Error(status ? `${status} ${name}` : name, { cause: error });
}

/**
 * Opens a stream. AWS's client answers only with the voice's first words,
 * which may wait for the person's, so a stream counts as open once AWS
 * accepts the request, or has not refused it in this long.
 */
const ANSWER_MS = 5_000;

export function connectNova(
  place: BedrockVoicePlace,
  model: string,
  standIn?: string,
): ConnectNova {
  const endpoint = bedrockEndpoint(place.region, standIn);
  return async (sent) => {
    const client = new BedrockRuntimeClient({
      region: place.region,
      endpoint,
      maxAttempts: 1,
      credentials: async () => {
        try {
          return await fromIni({ profile: place.profile, ignoreCache: true })();
        } catch (cause) {
          throw bedrockProfileFailure(cause);
        }
      },
      requestHandler: {
        disableConcurrentStreams: true,
        nodeHttp2ConnectOptions: endpoint.startsWith("https:") ? { ca: computerRoots() } : {},
      },
    });
    // Destroying the client leaves a two-way stream open; only its abort ends one.
    const stream = new AbortController();
    const end = () => {
      stream.abort();
      client.destroy();
    };
    let accepted: () => void = () => {};
    const open = new Promise<void>((resolve) => {
      accepted = resolve;
    });
    client.middlewareStack.add(
      (next) => async (args) => {
        const result = await next(args);
        if ((result.response as { statusCode?: number }).statusCode === 200) accepted();
        return result;
      },
      { step: "deserialize", priority: "low" },
    );
    const answer = client
      .send(
        new InvokeModelWithBidirectionalStreamCommand({ modelId: model, body: asChunks(sent) }),
        { abortSignal: stream.signal },
      )
      .then(
        ({ body }) => {
          // i18n-exempt: never shown; the call reads it as a stream that failed
          if (!body) throw new Error("no stream");
          return body;
        },
        (error) => {
          throw refusal(error);
        },
      );
    // A call that ends before it reads the stream leaves this refusal unread.
    answer.catch(() => {});
    const timer = setTimeout(accepted, ANSWER_MS);
    try {
      await Promise.race([answer, open]);
    } catch (error) {
      end();
      throw error;
    } finally {
      clearTimeout(timer);
    }
    return asEvents(answer, end);
  };
}
