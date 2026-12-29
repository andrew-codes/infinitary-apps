import type { LoadStopCause } from "@shared/load";
import type { ComputerResourcesView } from "@shared/resources";

const ONCE_PREFIX = "load-line-stopped:";

/**
 * Tells the person once, in Activity, that a computer's heavy-run line stopped
 * and why (#1536): once per stop, by the computer and when its line stopped,
 * across restarts of the home. The line itself starts runs again once its
 * holds save; nothing here acts on the line.
 */
export class LineStoppedNotice {
  private readonly told = new Set<string>();

  constructor(
    private readonly options: {
      /** Records the once-name; false when it was already recorded, across restarts. */
      remember: (once: string) => boolean;
      activity: (facts: { label: string; cause: LoadStopCause }) => void;
    },
  ) {}

  observe(view: ComputerResourcesView): void {
    for (const { computerId, label, load } of view.computers) {
      const stopped = load?.stopped;
      if (!stopped) continue;
      const once = `${ONCE_PREFIX}${computerId ?? "home"}:${stopped.since}`;
      if (this.told.has(once)) continue;
      this.told.add(once);
      if (!this.options.remember(once)) continue;
      this.options.activity({ label, cause: stopped.cause });
    }
  }
}
