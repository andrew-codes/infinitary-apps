import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { WorkInvokeChannel } from "@shared/ipc";
import type { VideoGenerationChoice } from "@shared/videoGeneration";
import { describe, expect, it } from "vitest";
import {
  CLIP,
  grokBinding,
  grokVideoWorld,
  playsClip,
  videoClock,
} from "../../../tests/helpers/grokVideoWorld";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { placed, sessionHostHooks, TASK } from "../../../tests/helpers/sessionHostWorld";
import { PlanRefusals } from "../image/imageService";
import type { CrewmateSpec } from "../orchestrator/crewSession";
import { crewVideos } from "../orchestrator/crewVideos";
import type { ModelRuntime } from "../pi/types";
import { answerCall, type CallbackReach, type CallingTask } from "../placed/placedCallbacks";
import type { PlacedSession } from "../placed/placedSession";
import { HomeVideos } from "../video/homeVideos";
import { VideoRequests } from "../video/videoRequests";
import type { VideoSpent } from "../video/videoService";

/**
 * The approved video plan's item 10: a crewmate on a computer that runs work
 * makes its video there, on that computer's own Grok subscription; the home
 * answers its switch and model and books the cost under the task, and a
 * computer on an older version is not offered the tool
 * (docs/video-generation.md, "On a computer that runs work").
 */

sessionHostHooks();

const GROK_ACCOUNT = {
  id: "acct-grok",
  providerId: "xai",
  enabled: true,
  kind: "subscription_oauth" as const,
};

type Account = Omit<typeof GROK_ACCOUNT, "kind"> & { kind: "subscription_oauth" | "api_key" };

/** The home's own videos and what it answers a crewmate on that computer. */
function homeSide(
  deviceId: string,
  over: {
    choice?: VideoGenerationChoice;
    accounts?: Account[];
    /** Whether that computer lists the change that runs videos there. */
    listed?: boolean;
  } = {},
) {
  const booked: VideoSpent[] = [];
  const videos = new HomeVideos({
    choice: () => over.choice ?? {},
    signIns: (machineId) =>
      machineId === deviceId ? { accounts: over.accounts ?? [GROK_ACCOUNT] } : null,
    allows: () => true,
    workComputers: () => [deviceId],
    bindAccount: async () => {
      throw new Error("the home binds no account for a video made on another computer");
    },
    requests: new VideoRequests(scratchDir("home-videos-")),
    probe: playsClip,
    recordUsage: (spent) => booked.push(spent),
  });
  const callbacks = crewVideos(
    { videos, machines: { listsChange: () => over.listed ?? true } as never },
    TASK,
    { taskId: TASK, machineId: deviceId, cwd: "/work" } as unknown as CrewmateSpec,
    grokBinding(GROK_ACCOUNT.id),
  );
  const task: CallingTask = {
    task: TASK,
    deviceId,
    ledger: { begin: () => {} } as unknown as CallingTask["ledger"],
    live: async () => ({ callbacks }) as unknown as PlacedSession,
  };
  const reach = { host: () => undefined } as unknown as CallbackReach;
  const answer = (channel: WorkInvokeChannel) => (request: Record<string, unknown>) =>
    answerCall(reach, task, channel, request);
  return { videos, callbacks, booked, answer };
}

async function videoThere(choice: VideoGenerationChoice | "out of reach") {
  const xai = grokVideoWorld();
  const clock = videoClock();
  const at = await placed({
    mediaProbe: playsClip,
    videos: {
      accounts: async () => [GROK_ACCOUNT],
      refusals: new PlanRefusals(),
      requests: new VideoRequests(scratchDir("placed-videos-"), clock.now),
      fetch: xai.fetch,
      sleep: clock.sleep,
    },
    grok: {
      isUsingOAuth: () => true,
      getAuth: async () => ({ auth: { apiKey: GROK_ACCOUNT.id, headers: {} } }),
    } as unknown as ModelRuntime,
  });
  const home = homeSide(at.deviceId, choice === "out of reach" ? {} : { choice });
  for (const channel of ["inf:work:video-choice", "inf:work:video-usage"] as const)
    at.home.route(channel, home.answer(channel));
  if (choice === "out of reach")
    at.home.route("inf:work:video-choice", async () => {
      throw new Error("The home did not answer.");
    });
  at.spec.tools = [...at.spec.tools, "generate_video"];
  await at.open();
  const tool = at.opened[0]?.tools?.find((served) => served.name === "generate_video");
  expect(tool).toBeDefined();
  const output = await tool?.run({ prompt: "Waves on a dark beach", path: "art/waves.mp4" });
  const text = typeof output === "string" ? output : (output as { text: string }).text;
  const written = readdirSync(at.dataDir, { recursive: true, encoding: "utf8" })
    .filter((path) => path.endsWith("waves.mp4"))
    .map((path) => join(at.dataDir, path));
  return { text, xai, home, written };
}

describe("a crewmate's generate_video on a computer that runs work", () => {
  it("makes the video there on the home's chosen model, and books its cost at the home", async () => {
    const { text, xai, home, written } = await videoThere({ model: "lite" });
    expect(text).toMatch(/^generate_video made "art\/waves.mp4" with Grok: /);
    expect(xai.posts.map((post) => [post.account, post.body.model])).toEqual([
      [GROK_ACCOUNT.id, "grok-imagine-video-1.5-lite"],
    ]);
    expect(written).toHaveLength(1);
    expect(readFileSync(written[0] as string).equals(CLIP)).toBe(true);
    await expect.poll(() => home.booked.length).toBe(1);
    expect(home.booked).toEqual([
      expect.objectContaining({
        taskId: TASK,
        accountId: GROK_ACCOUNT.id,
        model: { provider: "xai", id: "grok-imagine-video-1.5-lite" },
        usage: expect.objectContaining({ cost: 0.48 }),
      }),
    ]);
  });

  it("sends nothing when the home has the switch off", async () => {
    const { text, xai, home, written } = await videoThere({ grok: false });
    expect(text).toContain("Grok is off under Video generation in Settings > Intelligence");
    expect(xai.posts).toEqual([]);
    expect(written).toEqual([]);
    expect(home.booked).toEqual([]);
  });
});

describe("a crewmate's generate_video while its home is out of reach", () => {
  it("sends nothing", async () => {
    const { text, xai, written } = await videoThere("out of reach");
    expect(text).toContain("could not be asked, so nothing was sent");
    expect(xai.posts).toEqual([]);
    expect(written).toEqual([]);
  });
});

describe("where generate_video is offered", () => {
  it.each([
    { name: "a Grok subscription that is on", offered: true, shown: true },
    { name: "a computer on an older version", listed: false, offered: false, shown: true },
    { name: "the switch off", choice: { grok: false }, offered: false, shown: true },
    {
      name: "a Grok sign-in that is off",
      accounts: [{ ...GROK_ACCOUNT, enabled: false }],
      offered: false,
      shown: false,
    },
    {
      name: "an xAI key alone",
      accounts: [{ ...GROK_ACCOUNT, kind: "api_key" as const }],
      offered: false,
      shown: false,
    },
  ])("$name: offered $offered, its Settings row shown $shown", ({ offered, shown, ...over }) => {
    const { callbacks, videos } = homeSide("mini", over);
    expect(callbacks.videos === true).toBe(offered);
    expect(videos.view().shown).toBe(shown);
  });
});
