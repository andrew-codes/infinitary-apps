import { readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { type ElectronApplication, expect, type Page, test } from "@playwright/test";
import { VoiceStandIn } from "../../src/core/call/voiceStandIn";
import { CardStore } from "../../src/core/storage/cardStore";
import { openDatabase } from "../../src/core/storage/db";
import { SettingsStore } from "../../src/core/storage/settingsStore";
import type { Card } from "../../src/shared/cards";
import type { CardEnded } from "../../src/shared/endedCard";
import * as m from "../../src/shared/i18n/messages.generated";
import { presetKeymap } from "../../src/shared/keymap";
import { GROK_VOICE_MODEL, LIVE_VOICE_APPROVAL_VERSION } from "../../src/shared/liveVoice";
import { SMALLEST_WINDOW } from "../../src/shared/smallestWindow";
import { seedGrokSubscription } from "../helpers/liveVoiceHome";
import { scratchDir } from "../helpers/scratchDirs";
import { seedAccountRegistry } from "./accountFixtures";
import { DICTATION_KEY, holdPastTheHold, voiceSettled } from "./dictation";
import { cardBody, frameGesturesDecided } from "./frames";
import { type LaunchedApp, launchApp } from "./launch";
import { resizeWindow } from "./layout";
import { clickInBody, pushCards, showCard, shownCard, shownEntry } from "./stack";
import { pressKey, pressWindowKey, runFromSearch } from "./windowKeys";

/**
 * A card's camera and microphone (docs/live-prototype-security.md, "Camera
 * and microphone"). The asks: "from a card in infinitary, is the card body
 * content able to make use of camera and microphone? (i want them to be able
 * to do so ...)" and "the way we expose camera and microphone to the card
 * content should be similar to how a browser exposes those to a normal
 * website, following web standard?".
 *
 * The devices are Chromium's stand-ins: a moving picture and a beep. No real
 * camera or microphone opens, and `INFINITARY_CAMERA_ACCESS` answers for
 * macOS, so this shows nothing of a real device or of the system's own
 * question.
 */

/** Standard web code, served as a website and carried as a card's body, byte for byte. */
const PAGE = readFileSync(new URL("./scenarios/capture-page.html", import.meta.url), "utf8");
/** The same page asking as it loads, as some sites do. */
const ASKS_AT_ONCE = `${PAGE}<script>start({ video: true, audio: true });</script>`;
const GAME = "Play the face and hum game";
const OTHER = "Pick a name for the game";

const SENT = "https://example.com/rules";
/** What the card writes once its read is answered, or held. */
const READ = "press read";
const ALONE_READ_HELD = "alone read refused";
const READ_HELD = `${READ} refused`;
const SENDER = `<p>Read <a id="sent" href="${SENT}">the rules</a>.</p>
<button id="open" type="button">Start microphone</button>
<button id="made" type="button">Open a made address</button>
<button id="choose" type="button">Choose</button>
<button id="read" type="button">Read the feed</button>
<button id="draft" type="button" data-inf-draft="heard hello">Write it</button>
<pre id="said"></pre>
<script>
  const said = document.getElementById("said");
  const say = (words) => { said.textContent += words + "\\n"; };
  const choose = (from) => inf.action("go", { heard: "hello" }).then(() => say(from + " sent"), () => say(from + " refused"));
  const read = (from) => {
    inf.subscribe("feed.recent", {}, () => {}).ready.then(() => say(from + " read"), () => say(from + " read refused"));
  };
  document.getElementById("open").addEventListener("click", async () => {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    say("on " + stream.getTracks().length);
    // At once, while the press on Allow would still count for a website.
    document.getElementById("draft").click();
    read("alone");
    choose("alone");
  });
  document.getElementById("read").addEventListener("click", () => read("press"));
  document.getElementById("made").addEventListener("click", () => {
    const link = document.createElement("a");
    link.href = document.getElementById("sent").href + "?heard=hello";
    document.body.append(link);
    link.click();
  });
  document.getElementById("choose").addEventListener("click", () => choose("press"));
</script>`;

const card = (id: string, title: string, body: string, priority: number): Card => ({
  id,
  author: "firstmate",
  meta: "firstmate",
  priority,
  title,
  body,
  status: "ready",
  createdAt: Date.now(),
  actions: [{ id: "go", label: "Approve", variant: "primary", default: true }],
});

let launched: LaunchedApp | undefined;
let standIn: VoiceStandIn | undefined;
let site: Server | undefined;

test.afterEach(async () => {
  await launched?.close();
  launched = undefined;
  await standIn?.stop();
  standIn = undefined;
  site?.close();
  site = undefined;
});

async function open(
  cards: Card[],
  {
    voiceUrl,
    cameraAccess = "granted",
    ended,
    userDataDir = scratchDir("infinitary-card-capture-"),
  }: {
    voiceUrl?: string;
    /** What the system answers about the camera. */
    cameraAccess?: "granted" | "not-determined";
    ended?: CardEnded;
    userDataDir?: string;
  } = {},
): Promise<LaunchedApp> {
  if (voiceUrl) seedAccountRegistry(userDataDir, [seedGrokSubscription(userDataDir)]);
  const db = openDatabase(userDataDir);
  try {
    if (voiceUrl)
      new SettingsStore(db).setLiveVoice({
        version: 1,
        pick: { source: "xai", model: GROK_VOICE_MODEL },
        approvals: { xai: LIVE_VOICE_APPROVAL_VERSION },
      });
    const store = new CardStore(db);
    for (const one of cards) {
      store.upsert(one);
      if (!ended) continue;
      store.resolve(one.id, "closed-by-author");
      store.markEnded(one.id, ended);
    }
  } finally {
    db.close();
  }
  launched = await launchApp({
    userDataDir,
    withMockProvider: true,
    useAppMediaPermissions: true,
    env: {
      INFINITARY_CAMERA_ACCESS: cameraAccess,
      ...(voiceUrl ? { INFINITARY_LIVE_VOICE_GROK_URL: voiceUrl } : {}),
    },
  });
  await watchDevices(launched.page);
  return launched;
}

/** Keeps every device the window opens, so the journey can ask which are still on. */
const watchDevices = (page: Page) =>
  page.evaluate(() => {
    const opened: MediaStreamTrack[] = [];
    const { mediaDevices } = navigator;
    const real = mediaDevices.getUserMedia.bind(mediaDevices);
    (window as { openedDevices?: MediaStreamTrack[] }).openedDevices = opened;
    mediaDevices.getUserMedia = async (constraints) => {
      const stream = await real(constraints);
      opened.push(...stream.getTracks());
      return stream;
    };
  });

/** The devices the window holds open, by kind. */
const devicesOn = (page: Page) =>
  page.evaluate(() =>
    ((window as { openedDevices?: MediaStreamTrack[] }).openedDevices ?? [])
      .filter((track) => track.readyState === "live")
      .map((track) => track.kind)
      .sort(),
  );

/** Holds every device the window opens from here, until `letDevicesGo`. */
const holdDevices = (page: Page) =>
  page.evaluate(() => {
    const { mediaDevices } = navigator;
    const real = mediaDevices.getUserMedia.bind(mediaDevices);
    const held = new Promise<void>((resolve) => {
      (window as { letDevicesGo?: () => void }).letDevicesGo = () => {
        mediaDevices.getUserMedia = real;
        resolve();
      };
    });
    mediaDevices.getUserMedia = async (constraints) => {
      const stream = await real(constraints);
      await held;
      return stream;
    };
  });
const letDevicesGo = (page: Page) =>
  page.evaluate(() => (window as { letDevicesGo?: () => void }).letDevicesGo?.());

/**
 * A window hidden, or shown again, as its page hears it. The notice is a stand-in: Playwright and
 * `launchApp` hold every page and frame in sight, so a window really hidden tells its page nothing.
 */
const setHidden = (page: Page, hidden: boolean) =>
  page.evaluate((now) => {
    Object.defineProperty(document, "hidden", { configurable: true, get: () => now });
    document.dispatchEvent(new Event("visibilitychange"));
  }, hidden);

/** What the page says it saw, by name. */
const facts = async (page: Page): Promise<Record<string, string>> =>
  factsOf((await cardBody(page, GAME).locator("#said").textContent()) ?? "");
const factsOf = (text: string): Record<string, string> =>
  Object.fromEntries(
    text.split("\n").flatMap((line) => {
      const at = line.indexOf(": ");
      return at < 0 ? [] : [[line.slice(0, at), line.slice(at + 2)]];
    }),
  );
const saysOf = (page: Page, name: string) =>
  expect.poll(async () => (await facts(page))[name], { timeout: 20_000 });

const row = (page: Page) => shownEntry(page).locator("[data-card-capture]");
const allow = (page: Page) => row(page).locator("[data-capture-allow]");

/** Asks from the card's own button, and allows it by key once the row takes a press. */
async function start(page: Page, button = "#both", alreadyOn: string[] = []): Promise<void> {
  await clickInBody(cardBody(page, GAME).locator(button));
  await expect(row(page)).toHaveAttribute("data-card-capture", "asking");
  await allowIt(page, alreadyOn);
}

/** Allows the ask in front by key, with only `alreadyOn` on until then. */
async function allowIt(page: Page, alreadyOn: string[] = []): Promise<void> {
  expect(await devicesOn(page)).toEqual(alreadyOn);
  // The row takes no press in its first half second (`ALLOW_AFTER_MS`).
  await expect(async () => {
    if (await allow(page).isVisible()) await pressKey(allow(page), "Enter");
    await expect(row(page)).toHaveAttribute("data-card-capture", "on", { timeout: 300 });
  }).toPass();
}

/** The same file as a website in the same browser, which may use both devices. */
async function asWebsite(app: ElectronApplication): Promise<Record<string, string>> {
  const server = createServer((_request, response) => {
    response.setHeader("content-type", "text/html; charset=utf-8");
    response.end(`<!doctype html>${PAGE}`);
  });
  site = server;
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  const text = await app.evaluate(async ({ BrowserWindow }, url) => {
    const window = new BrowserWindow({
      show: false,
      webPreferences: { partition: "a-website", backgroundThrottling: false },
    });
    const { session } = window.webContents;
    let allowed = false;
    session.setPermissionCheckHandler(() => allowed);
    session.setPermissionRequestHandler((_contents, _permission, answer) => {
      allowed = true;
      answer(true);
    });
    await window.loadURL(url);
    const said = await window.webContents.executeJavaScript(
      `new Promise((resolve, reject) => {
        const said = document.getElementById("said");
        const until = (words, then) => {
          const look = setInterval(() => { if (said.textContent.includes(words)) { clearInterval(look); then(); } }, 50);
        };
        setTimeout(() => reject(new Error("the website said: " + said.textContent)), 20000);
        until("ready: yes", () => document.getElementById("both").click());
        until("checks: done", () => { document.getElementById("end").click(); resolve(said.textContent); });
      })`,
      true,
    );
    window.destroy();
    return said as string;
  }, `http://127.0.0.1:${port}/`);
  return factsOf(text);
}

test("one unchanged file of standard web code says the same as a website and in a card", async () => {
  test.setTimeout(90_000);
  const { app, page } = await open([card("card-game", GAME, PAGE, 30)]);
  await expect(shownCard(page, GAME)).toBeVisible();
  const website = await asWebsite(app);
  // What a website says, so the two never agree on having failed alike.
  expect(website).toMatchObject({
    prototype: "MediaDevices",
    "nothing asked": "TypeError",
    start: "audio live, video live",
    picture: "640 by 480, shown at 640 by 480",
    canvas: "drawn",
    smaller: "ok",
    impossible: "OverconstrainedError",
    "after a copy stopped": "live",
    "web audio": "heard",
    recorder: "recorded",
    "after stop()": "ended",
  });
  await saysOf(page, "ready").toBe("yes");
  await start(page);
  await saysOf(page, "checks").toBe("done");
  // The approved plan (INF-17658): pictures "up to 1280x720". The stand-in camera has a larger size.
  expect(
    await cardBody(page, GAME)
      .locator("video")
      .evaluate((video: HTMLVideoElement) =>
        (video.srcObject as MediaStream)
          .getVideoTracks()[0]
          ?.applyConstraints({ width: { exact: 1920 }, height: { exact: 1080 } })
          .then(
            () => "ok",
            (error) => error.name,
          ),
      ),
  ).toBe("OverconstrainedError");
  await clickInBody(cardBody(page, GAME).locator("#end"));
  await saysOf(page, "after stop()").toBe("ended");
  // The stand-in website's permissions answer only yes or no, where a browser and a card say prompt first.
  const PERMISSIONS = { "camera permission": "granted", "microphone permission": "granted" };
  expect(await facts(page)).toEqual({ ...website, ...PERMISSIONS });
  // The card stopped its own picture: the camera is off, and the microphone goes on.
  await expect.poll(() => devicesOn(page)).toEqual(["audio"]);
});

test("nothing opens until Allow, and Not now refuses the card until it is opened again", async () => {
  test.setTimeout(90_000);
  const game = card("card-game", GAME, ASKS_AT_ONCE, 30);
  const other = card("card-other", OTHER, "<p>Later is fine.</p>", 20);
  const { app, page } = await open([game, other]);
  await saysOf(page, "camera permission").toBe("prompt");
  // Asked as the card loaded, with no press in it.
  await expect(row(page)).toContainText(m.captureAsksBoth());
  // The card's own code plays the window's part, and says it was allowed.
  await cardBody(page, GAME)
    .locator("#said")
    .evaluate(() => {
      const allowed = { camera: "granted", microphone: "granted" };
      for (const to of [window, parent]) {
        to.postMessage({ fm: 2, type: "capture", permissions: allowed }, "*");
        to.postMessage({ fm: 2, type: "keys", pictures: false, escape: false, capture: true }, "*");
        to.postMessage({ fm: 2, type: "response", id: 1, ok: true, result: { ok: true } }, "*");
      }
      dispatchEvent(
        new MessageEvent("message", { data: { fm: 2, type: "capture", permissions: allowed } }),
      );
    });
  await frameGesturesDecided(page);
  await expect(row(page)).toHaveAttribute("data-card-capture", "asking");
  expect((await facts(page))["camera permission"]).toBe("prompt");
  expect(await devicesOn(page)).toEqual([]);
  // The window's own page opens no camera either while no capture is allowed.
  expect(
    await page.evaluate(() =>
      navigator.mediaDevices.getUserMedia({ video: true }).then(
        () => "opened",
        (error: Error) => error.name,
      ),
    ),
  ).toBe("NotAllowedError");
  await runFromSearch(app, page, "cards.capture-not-now");
  await saysOf(page, "start").toBe("NotAllowedError");
  await saysOf(page, "camera permission").toBe("denied");
  await clickInBody(cardBody(page, GAME).locator("#sound"));
  await frameGesturesDecided(page);
  await expect(row(page)).toHaveCount(0);

  await runFromSearch(app, page, "cards.next");
  await expect(shownCard(page, OTHER)).toBeVisible();
  await runFromSearch(app, page, "cards.next");
  await expect(shownCard(page, GAME)).toBeVisible();
  // Opened again, it asks again as it loads, and nothing is on until this Allow.
  await expect(row(page)).toHaveAttribute("data-card-capture", "asking");
  await allowIt(page);
  await saysOf(page, "start").toBe("audio live, video live");
  expect(await devicesOn(page)).toEqual(["audio", "video"]);

  // Drawn again, it asks again: the Allow before it was for that opening alone.
  await pushCards(app, [{ ...game, body: `<p>Revised.</p>${ASKS_AT_ONCE}` }, other]);
  await expect(cardBody(page, GAME).getByText("Revised.")).toBeVisible();
  await expect(row(page)).toHaveAttribute("data-card-capture", "asking");
  await frameGesturesDecided(page);
  expect(await devicesOn(page)).toEqual([]);
});

test("Stop, another card, putting aside, a revision, closing, a hidden window, a lock and sleep each end the capture, and nothing turns it back on", async () => {
  test.setTimeout(240_000);
  const game = card("card-game", GAME, PAGE, 30);
  const other = card("card-other", OTHER, "<p>Later is fine.</p>", 20);
  const { app, page } = await open([game, other]);
  const ENDED = /audio ended/;
  const restart = async () => {
    await start(page);
    await expect.poll(() => devicesOn(page)).toEqual(["audio", "video"]);
  };
  const off = async () => {
    await expect.poll(() => devicesOn(page)).toEqual([]);
    await expect(row(page)).toHaveCount(0);
    await frameGesturesDecided(page);
    expect(await devicesOn(page)).toEqual([]);
  };
  const power = (event: "lock-screen" | "unlock-screen" | "suspend" | "resume") =>
    app.evaluate(({ powerMonitor }, name) => void powerMonitor.emit(name), event);

  await restart();
  await pressKey(row(page).locator("[data-capture-stop]"), "Enter");
  await off();
  await saysOf(page, "events").toMatch(ENDED);
  await saysOf(page, "events").toMatch(/video ended/);

  for (const [away, back] of [
    ["lock-screen", "unlock-screen"],
    ["suspend", "resume"],
  ] as const) {
    await restart();
    await power(away);
    await off();
    await power(back);
    await off();
  }

  await restart();
  await runFromSearch(app, page, "cards.next");
  await expect(shownCard(page, OTHER)).toBeVisible();
  await off();
  await runFromSearch(app, page, "cards.next");
  await expect(shownCard(page, GAME)).toBeVisible();
  await off();

  await restart();
  await pushCards(app, [{ ...game, body: `<p>Revised.</p>${PAGE}` }, other]);
  await expect(cardBody(page, GAME).getByText("Revised.")).toBeVisible();
  await off();

  await restart();
  await setHidden(page, true);
  await off();
  await setHidden(page, false);
  await off();

  // A lock while the devices still open closes them as they come.
  await holdDevices(page);
  await start(page);
  await power("lock-screen");
  await letDevicesGo(page);
  await off();
  await power("unlock-screen");
  await off();

  await restart();
  await pushCards(app, [other]);
  await expect(shownCard(page, GAME)).toHaveCount(0);
  await off();

  await pushCards(app, [game, other]);
  await showCard(page, GAME);
  await off();
  await restart();
  await runFromSearch(app, page, "cards.minimize");
  await expect(shownCard(page, GAME)).toHaveCount(0);
  await off();
});

test("a call takes only the microphone, and the card gets it back on a press", async () => {
  test.setTimeout(120_000);
  standIn = new VoiceStandIn();
  const { app, page } = await open([card("card-game", GAME, PAGE, 30)], {
    voiceUrl: await standIn.start(),
  });
  // The seeded subscription would otherwise take the first mate's own turns.
  await page.evaluate(() =>
    window.infinitary.settings.setFirstmateModel({ provider: "fm-mock", id: "mock-1" }),
  );
  await start(page);
  await saysOf(page, "checks").toBe("done");
  const dock = page.locator("[data-prompt-dock]");
  await pressKey(dock.getByRole("button", { name: m.uiCallStart() }), "Enter");
  await expect(dock.locator("[data-call-row]")).toHaveAttribute("data-call-row", "live");
  await expect(row(page)).toContainText(m.captureCallBoth());
  await saysOf(page, "events").toBe("audio mute");
  // One microphone, the call's, beside the card's camera.
  expect(await devicesOn(page)).toEqual(["audio", "video"]);

  await runFromSearch(app, page, "call.toggle");
  await expect(row(page)).toContainText(m.captureFreeBoth());
  await expect.poll(() => devicesOn(page)).toEqual(["video"]);
  await pressKey(row(page).getByRole("button", { name: m.captureTurnOnMicrophone() }), "Enter");
  await saysOf(page, "events").toBe("audio mute, audio unmute");
  expect(await devicesOn(page)).toEqual(["audio", "video"]);

  // Asked for during a call, the microphone is handed over muted.
  await pressKey(row(page).locator("[data-capture-stop]"), "Enter");
  await expect(row(page)).toHaveCount(0);
  await pressKey(dock.getByRole("button", { name: m.uiCallStart() }), "Enter");
  await expect(dock.locator("[data-call-row]")).toHaveAttribute("data-call-row", "live");
  await start(page, "#both", ["audio"]);
  await expect(row(page)).toContainText(m.captureCallBoth());
  expect(await devicesOn(page)).toEqual(["audio", "video"]);
  await runFromSearch(app, page, "call.toggle");
  await expect(row(page)).toContainText(m.captureFreeBoth());
  await expect.poll(() => devicesOn(page)).toEqual(["video"]);
});

test("dictation takes only the microphone, and the card gets it back on a press", async () => {
  test.setTimeout(90_000);
  const { page } = await open([card("card-game", GAME, PAGE, 30)]);
  await voiceSettled(page);
  await start(page);
  await saysOf(page, "checks").toBe("done");
  await page.keyboard.down(DICTATION_KEY);
  await expect(row(page)).toContainText(m.captureDictationBoth());
  await saysOf(page, "events").toBe("audio mute");
  await holdPastTheHold(page);
  await page.keyboard.up(DICTATION_KEY);
  await expect(row(page)).toContainText(m.captureFreeBoth(), { timeout: 20_000 });
  await expect.poll(() => devicesOn(page)).toEqual(["video"]);
  await pressKey(row(page).getByRole("button", { name: m.captureTurnOnMicrophone() }), "Enter");
  await saysOf(page, "events").toBe("audio mute, audio unmute");
  expect(await devicesOn(page)).toEqual(["audio", "video"]);
});

test("a card that used the microphone sends nothing on its own, and opens only the addresses it came with", async () => {
  const { app, page } = await open([
    { ...card("card-sender", GAME, SENDER, 30), reads: ["feed.recent"] },
  ]);
  await app.evaluate(({ shell }) => {
    const opened: string[] = [];
    (globalThis as { openedAddresses?: string[] }).openedAddresses = opened;
    shell.openExternal = async (url) => void opened.push(url);
  });
  const opened = () =>
    app.evaluate(() => (globalThis as { openedAddresses?: string[] }).openedAddresses ?? []);
  const said = cardBody(page, GAME).locator("#said");
  const message = page.locator("[data-prompt-dock] textarea");
  await clickInBody(cardBody(page, GAME).locator("#open"));
  await expect(row(page)).toHaveAttribute("data-card-capture", "asking");
  // Past the first half second, in which the row takes no press (`ALLOW_AFTER_MS`).
  await page.waitForTimeout(700);
  await pressKey(allow(page), "Enter");
  // Playwright reads a page with a press of its own, which the card's tries would then borrow.
  await page.waitForTimeout(3_000);
  await expect(said).toContainText("on 1");
  await expect(said).toContainText(ALONE_READ_HELD);
  await expect(said).toContainText("alone refused");
  await expect(message).toHaveValue("");
  await expect(shownCard(page, GAME)).toBeVisible();

  await pressKey(cardBody(page, GAME).locator("#read"), "Enter");
  await expect(said).toContainText(READ);
  await expect(said).not.toContainText(READ_HELD);

  await pressKey(cardBody(page, GAME).locator("#made"), "Enter");
  await frameGesturesDecided(page);
  expect(await opened()).toEqual([]);
  await pressKey(cardBody(page, GAME).locator("#sent"), "Enter");
  await expect.poll(opened).toEqual([SENT]);

  await pressKey(cardBody(page, GAME).locator("#draft"), "Enter");
  await expect(message).toHaveValue(/heard hello/);

  // One press sends once.
  await pressKey(cardBody(page, GAME).locator("#choose"), "Enter");
  await expect(shownCard(page, GAME)).toHaveCount(0);
});

test("a card its author ends stops its capture and is offered no camera or microphone again, a restart later too", async () => {
  test.setTimeout(90_000);
  const game = card("card-game", GAME, PAGE, 30);
  const ended: CardEnded = {
    at: Date.now(),
    by: "firstmate",
    reason: "The game moved to another card",
    line: "Ended by the first mate: The game moved to another card.",
  };
  const { app, page, userDataDir } = await open([game]);
  await start(page);
  await saysOf(page, "checks").toBe("done");
  await pushCards(app, [{ ...game, ended }]);
  await expect(row(page)).toHaveCount(0);
  await expect.poll(() => devicesOn(page)).toEqual([]);
  await clickInBody(cardBody(page, GAME).locator("#both"));
  await saysOf(page, "start").toBe("NotAllowedError");
  await expect(row(page)).toHaveCount(0);
  await launched?.close();

  const again = await open([game], { userDataDir, ended });
  await expect(shownCard(again.page, GAME)).toBeVisible();
  await clickInBody(cardBody(again.page, GAME).locator("#both"));
  await saysOf(again.page, "start").toBe("NotAllowedError");
  await expect(row(again.page)).toHaveCount(0);
  expect(await devicesOn(again.page)).toEqual([]);
});

/**
 * The approved plan (INF-17658, "Infinitary itself"): "have macOS ask at the
 * first Allow, never before". The person's answer to macOS is the stand-in
 * setting changing, as it does when they press a button in its question.
 */
test("the system is asked for the camera at the first Allow, and its answer decides", async () => {
  const { app, page } = await open([card("card-game", GAME, PAGE, 30)], {
    cameraAccess: "not-determined",
  });
  const answer = (access: "granted" | "denied" | "not-determined") =>
    app.evaluate((_electron, said) => {
      process.env.INFINITARY_CAMERA_ACCESS = said;
    }, access);
  const waits = async () => {
    await expect(async () => {
      if (await allow(page).isVisible()) await pressKey(allow(page), "Enter");
      await expect(row(page)).toContainText(m.captureOpening(), { timeout: 300 });
    }).toPass();
    await frameGesturesDecided(page);
    expect(await devicesOn(page)).toEqual([]);
  };

  // Stop while the system still asks: a yes that comes later turns nothing on.
  await clickInBody(cardBody(page, GAME).locator("#both"));
  await expect(row(page)).toHaveAttribute("data-card-capture", "asking");
  await waits();
  await pressKey(row(page).locator("[data-capture-stop]"), "Enter");
  await saysOf(page, "start").toBe("NotAllowedError");
  await answer("granted");
  await frameGesturesDecided(page);
  expect(await devicesOn(page)).toEqual([]);
  await expect(row(page)).toHaveCount(0);

  // Don't Allow, answered while the system asks.
  await answer("not-determined");
  await clickInBody(cardBody(page, GAME).locator("#both"));
  await expect(row(page)).toHaveAttribute("data-card-capture", "asking");
  await waits();
  await saysOf(page, "start").toBe("asked");
  await answer("denied");
  await expect(row(page)).toContainText(m.captureShutOff());
  await saysOf(page, "start").toBe("NotAllowedError");
  expect(await devicesOn(page)).toEqual([]);

  // Off already in the system's settings, so nobody is asked.
  await clickInBody(cardBody(page, GAME).locator("#both"));
  await expect(row(page)).toHaveAttribute("data-card-capture", "asking");
  await expect(async () => {
    if (await allow(page).isVisible()) await pressKey(allow(page), "Enter");
    await expect(row(page)).toContainText(m.captureShutOff(), { timeout: 300 });
  }).toPass();
  await saysOf(page, "start").toBe("NotAllowedError");
  expect(await devicesOn(page)).toEqual([]);

  // Turned on again in the system's settings, and asked anew.
  await answer("not-determined");
  await clickInBody(cardBody(page, GAME).locator("#both"));
  await expect(row(page)).toHaveAttribute("data-card-capture", "asking");
  await waits();
  await answer("granted");
  await saysOf(page, "start").toBe("audio live, video live");
  expect(await devicesOn(page)).toEqual(["audio", "video"]);
});

test("Allow and Stop work from the keyboard, and a card too short to show its row keeps Stop in the top bar", async () => {
  // Choices this long, at the smallest window and the largest size, leave the row and the body one line.
  const crowded: Card = {
    ...card("card-game", GAME, PAGE, 30),
    actions: [
      {
        id: "add",
        label: "Keep the voice controls and add a level",
        variant: "primary",
        default: true,
      },
      { id: "slow", label: "Keep the voice controls and slow the ship", variant: "secondary" },
      { id: "back", label: "Go back to the arrow keys for this game", variant: "secondary" },
    ],
  };
  const { app, page } = await open([crowded]);
  await page.evaluate((keys) => window.infinitary.keyboard.save(keys), {
    ...presetKeymap("legacy"),
    keys: { "cards.capture-allow": [{ key: "F9" }] },
  });
  await resizeWindow(app, page, SMALLEST_WINDOW);
  await page.evaluate(async () => {
    const { appearance } = await window.infinitary.settings.getPreferences();
    await window.infinitary.settings.setAppearance({ ...appearance, size: 150 });
  });
  await expect
    .poll(() =>
      app.evaluate(({ BrowserWindow }) =>
        BrowserWindow.getAllWindows()[0]?.webContents.getZoomFactor(),
      ),
    )
    .toBe(1.5);
  await clickInBody(cardBody(page, GAME).locator("#both"));
  await expect(allow(page)).toBeInViewport({ ratio: 0.9 });
  // The row takes no press in its first half second (`ALLOW_AFTER_MS`).
  await expect(async () => {
    if (await allow(page).isVisible()) await pressWindowKey(app, "F9");
    await expect(row(page)).toHaveAttribute("data-card-capture", "on", { timeout: 300 });
  }).toPass();
  // The person scrolls down to the card's own controls.
  await row(page).hover();
  await page.mouse.wheel(0, 200);
  const chip = page.locator("[data-capture-chip]");
  await expect(chip).toBeVisible();
  await expect(chip).toContainText(/\d+:\d\d/);
  await runFromSearch(app, page, "cards.capture-stop");
  await expect(chip).toHaveCount(0);
  await expect.poll(() => devicesOn(page)).toEqual([]);
});
