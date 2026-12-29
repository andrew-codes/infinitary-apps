import { decisionLastAnswerLine } from "@shared/decisionAnswerWords";
import type {
  DecisionConsentText,
  DecisionModelId,
  DecisionOffering,
  DecisionProviderLock,
  DecisionsSettings,
  DecisionsView,
} from "@shared/decisions";
import {
  decisionAnswererFor,
  decisionCatalogOf,
  decisionCheckLine,
  decisionConsent,
  decisionModelGroups,
  decisionModelRow,
  decisionPrice,
  decisionProviderName,
  decisionProviderPick,
  decisionProvidersOf,
  offeredDecisionModels,
  providerDecisionConsent,
  providerDecisionLine,
} from "@shared/decisions";
import {
  DECISION_APPROVAL_VERSION,
  type DecisionUseId,
  type DecisionUseRequest,
  type DecisionUseView,
} from "@shared/decisionUses";
import * as m from "@shared/i18n/messages.generated";
import { modelNames } from "@shared/modelDisplayName";
import type { ModelSlotsView } from "@shared/modelSlots";
import { offeringKey } from "@shared/modelSlots";
import { useEffect, useState } from "react";
import { useShellStore } from "../app/store";
import { Button, Input, RowMenu, StatusDot, type StatusDotTone } from "../design";
import { ConsentDialog } from "../design/core/ConsentDialog";
import { useOverflowTitle } from "../design/core/overflowTitle";
import { Switch } from "../design/core/Switch";
import { arrivalOf } from "./accountArrival";
import { DECISION_USES_WORDS, MODELS_WORDS } from "./modelsWords";
import { ChoiceProvider, ChoiceRow, ChoiceSection, LockedChoice } from "./SupportedChoices";
import { SettingError } from "./settingRows";

const CARD_MAX_ROWS_HEIGHT = 232;

const LABEL_STYLE = {
  fontSize: "var(--text-xs)",
  fontWeight: 500,
  letterSpacing: "var(--tracking-label)",
  textTransform: "uppercase",
  color: "var(--fg-3)",
} as const;

/** What the consent dialog is open for, if anything. */
type Consent =
  | { kind: "native"; id: DecisionModelId }
  | { kind: "provider"; provider: string; model: DecisionOffering }
  | { kind: "use"; use: DecisionUseView };

function rows(text: DecisionConsentText | readonly string[]) {
  return MODELS_WORDS.decisionDisclosureLabels.map(
    (label, index) => [label, text[index] ?? ""] as const,
  );
}

/**
 * The Decisions group (`docs/decision-models.md`): the answerer row on top,
 * and under it the Uses list, one switch per way Infinitary asks a decision
 * model, drawn from the home's view of `src/shared/decisionUses.ts` alone.
 * Every approval goes through the one `ConsentDialog`: turning Jev on (its
 * key field inside), picking a provider's model not yet approved, and the
 * one-time OK a use needs when the answering model was approved on an older
 * screen. A home on an older version sends no uses, and the group draws the
 * answerer row alone.
 */
export function DecisionsGroup({
  decisions,
  slots,
  saving = false,
  error = null,
  liveVoiceGeminiKept = false,
  onSetDecisions,
  onSetDecisionKey,
  onRemoveDecisionKey,
  onSetDecisionUse,
}: {
  decisions: DecisionsView;
  slots: Pick<ModelSlotsView, "models" | "byName">;
  /** Whether a decisions write is still out: the list waits for it to answer. */
  saving?: boolean;
  /** A refused decisions write's words, drawn beside the group (INF-10279). */
  error?: string | null;
  /**
   * Whether Live voice keeps a Gemini key. The two keys stay apart, each spent only through its
   * own broker in Secrets, so Gemini Decision 1's locked row says so (INF-16350's plan).
   */
  liveVoiceGeminiKept?: boolean;
  /** Settles once the home answered, a provider pick's test question included. */
  onSetDecisions: (decisions: DecisionsSettings) => unknown;
  onSetDecisionKey: (id: DecisionModelId, key: string) => Promise<boolean>;
  onRemoveDecisionKey: (id: DecisionModelId) => void;
  onSetDecisionUse: (request: DecisionUseRequest) => void;
}) {
  const { models, byName } = slots;
  /** The provider whose decision models are listed under the row, if any. */
  const [pickingProvider, setPickingProvider] = useState<string | null>(null);
  const [pickingDecisionModel, setPickingDecisionModel] = useState(false);
  const [consent, setConsent] = useState<Consent | null>(null);
  /** The provider model whose test question is being asked, while the home asks it. */
  const [checking, setChecking] = useState<{ provider: string; model: DecisionOffering } | null>(
    null,
  );
  /**
   * The key as it is being typed, and nowhere else. It is cleared the
   * moment it is submitted or the dialog is closed, and no state here ever
   * holds a key that was already stored: the view cannot return one.
   */
  const [keyDraft, setKeyDraft] = useState("");
  /** The key save in the open dialog: out, refused, or neither. */
  const [keyState, setKeyState] = useState<"saving" | "refused" | null>(null);

  const answerer = decisions.settings.answerer;
  const write = (next: DecisionsSettings) => onSetDecisions(next);
  const chooseAdapted = (offering: string) =>
    write({ ...decisions.settings, answerer: { kind: "adapted", offering } });
  /**
   * The approval screen this view shows, as the home can keep it: an older
   * home has no newer screen to record, so it is recorded as its own.
   */
  const screen = Math.min(
    DECISION_APPROVAL_VERSION,
    decisions.approvalVersion ?? decisions.stateVersion,
  );
  /** An approval just given in the dialog, never lowering one already given. */
  const approved = (family: string) => ({
    enabled: true,
    consentedVersion: Math.max(decisions.settings.egress[family]?.consentedVersion ?? -1, screen),
  });
  /** Picking again a model approved before keeps the screen it was approved on. */
  const kept = (family: string) => ({
    enabled: true,
    consentedVersion: decisions.settings.egress[family]?.consentedVersion ?? screen,
  });

  const natives = offeredDecisionModels(decisions.natives).flatMap((row) => {
    const native = decisions.natives.find((entry) => entry.id === row.id);
    if (!native) return [];
    const chosen = answerer.kind === "native" && answerer.id === row.id;
    return [{ row, native, chosen, state: native.keyStored ? native.state : ("absent" as const) }];
  });

  // A pick is named only while it is the model answering.
  const pinned = answerer.kind === "adapted" ? decisions.pinned : undefined;
  const activeNative = natives.find((entry) => entry.chosen && entry.state === "ready");
  const rejected = natives.find((entry) => entry.chosen && entry.state === "key-rejected");

  const providers = decisionProvidersOf(decisions);
  const pick = decisionProviderPick(answerer);
  /**
   * A new pick is saved only once its test question came back a choice, so
   * the list stays open, saying what the question came to, until it did.
   */
  const chooseProvider = (provider: string, model: DecisionOffering, justApproved: boolean) => {
    const saving = write({
      ...decisions.settings,
      answerer: decisionAnswererFor(decisions, provider, model.id),
      egress: {
        ...decisions.settings.egress,
        [provider]: justApproved ? approved(provider) : kept(provider),
      },
    });
    if (pick?.provider === provider && pick.model === model.id) {
      setPickingProvider(null);
      return;
    }
    setChecking({ provider, model });
    void Promise.resolve(saving).finally(() => setChecking(null));
  };
  const pickKey = pick ? `${pick.provider}/${pick.model}` : null;
  // The picked model answered its test question: the list has done its job.
  useEffect(() => {
    if (pickKey) setPickingProvider(null);
  }, [pickKey]);
  const picking = providers.find(
    (entry) => entry.provider === pickingProvider && entry.models.length,
  );
  const pickRow = pick && providers.find((entry) => entry.provider === pick.provider);
  const pickModel = pick && pickRow?.models.find((model) => model.id === pick.model);
  const providerReady = pickModel && pickRow?.state === "ready";
  /** The answering Jev or provider model, by name and with its approval screen's rows. */
  const answering =
    answerer.kind === "native"
      ? (() => {
          const row = decisionModelRow(answerer.id);
          return row ? { name: row.name, consent: decisionConsent(row) } : undefined;
        })()
      : pick && pickModel
        ? { name: pickModel.name, consent: providerDecisionConsent(pickModel, pick.provider) }
        : undefined;

  const catalog = decisionCatalogOf(decisions);
  const busy = Boolean(checking) || saving;
  const nameOfPin = modelNames([...models, ...byName]);

  /**
   * What the saved choice is waiting for, when it is not the model that
   * answers now (INF-12346): the row says the choice, who answers instead
   * and until when, so a choice made elsewhere never reads as auto.
   */
  const waits = (() => {
    if (answerer.kind === "native") {
      const entry = natives.find((candidate) => candidate.row.id === answerer.id);
      const model = entry?.row.name ?? answerer.id;
      if (!entry || entry.state === "absent") return m.settingsDecisionsWaitsKey({ model });
      if (entry.state === "off") return m.settingsDecisionsWaitsApproval({ model });
      if (entry.state === "key-rejected") return m.settingsDecisionsWaitsKeyRejected({ model });
      return undefined;
    }
    if (pick) {
      const model = pickModel?.name ?? pick.model;
      const provider = decisionProviderName(pick.provider);
      if (!pickRow) return m.settingsDecisionsWaitsSignIn({ model, provider });
      if (!pickModel) return m.settingsDecisionsWaitsListed({ model, provider });
      if (pickRow.state !== "ready") return m.settingsDecisionsWaitsApproval({ model });
      return undefined;
    }
    // A placed model that is gone is never named: its id may be all that is left.
    if (pinned === "fallback") return m.settingsDecisionsChosenFallback();
    if (pinned === "held") return m.settingsDecisionsChosenHeld();
    return undefined;
  })();

  const line =
    waits ??
    (pick && providerReady
      ? providerDecisionLine(pickModel, pick.provider)
      : activeNative
        ? m.settingsDecisionsLineNative({
            model: activeNative.row.name,
            vendor: activeNative.row.vendor,
          })
        : pinned === "ready" && answerer.kind === "adapted"
          ? nameOfPin(answerer.offering)
          : m.settingsDecisionsAuto());
  const tone: StatusDotTone = rejected
    ? "danger"
    : waits
      ? "warn"
      : activeNative || providerReady
        ? "ok"
        : "ring";
  // Secrets sends a person here to replace or remove a kept key, so focus
  // lands on the first kept key's menu (the landing does not name which
  // key); otherwise on the saved choice's own row.
  const keptKey = natives.find((entry) => entry.native.keyStored);
  const landOn = keptKey
    ? `key-${keptKey.row.id}`
    : answerer.kind === "native"
      ? "auto"
      : pick && pickRow
        ? `provider-${pick.provider}`
        : answerer.kind === "adapted" && answerer.offering !== "auto"
          ? "specific"
          : "auto";

  const last = providerReady ? pickRow?.last : activeNative?.native?.last;
  const lastUse = last?.use;
  const lastLine = last
    ? decisionLastAnswerLine(
        last,
        lastUse
          ? (wordsOf(lastUse)?.name() ?? decisions.uses?.find((use) => use.id === lastUse)?.name)
          : undefined,
      )
    : null;

  const switchUse = (use: DecisionUseView, on: boolean) => {
    if (use.kind === "always-on") return;
    if (!on) {
      onSetDecisionUse({ id: use.id, on: false });
      return;
    }
    if ((use.needsApproval && answering) || use.disclosure) {
      setConsent({ kind: "use", use });
      return;
    }
    onSetDecisionUse({ id: use.id, on: true });
  };

  const closeConsent = () => {
    setKeyDraft("");
    setKeyState(null);
    setConsent(null);
  };

  const dialog = () => {
    if (!consent) return null;
    if (consent.kind === "native") {
      const row = decisionModelRow(consent.id);
      if (!row) return null;
      return (
        <ConsentDialog
          title={DECISION_USES_WORDS.turnOnNamed(row.name)}
          facts={rows(decisionConsent(row))}
          act={DECISION_USES_WORDS.turnOn}
          actDisabled={!keyDraft.trim() || keyState === "saving"}
          onClose={closeConsent}
          onAct={() => {
            const key = keyDraft.trim();
            if (!key || keyState === "saving") return;
            setKeyState("saving");
            // Two acts, in order: store the credential, then make this the
            // model that answers with the approval just given. The core
            // keeps them apart - a key is not a pick - so the dialog that
            // means "use Jev" says both. It stays open until the key save
            // answers, and a refusal is said inside it (INF-10279).
            void onSetDecisionKey(row.id, key).then(
              (saved) => {
                if (!saved) {
                  setKeyState("refused");
                  return;
                }
                write({
                  ...decisions.settings,
                  answerer: { kind: "native", id: row.id },
                  egress: { ...decisions.settings.egress, [row.id]: approved(row.id) },
                });
                closeConsent();
              },
              () => setKeyState("refused"),
            );
          }}
        >
          <div
            aria-busy={keyState === "saving"}
            style={{ display: "flex", flexDirection: "column", gap: "var(--space-1)" }}
          >
            <Input
              // Write-only: the field starts empty every time, and no call
              // this component can make ever returns a stored key.
              type="password"
              mono
              autoComplete="off"
              aria-label={m.settingsDecisionsKeyLabel({ model: row.name })}
              placeholder={m.settingsDecisionsKeyPlaceholder({ vendor: row.vendor })}
              value={keyDraft}
              disabled={keyState === "saving"}
              onChange={(event) => setKeyDraft(event.target.value)}
            />
            <span style={{ fontSize: "var(--text-xs)", color: "var(--fg-3)" }}>
              {m.settingsDecisionsKeysFrom({ url: row.keysUrl })}
            </span>
            <span role="status" style={{ fontSize: "var(--text-xs)", color: "var(--fg-2)" }}>
              {keyState === "saving" ? m.settingsDecisionsKeySaving() : null}
            </span>
            <span
              role="alert"
              data-decision-key-problem=""
              style={{
                fontSize: "var(--text-xs)",
                color: "var(--danger)",
                overflowWrap: "anywhere",
              }}
            >
              {keyState === "refused" ? (error ?? m.settingsDecisionsKeyNotKept()) : null}
            </span>
          </div>
        </ConsentDialog>
      );
    }
    if (consent.kind === "provider") {
      const { provider, model } = consent;
      return (
        <ConsentDialog
          title={m.settingsDecisionsTurnOnThrough({
            model: model.name,
            provider: decisionProviderName(provider),
          })}
          facts={rows(providerDecisionConsent(model, provider))}
          act={DECISION_USES_WORDS.turnOn}
          onClose={closeConsent}
          onAct={() => {
            chooseProvider(provider, model, true);
            closeConsent();
          }}
        />
      );
    }
    const { use } = consent;
    const approval = use.needsApproval ? answering : undefined;
    return (
      <ConsentDialog
        title={
          approval
            ? DECISION_USES_WORDS.allowTitle(nameOf(use), approval.name)
            : DECISION_USES_WORDS.turnOnNamed(nameOf(use))
        }
        facts={[
          ...(approval ? rows(approval.consent) : []),
          ...(use.disclosure ? rows(disclosureOf(use, use.disclosure.text)) : []),
        ]}
        act={approval ? DECISION_USES_WORDS.allow : DECISION_USES_WORDS.turnOn}
        onClose={closeConsent}
        onAct={() => {
          onSetDecisionUse({
            id: use.id,
            on: true,
            ...(approval ? { approve: screen } : {}),
            ...(use.disclosure ? { agreed: use.disclosure.version } : {}),
          });
          closeConsent();
        }}
      />
    );
  };

  return (
    <ChoiceSection
      group="decisions"
      heading={m.settingsDecisionsHeading()}
      intro={m.settingsDecisionsSubtitle()}
    >
      {/* The picked choice already says who answers; the row is for a problem or a last answer. */}
      {(waits || rejected || lastLine) && (
        <DecisionAnswerer line={line} tone={tone} danger={Boolean(rejected)} lastLine={lastLine} />
      )}
      {consent?.kind !== "native" && <SettingError error={error} surface="decisions" />}
      <div
        role="radiogroup"
        aria-label={m.settingsDecisionsHeading()}
        data-decisions-list=""
        className="fm-choices-list"
      >
        <ChoiceRow
          checked={answerer.kind === "adapted" && answerer.offering === "auto"}
          disabled={busy}
          name={m.settingsDecisionsAutoName()}
          about={m.settingsDecisionsAutoNote()}
          data={{
            "data-decision-choice": "auto",
            ...(landOn === "auto" ? { "data-decision-land": "" } : {}),
          }}
          onPick={() => {
            setPickingDecisionModel(false);
            if (answerer.kind !== "adapted" || answerer.offering !== "auto") chooseAdapted("auto");
          }}
        />
        <ChoiceRow
          checked={answerer.kind === "adapted" && answerer.offering !== "auto"}
          disabled={busy}
          name={m.settingsDecisionsSpecificName()}
          about={
            pinned === "ready" && answerer.kind === "adapted"
              ? m.settingsDecisionsSpecificPicked({ model: nameOfPin(answerer.offering) })
              : m.settingsDecisionsSpecificNote()
          }
          data={{
            "data-decision-choice": "specific",
            "aria-expanded": String(pickingDecisionModel),
            ...(landOn === "specific" ? { "data-decision-land": "" } : {}),
          }}
          onPick={() => {
            setPickingProvider(null);
            setPickingDecisionModel((open) => !open);
          }}
        />
        {pickingDecisionModel && (
          <fieldset
            id="fm-decision-picker"
            aria-label={m.settingsDecisionsPicker()}
            style={{
              borderTop: "1px solid var(--line-1)",
              margin: 0,
              paddingTop: 8,
              display: "flex",
              flexDirection: "column",
              gap: 4,
              maxHeight: CARD_MAX_ROWS_HEIGHT,
              overflowY: "auto",
            }}
          >
            {models.map((model) => (
              <button
                key={offeringKey(model)}
                type="button"
                aria-label={m.settingsDecisionsAnswerWith({ model: model.label })}
                onClick={() => {
                  chooseAdapted(offeringKey(model));
                  setPickingDecisionModel(false);
                }}
                style={{
                  background: "transparent",
                  border: 0,
                  borderRadius: "var(--radius-s)",
                  color: "var(--fg-2)",
                  cursor: "pointer",
                  display: "flex",
                  gap: 10,
                  padding: "7px 8px",
                  textAlign: "start",
                }}
              >
                <span
                  style={{ ...LABEL_STYLE, textTransform: "none", letterSpacing: 0, width: 64 }}
                >
                  {model.providerLabel}
                </span>
                <span
                  style={{
                    fontFamily: "var(--font-mono)",
                    fontSize: "var(--text-sm)",
                    flex: 1,
                    minWidth: 0,
                  }}
                >
                  {model.label}
                </span>
              </button>
            ))}
          </fieldset>
        )}
        {natives.map((entry) => {
          const { row, native } = entry;
          const choice = `native-${row.id}`;
          return (
            <ChoiceProvider
              key={row.id}
              name={row.vendor}
              state={
                !native.keyStored
                  ? m.settingsDecisionsStateLocked()
                  : entry.state === "key-rejected"
                    ? m.settingsDecisionsStateKeyRejected()
                    : m.settingsDecisionsStateKeyKept()
              }
              tone={!native.keyStored ? "muted" : entry.state === "key-rejected" ? "danger" : "ok"}
              menu={
                native.keyStored ? (
                  <span {...(landOn === `key-${row.id}` ? { "data-decision-land": "" } : {})}>
                    <RowMenu
                      label={m.settingsDecisionsKeyActions({ vendor: row.vendor })}
                      size={24}
                      items={[
                        {
                          id: `replace-${row.id}`,
                          label: m.settingsDecisionsReplaceKey({ model: row.name }),
                          onSelect: () => setConsent({ kind: "native", id: row.id }),
                        },
                        {
                          id: `remove-${row.id}`,
                          label: m.settingsDecisionsRemove({ model: row.name }),
                          onSelect: () => onRemoveDecisionKey(row.id),
                        },
                      ]}
                    />
                  </span>
                ) : undefined
              }
              data={{ "data-decision-provider": row.id }}
            >
              {native.keyStored ? (
                <ChoiceRow
                  checked={entry.chosen}
                  disabled={busy}
                  name={row.name}
                  about={m.settingsDecisionsNativeAbout({ vendor: row.vendor })}
                  data={{
                    "data-decision-choice": choice,
                    ...(landOn === choice ? { "data-decision-land": "" } : {}),
                  }}
                  onPick={() => {
                    if (entry.chosen && entry.state === "ready") return;
                    if (native.consented) {
                      write({
                        ...decisions.settings,
                        answerer: { kind: "native", id: row.id },
                        egress: { ...decisions.settings.egress, [row.id]: kept(row.id) },
                      });
                      return;
                    }
                    setConsent({ kind: "native", id: row.id });
                  }}
                />
              ) : (
                <LockedChoice
                  names={row.name}
                  need={m.settingsDecisionsNeedKey({ vendor: row.vendor })}
                  warnings={
                    row.id === "gemini" && liveVoiceGeminiKept
                      ? [m.settingsDecisionsLiveVoiceKeyApart()]
                      : []
                  }
                  act={{
                    label: m.settingsDecisionsAddKey({ vendor: row.vendor }),
                    data: { "data-decision-unlock": row.id },
                    onPress: () => setConsent({ kind: "native", id: row.id }),
                  }}
                  data={{ "data-decision-locked": "no-key" }}
                />
              )}
            </ChoiceProvider>
          );
        })}
        {catalog.map((entry) => {
          const provider = decisionProviderName(entry.provider);
          const count = m.settingsDecisionsModelCount({ count: entry.models });
          const choice = `provider-${entry.provider}`;
          const pickedHere = pick?.provider === entry.provider;
          return (
            <ChoiceProvider
              key={entry.provider}
              name={provider}
              state={
                entry.state === "ready"
                  ? m.settingsDecisionsStateReady()
                  : m.settingsDecisionsStateLocked()
              }
              tone={entry.state === "ready" ? "ok" : "muted"}
              data={{ "data-decision-provider": entry.provider, "data-state": entry.state }}
            >
              {entry.state === "ready" ? (
                <>
                  <ChoiceRow
                    checked={pickedHere}
                    disabled={busy}
                    name={count}
                    label={m.settingsDecisionsProviderModels({ provider })}
                    about={
                      pickedHere && pickModel
                        ? m.settingsDecisionsModelPrice({
                            model: pickModel.name,
                            price: decisionPrice(pickModel.inputPrice),
                          })
                        : m.settingsDecisionsProviderAbout()
                    }
                    data={{
                      "data-decision-choice": choice,
                      "aria-expanded": String(pickingProvider === entry.provider),
                      ...(landOn === choice ? { "data-decision-land": "" } : {}),
                    }}
                    onPick={() => {
                      setPickingDecisionModel(false);
                      setPickingProvider((open) =>
                        open === entry.provider ? null : entry.provider,
                      );
                    }}
                  />
                  {picking?.provider === entry.provider && (
                    <fieldset
                      aria-label={m.settingsDecisionsProviderModels({
                        provider: decisionProviderName(picking.provider),
                      })}
                      style={{
                        border: 0,
                        borderTop: "1px solid var(--line-1)",
                        margin: 0,
                        padding: "8px 0",
                        display: "flex",
                        flexDirection: "column",
                        gap: 4,
                      }}
                    >
                      {/* Above the scrolled list, so the line stays in view beside a model picked far down it. */}
                      <ProviderCheckLine
                        checking={
                          checking?.provider === picking.provider ? checking.model : undefined
                        }
                        line={(() => {
                          const check = picking.check;
                          const model =
                            check && picking.models.find((entry) => entry.id === check.model);
                          return check && model
                            ? decisionCheckLine(check, model, picking.provider)
                            : undefined;
                        })()}
                      />
                      <div
                        style={{
                          display: "flex",
                          flexDirection: "column",
                          gap: 4,
                          maxHeight: CARD_MAX_ROWS_HEIGHT,
                          overflowY: "auto",
                        }}
                      >
                        {decisionModelGroups(picking.models).map((group) => (
                          <fieldset
                            key={group.vendor}
                            aria-label={group.vendor}
                            style={{
                              border: 0,
                              margin: 0,
                              padding: 0,
                              minWidth: 0,
                              display: "flex",
                              flexDirection: "column",
                              gap: 2,
                            }}
                          >
                            <span
                              aria-hidden="true"
                              style={{ ...LABEL_STYLE, padding: "6px 8px 2px" }}
                            >
                              {group.vendor}
                            </span>
                            {group.models.map((model) => (
                              <Button
                                key={model.id}
                                variant="ghost"
                                size="sm"
                                disabled={Boolean(checking)}
                                onClick={() => {
                                  if (picking.consented)
                                    chooseProvider(picking.provider, model, false);
                                  else
                                    setConsent({
                                      kind: "provider",
                                      provider: picking.provider,
                                      model,
                                    });
                                }}
                              >
                                <span
                                  style={{
                                    display: "flex",
                                    flexDirection: "column",
                                    alignItems: "start",
                                  }}
                                >
                                  <span>
                                    {m.settingsDecisionsModelPrice({
                                      model: model.name,
                                      price: decisionPrice(model.inputPrice),
                                    })}
                                  </span>
                                  {model.refused && (
                                    <span
                                      style={{ fontSize: "var(--text-xs)", color: "var(--fg-3)" }}
                                    >
                                      {m.settingsDecisionsCannotAnswer()}
                                    </span>
                                  )}
                                </span>
                              </Button>
                            ))}
                          </fieldset>
                        ))}
                      </div>
                    </fieldset>
                  )}
                </>
              ) : (
                <LockedChoice
                  names={count}
                  need={m.settingsDecisionsNeedSignIn({ provider })}
                  warnings={[lockWhy(entry.reason, provider)].filter((text): text is string =>
                    Boolean(text),
                  )}
                  act={{
                    label: m.settingsDecisionsConnect({ provider }),
                    data: { "data-decision-unlock": entry.provider },
                    onPress: () =>
                      useShellStore.setState({
                        accountArrival: arrivalOf({
                          target: "subscriptions",
                          addAccount: entry.provider,
                        }),
                      }),
                  }}
                  data={{ "data-decision-locked": entry.reason ?? "no-account" }}
                />
              )}
            </ChoiceProvider>
          );
        })}
      </div>
      {decisions.uses && (
        <section
          aria-label={DECISION_USES_WORDS.group}
          className="fm-choices-uses"
          style={{ borderTop: "1px solid var(--line-1)", paddingTop: "var(--space-3)" }}
        >
          {decisions.uses.map((use) => (
            <DecisionUseRow
              key={use.id}
              use={use}
              approvalFor={use.needsApproval && !use.on ? answering?.name : undefined}
              onSwitch={(on) => switchUse(use, on)}
            />
          ))}
        </section>
      )}
      {dialog()}
    </ChoiceSection>
  );
}

/** Why a provider's sign-in does not count yet, in the person's terms; nothing when they have none. */
function lockWhy(reason: DecisionProviderLock | undefined, provider: string): string | undefined {
  switch (reason) {
    case "paused":
      return m.settingsDecisionsWhyPaused({ provider });
    case "signed-out":
      return m.settingsDecisionsWhySignedOut({ provider });
    case "no-models":
      return m.settingsDecisionsWhyNoModels({ provider });
    default:
      return undefined;
  }
}

/** What a provider pick's test question is doing or came to, read out as it changes. */
function ProviderCheckLine({
  checking,
  line,
}: {
  checking: DecisionOffering | undefined;
  line: string | undefined;
}) {
  const text = checking ? m.settingsDecisionsChecking({ model: checking.name }) : line;
  return (
    <div
      role="status"
      style={{
        fontFamily: "var(--font-mono)",
        fontSize: "var(--text-xs)",
        color: "var(--fg-2)",
        padding: text ? "0 8px 4px" : 0,
      }}
    >
      {text}
    </div>
  );
}

function DecisionUseRow({
  use,
  approvalFor,
  onSwitch,
}: {
  use: DecisionUseView;
  /** The answering model whose older approval this use waits on, if it does. */
  approvalFor: string | undefined;
  onSwitch: (on: boolean) => void;
}) {
  const locked = use.kind === "always-on";
  return (
    <div
      data-decision-use={use.id}
      style={{ display: "flex", alignItems: "center", gap: 12, minWidth: 0 }}
    >
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontSize: "var(--text-sm)", color: "var(--fg-1)" }}>{nameOf(use)}</div>
        <div
          style={{
            fontSize: "var(--text-xs)",
            color: "var(--fg-3)",
            lineHeight: "var(--leading-body)",
          }}
        >
          {doesOf(use)}
        </div>
        {approvalFor && (
          <div style={{ fontSize: "var(--text-xs)", color: "var(--fg-3)" }}>
            {DECISION_USES_WORDS.needsApproval(approvalFor)}
          </div>
        )}
      </div>
      <Switch
        checked={locked || use.on}
        onChange={onSwitch}
        aria-label={nameOf(use)}
        off={locked}
        note={locked ? `${DECISION_USES_WORDS.locked} ${readsOf(use)}` : readsOf(use)}
      />
    </div>
  );
}

/** The answerer line and its dot. The dot's tooltip stays only while the line is cut short. */
function DecisionAnswerer({
  line,
  tone,
  danger,
  lastLine,
}: {
  line: string;
  tone: StatusDotTone;
  danger: boolean;
  lastLine: string | null;
}) {
  const lineFit = useOverflowTitle(line);
  return (
    <div
      data-decision-row="answerer"
      style={{ display: "flex", alignItems: "flex-start", gap: 10, minWidth: 0 }}
    >
      {/*
        Same columns as a slot-card model row (64 + flex): the StatusDot
        sits in the label column where a provider name would, and the
        value column carries the answerer line. The dot and the line share
        the first line's height, so a last answer beneath the line leaves
        them level.
      */}
      <span
        data-col="provider"
        style={{
          flexShrink: 0,
          width: 64,
          height: "var(--space-5)",
          display: "flex",
          alignItems: "center",
          justifyContent: "flex-start",
        }}
      >
        <StatusDot tone={tone} label={line} nativeTitle={lineFit.hidden} />
      </span>
      <span
        data-col="value"
        style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column" }}
      >
        <span
          ref={lineFit.ref}
          style={{
            lineHeight: "var(--space-5)",
            fontFamily: "var(--font-mono)",
            fontSize: "var(--text-sm)",
            color: danger ? "var(--danger)" : "var(--fg-2)",
            whiteSpace: "nowrap",
            overflow: "hidden",
            textOverflow: "ellipsis",
          }}
        >
          {line}
        </span>
        {lastLine && (
          // It names the use and each answer, longer than the row holds in
          // a narrow window or a longer language, so it takes a line of its
          // own and wraps rather than being cut.
          <span
            data-decision-last-answer
            style={{
              fontFamily: "var(--font-mono)",
              fontSize: "var(--text-xs)",
              color: "var(--fg-3)",
              overflowWrap: "anywhere",
            }}
          >
            {lastLine}
          </span>
        )}
      </span>
    </div>
  );
}

/**
 * Each use's words in the person's language (docs/decision-models.md, "The
 * uses"). The home's view carries the English (`DECISION_USES`), which a
 * use this window does not know yet still shows.
 */
const USE_WORDS: Record<
  DecisionUseId,
  {
    name: () => string;
    does: () => string;
    reads: () => string;
    disclosure?: () => readonly string[];
  }
> = {
  kind: {
    name: m.settingsDecisionUseKindName,
    does: m.settingsDecisionUseKindDoes,
    reads: m.settingsDecisionUseKindReads,
  },
  "reply-checks": {
    name: m.settingsDecisionUseReplyChecksName,
    does: m.settingsDecisionUseReplyChecksDoes,
    reads: m.settingsDecisionUseReplyChecksReads,
  },
  computer: {
    name: m.settingsDecisionUseComputerName,
    does: m.settingsDecisionUseComputerDoes,
    reads: m.settingsDecisionUseComputerReads,
  },
  awake: {
    name: m.settingsDecisionUseAwakeName,
    does: m.settingsDecisionUseAwakeDoes,
    reads: m.settingsDecisionUseAwakeReads,
  },
  reviewer: {
    name: m.settingsDecisionUseReviewerName,
    does: m.settingsDecisionUseReviewerDoes,
    reads: m.settingsDecisionUseReviewerReads,
  },
  "event-screen": {
    name: m.settingsDecisionUseEventScreenName,
    does: m.settingsDecisionUseEventScreenDoes,
    reads: m.settingsDecisionUseEventScreenReads,
    disclosure: () => [
      m.settingsDecisionUseEventScreenShared(),
      m.settingsDecisionUseEventScreenChoice(),
      m.settingsDecisionUseEventScreenCost(),
    ],
  },
  "card-reader": {
    name: m.settingsDecisionUseCardReaderName,
    does: m.settingsDecisionUseCardReaderDoes,
    reads: m.settingsDecisionUseCardReaderReads,
    disclosure: () => [
      m.settingsDecisionUseCardReaderShared(),
      m.settingsDecisionUseCardReaderChoice(),
      m.settingsDecisionUseCardReaderCost(),
    ],
  },
  "saved-reset": {
    name: m.settingsDecisionUseSavedResetName,
    does: m.settingsDecisionUseSavedResetDoes,
    reads: m.settingsDecisionUseSavedResetReads,
  },
  tags: {
    name: m.settingsDecisionUseTagsName,
    does: m.settingsDecisionUseTagsDoes,
    reads: m.settingsDecisionUseTagsReads,
  },
  "inside-job": {
    name: m.settingsDecisionUseInsideJobName,
    does: m.settingsDecisionUseInsideJobDoes,
    reads: m.settingsDecisionUseInsideJobReads,
    disclosure: () => [
      m.settingsDecisionUseInsideJobShared(),
      m.settingsDecisionUseInsideJobChoice(),
      m.settingsDecisionUseInsideJobCost(),
    ],
  },
  merge: {
    name: m.settingsDecisionUseMergeName,
    does: m.settingsDecisionUseMergeDoes,
    reads: m.settingsDecisionUseMergeReads,
  },
  "action-review": {
    name: m.settingsDecisionUseActionReviewName,
    does: m.settingsDecisionUseActionReviewDoes,
    reads: m.settingsDecisionUseActionReviewReads,
  },
};

function wordsOf(id: string) {
  return Object.hasOwn(USE_WORDS, id) ? USE_WORDS[id as DecisionUseId] : undefined;
}

function nameOf(use: Pick<DecisionUseView, "id" | "name">): string {
  return wordsOf(use.id)?.name() ?? use.name;
}

/** What the use does in a few words; a use from a newer first mate has only its whole sentence. */
function doesOf(use: Pick<DecisionUseView, "id" | "reads">): string {
  return wordsOf(use.id)?.does() ?? use.reads;
}

function readsOf(use: Pick<DecisionUseView, "id" | "reads">): string {
  return wordsOf(use.id)?.reads() ?? use.reads;
}

function disclosureOf(
  use: Pick<DecisionUseView, "id">,
  text: readonly string[],
): readonly string[] {
  return wordsOf(use.id)?.disclosure?.() ?? text;
}
