import * as m from "@shared/i18n/messages.generated";

/**
 * Words this browser says for itself on the first mate's list, such as Chrome
 * on Windows, from the browser string and touch points its page reads.
 */
export function browserName(said: string, touchPoints: number): string {
  // An iPad asks for desktop pages as a Macintosh does, and no Mac has a touch screen.
  const system = /iPhone/.test(said)
    ? "iPhone"
    : /iPad/.test(said) || (/Macintosh/.test(said) && touchPoints > 1)
      ? "iPad"
      : /Android/.test(said)
        ? "Android"
        : /Windows/.test(said)
          ? "Windows"
          : /Macintosh/.test(said)
            ? "Mac"
            : "Linux";
  // On an iPhone or iPad each browser signs with a name of its own.
  const browser = /Edg(A|iOS)?\//.test(said)
    ? "Edge"
    : /(Firefox|FxiOS)\//.test(said)
      ? "Firefox"
      : /(Chrome|CriOS)\//.test(said)
        ? "Chrome"
        : // A Home Screen page's string leaves out Safari's own word.
          /Safari\//.test(said) || system === "iPhone" || system === "iPad"
          ? "Safari"
          : "Browser";
  return m.devicesBrowserNameOn({ browser, system });
}
