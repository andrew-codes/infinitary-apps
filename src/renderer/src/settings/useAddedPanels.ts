import { useEffect } from "react";
import { followPolicyChanges } from "../app/followPolicy";
import { useSettingSave } from "./useSettingSave";

/** The panels added from elsewhere, read again whenever a row of theirs would read differently. */
export function useAddedPanels(offered = true) {
  const saved = useSettingSave(() => window.infinitary.settings.getAddedPanels());
  const { refresh } = saved;
  useEffect(() => {
    if (!offered) return;
    void refresh();
    const again = () => void refresh();
    const stops = [
      window.infinitary.plugins.personal.onSnapshot(again),
      followPolicyChanges(again),
      window.infinitary.settings.onAddedChange(again),
    ];
    return () => {
      for (const stop of stops) stop();
    };
  }, [offered, refresh]);
  return {
    ...saved,
    /** Runs one change and reads the rows it left. */
    change: (change: () => Promise<unknown>) =>
      saved.save(async () => {
        await change();
        return window.infinitary.settings.getAddedPanels();
      }),
  };
}
