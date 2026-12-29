import type { Core } from "@core/index";
import * as m from "@shared/i18n/messages.generated";
import { CLUB_DESK_NAME, CLUB_DESK_NINE } from "../e2e/scenarios/clubDesk";
import type { StandInCall } from "../e2e/scenarios/mcpNotes";
import { clearPhoneCards } from "./phoneCrewCards";

/**
 * INF-18817's approved plan: the first mate's waiting calls to one
 * connection on one approval card, eight at first; a ninth joins while the
 * card is read. The calls are the desktop journey's own
 * (`integration-joined-asks.spec.ts`) and nothing answers a press on them.
 */
function ask(core: Core, call: StandInCall, n: number): string {
  return core.services.supervisor.integrationAsks.askIntegrationForFirstmate({
    id: `ia-phone-desk-${n}`,
    kind: "integration",
    by: "firstmate",
    integration: "mcp-club-desk",
    connection: "mcp-club-desk#1",
    place: CLUB_DESK_NAME,
    action: call.action,
    effect: "changes",
    signature: `${call.action}:changes`,
    reason: call.reason,
    input: JSON.stringify(call.input),
    at: Date.now(),
  });
}

/** Answers the card's title and the reason of a row well below its first screen. */
export async function raiseApprovalCard(core: Core): Promise<{ title: string; reading: string }> {
  await clearPhoneCards(core);
  const first = CLUB_DESK_NINE.slice(0, 8);
  const ids = first.map((call, n) => ask(core, call, n + 1));
  const { cards } = core.services.supervisor;
  cards.flushBroadcast();
  return { title: cards.get(ids[0] ?? "")?.title ?? "", reading: first[5]?.reason ?? "" };
}

/** The ninth call joins; answers the card's new title and the tag on the joined row. */
export function joinApprovalCard(core: Core): { title: string; joined: string } {
  const id = ask(core, CLUB_DESK_NINE[8] as StandInCall, 9);
  const { cards } = core.services.supervisor;
  cards.flushBroadcast();
  return { title: cards.get(id)?.title ?? "", joined: m.secretsRowsJoined() };
}
