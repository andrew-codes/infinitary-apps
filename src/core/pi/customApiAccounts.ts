import { randomBytes } from "node:crypto";
import { chmodSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { isIP } from "node:net";
import { join } from "node:path";
import type { ModelRuntime } from "@earendil-works/pi-coding-agent";
import {
  type CustomApiAddress,
  type CustomApiConnectInput,
  type CustomApiConnectResult,
  type CustomApiFailure,
  type CustomApiInput,
  type CustomApiReview,
  type CustomApiView,
  type CustomListedLevel,
  type CustomListedModel,
  customApiConnectInputSchema,
  customApiInputSchema,
  customDefaultCacheRetention,
  reportedProviderName,
  withListedLimits,
} from "@shared/customApi";
import type { CustomFileDefinition, CustomHomeConnection } from "@shared/customApiFile";
import { customCheckRetry, customChecksAtOnce, runCustomChecks } from "@shared/customCheckPool";
import { integrationsMcpKeyUnreadable } from "@shared/i18n/messages.generated";
import type { WebSocket } from "ws";
import type { AccountRef } from "../accounts/accountBackend";
import {
  approvedCustomApiCertificates,
  reviewCustomApiCertificateChoice,
  reviewCustomApiCertificates,
} from "./customApiCertificates";
import {
  type CustomConnectionCandidate,
  type CustomModelProof,
  checkCustomApiModel,
  customHomeProof,
  customModelProofMatches,
  listCustomApiModels,
} from "./customApiCheck";
import {
  type CustomApiCatalogSource,
  type CustomCapabilities,
  customCacheRetentions,
  customCapabilities,
  customCapabilityProfiles,
  customCatalog,
  customModelCost,
  customPiModel,
  customStatedCapabilities,
} from "./customApiModels";
import {
  assertCustomHeaders,
  assertLiteralBearerKey,
  CustomApiError,
  customApiAnswerKind,
  customApiExceptionAllows,
  customApiHostname,
  normalizeCustomApiBase,
} from "./customApiPolicy";
import { customApiStream } from "./customApiStream";
import { assertCustomTokenCommand } from "./customApiToken";
import {
  type CustomApiResolver,
  type CustomApiTransport,
  type CustomApiTransportOptions,
  createCustomApiTransport,
  readCustomApiDestination,
} from "./customApiTransport";
import {
  setCustomCacheRetention,
  setCustomCompaction,
  setCustomReportedProvider,
} from "./customCompaction";
import { createModelRuntime } from "./modelRuntime";
import { OPENAI_API_URL, type OpenAiVoice, openOpenAiVoiceSocket } from "./openAiVoiceSocket";

// This owner alone may read/write a custom key or secret header. Pi receives only an in-memory
// availability marker; the literal credential never goes through its config
// resolver, environment, request hooks, model definitions or session state.
// A key given from Secrets (`customApiKeys.ts`) is the one exception: the file
// names its entry under `kept` and holds no value.
type Stored = {
  input: CustomApiInput;
  kept?: CustomKept;
  credentialRevision: string;
  storageRevision: string;
  proofs: Record<string, CustomModelProof>;
  capabilities?: Record<string, CustomCapabilities>;
  reviewedCertificates: CustomApiView["certificates"];
};
/** The Secrets entries a connection's values are kept in; a secret header by its lower-case name. */
export type CustomKept = { key?: string; headers?: Record<string, string> };
/** Secrets, as this owner reads the values it keeps there. */
export type CustomKeptValues = {
  /** The value, or undefined while Secrets cannot give it. */
  read(ref: string, of: { accountId: string; baseUrl: string }): Promise<string | undefined>;
  forget(ref: string): void;
};
/** What a give reads of a saved connection, none of it secret. */
export type CustomKeyFacts = Pick<CustomApiInput, "baseUrl" | "mode" | "protocol"> & {
  headers: { name: string; secret: boolean }[];
  models: string[];
  hasKey: boolean;
  tokenCommand: boolean;
  /** Approved from a connection file or the first mate's computer, or held by it. */
  followed: boolean;
  held: boolean;
  credentialRevision: string;
};
type Draft = Stored & {
  id: string;
  abort: AbortController;
  failures: Map<string, CustomApiError>;
  /** The models whose check is in flight; several run at once (`runCustomChecks`). */
  checking: Set<string>;
  /**
   * Made for a kept secret the captain allowed (`draftWith`): its save cannot
   * ask them to stop the crew first, so it lands beside a running request.
   */
  given?: true;
  /**
   * The reasoning levels this draft's last reading of the server's list named,
   * by model: what Find tries on a level field. A model the list did not name,
   * or a draft that read no list, has none.
   */
  listedLevels?: Map<string, CustomListedLevel[]>;
  /**
   * The checks an unchanged Save set aside to check every model again. Fetch
   * prepares a draft too, so until this draft runs a check, the next Save from
   * it builds on these; once it has, a check that failed or never ran here
   * must not count again on its old proof.
   */
  setAside?: Pick<Stored, "credentialRevision" | "storageRevision" | "proofs">;
  /**
   * Use or Approve again from the first mate's computer's connection: the
   * lines whose check counts there, by model, and the models this
   * computer's own list named when this draft read it (`borrowHomeChecks`).
   */
  home?: {
    checks: Map<string, HomeChecked>;
    listed?: ReadonlySet<string>;
    /** Models this computer's own check failed on, in this Save or the one it retries. */
    refused: ReadonlySet<string>;
  };
};
type HomeChecked = NonNullable<CustomApiConnectInput["homeChecks"]>[number];
type Live = {
  stored: Stored;
  ref: AccountRef;
  enabled: boolean;
  closed: boolean;
  transport?: CustomApiTransport;
  tokenCommandFailed?: boolean;
  runtime?: Promise<ModelRuntime>;
  ready?: ModelRuntime;
  waiters: Set<() => void>;
  active: number;
  /** Its kept values are not in memory yet, or were replaced since (`unlock`). */
  locked: boolean;
  unlocking?: Promise<void>;
  /** Counts each replacement of a kept value, so a read that began before it is not used. */
  replacements: number;
  /** Its live voice connections, which end with it. */
  voices?: Set<WebSocket>;
  /** Its fresh check in flight (`recheck`); Disconnect aborts it. */
  rechecking?: AbortController;
  /**
   * Whether what it follows - the connection file's newest reading, or what
   * the first mate's computer last sent - still says what was approved here.
   * Unread yet, or with no file chosen, it stays unset and holds nothing;
   * `changed` and `missing` hold it until approved again.
   */
  followed?: "current" | "changed" | "missing";
};

export class CustomApiAccountOwner {
  private readonly drafts = new Map<string, Draft>();
  private readonly live = new Map<string, Live>();
  private readonly limitListeners = new Set<(accountId: string) => void>();
  private keptValues: CustomKeptValues | undefined;
  /** A saved connection could not be read, so what it keeps in Secrets is not known. */
  private unread = false;

  /**
   * `resolve` stands in for DNS in tests, for the address and the model list; policy still classifies every answer.
   * `catalogSource` supplies profiles, names and prices; absent, the bundled catalog alone, fetching nothing.
   */
  constructor(
    private readonly resolve?: CustomApiResolver,
    private readonly catalogSource: CustomApiCatalogSource = {
      want: async () => {},
      models: () => customCatalog(),
    },
    /** A stand-in for OpenAI's live voice address, on an unpackaged run alone. */
    private readonly openAiVoiceUrl?: string,
  ) {}

  /**
   * The Reasoning profiles a model line may choose, from the catalog as it
   * stands now. A person setting up a connection may pick any protocol, so
   * each one's live catalog is asked for; the form asks again on a change.
   */
  profiles() {
    void this.catalogSource.want(["anthropic-messages", "openai-completions", "openai-responses"]);
    return customCapabilityProfiles(this.catalog());
  }

  private catalog() {
    return this.catalogSource.models();
  }

  /** Stops the live catalog's fetch; resolves once nothing more writes its store. */
  async closeCatalog(): Promise<void> {
    await this.catalogSource.close?.();
  }

  /**
   * The live line under the address: its canonical form and the network its
   * name points to now. Reads DNS only; nothing is sent to the server.
   */
  async address(baseUrl: string): Promise<CustomApiAddress> {
    try {
      const destination = await readCustomApiDestination(baseUrl, this.resolve);
      return { destination: destination.baseUrl, network: destination.mode };
    } catch (error) {
      if (!(error instanceof CustomApiError)) return {};
      if (error.baseSuggestion) return { suggestion: error.baseSuggestion, failure: "address" };
      if (error.category === "address") return { failure: "address" };
      // A refused name says what DNS answered, and whether an exception may reach it.
      const answered = deniedAnswers(baseUrl, error);
      // A name that does not resolve yet, or points somewhere refused: still say
      // where it would send, in the canonical form the approval binds.
      try {
        return {
          destination: normalizeCustomApiBase(baseUrl, "public").baseUrl,
          failure: error.category,
          ...answered,
        };
      } catch {
        return { failure: error.category, ...answered };
      }
    }
  }

  /**
   * Save's and Fetch's one step: read the address's network (a same-address
   * edit keeps the class it was saved with), prepare a draft, then read the
   * server's model list and fill the limits nobody typed. Every failure comes
   * back as a category, never thrown text; a draft survives a failed list, so
   * it can still be saved paused.
   */
  async connect(raw: CustomApiConnectInput): Promise<CustomApiConnectResult> {
    const input = customApiConnectInputSchema.parse(raw);
    let draft: Draft;
    try {
      if (input.replaceAccountId)
        await this.unlockCarried(this.requireLive(input.replaceAccountId), input);
      const { mode, exception } = await this.networkFor(input);
      const { addressException, homeChecks, ...rest } = input;
      const view = this.prepare(
        {
          ...rest,
          mode,
          ...(exception && addressException !== undefined ? { addressException } : {}),
        },
        homeChecks,
      );
      draft = this.requireDraft(view.draftId ?? "");
    } catch (error) {
      return { failure: failureOf(error, "address") };
    }
    try {
      const listed = await this.discover(draft.id);
      if (this.drafts.get(draft.id) !== draft) throw new CustomApiError("cancelled");
      // Only a blank limit is filled, and a line with a blank limit holds no check that counts.
      draft.input.models = withListedLimits(draft.input.models, listed);
      draft.listedLevels = new Map(
        listed.flatMap((entry) =>
          entry.reasoningLevels ? [[entry.id, entry.reasoningLevels]] : [],
        ),
      );
      if (draft.home) draft.home.listed = new Set(listed.map((entry) => entry.id));
      return { view: this.viewStored(draft, false, undefined, draft), listed };
    } catch (error) {
      if (this.drafts.get(draft.id) !== draft) return { failure: failureOf(error, "list") };
      return {
        view: this.viewStored(draft, false, undefined, draft),
        failure: failureOf(error, "list"),
      };
    }
  }

  /**
   * The network the connection is held to, and whether the person's exception
   * for this address goes with it. A same-address edit keeps the saved class
   * and takes the exception as the form now sends it; a fresh read needs the
   * exception only when DNS answered what no class holds.
   */
  private async networkFor(
    input: CustomApiConnectInput,
  ): Promise<{ mode: CustomApiInput["mode"]; exception: boolean }> {
    const asked = input.addressException !== undefined;
    const saved = input.replaceAccountId
      ? this.requireLive(input.replaceAccountId).stored.input
      : undefined;
    if (saved) {
      try {
        if (normalizeCustomApiBase(input.baseUrl, saved.mode).baseUrl === saved.baseUrl)
          return { mode: saved.mode, exception: asked };
      } catch {
        /* A changed address reads its own network. */
      }
    }
    try {
      return {
        mode: (await readCustomApiDestination(input.baseUrl, this.resolve)).mode,
        exception: false,
      };
    } catch (error) {
      // It is sent as the public internet, the class with the strongest warnings.
      if (
        asked &&
        error instanceof CustomApiError &&
        deniedAnswers(input.baseUrl, error).exceptionOffered
      )
        return { mode: "public", exception: true };
      throw error;
    }
  }

  review(baseUrl: string, mode: CustomApiInput["mode"], pem?: string): CustomApiReview {
    const file = pem?.trim() ? reviewCustomApiCertificateChoice(pem) : { certificates: [] };
    try {
      return { destination: normalizeCustomApiBase(baseUrl, mode).baseUrl, ...file };
    } catch (error) {
      if (error instanceof CustomApiError && error.baseSuggestion)
        return { destination: "", ...file, suggestion: error.baseSuggestion };
      throw error;
    }
  }

  /**
   * `homeChecks`, only with `home`, are the first mate's computer's checks
   * of its lines; `connect` reads the server's list after this, which alone
   * lets one stand in here.
   */
  prepare(raw: CustomApiInput, homeChecks?: readonly HomeChecked[]): CustomApiView {
    const input = customApiInputSchema.parse(raw);
    input.baseUrl = normalizeCustomApiBase(input.baseUrl, input.mode).baseUrl;
    if (input.approvedDestination !== input.baseUrl) throw new CustomApiError("destination");
    if (input.baseUrl.startsWith("http:") && !input.unencryptedLocalApproved)
      throw new CustomApiError("destination");
    // An exception is the person's for the one address it was made for, and only for a name.
    if (
      input.addressException !== undefined &&
      (input.addressException !== input.baseUrl || isIP(customApiHostname(input.baseUrl)))
    )
      throw new CustomApiError("destination");
    const original = input.replaceAccountId ? this.requireLive(input.replaceAccountId) : undefined;
    const source = input.sourceDraftId ? this.requireDraft(input.sourceDraftId) : undefined;
    const sameAddress = (previous: CustomApiInput) =>
      previous.baseUrl === input.baseUrl && previous.mode === input.mode;
    const previous = source?.input ?? original?.stored.input;
    const previousKept = (source ?? original?.stored)?.kept;
    // A value carried over stays the one Secrets keeps; a typed one leaves it.
    const kept: CustomKept = {};
    if (input.tokenCommand && (input.key || input.noKey)) throw new CustomApiError("credential");
    // An allowance reader runs under the approval its token command's Save gives.
    if (input.allowanceReader && !input.tokenCommand) throw new CustomApiError("credential");
    if (!input.tokenCommand && !input.noKey && !input.key) {
      if (!previous || !sameAddress(previous)) throw new CustomApiError("credential");
      input.key = previous.key;
      if (previousKept?.key) kept.key = previousKept.key;
    }
    // An empty secret value keeps the one saved under that name, at the same address only.
    input.headers = input.headers.map((header) => {
      if (!header.secret || header.value) return header;
      const name = header.name.toLowerCase();
      const saved =
        previous && sameAddress(previous)
          ? previous.headers.find((one) => one.secret && one.name.toLowerCase() === name)
          : undefined;
      if (!saved) throw new CustomApiError("header");
      const ref = previousKept?.headers?.[name];
      if (ref) kept.headers = { ...kept.headers, [name]: ref };
      return { ...header, value: saved.value };
    });
    // A server that needs no key gets none, wherever it is.
    if (input.tokenCommand) {
      assertCustomTokenCommand(input.tokenCommand);
    } else if (input.noKey) {
      if (input.key !== "") throw new CustomApiError("credential");
    } else assertLiteralBearerKey(input.key);
    assertCustomHeaders(input.headers, !input.noKey);
    if (input.useExistingCertificates) {
      if (!original || !sameAddress(original.stored.input))
        throw new CustomApiError("certificate-policy");
      const saved = original.stored.input.certificates;
      if (!saved || input.certificates?.fingerprints.join() !== saved.fingerprints.join())
        throw new CustomApiError("certificate-policy");
      input.certificates = saved;
    }
    approvedCustomApiCertificates(input.certificates, input.mode);
    if (
      input.allowStorageDefault &&
      (!input.storageApproved || input.protocol !== "openai-responses")
    )
      throw new CustomApiError("incompatible");
    if (new Set(input.models.map((model) => model.id)).size !== input.models.length)
      throw new CustomApiError("incompatible");
    if (input.replaceAccountId) {
      const original = this.requireLive(input.replaceAccountId);
      if (
        original.stored.input.baseUrl !== input.baseUrl ||
        original.stored.input.mode !== input.mode
      ) {
        // Never carry a key/trust/selection to a changed address.
        input.replaceAccountId = undefined;
      }
    }
    const catalog = this.catalog();
    // What this Save builds on: the draft it retries, else the connection it
    // edits, and only at the same address. Its checks are the ones that may
    // still count.
    const basis: Stored | undefined =
      source && sameAddress(source.input)
        ? source.setAside
          ? { ...source, ...source.setAside }
          : source
        : original && input.replaceAccountId
          ? original.stored
          : undefined;
    if (!input.file && !input.home) {
      for (const model of input.models) {
        if (!model.statedReasoning?.discovered) continue;
        // Reasoning a check discovered comes back only as that check found it.
        const saved =
          basis && basis.input.protocol === input.protocol
            ? basis.input.models.find((entry) => entry.id === model.id)
            : undefined;
        if (JSON.stringify(saved?.statedReasoning) !== JSON.stringify(model.statedReasoning))
          delete model.statedReasoning;
      }
    }
    const proofs: Record<string, CustomModelProof> = {};
    for (const model of input.models) {
      const before = basis?.input.models.find((entry) => entry.id === model.id);
      const proof = basis?.proofs[model.id];
      // The fingerprint leaves out a line's reasoning choice and a stated
      // picture setting that still sends one, so a line that changed what it
      // checks drops its proof here; customModelProofMatches decides the rest.
      if (
        basis &&
        before &&
        proof &&
        checkedLine(basis.input.protocol, before) === checkedLine(input.protocol, model)
      )
        proofs[model.id] = proof;
    }
    // A revision stands for one key or one storage consent: it carries over
    // only while that stays as it was, so a check made under an earlier one
    // never counts for a new key, token command, secret value or storage choice.
    const draft: Draft = {
      input,
      ...(kept.key || kept.headers ? { kept } : {}),
      credentialRevision:
        basis && credentialOf(basis.input) === credentialOf(input)
          ? basis.credentialRevision
          : revision(),
      storageRevision:
        basis && basis.input.allowStorageDefault === input.allowStorageDefault
          ? basis.storageRevision
          : revision(),
      proofs,
      capabilities: Object.fromEntries(
        input.models.flatMap((model) => {
          const snapshot = capabilitiesOf(input, model, catalog);
          return snapshot ? [[model.id, snapshot]] : [];
        }),
      ),
      reviewedCertificates: input.certificates
        ? reviewCustomApiCertificates(input.certificates.pem)
        : [],
      id: revision(),
      abort: new AbortController(),
      failures: new Map(),
      checking: new Set(),
      // Only Use, or Approve again of a connection held since the home changed
      // it: an Edit there, or its retry, checks every model as before.
      ...(input.home && homeChecks?.length && (!original || held(original))
        ? {
            home: {
              checks: new Map(homeChecks.map((line) => [line.id, line])),
              refused: new Set([
                ...(source?.failures.keys() ?? []),
                ...(source?.home?.refused ?? []),
              ]),
            },
          }
        : {}),
    };
    // A Save that changes nothing on a connection whose every check counts
    // checks every model again: Save is how a person retries a check.
    if (basis && this.allChecked(draft) && namedLinesOf(basis.input) === namedLinesOf(input)) {
      draft.setAside = {
        credentialRevision: draft.credentialRevision,
        storageRevision: draft.storageRevision,
        proofs: draft.proofs,
      };
      draft.credentialRevision = revision();
      draft.storageRevision = revision();
      draft.proofs = {};
    }
    if (source) this.cancel(source.id);
    input.sourceDraftId = undefined;
    this.drafts.set(draft.id, draft);
    return this.viewStored(draft, false, undefined, draft);
  }

  async check(draftId: string, modelId: string): Promise<CustomApiView> {
    const draft = this.requireDraft(draftId);
    if (draft.checking.has(modelId)) throw new Error("This model's check is already running.");
    draft.checking.add(modelId);
    draft.setAside = undefined;
    draft.failures.delete(modelId);
    try {
      const candidate = this.candidate(draft, modelId);
      const model = draft.input.models.find((entry) => entry.id === modelId);
      // Find on a line whose model has an exact profile is the person's own
      // pick: the form never makes it the default there.
      const findReasoning =
        model?.reasoningChoice === "find" &&
        !candidate.capabilities &&
        !draft.input.file &&
        !draft.input.home;
      const listedLevels = findReasoning ? draft.listedLevels?.get(modelId) : undefined;
      const { discoveredReasoning, ...proof } = await checkCustomApiModel(
        { ...candidate, findReasoning, ...(listedLevels ? { listedLevels } : {}) },
        draft.abort.signal,
      );
      if (this.drafts.get(draftId) !== draft || draft.abort.signal.aborted)
        throw new CustomApiError("cancelled");
      if (model && discoveredReasoning) {
        model.statedReasoning = discoveredReasoning;
        draft.capabilities ??= {};
        draft.capabilities[modelId] = customStatedCapabilities(
          candidate.protocol,
          discoveredReasoning,
        );
      }
      draft.proofs[modelId] = proof;
      if (modelId === homeAnchor(draft)) this.borrowHomeChecks(draft, modelId);
    } catch (error) {
      if (draft.abort.signal.aborted) throw new CustomApiError("cancelled");
      const safe = error instanceof CustomApiError ? error : new CustomApiError("malformed");
      draft.failures.set(modelId, safe);
    } finally {
      draft.checking.delete(modelId);
    }
    return this.viewStored(draft, false, undefined, draft);
  }

  /**
   * Once the first model the first mate's computer checked passed its own
   * check here, with this computer's key, every other model whose check
   * counts there, whose line here is the one checked there and that this
   * computer's list named takes that check, bound to this computer's
   * fingerprint. Any other model is checked here as it would be without, and
   * a model whose own check is in flight keeps the result of that check.
   */
  private borrowHomeChecks(draft: Draft, anchor: string): void {
    const home = draft.home;
    if (!home?.listed) return;
    for (const model of draft.input.models) {
      const checked = home.checks.get(model.id);
      if (
        model.id === anchor ||
        draft.checking.has(model.id) ||
        !checked ||
        !home.listed.has(model.id) ||
        home.refused.has(model.id) ||
        draft.failures.has(model.id) ||
        sentLine(draft.input.protocol, checked) !== sentLine(draft.input.protocol, model) ||
        this.proofMatches(draft, model.id)
      )
        continue;
      try {
        draft.proofs[model.id] = customHomeProof(this.candidate(draft, model.id), checked);
      } catch {
        /* A line whose candidate this computer refuses is checked here. */
      }
    }
  }

  async discover(draftId: string): Promise<CustomListedModel[]> {
    const draft = this.requireDraft(draftId);
    const transport = createCustomApiTransport(this.destination(draft), this.resolve);
    try {
      return await listCustomApiModels(transport, draft.abort.signal);
    } finally {
      transport.close();
    }
  }

  cancel(draftId: string): void {
    const draft = this.drafts.get(draftId);
    if (!draft) return;
    draft.abort.abort();
    draft.input.key = "";
    draft.input.headers = [];
    this.drafts.delete(draftId);
  }

  /** Names the Secrets entry a draft's key, or its header of this name, is kept in. */
  keepIn(draftId: string, header: string | undefined, ref: string): void {
    const draft = this.requireDraft(draftId);
    draft.kept =
      header === undefined
        ? { ...draft.kept, key: ref }
        : { ...draft.kept, headers: { ...draft.kept?.headers, [header.toLowerCase()]: ref } };
  }

  /** A draft of a saved connection with one value given: its key, or its secret header of this name. */
  async draftWith(
    accountId: string,
    /** Its name now, so the settings a save keeps and the record it returns do not hold an earlier one. */
    label: string,
    header: string | undefined,
    value: string,
  ): Promise<CustomApiView> {
    const live = this.requireLive(accountId);
    const drafted = (): CustomApiInput => {
      const { input } = live.stored;
      // Blank values carry over the saved ones, where each is kept with them.
      const headers = input.headers.map((one) => (one.secret ? { ...one, value: "" } : one));
      const replacing = { ...input, label, headers, replaceAccountId: accountId };
      if (header === undefined) return { ...replacing, key: value, noKey: false };
      const at = headers.findIndex((one) => one.name.toLowerCase() === header.toLowerCase());
      const given = { name: headers[at]?.name ?? header, value, secret: true };
      return {
        ...replacing,
        key: "",
        headers: at < 0 ? [...headers, given] : headers.with(at, given),
      };
    };
    await this.unlockCarried(live, drafted());
    const view = this.prepare(drafted());
    if (view.draftId) this.requireDraft(view.draftId).given = true;
    return view;
  }

  /** Checks every model of a draft, as Save does; throws the first failure. */
  async checkAll(draftId: string): Promise<void> {
    const draft = this.requireDraft(draftId);
    if (!draft.input.models.length) throw new CustomApiError("limits");
    let failed: CustomApiError | undefined;
    await runCustomChecks(draft.input.models, {
      atOnce: customChecksAtOnce(draft.input.mode),
      signal: draft.abort.signal,
      check: async (model) => {
        await this.check(draftId, model.id);
        const failure = draft.failures.get(model.id);
        return failure
          ? { result: failure, retry: customCheckRetry(failure), stop: true }
          : { result: undefined };
      },
      finished: (_model, failure: CustomApiError | undefined) => {
        failed ??= failure;
      },
    });
    if (failed) throw failed;
    if (!this.allChecked(draft)) throw new CustomApiError("incompatible");
  }

  draftReplacement(draftId: string): string | undefined {
    return this.requireDraft(draftId).input.replaceAccountId;
  }
  draftLabel(draftId: string): string {
    return this.requireDraft(draftId).input.label;
  }

  /** Vault creates the directory/registry row. No discovery/generation on save. */
  async save(draftId: string, ref: AccountRef, paused: boolean): Promise<void> {
    const draft = this.requireDraft(draftId);
    if (draft.checking.size) throw new Error("Wait for the connection check or cancel it.");
    if (!draft.input.models.length) throw new Error("Add at least one model before saving.");
    if ((!paused || draft.input.replaceAccountId) && !this.allChecked(draft))
      throw new Error("Check every saved model before using this connection.");
    if (paused && draft.input.replaceAccountId)
      throw new Error("A paused candidate cannot replace a working connection.");
    const old = this.live.get(ref.accountId);
    if (old?.active && !draft.given)
      throw new Error(
        "Wait for this connection's requests to finish before applying a replacement.",
      );
    const stored: Stored = {
      input: { ...draft.input, replaceAccountId: undefined },
      ...(draft.kept ? { kept: draft.kept } : {}),
      credentialRevision: draft.credentialRevision,
      storageRevision: draft.storageRevision,
      proofs: { ...draft.proofs },
      capabilities: draft.capabilities,
      reviewedCertificates: draft.reviewedCertificates,
    };
    this.write(ref, stored);
    if (old) {
      // Keep existing runtime closures alive; their next request reads this owner.
      // A request still running, which only a given value saves beside, ends on the one it began with.
      if (!old.active) old.transport?.close();
      old.transport = undefined;
      old.tokenCommandFailed = undefined;
      old.stored.input.key = "";
      old.stored.input.headers = [];
      const left = refsOf(old.stored.kept);
      old.stored = stored;
      old.locked = false;
      old.replacements++;
      const named = refsOf(stored.kept);
      for (const ref of left) if (!named.includes(ref)) this.keptValues?.forget(ref);
      // A replacement may no longer follow what held it; the reapply after every save holds it again if it does.
      old.followed = undefined;
      // Replacement preserves Pause and use choices; Resume is separate.
      if (old.ready) this.registerRuntime(old, old.ready);
    } else
      this.live.set(ref.accountId, {
        stored,
        ref,
        enabled: !paused,
        closed: false,
        waiters: new Set(),
        active: 0,
        locked: false,
        replacements: 0,
      });
    this.cancel(draftId);
  }

  attach(ref: AccountRef, enabled: boolean): void {
    const existing = this.live.get(ref.accountId);
    if (existing) {
      existing.enabled = enabled;
      return;
    }
    try {
      const stored = JSON.parse(readFileSync(join(ref.dir, "custom-auth.json"), "utf8")) as Stored;
      stored.input = customApiInputSchema.parse(stored.input);
      this.live.set(ref.accountId, {
        stored,
        ref,
        enabled,
        closed: false,
        waiters: new Set(),
        active: 0,
        locked: refsOf(stored.kept).length > 0,
        replacements: 0,
      });
    } catch {
      /* An unreadable private store stays unavailable, never invent a key. */
      this.unread = true;
    }
  }

  /** Where the values given from Secrets are read, from the home's start on. */
  keepValuesIn(values: CustomKeptValues): void {
    this.keptValues = values;
  }

  /** Every Secrets entry a saved connection names; undefined while one could not be read. */
  keptRefs(): string[] | undefined {
    if (this.unread) return undefined;
    return [...this.live.values()].flatMap((live) => refsOf(live.stored.kept));
  }

  /** The saved connections that name one of these entries. */
  accountsKeeping(refs: readonly string[]): string[] {
    return [...this.live]
      .filter(([, live]) => refsOf(live.stored.kept).some((ref) => refs.includes(ref)))
      .map(([id]) => id);
  }

  /**
   * These entries hold a new value, which the next request reads. Its models'
   * checks stand: the address, and what each model answers there, are the same.
   */
  valuesReplaced(refs: readonly string[]): void {
    for (const id of this.accountsKeeping(refs)) {
      const live = this.live.get(id);
      if (!live) continue;
      live.locked = true;
      live.replacements++;
      // A turn in flight ends on the value it began with.
      if (!live.active) live.transport?.close();
      live.transport = undefined;
    }
  }

  /**
   * Before a draft of it: reads its kept values only when the draft leaves
   * one blank to carry over, so a value Secrets can no longer open never
   * stops a new one from taking its place.
   */
  private async unlockCarried(
    live: Live,
    draft: Pick<CustomApiInput, "key" | "noKey" | "tokenCommand" | "headers">,
  ): Promise<void> {
    const { kept } = live.stored;
    const key = kept?.key && !draft.key && !draft.noKey && !draft.tokenCommand;
    const header = draft.headers.some(
      ({ name, secret, value }) => secret && !value && kept?.headers?.[name.toLowerCase()],
    );
    if (key || header) await this.unlock(live);
  }

  /** Reads its kept values into memory, once until one is replaced. */
  private async unlock(live: Live): Promise<void> {
    if (!live.locked) return;
    live.unlocking ??= this.readKept(live).finally(() => {
      live.unlocking = undefined;
    });
    await live.unlocking;
  }

  private async readKept(live: Live): Promise<void> {
    while (live.locked) {
      const { kept, input } = live.stored;
      const began = live.replacements;
      const read = async (ref: string) => {
        const value = await this.keptValues?.read(ref, {
          accountId: live.ref.accountId,
          baseUrl: input.baseUrl,
        });
        // Saved again while it was read, which can forget this entry: the loop reads the new one.
        if (!value && live.replacements === began) throw new CustomKeyUnread();
        return value ?? "";
      };
      const key = kept?.key ? await read(kept.key) : undefined;
      const headers = new Map<string, string>();
      for (const [name, ref] of Object.entries(kept?.headers ?? {}))
        headers.set(name, await read(ref));
      if (live.closed) throw new CustomApiError("closed");
      if (live.replacements !== began) continue;
      const now = live.stored.input;
      if (key !== undefined) now.key = key;
      now.headers = now.headers.map((header) => ({
        ...header,
        value: headers.get(header.name.toLowerCase()) ?? header.value,
      }));
      live.locked = false;
    }
  }

  /** What a give reads of a saved connection; undefined once it is gone. */
  keyFacts(accountId: string): CustomKeyFacts | undefined {
    const live = this.live.get(accountId);
    if (!live || live.closed) return undefined;
    const { input, credentialRevision } = live.stored;
    return {
      baseUrl: input.baseUrl,
      mode: input.mode,
      protocol: input.protocol,
      headers: input.headers.map(({ name, secret }) => ({ name, secret })),
      models: input.models.map((model) => model.id),
      hasKey: hasKey(live.stored),
      tokenCommand: Boolean(input.tokenCommand),
      followed: Boolean(input.file ?? input.home),
      held: held(live),
      credentialRevision,
    };
  }

  view(accountId: string, label: string, enabled: boolean): CustomApiView {
    const live = this.requireLive(accountId);
    return { ...this.viewStored(live.stored, enabled, accountId), label };
  }
  /**
   * The credential settings `view` gives a saved connection, from its saved
   * settings alone. A view builds the model catalog, and the home's sign-ins
   * read, which every run of task writes repeats, needs only these
   * (`readerlessOf`, outside issue #2067).
   */
  credentialFacts(
    accountId: string,
    enabled: boolean,
  ): Pick<CustomApiView, "accountId" | "enabled" | "tokenCommand" | "allowanceReader"> {
    const { tokenCommand, allowanceReader } = this.requireLive(accountId).stored.input;
    return {
      accountId,
      enabled,
      ...(tokenCommand ? { tokenCommand } : {}),
      ...(allowanceReader ? { allowanceReader } : {}),
    };
  }
  /** The saved connection's allowance reader, if its Save carried one. */
  allowanceReader(accountId: string): string | undefined {
    return this.live.get(accountId)?.stored.input.allowanceReader;
  }
  /**
   * A turn on a saved connection was refused with a 429 (`rate-limit`): its
   * allowance reader may say whether the hub's allowance is spent
   * (docs/custom-api.md, "An allowance reader"). A model check's refusal is
   * not a turn and calls nothing.
   */
  onLimitRefused(listener: (accountId: string) => void): () => void {
    this.limitListeners.add(listener);
    return () => this.limitListeners.delete(listener);
  }
  /** Whether it serves now: a connection the file holds serves nothing until approved again. */
  checked(accountId: string, modelId?: string): boolean {
    const live = this.live.get(accountId);
    if (!live || live.closed || held(live)) return false;
    return modelId ? this.proofMatches(live.stored, modelId) : this.allChecked(live.stored);
  }
  unchecked(accountId: string): string[] {
    const live = this.live.get(accountId);
    if (!live || live.closed) return [];
    return live.stored.input.models
      .filter((model) => !this.proofMatches(live.stored, model.id))
      .map((model) => model.id);
  }

  /**
   * One fresh check of a saved connection whose saved checks no longer count,
   * such as checks an earlier version made (docs/saved-data-compatibility.md).
   * It sends Check model's requests per unchecked model, to the address,
   * key and settings the person already approved, and changes nothing but the
   * proofs. Models are checked several at once, as Save checks them
   * (`runCustomChecks`); each passing model is saved at once, and the first
   * failure starts no further check and comes back on its model, as a
   * draft's does.
   */
  async recheck(accountId: string, only?: readonly string[]): Promise<CustomApiView> {
    const live = this.requireLive(accountId);
    if (live.rechecking) throw new Error("A connection check is already running.");
    const abort = new AbortController();
    live.rechecking = abort;
    try {
      await this.unlock(live);
    } catch (error) {
      if (live.rechecking === abort) live.rechecking = undefined;
      throw error;
    }
    const stored = live.stored;
    const failures = new Map<string, CustomApiError>();
    // A Disconnect or an applied replacement meanwhile ends this check.
    const superseded = () => live.closed || live.stored !== stored;
    const unchecked = stored.input.models.filter(
      (model) => !this.proofMatches(stored, model.id) && (!only || only.includes(model.id)),
    );
    try {
      await runCustomChecks<
        (typeof unchecked)[number],
        { proof?: CustomModelProof; failure?: CustomApiError }
      >(unchecked, {
        atOnce: customChecksAtOnce(stored.input.mode),
        signal: abort.signal,
        check: async (model) => {
          try {
            const proof = await checkCustomApiModel(this.candidate(stored, model.id), abort.signal);
            if (superseded()) throw new CustomApiError("cancelled");
            return { result: { proof } };
          } catch (error) {
            if (superseded()) throw new CustomApiError(live.closed ? "closed" : "cancelled");
            const failure =
              error instanceof CustomApiError ? error : new CustomApiError("malformed");
            return { result: { failure }, retry: customCheckRetry(failure), stop: true };
          }
        },
        finished: (model, { proof, failure }) => {
          if (superseded()) return;
          if (failure) failures.set(model.id, failure);
          else if (proof) {
            stored.proofs[model.id] = proof;
            this.write(live.ref, stored);
          }
        },
      });
      if (live.ready) this.registerRuntime(live, live.ready);
    } finally {
      if (live.rechecking === abort) live.rechecking = undefined;
    }
    return this.viewStored(stored, live.enabled, accountId, undefined, failures);
  }
  enabled(accountId: string): boolean {
    return this.live.get(accountId)?.enabled === true;
  }

  /** Whether it is on and holds a key for OpenAI's own address, which OpenAI's live voices take. */
  openAiVoices(accountId: string): boolean {
    const live = this.live.get(accountId);
    if (!live || live.closed || !live.enabled || held(live)) return false;
    const { baseUrl, tokenCommand } = live.stored.input;
    return baseUrl === OPENAI_API_URL && hasKey(live.stored) && !tokenCommand;
  }

  /**
   * Why a connection to OpenAI's own host reaches no live voice, or nothing
   * when it reaches them or points at another host.
   */
  openAiVoiceMiss(accountId: string): OpenAiVoiceMiss | undefined {
    const live = this.live.get(accountId);
    if (!live || live.closed || this.openAiVoices(accountId)) return undefined;
    const { baseUrl, tokenCommand } = live.stored.input;
    if (!onOpenAiHost(baseUrl)) return undefined;
    if (baseUrl !== OPENAI_API_URL) return "custom-address";
    if (tokenCommand) return "key-command";
    if (!hasKey(live.stored)) return "no-key";
    return live.enabled ? undefined : "paused";
  }

  /** Opens a live voice connection with this connection's own key, which never leaves this owner. */
  async openAiVoiceSocket(accountId: string, voice: OpenAiVoice): Promise<WebSocket> {
    const live = this.requireLive(accountId);
    if (!this.openAiVoices(accountId)) throw new CustomApiError("closed");
    live.active++;
    let socket: WebSocket;
    try {
      await this.unlock(live);
      const { key, headers } = live.stored.input;
      socket = await openOpenAiVoiceSocket({
        voice,
        key,
        headers,
        resolve: this.resolve,
        standIn: this.openAiVoiceUrl,
      });
    } catch (error) {
      live.active--;
      throw error;
    }
    live.voices ??= new Set();
    live.voices.add(socket);
    socket.once("close", () => {
      live.active--;
      live.voices?.delete(socket);
    });
    // Disconnected while the address was looked up: nothing may be sent on it.
    if (live.closed) socket.terminate();
    return socket;
  }

  /**
   * What it was approved from, if anything: the connection file's key for
   * it, or the first mate's computer's account id for its own connection.
   */
  source(accountId: string): { kind: "file" | "home"; name: string } | undefined {
    const live = this.live.get(accountId);
    if (!live || live.closed) return undefined;
    const { file, home } = live.stored.input;
    return file ? { kind: "file", name: file } : home ? { kind: "home", name: home } : undefined;
  }

  /** No connection file is chosen now: what the last one held serves again. */
  releaseFile(accountId: string): void {
    const live = this.live.get(accountId);
    if (!live || !held(live)) {
      if (live) live.followed = undefined;
      return;
    }
    live.followed = undefined;
    if (live.enabled) for (const wake of [...live.waiters]) wake();
  }

  /**
   * The newest reading of this connection from what it follows (`source`):
   * absent when it left the connection file, or the first mate's computer
   * no longer has it. A changed address, protocol or header holds it until it
   * is approved again here, and never inherits a key. Otherwise the file's
   * names, prices, limits, pictures, reasoning, cache and compaction apply
   * at once, against the address already approved; `recheck` names each
   * model this reading cost its check or added, which `recheck` then checks.
   * `applied` says the definition is the one in use, so its name is too.
   * A model whose reasoning profile this computer's catalog lacks keeps
   * what it had.
   */
  applyDefinition(
    accountId: string,
    definition: CustomHomeConnection | undefined,
  ): { applied: boolean; recheck: string[] } {
    const live = this.live.get(accountId);
    if (!live || live.closed || !this.source(accountId)) return { applied: false, recheck: [] };
    const input = live.stored.input;
    if (!definition || approvalOf(input) !== fileApprovalOf(definition, input.mode)) {
      live.followed = definition ? "changed" : "missing";
      return { applied: false, recheck: [] };
    }
    const checkedBefore = new Set(
      input.models.filter((model) => this.proofMatches(live.stored, model.id)).map((m) => m.id),
    );
    const listedBefore = new Set(input.models.map((model) => model.id));
    const catalog = this.catalog();
    const capabilities: Record<string, CustomCapabilities> = {};
    const models: CustomApiInput["models"] = [];
    // What the home's own check says counted only on Use or Approve again;
    // a later change is checked here.
    for (const { homeCheck: _, ...stated } of definition.models) {
      const saved = input.models.find((model) => model.id === stated.id);
      // A limit the file leaves out keeps the one the server's list gave on approval.
      const model = {
        ...stated,
        context: stated.context || saved?.context || 0,
        output: stated.output || saved?.output || 0,
      };
      const sameReasoning =
        saved &&
        saved.reasoningProfile === model.reasoningProfile &&
        JSON.stringify(saved.statedReasoning) === JSON.stringify(model.statedReasoning);
      try {
        const snapshot = sameReasoning
          ? live.stored.capabilities?.[model.id]
          : capabilitiesOf(input, model, catalog);
        const retention = model.cacheRetention ?? customDefaultCacheRetention(input.protocol);
        if (!customCacheRetentions(input.protocol, snapshot).includes(retention))
          throw new CustomApiError("incompatible");
        if (snapshot) capabilities[model.id] = snapshot;
        models.push(model);
      } catch {
        if (!saved) continue;
        const kept = live.stored.capabilities?.[saved.id];
        if (kept) capabilities[saved.id] = kept;
        models.push(saved);
      }
    }
    const next: Stored = {
      ...live.stored,
      input: {
        ...input,
        label: definition.label,
        compaction: definition.compaction,
        models,
      },
      capabilities,
    };
    if (!definition.compaction) delete next.input.compaction;
    const wasHeld = held(live);
    live.followed = "current";
    if (
      JSON.stringify([next.input, next.capabilities]) !==
      JSON.stringify([input, live.stored.capabilities ?? {}])
    ) {
      this.write(live.ref, next);
      // A new stored record ends a recheck of the old one (`superseded`).
      live.stored = next;
      if (live.ready) this.registerRuntime(live, live.ready);
    }
    if (wasHeld && live.enabled) for (const wake of [...live.waiters]) wake();
    // Only a model this reading cost its check, or one it added, is checked
    // again: a model left unchecked before, such as on a connection saved
    // paused, waits for the person's own check.
    const recheck = live.stored.input.models
      .filter(
        (model) =>
          (checkedBefore.has(model.id) || !listedBefore.has(model.id)) &&
          !this.proofMatches(live.stored, model.id),
      )
      .map((model) => model.id);
    return { applied: true, recheck };
  }

  setEnabled(accountId: string, enabled: boolean): void {
    const live = this.requireLive(accountId);
    if (enabled && !this.allChecked(live.stored))
      throw new Error("Check the saved models before resuming.");
    live.enabled = enabled;
    if (enabled) for (const wake of [...live.waiters]) wake();
  }

  /** Block now; active requests and paused waits stop before any deletion. */
  close(accountId: string): void {
    const live = this.live.get(accountId);
    if (!live) return;
    live.closed = true;
    setCustomCompaction(live.ref.providerId, []);
    setCustomCacheRetention(live.ref.providerId, []);
    setCustomReportedProvider(live.ref.providerId, []);
    live.rechecking?.abort();
    live.transport?.close();
    for (const socket of live.voices ?? []) socket.terminate();
    live.stored.input.key = "";
    live.stored.input.headers = [];
    for (const wake of [...live.waiters]) wake();
    for (const draft of this.drafts.values())
      if (draft.input.replaceAccountId === accountId) this.cancel(draft.id);
  }
  async forget(accountId: string): Promise<void> {
    this.close(accountId);
    const live = this.live.get(accountId);
    await live?.runtime?.catch(() => undefined);
    this.live.delete(accountId);
    for (const ref of refsOf(live?.stored.kept)) this.keptValues?.forget(ref);
  }

  async runtime(ref: AccountRef): Promise<ModelRuntime> {
    const live = this.requireLive(ref.accountId);
    live.runtime ??= Promise.all([
      createModelRuntime({
        authPath: join(ref.dir, "runtime-auth.json"),
        modelsPath: join(ref.dir, "runtime-models.json"),
        connectionProvider: ref.providerId,
      }),
      // Its names and prices read the live catalog its protocol keeps fresh.
      this.catalogSource.want([live.stored.input.protocol]),
    ]).then(([runtime]) => {
      if (live.closed || this.live.get(ref.accountId) !== live) throw new CustomApiError("closed");
      this.registerRuntime(live, runtime);
      live.ready = runtime;
      return runtime;
    });
    return live.runtime;
  }
  settledRuntime(accountId: string): ModelRuntime | undefined {
    return this.live.get(accountId)?.ready;
  }

  private registerRuntime(live: Live, runtime: ModelRuntime): void {
    const input = live.stored.input;
    const catalog = this.catalog();
    // Pi sees only availability. It never resolves this connection's key or
    // any ambient account. The guarded stream below owns actual authentication.
    runtime.getAuth = async (requested) => {
      const provider = typeof requested === "string" ? requested : requested.provider;
      if (provider !== live.ref.providerId || live.closed) throw new CustomApiError("closed");
      return {
        auth: { apiKey: "firstmate-custom-availability-only" },
        source: "connection availability",
      };
    };
    setCustomCompaction(
      live.ref.providerId,
      input.models.map((model) => [model.id, { ...input.compaction, ...model.compaction }]),
    );
    setCustomCacheRetention(
      live.ref.providerId,
      input.models.map((model) => [
        model.id,
        model.cacheRetention ?? customDefaultCacheRetention(input.protocol),
      ]),
    );
    setCustomReportedProvider(
      live.ref.providerId,
      input.models.map((model) => [
        model.id,
        reportedProviderName(input.protocol, model.providerName),
      ]),
    );
    runtime.registerProvider(live.ref.providerId, {
      api: input.protocol,
      baseUrl: input.baseUrl,
      apiKey: "firstmate-custom-availability-only",
      streamSimple: customApiStream(
        async (modelId, signal) => {
          live.active++;
          try {
            await this.admit(live, signal);
            await this.unlock(live);
            if (!this.proofMatches(live.stored, modelId)) throw new CustomApiError("incompatible");
            const candidate = this.candidate(live.stored, modelId);
            live.transport ??= createCustomApiTransport({
              ...candidate,
              generation: "turn",
              onTokenState: (failed) => {
                live.tokenCommandFailed = failed;
              },
            });
            let released = false;
            return {
              transport: live.transport,
              release: () => {
                if (!released) {
                  released = true;
                  live.active--;
                }
              },
              generation: {
                protocol: candidate.protocol,
                model: modelId,
                limits: candidate.limits,
                storage: candidate.storage,
                readsPictures: live.stored.proofs[modelId]?.readsPictures === true,
                capabilities: candidate.capabilities,
                requestFields: candidate.requestFields,
                cacheRetention: candidate.cacheRetention,
              },
            };
          } catch (error) {
            live.active--;
            throw error;
          }
        },
        (error) => {
          if (error.category !== "rate-limit") return;
          for (const listener of this.limitListeners) listener(live.ref.accountId);
        },
      ),
      models: input.models
        .filter((model) => this.proofMatches(live.stored, model.id))
        .map((model) => {
          // Exact ids only, in catalog order if several providers list the id.
          // Borrow descriptive/pricing metadata, never another provider's
          // credentials, wire settings or unchecked capability claims. What
          // the person stated wins over the catalog.
          const known = catalog.find((entry) => entry.id === model.id);
          return customPiModel({
            protocol: input.protocol,
            provider: live.ref.providerId,
            model: model.id,
            name: model.name ?? known?.name,
            limits: { context: model.context, output: model.output },
            readsPictures: live.stored.proofs[model.id]?.readsPictures,
            capabilities: live.stored.capabilities?.[model.id],
            requestFields: model.requestFields,
            cost: customModelCost(model.cost, known?.cost),
          });
        }),
    });
  }

  private async admit(live: Live, signal?: AbortSignal): Promise<void> {
    if (live.closed) throw new CustomApiError("closed");
    if (signal?.aborted) throw new CustomApiError("cancelled");
    if (live.enabled && !held(live)) return;
    await new Promise<void>((resolve, reject) => {
      const wake = () => {
        live.waiters.delete(wake);
        signal?.removeEventListener("abort", wake);
        if (live.closed) reject(new CustomApiError("closed"));
        else if (signal?.aborted) reject(new CustomApiError("cancelled"));
        else resolve();
      };
      live.waiters.add(wake);
      signal?.addEventListener("abort", wake, { once: true });
    });
    if (!live.enabled || held(live)) throw new CustomApiError("closed");
  }

  private destination(stored: Stored): CustomApiTransportOptions {
    const input = stored.input;
    return {
      ...(input.protocol === "anthropic-messages" ? { anthropic: true } : {}),
      baseUrl: input.baseUrl,
      mode: input.mode,
      ...(input.addressException ? { exception: true } : {}),
      credential: input.tokenCommand
        ? { kind: "command", settings: input.tokenCommand }
        : input.noKey
          ? { kind: "local-no-key" }
          : { kind: "bearer", key: input.key },
      ...(input.headers.length ? { headers: input.headers } : {}),
      ...(input.certificates ? { certificates: input.certificates } : {}),
    };
  }
  private candidate(stored: Stored, modelId: string): CustomConnectionCandidate {
    const input = stored.input;
    const model = input.models.find((entry) => entry.id === modelId);
    if (!model) throw new CustomApiError("limits");
    return {
      ...this.destination(stored),
      protocol: input.protocol,
      credentialRevision: stored.credentialRevision,
      model: modelId,
      limits: { context: model.context, output: model.output },
      capabilities: stored.capabilities?.[modelId],
      ...(model.requestFields ? { requestFields: model.requestFields } : {}),
      cacheRetention: model.cacheRetention ?? customDefaultCacheRetention(input.protocol),
      ...(model.input && !model.input.includes("image") ? { textOnly: true } : {}),
      storage: input.allowStorageDefault
        ? { kind: "server-default", consentRevision: stored.storageRevision }
        : { kind: "no-store" },
    };
  }
  private proofMatches(stored: Stored, modelId: string): boolean {
    try {
      return customModelProofMatches(this.candidate(stored, modelId), stored.proofs[modelId]);
    } catch {
      return false;
    }
  }
  private allChecked(stored: Stored): boolean {
    return stored.input.models.every((model) => this.proofMatches(stored, model.id));
  }
  private viewStored(
    stored: Stored,
    enabled: boolean,
    accountId?: string,
    draft?: Draft,
    failures = draft?.failures,
  ): CustomApiView {
    const input = stored.input;
    const followedState = () =>
      (accountId ? this.live.get(accountId)?.followed : undefined) ?? "current";
    const catalog = this.catalog();
    const unpriced = (model: CustomApiInput["models"][number]) => {
      const cost = customModelCost(
        model.cost,
        catalog.find((entry) => entry.id === model.id)?.cost,
      );
      return !Number.isFinite(cost?.input) || !Number.isFinite(cost?.output);
    };
    return {
      ...(draft ? { draftId: draft.id } : {}),
      ...(accountId ? { accountId } : {}),
      label: input.label,
      baseUrl: input.baseUrl,
      mode: input.mode,
      protocol: input.protocol,
      keyPresent: !input.noKey && hasKey(stored),
      ...(input.tokenCommand ? { tokenCommand: input.tokenCommand } : {}),
      ...(input.allowanceReader ? { allowanceReader: input.allowanceReader } : {}),
      ...(accountId && this.live.get(accountId)?.tokenCommandFailed
        ? { tokenCommandFailed: true }
        : {}),
      noKey: input.noKey,
      headers: input.headers.map((header) =>
        header.secret
          ? { name: header.name, secret: true }
          : { name: header.name, secret: false, value: header.value },
      ),
      enabled,
      allowStorageDefault: input.allowStorageDefault,
      ...(input.addressException ? { addressException: true } : {}),
      ...(input.compaction ? { compaction: input.compaction } : {}),
      ...(input.file ? { file: { name: input.file, state: followedState() } } : {}),
      ...(input.home ? { home: { name: input.home, state: followedState() } } : {}),
      // Saved identity can still be read after expiry; admission/proof validation
      // continues to parse the actual PEM and refuses invalid trust.
      certificates: stored.reviewedCertificates ?? [],
      models: input.models.map((model) => {
        const checked = this.proofMatches(stored, model.id);
        const failure = failures?.get(model.id);
        return {
          ...model,
          checked,
          readsPictures: checked && stored.proofs[model.id]?.readsPictures === true,
          reasonsOnItsOwn: checked && stored.proofs[model.id]?.reasonsOnItsOwn === true,
          ...(checked && stored.proofs[model.id]?.checkedOn === "home"
            ? { checkedOnHome: true }
            : {}),
          ...(unpriced(model) ? { unpriced: true } : {}),
          state: draft?.checking.has(model.id)
            ? "checking"
            : failure
              ? failure.category === "key-rejected"
                ? "key-rejected"
                : ["network", "timeout", "stalled", "certificate"].includes(failure.category)
                  ? "unreachable"
                  : "incompatible"
              : checked
                ? "checked"
                : "untested",
          ...(failure ? { failure: failure.message, category: failure.category } : {}),
          ...(failure?.status !== undefined ? { status: failure.status } : {}),
          ...(failure?.reason ? { reason: failure.reason } : {}),
          ...(failure?.retryAfterMs !== undefined ? { retryAfterMs: failure.retryAfterMs } : {}),
          ...(failure?.settingsRefused ? { settingsRefused: true as const } : {}),
          ...(failure?.cacheRefused ? { cacheRefused: true as const } : {}),
          ...(failure?.timedOutAt ? { timedOutAt: { ...failure.timedOutAt } } : {}),
        };
      }),
    };
  }
  private requireDraft(id: string): Draft {
    const draft = this.drafts.get(id);
    if (!draft) throw new CustomApiError("cancelled");
    return draft;
  }
  private requireLive(id: string): Live {
    const live = this.live.get(id);
    if (!live || live.closed) throw new CustomApiError("closed");
    return live;
  }
  private write(ref: AccountRef, stored: Stored): void {
    const target = join(ref.dir, "custom-auth.json");
    const temporary = join(ref.dir, `.${revision()}.pending`);
    const { kept, input } = stored;
    const saved: Stored = kept
      ? {
          ...stored,
          input: {
            ...input,
            key: kept.key ? "" : input.key,
            headers: input.headers.map((header) =>
              kept.headers?.[header.name.toLowerCase()] ? { ...header, value: "" } : header,
            ),
          },
        }
      : stored;
    try {
      writeFileSync(temporary, JSON.stringify(saved), { mode: 0o600 });
      chmodSync(temporary, 0o600);
      renameSync(temporary, target);
    } finally {
      rmSync(temporary, { force: true });
    }
  }
}
/**
 * The credential a check was sent with: the key, the no-key choice, the token
 * command and every secret header's value. A visible header is part of the
 * fingerprint itself.
 */
function credentialOf(input: CustomApiInput): string {
  return JSON.stringify([
    input.key,
    input.noKey,
    input.tokenCommand ?? null,
    input.headers
      .filter((header) => header.secret)
      .map((header) => [header.name.toLowerCase(), header.value])
      .sort(([a = ""], [b = ""]) => a.localeCompare(b)),
  ]);
}
/** What a model line sends in its check: its sizes, reasoning, cache and pictures. */
function checkedLine(
  protocol: CustomApiInput["protocol"],
  model: CustomApiInput["models"][number],
): string {
  return JSON.stringify([
    model.id,
    model.context,
    model.output,
    model.reasoningProfile ?? null,
    model.reasoningChoice === "own" ? "own" : null,
    model.cacheRetention ?? customDefaultCacheRetention(protocol),
    model.input ?? null,
    model.statedReasoning ?? null,
    ...(model.requestFields ? [model.requestFields] : []),
  ]);
}
/**
 * What a line from the first mate's computer's connection sends in its check
 * on a computer that runs work: its line as `checkedLine` reads it, but for
 * the reasoning choice, since a connection from the home never looks for
 * reasoning there, whatever choice the home saved.
 */
function sentLine(
  protocol: CustomApiInput["protocol"],
  model: CustomApiInput["models"][number],
): string {
  return checkedLine(protocol, { ...model, reasoningChoice: undefined });
}
/** The first model of a draft from the home's connection whose check counts there. */
function homeAnchor(draft: Draft): string | undefined {
  const home = draft.home;
  if (!home || !draft.input.home) return undefined;
  return draft.input.models.find((model) => home.checks.has(model.id))?.id;
}
/**
 * The connection's name, compaction, allowance reader and every model line
 * with its name, prices and provider name: a Save that changes one of them
 * saves it, and checks again only what its credential or line changed.
 */
function namedLinesOf(input: CustomApiInput): string {
  return JSON.stringify([
    input.label,
    input.compaction ?? null,
    input.allowanceReader ?? null,
    input.models.map((model) => [
      checkedLine(input.protocol, model),
      model.name ?? null,
      model.cost ?? null,
      model.compaction ?? null,
      model.providerName ?? null,
    ]),
  ]);
}
/** A capability snapshot for a model line: its catalog profile's for the connection's address, the file's stated reasoning, or none. */
function capabilitiesOf(
  { protocol, baseUrl }: Pick<CustomApiInput, "protocol" | "baseUrl">,
  model: CustomApiInput["models"][number],
  catalog: ReturnType<typeof customCatalog>,
): CustomCapabilities | undefined {
  const retention = model.cacheRetention ?? customDefaultCacheRetention(protocol);
  const snapshot = model.reasoningProfile
    ? customCapabilities(protocol, model.reasoningProfile, catalog, baseUrl)
    : model.statedReasoning
      ? customStatedCapabilities(protocol, model.statedReasoning)
      : undefined;
  if (!customCacheRetentions(protocol, snapshot).includes(retention))
    throw new CustomApiError("incompatible");
  return snapshot;
}
/**
 * Why a connection to OpenAI's host reaches no live voice (`LiveVoiceLock`),
 * nearest first: one only turned off is one switch from the voices.
 */
export const OPENAI_VOICE_MISSES = ["paused", "no-key", "key-command", "custom-address"] as const;
export type OpenAiVoiceMiss = (typeof OPENAI_VOICE_MISSES)[number];

/** Whether an address is on OpenAI's own API host, whatever its path. */
function onOpenAiHost(baseUrl: string): boolean {
  try {
    return new URL(baseUrl).host === new URL(OPENAI_API_URL).host;
  } catch {
    return false;
  }
}

/** Secrets could not give a connection its kept value; the turn or check that needed it says so. */
class CustomKeyUnread extends CustomApiError {
  constructor() {
    super("credential");
    this.message = integrationsMcpKeyUnreadable();
  }
}
function refsOf(kept: CustomKept | undefined): string[] {
  return [...(kept?.key ? [kept.key] : []), ...Object.values(kept?.headers ?? {})];
}
function hasKey({ input, kept }: Pick<Stored, "input" | "kept">): boolean {
  return Boolean(input.key || kept?.key);
}
function held(live: Live): boolean {
  return live.followed === "changed" || live.followed === "missing";
}
/**
 * What a computer approves for a connection: its address, protocol and
 * headers, a secret one by name alone, since its value is typed here.
 */
function approvalOf(input: Pick<CustomApiInput, "baseUrl" | "protocol" | "headers">): string {
  return JSON.stringify([
    input.baseUrl,
    input.protocol,
    input.headers
      .map((header) => [
        header.name.toLowerCase(),
        header.secret,
        header.secret ? "" : header.value,
      ])
      .sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
  ]);
}
function fileApprovalOf(definition: CustomFileDefinition, mode: CustomApiInput["mode"]): string {
  try {
    return approvalOf({
      baseUrl: normalizeCustomApiBase(definition.baseUrl, mode).baseUrl,
      protocol: definition.protocol,
      headers: definition.headers.map((header) => ({ ...header, value: header.value ?? "" })),
    });
  } catch {
    return "";
  }
}
function revision(): string {
  return randomBytes(16).toString("hex");
}
/**
 * What DNS answered for a refused name, each with its kind of network, and
 * whether the person may make an exception for them. A literal address was
 * never answered by DNS, so it gets neither.
 */
function deniedAnswers(
  baseUrl: string,
  error: CustomApiError,
): Pick<CustomApiAddress, "answers" | "exceptionOffered"> {
  if (error.category !== "destination" || !error.addresses?.length) return {};
  try {
    if (isIP(customApiHostname(baseUrl))) return {};
  } catch {
    return {};
  }
  return {
    answers: error.addresses.map((address) => ({ address, kind: customApiAnswerKind(address) })),
    exceptionOffered: customApiExceptionAllows(error.addresses),
  };
}
function failureOf(error: unknown, stage: CustomApiFailure["stage"]): CustomApiFailure {
  if (!(error instanceof CustomApiError)) return { category: "malformed", stage };
  return {
    category: error.category,
    stage,
    ...(error.baseSuggestion ? { suggestion: error.baseSuggestion } : {}),
  };
}
