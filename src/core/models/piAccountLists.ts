import { ANTIGRAVITY_PROVIDER_ID } from "@shared/antigravity";
import type { CrewSpeed } from "@shared/crewSpeed";
import * as m from "@shared/i18n/messages.generated";
import { CODEX_CLIENT_VERSION_PATTERN } from "@shared/modelSlots";
import {
  backendForProvider,
  isComingSoonProvider,
  type ProviderUnavailable,
  type ProviderView,
} from "@shared/providers";
import { isNewerVersion } from "@shared/semver";
import type { ComputerSignIns } from "@shared/signIns";
import { isOfferedAntigravityModel } from "../antigravity/acpReading";
import type { ManagedAuth } from "../quota/auth";
import {
  createQuotaHttp,
  type QuotaHttp,
  QuotaTransportError,
  requestHeaders,
} from "../quota/http";
import { chatgptAccountId } from "../quota/providers/codex";
import type { CatalogReader, CatalogReadResult, ServedModel } from "./servedModels";

/**
 * The account's OWN model list for a Pi-served subscription (Codex, Grok) -
 * docs/model-lists.md. Pi's catalog says what Pi can drive; this says what
 * this account may spend, so a model Pi lists that the plan does not carry
 * (gpt-5.3-codex-spark on a plan without it) stops being offered.
 *
 * It is a FILTER, never a source: Pi cannot run an id it has no definition
 * for, so an id only this list names adds nothing. And it sits behind a
 * safety rail (the captain's decision A, 2026-09-23): neither answer can be
 * checked against a live account from here, so an answer that omits any
 * starter or kept id Pi can serve is treated as unrecognised - no filter,
 * silent fallback - rather than trusted to remove a default. The rail lives
 * with the caller (`ServedModels.accept`), which knows what is kept.
 */

/**
 * The Codex client version a release ships to request the list as. Codex's
 * list endpoint requires one, and its answer is the catalog a Codex client
 * of that version is offered: it leaves out every model whose
 * `minimal_client_version` is newer than the version asked as, so an old
 * version hides a new model even once Pi can run it (GPT-6.3 Astra needs
 * 0.177.0). The served starter list can raise it with no release
 * (`codexClientVersion`); this value is the floor, the version this build
 * was checked against. Review it beside the Pi SDK version in package.json,
 * because Pi decides which listed ids Infinitary can actually run.
 */
export const CODEX_MODELS_CLIENT_VERSION = "0.177.3";

/** The version the served starter list names, as last read here; none until one is. */
let servedCodexClientVersion: string | undefined;

/**
 * Puts the served starter list's Codex client version in force for this
 * process, or takes it away. Only the served starter list's reader calls it.
 */
export function putServedCodexClientVersion(version: string | undefined): void {
  servedCodexClientVersion =
    version && CODEX_CLIENT_VERSION_PATTERN.test(version) ? version : undefined;
}

/**
 * The version the Codex list is asked as now: the served one when it is
 * newer than the shipped one, else the shipped one. A served version is
 * never allowed to go lower, since an older version only hides models.
 */
export function codexClientVersion(): string {
  const served = servedCodexClientVersion;
  return served && isNewerVersion(served, CODEX_MODELS_CLIENT_VERSION)
    ? served
    : CODEX_MODELS_CLIENT_VERSION;
}

/**
 * Codex models Pi's Codex catalog leaves out on purpose, because Pi reports
 * they always fail for a ChatGPT account (docs/model-lists.md, beside the
 * line that names them). A Codex list still offers them, so a models check
 * names them apart from a model a newer catalog may bring. Review this list
 * with each Pi SDK update.
 */
export const CODEX_CHATGPT_UNSUPPORTED: ReadonlySet<string> = new Set([
  "gpt-5.5",
  "gpt-5.3-codex-spark",
]);

export const CODEX_MODELS_URL = "https://chatgpt.com/backend-api/codex/models";
export const GROK_MODELS_URL = "https://api.x.ai/v1/models";

/**
 * The most an account's model list may be. The shared transport refuses a
 * reply past 64 KB, a meter's bound; a list describes every model the account
 * serves and may run past that, so it reads under its own, wider one.
 */
export const ACCOUNT_LIST_LIMIT_BYTES = 8 * 1024 * 1024;

export type PiListReaderOptions = {
  /** The account's auth, resolved the same way a quota read resolves it. */
  resolveAuth: (accountId: string) => Promise<ManagedAuth | undefined>;
  http?: QuotaHttp;
  /** Pi's own switch for startup network (e2e sets it): no read at all. */
  offline?: boolean;
  /** Dev/e2e endpoint override; a packaged app never passes one. */
  url?: string;
};

/**
 * The safety rail (captain's decision A, 2026-09-23): an account list is
 * trusted to remove models only when it names every protected id - each
 * starter row and each model the user kept - that Pi can serve for the
 * account. One missing is read as an answer we do not understand, so the
 * filter does not apply at all: a read is never evidence that a default is
 * gone. The accepted cost is that a Pi default's death shows in the CI
 * check and at spawn, not here.
 */
export function railVerdict(input: {
  answer: readonly ServedModel[];
  protectedIds: readonly string[];
  /** What Pi's catalog serves the account, unfiltered; undefined while it loads. */
  piIds: readonly string[] | undefined;
}): { ok: true } | { ok: false; detail: string } {
  if (!input.piIds) return { ok: false, detail: "the account's catalog is not ready" };
  const named = new Set(input.answer.map((model) => model.id));
  const pi = new Set(input.piIds);
  const missing = input.protectedIds.filter((id) => pi.has(id) && !named.has(id));
  return missing.length > 0 ? { ok: false, detail: `omits ${missing.join(", ")}` } : { ok: true };
}

/**
 * The greyed-out chip's words for a coming-soon provider, on this computer
 * (`buildProviderViews`) and on a work computer built before it went off
 * (`withoutComingSoon`). They live in the core, so the phone's bundles of
 * the shared code carry none.
 */
export function comingSoonUnavailable(provider: string): ProviderUnavailable {
  return {
    note: m.accountsComingSoonNote(),
    detail: m.accountsComingSoonDetail({ provider }),
    comingSoon: true,
  };
}

/**
 * A computer's sign-ins as the home reads them while a provider is off for
 * now (docs/architecture.md, "Provider set"). A computer that runs
 * work, built before the provider went off, still lists its accounts,
 * their models and allowance, and offers its sign-in; the home drops them,
 * so nothing routes there, and greys that computer's chip out as coming
 * soon too, its `connected` saying a sign-in is held there.
 */
export function withoutComingSoon(signIns: ComputerSignIns | null): ComputerSignIns | null {
  if (!signIns) return signIns;
  const off = signIns.accounts.filter((account) => isComingSoonProvider(account.providerId));
  const stale = signIns.providers.some(
    (view) => isComingSoonProvider(view.id) && view.unavailable?.comingSoon !== true,
  );
  if (off.length === 0 && !stale) return signIns;
  const offIds = new Set(off.map((account) => account.id));
  const greyed = (view: ProviderView): ProviderView =>
    isComingSoonProvider(view.id)
      ? {
          id: view.id,
          name: view.name,
          tier: view.tier,
          authTypes: [],
          unavailable: comingSoonUnavailable(view.name),
          connected: view.connected || off.some((account) => account.providerId === view.id),
          billedPerToken: false,
        }
      : view;
  return {
    ...signIns,
    providers: signIns.providers.map(greyed),
    accounts: signIns.accounts.filter((account) => !offIds.has(account.id)),
    quota: signIns.quota
      ? {
          ...signIns.quota,
          providers: signIns.quota.providers.filter(
            (row) => row.accountId === undefined || !offIds.has(row.accountId),
          ),
        }
      : null,
    ...(signIns.served
      ? {
          served: signIns.served
            .filter((row) => !offIds.has(row.accountId))
            .map((row) => ({
              ...row,
              models: row.models.filter((model) => !isComingSoonProvider(model.provider)),
            })),
        }
      : {}),
  };
}

/**
 * What a computer that runs work serves, narrowed as this Mac narrows its
 * own (docs/helper.md, "Its own sign-ins"): that computer reports Pi's
 * catalog for each Codex or Grok account with the ids the account's own
 * list named there (`accountList`), and this Mac, which holds the models
 * the captain kept, judges the list with the same rail and the same
 * protected ids before it narrows anything. Antigravity rows are also
 * filtered by `isOfferedAntigravityModel` so an older work computer that
 * still reports hidden models shows none here.
 */
export function narrowServedThere(
  signIns: ComputerSignIns | null,
  protectedIds?: (providerId: string) => readonly string[],
): ComputerSignIns | null {
  if (!signIns?.served) return signIns;
  const hasAccountList =
    protectedIds !== undefined && signIns.served.some((row) => row.accountList);
  const hasHiddenAntigravity = signIns.served.some((row) =>
    row.models.some(
      (model) =>
        model.provider === ANTIGRAVITY_PROVIDER_ID &&
        !isOfferedAntigravityModel({ id: model.id, name: model.name ?? model.id }),
    ),
  );
  if (!hasAccountList && !hasHiddenAntigravity) return signIns;
  // The kept record is read once per provider in a narrowing, however many accounts there are.
  const kept = new Map<string, readonly string[]>();
  const protectedOf = (providerId: string): readonly string[] => {
    const ids = kept.get(providerId) ?? protectedIds?.(providerId) ?? [];
    kept.set(providerId, ids);
    return ids;
  };
  return {
    ...signIns,
    served: signIns.served.map((row) => {
      let models = row.models;
      if (
        models.some(
          (model) =>
            model.provider === ANTIGRAVITY_PROVIDER_ID &&
            !isOfferedAntigravityModel({ id: model.id, name: model.name ?? model.id }),
        )
      ) {
        models = models.filter(
          (model) =>
            model.provider !== ANTIGRAVITY_PROVIDER_ID ||
            isOfferedAntigravityModel({ id: model.id, name: model.name ?? model.id }),
        );
      }
      const providerId = signIns.accounts.find(
        (account) => account.id === row.accountId,
      )?.providerId;
      if (
        !protectedIds ||
        !row.accountList ||
        !providerId ||
        backendForProvider(providerId) !== "pi"
      ) {
        return models === row.models ? row : { ...row, models };
      }
      const verdict = railVerdict({
        answer: row.accountList.map((id) => ({ id })),
        protectedIds: protectedOf(providerId),
        piIds: models.filter((model) => model.provider === providerId).map((model) => model.id),
      });
      if (!verdict.ok) return models === row.models ? row : { ...row, models };
      // The account's own list narrows only its own provider's models, as here.
      const named = new Set(row.accountList);
      return {
        ...row,
        models: models.filter((model) => model.provider !== providerId || named.has(model.id)),
      };
    }),
  };
}

/**
 * Codex: `{ models: [{ slug }] }`, hidden rows included and marked - they are
 * still served. A row's `supported_reasoning_levels` naming effort
 * `persistent` offers OpenAI's Persistent level (docs/model-lists.md,
 * "Persistent"); the other levels come from Pi's catalog, which drives them.
 */
export function parseCodexModelList(body: unknown): ServedModel[] | undefined {
  const models = asRecord(body)?.models;
  if (!Array.isArray(models)) return undefined;
  const out: ServedModel[] = [];
  for (const entry of models) {
    const row = asRecord(entry);
    const id = typeof row?.slug === "string" ? row.slug : undefined;
    if (!id) return undefined;
    const tiers = row?.service_tiers;
    const speeds: CrewSpeed[] | undefined = Array.isArray(tiers)
      ? [
          "standard",
          ...tiers.flatMap((tier): CrewSpeed[] => {
            const value = asRecord(tier)?.id;
            return value === "ultrafast"
              ? ["ultrafast"]
              : value === "priority" || value === "fast"
                ? ["fast"]
                : [];
          }),
        ]
      : undefined;
    const levels = row?.supported_reasoning_levels;
    const persistent =
      Array.isArray(levels) && levels.some((level) => asRecord(level)?.effort === "persistent");
    out.push({
      id,
      ...(typeof row?.display_name === "string" ? { name: row.display_name } : {}),
      ...(speeds ? { speeds } : {}),
      ...(persistent ? { persistent: true as const } : {}),
      ...(typeof row?.visibility === "string" && row.visibility !== "list"
        ? { hidden: true as const }
        : {}),
    });
  }
  return out;
}

/** xAI: the OpenAI-compatible `{ data: [{ id }] }`. */
export function parseGrokModelList(body: unknown): ServedModel[] | undefined {
  const data = asRecord(body)?.data;
  if (!Array.isArray(data)) return undefined;
  const out: ServedModel[] = [];
  for (const entry of data) {
    const id = asRecord(entry)?.id;
    if (typeof id !== "string" || !id) return undefined;
    out.push({ id });
  }
  return out;
}

export function codexListReader(options: PiListReaderOptions): CatalogReader {
  return (account) =>
    readList(options, account.accountId, (auth) => {
      const url = new URL(options.url ?? CODEX_MODELS_URL);
      url.searchParams.set("client_version", codexClientVersion());
      const accountId = auth.apiKey ? chatgptAccountId(auth.apiKey) : undefined;
      return {
        url: url.toString(),
        headers: requestHeaders(auth, accountId ? { "chatgpt-account-id": accountId } : {}),
        parse: parseCodexModelList,
      };
    });
}

export function grokListReader(options: PiListReaderOptions): CatalogReader {
  return (account) =>
    readList(options, account.accountId, (auth) => ({
      url: options.url ?? GROK_MODELS_URL,
      headers: requestHeaders(auth),
      parse: parseGrokModelList,
    }));
}

async function readList(
  options: PiListReaderOptions,
  accountId: string,
  request: (auth: ManagedAuth) => {
    url: string;
    headers: Record<string, string>;
    parse: (body: unknown) => ServedModel[] | undefined;
  },
): Promise<CatalogReadResult> {
  if (options.offline && !options.url) return { status: "skipped" };
  const auth = await options.resolveAuth(accountId).catch(() => undefined);
  if (!auth) return { status: "failed", reason: "signed_out" };
  const { url, headers, parse } = request(auth);
  const http = options.http ?? createQuotaHttp();
  try {
    const response = await http(url, { headers, limitBytes: ACCOUNT_LIST_LIMIT_BYTES });
    if (response.status === 401 || response.status === 403) {
      return { status: "failed", reason: "signed_out", detail: `HTTP ${response.status}` };
    }
    if (response.status < 200 || response.status >= 300) {
      return { status: "failed", reason: "error", detail: `HTTP ${response.status}` };
    }
    const models = parse(response.json);
    if (!models) return { status: "failed", reason: "unrecognised" };
    return { status: "ok", models };
  } catch (caught) {
    if (caught instanceof QuotaTransportError && caught.failure === "timeout") {
      return { status: "failed", reason: "timeout" };
    }
    return {
      status: "failed",
      reason: "error",
      detail: caught instanceof Error ? caught.message : String(caught),
    };
  }
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}
