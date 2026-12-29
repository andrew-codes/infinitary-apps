import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import type { ClaudeAuthBackendOptions } from "../../src/core/claude/claudeAuth";
import { NO_BROWSER } from "../../src/core/claude/claudeCli";
import type { ClaudeModelRow } from "../../src/core/claude/claudeModelCatalog";
import { CLAUDE_MODELS } from "../../src/core/claude/claudeModels";
import { keychainServiceFor } from "../../src/core/claude/claudeQuota";
import { acquireSessionLease } from "../../src/core/claude/claudeStoreLease";
import type { HostKeychain, HostKeychainQuery } from "../../src/core/host";
import { captainTurn, renderWake } from "../../src/core/orchestrator/wakes";
import { DEVICE_FORGE_WORDS } from "../../src/renderer/src/settings/deviceForgeWords";
import type { ACTIONS } from "../../src/shared/actions";
import { SIGN_IN_KINDS } from "../../src/shared/forgeKinds";
import {
  FORGE_CLI_WORDS,
  FORGE_SECTION_WORDS,
  forgeCliOffer,
  forgeKeyProblemText,
  GITHUB_ENTERPRISE,
} from "../../src/shared/forges";
import * as m from "../../src/shared/i18n/messages.generated";
import { INTEGRATIONS_WORDS } from "../../src/shared/integrations";
import { CLAUDE_PROVIDER_ID } from "../../src/shared/providers";
import type { AccountSpend } from "../../src/shared/quota";
import type { DeviceSignIns } from "../../src/shared/signIns";
import { signInsGitSends } from "../helpers/gitUpstream";
import { scratchDir } from "../helpers/scratchDirs";
import type { ScriptedCall } from "../helpers/scriptedCalls";
import { seedAccountRegistry, seedAccountRoot, seedAccountStore } from "./accountFixtures";
import { waitForFirstmateIdle } from "./crew";
import { customApiBlock, fillCustomApi, saveCustomApi } from "./customApi";
import { startCustomApiFixture } from "./customApiFixture";
import { type GitHubStub, STUB_USER_CODE, startGitHubStub } from "./githubStub";
import { handoverCard, leaveSettings, offeredCard } from "./handoverCards";
import { askFirstmate } from "./lastTurn";
import type { LaunchedApp } from "./launch";
import { readInMain } from "./mainProcess";
import { APP_CATALOG_PROMPT_MARKER } from "./mockProvider";
import {
  closeModelPanel,
  levelLane,
  openModelPanel,
  openModelsBoard,
  setLevelInPanel,
} from "./modelsBoard";
import * as openCodeGoThere from "./openCodeGoThere";
import { heroShot, regionShot } from "./pictures";
import { promptInput } from "./prompt";
import { latestServedTurn, served } from "./providerRequest";
import { feedLineOf } from "./rails";
import { savedText } from "./savedText";
import {
  CLAUDE_CREDITS_USED,
  CLAUDE_USED,
  CODEX_USED,
  COMPUTER_CLAUDE,
  COMPUTER_ENTERPRISE,
  claudeUsage,
  closeHomeAndComputer,
  homeAndComputer,
  openIntelligence,
  PLACE,
} from "./signInComputer";
import { expectNoCard, showCard, shownCard, shownCardFrame } from "./stack";
import { focusOn, pressKey, typeInto, untilFocused } from "./windowKeys";

/**
 * A computer that runs work signs in to its own subscriptions from the Mac
 * where Firstmate lives (docs/helper.md, "Its own sign-ins"; design skill
 * `components/devices/SignInOnAMac`): Settings -> Intelligence lists it in
 * its own group, its chips start a sign-in there, the aside draws the flow
 * that runs there, Firstmate's card opens it with the sign-in started, and
 * the allowance it reads shows in its row. What the captain types goes to
 * that computer once: nothing the home saves holds it.
 *
 * Settings -> Integrations does the same for the computer's own GitHub
 * sign-in, which its clones and pushes use: GitHub's code to read is drawn
 * here, and the computer finishes the sign-in and its git answers GitHub
 * with it. Settings -> Projects holds no sign-in at all.
 *
 * The home is the built app. The computer is the helper as the work mode
 * composes it, in this test's own process, joined as another macOS user on
 * this Mac; its providers are stand-ins answered here, GitHub is the local
 * stand-in, and Claude's client is a script, so nothing reaches the network
 * and nobody signs in to anything real.
 */

const KEY = "sk-or-v1-e2e-typed-key-7731";
/** The code inside the address Codex's page sends the browser back to. */
const PASTED = "e2e-pasted-code-7731";
/** The code Claude's page shows, pasted back here. */
const CLAUDE_CODE = "e2e-claude-code#state-7731";
const CLAUDE_CODE_PAGE =
  "https://claude.com/cai/oauth/authorize?code=true&redirect_uri=https%3A%2F%2Fplatform.claude.com%2Foauth%2Fcode%2Fcallback&state=s7731";
/** GitHub's sign-in for the computer's approved code, never the home's own. */
const COMPUTER_GITHUB = "gho_e2e_computer_7731";
/** What GitHub CLI on the computer prints for github.com: its own sign-in, never one the app made. */
const COMPUTER_GITHUB_CLI = "gho_e2e_computer_cli_7731";
/** The organization Claude Code there says its login signs in under. */
const ORGANIZATION = "Builder's Studio";
/** A Claude account connected there before each account kept its own folder. */
const TERMINAL_ACCOUNT = "acct_claude_terminal";

/**
 * The computer's saved passwords, where Claude Code keeps its login: a read
 * macOS would not ask about gets that login, and one macOS would have to ask
 * about is refused, as macOS refuses it. Every query is written down. They
 * hold the login while `holds` says so: from the start, or once Claude Code
 * there has signed in and kept it.
 */
function savedPasswords(allows: boolean, holds: (service: string) => boolean = () => true) {
  const queries: HostKeychainQuery[] = [];
  const login = JSON.stringify({
    claudeAiOauth: {
      accessToken: COMPUTER_CLAUDE,
      expiresAt: Date.now() + 3_600_000,
      refreshTokenExpiresAt: Date.now() + 30 * 86_400_000,
    },
  });
  const keychain: HostKeychain = {
    findGenericPassword: async (query) => {
      queries.push(query);
      if (!holds(query.service)) return { kind: "absent" };
      return { kind: "found", modifiedAt: "20261004120000Z", locked: false };
    },
    readGenericPassword: async (query) => {
      queries.push(query);
      if (!holds(query.service)) return { kind: "absent" };
      return allows
        ? { kind: "value", value: login }
        : { kind: "failed", code: -25308, message: "User interaction is not allowed." };
    },
  };
  return { keychain, queries };
}

/**
 * A busy main process can lose this evaluation's answer to a garbage
 * collection (`readInMain`); installing again keeps the record the first
 * install made, so asking again leaves one record either way.
 */
function recordOpens(launched: LaunchedApp): Promise<void> {
  return readInMain(() =>
    launched.app.evaluate(({ shell }) => {
      const marks = globalThis as { __fmOpened?: string[] };
      marks.__fmOpened ??= [];
      const recorded = marks.__fmOpened;
      shell.openExternal = async (url: string) => {
        recorded.push(url);
      };
    }),
  );
}

function opened(launched: LaunchedApp): Promise<string[]> {
  return readInMain(() =>
    launched.app.evaluate(() => (globalThis as { __fmOpened?: string[] }).__fmOpened ?? []),
  );
}

/** The address a browser ends on once the provider approves `code` for a sign-in `link`. */
function browserEndsOn(link: string, code: string): string {
  const asked = new URL(link);
  const back = new URL(asked.searchParams.get("redirect_uri") ?? "");
  back.search = new URLSearchParams({
    code,
    state: asked.searchParams.get("state") ?? "",
  }).toString();
  return back.toString();
}

async function ask(page: Page, action: string, value: unknown) {
  const input = promptInput(page);
  await input.fill(APP_CATALOG_PROMPT_MARKER + JSON.stringify({ action, value }));
  await input.press("Enter");
}

/**
 * Claude's client on the computer, as a script that prints what Claude Code
 * 2.1.288 prints with no terminal and waits for the code on stdin. Its store
 * is read as in production: who the login is beside it in its folder, and the
 * login itself in the saved passwords a test stands in, never a login file.
 * Each folder keeps its own login: the terminal's (`terminal`), signed in or
 * not from the start, and each account's own folder a sign-in made.
 */
function scriptedClaude(terminalSignedIn = false, organization?: string) {
  const seen = { browser: [] as unknown[], pasted: [] as unknown[], logouts: [] as string[] };
  // Nested, so each account's own folder beside it stays in this scratch folder.
  const terminal = join(scratchDir("infinitary-e2e-computer-claude-"), "terminal");
  mkdirSync(terminal, { mode: 0o700 });
  const signedIn = new Set<string>(terminalSignedIn ? [terminal] : []);
  const who = (folder: string) =>
    writeFileSync(
      join(folder, ".config.json"),
      // As Claude Code keeps it: which account the login is, never the login itself.
      JSON.stringify({
        oauthAccount: {
          emailAddress: "builder@example.com",
          accountUuid: "e2e-builder-account",
          ...(organization ? { organizationName: organization } : {}),
        },
      }),
    );
  who(terminal);
  const options: ClaudeAuthBackendOptions = {
    available: () => true,
    configDir: () => terminal,
    run: async (args, folder, run) => {
      if (args[0] === "auth" && args[1] === "login") {
        seen.browser.push(run?.env?.BROWSER);
        run?.onStdout?.(`If the browser didn't open, visit: ${CLAUDE_CODE_PAGE}\n`);
        run?.onStdout?.("Paste code here if prompted > ");
        const code = await run?.paste;
        seen.pasted.push(code);
        if (code !== CLAUDE_CODE) return { code: 1, stdout: "", stderr: "" };
        signedIn.add(folder);
        who(folder);
        return { code: 0, stdout: "", stderr: "" };
      }
      if (args[0] === "auth" && args[1] === "logout") {
        seen.logouts.push(folder === terminal ? "terminal" : "own folder");
        signedIn.delete(folder);
        return { code: 0, stdout: "", stderr: "" };
      }
      return { code: 0, stdout: JSON.stringify({ loggedIn: signedIn.has(folder) }), stderr: "" };
    },
  };
  return {
    options,
    seen,
    /** Whether the terminal's own login is still signed in. */
    terminalSignedIn: () => signedIn.has(terminal),
    /** How many accounts' own folders hold a login now. */
    ownLogins: () => [...signedIn].filter((folder) => folder !== terminal).length,
    /** Whether the saved passwords hold the login of the folder this item names. */
    holds: (service: string) =>
      [...signedIn].some((folder) => keychainServiceFor(folder) === service),
  };
}

/** Claude's row there, signed in with the code its link shows pasted back. */
async function signInClaudeThere(page: Page, deviceId: string) {
  const group = page.locator(`[data-device-sign-ins="${deviceId}"]`);
  await group.locator('[data-connect-provider="anthropic-claude"]').click();
  const aside = group.locator('[data-sign-in-step="anthropic-claude"]');
  await aside.getByLabel(`The code for ${PLACE.who}`).fill(CLAUDE_CODE);
  await aside.getByRole("button", { name: `Send to ${PLACE.who}`, exact: true }).click();
  const row = group.locator('[data-account-row]:has-text("Claude")');
  await expect(row).toHaveCount(1);
  return row;
}

let github: GitHubStub | undefined;
test.afterEach(async () => {
  await closeHomeAndComputer(github);
  github = undefined;
});

/** A project with an origin, for a task to run in on the computer. */
function projectWithOrigin(): string {
  const root = scratchDir("infinitary-e2e-device-project-");
  const origin = join(root, "origin.git");
  const git = (cwd: string, args: string[]) => execFileSync("git", args, { cwd });
  git(root, ["init", "--quiet", "--bare", "--initial-branch=main", origin]);
  const studio = join(root, "studio");
  git(root, ["clone", "--quiet", origin, studio]);
  writeFileSync(join(studio, "README.md"), "# studio\n");
  git(studio, ["add", "-A"]);
  git(studio, ["-c", "user.name=E2E", "-c", "user.email=e2e@localhost", "commit", "-qm", "start"]);
  git(studio, ["push", "--quiet", "origin", "HEAD:main"]);
  return studio;
}

/** The captain's words, answered by the first mate's scripted calls. */
async function askWithCalls(app: LaunchedApp, words: string, calls: ScriptedCall[]): Promise<void> {
  if (!app.mockProvider) throw new Error("Asking the first mate needs the mock provider");
  await waitForFirstmateIdle(app.page);
  const answer = app.mockProvider.scriptFirstmateTurn(
    served({ kind: "user", origin: "captain", body: renderWake(captainTurn(words, false)) }),
    calls,
  );
  const input = promptInput(app.page);
  await input.fill(words);
  await pressKey(input, "Enter");
  await expect
    .poll(answer.outcome, { timeout: 30_000 })
    .toMatchObject({ state: "closed", results: calls.map(() => expect.any(String)) });
}

test("a computer signs in to its own subscriptions from Settings here, and nothing typed is kept here", async () => {
  const { app, page, deviceId, dataDir } = await homeAndComputer();
  await openIntelligence(page, deviceId);

  const group = page.locator(`[data-device-sign-ins="${deviceId}"]`);
  await expect(group).toBeVisible();
  await expect(group.locator("[data-device-no-sign-ins]")).toBeVisible();
  // No Claude Code there, so its chip cannot start one.
  await expect(group.locator('[data-connect-provider="anthropic-claude"]')).toBeDisabled();

  await group.locator('[data-connect-provider="openrouter"]').click();
  await group.getByRole("button", { name: "API key", exact: true }).click();
  const aside = group.locator('[data-sign-in-step="openrouter"]');
  const send = aside.getByRole("button", { name: `Send to ${PLACE.who}`, exact: true });
  await expect(send).toBeDisabled();
  // The captain's accepted row 6: the home owns the prompt, not this mounted tab.
  const [before] = await page.evaluate(() => window.infinitary.devices.signIns());
  const signInId = before?.flows?.find((flow) => flow.target === "account")?.signInId;
  expect(signInId).toBeTruthy();
  await page.getByRole("tab", { name: "Appearance", exact: true }).click();
  await expect(group).toHaveCount(0);
  await page.getByRole("tab", { name: "Intelligence", exact: true }).click();
  await expect(aside.getByLabel(`The key for ${PLACE.who}`)).toBeVisible();
  await expect(aside.getByRole("button", { name: "Cancel", exact: true })).toBeVisible();
  const [after] = await page.evaluate(() => window.infinitary.devices.signIns());
  expect(after?.flows?.find((flow) => flow.target === "account")?.signInId).toBe(signInId);
  await aside.getByLabel(`The key for ${PLACE.who}`).fill(KEY);
  await send.click();
  await expect(group.locator("[data-account-row]")).toHaveCount(1);
  await expect(group.locator('[data-account-row]:has-text("OpenRouter")')).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(
    feedLineOf(page, {
      type: "device_signed_in",
      deviceId,
      who: PLACE.who,
      provider: "OpenRouter",
    }),
  ).toBeVisible();

  await ask(page, "device-sign-in", { deviceId, provider: "xai" });
  const signIn = page.getByRole("button", { name: "Sign in", exact: true });
  await expect(signIn).toBeVisible();
  await signIn.click();
  await expect(page.getByRole("tab", { name: "Intelligence", exact: true })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  // Grok signs in either way, so it asks which first, as it does for this Mac.
  await group.getByRole("button", { name: "Sign in with your browser", exact: true }).click();
  const grok = group.locator('[data-sign-in-step="xai"]');
  await expect(grok.locator("[data-code-step-code]")).toHaveText("WXYZ-7731");
  await expect(group.locator("[data-account-row]")).toHaveCount(2);

  // Codex's page sends the browser back to this Mac, where the computer's
  // sign-in does not wait: the address the browser ends on is pasted back
  // here, and the allowance it reads there shows in its row.
  await recordOpens(app);
  await group.locator('[data-connect-provider="openai-codex"]').click();
  const codex = group.locator('[data-sign-in-step="openai-codex"]');
  await codex.getByRole("button", { name: m.accountsConnectBrowser(), exact: true }).click();
  await codex.getByRole("button", { name: "Open the link", exact: true }).click();
  await expect.poll(() => opened(app)).toHaveLength(1);
  const [link = ""] = await opened(app);
  const endsOn = browserEndsOn(link, PASTED);
  expect(new URL(endsOn).hostname).toBe("localhost");
  await codex.getByLabel(`The address for ${PLACE.who}`).fill(endsOn);
  await codex.getByRole("button", { name: `Send to ${PLACE.who}`, exact: true }).click();
  await expect(group.locator("[data-account-row]")).toHaveCount(3);
  const codexRow = group.locator('[data-account-row]:has-text("Codex")');
  await expect(codexRow).toContainText(`${100 - CODEX_USED}%`);

  // Nothing the home keeps holds what was typed; the computer's own store does.
  const readable = JSON.stringify([
    await page.evaluate(() => window.infinitary.cards.list()),
    await page.evaluate(() => window.infinitary.devices.signIns()),
  ]);
  for (const typed of [KEY, PASTED, endsOn]) {
    expect(readable).not.toContain(typed);
    expect(savedText(app.userDataDir).filter(({ text }) => text.includes(typed))).toEqual([]);
  }
  expect(savedText(join(dataDir, "accounts")).some(({ text }) => text.includes(KEY))).toBe(true);
});

test("a computer signs in to Claude with the link opened here and the code it shows pasted back", async () => {
  const claude = scriptedClaude();
  // No login there until Claude Code signs in and keeps it in its saved passwords.
  const saved = savedPasswords(true, claude.holds);
  const { app, page, deviceId } = await homeAndComputer({
    claude: claude.options,
    keychain: saved.keychain,
  });
  await openIntelligence(page, deviceId);
  const group = page.locator(`[data-device-sign-ins="${deviceId}"]`);
  await group.locator('[data-connect-provider="anthropic-claude"]').click();
  const aside = group.locator('[data-sign-in-step="anthropic-claude"]');
  await expect(aside.getByRole("button", { name: "Open the link", exact: true })).toBeVisible();
  await aside.getByLabel(`The code for ${PLACE.who}`).fill(CLAUDE_CODE);
  await aside.getByRole("button", { name: `Send to ${PLACE.who}`, exact: true }).click();
  await expect(group.locator('[data-account-row]:has-text("Claude")')).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(
    feedLineOf(page, { type: "device_signed_in", deviceId, who: PLACE.who, provider: "Claude" }),
  ).toBeVisible();

  expect(claude.seen.pasted).toEqual([CLAUDE_CODE]);
  expect(claude.seen.browser).toEqual([NO_BROWSER]);
  expect(savedText(app.userDataDir).filter(({ text }) => text.includes(CLAUDE_CODE))).toEqual([]);

  // The allowance it reads there, with its own login, shows in its row,
  // and nothing let macOS ask on that screen.
  await openIntelligence(page, deviceId);
  const claudeRow = group.locator('[data-account-row]:has-text("Claude")');
  await expect(claudeRow).toHaveAttribute("data-row-kind", "ok");
  await expect(claudeRow).toContainText(`${100 - CLAUDE_USED}%`);
  expect(saved.queries.filter((query) => query.interactive === true)).toEqual([]);

  await claudeRow.getByRole("button", { name: /actions$/ }).click();
  await page.getByRole("menuitem", { name: "Disconnect", exact: true }).click();
  await expect(claudeRow).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(
    feedLineOf(page, {
      type: "device_signed_out",
      deviceId,
      who: PLACE.who,
      provider: "Claude",
      login: "signed-out",
    }),
  ).toBeVisible();
  expect(claude.ownLogins()).toBe(0);
  expect(claude.seen.logouts).toEqual(["own folder"]);
});

test("a computer's Claude row says why its allowance is not read there when macOS would have to ask", async () => {
  // The account's own login there, made from a pasted code; macOS there would
  // ask before Firstmate reads it.
  const claude = scriptedClaude();
  const saved = savedPasswords(false, claude.holds);
  const { page, deviceId } = await homeAndComputer({
    claude: claude.options,
    keychain: saved.keychain,
  });
  await openIntelligence(page, deviceId);
  const claudeRow = await signInClaudeThere(page, deviceId);

  // Never "reading" with no end: the row says why, and offers no Retry that
  // would have to ask on a screen nobody may be at: its one button is its menu.
  await expect(claudeRow).toHaveAttribute("data-row-kind", "unavailable");
  await expect(claudeRow.getByRole("button")).toHaveCount(1);
  await expect(claudeRow.getByRole("button", { name: /actions$/ })).toHaveCount(1);
  expect(saved.queries.filter((query) => query.interactive === true)).toEqual([]);

  // Disconnect signs the account's own login out there, even one macOS would ask to read.
  await claudeRow.getByRole("button", { name: /actions$/ }).click();
  await page.getByRole("menuitem", { name: "Disconnect", exact: true }).click();
  await expect(claudeRow).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(
    feedLineOf(page, {
      type: "device_signed_out",
      deviceId,
      who: "Builder",
      provider: "Claude",
      login: "signed-out",
    }),
  ).toBeVisible();
  expect(claude.ownLogins()).toBe(0);
});

// INF-8204, the captain's claude-folder answer: every Claude account there, the first
// included, signs in once into a folder of its own, and the terminal's login there stays.
test("a computer already signed in to Claude signs a new account in with a code into its own folder, and leaves that login", async () => {
  // Claude Code there is signed in, its login in that Mac's saved passwords alone.
  const claude = scriptedClaude(true);
  const saved = savedPasswords(true, claude.holds);
  const { page, deviceId } = await homeAndComputer({
    claude: claude.options,
    keychain: saved.keychain,
  });
  await openIntelligence(page, deviceId);
  const claudeRow = await signInClaudeThere(page, deviceId);
  await expect(claudeRow).toContainText(m.settingsSubscriptionsClaudeOwnLogin());
  await page.keyboard.press("Escape");
  await expect(
    feedLineOf(page, { type: "device_signed_in", deviceId, who: "Builder", provider: "Claude" }),
  ).toBeVisible();

  // The sign-in ran there into the account's own folder, the terminal's login
  // stays, and macOS was never let ask there.
  expect(claude.seen.pasted).toEqual([CLAUDE_CODE]);
  expect(claude.ownLogins()).toBe(1);
  expect(claude.terminalSignedIn()).toBe(true);
  expect(saved.queries.filter((query) => query.interactive === true)).toEqual([]);

  // Disconnect signs that folder out alone.
  await openIntelligence(page, deviceId);
  await claudeRow.getByRole("button", { name: /actions$/ }).click();
  await page.getByRole("menuitem", { name: "Disconnect", exact: true }).click();
  await expect(claudeRow).toHaveCount(0);
  expect(claude.seen.logouts).toEqual(["own folder"]);
  expect(claude.terminalSignedIn()).toBe(true);
});

// INF-8661's approved plan, part 4: the home asks a computer's Claude account
// still on that computer's Terminal login for its one sign-in by the rule it
// asks its own by, naming the organization its client signs in under, and
// asks again once a sign-in there ends with the account still on that login.
test("a computer's Claude account still on its Terminal login is asked once, naming its organization, asked again after a sign-in there that left it, and not after one that moved it", async () => {
  const claude = scriptedClaude(true, ORGANIZATION);
  const saved = savedPasswords(true, claude.holds);
  const { page, deviceId } = await homeAndComputer({
    claude: claude.options,
    keychain: saved.keychain,
    // Connected there before each account kept its own folder: no folder of its own.
    prepare: (dataDir) => {
      seedAccountRoot(dataDir);
      seedAccountStore(dataDir, CLAUDE_PROVIDER_ID, TERMINAL_ACCOUNT);
      seedAccountRegistry(dataDir, [
        {
          id: TERMINAL_ACCOUNT,
          providerId: CLAUDE_PROVIDER_ID,
          kind: "subscription_oauth",
          label: "builder@example.com",
          enabled: true,
          createdAt: 1,
        },
      ]);
    },
  });
  const account = "builder@example.com";
  const title = m.cardClaudeOwnFolderTitleThere({ account, where: PLACE.where });
  await showCard(page, title);
  const card = shownCard(page, title);
  await expect(
    shownCardFrame(page).getByText(
      m.cardClaudeOwnFolderWho({ account, organization: ORGANIZATION }),
    ),
  ).toBeVisible();
  await regionShot(card, test.info().outputPath("own-folder-card-there.png"));

  await test.step("its Sign in starts that computer's own sign-in, and one left on the Terminal login asks again", async () => {
    await card.getByRole("button", { name: m.cardClaudeOwnFolderSignIn(), exact: true }).click();
    const aside = page
      .locator(`[data-device-sign-ins="${deviceId}"]`)
      .locator('[data-sign-in-step="anthropic-claude"]');
    await expect(aside.getByLabel(`The code for ${PLACE.who}`)).toBeVisible();
    await expectNoCard(page, title);
    await aside.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(aside).toHaveCount(0);
    await leaveSettings(page);
    await showCard(page, title);
    expect(claude.seen.pasted).toEqual([]);
    expect(claude.ownLogins()).toBe(0);
  });

  await test.step("a sign-in there that gives it a folder of its own takes the card down, and it stays down", async () => {
    await card.getByRole("button", { name: m.cardClaudeOwnFolderSignIn(), exact: true }).click();
    const aside = page
      .locator(`[data-device-sign-ins="${deviceId}"]`)
      .locator('[data-sign-in-step="anthropic-claude"]');
    await aside.getByLabel(`The code for ${PLACE.who}`).fill(CLAUDE_CODE);
    await aside.getByRole("button", { name: `Send to ${PLACE.who}`, exact: true }).click();
    await expect(aside).toHaveCount(0);
    expect(claude.seen.pasted).toEqual([CLAUDE_CODE]);
    expect(claude.ownLogins()).toBe(1);
    await leaveSettings(page);
    await expectNoCard(page, title);
  });
});

test("a computer's own Claude account keeps going on credits, turned on by keys from its row here", async () => {
  // Claude there has used up its session, and extra usage is on.
  claudeUsage.spent = true;
  const claude = scriptedClaude();
  const saved = savedPasswords(true, claude.holds);
  const { page, deviceId } = await homeAndComputer({
    claude: claude.options,
    keychain: saved.keychain,
  });
  await openIntelligence(page, deviceId);
  const claudeRow = await signInClaudeThere(page, deviceId);
  await expect(claudeRow).toContainText(
    m.settingsSubscriptionsCreditsClaudeAvailableUsed({ percent: String(CLAUDE_CREDITS_USED) }),
  );

  const kebab = claudeRow.getByRole("button", { name: /actions$/ });
  await pressKey(kebab, "Enter");
  const item = page.locator('[data-menu-item="keep-going"]');
  await expect(item).toHaveText(new RegExp(m.settingsSubscriptionsMenuKeepGoing()));
  // The menu opens on Prefer for crew work, as this Mac's rows do; Use on is
  // next, then the switch.
  await expect(page.locator('[data-menu-item="prefer"]')).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(page.locator('[data-menu-item="use-on"]')).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(item).toBeFocused();
  await expect(item).toHaveAttribute("aria-checked", "false");
  await page.keyboard.press("Enter");
  await expect(claudeRow).toContainText(m.settingsSubscriptionsCreditsKeepsGoing());

  // The menu stays open on the same item, its switch now on.
  await expect(item).toHaveAttribute("aria-checked", "true");
  await expect(item).toBeFocused();
  await page.keyboard.press("Escape");
});

// The approved plan for OpenCode Go's credits: the switch works on every
// computer, and "older work computers show the item dim", saying to update them.
test("a computer's own OpenCode Go account keeps going on credits, turned on by keys from its row here", async () => {
  const { page, deviceId } = await homeAndComputer({ prepare: openCodeGoThere.seedAccount });
  await openIntelligence(page, deviceId);
  const { row, item } = await openCodeGoThere.openKeepGoing(page);
  await expect(item).toHaveAttribute("aria-checked", "false");
  await focusOn(item);
  await pressKey(item, "Enter");
  await expect(item).toHaveAttribute("aria-checked", "true");
  await expect(row).toContainText(m.settingsSubscriptionsCreditsOpenCodeUnknown());
  await expect(row).toContainText(m.settingsSubscriptionsCreditsKeepsGoing());
});

test("an older computer's OpenCode Go account shows Keep going on credits dim, saying to update it", async () => {
  const older = { prepare: openCodeGoThere.seedAccount, changes: openCodeGoThere.olderChanges };
  const { page, deviceId } = await homeAndComputer(older);
  await openIntelligence(page, deviceId);
  const { item } = await openCodeGoThere.openKeepGoing(page);
  await expect(item).toHaveAttribute("aria-disabled", "true");
  await expect(item).toContainText(m.settingsDevicesSignInsKeepGoingUpdate());
});

// The check-other-computers part of the approved plan for checking new
// models while the fleet works ("allow model catalog update to happen even
// if the account is being used ... a consistent experience across all
// providers"): a Claude row on a computer that runs work offers Check for
// new models as this Mac's rows do, its client there is asked while a
// session there holds the account's store, and the row names the model it
// gained; the first mate's models-check reaches that row the same way.
test("a computer's Claude row checks for new models there while a session uses the account, from its menu here or the first mate", async () => {
  const claude = scriptedClaude();
  const saved = savedPasswords(true, claude.holds);
  // The client there before and after a new Sonnet shipped: the shipped
  // catalog, by id alone as model-lists.spec.ts's stand-in answers.
  const current: ClaudeModelRow[] = CLAUDE_MODELS.map((model) => ({ value: model.id }));
  // The next Sonnet after the catalog's newest, which the catalog cannot
  // name yet, so the row names it by its id as a home row does.
  const sonnet = CLAUDE_MODELS.find((model) => model.id.includes("sonnet"));
  const [major, minor] = (sonnet?.id.match(/(\d+)-(\d+)$/) ?? []).slice(1).map(Number);
  if (!sonnet || major === undefined || minor === undefined)
    throw new Error("the shipped catalog names no Sonnet");
  const gained = { id: sonnet.id.replace(/\d+-\d+$/, `${major}-${minor + 1}`) };
  const listed = { rows: current, folders: [] as string[] };
  const { app, page, deviceId } = await homeAndComputer({
    claude: claude.options,
    keychain: saved.keychain,
    claudeList: {
      read: async (configDir) => {
        listed.folders.push(configDir);
        return listed.rows;
      },
      version: "2.1.356",
    },
  });
  await openIntelligence(page, deviceId);
  const claudeRow = await signInClaudeThere(page, deviceId);
  await expect.poll(() => listed.folders.length, { timeout: 25_000 }).toBeGreaterThanOrEqual(1);
  const accountId = await claudeRow.getAttribute("data-account-row");
  if (!accountId) throw new Error("the Claude row there names no account");
  const folder = listed.folders[0];
  if (!folder) throw new Error("the client there read no list");
  listed.rows = [{ value: gained.id }, ...current];
  // A crewmate's session there holds the account's store for the whole press.
  const release = await acquireSessionLease(folder);
  try {
    const before = listed.folders.length;
    const kebab = claudeRow.getByRole("button", { name: /actions$/ });
    await pressKey(kebab, "Enter");
    const item = page.getByRole("menuitem", {
      name: new RegExp(m.settingsSubscriptionsMenuCheckModels()),
    });
    await expect(item).toContainText(m.settingsSubscriptionsMenuCheckModelsDetail());
    const group = page.locator(`[data-device-sign-ins="${deviceId}"]`);
    await regionShot(group, test.info().outputPath("evidence", "computer-row-menu.png"));
    await focusOn(item);
    await pressKey(item, "Enter");
    const line = group.locator(`[data-model-check="${accountId}"]`);
    await expect(line).toContainText(
      m.settingsSubscriptionsModelCheckDoneClaude({ version: "2.1.356" }),
      { timeout: 25_000 },
    );
    await expect(line).toContainText(
      m.settingsSubscriptionsModelCheckNewNotInUse({ model: gained.id }),
    );
    expect(listed.folders.length).toBeGreaterThan(before);
    // Focus returns to the row's menu button when the menu closes, and its
    // label on rest would hang over the hero picture's edge.
    await kebab.evaluate((button) => button.blur());
    await expect(page.locator("[data-icon-label]")).toBeHidden();
    await heroShot(app.app, page, {
      region: group.locator(`[data-account-block="${accountId}"]`),
      anchors: [page.locator(`[data-computer-tab="${deviceId}"]`)],
      name: "model-check-on-computers",
      dir: test.info().outputPath("evidence"),
    });

    const pressed = listed.folders.length;
    // The first mate's prompt is behind Settings, which Escape closes.
    await page.keyboard.press("Escape");
    await ask(page, "models-check", { accountId, deviceId });
    await expect.poll(() => listed.folders.length, { timeout: 25_000 }).toBeGreaterThan(pressed);
    // The first mate is told what the row was: the read there landed, asked as Claude Code 2.1.356.
    const answered = () =>
      (app.mockProvider?.requestBodies() ?? [])
        .flatMap((body) => latestServedTurn(body)?.toolResults ?? [])
        .some(
          (text) =>
            /"outcome":\s*"checked"/.test(text) &&
            /"client":\s*"claude-code"/.test(text) &&
            /"clientVersion":\s*"2\.1\.356"/.test(text),
        );
    await expect.poll(answered, { timeout: 25_000 }).toBe(true);
  } finally {
    release();
  }
});

test("a computer's own account is preferred, renamed and paused by keys from its row here, and saved only there", async () => {
  const { app, page, deviceId, dataDir } = await homeAndComputer();
  await openIntelligence(page, deviceId);
  const group = page.locator(`[data-device-sign-ins="${deviceId}"]`);
  await group.locator('[data-connect-provider="openrouter"]').click();
  await group.getByRole("button", { name: "API key", exact: true }).click();
  const aside = group.locator('[data-sign-in-step="openrouter"]');
  await aside.getByLabel(`The key for ${PLACE.who}`).fill(KEY);
  await aside.getByRole("button", { name: `Send to ${PLACE.who}`, exact: true }).click();
  const row = group.locator('[data-account-row]:has-text("OpenRouter")');
  await expect(row).toHaveCount(1);
  const kebab = row.getByRole("button", { name: /actions$/ });

  await pressKey(kebab, "Enter");
  const prefer = page.locator('[data-menu-item="prefer"]');
  await expect(prefer).toHaveText(new RegExp(m.settingsSubscriptionsMenuPrefer()));
  await expect(prefer).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(row.locator("[data-crew-preferred]")).toBeVisible();
  await expect(prefer).toHaveAttribute("aria-checked", "true");
  await page.keyboard.press("Escape");

  await pressKey(kebab, "Enter");
  await pressKey(page.locator('[data-menu-item="rename"]'), "Enter");
  const name = row.getByPlaceholder(m.settingsSubscriptionsRenamePlaceholder());
  await untilFocused(name);
  await page.keyboard.press("ControlOrMeta+A");
  await typeInto(name, "Studio router");
  await page.keyboard.press("Enter");
  await expect(row.locator("[data-account-name]")).toContainText("Studio router");

  // Paused keeps its sign-in and marks the row paused; its switch turns on.
  await pressKey(kebab, "Enter");
  const pause = page.locator('[data-menu-item="pause"]');
  await expect(pause).toHaveText(m.settingsMenuPaused());
  await expect(pause).toHaveAttribute("aria-checked", "false");
  await pressKey(pause, "Enter");
  await expect(row).toHaveAttribute("data-paused", "true");
  await expect(pause).toHaveAttribute("aria-checked", "true");
  await page.keyboard.press("Escape");

  // The computer's own account store keeps all three; the home's keeps none
  // (its record still names the account in the feed lines it showed).
  const there = savedText(join(dataDir, "accounts"));
  expect(there.some(({ text }) => text.includes("Studio router"))).toBe(true);
  const home = join(app.userDataDir, "accounts");
  const kept = existsSync(home) ? savedText(home) : [];
  expect(kept.filter(({ text }) => text.includes("Studio router"))).toEqual([]);
});

test("a computer signs in to GitHub for its own clones and pushes from Settings -> Integrations here", async () => {
  github = await startGitHubStub();
  const { app, page, deviceId, dataDir } = await homeAndComputer({ github });
  await page.getByRole("button", { name: "Settings", exact: true }).click();

  // The captain: these sign-ins do not belong in Projects "any more. it should
  // be only in integrations tab". Projects draws no sign-in, this Mac's or the
  // computer's, and no pointer to them.
  await page.getByRole("tab", { name: "Projects", exact: true }).click();
  await expect(page.locator('[data-settings-section="projects"]')).toBeVisible();
  await expect(
    page.locator("[data-forges], [data-device-forge-row], [data-forge-row]"),
  ).toHaveCount(0);

  await page.getByRole("tab", { name: INTEGRATIONS_WORDS.title, exact: true }).click();
  const list = page.locator("[data-integrations-list]");
  await expect(list.locator('[data-forge-row="github.com"]')).toHaveAttribute(
    "data-forge-state",
    "ok",
  );
  const row = list.locator(`[data-device-forge-row="${deviceId}"]`);
  await expect(row).toHaveAttribute("data-forge-state", "none");

  await row.getByRole("button", { name: "Sign in", exact: true }).click();
  const aside = page.locator('[data-sign-in-step="github.com"]');
  await expect(aside.locator("[data-code-step-code]")).toHaveText(STUB_USER_CODE);
  // The same row 6 guardrail for the other caller: a code stays available on return.
  await page.getByRole("tab", { name: "Appearance", exact: true }).click();
  await expect(aside).toHaveCount(0);
  await page.getByRole("tab", { name: INTEGRATIONS_WORDS.title, exact: true }).click();
  await expect(aside.locator("[data-code-step-code]")).toHaveText(STUB_USER_CODE);
  await expect(aside.getByRole("button", { name: "Cancel", exact: true })).toBeVisible();
  github.device.approve(COMPUTER_GITHUB);
  await expect(row).toHaveAttribute("data-forge-state", "ok");
  await expect(row).toContainText(DEVICE_FORGE_WORDS.deviceRole);
  await expect(aside).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(
    feedLineOf(page, { type: "device_signed_in", deviceId, who: "Builder", provider: "GitHub" }),
  ).toBeVisible();

  // The computer's git reaches GitHub through its own endpoint, which adds its own sign-in.
  expect(await signInsGitSends("https://github.com/acme/app.git")).toContain(
    `x-access-token:${COMPUTER_GITHUB}`,
  );
  expect(savedText(app.userDataDir).filter(({ text }) => text.includes(COMPUTER_GITHUB))).toEqual(
    [],
  );
  expect(
    savedText(join(dataDir, "forges")).some(({ text }) => text.includes(COMPUTER_GITHUB)),
  ).toBe(true);

  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByRole("tab", { name: INTEGRATIONS_WORDS.title, exact: true }).click();
  await row.getByRole("button", { name: "GitHub as Builder actions" }).click();
  await page.getByRole("menuitem", { name: "Sign out" }).click();
  await expect(row).toHaveAttribute("data-forge-state", "none");
  expect(savedText(dataDir).filter(({ text }) => text.includes(COMPUTER_GITHUB))).toEqual([]);
});

// INF-5326's approved plan, piece 2, and its review: the first mate's card for a computer's own
// act opens that computer's row, where only the captain's click acts, or starts its GitHub sign-in
// here; and none goes up where the row shows no such control. The computer is the one this file
// joins, on the built app's version, with the GitHub stand-in; the completion signal is the
// chosen row with its control, nothing started, the computer's code, and no card for a refusal.
test("the first mate's cards for a computer open its row or its GitHub sign-in, and none goes up where its row has no such control", async () => {
  github = await startGitHubStub();
  const { page, deviceId } = await homeAndComputer({ github, sameVersion: true });
  const askFor = (action: keyof typeof ACTIONS, value: unknown) =>
    askFirstmate(page, APP_CATALOG_PROMPT_MARKER + JSON.stringify({ action, value }));
  const devices = await page.evaluate(() => window.infinitary.devices.list());

  await test.step("joined by a command, it has no address to change, and one first mate needs no keeping", async () => {
    const computer = devices.find((device) => device.id === deviceId);
    expect(() => offeredCard("device-change-address", { deviceId }, devices)).toThrow(
      "not added by its address",
    );
    await askFor("device-change-address", { deviceId });
    await expectNoCard(page, `Change the address of ${computer?.name}?`);
    await askFor("keep-home", {});
    await expectNoCard(page, "Keep one of your two first mates");
    await expect(page.locator("[data-settings-column]")).toHaveCount(0);
  });

  await test.step("the home-move card chooses its row, where the captain's own button is, and starts nothing", async () => {
    const offer = offeredCard("home-move", { deviceId }, devices);
    await askFor("home-move", { deviceId });
    const card = await handoverCard(page, offer);
    await pressKey(card.getByRole("button", { name: offer.label, exact: true }), "Enter");
    const row = page.locator(`[data-device-row="${deviceId}"]`);
    // The captain's own choice is that row's switch, Runs your first mate.
    await expect(row.locator('[data-ability="runs"]').getByRole("switch")).toHaveAttribute(
      "aria-checked",
      "false",
    );
    // Nothing started: no move's Ready list, and no copy kept.
    await expect(page.locator(`[data-home-move="${deviceId}"]`)).toHaveCount(0);
    expect(
      (await page.evaluate(() => window.infinitary.devices.standby.list())).standbys.map(
        (view) => view.deviceId,
      ),
    ).toEqual([]);
    await leaveSettings(page);
  });

  await test.step("the GitHub card opens Integrations with that computer's code started", async () => {
    const signIns = async () =>
      (await page.evaluate(() => window.infinitary.devices.signIns())) as DeviceSignIns[];
    // The computer says it can sign in to GitHub once its sign-ins answer.
    await expect
      .poll(async () => {
        try {
          return offeredCard("device-forge-sign-in", { deviceId }, await signIns()).label;
        } catch (refused) {
          return String(refused);
        }
      })
      .toBe("Sign in");
    const offer = offeredCard("device-forge-sign-in", { deviceId }, await signIns());
    await askFor("device-forge-sign-in", { deviceId });
    const card = await handoverCard(page, offer);
    await pressKey(card.getByRole("button", { name: offer.label, exact: true }), "Enter");
    const aside = page.locator('[data-sign-in-step="github.com"]');
    await expect(aside.locator("[data-code-step-code]")).toHaveText(STUB_USER_CODE);
  });
});

test("a computer signs in to GitHub Enterprise with a key typed here, by keys, and nothing typed is kept here", async () => {
  const { app, page, deviceId, dataDir } = await homeAndComputer();
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByRole("tab", { name: INTEGRATIONS_WORDS.title, exact: true }).click();

  const servers = page.locator(`[data-device-forge-servers="${deviceId}"]`);
  const chip = servers.locator(`[data-forge-chip="github@${deviceId}"]`);
  await expect(servers.locator("[data-forge-chip]")).toHaveCount(SIGN_IN_KINDS.length);
  await pressKey(chip, "Enter");

  const form = servers.locator('[data-forge-key-form="github"]');
  const address = form.getByLabel(FORGE_SECTION_WORDS.address, { exact: true });
  const key = form.getByLabel(FORGE_SECTION_WORDS.key, { exact: true });
  await expect(address).toBeFocused();
  await typeInto(address, "https://github.example.com/acme/api");
  // Tab passes the button that opens the server's key page, then reaches the key.
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  await typeInto(key, "ghp_e2e_revoked_7731");
  await page.keyboard.press("Enter");
  await expect(form.locator("[data-forge-key-problem]")).toHaveText(
    forgeKeyProblemText("refused", "github.example.com", GITHUB_ENTERPRISE),
  );
  await expect(key).toHaveValue("");

  await focusOn(key);
  await typeInto(key, COMPUTER_ENTERPRISE);
  await page.keyboard.press("Enter");
  const row = page.locator(
    `[data-device-forge-row="${deviceId}"][data-forge-host="github.example.com"]`,
  );
  await expect(row).toHaveAttribute("data-forge-state", "ok");
  await expect(row).toContainText("mona");
  await expect(form).toHaveCount(0);

  expect(
    savedText(app.userDataDir).filter(({ text }) => text.includes(COMPUTER_ENTERPRISE)),
  ).toEqual([]);
  expect(
    savedText(join(dataDir, "forges")).some(({ text }) => text.includes(COMPUTER_ENTERPRISE)),
  ).toBe(true);
  expect(await signInsGitSends("https://github.example.com/acme/api.git")).toContain(
    `x-access-token:${COMPUTER_ENTERPRISE}`,
  );

  await pressKey(row.getByRole("button", { name: /actions$/ }), "Enter");
  const signOut = page.locator('[data-menu-item="sign-out"]');
  await expect(signOut).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(row).toHaveCount(0);
  expect(savedText(dataDir).filter(({ text }) => text.includes(COMPUTER_ENTERPRISE))).toEqual([]);
});

/** GitHub CLI on the computer, signed in to github.com with a sign-in of its own; it logs every call. */
function standInGitHubCli(): { path: string; calls: () => string[] } {
  const dir = scratchDir("infinitary-e2e-computer-gh-");
  const log = join(dir, "gh-calls.log");
  const path = join(dir, "gh");
  writeFileSync(
    path,
    `#!/bin/sh\nprintf '%s\\n' "$*" >> '${log}'\nif [ "$1 $2 $3 $4" = "auth token --hostname github.com" ]; then echo ${COMPUTER_GITHUB_CLI}; exit 0; fi\necho "no oauth token found for $4" >&2\nexit 1\n`,
    { mode: 0o755 },
  );
  return {
    path,
    calls: () => (existsSync(log) ? readFileSync(log, "utf8").trimEnd().split("\n") : []),
  };
}

// INF-3145, the captain's user: registering a separate computer, its GitHub
// sign-in "doesn't have the recent change where it allows to sign with GH via
// already authenticated cli".
test("a computer signs in to GitHub through its own GitHub CLI from Settings -> Integrations here", async () => {
  github = await startGitHubStub();
  const cli = standInGitHubCli();
  const { app, page, deviceId, dataDir } = await homeAndComputer({ github, githubCli: cli.path });
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByRole("tab", { name: INTEGRATIONS_WORDS.title, exact: true }).click();
  const row = page.locator(`[data-device-forge-row="${deviceId}"]`);
  await expect(row).toHaveAttribute("data-forge-state", "none");

  await row.getByRole("button", { name: "Sign in", exact: true }).click();
  const aside = page.locator('[data-sign-in-step="github.com"]');
  await expect(aside.locator("[data-code-step-code]")).toHaveText(STUB_USER_CODE);
  const line = page.locator(`[data-device-forge-cli="${deviceId}"]`);
  await expect(line).toContainText(forgeCliOffer(PLACE.where));
  expect(cli.calls()).toEqual([]);
  await heroShot(app.app, page, {
    region: line,
    anchors: [row, aside],
    name: "computer-github-cli-sign-in",
  });
  await line.getByRole("button", { name: FORGE_CLI_WORDS.use }).click();

  await expect(row).toHaveAttribute("data-forge-state", "ok");
  // The computer's name heads its group; its row says what the sign-in does and through what.
  await expect(
    page.locator(`[data-forge-group="${deviceId}"] [data-forge-group-label]`),
  ).toHaveText(PLACE.label);
  await expect(row).toContainText(`${DEVICE_FORGE_WORDS.deviceRole} · ${FORGE_CLI_WORDS.through}`);
  await expect(aside).toHaveCount(0);
  await expect(line).toHaveCount(0);
  await regionShot(row, test.info().outputPath("computer-github-cli-row.png"));
  expect(cli.calls()).toContain("auth token --hostname github.com");

  // Its git asks that computer's GitHub CLI each time; nobody keeps its sign-in.
  expect(await signInsGitSends("https://github.com/acme/app.git")).toContain(
    `x-access-token:${COMPUTER_GITHUB_CLI}`,
  );
  const file = readFileSync(join(dataDir, "forges", "github.com", "sign-in.json"), "utf8");
  expect(JSON.parse(file)).toMatchObject({ way: "cli", program: cli.path });
  expect(savedText(dataDir).filter(({ text }) => text.includes(COMPUTER_GITHUB_CLI))).toEqual([]);
  expect(
    savedText(app.userDataDir).filter(({ text }) => text.includes(COMPUTER_GITHUB_CLI)),
  ).toEqual([]);
});

test("a custom API added on a computer is kept there and its model can be placed", async () => {
  test.setTimeout(120_000);
  const { app, page, deviceId, dataDir } = await homeAndComputer();
  const port = app.mockProvider?.port;
  if (!port) throw new Error("The stand-in provider did not start.");
  const api = await startCustomApiFixture(port, undefined, {
    object: "list",
    // A crewmate prompt is never sent past its model's window (docs/inbox.md, "The honest
    // retry"), and this journey runs a crewmate turn on the model, so it lists a window that
    // holds one.
    data: [{ id: "operator-model", context_length: 200_000, max_completion_tokens: 4096 }],
  });
  try {
    await openIntelligence(page, deviceId);
    const group = page.locator(`[data-device-sign-ins="${deviceId}"]`);
    await group.locator("[data-connect-custom-api]").click();
    await expect(page.getByRole("dialog", { name: "Add a custom API as Builder" })).toBeVisible();
    const key = "sk-e2e-custom-there";
    await fillCustomApi(page, {
      name: "Studio models",
      address: api.baseUrl,
      network: "local",
      who: "Builder",
      key,
      pick: ["operator-model"],
    });
    expect(await saveCustomApi(page)).toBe("saved");
    await expect
      .poll(() =>
        page.evaluate(
          (id) =>
            window.infinitary.devices
              .signIns()
              .then(
                (rows) =>
                  rows.find((row) => row.deviceId === id)?.signIns?.custom?.[0]?.accountId ?? "",
              ),
          deviceId,
        ),
      )
      .not.toBe("");
    const accountId = await page.evaluate(
      (id) =>
        window.infinitary.devices
          .signIns()
          .then(
            (rows) =>
              rows.find((row) => row.deviceId === id)?.signIns?.custom?.[0]?.accountId ?? "",
          ),
      deviceId,
    );
    const block = customApiBlock(page, accountId);
    await expect(block.block).toContainText("Ready");
    await expect(block.block).toContainText("operator-model");
    await expect(block.block.getByRole("button", { name: "Edit", exact: true })).toBeVisible();
    await expect(
      block.block.getByRole("button", { name: "Disconnect", exact: true }),
    ).toBeVisible();
    await expect(block.block.getByRole("button", { name: "Pause", exact: true })).toBeVisible();
    await expect(block.firstmate("operator-model")).toHaveCount(0);

    const models = await openModelsBoard(page);
    const off = levelLane(models, "off");
    await expect(off.getByRole("button", { name: "operator-model", exact: true })).toBeVisible();
    await expect(off.locator("[data-model-row]").filter({ hasText: "Builder" })).toBeVisible();
    const panel = await openModelPanel(page, off, "operator-model");
    await setLevelInPanel(panel, "operator-model", "medium", true);
    await closeModelPanel(models);
    await expect
      .poll(() =>
        page.evaluate(() =>
          window.infinitary.models.slots().then((board) => {
            const row = [...board.models, ...board.byName].find(
              (model) => model.id === "operator-model",
            );
            return row ? `${row.place ?? ""}:${row.slots.join(",")}` : "";
          }),
        ),
      )
      .toBe("Builder:medium");
    const placed = await openModelsBoard(page);
    await expect(
      levelLane(placed, "medium").getByRole("button", { name: "operator-model", exact: true }),
    ).toBeVisible();

    const slots = await page.evaluate(() => window.infinitary.models.slots());
    expect(
      slots.models.find((model) => model.id === "operator-model" && model.place === "Builder")
        ?.slots,
    ).toEqual(["medium"]);
    // The key went to the computer once. This Mac keeps no copy; the computer's store does.
    expect(
      JSON.stringify(await page.evaluate(() => window.infinitary.devices.signIns())),
    ).not.toContain(key);
    expect(savedText(app.userDataDir).some(({ text }) => text.includes(key))).toBe(false);
    expect(savedText(dataDir).some(({ text }) => text.includes(key))).toBe(true);

    // INF-9941's plan, part 1: "a connection's copy on a computer that runs
    // work shows the same line". A task on that computer runs on its model,
    // the home books the turn under that computer's own account id, and the
    // computer's block here says the month from it.
    await leaveSettings(page);
    await openIntelligence(page, deviceId);
    await expect(customApiBlock(page, accountId).spend).toContainText(m.settingsSpendNothing());
    const provider = slots.models.find(
      (model) => model.id === "operator-model" && model.place === "Builder",
    )?.provider;
    if (!provider) throw new Error("The computer's model has no provider on the board.");
    const { repo } = await page.evaluate(
      async ({ path, device }) => {
        const result = await window.infinitary.repos.setup({ kind: "adopt", path, name: "studio" });
        await window.infinitary.devices.runsOn(result.repo.id, device);
        return result;
      },
      { path: projectWithOrigin(), device: deviceId },
    );
    await leaveSettings(page);
    await askWithCalls(app, "Tidy the readme in studio on the Studio model.", [
      {
        name: "spawn_crewmate",
        args: {
          title: "Tidy the readme",
          goal: "The readme is tidy.",
          user_words: "Tidy the readme in studio on the Studio model.",
          repo_id: repo.id,
          shape: {
            skipped_plan_because: "A one-line edit",
            override_model_id: `${provider}/operator-model`,
          },
        },
      },
    ]);
    let month: AccountSpend | undefined;
    await expect
      .poll(
        async () => {
          month = (await page.evaluate(() => window.infinitary.quota.refresh()))?.spend?.find(
            (row) => row.accountId === accountId,
          );
          return month?.records ?? 0;
        },
        { timeout: 60_000 },
      )
      .toBeGreaterThan(0);
    await openIntelligence(page, deviceId);
    await expect(customApiBlock(page, accountId).spend).toContainText(
      [m.settingsSpendNoEstimate(), m.settingsSpendNoPrice({ count: month?.unpriced ?? 0 })].join(
        " · ",
      ),
    );
  } finally {
    await api.close();
  }
});
