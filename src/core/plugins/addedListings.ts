import type { AddedPanelView } from "@shared/addedItems";
import type { Card } from "@shared/cards";
import type { FmEvent } from "@shared/events";
import { said, saidLine } from "@shared/i18n/said";
import type { Listing } from "@shared/listings";
import { savedWords, withdrawnBody, withdrawnWords } from "./consentWords";
import { afterRead, turnedOn } from "./listingState";
import type { PluginRecords } from "./pluginRecords";

/**
 * What each read of the public list means for the panels and runbooks added
 * by it (docs/personal-panels.md, "Updates and withdrawals"): a newer
 * version is one Activity line and a mark on the row, and a listing
 * withdrawn as harmful stops the copy and puts up one card. Nothing here
 * fetches, adds or changes a file; Update and Remove are the installer's.
 */

/** Leads the add-plugin and decline-plugin arg of a withdrawal's card, which older windows and phones already send. */
export const WITHDRAWN_CONSENT = "withdrawn:";

export function withdrawnCardId(id: string): string {
  return `card-plugin-withdrawn-${id}`;
}

export type AddedListingsOptions = {
  records: PluginRecords;
  runbooks: {
    /** What serves changed: the runbooks' followers read again. */
    servingChanged: () => void;
    turnBackOn: (id: string) => void;
  };
  /** The item's own name, as its files give it. */
  titleOf: (id: string) => Promise<string>;
  /** The panel host's rescan, done once a stopped panel is off its rail. */
  refresh: () => Promise<void>;
  cards: {
    raise: (card: Omit<Card, "author" | "priority" | "status" | "createdAt">) => void;
    withdraw: (id: string, reason: string) => void;
  };
  broadcast: (event: FmEvent) => void;
  /** A row in Settings would read differently now. */
  changed: () => void;
};

export class AddedListings {
  constructor(private readonly options: AddedListingsOptions) {}

  /** A read of the list came in: settles once what it withdrew as harmful serves nothing. */
  async read(listings: readonly Listing[]): Promise<void> {
    const { records } = this.options;
    const byId = new Map(listings.map((one) => [one.id, one]));
    let stopped = false;
    let changed = false;
    // Written for every item before anything waits, so nothing serves while another's card is drawn.
    for (const { id, listing, listingState } of records.installed()) {
      if (!listing) continue;
      const next = afterRead(listing, listingState, byId.get(listing.id));
      if (JSON.stringify(next) === JSON.stringify(listingState)) continue;
      records.setListingState(id, next);
      changed = true;
      if (next.halt === "stopped" && listingState.halt !== "stopped") stopped = true;
    }
    if (stopped) await this.servingChanged();
    if (changed) this.options.changed();
    for (const { id } of records.installed()) await this.tell(id);
  }

  /** The owner's Turn back on, on the card or the row. */
  async turnOn(id: string): Promise<void> {
    const { records, runbooks, cards } = this.options;
    const record = records.get(id);
    if (record?.listingState.halt !== "stopped") return;
    records.setListingState(id, turnedOn(record.listingState));
    cards.withdraw(withdrawnCardId(id), "superseded");
    if (record.kind === "runbook") runbooks.turnBackOn(id);
    await this.servingChanged();
    this.options.changed();
  }

  /** The added panels as Settings, Panels lists them. */
  async panels(): Promise<AddedPanelView[]> {
    const { records, titleOf } = this.options;
    const blocked = records.blocked();
    const rows = await Promise.all(
      records.installed().map(async ({ id, kind }): Promise<AddedPanelView[]> => {
        const added = kind === "panel" ? records.view(id) : undefined;
        if (!added) return [];
        const title = await titleOf(id);
        return [{ title, added, ...(blocked.has(id) ? { policyBlocked: true } : {}) }];
      }),
    );
    return rows.flat().sort((a, b) => a.title.localeCompare(b.title));
  }

  private async servingChanged(): Promise<void> {
    this.options.runbooks.servingChanged();
    await this.options.refresh();
  }

  /** The one line about a newer version and the one card about a stop, each once. */
  private async tell(id: string): Promise<void> {
    const { records, titleOf, broadcast, cards } = this.options;
    const title = await titleOf(id);
    // Read after the wait: a Remove, an Update or a Turn back on may have come first.
    const record = records.get(id);
    if (!record?.installedAt || !record.listing) return;
    const { kind, name, listing, listingState: state } = record;
    if (state.halt === "stopped") {
      if (state.asked) return;
      cards.raise(withdrawnCard(id, { title, kind, author: name ?? id }));
      records.setListingState(id, { ...state, asked: true });
      return;
    }
    const { newer } = state;
    if (!newer || newer === listing.version || newer === state.told) return;
    records.setListingState(id, { ...state, told: newer });
    broadcast({
      type: "firstmate_note",
      ...saidLine(said("feedAddedUpdateListed", { title, version: newer })),
    });
  }
}

function withdrawnCard(
  id: string,
  item: { title: string; kind: "panel" | "runbook"; author: string },
): Omit<Card, "author" | "priority" | "status" | "createdAt"> {
  const arg = `${WITHDRAWN_CONSENT}${id}`;
  const words = withdrawnWords(item.title);
  return {
    id: withdrawnCardId(id),
    title: savedWords(words.title),
    meta: item.author,
    body: withdrawnBody(item),
    actions: [
      {
        id: "remove",
        label: savedWords(words.remove),
        variant: "danger",
        danger: true,
        default: true,
        effect: { kind: "host", op: "decline-plugin", arg },
      },
      {
        id: "turn-on",
        label: savedWords(words.turnOn),
        variant: "secondary",
        effect: { kind: "host", op: "add-plugin", arg },
      },
    ],
  };
}
