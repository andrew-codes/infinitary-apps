import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { cardPictureFiles } from "@shared/cardPictures";
import type { Card } from "@shared/cards";
import { type MessageFile, overflowFilePath } from "../overflow";
import type { TaskRecord } from "../storage/taskRecords";
import type { CardService } from "./cardService";
import type { CrewSupervisorOptions } from "./crewSupervisorOptions";
import type { PlanCritiqueFacts } from "./planCritiqueWords";

/** The name the plan card goes by in the critic's hand-over folder. */
export const PLAN_CARD_FILE = "plan-card.html";

/**
 * What a plan critique reads (#426): the plan card as the captain sees it,
 * kept whole as a file its start hands over to the critic's computer, as a
 * message's file is, or carried in the brief when it cannot be kept; the
 * captain's words and the card's thread; the planner's report, and its task
 * key, whose record names its evidence folder. Never the planner's session.
 * A first mate's start keeps its user words only when they are not the
 * plan's own, which the brief already serves.
 */
export function critiqueFacts(
  options: Pick<CrewSupervisorOptions, "paths">,
  cards: Pick<CardService, "thread">,
  planner: TaskRecord,
  card: Card,
  pressWords: string | undefined,
  startWords?: string,
): { facts: PlanCritiqueFacts; files: MessageFile[] } {
  const { served, files } = handedCard(options, card, PLAN_CARD_FILE);
  const thread = threadLines(cards, card.id);
  const userWords = planner.intent?.userWords ?? "";
  const started = startWords?.trim();
  return {
    facts: {
      planTitle: planner.title,
      plannerKey: planner.key || planner.id,
      goal: planner.intent?.goal?.trim() || planner.goal?.trim() || planner.title,
      userWords,
      ...(started && started !== userWords.trim() ? { startWords: started } : {}),
      ...(pressWords?.trim() ? { pressWords: pressWords.trim() } : {}),
      thread,
      card: served,
      plannerReport: planner.outcome ?? "",
    },
    files,
  };
}

/** A card's thread so far as a brief lists it, oldest first, one line each. */
export function threadLines(cards: Pick<CardService, "thread">, cardId: string): string[] {
  return cards
    .thread(cardId)
    .messages.filter((message) => message.text.trim())
    .map((message) => `- ${message.who}: ${message.text.trim().replace(/\s+/g, " ")}`);
}

/**
 * A card as the captain sees it for another model to read: kept whole as a
 * file its start hands over under `name`, or its body when it cannot be kept.
 */
export function handedCard(
  options: Pick<CrewSupervisorOptions, "paths">,
  card: Pick<Card, "id" | "title" | "body">,
  name: string,
): { served: { file: string } | { body: string }; files: MessageFile[] } {
  const pictures = cardPictureFiles(card.body, options.paths.crewmatesDir);
  const page = `<h1>${escapeHtml(card.title)}</h1>\n${pictures.body}`;
  const kept = keptCard(card.id, page, name);
  return kept ? { served: { file: name }, files: [kept] } : { served: { body: page }, files: [] };
}

function keptCard(cardId: string, page: string, name: string): MessageFile | undefined {
  const sha256 = createHash("sha256").update(page).digest("hex");
  const path = overflowFilePath(
    name.replace(/\.html$/, ""),
    `${cardId.replace(/[^A-Za-z0-9_-]/g, "-")}-${sha256.slice(0, 12)}`,
  );
  try {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, page, "utf8");
  } catch {
    // A card that cannot be kept rides in the brief whole.
    return undefined;
  }
  return { kind: "text", name, path, bytes: Buffer.byteLength(page), sha256 };
}

function escapeHtml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}
