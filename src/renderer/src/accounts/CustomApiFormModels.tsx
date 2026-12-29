import type {
  CustomApiView,
  CustomCapabilityProfile,
  CustomListedModel,
  CustomStatedReasoning,
} from "@shared/customApi";
import type { CustomFileDefinition } from "@shared/customApiFile";
import * as m from "@shared/i18n/messages.generated";
import type { ReactNode, RefObject } from "react";
import { Button, IconButton, StatusDot, type StatusDotTone } from "../design";
import { CustomCacheField } from "./CustomCacheField";
import { CustomCheckedOnHome } from "./CustomCheckedOnHome";
import { CustomListedModels } from "./CustomModelPicker";
import { CustomModelPrice, type PriceText } from "./CustomModelPrice";
import { CustomProfileSizes, CustomSizeFields } from "./CustomModelSizes";
import {
  CustomListedLevels,
  CustomReasoningDetail,
  CustomReasoningHint,
  CustomReasoningPicker,
  CustomReasoningRefused,
} from "./CustomReasoningStatus";
import { FormInput } from "./FormInput";

export type RowState = "run" | "ok" | "bad";
export const emptyModel = (): FormModel => ({
  id: "",
  context: 0,
  output: 0,
  uiId: crypto.randomUUID(),
});
export type FormModel = {
  id: string;
  context: number;
  output: number;
  uiId: string;
  state?: RowState;
  /**
   * A check that still stands saw it reason with no reasoning setting sent.
   * Dropped once the line or the connection's checked settings change.
   */
  reasonsOnItsOwn?: boolean;
  /** Its check that counts is the first mate's computer's; shown only while the line is Checked. */
  checkedOnHome?: boolean;
  reasoningProfile?: string;
  reasoningChoice?: "find" | "own";
  statedReasoning?: CustomStatedReasoning;
  /** A person chose this line's profile, or it was saved: an exact ID match never replaces it. */
  profileChosen?: boolean;
  cacheRetention?: "none" | "short" | "long";
  name?: string;
  providerName?: string;
  prices?: PriceText;
};
export type RowError = {
  text: string;
  at: "id" | "sizes" | "model" | "price" | "reasoning" | "cache";
};

const ROW_DOT: Record<RowState | "none", { tone: StatusDotTone; readonly label: string }> = {
  none: {
    tone: "ring",
    get label() {
      return m.accountsCustomApiRowNotChecked();
    },
  },
  run: {
    tone: "busy",
    get label() {
      return m.accountsCustomApiRowChecking();
    },
  },
  ok: {
    tone: "ok",
    get label() {
      return m.accountsCustomApiRowChecked();
    },
  },
  bad: {
    tone: "danger",
    get label() {
      return m.accountsCustomApiRowFailed();
    },
  },
};

export function CustomApiFormModels({
  id,
  models,
  locked,
  busy,
  listed,
  noList,
  addedIds,
  rowErrors,
  definedModels,
  profiles,
  protocol,
  home,
  profileFailure,
  openPrice,
  addByHand,
  error,
  fetchModels,
  addListed,
  removeListed,
  changeModel,
  describeModel,
  removeModel,
  addModel,
}: {
  id: string;
  models: FormModel[];
  locked: boolean;
  busy: "" | "fetch" | "save";
  listed: CustomListedModel[] | undefined;
  noList: boolean;
  addedIds: Set<string>;
  rowErrors: Record<string, RowError>;
  definedModels: CustomFileDefinition["models"] | undefined;
  profiles: CustomCapabilityProfile[];
  protocol: CustomApiView["protocol"];
  home: string;
  profileFailure: boolean;
  openPrice: string | undefined;
  addByHand: RefObject<HTMLButtonElement | null>;
  error: ReactNode;
  fetchModels: () => void;
  addListed: (entries: CustomListedModel[]) => void;
  removeListed: (modelId: string) => void;
  changeModel: (uiId: string, change: Partial<FormModel>) => void;
  describeModel: (
    uiId: string,
    change: Pick<FormModel, "name" | "providerName" | "prices">,
  ) => void;
  removeModel: (index: number, uiId: string) => void;
  addModel: () => void;
}) {
  // A size the file leaves out stays open to type even when the rest of its definition is locked.
  return (
    <fieldset className="fm-custom-body">
      <div className="fm-custom-models">
        <div className="fm-custom-models-head">
          <span className="fm-custom-models-title">{m.accountsCustomApiModelsTitle()}</span>
          {!locked && (
            <Button
              variant="secondary"
              size="sm"
              pending={busy === "fetch"}
              pendingLabel={m.accountsCustomApiFetching()}
              disabled={busy !== ""}
              onClick={fetchModels}
            >
              {listed ? m.accountsCustomApiFetchAgain() : m.accountsCustomApiFetch()}
            </Button>
          )}
        </div>
        {noList && (
          <p className="fm-custom-hint" data-custom-no-list>
            {m.accountsCustomApiNoList()}
          </p>
        )}
        {listed && (
          <CustomListedModels
            listed={listed}
            added={addedIds}
            disabled={busy !== "" || locked}
            onAdd={addListed}
            onRemove={removeListed}
          />
        )}
        {models.length ? (
          <div className="fm-custom-rows">
            <div className="fm-custom-cols" aria-hidden="true">
              <span />
              <span>{m.accountsCustomApiModelId()}</span>
              <span>{m.accountsCustomApiContext()}</span>
              <span>{m.accountsCustomApiOutput()}</span>
              <span />
            </div>
            {models.map((model, index) => {
              const dot = ROW_DOT[model.state ?? "none"];
              const name = model.id.trim() || m.accountsCustomApiThisModelLower();
              const rowError = rowErrors[model.uiId];
              const stated = definedModels?.find((entry) => entry.id === model.id.trim());
              const sizesFailed = rowError?.at === "sizes";
              return (
                <div
                  className="fm-custom-row"
                  key={model.uiId}
                  data-custom-model-row={model.id.trim()}
                  data-state={model.state}
                >
                  <span className="fm-custom-row-dot">
                    <StatusDot
                      tone={dot.tone}
                      label={m.accountsCustomApiRowState({ name, state: dot.label })}
                      focusable
                    />
                  </span>
                  <FormInput
                    id={`${id}-model-${index}`}
                    mono
                    spellCheck={false}
                    autoComplete="off"
                    aria-label={m.accountsCustomApiModelId()}
                    invalid={rowError?.at === "id"}
                    disabled={locked}
                    value={model.id}
                    onChange={(event) => changeModel(model.uiId, { id: event.target.value })}
                  />
                  <CustomSizeFields
                    contextId={`${id}-model-${index}-context`}
                    name={name}
                    sizes={model}
                    invalid={{
                      context: sizesFailed && !model.context,
                      output: sizesFailed && (!model.output || model.output >= model.context),
                    }}
                    locked={{
                      context: locked && Boolean(stated?.context),
                      output: locked && Boolean(stated?.output),
                    }}
                    onChange={(sizes) => changeModel(model.uiId, sizes)}
                  />
                  {locked ? (
                    // Its cell stays, so the row keeps its columns.
                    <span />
                  ) : (
                    <IconButton
                      label={m.accountsCustomApiRemoveModel({ name })}
                      size={28}
                      onClick={() => removeModel(index, model.uiId)}
                    >
                      <svg
                        width="12"
                        height="12"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="1.8"
                        strokeLinecap="round"
                        aria-hidden="true"
                      >
                        <path d="M6 6l12 12M18 6L6 18" />
                      </svg>
                    </IconButton>
                  )}
                  <CustomProfileSizes
                    contextId={`${id}-model-${index}-context`}
                    name={name}
                    line={model}
                    profiles={profiles}
                    listed={listed}
                    sizesUnknown={sizesFailed}
                    onUse={(sizes) => changeModel(model.uiId, sizes)}
                  />
                  <div className="fm-custom-capabilities">
                    <CustomReasoningPicker
                      name={name}
                      model={model}
                      profiles={profiles}
                      protocol={protocol}
                      locked={locked}
                      onPick={(change) => changeModel(model.uiId, change)}
                    />
                    <CustomCacheField
                      name={name}
                      value={model.cacheRetention}
                      reasoningProfile={model.reasoningProfile}
                      profiles={profiles}
                      protocol={protocol}
                      locked={locked}
                      refused={rowError?.at === "cache" ? rowError.text : undefined}
                      onChange={(cacheRetention) => changeModel(model.uiId, { cacheRetention })}
                    />
                    <CustomReasoningRefused
                      text={rowError?.at === "reasoning" ? rowError.text : undefined}
                      locked={locked}
                      onFind={(change) => changeModel(model.uiId, change)}
                    />
                    <CustomReasoningHint {...{ model, profiles, protocol }} defined={locked} />
                    {!definedModels && (
                      <CustomListedLevels
                        model={model}
                        listed={listed}
                        profiles={profiles}
                        protocol={protocol}
                      />
                    )}
                    {model.state === "ok" && (
                      <CustomReasoningDetail way={model.statedReasoning?.discovered} />
                    )}
                    {model.state === "ok" && model.checkedOnHome && (
                      <CustomCheckedOnHome home={home} />
                    )}
                    {profileFailure && (
                      <p role="alert" className="fm-custom-hint">
                        {m.accountsCustomApiProfilesFailed()}
                      </p>
                    )}
                  </div>
                  <fieldset className="fm-custom-body" disabled={locked}>
                    <CustomModelPrice
                      idPrefix={`${id}-model-${index}`}
                      opening={openPrice !== undefined && model.id === openPrice}
                      name={model.name ?? ""}
                      providerName={model.providerName ?? ""}
                      protocol={protocol}
                      prices={model.prices}
                      invalid={rowError?.at === "price"}
                      onChange={(change) => describeModel(model.uiId, change)}
                    />
                  </fieldset>
                  {rowError && rowError.at !== "reasoning" && rowError.at !== "cache" && (
                    <p role="alert" className="fm-custom-field-error fm-custom-row-error">
                      {rowError.text}
                    </p>
                  )}
                </div>
              );
            })}
          </div>
        ) : (
          <p className="fm-custom-hint">{m.accountsCustomApiNoModels()}</p>
        )}
        {error}
        <div hidden={locked}>
          <button ref={addByHand} type="button" className="fm-custom-link" onClick={addModel}>
            {m.accountsCustomApiAddByHand()}
          </button>
        </div>
      </div>
    </fieldset>
  );
}
