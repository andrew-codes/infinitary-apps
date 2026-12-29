import { type ReactNode, type RefObject, useEffect, useLayoutEffect } from "react";
import { HomeMate } from "../app/HomeMate";
import { HomePrompt } from "../app/HomePrompt";
import { HomeScreen } from "../app/HomeScreen";
import { useShellStore } from "../app/store";
import { PhoneActivity } from "./PhoneActivity";
import { PhoneBar } from "./PhoneBar";
import { PhoneFilter } from "./PhoneFilter";
import { PhonePanels, PhoneTasksEmpty, usePhonePanels } from "./PhonePanels";
import { PhoneSaveNotice } from "./PhoneSaveNotice";
import { followOpened, type PhoneTab, stageShown, usePhoneStore } from "./phoneStore";
import { PhoneSettings } from "./settings/PhoneSettings";
import { followSwipes } from "./swipes";
import "./phone.css";

/**
 * The window on a phone's screen (docs/browser-door.md, "On a phone's
 * screen"; design skill PhoneView): one row at the top, one page at a time
 * under it. Home is the window's own stage, scene and message box, mounted
 * once; the other tabs' pages stand over it, so a card's body, the board and
 * each panel run on while another tab shows.
 */
export function PhoneShell({ focusHandled }: { focusHandled: RefObject<number> }) {
  const chosen = usePhoneStore((s) => s.tab);
  const over = usePhoneStore((s) => s.over);
  const show = usePhoneStore((s) => s.show);
  const filterOpen = usePhoneStore((s) => s.filterOpen);
  const settings = useShellStore((s) => s.view === "settings");
  const controlOff = useShellStore(
    (s) => s.thisMac?.role === "view" && s.thisMac.controlOff === true,
  );
  const { tasks, others } = usePhonePanels();
  const tabs: PhoneTab[] = [
    "home",
    ...(tasks ? (["tasks"] as const) : []),
    "activity",
    ...(others.length > 0 ? (["panels"] as const) : []),
  ];
  const tab = tabs.includes(chosen) ? chosen : "home";
  useEffect(() => {
    if (tab !== chosen) show(tab);
  }, [tab, chosen, show]);
  useEffect(() => followOpened(), []);
  useEffect(() => followSwipes(), []);
  useLayoutEffect(() => {
    usePhoneStore.setState({ drawn: true });
    return () => usePhoneStore.setState({ drawn: false });
  }, []);
  usePhoneViewport();
  const stage = stageShown({ tab, over });
  const page = (name: PhoneTab, children: ReactNode) => (
    <div
      key={name}
      id={`phone-page-${name}`}
      role="tabpanel"
      aria-labelledby={`phone-tab-${name}`}
      className="phone-page"
      data-phone-page={name}
      hidden={tab !== name || over}
    >
      <div className="phone-column">{children}</div>
    </div>
  );
  return (
    <>
      <div
        id="phone-page-home"
        role="tabpanel"
        aria-labelledby="phone-tab-home"
        className="phone-home"
        data-phone-over={over ? "" : undefined}
        inert={!stage}
      >
        <HomeMate />
        <div data-stage="" tabIndex={-1} className="phone-stage">
          {!controlOff && <HomeScreen />}
        </div>
        {!controlOff && <HomePrompt focusHandled={focusHandled} />}
      </div>
      {!controlOff && (
        <>
          {tasks &&
            page(
              "tasks",
              <>
                <PhonePanels panels={[tasks]} shown={tab === "tasks" && !over} whole />
                <PhoneTasksEmpty />
              </>,
            )}
          {page("activity", <PhoneActivity />)}
          {page("panels", <PhonePanels panels={others} shown={tab === "panels" && !over} />)}
        </>
      )}
      {!stage && !settings && <PhoneSaveNotice />}
      <PhoneBar tabs={tabs} />
      {filterOpen && <PhoneFilter />}
      {settings && <PhoneSettings />}
    </>
  );
}

/**
 * The page as tall as what the phone shows of it: Safari's keyboard covers
 * the foot of a page without making it shorter, so the message box would sit
 * under it. `--phone-height` and `--phone-offset` follow the visual viewport.
 */
function usePhoneViewport(): void {
  useLayoutEffect(() => {
    const root = document.documentElement;
    root.setAttribute("data-phone", "");
    const viewport = window.visualViewport;
    const follow = () => {
      // A pinch zoom shrinks the viewport too, and is no keyboard.
      if (!viewport || viewport.scale > 1.01) return;
      root.style.setProperty("--phone-height", `${viewport.height}px`);
      root.style.setProperty("--phone-offset", `${viewport.offsetTop}px`);
    };
    follow();
    viewport?.addEventListener("resize", follow);
    viewport?.addEventListener("scroll", follow);
    return () => {
      viewport?.removeEventListener("resize", follow);
      viewport?.removeEventListener("scroll", follow);
      root.removeAttribute("data-phone");
      root.style.removeProperty("--phone-height");
      root.style.removeProperty("--phone-offset");
    };
  }, []);
}
