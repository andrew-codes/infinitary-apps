import type { TaskRecord } from "./taskRecordTypes";

/** Records a reader already holds, looked up by id when one is asked for. */
export type HeldRecords = { get(id: string): TaskRecord | undefined };

/**
 * The task records one synchronous read shares (`TaskStore.readProjection`):
 * each it read, and those its callers already hold. A held set is asked when
 * a record is wanted, so a board of thousands of rows costs a push only the
 * rows its reads name. What the read itself found wins over a held set, and a
 * write empties both.
 */
export class ProjectedRecords {
  private readonly found = new Map<string, TaskRecord | undefined>();
  private held: HeldRecords[] = [];

  get(id: string): TaskRecord | undefined {
    if (this.found.has(id)) return this.found.get(id);
    for (const records of this.held) {
      const record = records.get(id);
      if (record) return record;
    }
    return undefined;
  }

  /** Whether `get` answers for this id: an id read and found missing counts. */
  has(id: string): boolean {
    return this.found.has(id) || this.get(id) !== undefined;
  }

  set(id: string, record: TaskRecord | undefined): void {
    this.found.set(id, record);
  }

  hold(records: HeldRecords): void {
    this.held.push(records);
  }

  clear(): void {
    this.found.clear();
    this.held = [];
  }
}
