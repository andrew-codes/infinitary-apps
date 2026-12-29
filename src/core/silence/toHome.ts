import { contractChange, listsChange } from "../connection/contractChanges";
import type { SilenceEvent } from "./record";

/** A home that hears a computer's wakes and restarts (`silent-server.md`). */
const SILENT_SERVER = contractChange("silent-server");

/**
 * A computer that runs work tells its home each wake or restart of its own
 * server, once the home is in reach and knows the request; until then the
 * guard's record keeps it.
 */
export function tellsHome(link: {
  state: () => { contact: string; homeChanges?: readonly string[] | null | undefined };
  invoke: (
    channel: "inf:work:silent",
    args: [Pick<SilenceEvent, "id" | "outcome" | "silentMs">],
  ) => Promise<unknown>;
}): (event: SilenceEvent) => Promise<boolean> {
  return async ({ id, outcome, silentMs }) => {
    const state = link.state();
    if (state.contact !== "in-reach" || !listsChange(state.homeChanges, SILENT_SERVER))
      return false;
    await link.invoke("inf:work:silent", [{ id, outcome, silentMs }]);
    return true;
  };
}
