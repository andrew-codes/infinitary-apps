import { create } from "zustand";
import { isHeldEntry, shownEntry } from "../app/stack";
import { type ShellState, useShellStore } from "../app/store";
import { phoneLayoutNow } from "./phoneLayout";

export type PhoneTab = "home" | "tasks" | "activity" | "panels";

/**
 * What the phone layout holds of its own: the tab, and whether a view opened
 * from another tab, such as a task's record, stands over it. The first
 * mate's own state stays in the shell store; Settings is its `view`.
 */
type PhoneState = {
  /** Whether the window draws the phone layout, as its shell says while it stands. */
  drawn: boolean;
  tab: PhoneTab;
  over: boolean;
  filterOpen: boolean;
  show: (tab: PhoneTab) => void;
  setFilterOpen: (open: boolean) => void;
};

export const usePhoneStore = create<PhoneState>((set, get) => ({
  drawn: false,
  tab: "home",
  over: false,
  filterOpen: false,
  show: (tab) => {
    if (get().over) useShellStore.getState().closeRecord();
    set({ tab, over: false, filterOpen: false });
  },
  setFilterOpen: (filterOpen) => set({ filterOpen }),
}));

/** Whether the stage is on the screen: on Home, or under a view opened over another tab. */
export const stageShown = (s: Pick<PhoneState, "tab" | "over">): boolean =>
  s.tab === "home" || s.over;

/** Whether a phone page covers the stage, so the card on it is not being read. */
export function useStageCovered(): boolean {
  const shown = usePhoneStore(stageShown);
  const settings = useShellStore((s) => s.view === "settings");
  return phoneLayoutNow() && (!shown || settings);
}

const entryAsks = (s: ShellState) => ({ entry: shownEntry(s), asks: s.cardFocusRequest });

/**
 * What a press on another tab opened decides the screen: a live card shows on
 * Home, and a held view, such as a task's record, stands over the tab until it
 * closes. A card that only arrives moves nothing.
 */
export function followOpened(): () => void {
  return useShellStore.subscribe((s, before) => {
    const { tab, over } = usePhoneStore.getState();
    if (tab === "home") return;
    const now = entryAsks(s);
    const was = entryAsks(before);
    const held = isHeldEntry(now.entry);
    if (now.asks !== was.asks && !held) usePhoneStore.setState({ tab: "home", over: false });
    else if (held && s.records !== before.records) usePhoneStore.setState({ over: true });
    else if (over && !held) usePhoneStore.setState({ over: false });
  });
}
