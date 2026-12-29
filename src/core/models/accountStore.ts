import { ANTIGRAVITY_PROVIDER_ID } from "@shared/antigravity";
import { settingFrom } from "@shared/envSettings";
import { checksModelsFree, type ModelCheck, type ModelCheckList } from "@shared/modelCheck";
import { backendForProvider, CLAUDE_PROVIDER_ID, CODEX_PROVIDER_ID } from "@shared/providers";
import {
  type AntigravityOffers,
  antigravityAvailableModels,
} from "../antigravity/antigravityModels";
import { claudeAvailableModels } from "../claude/claudeModels";
import type { AppPaths } from "../paths";
import { AccountVault, type AccountVaultOptions } from "../pi/accountVault";
import { PI_CATALOG_WINDOW_MS } from "../pi/modelRuntime";
import { PiAccountBackend } from "../pi/piAccountBackend";
import type { QuotaHttp } from "../quota/http";
import { claudeListReader } from "./clientLists";
import {
  CODEX_CHATGPT_UNSUPPORTED,
  codexClientVersion,
  codexListReader,
  grokListReader,
  railVerdict,
} from "./piAccountLists";
import {
  type CatalogAccount,
  type CatalogReadSettled,
  type ServedModel,
  ServedModels,
} from "./servedModels";

/**
 * One computer's account store and the model lists its accounts serve
 * (docs/model-lists.md, "Where "served" comes from"). This Mac and every
 * computer that runs work build theirs here, so an account lists the same
 * models wherever it is signed in: a Claude account its client's own list,
 * else the shipped one, and a Codex or Grok account Pi's catalog narrowed by
 * the account's own list behind the safety rail, judged where the models
 * the captain kept are (`rail`). When each list is read stays the caller's.
 */
export type AccountStoreOptions = Omit<
  AccountVaultOptions,
  "modelsForAccount" | "piModelFilter"
> & {
  /** Whether it runs from a packaged app; the dev and test list addresses are read only off one. */
  packaged: boolean;
  /** Where Claude's client keeps this login: its list is read only while no session holds it. */
  claudeConfigDir: () => string;
  /** Stands in for Claude's client and its version, for tests; production asks the installed one. */
  claudeList?: Pick<Parameters<typeof claudeListReader>[0], "read" | "clientVersion">;
  /**
   * The models this computer's Antigravity sessions found the program
   * offering (`AntigravityOffers`), handed in by the shared account build.
   */
  antigravityOffers?: AntigravityOffers;
  /** The Codex and Grok list requests; the providers' own transport unless a test stands in its own. */
  http?: QuotaHttp;
  /**
   * Where a Codex or Grok account's own list is judged by the safety rail
   * (`railVerdict`), which needs the models the captain kept. This Mac holds
   * that record, so it narrows its accounts here, given the ids of one
   * provider a read may never be trusted to take away. A computer that runs
   * work holds none, so with `"home"` it narrows nothing and reports each
   * list beside Pi's catalog for its home to judge (`narrowServedThere`).
   */
  rail: { protectedIds: (providerId: string) => readonly string[] } | "home";
  /** After every settled read, so the lists and the news can follow it. */
  onSettled?: (account: CatalogAccount) => void;
  /**
   * Check for new models' first stop (`AntigravityHome.checkModels`): an
   * Antigravity account's list is what its program offers, so its check is
   * the offer check, and every other account comes back to `read`, this
   * store's model-list read. Absent: every account is read here.
   */
  routeCheck?: (
    accountId: string,
    read: (accountId: string) => Promise<ModelCheck>,
  ) => Promise<ModelCheck>;
  /**
   * After a check's read, once the board's lists and news have taken it in:
   * each model of the provider that carries the board's "new" mark, with its
   * levels (`ModelSlots.newModels`). Absent where no board is kept, such as
   * a computer that runs work.
   */
  newModels?: (providerId: string) => Promise<NonNullable<ModelCheckList["newModels"]>>;
  /** A failed read, once per account until its reason changes. */
  log?: (line: string) => void;
  /** A successful read, once per account until what it served changes. */
  info?: (line: string) => void;
};

/**
 * How often the catalog pass (`AccountStore.refreshCatalogs`) runs while the
 * app stays open. Pi skips a pi.dev request while the overlay it holds is
 * inside its window, counted from when the last answer arrived - up to
 * `MODEL_REFRESH_TIMEOUT_MS` after that pass began - so the pass runs a few
 * minutes past the window and finds due every overlay the previous pass or
 * the startup refresh checked. An overlay checked between passes, as a
 * sign-in's refresh does, is still inside its window at the next pass and
 * waits for the one after, so a model can take up to two periods to land.
 * OpenRouter's catalog has no window: every pass asks for it.
 */
export const CATALOG_REFRESH_EVERY_MS = PI_CATALOG_WINDOW_MS + 5 * 60 * 1000;

/**
 * How many of the app's one-minute periods (`TICK_PERIOD_MS`) must pass
 * after an account's last read before opening Settings reads it again: ten
 * minutes in a packaged app, sooner in proportion where a test run
 * shortens the period. Opening Settings twice in a row reads once.
 */
export const SETTINGS_READ_GAP_TICKS = 10;

export type AccountStore = {
  vault: AccountVault;
  served: ServedModels;
  /**
   * The catalog pass: a model a connected account's provider published
   * while the app stays open reaches its lists, with no restart. It asks
   * pi.dev again for every Pi account, then reads again each account's own
   * list that narrows Pi's catalog (Codex, Grok), and each Claude account's
   * client list, beside any work on that account. Resolves once all have
   * settled; never rejects.
   */
  refreshCatalogs: () => Promise<void>;
  /**
   * One account's read now, as the catalog pass reads it: a Pi account's
   * catalog (inside Pi's own window) and then its own list, any other
   * account's list. Never rejects; nothing waits on it.
   */
  readAccount: (accountId: string) => Promise<void>;
  /**
   * One account's read on the person's Check for new models, answering how
   * it ended (docs/model-lists.md, "Checking one account now"): the read
   * `readAccount` starts, except that a Pi account's catalog is asked of
   * pi.dev even inside Pi's window, and failing it fails the check. Bedrock
   * and custom connections, and an account that is gone or paused, have
   * nothing to check. A checked answer also says what the read found
   * (`ModelCheck.list`): the program version that decides a Codex or Claude
   * list, what a Pi account's catalog holds, and the models the board marks
   * new. Never rejects.
   */
  checkAccount: (accountId: string) => Promise<ModelCheck>;
  /**
   * The read Settings opening starts (docs/model-lists.md): each enabled
   * account whose last try started `gapMs` or more ago, or never.
   */
  readStale: (gapMs: number) => Promise<void>;
};

/**
 * A checked answer with the models the board marks new for its account's
 * provider (`AccountStoreOptions.newModels`), on whichever computer the
 * account is: a computer that runs work keeps no board, so the home adds
 * them to its answer. Any other answer, or one with no board or provider
 * to ask, is left as it is.
 */
export async function withNewModels(
  check: ModelCheck,
  providerId: string | undefined,
  newModels: ((providerId: string) => Promise<ModelCheckList["newModels"]>) | undefined,
): Promise<ModelCheck> {
  if (check.outcome !== "checked" || !newModels || !providerId) return check;
  const found = await newModels(providerId).catch(() => undefined);
  return found ? { ...check, list: { ...check.list, newModels: found } } : check;
}

export function createAccountStore(
  paths: Pick<AppPaths, "accountsDir">,
  options: AccountStoreOptions,
): AccountStore {
  const {
    packaged,
    claudeConfigDir,
    claudeList,
    antigravityOffers,
    http,
    rail,
    onSettled,
    routeCheck,
    newModels,
    log,
    info,
    ...vaultOptions
  } = options;
  // Until an account's read succeeds - and whenever one fails - its models
  // are the shipped catalog. Either way each keeps its name, so the Models
  // board names it before the first allowance read builds the catalog.
  let served: ServedModels | undefined;
  // Held here too, so one account's catalog can be asked for alone.
  const pi = vaultOptions.pi ?? new PiAccountBackend();
  const vault = AccountVault.create(paths, {
    ...vaultOptions,
    pi,
    modelsForAccount: ({ accountId, providerId }) => {
      const read = served?.read(accountId);
      const models: { provider: string; id: string; name?: string }[] = read
        ? read.models.map((model) => ({
            provider: providerId,
            id: model.id,
            ...(model.name ? { name: model.name } : {}),
          }))
        : providerId === CLAUDE_PROVIDER_ID
          ? claudeAvailableModels()
          : providerId === ANTIGRAVITY_PROVIDER_ID
            ? antigravityAvailableModels()
            : [];
      if (providerId !== ANTIGRAVITY_PROVIDER_ID || !antigravityOffers) return models;
      // Each model's own thinking menu, as the program last named it on this sign-in.
      return models.map((model) => ({
        ...model,
        reasoningCapabilities: antigravityOffers.capabilities(accountId, model.id),
      }));
    },
    ...(rail === "home"
      ? {}
      : {
          piModelFilter: (accountId: string) => {
            const read = served?.read(accountId);
            return read ? new Set(read.models.map((model) => model.id)) : undefined;
          },
        }),
  });
  // The Pi filters honour Pi's own offline switch (e2e sets it) and take
  // a dev/e2e endpoint the way the quota meters do; a packaged app never
  // reads the override.
  const offline = process.env.PI_OFFLINE !== undefined;
  const devEndpoint = (name: string): { url?: string } => {
    const value = packaged ? undefined : settingFrom(process.env, name)?.trim();
    return value ? { url: value } : {};
  };
  const resolveAuth = (id: string) => vault.resolveForQuota(id);
  served = new ServedModels({
    readers: {
      [CLAUDE_PROVIDER_ID]: claudeListReader({
        configDir: ({ accountId }) => {
          const binding = vault.binding(accountId);
          return binding.via === "own-folder" ? binding.configDir : claudeConfigDir();
        },
        ...claudeList,
      }),
      ...(antigravityOffers ? { [ANTIGRAVITY_PROVIDER_ID]: antigravityOffers.reader() } : {}),
      [CODEX_PROVIDER_ID]: codexListReader({
        resolveAuth,
        http,
        offline,
        ...devEndpoint("CODEX_MODELS_URL"),
      }),
      xai: grokListReader({ resolveAuth, http, offline }),
    },
    accounts: () =>
      vault
        .list()
        .filter((account) => account.enabled)
        .map((account) => ({ accountId: account.id, providerId: account.providerId })),
    // The Pi filters' safety rail (captain's decision A): an answer that
    // leaves out a starter or kept id Pi can serve is not trusted to remove
    // it - it is an unrecognised answer, so no filter at all.
    ...(rail === "home"
      ? {}
      : {
          accept: (account: CatalogAccount, models: readonly ServedModel[]) =>
            backendForProvider(account.providerId) !== "pi"
              ? { ok: true as const }
              : railVerdict({
                  answer: models,
                  protectedIds: rail.protectedIds(account.providerId),
                  piIds: vault.piCatalogIds(account.accountId),
                }),
        }),
    ...(onSettled ? { onSettled } : {}),
    ...(log ? { log } : {}),
    ...(info ? { info } : {}),
    ...(vaultOptions.now ? { now: vaultOptions.now } : {}),
  });
  const ownLists = served;
  // Each account's own list is read after Pi's catalog lands, so the rail
  // judges it against the catalog it will narrow: a starter or kept model
  // that only just arrived is never filtered out by a list that omits it.
  const now = vaultOptions.now ?? Date.now;
  // When each Pi account's catalog was last asked for here; its own list's
  // tries are the served reads' own (`ServedModels.lastTried`).
  const piTried = new Map<string, number>();
  const isPi = (providerId: string) => backendForProvider(providerId) === "pi";
  const refreshCatalogs = async (): Promise<void> => {
    const enabled = vault.list().filter((account) => account.enabled);
    for (const account of enabled) if (isPi(account.providerId)) piTried.set(account.id, now());
    const clients = enabled
      .filter((account) => account.providerId === CLAUDE_PROVIDER_ID)
      .map((account) => ownLists.refresh(account.id));
    await Promise.all([
      vault.refreshPiCatalogs().then(() =>
        Promise.all(
          vault
            .list()
            .filter((account) => isPi(account.providerId) && ownLists.reads(account.providerId))
            .map((account) => ownLists.refresh(account.id)),
        ),
      ),
      ...clients,
    ]);
  };
  // Settles as the account's own list did; a Pi account with no list of its
  // own settles once Pi's catalog has. On the schedule a catalog that did not
  // land leaves the last one serving and the read goes on; a person's press
  // (`force`) asks pi.dev inside Pi's window too, and there a catalog that
  // did not land fails the read before its own list is read, since the press
  // found out nothing new.
  const readAccount = async (
    accountId: string,
    force = false,
  ): Promise<CatalogReadSettled | undefined> => {
    const account = vault.list().find((entry) => entry.id === accountId && entry.enabled);
    if (!account) return undefined;
    if (!isPi(account.providerId)) return ownLists.refresh(accountId);
    piTried.set(accountId, now());
    const landed = await pi.refreshCatalog(
      { accountId, providerId: account.providerId },
      { force },
    );
    if (force && !landed) return "failed";
    return ownLists.reads(account.providerId) ? ownLists.refresh(accountId) : "ok";
  };
  // What a checked Pi account's read found about a missing model: the
  // version Codex's list was asked as, when the catalog was published, and,
  // for Codex alone, each model its list offers that the catalog lacks.
  // Only Codex's list is gated by the version asked as; xAI's list names
  // every kind of model a key may use, pictures and video included, so a
  // Grok account gets the date alone.
  const checkedList = async (accountId: string, providerId: string): Promise<ModelCheckList> => {
    const catalogAt = await vault.piCatalogDate(accountId).catch(() => undefined);
    if (providerId !== CODEX_PROVIDER_ID) return catalogAt !== undefined ? { catalogAt } : {};
    const read = ownLists.read(accountId);
    const catalog = read ? new Set(vault.piCatalogIds(accountId) ?? []) : undefined;
    const offered =
      read && catalog && catalog.size > 0
        ? read.models
            .filter((model) => !model.hidden && !catalog.has(model.id))
            .map((model) => ({ id: model.id, ...(model.name ? { name: model.name } : {}) }))
        : undefined;
    const failsWithChatGpt = offered?.filter((model) => CODEX_CHATGPT_UNSUPPORTED.has(model.id));
    const cannotRun = offered?.filter((model) => !CODEX_CHATGPT_UNSUPPORTED.has(model.id));
    return {
      client: "codex",
      clientVersion: codexClientVersion(),
      ...(catalogAt !== undefined ? { catalogAt } : {}),
      ...(cannotRun ? { cannotRun } : {}),
      ...(failsWithChatGpt?.length ? { failsWithChatGpt } : {}),
    };
  };
  // How this store's own read of one account ended, and what a Pi or Claude
  // account's read found: the version of the program whose list it is, and
  // for a Pi account what its catalog holds.
  const readCheck = async (accountId: string): Promise<ModelCheck> => {
    const account = vault.list().find((entry) => entry.id === accountId && entry.enabled);
    if (!account || !checksModelsFree(account.providerId)) return { outcome: "none" };
    const settled = await readAccount(accountId, true).catch(() => "failed" as const);
    if (settled === "deferred") return { outcome: "busy" };
    if (settled !== "failed") {
      if (isPi(account.providerId))
        return { outcome: "checked", list: await checkedList(accountId, account.providerId) };
      const clientVersion =
        account.providerId === CLAUDE_PROVIDER_ID
          ? ownLists.read(accountId)?.clientVersion
          : undefined;
      return clientVersion
        ? { outcome: "checked", list: { client: "claude-code", clientVersion } }
        : { outcome: "checked" };
    }
    const why = ownLists.lastFailure(accountId);
    return {
      outcome:
        why === "signed_out"
          ? "signed-out"
          : why === "timeout"
            ? "timed-out"
            : why === "no_client"
              ? "missing"
              : "failed",
    };
  };
  // Every provider's checked answer ends the same way: the models the board
  // marks new, read only after the news has taken the read in, so the
  // answer names what the board shows.
  const checkAccount = async (accountId: string): Promise<ModelCheck> => {
    const check = await (routeCheck ? routeCheck(accountId, readCheck) : readCheck(accountId));
    const providerId = vault.list().find((entry) => entry.id === accountId)?.providerId;
    return withNewModels(check, providerId, newModels);
  };
  const readStale = async (gapMs: number): Promise<void> => {
    const at = now();
    await Promise.all(
      vault
        .list()
        .filter((account) => account.enabled)
        .filter((account) => {
          const tries = [piTried.get(account.id), ownLists.lastTried(account.id)].filter(
            (tried): tried is number => tried !== undefined,
          );
          return tries.length === 0 || at - Math.max(...tries) >= gapMs;
        })
        .map((account) => readAccount(account.id)),
    );
  };
  return {
    vault,
    served: ownLists,
    refreshCatalogs,
    readAccount: (accountId) => readAccount(accountId).then(() => undefined),
    checkAccount,
    readStale,
  };
}
