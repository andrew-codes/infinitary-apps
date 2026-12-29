import type { ThisMac } from "@shared/devices";
import type { MineItem } from "@shared/listingShare";
import { useCallback, useEffect, useRef, useState } from "react";
import { followPolicyChanges } from "../app/followPolicy";
import { useShellStore } from "../app/store";
import { isView } from "../devices/viewWords";
import { useAddedPanels } from "./useAddedPanels";
import { useFound } from "./useFound";
import { useSettingSave } from "./useSettingSave";

/** Mine as this window last read it, drawn while the page opened again asks for a newer one. */
let lastMine: MineItem[] | null = null;

const lacksTabs = (thisMac: ThisMac | null) =>
  isView(thisMac) && thisMac.communityTabsNeedUpdateThere === true;

/**
 * What Settings, Community's tabs share: the public list, and the person's
 * own items as they stand in it.
 */
export function useCommunity() {
  const thisMac = useShellStore((s) => s.thisMac);
  const computer = isView(thisMac) ? thisMac.name : null;
  const listsOlder = isView(thisMac) && thisMac.communityNeedsUpdateThere === true;
  const tabsOlder = lacksTabs(thisMac);
  const find = useFound(listsOlder);
  const { look, refresh } = find;
  const [mine, setMine] = useState(lastMine);
  const [mineFailed, setMineFailed] = useState(false);
  const newestMine = useRef(0);

  const askMine = useCallback(async (): Promise<MineItem[] | "older" | "failed"> => {
    // A reading that began before the window heard which home it shows ends after it.
    if (tabsOlder || lacksTabs(useShellStore.getState().thisMac)) return "older";
    return window.infinitary.listings.mine().catch(() => "failed" as const);
  }, [tabsOlder]);
  const hearMine = useCallback((answer: MineItem[] | "older" | "failed") => {
    setMineFailed(answer === "failed");
    if (typeof answer === "string") return;
    lastMine = answer;
    setMine(answer);
  }, []);

  const readMine = useCallback(async () => {
    const asked = ++newestMine.current;
    const was = lastMine;
    const made = await askMine();
    if (asked !== newestMine.current) return;
    hearMine(made);
    if (typeof made === "string") return;
    // A share task that closed may have changed the list, which was last read before that.
    const closed = was?.some(
      (one) => one.open && !made.find(({ kind, id }) => kind === one.kind && id === one.id)?.open,
    );
    if (closed) void read.current();
  }, [askMine, hearMine]);
  /** Reads the public list again; Mine follows, since it says how its items stand in that list. */
  const read = useRef(async () => {});
  read.current = async () => {
    await refresh();
    await readMine();
  };

  useEffect(() => {
    // The kept answer draws Mine at once; the newer list may take as long as the network does.
    void readMine();
    if (!listsOlder) void read.current();
    // What is blocked follows the policy, and a link that came back asks again.
    const stops = [
      followPolicyChanges(() => void look()),
      window.infinitary.settings.onAddedChange(() => void look()),
    ];
    return () => {
      newestMine.current += 1;
      for (const stop of stops) stop();
    };
  }, [listsOlder, look, readMine]);

  // A share task that starts or closes changes how its item stands, as does a panel the person makes.
  const liveTasks = useShellStore((s) => Object.keys(s.crewActivity).sort().join(" "));
  const heardTasks = useRef(liveTasks);
  useEffect(() => {
    if (heardTasks.current === liveTasks) return;
    heardTasks.current = liveTasks;
    void readMine();
  }, [liveTasks, readMine]);
  useEffect(() => window.infinitary.plugins.personal.onSnapshot(() => void readMine()), [readMine]);

  const panels = useAddedPanels(!tabsOlder);
  const runbooks = useSettingSave(() => window.infinitary.settings.getRunbooks());
  const refreshRunbooks = runbooks.refresh;
  useEffect(() => {
    if (tabsOlder) return;
    void refreshRunbooks();
    const again = () => void refreshRunbooks();
    const stops = [followPolicyChanges(again), window.infinitary.settings.onAddedChange(again)];
    return () => {
      for (const stop of stops) stop();
    };
  }, [tabsOlder, refreshRunbooks]);

  const refreshPanels = panels.refresh;
  /** Reads again what an add or an update from here may have changed. */
  const changed = useCallback(
    () => Promise.all([look(), refreshPanels(), refreshRunbooks()]),
    [look, refreshPanels, refreshRunbooks],
  );

  return {
    find,
    changed,
    mine,
    mineFailed,
    /** The first mate's computer's name, when its Infinitary is too old for Find, or for Added and Mine. */
    listsOlder: listsOlder ? computer : null,
    tabsOlder: tabsOlder ? computer : null,
    read: () => read.current(),
    readMine,
    panels,
    runbooks: {
      ...runbooks,
      change: (change: () => Promise<unknown>) =>
        runbooks.save(async () => {
          await change();
          return window.infinitary.settings.getRunbooks();
        }),
    },
  };
}

export type Community = ReturnType<typeof useCommunity>;
