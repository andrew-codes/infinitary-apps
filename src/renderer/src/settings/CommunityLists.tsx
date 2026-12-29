import * as m from "@shared/i18n/messages.generated";
import { LISTED_EACH_ROWS, LISTED_ROWS, LISTED_WORDS_MAX, type ListedRow } from "@shared/listings";
import type React from "react";
import { useEffect, useRef } from "react";
import { Button } from "../design/core/Button";
import { GroupedPills } from "../design/core/GroupedPills";
import { Input } from "../design/core/Input";
import { focusWithRing } from "../design/focus";
import { Chevron } from "./Chevron";
import { noSharedItems, type SharedKind, sharedKindName, staleListWords } from "./communityWords";
import { useListedStands } from "./ListedStands";
import { ROW_GAP, SECTION_GAP, SETTINGS_QUIET_TEXT, SectionLabel } from "./settingRows";
import type { Community } from "./useCommunity";
import "./communityLists.css";

/**
 * Settings, Community's Find (docs/personal-panels.md, "In Community"): the
 * public list as the first mate's computer keeps and searches it, a page at a
 * time, each row with its Add and opening the item's page (CommunityItem.tsx).
 */

export function CommunityLists({
  community,
  onOpen,
}: {
  community: Community;
  /** Opens an item's page. */
  onOpen: (item: ListedRow) => void;
}) {
  const { find, listsOlder } = community;
  const { question, answered, asking } = find;
  const field = useRef<HTMLInputElement>(null);
  const pills = useRef<HTMLDivElement>(null);
  const found = answered?.found;
  // The rows drawn answer this one, which trails a key just typed by one answer.
  const words = answered?.question.words.trim() ?? "";
  const kind = answered?.question.kind;
  const choose = (next: SharedKind) => {
    find.ask({ ...question, kind: next });
    field.current?.scrollIntoView({ block: "nearest" });
    const pill = pills.current?.querySelector<HTMLElement>(`input[value="${next}"]`);
    if (pill) focusWithRing(pill);
  };
  const long = found && Math.max(found.shared.runbook, found.shared.panel) > LISTED_EACH_ROWS;
  const nothing = words !== "" && found && found.found.runbook + found.found.panel === 0;
  const kinds: SharedKind[] = kind ? [kind] : ["runbook", "panel"];
  const listOf = (one: SharedKind) => (
    <SharedList
      kind={one}
      rows={found?.rows.filter((row) => row.kind === one) ?? []}
      total={found?.found[one] ?? 0}
      alone={kind !== undefined}
      searched={words !== ""}
      onOpen={onOpen}
      onChanged={community.changed}
      onAll={() => choose(one)}
      onMore={() => void find.more()}
      empty={noSharedItems(one, !found || found.readAt === null, asking)}
    />
  );
  return (
    <div data-community-lists="" aria-busy={asking}>
      <Input
        ref={field}
        type="search"
        aria-label={m.communityFind()}
        placeholder={m.communityFind()}
        autoComplete="off"
        spellCheck={false}
        maxLength={LISTED_WORDS_MAX}
        data-community-find=""
        value={question.words}
        onChange={(event) => {
          find.ask({ ...question, words: event.currentTarget.value });
          // Typing after scrolling away brings back only the letters, which cuts the field in half.
          event.currentTarget.scrollIntoView({ block: "nearest" });
        }}
        onKeyDown={(event) => {
          if (event.key !== "Escape" || question.words === "" || event.nativeEvent.isComposing)
            return;
          event.preventDefault();
          event.stopPropagation();
          find.ask({ ...question, words: "" });
        }}
      />
      {listsOlder === null ? (
        <CommunityNotice community={community} leavesFocusTo={() => field.current} />
      ) : (
        <p role="status" data-community-notice="older" style={LINE}>
          {m.communityUpdateThere({ computer: listsOlder })}
        </p>
      )}
      {listsOlder === null && (long || question.kind) && (
        <div ref={pills} style={{ marginTop: ROW_GAP }}>
          <GroupedPills
            name={m.communityWhichKind()}
            htmlName="community-kind"
            value={question.kind ?? "all"}
            options={[
              { value: "all", label: m.communityAllKinds() },
              { value: "runbook", label: m.communityRunbooks() },
              { value: "panel", label: m.communityPanels() },
            ]}
            onChange={(next) =>
              find.ask({ words: question.words, ...(next === "all" ? {} : { kind: next }) })
            }
          />
        </div>
      )}
      {listsOlder !== null ? null : nothing ? (
        <p role="status" data-community-none="" style={LINE}>
          {kind === undefined
            ? m.communityNoMatch({ words })
            : kind === "runbook"
              ? m.communityNoMatchRunbooks({ words })
              : m.communityNoMatchPanels({ words })}
        </p>
      ) : (
        kinds.map((one) => {
          if (words !== "" && found?.found[one] === 0) return null;
          const box = { className: "fm-shared-list", style: { marginTop: SECTION_GAP } };
          return one === "runbook" ? (
            <div key={one} data-setting="community-runbooks" {...box}>
              {listOf(one)}
            </div>
          ) : (
            <div key={one} data-setting="community-panels" {...box}>
              {listOf(one)}
            </div>
          );
        })
      )}
    </div>
  );
}

export const LINE: React.CSSProperties = {
  margin: `${ROW_GAP} 0 0`,
  color: SETTINGS_QUIET_TEXT,
  fontSize: "var(--text-sm)",
};

/** Why the list may not be the newest, with the way to ask again; nothing while it is. */
export function CommunityNotice({
  community,
  leavesFocusTo,
}: {
  community: Community;
  /** Where focus goes from Try again: the notice, and the button in it, go once the list is read. */
  leavesFocusTo: () => HTMLElement | null | undefined;
}) {
  const { find, listsOlder, read } = community;
  if (listsOlder !== null) return null;
  const { answered, failed, asking } = find;
  const state = failed ? "out-of-reach" : answered?.found.state;
  const words = staleListWords(state, answered?.found.readAt ?? null, Date.now());
  if (words === null) return null;
  return (
    <div
      role="status"
      data-community-notice={state}
      style={{ ...LINE, display: "flex", flexWrap: "wrap", alignItems: "center", gap: ROW_GAP }}
    >
      <span style={{ flex: "1 1 240px" }}>{words}</span>
      <Button
        size="sm"
        variant="secondary"
        pending={asking}
        disabled={asking}
        onClick={() => {
          const to = leavesFocusTo();
          if (to) focusWithRing(to);
          void read();
        }}
      >
        {m.communityTryAgain()}
      </Button>
    </div>
  );
}

function SharedList({
  kind,
  rows,
  total,
  alone,
  searched,
  onOpen,
  onChanged,
  onAll,
  onMore,
  empty,
}: {
  kind: SharedKind;
  rows: ListedRow[];
  /** How many of this kind are found, drawn or not. */
  total: number;
  /** The one kind the person chose, read a page at a time. */
  alone: boolean;
  searched: boolean;
  onOpen: (item: ListedRow) => void;
  onChanged: () => Promise<unknown>;
  onAll: () => void;
  onMore: () => void;
  /** What stands in for the rows when there are none. */
  empty: string;
}) {
  const box = useRef<HTMLElement>(null);
  const drawnBefore = useRef<number | null>(null);
  useEffect(() => {
    if (drawnBefore.current === null || rows.length <= drawnBefore.current) return;
    const door = box.current?.querySelectorAll<HTMLElement>(".fm-shared-open")[drawnBefore.current];
    drawnBefore.current = null;
    if (door) focusWithRing(door);
  });
  const name = sharedKindName(kind);
  const left = total - rows.length;
  return (
    <section ref={box} aria-label={name}>
      <SectionLabel>{headingOf({ kind, total, alone, searched }) ?? name}</SectionLabel>
      {rows.length === 0 ? (
        <p style={{ ...LINE, margin: 0 }}>{empty}</p>
      ) : (
        <ul
          style={{
            listStyle: "none",
            margin: 0,
            padding: 0,
            display: "flex",
            flexDirection: "column",
            gap: ROW_GAP,
          }}
        >
          {rows.map((row) => (
            <SharedRow
              key={row.id}
              listing={row}
              onOpen={() => onOpen(row)}
              onChanged={onChanged}
            />
          ))}
        </ul>
      )}
      {left > 0 && (
        <Button
          size="sm"
          variant="ghost"
          style={{ marginTop: ROW_GAP }}
          onClick={() => {
            if (!alone) return onAll();
            drawnBefore.current = rows.length;
            onMore();
          }}
        >
          {alone
            ? m.communityShowMoreCount({ count: Math.min(left, LISTED_ROWS) })
            : kind === "runbook"
              ? m.communityShowAllRunbooks({ count: total })
              : m.communityShowAllPanels({ count: total })}
        </Button>
      )}
    </section>
  );
}

/** What the rows under it are and in which order, or nothing when the kind's name alone says it. */
function headingOf({
  kind,
  total,
  alone,
  searched,
}: {
  kind: SharedKind;
  total: number;
  alone: boolean;
  searched: boolean;
}): string | undefined {
  if (total === 0 || (searched && !alone)) return undefined;
  if (kind === "runbook")
    return !alone
      ? m.communityNewestRunbooks()
      : searched
        ? m.communityRunbooksBest({ count: total })
        : m.communityRunbooksNewest({ count: total });
  return !alone
    ? m.communityNewestPanels()
    : searched
      ? m.communityPanelsBest({ count: total })
      : m.communityPanelsNewest({ count: total });
}

function SharedRow({
  listing,
  onOpen,
  onChanged,
}: {
  listing: ListedRow;
  onOpen: () => void;
  onChanged: () => Promise<unknown>;
}) {
  const { control, error, box } = useListedStands(listing, onChanged);
  return (
    <li ref={box} data-setting-row="" data-shared-item={listing.id} className="fm-shared-row">
      <button type="button" className="fm-shared-open" data-shared-open="" onClick={onOpen}>
        <Chevron />
        <span className="fm-shared-who">
          <bdi className="fm-shared-name">{listing.name}</bdi>{" "}
          <span className="fm-shared-by">
            {m.communityBy({ author: listing.author, version: listing.version })}
          </span>
        </span>{" "}
        <bdi className="fm-shared-line">{listing.description}</bdi>
      </button>
      {control}
      {error && (
        <div style={{ flex: "0 0 100%", paddingInlineStart: 18, paddingBlockEnd: 14 }}>{error}</div>
      )}
    </li>
  );
}
