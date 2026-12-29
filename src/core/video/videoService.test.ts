import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  CLIP,
  grokBinding,
  grokVideoWorld,
  playsClip,
  videoClock,
} from "../../../tests/helpers/grokVideoWorld";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { VideoRequests } from "./videoRequests";
import {
  type GenerateVideoInput,
  generateVideo,
  type VideoServiceOptions,
  type VideoSpent,
} from "./videoService";

/**
 * The approved video plan's items 2 to 5, 7 and 9: a new file that is never
 * replaced, checked to play and answered with its length, size, cost and
 * three stills; past ten minutes a request's name, which collects the same
 * video and starts none; refusals in plain words; and the cost booked once.
 */

const STILL = join(__dirname, "../../../tests/fixtures/viewable/moving-box.jpg");

function computer(
  over: Parameters<typeof grokVideoWorld>[0] = {},
  options: Partial<VideoServiceOptions> = {},
) {
  const root = scratchDir("video-service-");
  const cwd = join(root, "work");
  mkdirSync(cwd);
  const clock = videoClock();
  const world = grokVideoWorld(over);
  const booked: VideoSpent[] = [];
  let requests = new VideoRequests(join(root, "data"), clock.now);
  const call = (input: Partial<GenerateVideoInput>, taskId = "task-1", signal?: AbortSignal) =>
    generateVideo(
      {
        choice: () => ({}),
        accounts: () => [{ id: "acct-a", enabled: true }],
        bind: async (id) => grokBinding(id),
        requests,
        recordUsage: (spent) => booked.push(spent),
        onPlanRefused: () => {},
        probe: playsClip,
        fetch: world.fetch,
        sleep: clock.sleep,
        ...options,
      },
      { taskId, cwd, roots: [cwd] },
      { path: "waves.mp4", prompt: "Waves on a dark beach", ...input },
      signal,
    );
  return {
    ...world,
    cwd,
    clock,
    booked,
    call,
    restart: () => {
      requests = new VideoRequests(join(root, "data"), clock.now);
    },
  };
}

describe("generateVideo", () => {
  it("writes the video, answers its length, size, cost and three stills, and books the cost under the task", async () => {
    const at = computer();
    const answer = await at.call({});
    expect(answer.text).toBe(
      'generate_video made "waves.mp4" with Grok: 3.0 seconds, 480 x 270 MP4; it cost $0.48. The pictures are its start, middle and end: look at them before you use it. The middle one is saved as "waves-poster.jpg", to be the poster when a card shows the video.',
    );
    expect(answer.images?.map((image) => image.mimeType)).toEqual(Array(3).fill("image/jpeg"));
    expect(readFileSync(join(at.cwd, "waves.mp4")).equals(CLIP)).toBe(true);
    expect(readFileSync(join(at.cwd, "waves-poster.jpg")).equals(readFileSync(STILL))).toBe(true);
    expect(at.booked).toEqual([
      {
        taskId: "task-1",
        accountId: "acct-a",
        model: { provider: "xai", id: "grok-imagine-video-1.5" },
        usage: { cost: 0.48, costSource: "reported" },
      },
    ]);
  });

  // The plan's step 4, "One still serves as the card's poster", and its "never over a file".
  it("saves the poster under the next name when a file has its own", async () => {
    const at = computer();
    writeFileSync(join(at.cwd, "waves-poster.jpg"), "the person's own");
    expect((await at.call({})).text).toContain('The middle one is saved as "waves-poster-2.jpg"');
    expect(readFileSync(join(at.cwd, "waves-poster.jpg"), "utf8")).toBe("the person's own");
    expect(readFileSync(join(at.cwd, "waves-poster-2.jpg")).equals(readFileSync(STILL))).toBe(true);
  });

  it("asks for 6 seconds at 720p with no sound unless told otherwise", async () => {
    const at = computer();
    await at.call({});
    await at.call({
      path: "loud.mp4",
      seconds: 15,
      quality: "1080p",
      shape: "9:16",
      sound: true,
    });
    expect(at.posts.map((post) => post.body)).toEqual([
      {
        model: "grok-imagine-video-1.5",
        prompt: "Waves on a dark beach",
        duration: 6,
        resolution: "720p",
        generate_audio: false,
      },
      {
        model: "grok-imagine-video-1.5",
        prompt: "Waves on a dark beach",
        duration: 15,
        resolution: "1080p",
        aspect_ratio: "9:16",
      },
    ]);
  });

  it("runs on the model chosen in Settings", async () => {
    const at = computer({}, { choice: () => ({ model: "lite" }) });
    await at.call({});
    expect(at.posts[0]?.body.model).toBe("grok-imagine-video-1.5-lite");
    expect(at.booked[0]?.model.id).toBe("grok-imagine-video-1.5-lite");
  });

  it("starts from a picture in the working copy, whose shape it takes", async () => {
    const at = computer();
    writeFileSync(join(at.cwd, "start.jpg"), readFileSync(STILL));
    const refused = await at.call({ still: "start.jpg", shape: "1:1" });
    expect(refused.text).toContain("takes that picture's shape; leave shape out");
    await at.call({ still: "start.jpg" });
    expect(at.posts).toHaveLength(1);
    expect(at.posts[0]?.body.image).toEqual({
      url: `data:image/jpeg;base64,${readFileSync(STILL).toString("base64")}`,
    });
  });

  it("sends nothing for a file that exists, a path outside the task's folders, another ending or a length out of range", async () => {
    const at = computer();
    writeFileSync(join(at.cwd, "kept.mp4"), "the person's own");
    for (const [input, words] of [
      [{ path: "kept.mp4" }, "already exists; name a new file"],
      [{ path: "../out.mp4" }, "is outside your working copy and task folder"],
      [{ path: "waves.mov" }, "must end in .mp4"],
      [{ seconds: 16 }, "seconds must be a whole number from 1 to 15"],
      [{ prompt: " " }, "the prompt is empty"],
    ] as const)
      expect((await at.call(input)).text).toContain(words);
    expect(at.posts).toEqual([]);
    expect(readFileSync(join(at.cwd, "kept.mp4"), "utf8")).toBe("the person's own");
  });

  it("names the request after ten minutes, and collects the same video with it after a restart, starting none", async () => {
    let made = false;
    const at = computer({ made: () => made });
    const began = at.clock.now();
    const waiting = await at.call({});
    expect(waiting.text).toMatch(/^generate_video has no video yet/);
    expect(waiting.text).toContain('call again with request "req-1"');
    expect(at.clock.now() - began).toBeLessThanOrEqual(10 * 60_000);
    expect(at.clock.now() - began).toBeGreaterThan(9 * 60_000);
    expect(at.booked).toEqual([]);

    at.restart();
    expect((await at.call({ path: "second.mp4" })).text).toContain(
      'this task\'s earlier video comes first: xAI is still making it; call again with request "req-1"',
    );
    made = true;
    const collected = await at.call({ request: "req-1", prompt: undefined });
    expect(collected.text).toMatch(/^generate_video made "waves.mp4"/);
    expect(at.posts).toHaveLength(1);
    expect(at.booked).toHaveLength(1);

    await at.call({ request: "req-1", path: "again.mp4" });
    expect(existsSync(join(at.cwd, "again.mp4"))).toBe(true);
    expect(at.posts).toHaveLength(1);
    expect(at.booked).toHaveLength(1);
  });

  // The plan's item 9, "cost booked under the task": both calls read the finished request before either books it.
  it("books a video once when two calls find it made at the same moment", async () => {
    let made = false;
    const options: Partial<VideoServiceOptions> = {};
    const at = computer({ made: () => made }, options);
    await at.call({});
    made = true;
    const waiting: (() => void)[] = [];
    options.fetch = async (input, init) => {
      if (String(input).endsWith("/videos/req-1"))
        await new Promise<void>((resolve) => {
          waiting.push(resolve);
          if (waiting.length >= 2) for (const go of waiting) go();
        });
      return at.fetch(input, init);
    };
    await Promise.all([
      at.call({ request: "req-1", path: "collected.mp4" }),
      at.call({ path: "next.mp4" }),
    ]);
    // The collected video's cost, and the next one's where that call sent it.
    expect(at.booked).toHaveLength(at.posts.length);
  });

  // The plan's step 5, "a later call collects the same clip and starts no new one", for a call that never answered.
  it.each(["a restart", "a stop", "a restart, then another task's call that finds it made"])(
    "names a finished video whose call ended by %s before it sends a new one",
    async (ended) => {
      let made = false;
      const options: Partial<VideoServiceOptions> = {};
      const at = computer({ made: () => made }, options);
      const stop = new AbortController();
      let waits!: () => void;
      const waiting = new Promise<void>((resolve) => {
        waits = resolve;
      });
      options.sleep = async () => {
        waits();
        if (ended !== "a stop") await new Promise(() => {});
        stop.abort();
      };
      const first = at.call({}, "task-1", stop.signal);
      await waiting;
      if (ended === "a stop") await first;
      else at.restart();
      options.sleep = at.clock.sleep;
      made = true;
      if (ended.includes("another task"))
        expect((await at.call({ path: "theirs.mp4" }, "task-2")).text).toContain("made");
      const sent = at.posts.length;

      const named = await at.call({ path: "next.mp4" });
      expect(named.isError).toBe(true);
      expect(named.text).toContain(
        'earlier video is made and was never fetched; call again with request "req-1"',
      );
      expect(at.posts).toHaveLength(sent);
      expect(at.booked.filter((spent) => spent.taskId === "task-1")).toHaveLength(1);

      expect((await at.call({ path: "next.mp4" })).text).toMatch(/^generate_video made "next.mp4"/);
      expect(at.posts).toHaveLength(sent + 1);
      await at.call({ request: "req-1" });
      expect(readFileSync(join(at.cwd, "waves.mp4")).equals(CLIP)).toBe(true);
      expect(at.posts).toHaveLength(sent + 1);
      expect(at.booked.filter((spent) => spent.taskId === "task-1")).toHaveLength(2);
    },
  );

  it("names a video that finishes while the next call is still asking about it", async () => {
    let unfinished = Number.POSITIVE_INFINITY;
    const at = computer({
      made: () => {
        unfinished -= 1;
        return unfinished < 0;
      },
    });
    await at.call({});
    unfinished = 1;
    expect((await at.call({ path: "next.mp4" })).text).toContain(
      'was never fetched; call again with request "req-1"',
    );
    expect(at.posts).toHaveLength(1);
  });

  it("collects a video while the switch is off and the allowance is low", async () => {
    let made = false;
    const options: Partial<VideoServiceOptions> = {};
    const at = computer({ made: () => made, left: () => (made ? 3 : 71) }, options);
    await at.call({});
    made = true;
    options.choice = () => ({ grok: false });
    expect((await at.call({ request: "req-1" })).text).toMatch(/^generate_video made "waves.mp4"/);
    expect(at.posts).toHaveLength(1);
  });

  // docs/subscriptions-tab.md, "Use on": Use on changed after the request left, so nothing of
  // this project is asked on that sign-in any more.
  it("neither collects nor asks about an earlier video on a sign-in that now leaves the project out", async () => {
    const options: Partial<VideoServiceOptions> = {};
    const at = computer({ made: () => false }, options);
    await at.call({});
    const asked = at.readings.length;
    options.accounts = () => [{ id: "acct-a", enabled: true, leftOut: true }];
    expect(await at.call({ request: "req-1" })).toEqual({
      text: "generate_video made nothing: Use on in Settings > Intelligence now leaves this project out of the Grok subscription this video was made on, so it was not collected.",
      isError: true,
    });
    expect((await at.call({ path: "next.mp4" })).text).toBe(
      "generate_video made nothing: Use on in Settings > Intelligence leaves this project out of every Grok subscription here.",
    );
    expect(at.readings).toHaveLength(asked);
    expect(at.posts).toHaveLength(1);
  });

  it("frees the account once xAI refuses the earlier request for good, and never says it is being made", async () => {
    let refusal: number | undefined = 503;
    const at = computer({ made: () => false, refuses: () => refusal });
    const waited = await at.call({});
    expect(waited.text).toContain("no video yet: xAI could not be asked about it just now");
    expect((await at.call({})).text).toContain(
      'comes first: xAI could not be asked about it just now; call again with request "req-1"',
    );
    refusal = 400;
    const collected = await at.call({ request: "req-1" });
    expect(collected.text).toContain("xAI no longer gives a video for this request");
    refusal = undefined;
    await at.call({ path: "next.mp4" });
    expect(at.posts).toHaveLength(2);
  });

  it("collects only the task's own request", async () => {
    const at = computer({ made: () => false });
    await at.call({});
    const other = await at.call({ request: "req-1" }, "task-2");
    expect(other.text).toContain("this task sent no request by that name");
  });

  it("writes nothing when the video does not play, and says how to fetch it again", async () => {
    const at = computer(
      {},
      { probe: async () => ({ ok: false, reason: "no picture decoded at 0.0 seconds" }) },
    );
    const answer = await at.call({});
    expect(answer.isError).toBe(true);
    expect(answer.text).toContain("does not play (no picture decoded at 0.0 seconds)");
    expect(answer.text).toContain('call again with request "req-1"');
    expect(existsSync(join(at.cwd, "waves.mp4"))).toBe(false);
  });

  it("holds the account for ten minutes after a request whose answer never came", async () => {
    let answers = false;
    const at = computer({
      start: () => (answers ? { id: "req-2" } : { status: 500 }),
    });
    expect((await at.call({})).text).toContain("wait 10 minutes before trying again");
    answers = true;
    at.restart();
    expect((await at.call({})).text).toContain("makes one at a time");
    expect(at.posts).toHaveLength(1);
    at.clock.at += 10 * 60_000;
    expect((await at.call({})).text).toMatch(/^generate_video made/);
  });

  it.each([
    ["the plan", 403, {}, "xAI refused videos for this Grok subscription"],
    [
      "a team that keeps no data",
      400,
      {
        error: "Zero Data Retention teams must provide output.upload_url for video generation.",
      },
      "this Grok team keeps no data at xAI (zero data retention)",
    ],
    ["a limit", 429, {}, "the Grok subscription is limited for now"],
  ])("says plainly that xAI refused for %s", async (_why, status, body, words) => {
    const refused: string[] = [];
    const at = computer(
      { start: () => ({ status, body }) },
      { onPlanRefused: (account) => refused.push(account.id) },
    );
    const answer = await at.call({});
    expect(answer.isError).toBe(true);
    expect(answer.text).toContain(words);
    expect(refused).toEqual(status === 403 ? ["acct-a"] : []);
    expect(at.booked).toEqual([]);
  });

  it.each([
    ["an unread meter", undefined, "the Grok allowance could not be read"],
    ["a low meter", 9, "less than 10% of the Grok allowance is left"],
  ])("says plainly that %s kept it from being sent", async (_why, left, words) => {
    const at = computer({ left: () => left });
    expect((await at.call({})).text).toContain(words);
    expect(at.posts).toEqual([]);
  });

  it("sends nothing when the request cannot be noted first, since only its note keeps a second video off the account", async () => {
    const at = computer();
    // A folder where the record's next file goes: the write fails as on a full disk.
    mkdirSync(join(at.cwd, "../data/video-requests.json.next"), { recursive: true });
    const answer = await at.call({});
    expect(at.posts).toEqual([]);
    expect(answer).toEqual({
      text: "generate_video made nothing: this computer's record of video requests could not be read or written, so nothing was sent.",
      isError: true,
    });
  });

  it("sends nothing when the home cannot be asked for the switch", async () => {
    const at = computer(
      {},
      {
        choice: async () => {
          throw new Error("the home is out of reach");
        },
      },
    );
    expect((await at.call({})).text).toContain("could not be asked, so nothing was sent");
    expect(at.posts).toEqual([]);
  });
});
