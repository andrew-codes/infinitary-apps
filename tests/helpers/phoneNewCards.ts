import type { Core } from "@core/index";
import { keepLateFont } from "./phoneLateFontCards";

/** Puts up new first mate cards with these titles on an emptied stack, as the first mate's turn ends. */
async function putUp(
  core: Core,
  titles: string[],
  id: (index: number) => string,
  firstBody = "",
): Promise<void> {
  for (const card of core.services.supervisor.cards.snapshot())
    await core.dispatch(
      card.noteDone && !card.noteDone.closesTask ? "inf:cards:note-done" : "inf:cards:close",
      [card.id],
    );
  titles.forEach((title, index) => {
    core.services.supervisor.addFirstmateCard({
      id: id(index),
      title,
      body: `<p>${title}.</p>${index === 0 ? firstBody : ""}`,
      actions: [],
    });
  });
  core.services.supervisor.cards.closeOut({ kind: "firstmate" }, "turn-end");
}

/** The test home's new cards for "N new" (INF-4541's pager ring, INF-7399's walk) and its switch that refuses
 * sightings. A later round names its cards anew: a closed note is never raised again under its own id. */
export function phoneNewCards(core: Core) {
  /** INF-7399: while on, the home answers each current-update sighting with an error, as a computer that does not
   * take it would, so the phone's card stays new. */
  let refusesSeen = false;
  /** The cards whose sighting reached the home, taken or refused: the phone sends one only once the card drew while
   * shown at rest, a signal the walk reads in place of XCTest's slow reading of the card's web body (INF-1927). */
  const sighted = new Set<string>();
  return {
    refuse(channel: string, args: unknown): void {
      if (channel !== "inf:cards:seen-update") return;
      if (Array.isArray(args) && typeof args[0] === "string") sighted.add(args[0]);
      if (refusesSeen) throw new Error("This test home does not take the sighting");
    },
    async command(command: string, body: string): Promise<unknown> {
      const asked = (body ? JSON.parse(body) : {}) as {
        round?: number;
        refuse?: boolean;
        slowFirst?: boolean;
      };
      const round = asked.round ?? 1;
      switch (command) {
        case "POST pager-ring-fixture": {
          // INF-4541: three new cards, so "N new" shows each in turn and the chevrons go round past either end.
          const titles = ["Tide table for Friday", "Crane booking moved", "Harbour fees paid"];
          await putUp(core, titles, (index) =>
            round === 1 ? `ring-${index + 1}` : `ring-${round}-${index + 1}`,
          );
          return { titles };
        }
        case "POST new-cards-fixture": {
          // INF-7399: four new cards, so "N new" shows the other three in turn.
          const titles = [
            "Alpha tide note",
            "Bravo crane note",
            "Charlie fees note",
            "Delta pilot note",
          ].map((title) => `${title} ${round}`);
          // A phone draws a body only once the typeface its words use has loaded, so a walk that holds
          // `inf:cards:typeface` decides when the slow first card draws, however slow the machine is.
          const slow = asked.slowFirst ? keepLateFont(core, "new-cards") : "";
          await putUp(core, titles, (index) => `new-cards-${round}-${index + 1}`, slow);
          return { titles };
        }
        case "POST refuse-seen":
          refusesSeen = asked.refuse === true;
          return { refusing: refusesSeen };
        case "GET new-cards-state": {
          // The titles the computer holds as seen at their current update, and those whose sighting reached it.
          const cards = core.services.supervisor.cards.snapshot();
          return {
            seen: cards.filter((card) => card.currentUpdateSeen === true).map((card) => card.title),
            sighted: cards.filter((card) => sighted.has(card.id)).map((card) => card.title),
          };
        }
        default:
          return undefined;
      }
    },
  };
}
