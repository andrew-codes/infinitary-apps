import { expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { openDatabase } from "./db";

// A nested task write keeps its undo pages in memory, so it makes and closes
// no temporary file on the main thread, which macOS holds while it reserves
// disk space (INF-20384's measured freezes in record writes).
it("keeps a nested write's undo pages in memory on the app's own connection", () => {
  const db = openDatabase(scratchDir("infinitary-db-undo-"));
  try {
    // SQLite reads back 2 for MEMORY; 0, its build default, sends them to a file.
    expect(db.pragma("temp_store", { simple: true })).toBe(2);
  } finally {
    db.close();
  }
});
