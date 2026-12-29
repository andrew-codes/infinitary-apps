import { BROWSER_LINK_PATH } from "@shared/browsers";
import * as m from "@shared/i18n/messages.generated";

/** Whether the page runs from a Home Screen or as an app of its own, where no link can open it. */
export function onHomeScreen(): boolean {
  return (
    matchMedia("(display-mode: standalone)").matches ||
    (navigator as { standalone?: boolean }).standalone === true
  );
}

/** The one-use code in a link Control from a web browser made, or null for any other words. */
export function codeOfLink(pasted: string): string | null {
  try {
    const link = new URL(pasted.trim());
    const code = link.hash.slice(1);
    return link.pathname === BROWSER_LINK_PATH && /^[A-Za-z0-9_-]{43}$/.test(code) ? code : null;
  } catch {
    return null;
  }
}

/**
 * Asks for a link to pair with (docs/browser-door.md, "On an iPhone or
 * iPad"): a page on a Home Screen keeps its own storage, apart from Safari's,
 * so it holds no key until it pairs there. Settles once a link is pasted.
 */
export function askForLink(problem?: string): Promise<string> {
  return new Promise((done) => {
    const form = document.createElement("form");
    form.className = "inf-browser-page-line";
    form.style.cssText =
      "display:flex;flex-direction:column;gap:12px;max-width:420px;font-family:system-ui";
    const label = document.createElement("label");
    label.style.cssText = "display:flex;flex-direction:column;gap:8px";
    label.append(m.devicesBrowserPageHomeScreen());
    const field = document.createElement("input");
    field.type = "url";
    field.required = true;
    field.autocomplete = "off";
    field.dir = "ltr";
    // Under 16px, an iPhone zooms the page as the field takes focus.
    field.style.cssText =
      "font:inherit;font-size:16px;padding:10px;min-height:44px;box-sizing:border-box";
    label.append(field);
    const said = document.createElement("div");
    said.setAttribute("role", "alert");
    const say = (words: string) => {
      said.textContent = words;
      said.hidden = words === "";
    };
    say(problem ?? "");
    const pair = document.createElement("button");
    pair.type = "submit";
    pair.textContent = m.devicesBrowserPagePair();
    pair.style.cssText = "font:inherit;min-height:44px";
    form.append(label, said, pair);
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      const code = codeOfLink(field.value);
      if (code) done(code);
      else say(m.devicesBrowserPageLinkUnread());
    });
    document.getElementById("root")?.replaceChildren(form);
  });
}
