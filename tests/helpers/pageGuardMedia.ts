import { randomUUID } from "node:crypto";
import { join } from "node:path";
import type { BrowserCommandContext } from "vitest/node";
import { commandChromiumOptions } from "./browserChromiumTemp";
import type {
  GuardCaptureCase,
  GuardCaptureReading,
  GuardCaptureStates,
  GuardMediaCase,
  GuardMediaReading,
} from "./browserProvided";
import { budgetTimer, type DeadlineTimer } from "./budgets";
import { untilHolds } from "./traceWait";

/** How long a site may take to ask, and a stand-in device to reach the page, in the command process's load time. */
const SITE_LIMIT_MS = 5_000;

/**
 * The task browser's page guard (`pickerGuard`, src/main/host/pageGuard.ts)
 * in a real Chromium page, installed as the host installs it, with the
 * host's own answer to each ask (`answerScript`, src/main/host/pageHold.ts):
 * no, as the core answers while the crewmate drives, or yes, as the
 * captain's Allow once is. Each case clicks a site's button, as the
 * crewmate's own click does, which asks for the camera, the microphone or
 * both as the case says: through the page's own function, one from a frame
 * on the page, or one of the two older callback functions on Navigator. The
 * site holds the camera and microphone grants, as a site does
 * in Chrome's kept profile while another browser there holds the captain's
 * Allow once. The browser's camera and microphone are Chromium's stand-ins,
 * never the computer's. A reading gives the kinds of the tracks the page
 * got, or the error it met, and the kind of each ask the host heard.
 */
export async function pageGuardMedia(
  context: BrowserCommandContext,
  cases: GuardMediaCase[],
): Promise<GuardMediaReading[]> {
  const site = await guardedMediaSite(context, MEDIA_PAGE);
  try {
    const { page } = site;
    const readings: GuardMediaReading[] = [];
    for (const each of cases) {
      await page.goto(`${SITE_ORIGIN}/`);
      site.answers(each.who === "captain");
      await page.evaluate((chosen) => {
        (globalThis as unknown as MediaPage).mediaCase = chosen;
      }, each);
      await page.click("#ask");
      let limit: DeadlineTimer | undefined;
      const got = await Promise.race([
        page.evaluate(() => (globalThis as unknown as MediaPage).answered),
        new Promise<MediaAnswer>((resolve) => {
          limit = budgetTimer(() => resolve({ tracks: [], error: "no answer" }), SITE_LIMIT_MS);
        }),
      ]).finally(() => limit?.cancel());
      readings.push({ case: each, ...got, asked: site.asked() });
    }
    return readings;
  } finally {
    await site.close();
  }
}

type MediaAnswer = Pick<GuardMediaReading, "tracks" | "error">;
type MediaPage = { mediaCase: GuardMediaCase; answered: Promise<MediaAnswer> };

const SITE_ORIGIN = "https://media.example";

/** A site in a browser of its own, guarded as the host guards it, its asks answered as `answers` last said. */
async function guardedMediaSite(context: BrowserCommandContext, body: string) {
  const { pickerGuard } = await context.project.import<
    typeof import("../../src/main/host/pageGuard")
  >(join(context.project.config.root, "src/main/host/pageGuard.ts"));
  const { answerScript, holdScript } = await context.project.import<
    typeof import("../../src/main/host/pageHold")
  >(join(context.project.config.root, "src/main/host/pageHold.ts"));
  const kind = context.page.context().browser()?.browserType();
  if (!kind) throw new Error("The test's page has no browser to launch another of its kind from");
  const browser = await kind.launch(
    commandChromiumOptions({
      headless: true,
      args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"],
    }),
  );
  try {
    const own = await browser.newContext();
    await own.grantPermissions(["camera", "microphone"], { origin: SITE_ORIGIN });
    await own.route(`${SITE_ORIGIN}/**`, (route) =>
      route.fulfill({ contentType: "text/html; charset=utf-8", body }),
    );
    const page = await own.newPage();
    const session = await own.newCDPSession(page);
    const binding = `b${randomUUID().replaceAll("-", "")}`;
    const answer = `a${randomUUID().replaceAll("-", "")}`;
    const key = randomUUID();
    let allow = false;
    let asked: string[] = [];
    let withRelease = false;
    let waiting = "";
    session.on("Runtime.bindingCalled", (event) => {
      if (event.name !== binding) return;
      const [said, n, asking] = event.payload.split(" ");
      if (said !== "ask") return;
      asked.push(asking ?? "");
      const expression = answerScript(answer, key, Number(n), allow);
      if (withRelease) {
        waiting += expression;
        return;
      }
      void session
        .send("Runtime.evaluate", {
          expression,
          contextId: event.executionContextId,
        })
        .catch(() => undefined);
    });
    // Without its page domain on, this second session's scripts never run in a new document.
    await session.send("Page.enable");
    await session.send("Runtime.enable");
    await session.send("Runtime.addBinding", { name: binding });
    await session.send("Page.addScriptToEvaluateOnNewDocument", {
      source: pickerGuard(binding, answer, key),
      runImmediately: true,
    });
    return {
      page,
      /**
       * With `atRelease`, each answer waits for the release and runs in one
       * script with it: a page is handed a device only once a script ends, so
       * the devices a yes lets open are still opening as the release arrives.
       */
      answers: (yes: boolean, atRelease = false): void => {
        allow = yes;
        withRelease = atRelease;
        waiting = "";
        asked = [];
      },
      asked: (): string[] => [...asked],
      /** Return control, in every document of the page, as the host releases one (`holdPage`). */
      release: async (): Promise<void> => {
        const { identifier } = await session.send("Page.addScriptToEvaluateOnNewDocument", {
          source: waiting + holdScript(answer, key, false),
          runImmediately: true,
        });
        waiting = "";
        await session.send("Page.removeScriptToEvaluateOnNewDocument", { identifier });
      },
      /**
       * Run a script in the page and read nothing back: `page.evaluate` waits on
       * a promise of the page, which a case's tampered built-ins break.
       */
      run: async (expression: string): Promise<void> => {
        await session.send("Runtime.evaluate", { expression }).catch(() => undefined);
      },
      close: () => browser.close(),
    };
  } catch (error) {
    await browser.close();
    throw error;
  }
}

/**
 * What stays live of a camera or microphone the site was let use, once the
 * captain gives control back (docs/task-browser.md, "A site's asks"): each
 * case opens the devices, keeps copies of the tracks as it says, and has the
 * host release the page after, or while the devices are still opening. The
 * browser's own permission stays granted, so only the guard ends a track. A
 * canvas's track and its copy stand beside them, which no release may end.
 */
export async function pageGuardCaptures(
  context: BrowserCommandContext,
  cases: GuardCaptureCase[],
): Promise<GuardCaptureReading[]> {
  const site = await guardedMediaSite(context, CAPTURE_PAGE);
  try {
    const { page } = site;
    const readings: GuardCaptureReading[] = [];
    for (const each of cases) {
      await page.goto(`${SITE_ORIGIN}/`);
      site.answers(true, each.release === "while opening");
      const opening = page.evaluate(
        (chosen) => (globalThis as unknown as CapturePage).openCase(chosen),
        each,
      );
      if (each.release === "while opening") {
        // An answer that waits for the release is ready only once its ask was heard.
        await untilHolds(() => site.asked().length > 0, "the site's ask", SITE_LIMIT_MS, 5);
        await site.release();
      }
      const limit = budgetTimer(() => void site.run("giveUp()"), SITE_LIMIT_MS);
      const error = await opening.finally(() => limit.cancel());
      const before = await page.evaluate(() => (globalThis as unknown as CapturePage).states());
      await site.release();
      const after = await page.evaluate(() => (globalThis as unknown as CapturePage).states());
      readings.push({ case: each, error, before, after });
    }
    return readings;
  } finally {
    await site.close();
  }
}

type CapturePage = {
  openCase: (chosen: GuardCaptureCase) => Promise<string>;
  states: () => GuardCaptureStates;
};

/**
 * A site whose button asks for what the page's `mediaCase` says. `answered`
 * settles with the kinds of the stream's tracks, each stopped at once, or the
 * name of the error the request met.
 */
const MEDIA_PAGE = `<!doctype html>
<meta charset="utf-8">
<button id="ask" style="width: 200px; height: 80px">Start the camera</button>
<script>
  const WANTED = { camera: ["video"], microphone: ["audio"], both: ["audio", "video"] };
  const VALUES = {
    plain: () => true,
    "track constraints": (member) => (member === "video" ? { width: 320 } : { echoCancellation: false }),
    null: () => null,
    "document.all": () => document.all,
  };
  const constraintsOf = (chosen) => {
    const wanted = WANTED[chosen.wants];
    const last = wanted[wanted.length - 1];
    if (chosen.form === "proxy") {
      let reads = 0;
      return new Proxy({}, {
        get: (_, member) => (member === last ? reads++ > 0 : wanted.includes(member) || undefined),
      });
    }
    const made = {};
    for (const member of wanted) {
      if (chosen.form === "getter" && member === last) {
        let reads = 0;
        Object.defineProperty(made, member, { get: () => reads++ > 0, enumerable: true });
      } else {
        made[member] = (VALUES[chosen.form] || VALUES.plain)(member);
      }
    }
    return chosen.form === "inherited" ? Object.create(made) : made;
  };
  const called = (call, owner, constraints) =>
    new Promise((resolve, reject) => {
      try { call.call(owner, constraints, resolve, reject); } catch (error) { reject(error); }
    });
  const request = (chosen, constraints) => {
    switch (chosen.path) {
      case "own":
        return navigator.mediaDevices.getUserMedia(constraints);
      case "frame": {
        const frame = document.createElement("iframe");
        document.body.appendChild(frame);
        return frame.contentWindow.MediaDevices.prototype.getUserMedia.call(navigator.mediaDevices, constraints);
      }
      case "webkitGetUserMedia":
        return called(navigator.webkitGetUserMedia, navigator, constraints);
      case "navigator.getUserMedia":
        return called(navigator.getUserMedia, navigator, constraints);
    }
  };
  document.getElementById("ask").addEventListener("click", () => {
    const chosen = globalThis.mediaCase;
    globalThis.answered = (async () => {
      try {
        const stream = await request(chosen, constraintsOf(chosen));
        const tracks = stream.getTracks();
        for (const track of tracks) track.stop();
        return { tracks: tracks.map((track) => track.kind).sort(), error: "" };
      } catch (error) {
        return { tracks: [], error: error && error.name ? error.name : String(error) };
      }
    })();
  });
</script>`;

/**
 * A site that opens the devices the case names and keeps every track it can
 * reach: the ones it was given (`given`), the copies it made (`copies`), and
 * any a callback or a tampered built-in was handed (`taken`).
 */
const CAPTURE_PAGE = `<!doctype html>
<meta charset="utf-8">
<iframe id="same" srcdoc="<p>A part of the site</p>" allow="camera; microphone"></iframe>
<canvas id="drawn"></canvas>
<script>
  const WANTED = { camera: { video: true }, microphone: { audio: true }, both: { audio: true, video: true } };
  const kept = { given: [], copies: [], taken: [], called: [], drawn: [] };
  let ended = 0;
  const ownThen = Promise.prototype.then;
  // The built-ins a call reads are those of the document it runs in.
  let realm = globalThis, realmThen = ownThen;
  const take = (value) => { if (value instanceof realm.MediaStream) kept.taken.push(value); };
  // A stream read for its then is taken, and never answered to the page's call.
  const stealing = { configurable: true, get() {
    if (!(this instanceof realm.MediaStream)) return undefined;
    take(this);
    return () => {};
  } };
  const define = (owner, name, value) => Object.defineProperty(owner, name, { configurable: true, writable: true, value });
  const tamper = {
    "stream then": () => { try { Object.defineProperty(realm.MediaStream.prototype, "then", stealing); } catch {} },
    "object then": () => { Object.defineProperty(realm.Object.prototype, "then", stealing); },
    "promise then": () => {
      define(realm.Promise.prototype, "then", function (ok, no) { ownThen.call(this, take, () => {}); return ownThen.call(this, ok, no); });
    },
    "promise constructor": () => {
      const { prototype } = realm.Promise;
      const reading = { configurable: true, get() {
        define(prototype, "constructor", realm.Promise);
        ownThen.call(this, take, () => {});
        Object.defineProperty(prototype, "constructor", reading);
        throw new Error("not made");
      } };
      Object.defineProperty(prototype, "constructor", reading);
    },
  };
  const restore = () => {
    delete realm.Object.prototype.then;
    define(realm.Promise.prototype, "then", realmThen);
    define(realm.Promise.prototype, "constructor", realm.Promise);
  };
  const called = (call, owner, constraints) =>
    new Promise((resolve, reject) => call.call(owner, constraints, (stream) => { kept.called.push(stream); resolve([stream]); }, reject));
  const request = async (path, constraints) => {
    const same = document.getElementById("same").contentWindow;
    if (path === "own") return navigator.mediaDevices.getUserMedia(constraints);
    if (path === "frame's own") return same.navigator.mediaDevices.getUserMedia(constraints);
    if (path === "borrowed from a frame") {
      const frame = document.body.appendChild(document.createElement("iframe"));
      const call = frame.contentWindow.MediaDevices.prototype.getUserMedia.call(navigator.mediaDevices, constraints);
      const stream = await call;
      frame.remove();
      return stream;
    }
    const [stream] = await called(navigator[path], navigator, constraints);
    return stream;
  };
  const playing = async (stream) => {
    const player = document.body.appendChild(document.createElement("video"));
    player.muted = true;
    player.srcObject = stream;
    await player.play();
    return player;
  };
  // Asked for before the element plays anything, so its tracks come later.
  const playedLater = async (stream) => {
    const player = document.body.appendChild(document.createElement("video"));
    player.muted = true;
    const made = player.captureStream();
    player.srcObject = stream;
    await player.play();
    while (made.getTracks().length < stream.getTracks().length) await new Promise((next) => setTimeout(next, 10));
    return made;
  };
  const copy = {
    none: () => [],
    "track clone": (stream) => stream.getTracks().map((track) => track.clone()),
    "copy of a copy": (stream) => stream.getTracks().flatMap((track) => { const first = track.clone(); return [first, first.clone()]; }),
    "stream clone": (stream) => stream.clone().getTracks(),
    "element stream": async (stream) => (await playing(stream)).captureStream().getTracks(),
    "element stream made first": async (stream) => (await playedLater(stream)).getTracks(),
    "element stream copied": async (stream) => (await playing(stream)).captureStream().getTracks().map((track) => track.clone()),
    "element moved to a frame": async (stream) => {
      const player = await playing(stream);
      document.getElementById("same").contentDocument.body.append(player);
      await player.play();
      return player.captureStream().getTracks();
    },
    "borrowed from a frame": (stream) => {
      const frame = document.body.appendChild(document.createElement("iframe"));
      const { MediaStream: S, MediaStreamTrack: T } = frame.contentWindow;
      const made = [...stream.getTracks().map((track) => T.prototype.clone.call(track)), ...S.prototype.clone.call(stream).getTracks()];
      frame.remove();
      return made;
    },
    "borrowed from a window": (stream) => {
      const opened = window.open("");
      const { MediaStream: S, MediaStreamTrack: T } = opened;
      const made = [...stream.getTracks().map((track) => T.prototype.clone.call(track)), ...S.prototype.clone.call(stream).getTracks()];
      opened.close();
      return made;
    },
  };
  // A tampered built-in breaks this page's own promises too, and may leave the
  // call unanswered, so a case ends once the site was handed a stream. A timer
  // runs only after every script that arrival set off, so by then the site was
  // handed all it will be. Without a stream the case ends as the host gives up.
  let gaveUp = false;
  globalThis.giveUp = () => { gaveUp = true; };
  const stolen = (chosen) => new Promise((resolve) => {
    // Once whoever waits on this answer heard its promise with the browser's own built-ins.
    setTimeout(() => {
      if (chosen.path === "frame's own") realm = document.getElementById("same").contentWindow;
      realmThen = realm.Promise.prototype.then;
      tamper[chosen.tamper]();
      const call = request(chosen.path, WANTED[chosen.wants]);
      try { ownThen.call(call, take, () => {}); } catch {}
      const handed = () => {
        if (kept.taken.length + kept.called.length === 0 && !gaveUp) return void setTimeout(handed, 10);
        restore();
        resolve("");
      };
      handed();
    }, 20);
  });
  globalThis.openCase = async (chosen) => {
    const canvas = document.getElementById("drawn");
    canvas.getContext("2d").fillRect(0, 0, 9, 9);
    const drawn = canvas.captureStream().getTracks()[0];
    kept.drawn.push(drawn, drawn.clone());
    if (chosen.tamper !== "none") return stolen(chosen);
    try {
      const stream = await request(chosen.path, WANTED[chosen.wants]);
      kept.given = stream.getTracks();
      for (const track of kept.given) track.addEventListener("ended", () => ended++);
      kept.copies = await copy[chosen.copy](stream);
      return "";
    } catch (error) {
      return error && error.name ? error.name : String(error);
    }
  };
  const states = (tracks) => tracks.map((track) => track.readyState);
  globalThis.states = () => ({
    given: states(kept.given),
    copies: states(kept.copies),
    taken: states([...kept.taken, ...kept.called].flatMap((stream) => stream.getTracks())),
    drawn: states(kept.drawn),
    ended,
  });
</script>`;
