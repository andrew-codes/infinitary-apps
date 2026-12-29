import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { MediaProbe } from "../../src/core/pi/cardImages";
import type { ModelRuntime } from "../../src/core/pi/types";
import { GROK_USAGE_URL } from "../../src/core/quota/providers/grok";
import type { SessionBinding } from "../../src/core/session/session";
import { consumerConfigMessage, grpcWebOkBody } from "../support/grpcWebEncoder";

/**
 * A stand-in xAI for the crew's videos (docs/video-generation.md): its video
 * API and Grok's meter behind one `fetch`, each account known by the token
 * its sign-in sends, answering in the shapes xAI answered one live 6-second
 * request on 2026-12-26 and the meter's own wire format.
 */

/** A real 3-second MP4, 480 x 270. */
export const CLIP = readFileSync(join(__dirname, "../fixtures/demo/moving-box.mp4"));

/** xAI's cost for a 6-second 480p clip, $0.48, in its ticks. */
const TICKS = 4_800_000_000;

export type Post = { account: string; body: Record<string, unknown> };

export function grokVideoWorld(
  over: {
    /** The credits an account's meter shows as left; undefined for a meter that refuses. */
    left?: (account: string) => number | undefined;
    /** What xAI says to a new request: its id, or a refusal's status. */
    start?: (post: Post) => { id: string } | { status: number; body?: unknown };
    /** Whether a request's clip is made, asked at each reading. */
    made?: (id: string) => boolean;
    /** The refusal xAI answers a reading with; undefined for none. */
    refuses?: (id: string) => number | undefined;
  } = {},
) {
  const posts: Post[] = [];
  const readings: string[] = [];
  const answer = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { "content-type": "application/json" },
    });
  const send = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    const account = (new Headers(init?.headers).get("authorization") ?? "").replace("Bearer ", "");
    if (url.href === GROK_USAGE_URL) {
      const left = over.left ? over.left(account) : 71;
      if (left === undefined) return answer(503, {});
      return new Response(
        new Uint8Array(grpcWebOkBody(consumerConfigMessage({ percentUsed: 100 - left }))),
        { headers: { "content-type": "application/grpc-web+proto", "grpc-status": "0" } },
      );
    }
    if (url.pathname === "/v1/videos/generations") {
      const post = { account, body: JSON.parse(String(init?.body)) as Record<string, unknown> };
      posts.push(post);
      const said = over.start?.(post) ?? { id: `req-${posts.length}` };
      return "id" in said ? answer(200, { request_id: said.id }) : answer(said.status, said.body);
    }
    if (url.pathname.startsWith("/v1/videos/")) {
      const id = decodeURIComponent(url.pathname.slice("/v1/videos/".length));
      readings.push(id);
      const refusal = over.refuses?.(id);
      if (refusal !== undefined) return answer(refusal, {});
      if (over.made && !over.made(id)) return answer(202, { status: "pending", progress: 10 });
      return answer(200, {
        status: "done",
        video: { url: `https://vidgen.x.ai/${id}.mp4`, duration: 6, respect_moderation: true },
        usage: { cost_in_usd_ticks: TICKS },
      });
    }
    if (url.hostname === "vidgen.x.ai") return new Response(new Uint8Array(CLIP));
    throw new Error(`the stand-in xAI was asked for ${url.href}`);
  }) as typeof fetch;
  return { fetch: send, posts, readings };
}

/** A Grok sign-in whose token is its account's id; `apiKey` for one that bills in dollars. */
export function grokBinding(accountId: string, apiKey = false): SessionBinding {
  return {
    backend: "pi",
    accountId,
    runtime: {
      isUsingOAuth: () => !apiKey,
      getAuth: async () => ({ auth: { apiKey: accountId, headers: {} } }),
    } as unknown as ModelRuntime,
  };
}

/** A clock its waits move, so ten minutes pass at once. */
export function videoClock(at = Date.UTC(2026, 11, 26)) {
  const clock = {
    at,
    now: () => clock.at,
    sleep: async (ms: number) => {
      clock.at += ms;
    },
  };
  return clock;
}

/** What the app's decoder answers for `CLIP`, its stills a real JPEG. */
export const playsClip: MediaProbe = async ({ stills }) => ({
  ok: true,
  width: 480,
  height: 270,
  durationMs: 3000,
  ...(stills
    ? {
        stills: Array.from({ length: 3 }, () =>
          readFileSync(join(__dirname, "../fixtures/viewable/moving-box.jpg")).toString("base64"),
        ),
      }
    : {}),
});
