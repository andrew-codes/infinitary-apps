import type { PanelProps } from "@infinitary/contracts";
import { useEffect, useState } from "react";

/** What the panel's store keeps under "load" (tests/helpers/phonePanels.ts writes it on the computer). */
type Load =
  | { cpu: string; ram: string; queued: number; resting: string }
  /** Nothing runs: what ended last, and when. */
  | { ended: string; at: number };

/**
 * The phone's stand-in for a build machines panel (the panels-folded part, INF-19387): one of the captain's own with no
 * card, no button and no say in whether it shows, so its page does nothing out of sight. While its machines work its
 * collapsed header has four short parts, more than an iPhone's row holds; once they stop it has a line and an age. Its
 * page draws other words than its header's, so a journey tells the two apart.
 */
export default function Panel({ id, rail, store }: PanelProps) {
  const [load, setLoad] = useState<Load | null>(null);
  useEffect(() => {
    let live = true;
    const read = () =>
      void store
        .get("load")
        .then((value) => live && setLoad((value ?? null) as unknown as Load | null));
    read();
    const off = store.subscribe(() => read());
    return () => {
      live = false;
      off();
    };
  }, [store]);
  useEffect(() => {
    if (!rail || !load) return;
    if ("ended" in load)
      rail.summarize([{ line: load.ended, lead: "CI", tone: "ok" }, { since: load.at }]);
    else
      rail.summarize([
        { text: `CPU ${load.cpu}` },
        { text: `RAM ${load.ram}` },
        { text: `${load.queued} queued` },
        { text: `${load.resting} resting` },
      ]);
  }, [rail, load]);
  return (
    <p data-fixture={id} style={{ margin: 0 }}>
      {load ? "The machines answer" : "Reading the machines"}
    </p>
  );
}
