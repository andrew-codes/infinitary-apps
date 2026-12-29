import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { downloadUpdate, UpdateChecksumProblem } from "./updateDownload";
import { githubTwin, worthMoving } from "./updateSource";

// The approved plan "app updates on networks that reach Cloudflare badly": an
// update that crawls, stalls or cannot reach our host finishes from GitHub's
// copy, and only a file matching our feed's checksum is ever kept.

const NAME = "infinitary-0.8.22-linux-x86_64.AppImage";
const HOST = `https://downloads.getinfinitary.com/releases/v0.8.22/${NAME}`;
const GITHUB = `https://github.com/infinitary-labs/infinitary-apps/releases/download/v0.8.22/${NAME}`;

/** The published file, which a crawl of `CRAWL` bytes a second takes 750 seconds to send. */
const FILE = Buffer.alloc(300_000, "the published build ");
const CRAWL = 400;
/** What a speed test is sent: more than it asks for, as from a server that ignores the range. */
const TEST_BODY = Buffer.alloc(4_000_000);
const ALTERED = Buffer.from(FILE);
ALTERED[5] = 0;
const SHA256 = createHash("sha256").update(FILE).digest("hex");

/** How a place answers one download. */
type Answer = "whole" | "altered" | "crawls" | "stalls" | "unreachable" | "refuses" | "breaks off";
const ANSWERS: Answer[] = [
  "whole",
  "altered",
  "crawls",
  "stalls",
  "unreachable",
  "refuses",
  "breaks off",
];

beforeEach(() => {
  vi.useFakeTimers({
    toFake: ["setInterval", "clearInterval", "setTimeout", "clearTimeout", "performance"],
  });
});
afterEach(() => {
  vi.useRealTimers();
});

/** A body sending `perSecond` bytes each second until it has sent `bytes`. */
function paced(bytes: Buffer, perSecond: number, signal: AbortSignal | null | undefined) {
  let sent = 0;
  let timer: ReturnType<typeof setInterval>;
  return new ReadableStream<Uint8Array>({
    start(controller) {
      timer = setInterval(() => {
        if (perSecond === 0) return;
        controller.enqueue(new Uint8Array(bytes.subarray(sent, sent + perSecond)));
        sent += perSecond;
        if (sent >= bytes.length) {
          clearInterval(timer);
          controller.close();
        }
      }, 1000);
      signal?.addEventListener("abort", () => {
        clearInterval(timer);
        controller.error(signal.reason);
      });
    },
    cancel: () => clearInterval(timer),
  });
}

function answer(how: Answer, signal: AbortSignal | null | undefined): Response {
  const headers = { "content-length": String(FILE.length) };
  switch (how) {
    case "whole":
      return new Response(new Uint8Array(FILE), { headers });
    case "altered":
      return new Response(new Uint8Array(ALTERED), { headers });
    case "crawls":
      return new Response(paced(FILE, CRAWL, signal), { headers });
    case "stalls":
      return new Response(paced(FILE, 0, signal), { headers });
    case "refuses":
      return new Response("unavailable", { status: 503 });
    case "unreachable":
      throw new TypeError("fetch failed");
    case "breaks off":
      return new Response(
        new ReadableStream({
          start(controller) {
            controller.enqueue(new Uint8Array(FILE.subarray(0, 1000)));
          },
          pull(controller) {
            controller.error(new TypeError("terminated"));
          },
        }),
        { headers },
      );
  }
}

/**
 * Lets the download run until it waits on the clock alone: no file request
 * under way for several turns, since each one's end can start the next.
 */
async function settled() {
  for (let quiet = 0; quiet < 10; ) {
    await new Promise((resolve) => setImmediate(resolve));
    quiet = process.getActiveResourcesInfo().some((name) => name.startsWith("FSReq"))
      ? 0
      : quiet + 1;
  }
}

/**
 * Runs one update with each place's answers in turn, the last one repeating;
 * `speeds` is each place's bytes a second in a speed test. Time passes only
 * as the download waits, up to `limitSeconds`; one still waiting then has
 * both places fail, so nothing of it runs on.
 */
async function update(options: {
  host: Answer[];
  github: Answer[];
  speeds?: { host?: number; github?: number };
  limitSeconds?: number;
}) {
  const file = join(scratchDir("inf-update-source-"), NAME);
  const asked: string[] = [];
  const started = performance.now();
  const turns = { host: 0, github: 0 };
  const over = new AbortController();
  const fetchImpl = (async (input: string, init: RequestInit) => {
    const place = input === HOST ? "host" : "github";
    if (input !== HOST && input !== GITHUB) throw new Error(`an address nobody named: ${input}`);
    over.signal.throwIfAborted();
    const signal = init.signal ? AbortSignal.any([init.signal, over.signal]) : over.signal;
    const range = new Headers(init.headers).get("range");
    const seconds = Math.round((performance.now() - started) / 1000);
    asked.push(`${seconds}s ${place}${range ? ` ${range}` : ""}`);
    if (range)
      return new Response(paced(TEST_BODY, options.speeds?.[place] ?? 1_000_000, signal), {
        status: 206,
      });
    const answers = options[place];
    const how = answers[Math.min(turns[place]++, answers.length - 1)] as Answer;
    return answer(how, signal);
  }) as unknown as typeof fetch;
  let outcome: "kept" | "waiting" | Error = "waiting";
  const done = downloadUpdate(fetchImpl, { url: HOST, sha256: SHA256 }, file).then(
    () => {
      outcome = "kept";
    },
    (error: Error) => {
      outcome = error;
    },
  );
  const limit = started + (options.limitSeconds ?? 120) * 1000;
  await settled();
  while (outcome === "waiting" && performance.now() < limit) {
    await vi.advanceTimersByTimeAsync(1000);
    await settled();
  }
  const run = { outcome: outcome as "kept" | "waiting" | Error, asked: [...asked], file };
  over.abort(new TypeError("terminated"));
  await done;
  return run;
}

describe("an update's two places", () => {
  it("names GitHub's copy of a release file on our host, and of nothing else", () => {
    expect(githubTwin(HOST)).toBe(GITHUB);
    expect(
      githubTwin(
        "https://downloads.getinfinitary.com/releases/v0.8.23-alpha.286/Infinitary-0.8.23-alpha.286-universal.zip",
      ),
    ).toBe(
      "https://github.com/infinitary-labs/infinitary-apps/releases/download/v0.8.23-alpha.286/Infinitary-0.8.23-alpha.286-universal.zip",
    );
    for (const other of [
      "https://downloads.getinfinitary.com/feeds/alpha-mac.yml",
      "https://downloads.getinfinitary.com/feeds/versions/0.8.22.json",
      `https://downloads.getinfinitary.com/releases/v0.8.22/../../${NAME}`,
      `https://downloads.getinfinitary.com.example.com/releases/v0.8.22/${NAME}`,
      `https://example.com/releases/v0.8.22/${NAME}`,
      `${HOST}?from=elsewhere`,
    ])
      expect(githubTwin(other), other).toBeNull();
  });

  it("leaves a crawl after 30 seconds and one 2 MB test, and keeps GitHub's file", async () => {
    const run = await update({ host: ["crawls"], github: ["whole"] });
    expect(run.outcome).toBe("kept");
    expect(readFileSync(run.file).equals(FILE)).toBe(true);
    // 2 MB at 1 MB a second, while our host's download goes on.
    expect(run.asked).toEqual(["0s host", "30s github bytes=0-1999999", "32s github"]);
  });

  it.each(["unreachable", "refuses", "breaks off"] as const)(
    "goes to GitHub at once, with no test, when our host is or does this: %s",
    async (how) => {
      const run = await update({ host: [how], github: ["whole"] });
      expect(run.outcome).toBe("kept");
      expect(run.asked).toEqual(["0s host", "0s github"]);
    },
  );

  it("stays when GitHub is not 3 times faster, and tests again ten minutes later", async () => {
    // Our host sends 400 bytes a second, so 1,200 is where moving begins.
    const run = await update({
      host: ["crawls"],
      github: ["whole"],
      speeds: { github: 1_100 },
      limitSeconds: 700,
    });
    // The first test ends at its 15 second limit, 600 seconds before the next.
    expect(run.asked).toEqual([
      "0s host",
      "30s github bytes=0-1999999",
      "645s github bytes=0-1999999",
    ]);
    expect(run.outcome).toBe("waiting");
  });

  it("goes back to our host when GitHub's copy fails after a crawl", async () => {
    const run = await update({ host: ["crawls", "whole"], github: ["altered"] });
    expect(run.outcome).toBe("kept");
    expect(run.asked).toEqual(["0s host", "30s github bytes=0-1999999", "32s github", "32s host"]);
  });

  it("goes back to our host once, and stays there however slow it is", async () => {
    const run = await update({ host: ["crawls"], github: ["crawls"], limitSeconds: 700 });
    expect(run.asked).toEqual([
      "0s host",
      "30s github bytes=0-1999999",
      "32s github",
      "62s host bytes=0-1999999",
      "64s host",
    ]);
    expect(run.outcome).toBe("waiting");
  });

  it("says GitHub's file was the wrong one when our host had failed", async () => {
    const run = await update({ host: ["refuses"], github: ["altered"] });
    expect(run.outcome).toBeInstanceOf(UpdateChecksumProblem);
    expect(existsSync(run.file)).toBe(false);
  });

  it("says our host's own failure when GitHub fails too", async () => {
    const run = await update({ host: ["refuses"], github: ["unreachable"] });
    expect(String(run.outcome)).toContain("503");
    expect(run.asked).toEqual(["0s host", "0s github"]);
  });

  it("tries no other place when this computer cannot write the file", async () => {
    const asked: string[] = [];
    const nowhere = join(scratchDir("inf-update-source-"), "missing", NAME);
    vi.useRealTimers();
    await expect(
      downloadUpdate(
        (async (input: string) => {
          asked.push(input);
          return new Response(new Uint8Array(FILE));
        }) as unknown as typeof fetch,
        { url: HOST, sha256: SHA256 },
        nowhere,
      ),
    ).rejects.toThrow();
    expect(asked).toEqual([HOST]);
  });
});

describe("whether moving is worth it", () => {
  const total = 450_000_000;
  it.each([
    { what: "exactly 3 times faster", speed: 100_000, otherSpeed: 300_000, bytes: 0, moves: true },
    { what: "just under 3 times", speed: 100_000, otherSpeed: 299_999, bytes: 0, moves: false },
    { what: "neither moving", speed: 0, otherSpeed: 0, bytes: 0, moves: false },
    { what: "only ours stopped", speed: 0, otherSpeed: 1, bytes: 440_000_000, moves: true },
    // 300 MB from GitHub at 300 KB/s takes longer than the last 100 MB here.
    {
      what: "nearly done here",
      speed: 100_000,
      otherSpeed: 300_000,
      bytes: 350_000_000,
      moves: false,
    },
  ])("$what: $moves", ({ speed, otherSpeed, bytes, moves }) => {
    expect(worthMoving({ speed, otherSpeed, received: { bytes, total } })).toBe(moves);
  });
});

// Every way our host, GitHub and our host again can answer, with the place
// tested fast or slow, for the first 50 seconds: 686 combinations in all.
describe("whichever place sends it, only the published file is kept", () => {
  // How many of each 98 are kept, worked out from the rule:
  it.each<{ host: Answer; keeps: number }>([
    { host: "whole", keeps: 98 },
    { host: "altered", keeps: 0 },
    // With a fast test, 7 with GitHub whole and 4 back from a GitHub that fails.
    { host: "crawls", keeps: 11 },
    // The same 11, whether the test is fast or slow.
    { host: "stalls", keeps: 22 },
    // 14 with GitHub whole, and back to a whole host from a GitHub that
    // crawls (1, when the test is fast) or stalls (2).
    { host: "unreachable", keeps: 17 },
    { host: "refuses", keeps: 17 },
    { host: "breaks off", keeps: 17 },
  ])(
    "when our host first answers: $host",
    async ({ host, keeps }) => {
      let tried = 0;
      let kept = 0;
      for (const github of ANSWERS)
        for (const again of ANSWERS)
          for (const speed of [1_000_000, 1_000]) {
            const run = await update({
              host: [host, again],
              github: [github],
              speeds: { github: speed, host: speed },
              limitSeconds: 50,
            });
            const which = `${host}, ${github}, ${again}, ${speed}`;
            tried++;
            if (run.outcome === "kept") {
              kept++;
              expect(readFileSync(run.file).equals(FILE), which).toBe(true);
            } else if (run.outcome !== "waiting") expect(existsSync(run.file), which).toBe(false);
          }
      expect(tried).toBe(7 * 7 * 2);
      expect(kept).toBe(keeps);
    },
    30_000,
  );
});
