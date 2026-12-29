import { describe, expect, it } from "vitest";
import { setComputerLocale, setCurrentLanguage } from "../i18n/current";
import {
  FRAME_COMPARE_WORDS_ATTRIBUTE,
  FRAME_COPIED_WORD_ATTRIBUTE,
  FRAME_COPY_WORD_ATTRIBUTE,
} from "./bridge";
import { FRAME_CSP } from "./containment";
import {
  buildFrameDocument,
  buildPanelDocument,
  cardFrameMountRequestSchema,
  FRAME_LOCALE_ATTRIBUTE,
  frameMountRequestSchema,
  frameTemplateSchema,
  scriptSafeJson,
} from "./frameDocument";
import { FRAME_BRIDGE_SCRIPT } from "./frameScript";

// The bridge's Copy on a block of text to take out reads its words, the catalog's English
// Copy and Copied here, from the document's <html> (docs/card-authoring.md, "Text to take out").
const COPY_WORDS = `${FRAME_COPY_WORD_ATTRIBUTE}="Copy" ${FRAME_COPIED_WORD_ATTRIBUTE}="Copied"`;
// INF-16998's approved plan: the bridge draws a Before and After pair's words from the catalog in
// the document's language; the value keeps both shares as placeholders it fills as the line moves.
const COMPARE_WORDS = `${FRAME_COMPARE_WORDS_ATTRIBUTE}="${JSON.stringify({
  before: "Before",
  after: "After",
  slider: "Slider",
  side: "Side by side",
  modes: "Compare as",
  pair: "Before and After",
  value: "Before {before}, After {after}",
  beforeEnds: "Before ends here",
  afterEnds: "After ends here",
}).replaceAll('"', "&quot;")}"`;

describe("the frame document", () => {
  it("assembles head, bridge, markup, and an optional template script in order", () => {
    const document = buildFrameDocument({
      csp: FRAME_CSP,
      theme: "light",
      title: 'Observe "dev"',
      style: "body { color: red; }",
      html: "<main>hi</main>",
      script: "console.log(1);",
    });
    const order = [
      "<!doctype html>",
      `<html lang="en" dir="ltr" ${COPY_WORDS} ${COMPARE_WORDS} data-theme="light">`,
      '<meta http-equiv="Content-Security-Policy" content="',
      '<meta charset="utf-8">',
      "<title>Observe &quot;dev&quot;</title>",
      "<style>body { color: red; }</style>",
      `<script>${FRAME_BRIDGE_SCRIPT}</script>`,
      '<body data-theme="light">',
      "<main>hi</main>",
      "<script>console.log(1);</script>",
      "</body>",
    ];
    let cursor = -1;
    for (const part of order) {
      const at = document.indexOf(part, cursor + 1);
      expect(at, part).toBeGreaterThan(cursor);
      cursor = at;
    }
    expect(document).toContain(`content="${FRAME_CSP.replaceAll('"', "&quot;")}"`);
  });

  it("marks a card's page held, and no other document (FI3-871)", () => {
    const parts = { csp: FRAME_CSP, theme: "dark" as const, style: "", html: "<p>x</p>" };
    expect(buildFrameDocument({ ...parts, held: true })).toContain(
      `<html lang="en" dir="ltr" ${COPY_WORDS} ${COMPARE_WORDS} data-theme="dark" data-inf-held>`,
    );
    expect(buildFrameDocument(parts)).toContain(
      `<html lang="en" dir="ltr" ${COPY_WORDS} ${COMPARE_WORDS} data-theme="dark">`,
    );
    expect(buildFrameDocument(parts)).not.toMatch(/<html[^>]*data-inf-held/);
  });

  // INF-16998's approved plan: a Before and After pair's words come from the catalog in the
  // frame's language, so an Arabic card's switch and spoken value are Arabic.
  it("carries a Before and After pair's words in the frame's language", () => {
    const parts = { csp: FRAME_CSP, theme: "dark" as const, style: "", html: "<p>x</p>" };
    const html = buildFrameDocument({ ...parts, language: "ar" }).match(/<html[^>]*>/)?.[0] ?? "";
    const quoted = html.match(new RegExp(`${FRAME_COMPARE_WORDS_ATTRIBUTE}="([^"]*)"`))?.[1] ?? "";
    expect(JSON.parse(quoted.replaceAll("&quot;", '"').replaceAll("&amp;", "&"))).toMatchObject({
      before: "قبل",
      after: "بعد",
      side: "جنبًا إلى جنب",
      value: "قبل {before}، بعد {after}",
    });
    expect(html).toContain('dir="rtl"');
  });

  // INF-3674's approved plan: a right-to-left language ships in the first round, so a frame runs the way the window does.
  it("is born speaking the window's language, running right to left in a right-to-left one", () => {
    const parts = { csp: FRAME_CSP, theme: "dark" as const, style: "", html: "<p>x</p>" };
    expect(buildFrameDocument({ ...parts, language: "ar-XB" })).toContain(
      '<html lang="ar-XB" dir="rtl"',
    );
    setCurrentLanguage("ar-XB");
    try {
      expect(buildFrameDocument(parts)).toContain('<html lang="ar-XB" dir="rtl"');
      expect(
        buildPanelDocument({
          ...parts,
          title: "Now",
          importMap: "{}",
          config: { module: "x" } as never,
          bootIntegrity: "sha384-x",
        }),
      ).toContain('<html lang="ar-XB" dir="rtl"');
    } finally {
      setCurrentLanguage("en");
    }
  });

  // The captain's answer to the review of the first languages (INF-3850):
  // English writes dates in the computer's own forms, which a bare date call
  // in a frame loses in the packaged Mac app, so the frame's document names
  // the locale for its date calls; another language names its own.
  it("names the locale a frame's dates take: the computer's in English, the language's otherwise", () => {
    const parts = { csp: FRAME_CSP, theme: "dark" as const, style: "", html: "<p>x</p>" };
    setComputerLocale("en-GB");
    try {
      expect(buildFrameDocument(parts)).toContain(
        `<html lang="en" dir="ltr" ${FRAME_LOCALE_ATTRIBUTE}="en-GB" ${COPY_WORDS} ${COMPARE_WORDS} data-theme="dark">`,
      );
      expect(buildFrameDocument({ ...parts, language: "ja" })).toContain(
        `<html lang="ja" dir="ltr" ${FRAME_LOCALE_ATTRIBUTE}="ja"`,
      );
    } finally {
      setComputerLocale(undefined);
    }
  });

  it("refuses a template whose text would close its own element early", () => {
    expect(frameTemplateSchema.safeParse({ html: "<p>ok</p>" }).success).toBe(true);
    expect(frameTemplateSchema.safeParse({ html: "<p>ok</p>", script: "1;" }).success).toBe(true);
    expect(frameTemplateSchema.safeParse({ html: "</body><script>x</script>" }).success).toBe(
      false,
    );
    expect(
      frameTemplateSchema.safeParse({ html: "<p>ok</p>", script: "'</SCRIPT>'" }).success,
    ).toBe(false);
    expect(frameTemplateSchema.safeParse({ html: "<p>ok</p>", script: "" }).success).toBe(false);
    expect(
      frameMountRequestSchema.safeParse({
        title: "T",
        theme: "dark",
        style: "</style><script>x</script>",
        template: { html: "" },
      }).success,
    ).toBe(false);
    expect(frameTemplateSchema.safeParse({ html: "<p>ok</p>", main: "index.js" }).success).toBe(
      false,
    );
    expect(
      cardFrameMountRequestSchema.safeParse({
        title: "Card",
        theme: "dark",
        style: "",
        template: { html: '<script>const sample = "</body>";</script>' },
        kind: "card",
      }).success,
    ).toBe(true);
  });
});

describe("a panel mount request", () => {
  const base = { title: "Tasks", theme: "dark", style: "body{}", kind: "panel" };

  it("names one of the app's own panels or an added panel's compiled version, and nothing else", () => {
    const ok = (panel: unknown, config: unknown = { id: "now", reads: [], sql: [] }) =>
      frameMountRequestSchema.safeParse({ ...base, panel, config }).success;
    expect(ok({ source: "builtin", id: "now" })).toBe(true);
    expect(ok({ source: "installed", id: "token-meter", version: "0123456789abcdef" })).toBe(true);
    // Not a panel the bundle carries, not a compiler version, not a path.
    expect(ok({ source: "builtin", id: "observe" })).toBe(false);
    expect(ok({ source: "installed", id: "token-meter", version: "../../main" })).toBe(false);
    expect(ok({ source: "installed", id: "../x", version: "0123456789abcdef" })).toBe(false);
    expect(ok({ source: "path", path: "/etc" })).toBe(false);
    // The runtime's config carries only panel reads and published views.
    expect(
      ok({ source: "builtin", id: "now" }, { id: "now", reads: ["tasks.board"], sql: [] }),
    ).toBe(true);
    expect(
      ok({ source: "builtin", id: "now" }, { id: "now", reads: ["observe.sessions"], sql: [] }),
    ).toBe(false);
    expect(ok({ source: "builtin", id: "now" }, { id: "now", reads: [], sql: ["cards"] })).toBe(
      false,
    );
    // A panel mount carries no template to hash and serve.
    expect(
      frameMountRequestSchema.safeParse({
        ...base,
        panel: { source: "builtin", id: "now" },
        config: { id: "now", reads: [], sql: [] },
        template: { html: "<script>1</script>" },
      }).success,
    ).toBe(false);
  });

  it("writes JSON a script element cannot be closed by", () => {
    const text = scriptSafeJson({ id: "</script><script>alert(1)</script>", n: "a&b>" });
    expect(text).not.toMatch(/[<>&]/);
    expect(JSON.parse(text)).toEqual({ id: "</script><script>alert(1)</script>", n: "a&b>" });
  });
});
