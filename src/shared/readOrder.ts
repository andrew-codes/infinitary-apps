/** A pending answer absorbs a foldable delta, but never erases an independent invalidation. */
export const readOrder = {
  clean: { invalidate: "again", folded: "clean", gap: "again" },
  again: { invalidate: "again", folded: "again", gap: "again" },
} as const;

type Slot = { order: keyof typeof readOrder; done: Promise<void>; read: () => Promise<void> };

/** One drain per resource. Clearing the slot and checking for more work must be one synchronous step. */
export class ReadDrain {
  private readonly active = new Map<string, Slot>();

  run(key: string, read: () => Promise<void>, join = true): Promise<void> {
    const held = this.active.get(key);
    if (held) {
      held.read = read;
      held.order = readOrder[held.order].invalidate;
      return join ? held.done : Promise.resolve();
    }
    let begin!: () => void;
    const promise = new Promise<void>((resolve, reject) => {
      begin = () => {
        void drain().then(resolve, reject);
      };
    });
    const slot: Slot = { order: "clean", done: promise, read };
    this.active.set(key, slot);
    const drain = async () => {
      try {
        do {
          slot.order = "clean";
          await slot.read();
        } while (this.active.get(key)?.order === "again");
      } finally {
        this.active.delete(key);
      }
    };
    begin();
    return promise;
  }
}
