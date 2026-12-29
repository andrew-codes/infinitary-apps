import * as m from "@shared/i18n/messages.generated";
import type { ListedRow } from "@shared/listings";
import type React from "react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useShellStore } from "../app/store";
import { Button } from "../design";
import { TabStrip } from "../design/core/TabStrip";
import { openPage } from "./AddressLink";
import { CommunityAdded } from "./CommunityAdded";
import { CommunityItem, type OpenedItem } from "./CommunityItem";
import { CommunityLists } from "./CommunityLists";
import { CommunityMine } from "./CommunityMine";
import {
  COMMUNITY_TABS,
  type CommunityTabId,
  showCommunityTab,
  useCommunityTab,
} from "./communityTabs";
import { communityLinks } from "./communityWords";
import { ROW_GAP, SettingRow } from "./settingRows";
import { useCommunity } from "./useCommunity";

/** The last answer this window read, so opening the tab again never shows the ask to someone who starred. */
let lastStarred = false;

const tabDomId = (tab: string) => `community-tab-${tab}`;
const panelDomId = (tab: string) => `community-panel-${tab}`;

/**
 * Settings → Community in tabs (docs/personal-panels.md, "In Community"):
 * Find, what other people share; Added, what this person took; Mine, what
 * they made; and the project's own pages.
 */
export function CommunityTab() {
  const community = useCommunity();
  const shown = useCommunityTab();
  const {
    readMine,
    find: { look },
  } = community;
  // What the person made or added may have changed since this page opened, with nothing telling the window.
  useEffect(() => {
    if (shown === "find") void look();
    if (shown === "mine") void readMine();
  }, [shown, look, readMine]);
  const tabs = [
    { id: "find", label: m.communityTabFind() },
    { id: "added", label: m.settingsAddedPanels() },
    { id: "mine", label: m.communityTabMine() },
    { id: "links", label: m.settingsCommunityGroup() },
  ] satisfies { id: CommunityTabId; label: string }[];
  const box = useRef<HTMLDivElement>(null);
  const page = useItemPage(box);
  const panel = (id: CommunityTabId, drawn: React.ReactNode) => (
    <div
      id={panelDomId(id)}
      role="tabpanel"
      aria-labelledby={tabDomId(id)}
      hidden={id !== shown}
      data-community-panel={id}
    >
      {drawn}
    </div>
  );
  return (
    <div ref={box} data-community>
      {/* Kept under the page, so the words typed, the rows read and each tab's state are there after it. */}
      <div hidden={page.item !== null}>
        <TabStrip
          label={m.panelSettingsCommunity()}
          tabs={tabs}
          chosen={shown}
          onChoose={(id) => {
            const tab = COMMUNITY_TABS.find((one) => one === id);
            if (tab) showCommunityTab(tab);
          }}
          tabId={tabDomId}
          panelId={panelDomId}
          data="community-tab"
        />
        <div style={{ marginTop: "var(--space-5)" }}>
          {panel(
            "find",
            <CommunityLists community={community} onOpen={(row) => page.open(openedRow(row))} />,
          )}
          {panel("added", <CommunityAdded community={community} onOpen={page.open} />)}
          {panel("mine", <CommunityMine community={community} onOpen={page.open} />)}
          {panel("links", <CommunityLinks />)}
        </div>
      </div>
      {page.item && (
        // Its own page for each item, so none is drawn with another's name or Add for a moment.
        <CommunityItem
          key={page.item.id}
          item={page.item}
          community={community}
          backTo={tabs.find(({ id }) => id === shown)?.label ?? m.communityTabFind()}
          onBack={page.close}
          onOpen={(row) => page.open(openedRow(row))}
        />
      )}
    </div>
  );
}

const openedRow = (row: ListedRow): OpenedItem => ({
  id: row.id,
  kind: row.kind,
  name: row.name,
  author: row.author,
  row,
});

/**
 * The open item's page over the tabs. Back returns to the row it was first
 * opened from, at the same scroll, however many of the author's other items
 * were read on the way.
 */
function useItemPage(box: React.RefObject<HTMLElement | null>) {
  const [item, setItem] = useState<OpenedItem | null>(null);
  const from = useRef<{ door: Element | null; top: number } | null>(null);
  // A landing on a list or a link shows it, in the render that first reads the landing: the screen
  // looks for the landed row right after, and a hidden row takes no focus.
  const landed = useShellStore((s) => s.settingsLanding?.section === "community");
  useEffect(() => {
    if (landed) setItem(null);
  }, [landed]);
  const shown = landed ? null : item;
  useLayoutEffect(() => {
    if (landed) {
      from.current = null;
      return;
    }
    const scroller = scrollerOf(box.current);
    if (shown) {
      scroller?.scrollTo({ top: 0 });
      return;
    }
    const back = from.current;
    from.current = null;
    if (!back) return;
    scroller?.scrollTo({ top: back.top });
    if (back.door instanceof HTMLElement && back.door.isConnected)
      back.door.focus({ preventScroll: true });
    // The row went while its page was open, so the tab it was in takes the focus.
    else box.current?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')?.focus();
  }, [shown, landed, box]);
  return {
    item: shown,
    open: (next: OpenedItem) => {
      from.current ??= {
        door: document.activeElement,
        top: scrollerOf(box.current)?.scrollTop ?? 0,
      };
      setItem(next);
    },
    close: () => setItem(null),
  };
}

function scrollerOf(element: Element | null | undefined): Element | null {
  let at = element?.parentElement ?? null;
  while (at && !/auto|scroll/.test(getComputedStyle(at).overflowY)) at = at.parentElement;
  return at;
}

/**
 * The project on GitHub with its star ask (docs/release-notes.md "The star
 * ask"), its Discord and its account on X. Each button opens a page in the
 * browser; the person stars the project there themselves, since GitHub
 * forbids automated starring.
 */
function CommunityLinks() {
  const [starred, setStarred] = useState(lastStarred);
  useEffect(() => {
    let live = true;
    void window.infinitary.star
      .get()
      .then((star) => {
        lastStarred = star.starred;
        if (live) setStarred(star.starred);
      })
      // A first mate's computer too old to answer, or out of reach, leaves the ask.
      .catch(() => {});
    return () => {
      live = false;
    };
  }, []);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: ROW_GAP }}>
      {communityLinks(starred).map(({ id, title, line, url, name }) => (
        <SettingRow
          key={id}
          id={`community-${id}`}
          title={title}
          description={line}
          control={<OpenPage url={url} name={name} />}
        />
      ))}
    </div>
  );
}

/** Every button reads Open; `name` tells a screen reader which page it opens. */
function OpenPage({ url, name }: { url: string; name: string }) {
  return (
    <Button size="sm" variant="secondary" aria-label={name} onClick={() => openPage(url)}>
      {m.settingsCommunityOpen()}
    </Button>
  );
}
