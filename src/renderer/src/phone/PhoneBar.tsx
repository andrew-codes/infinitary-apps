import { formatNumber } from "@shared/i18n/format";
import * as m from "@shared/i18n/messages.generated";
import { type KeyboardEvent, useLayoutEffect, useRef } from "react";
import { projectFocus, useProjectFocus } from "../app/projectFocus";
import { useShellStore } from "../app/store";
import { GEAR_ICON } from "../app/TopBar";
import { StatusDot } from "../design";
import { focusWithRing } from "../design/focus";
import { useCatchUp } from "../devices/RemoteControl";
import { freshnessOf, isView, pillWords, sinceWhen, type ViewMac } from "../devices/viewWords";
import { CLOSE, FilterIcon, TAB_ICONS } from "./icons";
import { type PhoneTab, usePhoneStore } from "./phoneStore";
import { openPhoneSettings } from "./settings/place";

const tabTitle = (tab: PhoneTab): string =>
  tab === "home"
    ? m.phoneTabHome()
    : tab === "tasks"
      ? m.phoneTabTasks()
      : tab === "activity"
        ? m.phoneTabActivity()
        : m.phoneTabPanels();

/**
 * The phone layout's top (design skill PhoneView): one row of Settings, the
 * tab strip and Filter, then the reach line while the first mate's computer
 * is not simply live, then the focused project's row. Its height is published
 * as `--phone-top`, which the stage and every page under it start from.
 */
export function PhoneBar({ tabs }: { tabs: readonly PhoneTab[] }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const bar = ref.current;
    if (!bar) return;
    const root = document.documentElement;
    const publish = () => root.style.setProperty("--phone-top", `${bar.offsetHeight}px`);
    publish();
    const observer = new ResizeObserver(publish);
    observer.observe(bar);
    return () => {
      observer.disconnect();
      root.style.removeProperty("--phone-top");
    };
  }, []);
  const { shown: filters, focus } = useProjectFocus();
  const setFilterOpen = usePhoneStore((s) => s.setFilterOpen);
  return (
    <div ref={ref} className="phone-top" data-topbar="" data-window-region="top-bar">
      <div className="phone-bar">
        <button
          type="button"
          className="phone-icon"
          data-phone-settings=""
          aria-label={m.phoneCommonSettings()}
          onClick={() => openPhoneSettings()}
        >
          {GEAR_ICON}
        </button>
        <PhoneTabs tabs={tabs} />
        {filters ? (
          <button
            type="button"
            className="phone-icon"
            data-phone-filter=""
            data-on={focus !== null ? "" : undefined}
            aria-label={m.phoneFilterTitle()}
            aria-haspopup="dialog"
            onClick={() => setFilterOpen(true)}
          >
            <FilterIcon on={focus !== null} />
          </button>
        ) : (
          <span className="phone-icon" />
        )}
      </div>
      <ReachLine />
      <FocusRow />
    </div>
  );
}

/** One Tab stop; the arrows, mirrored right to left, Home and End move the choice with the focus. */
function PhoneTabs({ tabs }: { tabs: readonly PhoneTab[] }) {
  const tab = usePhoneStore((s) => s.tab);
  const show = usePhoneStore((s) => s.show);
  const unread = useShellStore((s) => s.unreadCardIds.length);
  const list = useRef<HTMLDivElement>(null);
  const move = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    const ahead = getComputedStyle(event.currentTarget).direction === "rtl" ? -1 : 1;
    const at = tabs.indexOf(tab);
    const to =
      event.key === "ArrowRight"
        ? at + ahead
        : event.key === "ArrowLeft"
          ? at - ahead
          : event.key === "Home"
            ? 0
            : event.key === "End"
              ? tabs.length - 1
              : null;
    if (to === null) return;
    event.preventDefault();
    const next = (to + tabs.length) % tabs.length;
    const chosen = tabs[next];
    if (!chosen) return;
    show(chosen);
    const button = list.current?.children[next];
    if (button instanceof HTMLElement) focusWithRing(button);
  };
  return (
    <div ref={list} role="tablist" className="phone-tabs" onKeyDown={move}>
      {tabs.map((each) => (
        <button
          key={each}
          type="button"
          role="tab"
          id={`phone-tab-${each}`}
          data-phone-tab={each}
          aria-selected={each === tab}
          aria-controls={`phone-page-${each}`}
          aria-label={tabTitle(each)}
          tabIndex={each === tab ? 0 : -1}
          onClick={() => show(each)}
        >
          {TAB_ICONS[each]}
          {each === "home" && unread > 0 && tab !== "home" && (
            <span className="phone-unread" data-phone-unread="" />
          )}
        </button>
      ))}
    </div>
  );
}

/** What the line under the bar says of the first mate's computer; null while it is simply live. */
export function reachWords(mac: ViewMac, catchUp: "replay" | "reload" | null): string | null {
  const why = mac.controlOff || mac.readOnly ? pillWords(mac) : null;
  if (why) return why;
  switch (freshnessOf(mac, catchUp)) {
    case "live":
      return null;
    case "reaching":
      return m.phoneReachReaching({ computer: mac.name });
    case "catching-up":
      return catchUp === "reload" ? m.phoneReachReadingAgain() : m.phoneReachCatchingUp();
    case "out-of-reach":
      return mac.heardAt === null
        ? m.phoneReachOutOfReach()
        : m.phoneReachLineSince({
            reach: m.phoneReachOutOfReach(),
            time: sinceWhen(mac.heardAt, Date.now()),
          });
  }
}

/** Out of reach is said once, here; a press opens Your computer. */
function ReachLine() {
  const thisMac = useShellStore((s) => s.thisMac);
  const mac = isView(thisMac) ? thisMac : null;
  const catchUp = useCatchUp(mac);
  const words = mac ? reachWords(mac, catchUp) : null;
  if (!mac || !words) return null;
  const away = freshnessOf(mac, catchUp) === "out-of-reach" || mac.readOnly !== null;
  return (
    <button
      type="button"
      className="phone-reach"
      data-phone-reach={mac.contact}
      onClick={() => openPhoneSettings({ section: "computer" })}
    >
      <StatusDot tone={away ? "warn" : "ring"} label="" />
      <span role="status">{words}</span>
    </button>
  );
}

/** The focused project, on every tab: its capsule opens Filter, and the × shows all projects. */
function FocusRow() {
  const { focus, pills, elsewhere } = useProjectFocus();
  const setFilterOpen = usePhoneStore((s) => s.setFilterOpen);
  const project = pills?.projects.find((each) => each.id === focus);
  if (!project) return null;
  return (
    <div className="phone-focus" data-phone-focus={project.id}>
      <button
        type="button"
        className="phone-focus-pill"
        aria-label={m.commandProjectFocusOpen()}
        aria-description={projectCounts(project)}
        onClick={() => setFilterOpen(true)}
      >
        <span>
          {project.name}
          <small>{projectCounts(project)}</small>
        </span>
      </button>
      <button
        type="button"
        className="phone-icon"
        data-phone-show-all=""
        aria-label={m.shellProjectShowAll()}
        onClick={() => projectFocus.pick(null)}
      >
        {CLOSE}
      </button>
      {elsewhere > 0 && (
        <span className="phone-focus-elsewhere">
          {m.phoneFilterWaitingElsewhere({ count: elsewhere })}
        </span>
      )}
    </div>
  );
}

/** "2 waiting on you · 1 working", in the pills' own words. */
export const projectCounts = (counts: { waiting: number; working: number; idle: number }) =>
  m.phoneFilterCounts({
    waiting: formatNumber(counts.waiting),
    working: formatNumber(counts.working),
    idle: formatNumber(counts.idle),
  });
