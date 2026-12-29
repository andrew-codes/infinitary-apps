import type { AccountView } from "./accounts";
import type { AllowanceReaderCheck } from "./allowanceReader";
import type { AccountBudget } from "./budget";
import type { SetupClient } from "./clientSetup";
import type {
  CustomApiAddress,
  CustomApiConnectInput,
  CustomApiConnectResult,
  CustomApiInput,
  CustomApiReview,
  CustomApiView,
  CustomCapabilityProfile,
  CustomListedModel,
} from "./customApi";
import type { CustomApiFileView } from "./customApiFile";
import type {
  CommitIdentity,
  ForgeBrowserSignIn,
  ForgeChangesView,
  ForgeCliSignInResult,
  ForgeKeySignIn,
  ForgeKeySignInResult,
  ForgeProjectListing,
  ForgeSignInFlow,
  ForgesView,
} from "./forges";
import type {
  IntegrationAddHow,
  IntegrationConfigure,
  IntegrationDiscordRequest,
  IntegrationEffect,
  IntegrationKind,
  IntegrationMcpAdd,
  IntegrationPlacesView,
  IntegrationSignInConsent,
  IntegrationSignInTarget,
  IntegrationsView,
} from "./integrations";
import type { AuthNotice, AuthPromptView, ProviderView } from "./providers";
import type { SavedResetResult, UseSavedResetOptions } from "./savedResets";

/** Sign-ins on the window API: subscriptions and their accounts, where projects live, and integrations. */
export type SignInsApi = {
  auth: {
    providers: () => Promise<ProviderView[]>;
    missingClients: (deviceId?: string) => Promise<SetupClient[]>;
    installClient: (client: SetupClient, deviceId?: string) => Promise<boolean>;
    replyPrompt: (
      promptId: string,
      value: string | null,
      signInId?: string,
    ) => Promise<{ ok: true }>;
    cancel: (signInId?: string) => Promise<{ ok: true }>;
    onPrompt: (listener: (prompt: AuthPromptView) => void) => () => void;
    onNotice: (listener: (notice: AuthNotice) => void) => () => void;
  };
  accounts: {
    custom: {
      profiles: (deviceId?: string) => Promise<CustomCapabilityProfile[]>;
      review: (
        baseUrl: string,
        mode: CustomApiInput["mode"],
        pem?: string,
        deviceId?: string,
      ) => Promise<CustomApiReview>;
      address: (baseUrl: string, deviceId?: string) => Promise<CustomApiAddress>;
      connect: (input: CustomApiConnectInput, deviceId?: string) => Promise<CustomApiConnectResult>;
      prepare: (input: CustomApiInput) => Promise<CustomApiView>;
      check: (draftId: string, modelId: string, deviceId?: string) => Promise<CustomApiView>;
      discover: (draftId: string, deviceId?: string) => Promise<CustomListedModel[]>;
      cancel: (draftId: string, deviceId?: string) => Promise<{ ok: true }>;
      save: (draftId: string, paused: boolean, deviceId?: string) => Promise<CustomApiView>;
      /** A saved connection's one fresh check; a failure comes back on its model. */
      recheck: (accountId: string, deviceId?: string) => Promise<CustomApiView>;
      list: () => Promise<CustomApiView[]>;
      /** The connection file this computer reads, as last read. */
      file: () => Promise<CustomApiFileView>;
      /** Chooses it by its full path, or none, and reads it at once. */
      setFile: (path: string | null) => Promise<CustomApiFileView>;
    };
    list: () => Promise<AccountView[]>;
    /** Add an account: runs the provider's own sign-in into a fresh store (or on `deviceId`). */
    add: {
      (
        providerId: string,
        type: "oauth" | "api_key",
        options?: { enterpriseHost?: string },
      ): Promise<AccountView>;
      (
        providerId: string,
        type: "oauth" | "api_key",
        options: { enterpriseHost?: string; deviceId: string },
      ): Promise<{ signInId: string }>;
      (
        providerId: string,
        type: "oauth" | "api_key",
        options?: { enterpriseHost?: string; deviceId?: string },
      ): Promise<AccountView | { signInId: string }>;
    };
    /**
     * Sign an existing account in again, into its own store; nothing else
     * moves. `another` signs in with another account of the provider's;
     * `deviceId` starts the sign-in on that computer that runs work.
     */
    signIn: {
      (accountId: string, options?: { another?: true }): Promise<AccountView>;
      (
        accountId: string,
        options: { another?: true; deviceId: string },
      ): Promise<{
        signInId: string;
      }>;
      (
        accountId: string,
        options?: { another?: true; deviceId?: string },
      ): Promise<AccountView | { signInId: string }>;
    };
    remove: (accountId: string, deviceId?: string) => Promise<{ ok: true }>;
    /** With `deviceId`, rename, pause and prefer act on that computer that runs work's own account. */
    rename: (accountId: string, label: string, deviceId?: string) => Promise<{ ok: true }>;
    setEnabled: (accountId: string, enabled: boolean, deviceId?: string) => Promise<{ ok: true }>;
    pin: (providerId: string, accountId: string | null, deviceId?: string) => Promise<{ ok: true }>;
    /** Keep going on credits once the allowance is spent (docs/quota.md), on or off. */
    /** With `deviceId`, the account is that computer that runs work's own. */
    keepGoing: (accountId: string, on: boolean, deviceId?: string) => Promise<{ ok: true }>;
    /** Saves (a command) or removes (null) an account's allowance reader (docs/quota.md, "An allowance reader"). */
    setAllowanceReader: (
      accountId: string,
      command: string | null,
      deviceId?: string,
    ) => Promise<{ ok: true }>;
    /**
     * Saves (a budget) or removes (null) a spending budget on one of the
     * first mate's computer's own pay-per-use accounts (docs/quota.md, "A
     * spending budget").
     */
    setBudget: (accountId: string, budget: AccountBudget | null) => Promise<{ ok: true }>;
    /** Check now: runs a reader once on the computer the account is on, saving nothing. */
    checkAllowanceReader: (command: string, deviceId?: string) => Promise<AllowanceReaderCheck>;
    /**
     * Use on (docs/subscriptions-tab.md, "Use on"): the projects the account
     * may serve, by id, or null for All projects. With `deviceId`, the
     * account is that computer that runs work's own.
     */
    setUseOn: (
      accountId: string,
      projects: string[] | null,
      deviceId?: string,
    ) => Promise<{ ok: true }>;
    /**
     * Uses one of a Codex account's saved resets through the Codex CLI
     * (docs/codex-client.md); with `signIn`, Codex may sign in first.
     */
    redeemSavedReset: (
      accountId: string,
      options?: UseSavedResetOptions,
    ) => Promise<SavedResetResult>;
    /**
     * Use saved resets on their own, on or off (docs/quota.md); turning it
     * on with `signIn` lets Codex sign in to the account first.
     */
    setUseSavedResets: (
      accountId: string,
      on: boolean,
      options?: UseSavedResetOptions,
    ) => Promise<{ ok: true }>;
  };
  /**
   * The app's own sign-ins where projects live (git integration PR 1.2):
   * optional - a project kept on this Mac never needs one. `signIn` starts
   * the host's device flow and answers with the code to enter on the
   * host's page; how it ends arrives on `onChange`. `signInWithKey` signs
   * in to a host on the person's own server with a key made there, and
   * answers whether it was kept. `signInWithCli` signs a GitHub host in
   * through the person's own GitHub CLI, and answers whether it was kept.
   */
  forges: {
    /** A host's projects, and whether the listing read them all. */
    projects: (host: string) => Promise<ForgeProjectListing>;
    list: () => Promise<ForgesView>;
    signIn: {
      (host: string): Promise<ForgeSignInFlow>;
      (host: string, deviceId: string): Promise<{ signInId: string }>;
      (host: string, deviceId?: string): Promise<ForgeSignInFlow | { signInId: string }>;
    };
    signInWithBrowser: {
      (input: ForgeBrowserSignIn): Promise<ForgeSignInFlow>;
      (input: ForgeBrowserSignIn, deviceId: string): Promise<{ signInId: string }>;
      (
        input: ForgeBrowserSignIn,
        deviceId?: string,
      ): Promise<ForgeSignInFlow | { signInId: string }>;
    };
    signInWithKey: (input: ForgeKeySignIn, deviceId?: string) => Promise<ForgeKeySignInResult>;
    signInWithCli: (address: string, deviceId?: string) => Promise<ForgeCliSignInResult>;
    cancel: (deviceId?: string) => Promise<ForgesView>;
    setCommitIdentity: (
      host: string,
      identity: CommitIdentity | null,
      revision: string,
      deviceId?: string,
    ) => Promise<ForgesView>;
    signOut: (host: string, deviceId?: string) => Promise<ForgesView>;
    /** The person's open proposed changes there, newest first (the `forge.changes` read). */
    changes: () => Promise<ForgeChangesView>;
    onChange: (listener: (view: ForgesView) => void) => () => void;
  };
  /**
   * Integrations (docs/integrations.md): the rows Settings -> Integrations
   * draws, and the changes it makes through the same catalog lines the
   * first mate's `app_change` uses. A connection is made by its kind's own
   * sign-in (GitHub's is `forges.signIn`, Google's `signIn`), or added from
   * the person's words (an MCP server, `addMcp`).
   */
  integrations: {
    list: () => Promise<IntegrationsView>;
    /**
     * Add an MCP server. With `signIn`, a server at an address that asks for
     * a sign-in opens its page in the person's browser (`IntegrationsView.signingIn`)
     * and answers once the browser comes back; without it, such a server is refused.
     */
    addMcp: (
      server: IntegrationMcpAdd,
      how?: IntegrationAddHow,
    ) => Promise<{ id: string; view: IntegrationsView }>;
    /** Sign an MCP server's row in again in the person's browser; Always allow on its actions ends. */
    signInAgain: (id: string) => Promise<IntegrationsView>;
    /** Open the waiting sign-in's page once more; with `attempt`, only that attempt's page. */
    openSignInPage: (only?: { attempt: string }) => Promise<IntegrationsView>;
    /**
     * Sign in to a kind that signs in in the person's browser (Google): it
     * opens the page there and answers once the browser comes back. A kind
     * with a notice (`INTEGRATION_NOTICES`) needs the person's accept of it.
     */
    /**
     * Sign in in the person's browser; `target` names which account of a kind
     * that takes several (Google's) and rides only beside `consent`.
     */
    signIn: (
      kind: IntegrationKind,
      consent?: IntegrationSignInConsent,
      target?: IntegrationSignInTarget,
    ) => Promise<{ id: string; view: IntegrationsView }>;
    /** Add a sign-in held as another account as a row of its own, or let it go (`IntegrationsView.otherAccount`). */
    answerOtherAccount: (
      kind: IntegrationKind,
      add: boolean,
    ) => Promise<{ id?: string; view: IntegrationsView }>;
    /** End the sign-in waiting for the browser; with `attempt`, only that attempt. */
    cancelSignIn: (only?: { attempt: string }) => Promise<IntegrationsView>;
    /**
     * On a computer that controls a first mate: the address the browser ended
     * on, pasted, for the sign-in there whose return this computer could not
     * catch (docs/view.md, "A sign-in that returns to the first mate's
     * computer"), with what that sign-in answered.
     */
    signInReturn: (id: string, address: string) => Promise<{ status: number; page: string }>;
    /** Link the inbox's command into /usr/local/bin, where that is free and writable. */
    linkInbox: () => Promise<IntegrationsView>;
    configure: (id: string, patch: IntegrationConfigure) => Promise<IntegrationsView>;
    rule: (
      id: string,
      action: string,
      allowed: boolean,
      expected?: string,
    ) => Promise<IntegrationsView>;
    /** One press on a connection's group line: every action of the effect, in one write. */
    groupRule: (
      id: string,
      effect: IntegrationEffect,
      allowed: boolean,
      expected?: string,
    ) => Promise<IntegrationsView>;
    /** Always allow here's saved places and open tasks' yeses (INF-7339 piece 2). */
    places: () => Promise<IntegrationPlacesView>;
    /** The captain's Remove on one saved place; the next call there asks. */
    forgetPlace: (id: string, action: string, scope: string) => Promise<IntegrationPlacesView>;
    remove: (id: string) => Promise<IntegrationsView>;
    check: (id: string) => Promise<IntegrationsView>;
    /** Keep the captain's key for one slot, or forget it with null; nothing hands it back. */
    secret: (id: string, slot: string, value: string | null) => Promise<IntegrationsView>;
    /** A Discord bot from its token, a new token for its row, or which team member is the person; nothing hands the token back. */
    discord: (
      request: IntegrationDiscordRequest,
    ) => Promise<{ id?: string; view: IntegrationsView }>;
    /** Keep the person's own client from the file they dropped or pasted (Google's). */
    keepClient: (
      kind: IntegrationKind,
      file: string,
      target?: IntegrationSignInTarget,
    ) => Promise<IntegrationsView>;
    onChange: (listener: (view: IntegrationsView) => void) => () => void;
  };
};
