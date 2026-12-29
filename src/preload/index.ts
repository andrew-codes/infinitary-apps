import { CALL_CHIP_ATTRIBUTE, isCallChipArgv } from "@shared/callShare";
import { CARD_OVERLAY_ATTRIBUTE, isCardOverlayArgv } from "@shared/cardOverlay";
import { COMPUTER_LANGUAGES_ATTRIBUTE, computerLanguagesFromArgv } from "@shared/fonts";
import {
  COMPUTER_LOCALE_ATTRIBUTE,
  languageFromArgv,
  localeFromArgv,
  textDirection,
} from "@shared/i18n/languages";
import {
  MAC_VERSION_ATTRIBUTE,
  macVersionFromArgv,
  PLATFORM_ATTRIBUTE,
  platformFromArgv,
} from "@shared/platform";
import { WINDOW_MATERIAL_ATTRIBUTE, windowMaterialFromArgv } from "@shared/windowMaterial";
import { contextBridge, ipcRenderer, webFrame, webUtils } from "electron";
import { createApi } from "./api";

/**
 * The one frozen `window.infinitary` API (docs/architecture.md section 4), also
 * `window.firstmate`, its name before the Infinitary rename, built over
 * Electron's IPC (./api.ts).
 * Responses and pushed payloads from main are zod-validated before the
 * renderer sees them, completing the both-directions validation the
 * contract promises.
 */
const api = createApi(
  {
    invoke: (channel, ...args) => ipcRenderer.invoke(channel, ...args),
    on: (channel, handler) => ipcRenderer.on(channel, handler),
    off: (channel, handler) => ipcRenderer.off(channel, handler),
  },
  { pathForFile: (file) => webUtils.getPathForFile(file), pressForSound },
);

/**
 * Gives the window's page a press and spends it at once, the way the shell
 * spends the captain's own (frameActivation.ts), so `windowGesture` never
 * takes it for the captain's. The page may start sound from then on, for its
 * life, and so may each frame on FRAME_ALLOW_WITH_SOUND whose process is
 * running now: Chromium tells a process that starts later only of a press
 * still unspent, so the window asks for one more as each such frame's
 * document is born (`plugins.pressForSound`).
 */
function pressForSound(): void {
  void webFrame.executeJavaScript("navigator.share({}).catch(() => {})", true).catch(() => {});
}

function deepFreeze<T extends object>(value: T): T {
  for (const key of Object.getOwnPropertyNames(value)) {
    const child = (value as Record<string, unknown>)[key];
    if (child && typeof child === "object") {
      deepFreeze(child);
    }
  }
  return Object.freeze(value);
}

// The window's own page may start sound from its first script, as under
// Electron's default autoplay policy: ambient music and a call's audio start
// with no press in this window (docs/live-prototype-security.md, "Sound").
// The window holds `document-user-activation-required`
// (REQUIRED_WEB_PREFERENCES), so the page is given a press here, before its
// first script runs; a reload gives it again. FRAME_ALLOW refuses every
// frame but the file viewer's and a panel's the captain has pressed in.
pressForSound();

// The one API under Infinitary's name, and under Firstmate 3000's beside it
// (the Infinitary rename keeps the old names readable): the same frozen
// surface twice, never a second one.
const frozen = deepFreeze(api);
contextBridge.exposeInMainWorld("infinitary", frozen);
contextBridge.exposeInMainWorld("firstmate", frozen);

// What the window is made of, on the document before the app's first
// render (docs/translucent-window.md): a translucent window's body paints
// the material tint; every other window paints the opaque void.
// The preload runs before the document element is born, so the mark set
// here is lost with it. The marks land again when the document turns
// interactive, which is before the page's module script runs (the card
// overlay's page reads its mark there, src/renderer/src/main.tsx), and once
// more at DOMContentLoaded.
// Which desktop the window is on, the same way: its keys, window controls
// and Settings rows follow it (src/shared/platform.ts). No mark is a Mac's.
// A Mac's macOS major version too, for the pages Apple moves settings between.
// The window's language and the way its text runs, the same way: the page
// reads its language from `lang` (docs/i18n.md, "The language fact").
const windowMaterial = windowMaterialFromArgv(process.argv);
const platform = platformFromArgv(process.argv);
const macVersion = macVersionFromArgv(process.argv);
const language = languageFromArgv(process.argv);
const computerLocale = localeFromArgv(process.argv);
// Every language the computer prefers, for the order of the script faces
// after the chosen font (docs/fonts.md, "Letters in other scripts").
const computerLanguages = computerLanguagesFromArgv(process.argv);
// The card overlay's page draws the stack alone (docs/card-overlay.md).
const cardOverlay = isCardOverlayArgv(process.argv);
// The call's chip over other apps draws the chip alone (docs/live-voice/chip-over-other-apps.md).
const callChip = isCallChipArgv(process.argv);
const markWindowMaterial = () => {
  document.documentElement?.setAttribute(WINDOW_MATERIAL_ATTRIBUTE, windowMaterial);
  if (platform) document.documentElement?.setAttribute(PLATFORM_ATTRIBUTE, platform);
  if (macVersion !== null)
    document.documentElement?.setAttribute(MAC_VERSION_ATTRIBUTE, String(macVersion));
  if (cardOverlay) document.documentElement?.setAttribute(CARD_OVERLAY_ATTRIBUTE, "");
  if (callChip) document.documentElement?.setAttribute(CALL_CHIP_ATTRIBUTE, "");
  document.documentElement?.setAttribute("lang", language);
  document.documentElement?.setAttribute("dir", textDirection(language));
  if (computerLocale)
    document.documentElement?.setAttribute(COMPUTER_LOCALE_ATTRIBUTE, computerLocale);
  if (computerLanguages.length > 0)
    document.documentElement?.setAttribute(
      COMPUTER_LANGUAGES_ATTRIBUTE,
      computerLanguages.join(","),
    );
};
markWindowMaterial();
document.addEventListener("readystatechange", markWindowMaterial, { once: true });
document.addEventListener("DOMContentLoaded", markWindowMaterial, { once: true });
