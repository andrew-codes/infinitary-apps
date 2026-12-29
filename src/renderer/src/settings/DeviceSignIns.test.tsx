import type { AccountView } from "@shared/accounts";
import { inLanguage } from "@shared/i18n/current";
import {
  KEYCHAIN_VALUE_FAILURE_DETAIL,
  KEYCHAIN_VALUE_FAILURE_THERE,
  type QuotaProviderView,
} from "@shared/quota";
import {
  type DeviceSignInFlow,
  type DeviceSignIns,
  deviceSignInFlowSchema,
  returnsToLoopback,
  signInPlace,
  wordedPlace,
} from "@shared/signIns";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ProviderChips } from "../accounts/ConnectChips";
import { SignInStep } from "../accounts/SignInStep";
import { computerFlow } from "../accounts/signInFlow";
import { AccountRow } from "./AccountRow";
import { OutOfReachNote } from "./DeviceSignIns";

/**
 * A sign-in on a computer that runs work, as the captain reads it in
 * Settings -> Intelligence (design skill components/devices/SignInOnAMac):
 * a key or a code typed here and where it goes, a code to read, and the
 * ways it ends.
 */

const MINI = signInPlace({ name: "Mac mini", onThisMac: false });
const BUILDER = signInPlace({ name: "This computer", user: "builder", onThisMac: true });
const noop = () => {};

type FlowFields = Partial<Omit<DeviceSignInFlow, "ended">> & {
  ended?: { kind: "ended"; outcome: string; error?: string };
};

/** A computer's sign-in as its group draws it: the one sign-in step, given that computer's place. */
function step(
  flow: FlowFields,
  place: { label: string; where: string; who: string },
  providerName: string,
  deviceId = "mini",
) {
  const view = computerFlow(
    deviceSignInFlowSchema.parse({
      signInId: "s1",
      deviceId,
      providerId: "openai-codex",
      target: "account",
      phase: flow.ended ? "ended" : "running",
      ...flow,
    }),
    Date.now(),
  );
  return view ? (
    <SignInStep
      flow={view}
      providerName={providerName}
      place={{ ...place, onThisMac: place === BUILDER }}
      onAnswer={noop}
      onCancel={noop}
    />
  ) : null;
}

function render(flow: FlowFields, place = MINI, providerName = "Codex") {
  return renderToStaticMarkup(step(flow, place, providerName));
}

describe("a sign-in on a computer that runs work", () => {
  it("names another Mac by its name, and another user on this Mac as the design does", () => {
    expect(wordedPlace(MINI)).toEqual({ label: "Mac mini", where: "on Mac mini", who: "Mac mini" });
    expect(wordedPlace(BUILDER)).toEqual({
      label: "Running as Builder",
      where: "as Builder",
      who: "Builder",
    });
    expect(MINI).toMatchObject(wordedPlace(MINI));
    expect(BUILDER).toMatchObject(wordedPlace(BUILDER));
  });

  it("says where the sign-in goes in the window's own language", () => {
    const html = inLanguage("de", () =>
      renderToStaticMarkup(
        step(
          {
            providerId: "openrouter",
            prompt: {
              promptId: "p1",
              providerId: "openrouter",
              kind: "secret",
              message: "Enter key",
            },
          },
          wordedPlace(BUILDER),
          "OpenRouter",
          "builder",
        ),
      ),
    );
    expect(html).toContain("Bei OpenRouter als Builder anmelden");
    expect(html).not.toContain("as Builder");
  });

  it("asks for a key for that computer, and says where it goes and that nothing stays here", () => {
    const html = render(
      {
        prompt: { promptId: "p1", providerId: "openrouter", kind: "secret", message: "Enter key" },
      },
      BUILDER,
      "OpenRouter",
    );
    expect(html).toContain("Sign in to OpenRouter as Builder");
    expect(html).toContain("Paste an OpenRouter API key for Builder.");
    expect(html).toContain('type="password"');
    expect(html).toContain("It goes to Builder once. This computer keeps no copy.");
    // Nothing to send while the box is empty.
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Send to Builder<\/button>/);
  });

  /** A browser sign-in waiting for what the captain pastes, after `link` opened here. */
  const pasteBack = (link: string, place = MINI, providerName = "Codex") =>
    render(
      {
        link,
        notice: { providerId: "p", kind: "auth_url", message: "", url: link },
        prompt: { promptId: "p2", providerId: "p", kind: "manual_code", message: "Paste" },
      },
      place,
      providerName,
    );
  /** Codex's link, as Pi makes it: it sends the browser back to the Mac it opens on. */
  const CODEX_LINK =
    "https://auth.openai.com/oauth/authorize?response_type=code&client_id=app_x&redirect_uri=http%3A%2F%2Flocalhost%3A1455%2Fauth%2Fcallback&state=s1";

  it("asks for the code Claude's page shows, with the link to open here", () => {
    const html = pasteBack(
      "https://claude.com/cai/oauth/authorize?code=true&redirect_uri=https%3A%2F%2Fplatform.claude.com%2Foauth%2Fcode%2Fcallback&state=s1",
      MINI,
      "Claude",
    );
    expect(html).toContain(
      "Open the link in your browser here and sign in. Then paste the code it shows.",
    );
    expect(html).toContain(">Open the link<");
    expect(html).toContain('placeholder="paste the code"');
    expect(html).toContain('aria-label="The code for Mac mini"');
    expect(html).toContain("It goes to Mac mini once. This computer keeps no copy.");
  });

  it("asks another Mac's browser sign-in for the address the page ends on, never a code", () => {
    const html = pasteBack(CODEX_LINK);
    expect(html).toContain(
      "Open the link in your browser here and sign in. Your browser then ends on a page that cannot be reached. Copy that page&#x27;s address and paste it here.",
    );
    expect(html).not.toContain("paste the code");
    expect(html).toContain(">Open the link<");
    expect(html).toContain('placeholder="paste the address"');
    expect(html).toContain('aria-label="The address for Mac mini"');
    expect(html).toContain("It goes to Mac mini once. This computer keeps no copy.");
  });

  it("says another user on this Mac finishes a browser sign-in itself, with the address as the way back", () => {
    const html = pasteBack(CODEX_LINK, BUILDER);
    expect(html).toContain(
      "Open the link in your browser here and sign in. Builder finishes the sign-in itself when your browser comes back. If the page your browser ends on cannot be reached, copy its address and paste it here.",
    );
    expect(html).toContain('aria-label="The address for Builder"');
  });

  it("knows a link sends the browser back to the Mac it opens on by any address there", () => {
    expect(returnsToLoopback(CODEX_LINK)).toBe(true);
    expect(
      returnsToLoopback(
        "https://openrouter.ai/auth?callback_url=http%3A%2F%2F127.0.0.1%3A53121%2Foauth%2Fcallback%2Fu1&code_challenge=c",
      ),
    ).toBe(true);
    expect(
      returnsToLoopback("https://example.com/a?redirect_uri=http%3A%2F%2F%5B%3A%3A1%5D%3A80%2F"),
    ).toBe(true);
    // A page elsewhere, a lookalike, no address at all, or no link.
    expect(
      returnsToLoopback(
        "https://example.com/a?redirect_uri=https%3A%2F%2Fplatform.claude.com%2Foauth%2Fcode%2Fcallback",
      ),
    ).toBe(false);
    expect(
      returnsToLoopback("https://example.com/a?redirect_uri=http%3A%2F%2Flocalhost.example.com%2F"),
    ).toBe(false);
    expect(returnsToLoopback("https://auth.openai.com/oauth/authorize")).toBe(false);
    expect(returnsToLoopback("not a link")).toBe(false);
    expect(returnsToLoopback(undefined)).toBe(false);
  });

  it("shows a code to read, which that computer finishes itself", () => {
    const html = render(
      {
        link: "https://accounts.x.ai/device",
        notice: {
          providerId: "xai",
          kind: "device_code",
          message: "Enter code",
          url: "https://accounts.x.ai/device",
          userCode: "WXYZ-1234",
        },
      },
      MINI,
      "Grok",
    );
    expect(html).toContain(
      "Open the link in your browser here and enter this code. Mac mini finishes the sign-in itself.",
    );
    expect(html).toContain("WXYZ-1234");
    // INF-8661's plan, part 5: the code step this computer uses, Copy code and all.
    expect(html).toContain("Enter this code on");
    expect(html).toContain("Copy code and open");
    expect(html).not.toContain("This computer keeps no copy.");
  });

  it("says where to log in to Claude Code when there is no login there to use", () => {
    const html = render({ ended: { kind: "ended", outcome: "signs-in-there" } }, MINI, "Claude");
    expect(html).toContain(
      "Claude Code signs in on Mac mini itself. Log in to it there once, and Infinitary uses that login.",
    );
  });

  it("says why a sign-in failed or could not start", () => {
    expect(
      render({
        ended: {
          kind: "ended",
          outcome: "failed",
          error: "Mac mini went out of reach, so the sign-in stopped.",
        },
      }),
    ).toContain("Mac mini went out of reach, so the sign-in stopped.");
    expect(
      render({
        ended: {
          kind: "ended",
          outcome: "failed",
          error: "Mac mini is out of reach, so no sign-in started.",
        },
      }),
    ).toContain("Mac mini is out of reach, so no sign-in started.");
    expect(render({})).toContain("Mac mini is signing in to Codex.");
  });
});

describe("a computer's Claude account row", () => {
  const claude: AccountView = {
    id: "acct-claude",
    providerId: "anthropic-claude",
    kind: "subscription_oauth",
    label: "Personal",
    enabled: true,
    connected: true,
    pinned: false,
    createdAt: 0,
  };
  const refused = (detail: string): QuotaProviderView => ({
    provider: "claude",
    label: "Claude",
    accountId: claude.id,
    status: "unavailable",
    stale: false,
    reason: "keychain_needs_grant",
    detail,
    windows: [],
  });
  const row = (
    quotaRow: QuotaProviderView | undefined,
    onRetry?: () => void,
    account = claude,
    place?: string,
  ) =>
    renderToStaticMarkup(
      <AccountRow
        account={account}
        {...(place ? { place } : {})}
        providerName="Claude"
        quotaRow={quotaRow}
        isFlagship={false}
        hasModels={false}
        renaming={false}
        signingIn={false}
        refreshing={false}
        onStartRename={noop}
        onRename={noop}
        onCancelRename={noop}
        onTogglePin={noop}
        onSetEnabled={noop}
        onDisconnect={noop}
        onSignIn={noop}
        {...(onRetry ? { onRetry } : {})}
        onShowModels={noop}
        onResetSlots={noop}
      />,
    );

  it("says why its allowance is not read there, and offers no Retry it could not do", () => {
    const html = row(refused(KEYCHAIN_VALUE_FAILURE_THERE.keychain_needs_grant));
    expect(html).toContain(
      "Infinitary can&#x27;t read this allowance there: macOS asks before it may read your sign-in, and nobody may be at that screen to answer.",
    );
    expect(html).not.toContain("reading…");
    expect(html).not.toContain(">Retry<");
  });

  // INF-7876: a computer that runs work from before its Claude accounts had folders has one
  // Claude sign-in, which its terminal shares, so its row and its dimmed Claude chip say so,
  // and the chip names the account in use.
  it("says it is that computer's one Claude sign-in, on its row and its Claude chip", () => {
    const signedIn = { ...claude, label: "alex@example.com", identity: "alex@example.com" };
    expect(row(undefined, undefined, signedIn, "Mac mini")).toContain(
      "subscription · Claude sign-in on Mac mini",
    );
    const chips = renderToStaticMarkup(
      <ProviderChips
        providers={[
          {
            id: "anthropic-claude",
            name: "Claude",
            tier: "subscription",
            authTypes: ["oauth"],
            connected: true,
            billedPerToken: false,
          },
        ]}
        accounts={[signedIn]}
        busyProviderId={null}
        onConnect={noop}
        variant="foot"
        place="there"
      />,
    );
    expect(chips).toContain("one sign-in per computer");
    expect(chips).toContain(
      'aria-description="Claude uses the Claude sign-in there: alex@example.com. To use another Claude account, sign in to it in a terminal there, and Infinitary follows."',
    );
  });

  // INF-8204, the captain's claude-folder answer: every Claude account on a newer computer
  // that runs work signs in into a folder of its own there, so its row names that login,
  // its Claude chip adds another account, and one still on the terminal's login says so.
  it("names an account's own login there, and offers another Claude account", () => {
    const own = {
      ...claude,
      label: "alex@example.com",
      identity: "alex@example.com",
      claudeLogin: "own-folder" as const,
    };
    const ownRow = row(undefined, undefined, own, "Mac mini");
    expect(ownRow).toContain("subscription · signed in for Infinitary only");
    expect(ownRow).not.toContain("Claude sign-in on Mac mini");
    const legacy = row(
      undefined,
      undefined,
      { ...own, claudeLogin: "terminal" as const },
      "Mac mini",
    );
    expect(legacy).toContain("subscription · Claude sign-in on Mac mini");
    expect(legacy).not.toContain("your terminal");
    const chips = renderToStaticMarkup(
      <ProviderChips
        providers={[
          {
            id: "anthropic-claude",
            name: "Claude",
            tier: "subscription",
            authTypes: ["oauth"],
            connected: true,
            billedPerToken: false,
          },
        ]}
        accounts={[own]}
        busyProviderId={null}
        onConnect={noop}
        variant="foot"
        place="there"
      />,
    );
    expect(chips).toContain("Add another Claude account");
    expect(chips).not.toContain("one sign-in per computer");
  });

  // Review finding F4: whether a computer takes another Claude account is
  // its own fact, not the sign-in state of the first row it listed.
  it("offers another Claude account beside an own-folder account there that is signed out", () => {
    const signedOut = {
      ...claude,
      label: "alex@example.com",
      connected: false,
      claudeLogin: "own-folder" as const,
    };
    const signedOutRow = row(undefined, undefined, signedOut, "Mac mini");
    expect(signedOutRow).not.toContain("Claude sign-in on Mac mini");
    expect(signedOutRow).not.toContain("signed in for Infinitary only");
    const chips = renderToStaticMarkup(
      <ProviderChips
        providers={[
          {
            id: "anthropic-claude",
            name: "Claude",
            tier: "subscription",
            authTypes: ["oauth"],
            connected: true,
            billedPerToken: false,
          },
        ]}
        accounts={[
          // Access a company set up for Claude Code there names no login of its own.
          { ...claude, id: "claude-org", label: "Organization", access: "organization" as const },
          signedOut,
        ]}
        busyProviderId={null}
        onConnect={noop}
        variant="foot"
        place="there"
      />,
    );
    expect(chips).toContain("Add another Claude account");
    expect(chips).not.toContain("one sign-in per computer");
  });

  it("keeps this Mac's own Retry, which asks macOS here", () => {
    expect(row(refused(KEYCHAIN_VALUE_FAILURE_DETAIL.keychain_needs_grant), noop)).toContain(
      ">Retry<",
    );
  });
});

describe("the note under a computer that is not in reach", () => {
  const mini = { deviceId: "mini", name: "Mac mini", onThisMac: false, signIns: null };
  const note = (over: Pick<DeviceSignIns, "reach" | "updating" | "restarting">) =>
    renderToStaticMarkup(<OutOfReachNote device={{ ...mini, ...over }} />);
  it("says connecting while its connection is being made, out of reach otherwise, and nothing in reach", () => {
    expect(note({ reach: "connecting" })).toContain(">connecting<");
    expect(note({ reach: "out-of-reach" })).toContain(">out of reach<");
    expect(note({ reach: "in-reach" })).toBe("");
  });

  // docs/devices.md, "Restarting": the note names a restart as one, even in reach.
  it("says restarting while the home follows its restart, and updating for an update", () => {
    expect(note({ reach: "in-reach", updating: true, restarting: true })).toContain(">restarting<");
    expect(note({ reach: "in-reach", updating: true })).toContain(">updating<");
  });
});
