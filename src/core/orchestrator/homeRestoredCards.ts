import type { Card } from "@shared/cards";
import type { Inbox } from "../integrations/providers/inbox";
import { tellMemoryStop } from "../memoryStop";
import type { RunNote } from "../runNote";
import type { CrewSupervisor } from "./crewSupervisor";

/**
 * What a start does to the card stack it restored: takes down a card an
 * earlier version raised, keeps old cards from pinging again, and raises the
 * notes about the last run and the inbox's old name.
 */
export function settleRestoredCards({
  supervisor,
  notifier,
  runNote,
  homeName,
  integrationInbox,
}: {
  supervisor: Pick<CrewSupervisor, "cards">;
  notifier: { observe: (cards: Card[]) => void };
  runNote: Pick<RunNote, "previous">;
  homeName: () => string;
  integrationInbox: Pick<Inbox, "warnOldNameThrough">;
}): void {
  // The microphone note an earlier version raised on the first hold to talk
  // is a line under the input now (docs/composer.md, "Voice"); one still on
  // the stack comes down.
  supervisor.cards.hostCards.withdrawHostCard(
    "card-voice-mic-primer",
    "microphone line under the input",
  );
  // Seed the notifier with the restored stack: cards surviving a restart are
  // old news, and only cards born after this moment ping.
  notifier.observe(supervisor.cards.ended.stack());
  // Why the run before this one ended, when Linux stopped it for memory (docs/helper/memory-guard.md).
  void tellMemoryStop({
    previous: runNote.previous,
    computer: homeName,
    addNote: (...note) => supervisor.cards.hostCards.addSystemNoteCard(...note),
  });
  // The old name's warning card, once per folder (docs/integrations.md, "The inbox").
  integrationInbox.warnOldNameThrough((card) => supervisor.cards.hostCards.raiseHostCard(card));
}
