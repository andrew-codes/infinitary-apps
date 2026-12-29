import { createHash } from "node:crypto";
import type { PanelOffer, StoreValue } from "@shared/personal/contracts";
import { offerInputCheck } from "@shared/plugins/panelOffers";
import { ANSWER_CHANGED, actionWatchEvent, lookAtAction } from "../answerWatch";
import {
  type IntegrationActionSpec,
  type IntegrationAnswer,
  type IntegrationBinding,
  type IntegrationConnection,
  IntegrationOutcomeUnknown,
} from "../binding";

/**
 * The person's own panels as integrations (docs/integrations.md, "A panel's
 * own actions"): one connection for each panel whose manifest offers
 * actions, holding those actions and no other. A call runs the action in the
 * panel's own process, so the panel's code stays the one writer of its
 * store; the binding holds neither the store nor the module.
 */

/** One panel that offers something, as its host knows it now. */
export type OfferingPanel = {
  id: string;
  title: string;
  offers: readonly PanelOffer[];
  /** Why none of its actions can run right now, in words for the caller; absent while they can. */
  unavailable?: string;
};

/** The panels' host, which alone runs their code (`PersonalExtensions`). */
export type OfferingPanels = {
  offering: () => readonly OfferingPanel[];
  /**
   * Run one offered action, checked again as it stands: a panel that cannot
   * run it, or no longer offers it, refuses with words and starts nothing.
   */
  runOffer: (id: string, action: string, input: unknown) => Promise<OfferRun>;
};

/**
 * How a run ended: `refused` ran nothing or the action itself failed, whose
 * own words are then `said` and end `refused` after the app's
 * (`IntegrationAnswer.said`); `lost` is a process that ended under it, so
 * what it wrote is not known.
 */
export type OfferRun =
  | { value: unknown }
  | { refused: string; invalid?: true; said?: string }
  | { lost: string };

/** Words a panel holds, which its code may have read from anywhere: fenced, and kept no days. */
export const PANEL_FENCE = "panel-data";

/** A label kept for a while, with its days (`IntegrationConnection.kept`). */
export type KeptPanelWords = { label: string; days: number; what: string };

/** A panel's action has no time limit of its own, so a caller stops waiting here. */
export const PANEL_OFFER_WAIT_MS = 120_000;

const WATCH_EVERY_MINUTES = 5;
const ID_PREFIX = "panel-";
const ID_MAX = 48;

/** The connection's id for a panel; one too long for it keeps a hash, so two never share one. */
export function panelConnectionId(panel: string): string {
  const id = `${ID_PREFIX}${panel}`;
  if (id.length <= ID_MAX) return id;
  const hash = createHash("sha256").update(panel).digest("hex").slice(0, 8);
  // A panel's id never holds two hyphens in a row, so no short id reads as this one.
  return `${id.slice(0, ID_MAX - hash.length - 2).replace(/-+$/, "")}--${hash}`;
}

export function isPanelConnectionId(id: string): boolean {
  return id.startsWith(ID_PREFIX);
}

/** `add_meal` as Settings and the approval card name it: Add meal. */
function offerLabel(id: string): string {
  const words = id.replaceAll("_", " ").trim();
  return `${words.charAt(0).toUpperCase()}${words.slice(1)}`;
}

export type PanelOffersOptions = {
  /** The panels' host; undefined until it has started. */
  panels: () => OfferingPanels | undefined;
  /**
   * The kept kind whose words this panel has read, the shortest-kept of
   * them: its answers may repeat them, so they go when that kind's do.
   */
  keptFor?: (panel: string) => KeptPanelWords | undefined;
  /** How long a caller waits; `PANEL_OFFER_WAIT_MS` unless a test shortens it. */
  waitMs?: number;
};

export function panelOffersIntegration(options: PanelOffersOptions): IntegrationBinding {
  // Each schema is converted once while its offer stands, since every read of the rows asks.
  const checks = new WeakMap<PanelOffer, IntegrationActionSpec>();
  const specOf = (offer: PanelOffer): IntegrationActionSpec => {
    const known = checks.get(offer);
    if (known) return known;
    const spec: IntegrationActionSpec = {
      name: offer.id,
      label: offerLabel(offer.id),
      effect: offer.effect,
      description: offer.description,
      input: offerInputCheck(offer.input),
      schema: offer.input as Record<string, StoreValue>,
    };
    checks.set(offer, spec);
    return spec;
  };
  const watchOf = (panel: OfferingPanel) =>
    // Declared while the panel is stopped too, so a rule on it hears why its look failed.
    actionWatchEvent(panel.offers.map(specOf), { every: WATCH_EVERY_MINUTES });

  const connection = (panel: OfferingPanel): IntegrationConnection => {
    const watch = watchOf(panel);
    const kept = options.keptFor?.(panel.id);
    const { unavailable } = panel;
    return {
      id: panelConnectionId(panel.id),
      account: null,
      service: { key: panel.id },
      health: "ok",
      name: panel.title,
      about:
        // i18n-exempt: words served to the first mate and the crew, which stay English
        `One of the captain's own panels: each action runs in the panel's own background code, which keeps what the panel shows.${unavailable ? ` ${unavailable}` : ""}`,
      actions: panel.offers.map((offer) =>
        unavailable ? { ...specOf(offer), unavailable } : specOf(offer),
      ),
      ...(watch ? { events: [watch] } : {}),
      fence: kept?.label ?? PANEL_FENCE,
      ...(kept ? { kept: { days: kept.days, what: kept.what } } : {}),
    };
  };

  const panelOf = (id: string): OfferingPanel | undefined =>
    options
      .panels()
      ?.offering()
      .find((panel) => panelConnectionId(panel.id) === id);

  const run = async (id: string, action: string, input: unknown): Promise<IntegrationAnswer> => {
    const host = options.panels();
    const panel = panelOf(id);
    if (!host || !panel)
      // i18n-exempt: words served to the first mate and the crew, which stay English
      return { text: "Not run: that panel offers nothing right now.", refused: "refused" };
    const ended = await waited(
      host.runOffer(panel.id, action, input),
      options.waitMs ?? PANEL_OFFER_WAIT_MS,
    );
    if ("lost" in ended) throw new IntegrationOutcomeUnknown(ended.lost);
    if ("refused" in ended)
      return {
        text: ended.refused,
        refused: ended.invalid ? "invalid" : "refused",
        ...(ended.said ? { said: ended.said } : {}),
      };
    return { text: answerText(ended.value) };
  };

  return {
    kind: "panel",
    panels: true,
    connections: () => (options.panels()?.offering() ?? []).map(connection),
    look: (id, event, cursor, filter) => {
      const panel = panelOf(id);
      if (event !== ANSWER_CHANGED || !panel)
        // i18n-exempt: a failed look's reason, served to the first mate
        throw new Error("That panel offers nothing to watch right now.");
      return lookAtAction(
        watchOf(panel),
        (action, input) => run(id, action, input),
        cursor,
        filter,
      );
    },
    check: async () => {},
    remove: () => {},
    call: (id, action, input) => run(id, action, input),
  };
}

/** What an action answered, as its caller reads it: text as it is, anything else as JSON. */
function answerText(value: unknown): string {
  if (typeof value === "string" && value.trim() !== "") return value;
  // i18n-exempt: words served to the first mate and the crew, which stay English
  if (value === undefined || value === null || value === "") return "Done. It answered nothing.";
  return JSON.stringify(value);
}

async function waited(run: Promise<OfferRun>, ms: number): Promise<OfferRun> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<OfferRun>((resolve) => {
    timer = setTimeout(
      () =>
        resolve({
          // i18n-exempt: words served to the first mate and the crew, which stay English
          lost: `the panel's action had not answered after ${Math.round(ms / 1000)} seconds, and may still be running.`,
        }),
      ms,
    );
  });
  try {
    return await Promise.race([run, late]);
  } finally {
    clearTimeout(timer);
  }
}
