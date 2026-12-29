import type { AssistantMessageEvent } from "@earendil-works/pi-ai";
import { type CrewSpeed, type SpeedSelection, tierConfirmsSpeed } from "@shared/crewSpeed";
import { type SpeedOffer, speedOfferFor } from "@shared/providers";
import type { SessionSpec } from "../session/session";
import { type CrewTurn, crewFacade } from "./crewFacade";
import type { ModelRuntime } from "./types";

/** No inference from a plan label or model name, and never change the account/model. */
export function speedSelection(
  requested: CrewSpeed,
  capabilities: readonly CrewSpeed[] | undefined,
): SpeedSelection {
  if (requested === "standard" || capabilities?.includes(requested))
    return { requested, sent: requested };
  return {
    requested,
    sent: "standard",
    reason: capabilities
      ? "this account does not offer that speed for this model"
      : "speed availability for this account and model is unknown or out of date",
  };
}

/** The speed a reply's tier stands for under this offer; a tier the offer never sends is none. */
export function speedOfServedTier(offer: SpeedOffer, tier: string): CrewSpeed | undefined {
  return (Object.entries(offer.tiers) as [CrewSpeed, string][]).find(
    ([, value]) => value === tier,
  )?.[0];
}

const TIER_REFUSAL_CODES = [
  "service_tier_not_supported",
  "service_tier_unavailable",
  "invalid_service_tier",
];

/** A per-session facade: sharing an account runtime never shares a crew policy with the seat. */
export function speedRuntime(
  runtime: ModelRuntime,
  spec: SessionSpec,
  capabilities: (
    accountId: string | undefined,
    modelId: string,
  ) => readonly CrewSpeed[] | undefined | Promise<readonly CrewSpeed[] | undefined>,
  /** A confirmed reply to a faster request, under an offer whose availability is its replies. */
  onServed?: (accountId: string, modelId: string, speed: CrewSpeed) => void,
): ModelRuntime {
  let lastDecision = "";
  let lastConfirmed = "";
  return crewFacade(runtime, (model) => {
    const offer = speedOfferFor(model.provider);
    if (!offer) return undefined;
    return (async (): Promise<CrewTurn> => {
      const ref = { provider: model.provider, id: model.id };
      let requested: CrewSpeed = "standard";
      let unavailable = false;
      try {
        requested = (await spec.speed?.requested(ref)) ?? "standard";
      } catch {
        unavailable = true;
      }
      const accountId = spec.binding.accountId;
      let offered: readonly CrewSpeed[] | undefined;
      if (requested !== "standard" && offer.availability === "replies") offered = offer.speeds;
      else if (requested !== "standard") {
        try {
          offered = await capabilities(accountId, model.id);
        } catch {
          /* An unreadable capability is unknown, never a request failure. */
        }
      }
      let selection = speedSelection(requested, offered);
      if (unavailable)
        selection = {
          requested: "standard",
          sent: "standard",
          reason: "the saved speed choice could not be read",
        };
      const record = () => {
        const decision = JSON.stringify([
          model.id,
          selection.requested,
          selection.sent,
          selection.reason,
        ]);
        if (selection.confirmed) {
          const key = `${decision}:${selection.confirmed}`;
          if (key === lastConfirmed) return;
          lastConfirmed = key;
        } else {
          if (decision === lastDecision) return;
          lastDecision = decision;
          lastConfirmed = "";
        }
        const label = { ...ref, name: model.name };
        spec.speed?.record(label, selection);
      };
      record();
      return {
        rewrite: (body) => ({
          ...body,
          service_tier: offer.tiers[selection.sent] ?? offer.tiers.standard,
        }),
        observe: (data, attempt) => {
          const event = asRecord(data);
          const response = asRecord(event?.response);
          const error = asRecord(response?.error) ?? asRecord(event?.error) ?? event;
          // Only an explicit tier refusal before any output permits another request.
          // Network failures and unknown provider errors never replay work.
          if (
            offer.refusal === "stream-code" &&
            (event?.type === "error" || event?.type === "response.failed") &&
            TIER_REFUSAL_CODES.includes(String(error?.code))
          )
            attempt.refusal = true;
          if (
            (event?.type === "response.completed" || event?.type === "response.done") &&
            typeof response?.service_tier === "string" &&
            tierConfirmsSpeed(offer, response.service_tier)
          ) {
            selection = { ...selection, confirmed: response.service_tier };
            record();
            const speed = speedOfServedTier(offer, response.service_tier);
            if (
              offer.availability === "replies" &&
              selection.sent !== "standard" &&
              accountId &&
              speed
            )
              onServed?.(accountId, model.id, speed);
          }
        },
        refused: (error, attempt) =>
          selection.sent !== "standard" &&
          (attempt.refusal ||
            // xAI refuses a tier it does not know with an HTTP 4xx before the
            // stream opens, its body naming the field (INF-13278 measured 422).
            (offer.refusal === "http-body" &&
              attempt.status !== undefined &&
              attempt.status >= 400 &&
              attempt.status < 500 &&
              error.errorMessage?.includes("service_tier") === true)),
        // Pi's rates do not price Codex subscription acceleration. Retain tokens, not misleading dollar estimates.
        shown: (event) => {
          if (
            !offer.keepsCostEstimate &&
            (selection.sent !== "standard" ||
              selection.confirmed === "ultrafast" ||
              selection.confirmed === "priority")
          )
            hideCost(event);
        },
        fallBack: () => {
          selection = {
            requested,
            sent: "standard",
            reason: "the provider explicitly refused the faster speed before producing output",
          };
          record();
        },
      };
    })();
  });
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : undefined;
}
function hideCost(event: AssistantMessageEvent): void {
  const message =
    event.type === "done"
      ? event.message
      : event.type === "error"
        ? event.error
        : "partial" in event
          ? event.partial
          : undefined;
  if (message?.usage)
    message.usage.cost = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 };
}
