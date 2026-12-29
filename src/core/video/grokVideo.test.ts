import { readFileSync } from "node:fs";
import { createServer, type IncomingHttpHeaders } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { collectGrokVideo, type GrokVideoRequest, runGrokVideo } from "./grokVideo";

/**
 * The Grok clip request the approved video plan names: one request that
 * starts a clip, asked for by its id until it is made, then fetched without
 * the sign-in. Checked against a stand-in xAI on this computer that answers
 * as xAI's published video interface does.
 */

const CLIP = readFileSync(join(__dirname, "../../../tests/fixtures/demo/moving-box.mp4"));

type Seen = { method: string; path: string; headers: IncomingHttpHeaders; body: string };
type Answer = { status: number; body: unknown } | "clip" | "hang-up";

const servers: { close: () => void }[] = [];
afterEach(() => {
  for (const server of servers.splice(0)) server.close();
});

/** A stand-in xAI: answers each request with what `answer` says, and records it. */
async function xai(answer: (seen: Seen, base: string) => Answer) {
  const seen: Seen[] = [];
  let base = "";
  const server = createServer((request, response) => {
    let body = "";
    request.on("data", (chunk) => {
      body += chunk;
    });
    request.on("end", () => {
      const one = {
        method: request.method ?? "",
        path: request.url ?? "",
        headers: request.headers,
        body,
      };
      seen.push(one);
      const said = answer(one, base);
      if (said === "hang-up") return request.socket.destroy();
      if (said === "clip")
        return response.writeHead(200, { "content-type": "video/mp4" }).end(CLIP);
      response.writeHead(said.status, { "content-type": "application/json" });
      response.end(JSON.stringify(said.body));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  servers.push(server);
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const posts = () => seen.filter((one) => one.method === "POST");
  return { seen, posts, url: `${base}/v1` };
}

function runtime(oauth = true) {
  return {
    isUsingOAuth: (provider: string) => oauth && provider === "xai",
    getAuth: async () => ({ auth: { apiKey: "xai-oauth-access", headers: {} } }),
  } as unknown as Parameters<typeof runGrokVideo>[0]["runtime"];
}

const REQUEST: GrokVideoRequest = {
  model: "full",
  prompt: "Waves on a dark beach",
  seconds: 6,
  quality: "480p",
  sound: false,
  shape: "16:9",
};

const STARTED = { status: 200, body: { request_id: "req-1" } };
const PENDING = { status: 202, body: { status: "pending", progress: 40 } };
/** A made 6-second 480p clip: $0.48 in xAI's ticks, ten billion to a dollar. */
const made = (base: string) => ({
  status: 200,
  body: {
    status: "done",
    video: { url: `${base}/clip.mp4`, duration: 6, respect_moderation: true },
    usage: { cost_in_usd_ticks: 4_800_000_000 },
  },
});

/** A clock the waits move, so ten minutes pass at once. */
function clock() {
  let at = 0;
  return {
    now: () => at,
    sleep: async (ms: number) => {
      at += ms;
    },
  };
}

describe("runGrokVideo", () => {
  it("starts one clip, waits for it and fetches it without the sign-in", async () => {
    let asked = 0;
    const { seen, posts, url } = await xai(({ method, path }, base) => {
      if (method === "POST") return STARTED;
      if (path === "/clip.mp4") return "clip";
      asked += 1;
      return asked < 3 ? PENDING : made(base);
    });
    const outcome = await runGrokVideo({ runtime: runtime(), url, ...clock() }, REQUEST);
    expect(outcome.clip?.equals(CLIP)).toBe(true);
    expect(outcome.requestId).toBe("req-1");
    expect(outcome.usage).toEqual({ cost: 0.48, costSource: "reported" });
    expect(posts()).toHaveLength(1);
    expect(posts()[0]?.path).toBe("/v1/videos/generations");
    expect(posts()[0]?.headers.authorization).toBe("Bearer xai-oauth-access");
    expect(JSON.parse(posts()[0]?.body ?? "")).toEqual({
      model: "grok-imagine-video-1.5",
      prompt: "Waves on a dark beach",
      duration: 6,
      resolution: "480p",
      generate_audio: false,
      aspect_ratio: "16:9",
    });
    expect(seen.at(-1)?.path).toBe("/clip.mp4");
    expect(seen.at(-1)?.headers.authorization).toBeUndefined();
  });

  it("sends a starting still as a data address and leaves the shape to it", async () => {
    const { posts, url } = await xai(() => ({ status: 403, body: {} }));
    await runGrokVideo(
      { runtime: runtime(), url },
      {
        ...REQUEST,
        model: "lite",
        still: { mimeType: "image/png", data: "aGk=" },
      },
    );
    const body = JSON.parse(posts()[0]?.body ?? "") as Record<string, unknown>;
    expect(body.model).toBe("grok-imagine-video-1.5-lite");
    expect(body.image).toEqual({ url: "data:image/png;base64,aGk=" });
    expect(body).not.toHaveProperty("aspect_ratio");
  });

  it("sends nothing on an API-key sign-in", async () => {
    const { seen, url } = await xai(() => STARTED);
    expect(await runGrokVideo({ runtime: runtime(false), url }, REQUEST)).toEqual({
      failure: "sign-in",
    });
    expect(seen).toEqual([]);
  });

  it("reads each refusal, and never sends a start again", async () => {
    const zeroRetention = {
      code: "invalid-argument",
      error: "Zero Data Retention teams must provide output.upload_url for video generation.",
    };
    const answers: [Answer, string][] = [
      [{ status: 400, body: zeroRetention }, "retention"],
      [{ status: 400, body: { error: "xAI's own words" } }, "unsupported"],
      [{ status: 401, body: {} }, "sign-in"],
      [{ status: 403, body: {} }, "plan"],
      [{ status: 429, body: {} }, "limited"],
      [{ status: 402, body: {} }, "limited"],
      [{ status: 503, body: {} }, "unclear"],
      [{ status: 200, body: {} }, "unclear"],
      ["hang-up", "unclear"],
    ];
    for (const [answer, failure] of answers) {
      const { posts, url } = await xai(() => answer);
      expect(await runGrokVideo({ runtime: runtime(), url }, REQUEST)).toEqual({ failure });
      expect(posts()).toHaveLength(1);
    }
  });

  it("answers with the request's id after ten minutes, and that id collects the same clip", async () => {
    let ready = false;
    const { posts, url } = await xai(({ method, path }, base) => {
      if (method === "POST") return STARTED;
      if (path === "/clip.mp4") return "clip";
      return ready ? made(base) : PENDING;
    });
    const time = clock();
    const first = await runGrokVideo({ runtime: runtime(), url, ...time }, REQUEST);
    expect(first).toEqual({ requestId: "req-1", waiting: "making" });
    expect(time.now()).toBe(600_000);
    ready = true;
    const later = await collectGrokVideo({ runtime: runtime(), url, ...time }, "req-1");
    expect(later.clip?.equals(CLIP)).toBe(true);
    expect(posts()).toHaveLength(1);
  });

  it("reads a clip xAI ended as refused, failed or no longer known, with what it cost", async () => {
    const usage = { cost_in_usd_ticks: 4_800_000_000 };
    const cost = { usage: { cost: 0.48, costSource: "reported" } };
    const ends: [Answer, Record<string, unknown>][] = [
      [
        {
          status: 200,
          body: { status: "done", video: { url: "", respect_moderation: false }, usage },
        },
        { failure: "refused", ...cost },
      ],
      [
        { status: 200, body: { status: "failed", error: { code: "invalid_argument" } } },
        { failure: "refused" },
      ],
      [
        { status: 200, body: { status: "failed", error: { code: "internal_error" } } },
        { failure: "failed" },
      ],
      [{ status: 404, body: {} }, { failure: "unknown" }],
      // A refusal of the request itself lasts, so it is no video still being made.
      [{ status: 400, body: {} }, { failure: "unknown" }],
      [{ status: 410, body: {} }, { failure: "unknown" }],
      // A made clip at an address that is not xAI's own is never fetched.
      [
        {
          status: 200,
          body: { status: "done", video: { url: "https://x.ai.example.com/clip.mp4" }, usage },
        },
        { failure: "undelivered", ...cost },
      ],
    ];
    for (const [answer, outcome] of ends) {
      const { url } = await xai(({ method }) => (method === "POST" ? STARTED : answer));
      expect(await runGrokVideo({ runtime: runtime(), url, ...clock() }, REQUEST)).toEqual({
        requestId: "req-1",
        ...outcome,
      });
    }
  });

  // The plan's step 5, "a later call collects the same clip": only xAI's own word makes one still being made.
  it.each([401, 402, 403, 408, 425, 429, 503])(
    "keeps a request whose reading met a passing %i, saying only that xAI was not asked",
    async (status) => {
      const { url } = await xai(({ method }) =>
        method === "POST" ? STARTED : { status, body: {} },
      );
      expect(await runGrokVideo({ runtime: runtime(), url, ...clock() }, REQUEST)).toEqual({
        requestId: "req-1",
        waiting: "unasked",
      });
    },
  );

  it("says a video is made, with its cost, when its file could not be fetched", async () => {
    const { url } = await xai(({ method, path }, base) => {
      if (method === "POST") return STARTED;
      return path === "/clip.mp4" ? { status: 503, body: {} } : made(base);
    });
    expect(await runGrokVideo({ runtime: runtime(), url, ...clock() }, REQUEST)).toEqual({
      requestId: "req-1",
      waiting: "made",
      usage: { cost: 0.48, costSource: "reported" },
    });
  });

  it("names the request to its caller before the wait, so a stopped call can still be collected", async () => {
    const { seen, posts, url } = await xai(({ method }) => (method === "POST" ? STARTED : PENDING));
    const stop = new AbortController();
    const heard: { id: string; after: string[] }[] = [];
    const outcome = await runGrokVideo({ runtime: runtime(), url, ...clock() }, REQUEST, {
      signal: stop.signal,
      onStarted: (id) => {
        heard.push({ id, after: seen.map((one) => one.method) });
        stop.abort();
      },
    });
    expect(heard).toEqual([{ id: "req-1", after: ["POST"] }]);
    expect(outcome).toMatchObject({ requestId: "req-1", waiting: expect.any(String) });
    expect(posts()).toHaveLength(1);
  });
});
