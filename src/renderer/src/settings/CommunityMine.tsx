import * as m from "@shared/i18n/messages.generated";
import type { MineItem, ShareAskKind } from "@shared/listingShare";
import type React from "react";
import { useEffect, useRef } from "react";
import { useShellStore } from "../app/store";
import { Button } from "../design/core/Button";
import { focusWithRing } from "../design/focus";
import { changesOff, changesOffWords, isView } from "../devices/viewWords";
import type { OpenedItem } from "./CommunityItem";
import { CommunityNotice, LINE } from "./CommunityLists";
import { ShareSaid, useShare } from "./ShareItem";
import { ROW_GAP, SECTION_GAP, SectionLabel, SettingRow } from "./settingRows";
import type { Community } from "./useCommunity";
import { useFocusThroughSave } from "./useFocusThroughSave";

/**
 * Community's Mine (docs/listing-share.md, "Mine"): every runbook and panel
 * the person made, with how each stands in the public list, and Share, Share
 * new version and Take back. Each press starts the item's share task, whose
 * card asks before anything is public or taken back.
 */

/** Keeps the focus ring off the letters, with the text where the other rows' text is. */
const FOCUS_ROOM: React.CSSProperties = {
  padding: "0 var(--space-2)",
  margin: "0 calc(-1 * var(--space-2))",
  borderRadius: "var(--radius-s)",
};

const itemKey = ({ kind, id }: MineItem) => `${kind}-${id}`;

function standsLine({ open, stands, version = "" }: MineItem): string {
  if (open === "share") return m.communityMineSharing();
  if (open === "take-back") return m.communityMineTakingBack();
  switch (stands) {
    case "unshared":
      return m.communityMineNotShared();
    case "shared":
      return m.communityMineShared({ version });
    case "taken-back":
      return m.communityMineTakenBack();
    case "harmful":
      return m.communityMineHarmful();
    case "gone":
      return m.communityMineGone();
    case "signed-out":
      return m.communityMineSignedOut();
    case "unread":
      return m.communityNotRead();
  }
}

/** What the list still holds of the item, taken back or not. */
const LISTED: ReadonlySet<MineItem["stands"]> = new Set([
  "shared",
  "taken-back",
  "harmful",
  "gone",
]);

export function CommunityMine({
  community,
  onOpen,
}: {
  community: Community;
  onOpen: (item: OpenedItem) => void;
}) {
  const { mine, mineFailed, readMine, tabsOlder } = community;
  const sharing = useShare();
  const thisMac = useShellStore((s) => s.thisMac);
  const off = isView(thisMac) && changesOff(thisMac) ? changesOffWords(thisMac) : undefined;
  const keepFocus = useFocusThroughSave(sharing.busy);
  const box = useRef<HTMLDivElement>(null);
  const pressed = useRef<string | null>(null);
  // A row whose share is open has no buttons, so the focus its press had goes to the line that says so.
  useEffect(() => {
    if (pressed.current === null || document.activeElement !== document.body) return;
    const line = box.current?.querySelector<HTMLElement>(
      `[data-setting="${CSS.escape(`community-mine-${pressed.current}`)}"] [data-mine-open]`,
    );
    if (!line) return;
    pressed.current = null;
    focusWithRing(line);
  });
  if (tabsOlder !== null)
    return (
      <p role="status" data-community-older="mine" style={{ ...LINE, margin: 0 }}>
        {m.communityTabsUpdateThere({ computer: tabsOlder })}
      </p>
    );

  const press = async (item: MineItem, ask: ShareAskKind) => {
    pressed.current = itemKey(item);
    await sharing.share(item, ask);
    await readMine();
  };
  const button = (item: MineItem, ask: ShareAskKind) => {
    const { name } = item;
    const again = item.version !== undefined;
    return (
      <Button
        size="sm"
        variant={ask === "take-back" ? "ghost" : "secondary"}
        aria-label={
          ask === "take-back"
            ? m.communityTakeBackNamed({ name })
            : again
              ? m.communityShareNewVersionNamed({ name })
              : m.listingShareNamed({ name })
        }
        pending={sharing.pending(item, ask)}
        disabled={sharing.busy}
        off={off !== undefined}
        note={off}
        onClick={() => void press(item, ask)}
      >
        {ask === "take-back"
          ? m.communityTakeBack()
          : again
            ? m.communityShareNewVersion()
            : m.listingShareButton()}
      </Button>
    );
  };
  const row = (item: MineItem) => {
    const said = sharing.line(item);
    // The registry lists nothing again that was withdrawn as harmful.
    const asks = item.open === undefined && item.stands !== "harmful";
    return (
      <SettingRow
        key={itemKey(item)}
        id={`community-mine-${itemKey(item)}`}
        title={item.name}
        onTitle={
          LISTED.has(item.stands)
            ? () => onOpen({ id: item.id, kind: item.kind, name: item.name })
            : undefined
        }
        description={
          <span
            data-mine-stands={item.stands}
            data-mine-open={item.open}
            tabIndex={item.open ? -1 : undefined}
            style={item.open && FOCUS_ROOM}
          >
            {standsLine(item)}
          </span>
        }
        detail={said?.failed ? <ShareSaid line={said} /> : undefined}
        control={
          asks ? (
            <div style={{ display: "flex", alignItems: "center", gap: ROW_GAP }}>
              {button(item, "share")}
              {item.stands === "shared" && button(item, "take-back")}
            </div>
          ) : null
        }
      />
    );
  };
  const group = (kind: MineItem["kind"], name: string, empty: string) => {
    const rows = mine?.filter((one) => one.kind === kind);
    return (
      <section aria-label={name} data-community-mine={kind}>
        <SectionLabel>{name}</SectionLabel>
        {rows?.length === 0 && <p style={{ ...LINE, margin: 0 }}>{empty}</p>}
        <div style={{ display: "flex", flexDirection: "column", gap: ROW_GAP }}>
          {rows?.map(row)}
        </div>
      </section>
    );
  };
  return (
    <div
      ref={(element) => {
        box.current = element;
        return keepFocus(element);
      }}
      tabIndex={-1}
      style={{ outline: "none" }}
    >
      <CommunityNotice community={community} leavesFocusTo={() => box.current} />
      {mineFailed && (
        <div
          role="alert"
          data-community-mine-failed=""
          style={{ ...LINE, margin: `0 0 ${ROW_GAP}`, display: "flex", gap: ROW_GAP }}
        >
          <span style={{ flex: 1 }}>{m.communityMineFailed()}</span>
          <Button
            size="sm"
            variant="secondary"
            onClick={() => {
              box.current?.focus();
              void readMine();
            }}
          >
            {m.communityTryAgain()}
          </Button>
        </div>
      )}
      {group("runbook", m.communityRunbooks(), m.communityMineNoRunbooks())}
      <div style={{ marginTop: SECTION_GAP }}>
        {group("panel", m.communityPanels(), m.communityMineNoPanels())}
      </div>
    </div>
  );
}
