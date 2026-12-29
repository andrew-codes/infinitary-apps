import { inLanguage } from "@shared/i18n/current";
import * as m from "@shared/i18n/messages.generated";
import { type AuthPromptView, BEDROCK_PROVIDER_ID, BEDROCK_SIGN_IN } from "@shared/providers";
import { signInPlace } from "@shared/signIns";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { SignInStep } from "./SignInStep";

// INF-8661's plan, part 5: the home's sign-in step loses nothing it showed.
// Claude's own sign-in here sends its page and a box for the code that page
// shows in one go; the page's link is the only way back to a closed tab.

const noop = () => {};

describe("this computer's sign-in that sends a page and a paste box together", () => {
  it("keeps the provider's words, Open the sign-in page and Claude's own-subscription line above the box", () => {
    const html = renderToStaticMarkup(
      <SignInStep
        flow={{
          key: "claude:p1",
          providerId: "anthropic-claude",
          notice: {
            providerId: "anthropic-claude",
            kind: "auth_url",
            message: "Open this page in your browser to sign in to Claude.",
            url: "https://claude.ai/oauth/authorize?code=true",
          },
          prompt: {
            promptId: "p1",
            providerId: "anthropic-claude",
            kind: "manual_code",
            message: "Paste the code the page shows",
          },
        }}
        providerName="Claude"
        onAnswer={noop}
        onCancel={noop}
      />,
    );
    const words = html.indexOf("Open this page in your browser to sign in to Claude.");
    const box = html.indexOf("Paste the code the page shows");
    expect(words).toBeGreaterThan(-1);
    expect(box).toBeGreaterThan(words);
    expect(html).toContain("Open the sign-in page");
    expect(html).toContain("Copy address");
    expect(html).toContain("https://claude.ai/oauth/authorize?code=true");
    expect(html).toContain("Each Claude account must be your own subscription.");
  });

  // Intent: issue #616 & idea #513 - always show the sign-in address with Copy
  // address, and on opener failure show a clear alert pointing to the device
  // code only when the sign-in flow actually offered it.
  it("shows a no-browser alert pointing to the device code when deviceCodeOption is set", () => {
    const url = "https://auth.openai.com/oauth/authorize?client_id=app";
    const html = renderToStaticMarkup(
      <SignInStep
        flow={{
          key: "codex:p1",
          providerId: "openai-codex",
          notice: {
            providerId: "openai-codex",
            kind: "auth_url",
            message: "A browser window should open. Complete login to finish.",
            url,
            openFailed: true,
            deviceCodeOption: true,
          },
          prompt: {
            promptId: "p1",
            providerId: "openai-codex",
            kind: "manual_code",
            message:
              "Complete login in your browser, or paste the authorization code / redirect URL here:",
          },
        }}
        providerName="Codex"
        onAnswer={noop}
        onCancel={noop}
      />,
    );
    expect(html).toContain('role="alert"');
    expect(html).toContain("No browser opened.");
    expect(html).toContain("Sign in with a device code");
    expect(html).toContain(url);
    expect(html).toContain("Copy address");
  });

  it("shows the general no-browser alert for Codex saved-reset sign-in when deviceCodeOption is absent", () => {
    const url = "https://auth.openai.com/oauth/authorize?client_id=saved-reset";
    const html = renderToStaticMarkup(
      <SignInStep
        flow={{
          key: "codex:saved-reset",
          providerId: "openai-codex",
          notice: {
            providerId: "openai-codex",
            kind: "auth_url",
            message:
              "Sign in to the ChatGPT account of Personal in your browser, so Codex can use its saved reset.",
            url,
            openFailed: true,
          },
        }}
        providerName="Codex"
        onAnswer={noop}
        onCancel={noop}
      />,
    );
    expect(html).toContain('role="alert"');
    expect(html).toContain("No browser opened.");
    expect(html).not.toContain("Sign in with a device code");
    expect(html).toContain(url);
    expect(html).toContain("Copy address");
  });

  it("shows the general no-browser alert on non-Codex providers when openFailed is set", () => {
    const url = "https://claude.ai/oauth/authorize?code=true";
    const html = renderToStaticMarkup(
      <SignInStep
        flow={{
          key: "claude:p2",
          providerId: "anthropic-claude",
          notice: {
            providerId: "anthropic-claude",
            kind: "auth_url",
            message: "Open this page in your browser to sign in to Claude.",
            url,
            openFailed: true,
          },
        }}
        providerName="Claude"
        onAnswer={noop}
        onCancel={noop}
      />,
    );
    expect(html).toContain('role="alert"');
    expect(html).toContain("No browser opened.");
    expect(html).not.toContain("Sign in with a device code");
    expect(html).toContain(url);
    expect(html).toContain("Copy address");
  });
});

// INF-17677, "Codex sign-in in plain words": the question Pi asks for Codex
// (`openai-codex.js`) shows in the app's words, and one button is filled.
describe("a sign-in that offers more than one way in", () => {
  const ask = (options: { id: string; label: string }[]) =>
    renderToStaticMarkup(
      <SignInStep
        flow={{
          key: "codex:ways",
          providerId: "openai-codex",
          prompt: {
            promptId: "ways",
            providerId: "openai-codex",
            kind: "select",
            message: "Select OpenAI Codex login method:",
            options,
          },
        }}
        providerName="Codex"
        onAnswer={noop}
        onCancel={noop}
      />,
    );
  const PI_WAYS = [
    { id: "browser", label: "Browser login (default)" },
    { id: "device_code", label: "Device code login (headless)" },
  ];
  /** Each button's words, and whether it is filled with the accent. */
  const buttons = (html: string) =>
    [...html.matchAll(/<button([^>]*)>(.*?)<\/button>/g)].map(([, attributes, inner]) => ({
      words: inner?.replace(/<[^>]*>/g, ""),
      filled: /background:var\(--accent\)/.test(attributes ?? ""),
    }));

  it("asks how to connect Codex, with the browser as the one filled button", () => {
    const html = ask(PI_WAYS);
    expect(html).toContain("How do you want to connect Codex?");
    expect(html).not.toContain("Select OpenAI Codex login method:");
    expect(buttons(html)).toEqual([
      { words: "Sign in with your browser", filled: true },
      { words: "Sign in with a device code", filled: false },
      { words: "Cancel", filled: false },
    ]);
  });

  it("keeps the provider's own words whole once it offers a way the app has no words for", () => {
    const html = ask([...PI_WAYS, { id: "passkey", label: "Passkey" }]);
    expect(html).toContain("Select OpenAI Codex login method:");
    expect(buttons(html).map((button) => button.words)).toEqual([
      "Browser login (default)",
      "Device code login (headless)",
      "Passkey",
      "Cancel",
    ]);
  });
});

// Issue #1676: after AWS profile, signing in to Amazon Bedrock for another
// computer still asked for an API key, which someone with a profile lacks.
describe("Bedrock's sign-in for another computer", () => {
  const MINI = { ...signInPlace({ name: "Mac mini", onThisMac: false }), onThisMac: false };
  const BUILDER = {
    ...signInPlace({ name: "Mac mini", user: "builder", onThisMac: true }),
    onThisMac: true,
  };
  type Flow = Parameters<typeof SignInStep>[0]["flow"];
  const draw = (flow: Pick<Flow, "prompt" | "ended">, place = MINI) =>
    renderToStaticMarkup(
      <SignInStep
        flow={{ key: "s1:p1", providerId: BEDROCK_PROVIDER_ID, ...flow }}
        providerName="Amazon Bedrock"
        place={place}
        onAnswer={noop}
        onCancel={noop}
      />,
    );
  const ask = (prompt: Pick<AuthPromptView, "kind" | "message"> & Partial<AuthPromptView>) => ({
    prompt: { promptId: "p1", providerId: BEDROCK_PROVIDER_ID, ...prompt },
  });
  const approve = (language: string) =>
    ask({
      kind: "select",
      message: inLanguage(language, () => m.bedrockSignInApproveLocal({ host: "127.0.0.1:8080" })),
      options: [{ id: "send:local", label: m.bedrockSignInSend() }],
    });

  // The questions as src/core/pi/bedrock.ts asks them.
  it.each([
    { message: "Which AWS region should this account use?", placeholder: "us-west-2" },
    { message: "Enter your AWS profile name.", placeholder: "default", value: "studio" },
  ])("asks $message in its own words and a readable box, never for a key", (question) => {
    const html = draw(ask({ kind: "text", ...question }));
    expect(html).toContain(`>${question.message}<`);
    const box = /<input[^>]*>/.exec(html)?.[0];
    expect(box).toContain('type="text"');
    expect(box).toContain(`aria-label="${question.message}"`);
    expect(box).toContain(`placeholder="${question.placeholder}"`);
    expect(box).toContain(`value="${question.value ?? ""}"`);
    expect(html).not.toMatch(/API key|paste your key/);
  });

  it("names that computer in a choice and in why the sign-in failed", () => {
    const choice = ask({
      kind: "select",
      message: "How do you want to connect to Amazon Bedrock?",
      options: [{ id: "profile", label: BEDROCK_SIGN_IN.profile }],
    });
    expect(draw(choice)).toContain("AWS profile on Mac mini");
    expect(
      draw({
        ended: {
          outcome: "failed",
          error: "Enter the name of an AWS profile on this computer.",
        },
      }),
    ).toContain("Enter the name of an AWS profile on Mac mini.");
  });

  it.each([
    ["en", "Requests will go to 127.0.0.1:8080, on Mac mini."],
    ["ar", "ستذهب الطلبات إلى 127.0.0.1:8080، على Mac mini."],
    ["cs", "Požadavky půjdou na adresu 127.0.0.1:8080, na počítači Mac mini."],
    ["de", "Anfragen gehen an 127.0.0.1:8080, auf Mac mini."],
    ["es", "Las solicitudes irán a 127.0.0.1:8080, en Mac mini."],
    ["fr", "Les requêtes iront à 127.0.0.1:8080, sur Mac mini."],
    ["ja", "リクエストはMac mini上の 127.0.0.1:8080 に送られます。"],
    ["ko", "요청은 Mac mini의 127.0.0.1:8080(으)로 갑니다."],
    ["pl", "Żądania będą trafiać pod adres 127.0.0.1:8080, na komputerze Mac mini."],
    ["pt-BR", "As solicitações irão para 127.0.0.1:8080, em Mac mini."],
    ["ru", "Запросы будут отправляться на адрес 127.0.0.1:8080 на Mac mini."],
    ["vi", "Các yêu cầu sẽ đi đến 127.0.0.1:8080, trên Mac mini."],
    ["zh-Hans", "请求将发送到 127.0.0.1:8080，位于Mac mini上。"],
    ["zh-Hant", "要求將傳送到 127.0.0.1:8080，位於Mac mini上。"],
  ])("names that computer where a local address answers, worded in %s", (language, words) => {
    expect(draw(approve(language))).toContain(words);
  });

  it("keeps this computer for another user on it", () => {
    expect(draw(approve("en"), BUILDER)).toContain(
      "Requests will go to 127.0.0.1:8080, on this computer.",
    );
  });
});
