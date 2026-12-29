import { existsSync, readdirSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { FIRSTMATE_PERSONA } from "../../src/core/pi/piResources";
import { readPicture } from "../../src/core/pictureFormat";
import * as m from "../../src/shared/i18n/messages.generated";
import { scratchDir } from "../helpers/scratchDirs";
import { consumerConfigMessage, grpcWebOkBody } from "../support/grpcWebEncoder";
import {
  seedAccountAuth,
  seedAccountRegistry,
  seedAccountRoot,
  seedAccountStore,
} from "./accountFixtures";
import { type LaunchedApp, launchApp } from "./launch";
import { MOCK_PROVIDER_ID, mockModelsJson } from "./mockModels";
import { SPAWN_PROMPT_MARKER } from "./mockProvider";
import { promptInput } from "./prompt";
import { isTaskRequest } from "./providerRequest";
import { readSavedData } from "./savedData";
import {
  VIDEO_CREW_CALLS,
  VIDEO_CREW_MARKER,
  videoCrew,
  videoCrewTurn,
} from "./scenarios/videoCrew";
import { starterFor } from "./starters";
import { focusOn, pressKey, pressWindowKey } from "./windowKeys";

/**
 * The approved video plan: a crewmate asks for a video, the app sends it to
 * xAI on the person's Grok subscription, waits, checks with its own player
 * that the file plays, and hands it back as a new file with its length,
 * size, cost and pictures; a request after the switch turns off never
 * leaves (docs/video-generation.md). xAI and Grok's meter are stand-ins in
 * this process, answering as they answered one live request on 2026-12-26.
 */

const TOKEN = "grok-subscription-token";
const GROK = starterFor("xai", "medium");
/** A real 3-second MP4, 480 x 270. */
const CLIP = readFileSync(join(import.meta.dirname, "../fixtures/demo/moving-box.mp4"));

let launched: LaunchedApp | undefined;
const stops: (() => Promise<void>)[] = [];
test.afterEach(async () => {
  await launched?.close();
  launched = undefined;
  while (stops.length) await stops.pop()?.();
});

/** xAI's video API and Grok's meter, holding the first video as still being made until `finish`. */
async function xaiStandIn() {
  const posts: { authorization?: string; body: unknown }[] = [];
  const downloads: (string | undefined)[] = [];
  let done = false;
  let origin = "";
  const server = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => {
      const json = (status: number, body: unknown) => {
        response.writeHead(status, { "content-type": "application/json" });
        response.end(JSON.stringify(body));
      };
      const { authorization } = request.headers;
      if (request.url === "/meter") {
        response.writeHead(200, {
          "content-type": "application/grpc-web+proto",
          "grpc-status": "0",
        });
        response.end(Buffer.from(grpcWebOkBody(consumerConfigMessage({ percentUsed: 29 }))));
      } else if (request.url === "/v1/videos/generations") {
        posts.push({
          ...(authorization ? { authorization } : {}),
          body: JSON.parse(Buffer.concat(chunks).toString("utf8")),
        });
        json(200, { request_id: `req-${posts.length}` });
      } else if (request.url?.startsWith("/v1/videos/")) {
        if (!done) return json(202, { status: "pending", progress: 40 });
        json(200, {
          status: "done",
          video: { url: `${origin}/made.mp4`, duration: 6, respect_moderation: true },
          usage: { cost_in_usd_ticks: 4_800_000_000 },
        });
      } else if (request.url === "/made.mp4") {
        downloads.push(authorization);
        response.writeHead(200, { "content-type": "video/mp4" });
        response.end(CLIP);
      } else json(404, {});
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  stops.push(() => new Promise((resolve) => server.close(() => resolve())));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    posts,
    downloads,
    video: `${origin}/v1`,
    meter: `${origin}/meter`,
    finish: () => {
      done = true;
    },
  };
}

function seedGrok(userDataDir: string): void {
  seedAccountRoot(userDataDir);
  seedAccountStore(userDataDir, "xai", "acct-grok");
  seedAccountAuth(userDataDir, "xai", "acct-grok", {
    xai: {
      type: "oauth",
      access: TOKEN,
      refresh: "r",
      expires: Date.now() + 30 * 24 * 60 * 60 * 1000,
    },
  });
  seedAccountRegistry(userDataDir, [
    {
      id: "acct-grok",
      providerId: "xai",
      kind: "subscription_oauth",
      label: "Personal",
      enabled: true,
      createdAt: Date.parse("2026-08-01T00:00:00Z"),
    },
  ]);
}

/** The stand-in's models, with Grok's crew model answering there too. */
function grokModels(port: number): string {
  const config = JSON.parse(mockModelsJson(port));
  config.providers.xai = {
    ...config.providers[MOCK_PROVIDER_ID],
    models: [{ id: GROK, name: "Mock Grok", input: ["text", "image"] }],
  };
  return JSON.stringify(config);
}

test("a crewmate makes a video that plays, and none leaves once the switch is off", async () => {
  test.setTimeout(120_000);
  const xai = await xaiStandIn();
  const userDataDir = scratchDir("infinitary-video-clip-");
  seedGrok(userDataDir);
  launched = await launchApp({
    userDataDir,
    withMockProvider: true,
    modelsJson: grokModels,
    scenarios: [videoCrew],
    env: { INFINITARY_GROK_VIDEO_URL: xai.video, INFINITARY_GROK_USAGE_URL: xai.meter },
  });
  const { app, page, mockProvider } = launched;
  const title = `Website ${VIDEO_CREW_MARKER}`;
  const input = promptInput(page);
  await input.click();
  await input.fill(`${SPAWN_PROMPT_MARKER} ${title}`);
  await input.press("Enter");

  await expect.poll(() => xai.posts.length, { timeout: 45_000 }).toBe(1);
  expect(xai.posts[0]).toEqual({
    authorization: `Bearer ${TOKEN}`,
    body: {
      model: "grok-imagine-video-1.5",
      prompt: VIDEO_CREW_CALLS[0]?.prompt,
      duration: 6,
      resolution: "480p",
      generate_audio: false,
    },
  });

  // The person turns the switch off while that video is being made.
  await pressWindowKey(app, ",", ["meta"]);
  const tab = page.locator('[role="tab"][id$="-tab-subscriptions"]');
  await focusOn(tab);
  await pressKey(tab, "Enter");
  const grok = page
    .locator("[data-intelligence-block='video-generation']")
    .getByRole("switch", { name: m.settingsVideoGenerationAllow({ source: "Grok" }) });
  await focusOn(grok);
  await pressKey(grok, "Space");
  await expect(grok).toHaveAttribute("aria-checked", "false");
  xai.finish();

  // The fullest of its requests: a later turn of the crewmate's opens with none.
  const answers = () =>
    (mockProvider?.requestBodies() ?? [])
      .filter((body) => !body.includes(FIRSTMATE_PERSONA) && isTaskRequest(body, title))
      .map((body) => videoCrewTurn(body).results)
      .reduce((most, each) => (each.length > most.length ? each : most), []);
  await expect.poll(() => answers().length, { timeout: 60_000 }).toBeGreaterThan(1);
  const [made, refused] = answers();
  expect(made).toContain(
    'generate_video made "launch.mp4" with Grok: 3.0 seconds, 480 x 270 MP4; it cost $0.48.',
  );
  expect(made).toContain('The middle one is saved as "launch-poster.jpg"');
  // The crewmate's model is handed the three pictures, not only told of them.
  const pictures = (mockProvider?.requestBodies() ?? [])
    .filter((body) => !body.includes(FIRSTMATE_PERSONA) && isTaskRequest(body, title))
    .map((body) => body.split("data:image/jpeg;base64,").length - 1);
  expect(Math.max(...pictures)).toBe(3);
  expect(refused).toContain(
    "generate_video made nothing: Grok is off under Video generation in Settings > Intelligence.",
  );
  expect(xai.posts).toHaveLength(1);
  // The file's own address is fetched without the sign-in.
  expect(xai.downloads).toEqual([undefined]);
  const files = readdirSync(userDataDir, { recursive: true, encoding: "utf8" });
  const written = files.filter((path) => path.endsWith("launch.mp4"));
  expect(written).toHaveLength(1);
  expect(readFileSync(join(userDataDir, written[0] as string)).equals(CLIP)).toBe(true);
  expect(files.some((path) => path.endsWith("arrival.mp4"))).toBe(false);
  const poster = files.filter((path) => path.endsWith("launch-poster.jpg"));
  expect(poster).toHaveLength(1);
  expect(readPicture(readFileSync(join(userDataDir, poster[0] as string)))).toMatchObject({
    format: { extension: "jpg" },
    size: { width: 480, height: 270 },
  });
  const booked = readSavedData(userDataDir, (db) =>
    db
      .prepare(
        "SELECT t.title AS task, u.account_id, u.cost FROM usage_events u JOIN tasks t ON t.id = u.task_id WHERE u.model = 'grok-imagine-video-1.5'",
      )
      .all(),
  );
  expect(booked).toEqual([
    { task: expect.stringContaining(title), account_id: "acct-grok", cost: 0.48 },
  ]);
  expect(existsSync(join(userDataDir, "video-requests.json"))).toBe(true);
});
