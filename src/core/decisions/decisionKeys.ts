import { randomUUID } from "node:crypto";
import {
  DECISION_MODEL_CATALOG,
  type DecisionCaller,
  type DecisionModelCatalogRow,
  type DecisionModelId,
  type DecisionQuestion,
  type DecisionState,
  decisionConsentRows,
} from "@shared/decisions";
import * as m from "@shared/i18n/messages.generated";
import type { SecretConsumer } from "@shared/secrets";
import type { IntegrationKeys } from "../integrations/secrets";
import type { SecretBroker } from "../secrets/brokers";
import { canonical, sha256 } from "../secrets/custody";
import type { KeyPlace } from "../secrets/keyPlaces";
import type { SettingsStore } from "../storage/settingsStore";
import {
  DECISION_CHECK_PURPOSE,
  DECISION_CHECK_QUESTIONS,
  DECISION_CHECK_STATE,
  decisionCheckOutcome,
} from "./decisionCheck";
import {
  type DecisionKeys,
  type DecisionModel,
  type DecisionRun,
  endedBy,
  nativeServing,
} from "./decisionModel";
import type { DecisionKeyStore } from "./jev/jevKeyStore";

/** The broker every native decision model's call goes through (docs/secrets.md, "App sign-ins"). */
export const DECISION_MODELS_BROKER = "decision-models";

/** The Secrets owner of the native models' keys, which Settings → Secrets names. */
const DECISION_MODELS_CONSUMER = "decision-models" satisfies SecretConsumer;

export type CreateNative = (row: DecisionModelCatalogRow, key: string) => DecisionModel;

/** One decision waiting for its use: what the broker binds and runs. */
type Pending = {
  row: DecisionModelCatalogRow;
  create: CreateNative;
  caller: DecisionCaller;
  state: DecisionState;
  questions: Record<string, DecisionQuestion>;
  signal: AbortSignal;
};

export type DecisionKeysDeps = {
  secrets: Pick<
    IntegrationKeys,
    | "shown"
    | "reference"
    | "keepHidden"
    | "forgetHidden"
    | "registerBroker"
    | "registerPlace"
    | "use"
  >;
  /**
   * The 0600 key files: where a run without Secrets keeps a key, and where
   * an earlier version kept one, which moves into Secrets.
   */
  files: Pick<DecisionKeyStore, "has" | "read" | "set" | "remove">;
  settings: Pick<SettingsStore, "getDecisionKeys" | "readDecisionKeys" | "setDecisionKey">;
  /** The address a model's client posts to, which its key is sent to alone. */
  endpoint: (row: DecisionModelCatalogRow) => string;
  /** What a kept secret given as a model's key reaches; without it no place is offered. */
  gives?: {
    create: CreateNative;
    /** Whether the person turned the model on already. */
    on: (id: DecisionModelId) => boolean;
    /** Its first key: the model is on, and it answers decisions from now on. */
    turnedOn: (id: DecisionModelId) => void;
    /** Another key, or the same reference's new value: a refusal of the earlier key is over. */
    replaced: (id: DecisionModelId) => void;
  };
};

export type KeptDecisionKeys = DecisionKeys & {
  /** Moves each key an earlier version kept in a file into Secrets; never rejects. */
  move(): Promise<void>;
};

/**
 * The keys a person gives Jev and Gemini Decision 1 (docs/decision-models.md,
 * "Egress and opt-in"): each kept in Secrets as a hidden entry of the
 * `decision-models` consumer, which the crew's catalog never lists, and spent
 * only through this broker, which sends it to that model's own address alone.
 * Turning the model on with its key is the person's consent to that use, as
 * signing in is to a sign-in's, so a decision asks nothing; Secrets' Use
 * history lists the newest ones and counts older ones by day (docs/secrets.md,
 * "History"). The settings keep only the reference. A run without Secrets
 * keeps the key in its 0600 file, as every version did before.
 */
export function decisionKeys(deps: DecisionKeysDeps): KeptDecisionKeys {
  const pending = new Map<string, Pending>();
  deps.secrets.registerBroker(decisionsBroker(deps, pending));

  // A model's key changes one step at a time: a move reading an earlier
  // file must never land after a key the person just gave, or over it.
  const turns = new Map<DecisionModelId, Promise<unknown>>();
  const inTurn = <T>(id: DecisionModelId, work: () => Promise<T>): Promise<T> => {
    const next = (turns.get(id) ?? Promise.resolve()).catch(() => {}).then(work);
    turns.set(id, next);
    return next;
  };

  /**
   * An earlier version's key file moves once: the reference is saved first,
   * then the key goes into Secrets, then the file goes, so an interrupted
   * move repeats onto the same entry and never leaves a second one. Secrets
   * that cannot keep it now leaves the file for the next try.
   */
  const moveFile = (id: DecisionModelId): Promise<void> =>
    inTurn(id, async () => {
      if (!deps.secrets.shown() || !deps.files.has(id)) return;
      const value = deps.files.read(id);
      if (value) {
        const label = keyLabel(id);
        const saved = deps.settings.getDecisionKeys()[id];
        const ref = saved ?? (await deps.secrets.reference(label));
        if (!ref) return;
        if (!saved) deps.settings.setDecisionKey(id, ref);
        const kept = await deps.secrets.keepHidden({
          ref,
          label,
          value: Buffer.from(value, "utf8"),
          consumer: DECISION_MODELS_CONSUMER,
        });
        if (kept !== ref) return;
      }
      deps.files.remove(id);
    }).catch(() => {});

  /** Names a kept key as the model's own, over any earlier one and an earlier version's file. */
  const saveKey = async (id: DecisionModelId, ref: string): Promise<void> => {
    const replaced = deps.settings.getDecisionKeys()[id];
    deps.settings.setDecisionKey(id, ref);
    deps.files.remove(id);
    // A forget refused now leaves the entry unnamed: Secrets forgets it when it next opens.
    if (replaced && replaced !== ref) await deps.secrets.forgetHidden(replaced).catch(() => false);
  };
  if (deps.gives) deps.secrets.registerPlace?.(decisionPlace(deps, deps.gives, inTurn, saveKey));

  const has = (id: DecisionModelId): boolean =>
    deps.files.has(id) || (deps.secrets.shown() && Boolean(deps.settings.getDecisionKeys()[id]));

  /** The model answering through Secrets: the key is applied inside each use, never here. */
  const kept = (row: DecisionModelCatalogRow, create: CreateNative): DecisionModel => ({
    id: row.id,
    native: true,
    async decide(caller, state, questions, signal) {
      const { fail } = nativeServing(questions, `${row.id}/${row.model}`);
      if (deps.files.has(row.id)) {
        await moveFile(row.id);
        // A key Secrets cannot take yet, as while it starts, keeps answering
        // from its file as before, so a move never turns a working model off.
        const left = deps.files.read(row.id);
        if (left) return create(row, left).decide(caller, state, questions, signal);
      }
      if (!deps.settings.getDecisionKeys()[row.id]) return fail("no-key");
      if (signal.aborted) return fail(endedBy(signal));
      const call = randomUUID();
      pending.set(call, { row, create, caller, state, questions, signal });
      try {
        const used = await Promise.race([
          deps.secrets.use({
            id: call,
            reason: m.settingsDecisionsUseReason({ model: row.name }),
            broker: DECISION_MODELS_BROKER,
            input: { model: row.id, call },
          }),
          stopped(signal),
        ]);
        if (!used) return fail(endedBy(signal));
        return used.state === "completed" && isRun(used.result)
          ? used.result
          : fail(`secrets-${used.state}`);
      } finally {
        pending.delete(call);
      }
    },
  });

  return {
    has,
    model(row, create) {
      if (deps.secrets.shown()) return has(row.id) ? kept(row, create) : undefined;
      const key = deps.files.read(row.id);
      return key ? create(row, key) : undefined;
    },
    async set(id, key) {
      const value = key.trim();
      // i18n-exempt: the form sends no empty key, so only a hand-made call meets this
      if (!value) throw new Error("a decision model's key cannot be empty");
      if (!deps.secrets.shown()) {
        deps.files.set(id, value);
        return;
      }
      await inTurn(id, async () => {
        const ref = await deps.secrets.keepHidden({
          label: keyLabel(id),
          value: Buffer.from(value, "utf8"),
          consumer: DECISION_MODELS_CONSUMER,
        });
        if (!ref) throw new Error(m.settingsDecisionsKeyNotKept());
        try {
          await saveKey(id, ref);
        } catch (caught) {
          if (deps.settings.getDecisionKeys()[id] !== ref)
            await deps.secrets.forgetHidden(ref).catch(() => false);
          throw caught;
        }
      });
    },
    async remove(id) {
      await inTurn(id, async () => {
        deps.files.remove(id);
        const ref = deps.settings.getDecisionKeys()[id];
        if (!ref) return;
        deps.settings.setDecisionKey(id, undefined);
        await deps.secrets.forgetHidden(ref).catch(() => false);
      });
    },
    async move() {
      await Promise.all(DECISION_MODEL_CATALOG.map((row) => moveFile(row.id)));
    },
  };
}

/** How long a given key's test question may take. */
const TRY_MS = 30_000;

/**
 * A kept secret given as a native model's key (docs/secrets.md, "The other
 * places a key goes"): the model answers the fixed test question with it
 * first. Its first key turns the model on and makes it the one that answers,
 * as the form does, so the card shows every row the form shows, and the pick.
 */
function decisionPlace(
  deps: DecisionKeysDeps,
  gives: NonNullable<DecisionKeysDeps["gives"]>,
  inTurn: <T>(id: DecisionModelId, work: () => Promise<T>) => Promise<T>,
  saveKey: (id: DecisionModelId, ref: string) => Promise<void>,
): KeyPlace {
  const refOf = (id: DecisionModelId) => deps.settings.getDecisionKeys()[id];
  const held = (refs: readonly string[]) =>
    DECISION_MODEL_CATALOG.filter((row) => refs.includes(refOf(row.id) ?? ""));
  return {
    id: "decision-model",
    // i18n-exempt: served to the asking agent, which reads English
    takes: `name, a decision model: ${DECISION_MODEL_CATALOG.map((row) => row.id).join(" or ")}`,
    reads: ["name"],
    find({ name }) {
      const row = DECISION_MODEL_CATALOG.find((entry) => entry.id === name);
      // i18n-exempt: served to the asking agent, which reads English
      if (!row) return { refused: "it needs one of its models as name" };
      const keyed = () => refOf(row.id) ?? (deps.files.has(row.id) ? "file" : null);
      const turnsOn = !gives.on(row.id);
      return {
        name: row.name,
        field: m.accountsCustomApiKeyLabel(),
        sentTo: [new URL(deps.endpoint(row)).origin],
        adds: turnsOn,
        replaces: keyed() !== null,
        ...(turnsOn
          ? {
              details: [
                {
                  name: m.secretsGiveOnceAllowed(),
                  value: m.settingsDecisionsGivenAnswers({ model: row.name }),
                },
                ...decisionConsentRows(row),
              ],
            }
          : {}),
        at: () => ({
          model: row.id,
          endpoint: deps.endpoint(row),
          key: keyed(),
          on: gives.on(row.id),
        }),
        async give({ value, keep }) {
          const run = await gives
            .create(row, value.toString("utf8"))
            .decide(
              { purpose: DECISION_CHECK_PURPOSE },
              DECISION_CHECK_STATE,
              DECISION_CHECK_QUESTIONS,
              AbortSignal.timeout(TRY_MS),
            );
          if (decisionCheckOutcome(row.model, run).outcome !== "answered")
            // i18n-exempt: never shown; a give that throws says only that the service did not take the key
            throw new Error("The model did not answer with the key.");
          await inTurn(row.id, async () =>
            saveKey(row.id, await keep(keyLabel(row.id), DECISION_MODELS_CONSUMER)),
          );
          if (turnsOn) gives.turnedOn(row.id);
          else gives.replaced(row.id);
        },
      };
    },
    holding: (refs) => held(refs).map((row) => row.name),
    replaced: (refs) => {
      for (const row of held(refs)) gives.replaced(row.id);
    },
  };
}

function keyLabel(id: DecisionModelId): string {
  const row = DECISION_MODEL_CATALOG.find((entry) => entry.id === id);
  return m.settingsDecisionsKeyLabel({ model: row?.name ?? id });
}

/** Settles empty once the caller gives up, so a use Secrets has not ended never holds a decision. */
function stopped(signal: AbortSignal): Promise<undefined> {
  return new Promise((resolve) => {
    if (signal.aborted) resolve(undefined);
    else signal.addEventListener("abort", () => resolve(undefined), { once: true });
  });
}

function isRun(value: unknown): value is DecisionRun {
  return (
    !!value &&
    typeof value === "object" &&
    !!(value as DecisionRun).answers &&
    typeof (value as DecisionRun).answers === "object" &&
    Array.isArray((value as DecisionRun).usage)
  );
}

/**
 * One decision with a native model's key, its value applied inside Secrets.
 * It binds the model, the facts and the questions; the journal keeps only
 * their digest.
 */
function decisionsBroker(deps: DecisionKeysDeps, pending: Map<string, Pending>): SecretBroker {
  return {
    id: DECISION_MODELS_BROKER,
    signIn: true,
    keeps: {
      consumer: DECISION_MODELS_CONSUMER,
      named: () => deps.settings.readDecisionKeys(),
    },
    async prepare(input) {
      const asked = input && typeof input === "object" && !Array.isArray(input) ? input : undefined;
      const call = asked?.call;
      const waiting = typeof call === "string" ? pending.get(call) : undefined;
      if (!waiting || asked?.model !== waiting.row.id) return undefined;
      const { row, create, caller, state, questions, signal } = waiting;
      const ref = deps.settings.getDecisionKeys()[row.id];
      if (!ref) return undefined;
      return {
        facts: {
          broker: DECISION_MODELS_BROKER,
          label: m.settingsDecisionsHeading(),
          destination: new URL(deps.endpoint(row)).origin,
          operation: m.settingsDecisionsUseOperation({ model: row.name }),
          inputDigest: sha256(canonical({ model: row.id, facts: state.facts, questions })),
          read: true,
          result: m.settingsDecisionsUseResult(),
          secrets: { key: ref },
        },
        async run(values) {
          const key = values.key;
          // i18n-exempt: never shown; a failed run ends the use, and the decision falls back.
          if (!key) throw new Error("Credential unavailable.");
          return create(row, key.toString("utf8")).decide(caller, state, questions, signal);
        },
      };
    },
  };
}
