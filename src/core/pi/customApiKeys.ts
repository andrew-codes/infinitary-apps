import { randomUUID } from "node:crypto";
import {
  CUSTOM_PROTOCOL_NAMES,
  type CustomApiInput,
  customProtocolSchema,
} from "@shared/customApi";
import { formatNumber } from "@shared/i18n/format";
import * as m from "@shared/i18n/messages.generated";
import type { SecretConsumer } from "@shared/secrets";
import type { IntegrationKeys } from "../integrations/secrets";
import type { SecretBroker } from "../secrets/brokers";
import { canonical, sha256 } from "../secrets/custody";
import type { KeyPlace, KeyPlaceRefused, KeyPlaceTarget } from "../secrets/keyPlaces";
import type { AccountRecord } from "./accountRecord";
import type { CustomApiAccountOwner } from "./customApiAccounts";
import { assertCustomHeaders } from "./customApiPolicy";

/** The broker a kept custom API value is read through (docs/secrets.md, "App sign-ins"). */
export const CUSTOM_API_BROKER = "custom-api";
const CUSTOM_API_CONSUMER = "custom-api" satisfies SecretConsumer;

export type CustomApiSecrets = Pick<
  IntegrationKeys,
  "forgetHidden" | "registerBroker" | "registerPlace" | "use"
>;

type CustomApiKeysDeps = {
  keys: CustomApiSecrets;
  custom: CustomApiAccountOwner;
  /** The saved connections, as Settings names them. */
  accounts: () => readonly Pick<AccountRecord, "id" | "label">[];
  /** The saved connections could not be read, so none may be called unnamed. */
  unread: () => boolean;
  /** Settings' own save of a checked draft, with all that follows one. */
  save: (draftId: string) => Promise<unknown>;
};

type Reading = { ref: string; label: string; baseUrl: string };

/**
 * A custom API connection's values given from Secrets (docs/custom-api.md,
 * "A key from Secrets"): each a hidden entry of the `custom-api` consumer
 * its private file names, read into the owner's memory when the connection
 * is first used and sent to its own address alone. A typed key stays in
 * that file, as before.
 */
export function startCustomApiKeys(deps: CustomApiKeysDeps): void {
  const { keys, custom } = deps;
  const reading = new Map<string, Reading>();
  keys.registerBroker(broker(deps, reading));
  keys.registerPlace?.(place(deps));
  custom.keepValuesIn({
    async read(ref, { accountId, baseUrl }) {
      const call = randomUUID();
      const label =
        deps.accounts().find((account) => account.id === accountId)?.label ?? new URL(baseUrl).host;
      reading.set(call, { ref, label, baseUrl });
      try {
        const used = await keys.use({
          id: call,
          reason: m.settingsCustomApiUseReason({ name: label }),
          broker: CUSTOM_API_BROKER,
          input: { call },
        });
        const result = used.state === "completed" ? (used.result as { value?: unknown }) : {};
        return typeof result?.value === "string" ? result.value : undefined;
      } finally {
        reading.delete(call);
      }
    },
    // One refused now is left unnamed: Secrets forgets it when it next opens.
    forget: (ref) => void keys.forgetHidden(ref).catch(() => false),
  });
}

function broker(deps: CustomApiKeysDeps, reading: Map<string, Reading>): SecretBroker {
  return {
    id: CUSTOM_API_BROKER,
    signIn: true,
    keeps: {
      consumer: CUSTOM_API_CONSUMER,
      named: () => (deps.unread() ? undefined : deps.custom.keptRefs()),
    },
    async prepare(input) {
      const asked = input && typeof input === "object" && !Array.isArray(input) ? input : undefined;
      const call = asked?.call;
      const one = typeof call === "string" ? reading.get(call) : undefined;
      if (!one) return undefined;
      return {
        facts: {
          broker: CUSTOM_API_BROKER,
          label: one.label,
          destination: new URL(one.baseUrl).origin,
          operation: m.settingsCustomApiUseOperation({ name: one.label }),
          inputDigest: sha256(canonical({ destination: one.baseUrl })),
          read: false,
          result: m.settingsCustomApiUseResult(),
          secrets: { value: one.ref },
        },
        async run({ value }) {
          // i18n-exempt: never shown; a failed run ends the use, and the turn says its key was not read
          if (!value) throw new Error("Credential unavailable.");
          return { value: value.toString("utf8") };
        },
      };
    },
  };
}

/** The limits a give states for its new connection's models; one left out is 0, which the server's own list fills. */
function statedLimits({
  context = "0",
  output = "0",
}: Record<string, string>):
  | Pick<CustomApiInput["models"][number], "context" | "output">
  | undefined {
  const whole = (text: string) => (/^\d{1,9}$/.test(text.trim()) ? Number(text) : undefined);
  const limits = { context: whole(context), output: whole(output) };
  return limits.context === undefined || limits.output === undefined
    ? undefined
    : { context: limits.context, output: limits.output };
}

/**
 * A kept secret given as a custom API's key or a secret header (docs/secrets.md,
 * "The other places a key goes"): checked with every model of the
 * connection, as Save checks a typed one, and saved only when each passes.
 */
function place(deps: CustomApiKeysDeps): KeyPlace {
  const { custom } = deps;
  const label = (id: string) => deps.accounts().find((account) => account.id === id)?.label;

  const check = async (
    draftId: string | undefined,
    header: string | undefined,
    keep: () => Promise<string>,
  ) => {
    // i18n-exempt: never shown; a give that throws says only that the connection did not take the key
    if (!draftId) throw new Error("The connection did not take the key.");
    try {
      await custom.checkAll(draftId);
      custom.keepIn(draftId, header, await keep());
      await deps.save(draftId);
    } catch (error) {
      custom.cancel(draftId);
      throw error;
    }
  };

  const saved = (id: string, name: string, field?: string): KeyPlaceTarget | KeyPlaceRefused => {
    const facts = custom.keyFacts(id);
    // i18n-exempt: served to the asking agent, which reads English
    if (!facts) return { refused: "that connection cannot be read now" };
    if (facts.tokenCommand)
      // i18n-exempt: served to the asking agent, which reads English
      return { refused: "that connection's key comes from a command" };
    // i18n-exempt: served to the asking agent, which reads English
    if (facts.held) return { refused: "that connection waits to be approved again in Settings" };
    const header = field && facts.headers.find((one) => sameName(one.name, field));
    // i18n-exempt: served to the asking agent, which reads English
    if (header && !header.secret) return { refused: `its header ${field} is not a secret one` };
    if (field && !header && facts.followed)
      // i18n-exempt: served to the asking agent, which reads English
      return { refused: "its headers come from where it was approved, so none can be added" };
    if (field && !headerFits(field, facts.hasKey))
      // i18n-exempt: served to the asking agent, which reads English
      return { refused: `${field} cannot be a header of its own there` };
    const headerName = header ? header.name : field;
    return {
      name,
      field: headerName ?? m.accountsCustomApiKeyLabel(),
      sentTo: [new URL(facts.baseUrl).origin],
      adds: false,
      replaces: field ? Boolean(header) : facts.hasKey,
      details: [
        { name: m.accountsCustomApiAddressLabel(), value: facts.baseUrl },
        { name: m.accountsCustomApiModelsTitle(), value: facts.models.join(", ") },
      ],
      at: () => ({ id, name: label(id) ?? null, facts: { ...custom.keyFacts(id) } }),
      async give({ value, keep }) {
        const draft = await custom.draftWith(id, name, headerName, value.toString("utf8"));
        await check(draft.draftId, headerName, () =>
          keep(m.settingsCustomApiKeptLabel({ name }), CUSTOM_API_CONSUMER),
        );
      },
    };
  };

  const added = async (
    settings: Record<string, string>,
    field?: string,
  ): Promise<KeyPlaceTarget | KeyPlaceRefused> => {
    const protocol = customProtocolSchema.safeParse(settings.protocol);
    const models = [
      ...new Set(
        (settings.models ?? "")
          .split(",")
          .map((id) => id.trim())
          .filter(Boolean),
      ),
    ];
    if (!settings.address || !protocol.success || models.length === 0)
      return {
        // i18n-exempt: served to the asking agent, which reads English
        refused: "a new connection needs its address, protocol and models in with",
      };
    const limits = statedLimits(settings);
    // i18n-exempt: served to the asking agent, which reads English
    if (!limits) return { refused: "context and output are whole numbers of tokens" };
    // i18n-exempt: served to the asking agent, which reads English
    if (field && !headerFits(field, false)) return { refused: `${field} cannot be a header there` };
    const { destination, network } = await custom.address(settings.address);
    if (!destination || !network)
      // i18n-exempt: served to the asking agent, which reads English
      return { refused: "that address is not an API base address it can reach" };
    // Plain HTTP beyond this computer is the person's own approval, in Settings.
    if (!destination.startsWith("https:") && network !== "local")
      // i18n-exempt: served to the asking agent, which reads English
      return { refused: "a key goes only to an https address, or one on this computer" };
    const name = settings.label ?? new URL(destination).hostname;
    if (deps.accounts().some((account) => sameName(account.label, name)))
      // i18n-exempt: served to the asking agent, which reads English
      return { refused: `a connection named ${name} is saved already; give it as name instead` };
    return {
      name,
      field: field ?? m.accountsCustomApiKeyLabel(),
      sentTo: [new URL(destination).origin],
      adds: true,
      replaces: false,
      details: [
        { name: m.accountsCustomApiAddressLabel(), value: destination },
        { name: m.accountsCustomApiProtocol(), value: CUSTOM_PROTOCOL_NAMES[protocol.data] },
        { name: m.accountsCustomApiModelsTitle(), value: models.join(", ") },
        ...(limits.context
          ? [{ name: m.accountsCustomApiContext(), value: formatNumber(limits.context) }]
          : []),
        ...(limits.output
          ? [{ name: m.accountsCustomApiOutput(), value: formatNumber(limits.output) }]
          : []),
      ],
      at: () => ({
        destination,
        taken: deps.accounts().some((account) => sameName(account.label, name)),
      }),
      async give({ value, keep }) {
        const secret = value.toString("utf8");
        const { view } = await custom.connect({
          label: name,
          baseUrl: destination,
          approvedDestination: destination,
          protocol: protocol.data,
          key: field ? "" : secret,
          noKey: Boolean(field),
          headers: field ? [{ name: field, value: secret, secret: true }] : [],
          unencryptedLocalApproved: destination.startsWith("http:"),
          allowStorageDefault: false,
          storageApproved: false,
          models: models.map((id) => ({ id, ...limits })),
        });
        // The name may point elsewhere now than when the card was drawn.
        if (view && view.mode !== network) {
          if (view.draftId) custom.cancel(view.draftId);
          // i18n-exempt: never shown; a give that throws says only that the connection did not take the key
          throw new Error("The address points to another network now.");
        }
        await check(view?.draftId, field, () =>
          keep(m.settingsCustomApiKeptLabel({ name }), CUSTOM_API_CONSUMER),
        );
      },
    };
  };

  return {
    id: CUSTOM_API_BROKER,
    // i18n-exempt: served to the asking agent, which reads English
    takes: `name, a saved custom API connection, or for a new one with: address, protocol (${customProtocolSchema.options.join(", ")}), models (its server's model ids, separated by commas), label, and context and output, those models' token limits, when its server's model list does not state them; field, a secret header's name when the key is not its API key`,
    reads: ["name", "field"],
    settings: ["address", "protocol", "models", "label", "context", "output"],
    find({ name, field, with: settings }) {
      if (name === undefined) return added(settings ?? {}, field);
      // i18n-exempt: served to the asking agent, which reads English
      if (settings) return { refused: "a saved connection keeps its own settings, so no with" };
      const named = deps.accounts().filter((account) => sameName(account.label, name));
      const [one] = named;
      if (!one || named.length > 1)
        return {
          // i18n-exempt: served to the asking agent, which reads English
          refused: one
            ? `several connections are named ${name}`
            : `no custom API connection is named ${name}`,
        };
      return saved(one.id, one.label, field);
    },
    holding: (refs) => custom.accountsKeeping(refs).map((id) => label(id) ?? CUSTOM_API_BROKER),
    replaced: (refs) => custom.valuesReplaced(refs),
  };
}

const sameName = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

function headerFits(name: string, keyed: boolean): boolean {
  try {
    assertCustomHeaders([{ name, value: "x" }], keyed);
    return true;
  } catch {
    return false;
  }
}
