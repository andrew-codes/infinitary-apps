import type { Core } from "@core/index";
import { clearPhoneCards } from "./phoneCrewCards";

/** INF-3296: seeds the two cards of the `cards-notes` phone journey part, and answers the words it presses. */
export async function seedNoteCards(core: Core) {
  await clearPhoneCards(core);
  // INF-4353: a card shown before the notes card, so the notes card's body first draws beside it, kept loaded
  // with no pane, and shows only once the pager moves to it. Like the notes card it asks a choice, so the
  // stack's order (priority, then oldest) puts it first.
  const lead = "The harbour survey is booked";
  const leadLine = "The survey boat leaves on Monday.";
  core.services.supervisor.addFirstmateCard({
    id: "phone-notes-lead",
    title: lead,
    body: `<p>${leadLine}</p>`,
    actions: [
      { id: "keep", label: "Keep Monday", default: true },
      { id: "move", label: "Move to Tuesday" },
    ],
  });
  const title = "The release window moves to Thursday";
  const part = "The release window moves to Thursday, after the long check finishes.";
  const words = "Four builds wait in the test line behind one long check.";
  // Words in no paragraph or list item: a boxed row's and a fold's title.
  const row = "Builds waiting for the check";
  const fold = "Why one long check holds four builds back";
  const id = core.services.supervisor.addFirstmateCard({
    id: "phone-notes",
    title,
    body: `<p>${part}</p><p>${words}</p><ul><li>The notes for the release are ready.</li><li>Nothing else waits.</li></ul><div class="inf-panel"><div class="inf-row"><span><strong>${row}</strong></span><span class="inf-mono">4</span></div></div><details><summary>${fold}</summary><p>They share one test line.</p></details>`,
    actions: [
      { id: "wait", label: "Wait for Thursday", default: true },
      { id: "now", label: "Release today" },
    ],
  });
  core.services.supervisor.cards.closeOut({ kind: "firstmate" }, "turn-end");
  core.services.supervisor.cards.flushBroadcast();
  return { id, lead, leadLine, title, part, words, row, fold };
}
