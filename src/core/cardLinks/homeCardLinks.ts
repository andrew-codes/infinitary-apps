import { readFileSync } from "node:fs";
import { hostname, userInfo } from "node:os";
import { join } from "node:path";
import type { Card } from "@shared/cards";
import { isAlphaVersion } from "@shared/semver";
import type { CoreEventSink } from "../events";
import { cardConsents } from "../orchestrator/automaticChoice";
import { type AppPaths, crewmateCardPicturesDir } from "../paths";
import type { ManagedPolicyOwner } from "../policy/managedPolicy";
import { type CardRowEnding, declaredChoice } from "../storage/cardRowEnding";
import type { AppDatabase } from "../storage/db";
import type { TaskService } from "../tasks/taskService";
import { CardLinkInput } from "./cardLinkInput";
import { CardLinkInputStore } from "./cardLinkInputStore";
import { CardLinkStore } from "./cardLinkStore";
import { CardLinks } from "./cardLinks";
import type { LinkPreviewDrawer } from "./linkPreview";
import { SHARE_SERVICE_ADDRESS, ShareServiceClient } from "./shareService";

/** The account name on this computer, which a card's words may hold outside a path; none when the system has none. */
function accountName(): string | undefined {
  try {
    return userInfo().username;
  } catch {
    return undefined;
  }
}

/**
 * What a shared card's link says answered it: the label of the button the
 * captain or the app chose, none for any other ending, even one whose
 * reason is spelled like one of its ids; undefined while it is open.
 */
export function answeredWithOf(
  ending: CardRowEnding | undefined,
  actions: Card["actions"],
): { said?: string } | undefined {
  if (ending === undefined) return undefined;
  const id = declaredChoice(ending, actions, ["captain", "host"]);
  const said = actions.find((one) => one.id === id)?.label;
  return said ? { said } : {};
}

/**
 * Cards shared as links on the first mate's computer, started once at boot (docs/card-links.md), and what came in from
 * them, read only by the author's windows (`CardLinkInput`).
 */
export function startHomeCardLinks(options: {
  db: AppDatabase;
  paths: AppPaths;
  emit: CoreEventSink;
  policy: Pick<ManagedPolicyOwner, "current" | "subscribe">;
  tasks: Pick<TaskService, "get">;
  card: (cardId: string) => Card | undefined;
  /** How a card's row ended (`CardStore.ending`); undefined while it is open. */
  ending: (cardId: string) => CardRowEnding | undefined;
  homeKey: () => string;
  computerNames: () => string[];
  /** The running build's version; an alpha version (`isAlphaVersion`) reads the share service's alpha open. */
  version: string;
  /** Create link made a new link (`CardLinksDeps.created`). */
  created: () => void;
  /** The host's drawer of a link's own preview (`HostCapabilities.linkPreview`). */
  drawer?: LinkPreviewDrawer;
  /** A stand-in share service's address, read only in an unpackaged build (`standIns.ts`). */
  serviceAddress?: string;
}): { cardLinks: CardLinks; cardLinkInput: CardLinkInput } {
  const store = new CardLinkStore(options.db);
  const client = new ShareServiceClient(options.serviceAddress ?? SHARE_SERVICE_ADDRESS, fetch);
  const input = new CardLinkInput({
    store: new CardLinkInputStore(options.db),
    links: store,
    client,
    cardKept: (cardId) => options.card(cardId) !== undefined,
    now: Date.now,
    emit: (counts) => options.emit("inf:card-link-input", counts),
  });
  const links = new CardLinks({
    store,
    client,
    channel: isAlphaVersion(options.version) ? "alpha" : "stable",
    card: options.card,
    answeredWith: (cardId) =>
      answeredWithOf(options.ending(cardId), options.card(cardId)?.actions ?? []),
    consentOn: (card) => {
      const record = card.taskId ? options.tasks.get(card.taskId) : undefined;
      const { allowance, validationDecision } = cardConsents(record?.delivery, card.id);
      return allowance || validationDecision;
    },
    disabled: () => options.policy.current().effective.disableCardSharing,
    homeKey: options.homeKey,
    computerNames: () => {
      const account = accountName();
      return [
        ...options.computerNames(),
        hostname().replace(/\.local\.?$/i, ""),
        ...(account ? [account] : []),
      ];
    },
    readFile: (taskId, fileName) => {
      try {
        return readFileSync(join(crewmateCardPicturesDir(options.paths, taskId), fileName));
      } catch {
        return undefined;
      }
    },
    ...(options.drawer ? { drawer: options.drawer } : {}),
    now: Date.now,
    emit: (view) => {
      options.emit("inf:card-links", view);
      // A link made, ended or forgotten opens or closes its owner connection.
      input.sync();
    },
    created: options.created,
    shared: (row, copy) => input.shared(row, copy),
    cardsGone: () => input.forgetGoneCards(),
  });
  options.policy.subscribe(() => options.emit("inf:card-links", links.view()));
  input.sync();
  return { cardLinks: links, cardLinkInput: input };
}
