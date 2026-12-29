import type { AppDatabase } from "./db";

/** One step of the saved database's history: SQL text, or a function when the step reads and maps rows. */
export type Migration = string | ((db: AppDatabase, fresh: boolean) => void);
