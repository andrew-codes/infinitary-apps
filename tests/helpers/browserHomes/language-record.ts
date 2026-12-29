import { createHash } from "node:crypto";
import { cardFileId, cardFileStoredName } from "@shared/cardFiles";
import { CardStore } from "../../../src/core/storage/cardStore";
import { openDatabase } from "../../../src/core/storage/db";
import seedRecord from "./record-card-kinds";

export { asked } from "./record-card-kinds";

/** The on-request record stays out of startup recovery. Its chart opens the Files tab. */
export default function seed(userDataDir: string) {
  seedRecord(userDataDir);
  const db = openDatabase(userDataDir);
  try {
    const taskId = "record-card-kinds";
    const name = "soundings.csv";
    const sha256 = createHash("sha256").update(name).digest("hex");
    const id = cardFileId(taskId, sha256);
    const cards = new CardStore(db);
    cards.upsert({
      id: "chart",
      taskId,
      title: "Harbour chart",
      author: "firstmate",
      priority: 50,
      meta: "harbour",
      body: "<p>The soundings are ready.</p>",
      status: "ready",
      createdAt: Date.now() - 3600000,
      actions: [],
      files: [{ id, name, bytes: 523144, sha256, path: `/kept/${cardFileStoredName(id)}` }],
    });
    cards.resolve("chart", "close");
  } finally {
    db.close();
  }
}
