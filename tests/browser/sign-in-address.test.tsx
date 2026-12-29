import type { AuthNotice } from "@shared/providers";
import { type DeviceSignInFlow, signInPlace } from "@shared/signIns";
import { createRoot } from "react-dom/client";
import { afterEach, expect, test } from "vitest";
import { userEvent } from "vitest/browser";
import { SignInStep } from "../../src/renderer/src/accounts/SignInStep";
import { computerFlow, forgeFlow } from "../../src/renderer/src/accounts/signInFlow";
import { fakeBridge } from "./bridge";
import { button, clipboard, shown } from "./devicesTab";

// Intent: issue #616 & idea #513 - the auth_url sign-in step always shows the
// sign-in address with a keyboard-accessible Copy address button, and shows a
// clear no-browser alert when opening the page fails while keeping the address.
// Issue #1354 - the device-code step (GitHub's, under WSL with no working
// opener) does the same: the full address with Copy address, and the alert
// when Copy code and open finds no browser.

// The page's own clipboard is the prototype's; the stand-in shadows it.
afterEach(() => {
  Reflect.deleteProperty(navigator, "clipboard");
});

const CODEX_URL = "https://auth.openai.com/oauth/authorize?client_id=app&state=test";

const CODEX_NOTICE: AuthNotice = {
  providerId: "openai-codex",
  kind: "auth_url",
  message: "A browser window should open. Complete login to finish.",
  url: CODEX_URL,
  deviceCodeOption: true,
};

test("auth_url step copies the sign-in address and reports opener failure", async () => {
  const copied = clipboard().written;

  const bridge = fakeBridge({
    "inf:app:open-external": () => {
      throw new Error("xdg-open failed with exit code 3");
    },
  });
  Object.defineProperty(window, "infinitary", { configurable: true, value: bridge.api });

  const mount = document.createElement("div");
  document.body.append(mount);
  const root = createRoot(mount);
  root.render(
    <SignInStep
      framed
      flow={{
        key: "codex:p1",
        providerId: "openai-codex",
        notice: CODEX_NOTICE,
        prompt: {
          promptId: "p1",
          providerId: "openai-codex",
          kind: "manual_code",
          message:
            "Complete login in your browser, or paste the authorization code / redirect URL here:",
        },
      }}
      providerName="Codex"
      onAnswer={() => {}}
      onCancel={() => {}}
    />,
  );

  try {
    const aside = await shown("[data-connect-aside]");
    expect(aside.querySelector("[data-sign-in-url]")?.textContent).toBe(CODEX_URL);
    expect(aside.querySelector("[data-sign-in-open-failed]")).toBeNull();

    // Copy works by click and by keyboard.
    const copy = button(aside, "Copy address");
    await userEvent.click(copy);
    expect(copied).toEqual([CODEX_URL]);
    expect(aside.innerText).toContain("Address copied.");

    button(aside, "Open the sign-in page").focus();
    await userEvent.tab();
    expect(document.activeElement).toBe(copy);
    await userEvent.keyboard("{Enter}");
    expect(copied).toEqual([CODEX_URL, CODEX_URL]);

    // Pressing Open the sign-in page when the opener rejects shows the alert
    // pointing to the device code and keeps the address to copy.
    await userEvent.click(button(aside, "Open the sign-in page"));
    const alert = await shown("[data-sign-in-open-failed]");
    expect(alert.getAttribute("role")).toBe("alert");
    expect(alert.textContent).toContain("No browser opened.");
    expect(alert.textContent).toContain("Sign in with a device code");
    expect(aside.querySelector("[data-sign-in-url]")?.textContent).toBe(CODEX_URL);
  } finally {
    root.unmount();
    mount.remove();
  }
});

const DEVICE_PAGE = "https://github.com/login/device";

test("device-code step shows its address to copy and reports opener failure", async () => {
  const copied = clipboard().written;

  // Main's Linux opener rejects when xdg-open exits non-zero, as xdg-utils
  // 1.1.3 does under WSL with no Linux browser.
  const bridge = fakeBridge({
    "inf:app:open-external": () => {
      throw new Error("Could not open a browser for this link.");
    },
  });
  Object.defineProperty(window, "infinitary", { configurable: true, value: bridge.api });

  const flow = forgeFlow(
    {
      flow: {
        host: "github.com",
        userCode: "WDJB-MJHT",
        verificationUri: DEVICE_PAGE,
        expiresAt: Date.now() + 15 * 60_000,
      },
      ended: null,
    },
    () => "",
  );
  if (!flow) throw new Error("forgeFlow drew no step for a waiting device flow");
  const mount = document.createElement("div");
  document.body.append(mount);
  const root = createRoot(mount);
  root.render(
    <SignInStep
      flow={flow}
      providerName="GitHub"
      page="GitHub"
      onAnswer={() => {}}
      onCancel={() => {}}
    />,
  );

  try {
    const step = await shown("[data-code-step]");
    expect(step.querySelector("[data-sign-in-url]")?.textContent).toBe(DEVICE_PAGE);
    expect(step.querySelector("[data-sign-in-open-failed]")).toBeNull();

    await userEvent.click(button(step, "Copy address"));
    expect(copied).toEqual([DEVICE_PAGE]);
    expect(step.innerText).toContain("Address copied.");

    await userEvent.click(button(step, "Copy code and open GitHub"));
    const alert = await shown("[data-sign-in-open-failed]");
    expect(alert.getAttribute("role")).toBe("alert");
    expect(alert.textContent).toBe(
      "No browser opened. Copy the sign-in address below and open it in a browser.",
    );
    expect(step.querySelector("[data-sign-in-url]")?.textContent).toBe(DEVICE_PAGE);
    expect(copied).toEqual([DEVICE_PAGE, "WDJB-MJHT"]);

    // A later press the opener takes clears the alert.
    bridge.answer("inf:app:open-external", { ok: true });
    await userEvent.click(button(step, "Copy code and open GitHub"));
    await expect.poll(() => step.querySelector("[data-sign-in-open-failed]")).toBeNull();
    expect(bridge.requests("inf:app:open-external")).toEqual([[DEVICE_PAGE], [DEVICE_PAGE]]);
  } finally {
    root.unmount();
    mount.remove();
  }
});

// Intent: a bug found on main (INF-20540) - signing in to Claude or Codex for
// another computer, Open the link did nothing when the window's own computer
// could not open a browser, and the address was nowhere on the page. The step
// shows the address to copy before any press, since an opener can also report
// success and open nothing, and says so when an open fails.

const MINI = signInPlace({ name: "Mac mini", onThisMac: false });

/** What each provider's client on that computer prints, as its own sign-in sends it here. */
const CLAUDE_THERE: DeviceSignInFlow = {
  signInId: "claude-there",
  deviceId: "mini",
  providerId: "anthropic-claude",
  target: "account",
  phase: "running",
  link: "https://claude.com/cai/oauth/authorize?code=true&redirect_uri=https%3A%2F%2Fplatform.claude.com%2Foauth%2Fcode%2Fcallback&state=s1",
  notice: {
    providerId: "anthropic-claude",
    kind: "auth_url",
    message: "Open the link in your browser and sign in. Then paste the code it shows.",
    url: "https://claude.com/cai/oauth/authorize?code=true&redirect_uri=https%3A%2F%2Fplatform.claude.com%2Foauth%2Fcode%2Fcallback&state=s1",
  },
  prompt: {
    promptId: "p1",
    providerId: "anthropic-claude",
    kind: "manual_code",
    message: "Paste the code Claude shows.",
  },
};
const CODEX_THERE_LINK =
  "https://auth.openai.com/oauth/authorize?response_type=code&client_id=app_x&redirect_uri=http%3A%2F%2Flocalhost%3A1455%2Fauth%2Fcallback&state=s1";
const CODEX_THERE: DeviceSignInFlow = {
  signInId: "codex-there",
  deviceId: "mini",
  providerId: "openai-codex",
  target: "account",
  phase: "running",
  link: CODEX_THERE_LINK,
  notice: { ...CODEX_NOTICE, url: CODEX_THERE_LINK },
  prompt: {
    promptId: "p1",
    providerId: "openai-codex",
    kind: "manual_code",
    message: "Paste the authorization code or redirect URL here:",
  },
};

test.each([
  {
    name: "Claude",
    flow: CLAUDE_THERE,
    field: "The code for Mac mini",
    alert: "No browser opened. Copy the sign-in address below and open it in a browser.",
  },
  {
    name: "Codex",
    flow: CODEX_THERE,
    field: "The address for Mac mini",
    alert:
      "No browser opened. Copy the sign-in address below and open it in a browser, or cancel and choose Sign in with a device code.",
  },
])(
  "another computer's $name sign-in shows its address to copy and reports opener failure",
  async ({ name, flow, field, alert }) => {
    const copied = clipboard().written;
    const bridge = fakeBridge({
      "inf:app:open-external": () => {
        throw new Error("Could not open a browser for this link.");
      },
    });
    Object.defineProperty(window, "infinitary", { configurable: true, value: bridge.api });
    const mount = document.createElement("div");
    document.body.append(mount);
    const root = createRoot(mount);
    const answers: (string | null)[] = [];
    const draw = (running: DeviceSignInFlow) => {
      const view = computerFlow(running, Date.now());
      if (!view) throw new Error("computerFlow drew no step for a running sign-in");
      root.render(
        <SignInStep
          flow={view}
          providerName={name}
          place={MINI}
          onAnswer={(value) => answers.push(value)}
          onCancel={() => {}}
        />,
      );
    };
    draw(flow);
    try {
      const step = await shown("[data-sign-in-there]");
      const address = () => step.querySelector("[data-sign-in-url]")?.textContent;
      const failure = () => step.querySelector("[data-sign-in-open-failed]");
      expect(address()).toBe(flow.link);
      expect(failure()).toBeNull();

      // Copy works by click and, one Tab after Open the link, by keyboard.
      const copy = button(step, "Copy address");
      await userEvent.click(copy);
      expect(copied).toEqual([flow.link]);
      expect(step.innerText).toContain("Address copied.");
      button(step, "Open the link").focus();
      await userEvent.tab();
      expect(document.activeElement).toBe(copy);
      await userEvent.keyboard("{Enter}");
      expect(copied).toEqual([flow.link, flow.link]);

      await userEvent.click(button(step, "Open the link"));
      await expect.poll(() => failure()?.textContent).toBe(alert);
      expect(failure()?.getAttribute("role")).toBe("alert");
      expect(address()).toBe(flow.link);

      // What the browser elsewhere shows still goes to that computer.
      const box = step.querySelector<HTMLInputElement>(`input[aria-label="${field}"]`);
      if (!box) throw new Error(`No box named ${field}`);
      await userEvent.fill(box, "pasted-back");
      await userEvent.click(button(step, "Send to Mac mini"));
      expect(answers).toEqual(["pasted-back"]);

      // A later press the opener takes clears the alert; the address stays.
      bridge.answer("inf:app:open-external", { ok: true });
      await userEvent.click(button(step, "Open the link"));
      await expect.poll(failure).toBeNull();
      expect(address()).toBe(flow.link);
      expect(bridge.requests("inf:app:open-external")).toEqual([[flow.link], [flow.link]]);

      // Once answered, the step waits on that computer with the link still
      // offered, and it keeps the same way out.
      const { prompt: _answered, ...waiting } = flow;
      draw(waiting);
      await expect.poll(() => step.querySelector("input")).toBeNull();
      expect(address()).toBe(flow.link);
      bridge.answer("inf:app:open-external", () => {
        throw new Error("Could not open a browser for this link.");
      });
      await userEvent.click(button(step, "Open the link"));
      await expect.poll(() => failure()?.textContent).toBe(alert);
    } finally {
      root.unmount();
      mount.remove();
    }
  },
);
