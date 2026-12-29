import { inLanguage } from "@shared/i18n/current";
import { SOURCE_LANGUAGE } from "@shared/i18n/languages";
import { loadLanguage } from "@shared/i18n/load";
import * as m from "@shared/i18n/messages.generated";

let shown: HTMLElement | null = null;

function gone(): void {
  shown?.remove();
  shown = null;
}

/**
 * The address of a page this browser refused to open, to press
 * (docs/browser-door.md, "Pages it would open"). It stands outside the place
 * the window draws in, since the window knows nothing of a browser's refusal.
 */
export async function showBlockedPage(url: string): Promise<void> {
  // The window follows the captain's language and marks it here; the bridge started in the default one.
  const tag = document.documentElement.lang || SOURCE_LANGUAGE;
  await loadLanguage(tag);
  gone();
  const strip = document.createElement("div");
  strip.setAttribute("role", "status");
  strip.dataset.blockedPage = "";
  strip.style.cssText =
    "position:fixed;z-index:1000;inset-inline:0;bottom:var(--space-6);margin-inline:auto;" +
    "width:min(560px,calc(100vw - 32px));box-sizing:border-box;display:flex;align-items:center;" +
    "gap:var(--space-3);padding:var(--space-3) var(--space-4);background:var(--bg-1);" +
    "border:1px solid var(--line-2);border-radius:var(--radius-m);box-shadow:var(--shadow-2);" +
    "font-family:var(--font-ui);font-size:var(--text-sm);color:var(--fg-2)";
  const words = document.createElement("div");
  words.style.cssText = "flex:1;min-width:0";
  const line = document.createElement("div");
  line.textContent = inLanguage(tag, () => m.devicesBrowserPageBlocked());
  const link = document.createElement("a");
  link.href = url;
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  link.textContent = url;
  link.title = url;
  link.dir = "ltr";
  link.style.cssText =
    "display:block;margin-top:2px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" +
    "font-family:var(--font-mono);font-size:var(--text-xs);color:var(--accent)";
  link.addEventListener("click", () => setTimeout(gone));
  words.append(line, link);
  const dismiss = document.createElement("button");
  dismiss.type = "button";
  dismiss.textContent = inLanguage(tag, () => m.cardLinkRefusedDismiss());
  dismiss.style.cssText =
    "flex:none;font:inherit;color:var(--fg-2);background:none;border:1px solid var(--line-1);" +
    "border-radius:var(--radius-s);padding:4px 10px;cursor:pointer";
  dismiss.addEventListener("click", gone);
  strip.append(words, dismiss);
  document.body.append(strip);
  shown = strip;
}
