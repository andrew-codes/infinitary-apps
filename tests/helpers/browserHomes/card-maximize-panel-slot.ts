import { CardService } from "../../../src/core/orchestrator/cardService";
import { resolveFirstmateCardId } from "../../../src/core/pi/cardTool";
import { CardStore } from "../../../src/core/storage/cardStore";
import { openDatabase } from "../../../src/core/storage/db";
import { TaskService } from "../../../src/core/tasks/taskService";
import type { HomeRead } from "../browserFreshHome";

const ID = "slot-maximize";

export const asked: HomeRead[] = [["inf:cards:thread", [resolveFirstmateCardId(ID)]]];

type Words = { title: string; body: string };

/** One Full first mate note, put up through the card service as the host puts a card up. */
export default function seed(userDataDir: string, { title, body }: Words): void {
  const db = openDatabase(userDataDir);
  try {
    const service = new CardService({
      now: () => Date.now(),
      tasks: new TaskService({ db, strict: true }),
      cardStore: new CardStore(db),
      syncCaptainGate: () => {},
      closeAnsweredTask: () => false,
      settleFacts: () => undefined,
      followupNotice: () => undefined,
      broadcastCrewCounts: () => {},
      broadcastEvent: () => {},
      broadcastCards: () => {},
    });
    try {
      service.addFirstmateCard({ id: ID, title, body, width: "full", actions: [] });
      service.closeOut({ kind: "firstmate" }, "turn-end");
    } finally {
      service.dispose();
    }
  } finally {
    db.close();
  }
}
