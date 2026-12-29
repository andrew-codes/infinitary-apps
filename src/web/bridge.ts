import { BROWSER_FRAME_BASE_GLOBAL, browserFrameBase } from "@shared/browserFrames";
import {
  BROWSER_LINK_PATH,
  BROWSER_PAIR_PATH,
  type BrowserPageFacts,
  browserPageFactsSchema,
  browserPairGrantSchema,
  browserPairRefusalSchema,
} from "@shared/browsers";
import { replayedPointing } from "@shared/events";
import { textDirection } from "@shared/i18n/languages";
import * as m from "@shared/i18n/messages.generated";
import { computerLanguage, defaultLanguage, startLanguage } from "@shared/i18n/start";
import { boundCommand, isShellCommand, type KeyPress } from "@shared/keyboard";
import { desktopConventions, IN_BROWSER_ATTRIBUTE, PLATFORM_ATTRIBUTE } from "@shared/platform";
import { WINDOW_ASK_LIVE } from "@shared/windowAsks";
import { CallsOverLink } from "../main/callsHere";
import { BrowserWatches, isBrowserWatchChannel } from "../main/view/browserWatches";
import { createApi } from "../preload/api";
import { showBlockedPage } from "./blockedPage";
import { forgetKey, keepKey, keptKey, newKeys, publicKeyText } from "./browserKey";
import { browserName } from "./browserName";
import { type DoorContact, DoorLink, type DoorWelcome } from "./doorLink";
import { answerDoorAsk, FilePicks } from "./filePicks";
import { HomePages, PAGE_PUSHES } from "./homePages";
import { askForLink, onHomeScreen } from "./homeScreen";
import { cardInAddress, onPressedCard, PageNotifications } from "./pageNotifications";
import { PagePresence } from "./pagePresence";
import { answerHere, installedKeymap, type StandInContext } from "./standIns";
import { browserThisMac } from "./thisMac";

/**
 * The page the browser door serves (docs/browser-door.md, "The page"): it
 * pairs this browser with a link's code, or proves the key it kept, then
 * builds the window's own API over the door's connection, as the desktop's
 * preload builds it over Electron's, and only then loads the window's own
 * scripts, which find it at `window.infinitary` as they always have.
 */

type Handler = (event: unknown, raw: unknown) => void;

function facts(): BrowserPageFacts {
  const block = document.getElementById("inf-browser-page");
  return browserPageFactsSchema.parse(JSON.parse(block?.textContent ?? "null"));
}

/** Which desktop this browser runs on, as the window's rows and keys read it from `data-platform`. */
function browserPlatform(): string {
  const said = navigator.userAgent;
  if (/Windows/i.test(said)) return "win32";
  if (/Mac OS X|Macintosh|iPhone|iPad/i.test(said)) return "darwin";
  return "linux";
}

function lineOf(words: string): HTMLElement {
  const line = document.createElement("p");
  line.className = "inf-browser-page-line";
  line.textContent = words;
  return line;
}

/** One line in place of the window, until the window loads. */
function say(words: string): void {
  document.getElementById("root")?.replaceChildren(lineOf(words));
}

/**
 * The page's last words. The place the window draws in goes with everything
 * else, since the window's scripts may still be loading and would draw over
 * a line left inside it.
 */
function endWith(words: string): void {
  document.body.replaceChildren(lineOf(words));
}

/** Pairs this browser with a link's code; answers why it could not, or null once it is paired. */
async function pair(code: string): Promise<string | null> {
  say(m.devicesBrowserPagePairing());
  let keys: CryptoKeyPair;
  try {
    keys = await newKeys();
  } catch {
    return m.devicesBrowserPageNoKeys();
  }
  const answer = await fetch(BROWSER_PAIR_PATH, {
    method: "POST",
    cache: "no-store",
    credentials: "omit",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      code,
      publicKey: await publicKeyText(keys),
      name: browserName(navigator.userAgent, navigator.maxTouchPoints),
    }),
  }).catch(() => null);
  const body: unknown = await answer?.json().catch(() => null);
  const grant = browserPairGrantSchema.safeParse(body);
  if (!answer?.ok || !grant.success) {
    const refusal = browserPairRefusalSchema.safeParse(body);
    const refused = refusal.success ? refusal.data.refused : "unknown";
    return refused === "used" || refused === "paired"
      ? m.devicesBrowserPageUsed()
      : refused === "expired"
        ? m.devicesBrowserPageExpired()
        : m.devicesBrowserPageUnknown();
  }
  try {
    await keepKey({ browserId: grant.data.browserId, keys });
  } catch {
    return m.devicesBrowserPageNoKeys();
  }
  return null;
}

/** A key as the desktop's program reads it before the page does (src/main/keyboard.ts, `pressOfInput`). */
function pressOf(event: KeyboardEvent): KeyPress {
  return {
    key: event.key,
    code: event.code,
    meta: event.metaKey,
    ctrl: event.ctrlKey,
    alt: event.altKey,
    shift: event.shiftKey,
    composing: event.isComposing,
    repeat: event.repeat,
  };
}

async function start(): Promise<void> {
  const page = facts();
  const platform = browserPlatform();
  const system = desktopConventions(platform).keys;
  const computer = computerLanguage(navigator.languages);
  await startLanguage(navigator.languages);
  const language = defaultLanguage(computer);
  const root = document.documentElement;
  root.setAttribute(PLATFORM_ATTRIBUTE, platform);
  root.setAttribute(IN_BROWSER_ATTRIBUTE, "");
  root.setAttribute("lang", language);
  root.setAttribute("dir", textDirection(language));

  const code = location.pathname === BROWSER_LINK_PATH ? location.hash.slice(1) : "";
  if (code) {
    // The code leaves the address bar and history before anything else runs.
    history.replaceState(null, "", "/");
    const problem = await pair(code);
    if (problem !== null) return say(problem);
  }
  let notified = cardInAddress();
  let key = await keptKey().catch(() => null);
  // No link opens a page on a Home Screen, so it takes one pasted, until one pairs it.
  for (let problem: string | null = null; !key && onHomeScreen(); ) {
    problem = await pair(await askForLink(problem ?? undefined));
    if (problem === null) key = await keptKey().catch(() => null);
  }
  if (!key) return say(m.devicesBrowserPageNotPaired());
  const { browserId } = key;

  const handlers = new Map<string, Set<Handler>>();
  const push = (channel: string, payload: unknown) => {
    for (const handler of handlers.get(channel) ?? []) handler(undefined, payload);
  };
  let contact: DoorContact = "reaching";
  let welcome: DoorWelcome | null = null;
  let heardAt: number | null = null;
  let caughtUp = 0;
  let linkBack = 0;
  let welcomes = 0;
  let controlOff = false;
  const thisMac = () =>
    browserThisMac({
      browserId,
      host: location.host,
      hostname: location.hostname,
      contact,
      welcome,
      controlOff,
      heardAt,
      caughtUp,
      linkBack,
      signIn: pages.waiting(),
    });
  const blocked = (url: string) => void showBlockedPage(url);
  const pages = new HomePages({
    blocked,
    changed: () => push("inf:devices:this-mac", thisMac()),
  });
  const picks = new FilePicks();
  // One page is one window: it goes only with its connection, whose end the first mate hears itself.
  const thisWindow = {
    show: (frame: unknown) => push("inf:browser:frame", frame),
    onGone: () => {},
  };
  const watches = new BrowserWatches((channel, args) => link.invoke(channel, args));
  const calls = new CallsOverLink(
    (live) => push("inf:call:live", live),
    (callId) => link.invoke("inf:call:end", [callId]),
  );
  const link: DoorLink = new DoorLink({
    facts: page,
    key,
    onPush: (channel, payload, replayed) => {
      if (PAGE_PUSHES.has(channel as never)) return pages.heard(channel, payload, replayed);
      if (channel === "inf:browser:frame") return watches.show(payload);
      if (channel === "inf:call:live") return calls.heard(payload);
      if (channel !== WINDOW_ASK_LIVE) {
        if (!replayedPointing(channel, payload, replayed)) push(channel, payload);
        return;
      }
      void answerDoorAsk(payload, browserId, picks, (id, answer) =>
        link.invoke("inf:view:answer", [id, answer]),
      );
    },
    onContact: (now, said) => {
      contact = now;
      if (said) {
        controlOff = false;
        welcome = said;
        // Set before the welcome's pushes are handed on, so every card and panel drawn after it
        // loads its frames from this browser's paths on the door (docs/browser-door.md, "Frames").
        const base = said.frameKey ? browserFrameBase(page.origin, said.frameKey) : undefined;
        Object.assign(globalThis, { [BROWSER_FRAME_BASE_GLOBAL]: base });
        heardAt = Date.now();
        welcomes++;
        if (said.catchUp === "reload") {
          caughtUp++;
          pages.startOver();
        }
        if (welcomes > 1) linkBack++;
      }
      push("inf:devices:this-mac", thisMac());
      if (!said) return;
      // A new connection: the first mate forgot every watch with the last one.
      watches.again();
      presence.connected();
      notifications.connected();
    },
    onDropped: () => calls.dropped(),
    onEnding: (ending) => {
      void Promise.allSettled([forgetKey(), notifications.end()]).then(() =>
        endWith(
          ending === "removed" ? m.devicesBrowserPageRemoved() : m.devicesBrowserPageNotPaired(),
        ),
      );
    },
    // The home still lists this browser and waits for a yes there, so the key stays and the
    // window says Can control is off, as a computer's window does.
    onControlOff: () => {
      controlOff = true;
      push("inf:devices:this-mac", thisMac());
    },
  });
  const notifications = new PageNotifications((channel, args) => link.invoke(channel, args));
  const presence = new PagePresence((here) => link.invoke("inf:window:someone-here", [here]));
  onPressedCard((cardId) => {
    notified = cardId;
    push("inf:cards:notified", {});
  });
  const context: StandInContext = {
    system,
    push,
    thisMac,
    appVersion: page.appVersion,
    leave: () => {
      link.leave();
      void Promise.allSettled([forgetKey(), notifications.end()]).then(() => location.reload());
    },
    ask: (channel, args) => link.invoke(channel, args),
    blocked,
    takeNotified: () => {
      const cardId = notified;
      notified = null;
      return cardId;
    },
    notifications,
  };
  const api = createApi(
    {
      invoke: async (channel, ...args) => {
        if (channel === "inf:window:fence") {
          // Every push the socket brought was handed on before this answer settles.
          const [token] = args as [string];
          queueMicrotask(() => push("inf:window:fence", { token }));
          return { ok: true };
        }
        if (channel === "inf:keyboard:offer") {
          const [offered] = args as [KeyPress];
          const id = boundCommand(offered, { notTyping: true }, installedKeymap(system).bindings);
          if (id !== undefined && isShellCommand(id)) push("inf:keyboard:command", { command: id });
          return { ok: true };
        }
        const here = answerHere(channel, args, context);
        if (here) return here.value;
        if (isBrowserWatchChannel(channel)) return watches.view(channel, args, thisWindow);
        if (channel === "inf:call:start")
          return calls.start(() => link.invoke(channel, args), thisWindow);
        return link.invoke(channel, args);
      },
      on: (channel, handler) => {
        const set = handlers.get(channel) ?? new Set();
        set.add(handler);
        handlers.set(channel, set);
      },
      off: (channel, handler) => handlers.get(channel)?.delete(handler),
    },
    {
      // A browser's file has no path on any disk: the window reads its bytes instead.
      pathForFile: () => "",
      // Only the captain's own press counts in a browser: no page can give itself one.
      pressForSound: () => {},
    },
  );
  const frozen = Object.freeze(api);
  Object.assign(window, { infinitary: frozen, firstmate: frozen });

  // Keys the window takes anywhere, typing or not, as the desktop's program takes them first.
  window.addEventListener(
    "keydown",
    (event) => {
      const press = pressOf(event);
      const id = boundCommand(press, { notTyping: false }, installedKeymap(system).bindings);
      if (id === undefined || !isShellCommand(id)) return;
      event.preventDefault();
      event.stopPropagation();
      push("inf:keyboard:taken", {});
      push("inf:keyboard:command", { command: id });
    },
    { capture: true },
  );

  link.start();
  for (const href of page.styles) {
    const sheet = document.createElement("link");
    sheet.rel = "stylesheet";
    sheet.href = href;
    document.head.append(sheet);
  }
  document.getElementById("root")?.replaceChildren();
  for (const src of page.scripts) {
    const script = document.createElement("script");
    script.type = "module";
    script.src = src;
    document.head.append(script);
  }
}

void start();
