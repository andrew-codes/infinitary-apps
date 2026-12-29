import { appPanelTitleWords } from "@shared/appPanelWords";
import * as m from "@shared/i18n/messages.generated";
import { chordLabel } from "@shared/keyboard";
import { arrangePanels, RAIL_SLOTS, resetChangesLayout } from "@shared/panelArrangement";
import { offForFocus } from "@shared/panelProjects";
import type { RailSide, RailY } from "@shared/plugins/manifest";
import { isPanelHidden } from "@shared/preferences";
import type React from "react";
import { useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState } from "react";
import { useProjectFocus } from "../app/projectFocus";
import { Button, focusWithRing, KeyCap, MicroLabel, RowMenu, Switch } from "../design";
import { thisDesktop } from "../design/core/desktop";
import type { SidePanelContribution } from "../plugins/contributions";
import { knownArrangedPanels, pluginHost, useContributions } from "../plugins/host";
import {
  columnTargets,
  type DropGroup,
  type PanelDropTarget,
  pressPanel,
} from "../plugins/panelDrag";
import {
  isPanelRemoveKey,
  PANEL_MOVE_KEYS,
  PANEL_REMOVE_KEYS,
  panelStepOf,
} from "../plugins/panelMoveKeys";
import { panelRail } from "../plugins/panelRail";
import { createRemoveFlow, removablePanel, useRemoveFlow } from "../plugins/panelRemoveQuestion";
import { RemoveQuestion } from "../plugins/RemoveQuestion";
import { railFolds } from "../plugins/railFolds";
import { railStore, useRailLayout } from "../plugins/railStore";
import { AddedPanelGroup } from "./AddedPanelGroup";
import { CommunityDoor } from "./CommunityDoor";
import { RowKeptLine } from "./PanelRowRemove";
import { ProjectPanelGroup } from "./ProjectPanelRows";
import { ProjectsPicker, ProjectsTag, usePickerProjects } from "./ProjectsPicker";
import {
  GROUP_WORDS,
  groupLabel,
  PANELS_WORDS,
  type PanelRowFacts,
  panelGroups,
  panelRowState,
  RAIL_WORDS,
  rowStep,
  stateWords,
} from "./panelsWords";
import { ShareSaid, useShare } from "./ShareItem";
import { ROW_GAP, SECTION_GAP } from "./settingRows";

/** Where a line under a row starts, at its title: the row's padding, its grip and their gap. */
const UNDER_ROW_START = "calc(var(--space-6) + var(--space-2))";

/**
 * Settings → Panels (INF-2344; design skill
 * `components/core/PanelsSettings.prompt.md`): the saved arrangement as a
 * list, each rail's top and bottom groups in order, every panel in them,
 * hidden ones included, and the app's own panels still waiting on their
 * gate. A row moves by dragging or with ⌥ and an arrow, Space shows or
 * hides it, Enter opens or collapses it, P or Projects in a row's ⋯ menu opens
 * the projects picker under it (./ProjectsPicker.tsx); Reset to defaults puts every panel
 * back where it asks to be; ⌫ or Remove in that menu asks to remove one
 * of the captain's own or added panels in the row. Every change is the rails' own (`railStore`), so
 * the rails and this list never disagree.
 */

const SIDES: readonly RailSide[] = ["left", "right"];
const ENDS: readonly RailY[] = ["top", "bottom"];

/** Re-renders on every record a row's state reads: the rails' room, what each panel said, and its data. */
function useRowFacts(panels: readonly SidePanelContribution[]): void {
  const [, bump] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    const offs = [
      panelRail.subscribe(bump),
      railFolds.subscribe(bump),
      ...panels.map((panel) => panel.source.subscribe(bump)),
    ];
    return () => {
      for (const off of offs) off();
    };
  }, [panels]);
}

/** Whether this build keeps knowledge, so a shut Knowledge gate is worth a row. */
function useKnowledgeKept(): boolean {
  const [kept, setKept] = useState(false);
  useEffect(() => {
    let cancelled = false;
    void window.infinitary?.knowledge
      ?.enabled()
      .then(({ enabled }) => {
        if (!cancelled) setKept(enabled);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);
  return kept;
}

/** The places the tab's groups offer a held row, read from the list as drawn now. */
function listTargets(panelId: string): PanelDropTarget[] {
  return SIDES.flatMap((side) => {
    const block = document.querySelector<HTMLElement>(`[data-panels-rail="${side}"]`);
    if (!block) return [];
    const area = block.getBoundingClientRect();
    const groups = ENDS.map((y): DropGroup & { box: DOMRect | undefined } => {
      const list = block.querySelector<HTMLElement>(`[data-panels-group="${side}:${y}"]`);
      const box = list?.getBoundingClientRect();
      const items = list
        ? [...list.querySelectorAll<HTMLElement>("[data-panels-row]")].map((row) => {
            const at = row.getBoundingClientRect();
            return {
              id: row.getAttribute("data-panels-row") ?? "",
              top: at.top,
              bottom: at.bottom,
            };
          })
        : [];
      return {
        slot: { x: side, y },
        items,
        box,
        empty: {
          y: box ? (box.top + box.bottom) / 2 : area.top,
          ...(box
            ? { zone: { left: box.left, top: box.top, right: box.right, bottom: box.bottom } }
            : {}),
        },
      };
    });
    const across = groups.find((group) => group.box)?.box;
    return columnTargets(panelId, groups, {
      area: { left: area.left, top: area.top, right: area.right, bottom: area.bottom },
      left: across?.left ?? area.left,
      width: across?.width ?? area.width,
      gap: 0,
    });
  });
}

function rowOf(id: string): HTMLElement | null {
  return document.querySelector<HTMLElement>(`[data-panels-row="${CSS.escape(id)}"]`);
}

function focusRow(id: string): void {
  requestAnimationFrame(() => {
    const row = rowOf(id);
    if (row) focusWithRing(row);
  });
}

/**
 * React hands a row the events of its open menu too, though the menu is drawn
 * on the page's body: an arrow there would move the row focus, and Enter
 * would collapse the panel instead of picking.
 */
function fromOpenMenu(event: React.SyntheticEvent<HTMLLIElement>): boolean {
  return !event.currentTarget.contains(event.target as Node);
}

/**
 * The row leaves its ⋯ the press, or one that slides a little would drag the
 * row and never open the menu. It skips the event rather than stopping it:
 * another row's open menu closes on hearing it.
 */
function onMenuButton(event: React.SyntheticEvent<HTMLLIElement>): HTMLElement | null {
  return (event.target as Element).closest<HTMLElement>('[aria-haspopup="menu"]');
}

/**
 * Enter and Space on the ⋯ open its menu. While that is open every key is
 * the menu's: focus is still on the ⋯ until the menu is drawn, and an arrow
 * the row also took then would pull focus out of the menu a frame later.
 */
function menuButtonKey(event: React.KeyboardEvent<HTMLLIElement>): boolean {
  const button = onMenuButton(event);
  if (!button) return false;
  return (
    event.key === "Enter" || event.key === " " || button.getAttribute("aria-expanded") === "true"
  );
}

export function PanelsTab() {
  const registered = useContributions(pluginHost.sidePanels);
  const layout = useRailLayout();
  useRowFacts(registered);
  const knowledgeKept = useKnowledgeKept();
  const [focused, setFocused] = useState<string | null>(null);
  const [resetArmed, setResetArmed] = useState(false);
  // The list's own remove question, drawn in its row (../plugins/RemoveQuestion.tsx).
  const removeFlow = useMemo(
    () => createRemoveFlow((id) => window.infinitary.plugins.personal.remove(id)),
    [],
  );
  const question = useRemoveFlow(removeFlow);
  const asked = question.kind === "idle" ? null : question.panel.id;
  // The row focus goes to once the question ends: its own, or after a removal the one in its place.
  const askedFrom = useRef<{ id: string; next: string[] } | null>(null);
  const [kept, setKept] = useState<{ id: string; kind: "app" | "runbook" } | null>(null);
  // The row whose projects picker is open under it.
  const [picking, setPicking] = useState<string | null>(null);
  const pickerProjects = usePickerProjects();
  const sharing = useShare();
  /** A panel built in the captain's own workspace, the only folders a share reads; one added from a folder may name no maker either. */
  const mine = (id: string) => sharing.offered && byId.get(id)?.removal?.source === "yours";
  const { focus, projectNames } = useProjectFocus();

  const byId = new Map(registered.map((panel) => [panel.id, panel]));
  const known = knownArrangedPanels(registered);
  const waiting = (id: string): PanelRowFacts["present"] | null => {
    if (byId.has(id)) return true;
    if (id === "automation") return "automation";
    if (id === "knowledge" && knowledgeKept) return "knowledge";
    return null;
  };
  const listed = (id: string) => waiting(id) !== null;
  const arrangement = arrangePanels(layout, known);
  const groups = panelGroups(arrangement, listed);
  const order = groups.flatMap((group) => group.ids);
  const current = focused !== null && order.includes(focused) ? focused : (order[0] ?? null);

  const atDefaults = !resetChangesLayout(layout, known);
  const anyMine = registered.some((panel) => mine(panel.id));

  const previousQuestion = useRef(question);
  // Before the frame the window's lost-focus guard acts in.
  useLayoutEffect(() => {
    const was = previousQuestion.current;
    previousQuestion.current = question;
    if (was.kind === "idle" || question.kind !== "idle") return;
    const from = askedFrom.current;
    askedFrom.current = null;
    if (!from) return;
    // Removing goes to idle only once the core removed the panel.
    const ids = was.kind === "removing" ? from.next : [from.id];
    for (const id of ids) {
      const row = rowOf(id);
      if (row) {
        setFocused(id);
        focusWithRing(row);
        return;
      }
    }
  }, [question]);

  const askToRemove = (id: string) => {
    const panel = byId.get(id);
    const removable = panel ? removablePanel(panel) : null;
    if (!removable) {
      setKept({ id, kind: panel?.runbook ? "runbook" : "app" });
      return;
    }
    const at = order.indexOf(id);
    askedFrom.current = {
      id,
      next: [...order.slice(at + 1), ...order.slice(0, Math.max(at, 0)).reverse()],
    };
    removeFlow.dispatch({ kind: "ask", panel: removable });
  };

  const titleOf = (id: string) => byId.get(id)?.title ?? appPanelTitleWords(id)?.() ?? id;
  const stateOf = (id: string) => {
    const panel = byId.get(id);
    const side = RAIL_SLOTS.find((slot) => arrangement[slot.x][slot.y].includes(id))?.x ?? "left";
    const said = panelRail.get(id);
    return panelRowState({
      hidden: isPanelHidden(layout, id),
      offInFocus: offForFocus(layout, id, focus),
      present: waiting(id) ?? true,
      empty:
        panel !== undefined &&
        (panel.source.get() === null || (panel.rail?.decides === true && said.shown !== true)),
      gathered: railFolds.of(side).hidden.has(id),
      collapsed: railStore.isCollapsed(id),
    });
  };

  const togglePicker = (id: string) => setPicking((open) => (open === id ? null : id));

  const onRowKey = (event: React.KeyboardEvent<HTMLLIElement>, id: string) => {
    if (fromOpenMenu(event) || menuButtonKey(event)) return;
    if (asked === id) {
      // The question's own buttons keep their keys; Escape puts the row back.
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      removeFlow.dispatch({ kind: "close" });
      return;
    }
    if (event.target === event.currentTarget && isPanelRemoveKey(event)) {
      event.preventDefault();
      askToRemove(id);
      return;
    }
    const step = panelStepOf(event);
    if (step) {
      event.preventDefault();
      if (railStore.step(id, step, known, listed)) focusRow(id);
      return;
    }
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    if (event.key === " ") {
      event.preventDefault();
      if (isPanelHidden(layout, id)) railStore.show(id);
      else railStore.hide(id);
      return;
    }
    if (event.key === "Enter") {
      event.preventDefault();
      railStore.toggleCollapsed(id);
      return;
    }
    if (event.key.toLowerCase() === "p" && !event.shiftKey) {
      event.preventDefault();
      togglePicker(id);
      return;
    }
    if (event.key.toLowerCase() === "s" && !event.shiftKey && mine(id)) {
      event.preventDefault();
      if (!sharing.busy) void sharing.share({ kind: "panel", id });
      return;
    }
    const next = rowStep(event.key, order, id);
    if (next === null) return;
    event.preventDefault();
    setFocused(next);
    focusRow(next);
  };

  const onRowPress = (event: React.PointerEvent<HTMLLIElement>, id: string) => {
    // A row asking about its removal does not drag.
    if (asked === id || fromOpenMenu(event) || onMenuButton(event)) return;
    pressPanel(event.nativeEvent, {
      panelId: id,
      handle: event.currentTarget,
      source: event.currentTarget,
      title: titleOf(id),
      targets: () => listTargets(id),
      drop: (move) => {
        railStore.move(id, move, known);
        setFocused(id);
      },
    });
  };

  const keys = thisDesktop().keys;
  const alt = (key: string) => chordLabel({ key, alt: true }, keys);

  return (
    <div data-panels-settings="">
      <p
        style={{
          margin: `0 0 ${ROW_GAP}`,
          fontSize: "var(--text-sm)",
          color: "var(--fg-3)",
        }}
      >
        {PANELS_WORDS.intro}
      </p>
      <div
        data-panels-rails=""
        style={{
          display: "grid",
          gap: "var(--space-6)",
        }}
      >
        {SIDES.map((side) => (
          <section
            key={side}
            data-panels-rail={side}
            aria-label={RAIL_WORDS[side]}
            style={{ display: "flex", flexDirection: "column", gap: "var(--space-3)" }}
          >
            <MicroLabel>{RAIL_WORDS[side]}</MicroLabel>
            {ENDS.map((y) => {
              const group = groups.find((one) => one.slot.x === side && one.slot.y === y);
              const ids = group?.ids ?? [];
              return (
                <div
                  key={y}
                  style={{ display: "flex", flexDirection: "column", gap: "var(--space-2)" }}
                >
                  <span style={{ fontSize: "var(--text-xs)", color: "var(--fg-3)" }}>
                    {GROUP_WORDS[y]}
                  </span>
                  <ul
                    data-panels-group={`${side}:${y}`}
                    aria-label={groupLabel(side, y)}
                    style={{
                      listStyle: "none",
                      margin: 0,
                      padding: 0,
                      background: "var(--bg-1)",
                      borderRadius: "var(--radius-m)",
                      overflow: "hidden",
                    }}
                  >
                    {ids.length === 0 && (
                      <li
                        data-panels-empty=""
                        style={{
                          height: 40,
                          display: "flex",
                          alignItems: "center",
                          padding: "0 var(--space-3)",
                          fontSize: "var(--text-sm)",
                          color: "var(--fg-3)",
                        }}
                      >
                        {PANELS_WORDS.noPanels}
                      </li>
                    )}
                    {ids.flatMap((id) => {
                      const state = stateOf(id);
                      const words = stateWords(state, focus ? projectNames.get(focus) : undefined);
                      const projects = railStore.projectsOf(id);
                      const hidden = state === "hidden";
                      const title = titleOf(id);
                      const attribution = byId.get(id)?.attribution ?? null;
                      const panel = byId.get(id);
                      const removable = panel ? removablePanel(panel) : null;
                      const keptLine = kept?.id === id ? kept.kind : null;
                      const item = { kind: "panel" as const, id };
                      const shared = sharing.line(item);
                      const row = (
                        <li
                          key={id}
                          data-panels-row={id}
                          data-panels-state={state}
                          tabIndex={id === current ? 0 : -1}
                          aria-label={`${title}, ${words}`}
                          aria-keyshortcuts={`${PANEL_MOVE_KEYS} Space Enter P${mine(id) ? " S" : ""}${removable ? ` ${PANEL_REMOVE_KEYS}` : ""}`}
                          data-panels-asking={asked === id ? "" : undefined}
                          onFocus={() => setFocused(id)}
                          onBlur={(event) => {
                            // Leaving the row puts its state back.
                            if (!event.currentTarget.contains(event.relatedTarget as Node | null))
                              setKept((line) => (line?.id === id ? null : line));
                          }}
                          onKeyDown={(event) => onRowKey(event, id)}
                          onPointerDown={(event) => onRowPress(event, id)}
                          style={{
                            boxSizing: "border-box",
                            height: 40,
                            display: "flex",
                            alignItems: "center",
                            gap: "var(--space-3)",
                            padding: "var(--space-2) var(--space-3)",
                            cursor: asked === id ? "default" : "grab",
                            outlineOffset: -1,
                          }}
                        >
                          {asked === id && question.kind !== "idle" ? (
                            <RemoveQuestion state={question} flow={removeFlow} />
                          ) : (
                            <>
                              <svg
                                aria-hidden="true"
                                width="14"
                                height="14"
                                viewBox="0 0 24 24"
                                fill="none"
                                stroke="currentColor"
                                strokeWidth="1.5"
                                strokeLinecap="round"
                                style={{ flexShrink: 0, color: "var(--fg-3)" }}
                              >
                                <circle cx="9" cy="5" r="1" />
                                <circle cx="9" cy="12" r="1" />
                                <circle cx="9" cy="19" r="1" />
                                <circle cx="15" cy="5" r="1" />
                                <circle cx="15" cy="12" r="1" />
                                <circle cx="15" cy="19" r="1" />
                              </svg>
                              <span
                                style={{
                                  fontSize: "var(--text-base)",
                                  fontWeight: 500,
                                  color: hidden ? "var(--fg-3)" : "var(--fg-1)",
                                  whiteSpace: "nowrap",
                                  overflow: "hidden",
                                  textOverflow: "ellipsis",
                                  minWidth: 0,
                                }}
                              >
                                {title}
                              </span>
                              {attribution !== null && (
                                <span
                                  style={{
                                    fontFamily: "var(--font-mono)",
                                    fontSize: "var(--text-xs)",
                                    color: "var(--fg-3)",
                                    whiteSpace: "nowrap",
                                    flexShrink: 0,
                                  }}
                                >
                                  {attribution}
                                </span>
                              )}
                              {keptLine ? (
                                <RowKeptLine kind={keptLine} />
                              ) : (
                                <span
                                  data-panels-state-words=""
                                  style={{
                                    marginInlineStart: "auto",
                                    fontSize: "var(--text-sm)",
                                    color: "var(--fg-3)",
                                    whiteSpace: "nowrap",
                                    overflow: "hidden",
                                    textOverflow: "ellipsis",
                                    minWidth: 0,
                                    textAlign: "end",
                                  }}
                                >
                                  {words}
                                </span>
                              )}
                              <ProjectsTag saved={projects} names={pickerProjects.names} />
                              <Switch
                                tabIndex={-1}
                                checked={!hidden}
                                aria-label={PANELS_WORDS.show(title)}
                                onChange={(show) =>
                                  show ? railStore.show(id) : railStore.hide(id)
                                }
                              />
                              <RowMenu
                                label={PANELS_WORDS.actions(title)}
                                size={24}
                                triggerTabIndex={-1}
                                restoreFocus={() => rowOf(id)}
                                items={[
                                  {
                                    id: "projects",
                                    label: PANELS_WORDS.projects,
                                    keys: chordLabel({ key: "p" }, keys),
                                    keyShortcuts: "P",
                                    onSelect: () => togglePicker(id),
                                  },
                                  ...(mine(id)
                                    ? [
                                        {
                                          id: "share",
                                          label: m.listingShareButton(),
                                          keys: chordLabel({ key: "s" }, keys),
                                          keyShortcuts: "S",
                                          disabled: sharing.busy,
                                          onSelect: () => void sharing.share(item),
                                        },
                                      ]
                                    : []),
                                  ...(removable
                                    ? [
                                        { separator: true as const },
                                        {
                                          id: "remove",
                                          label: m.panelRemoveConfirm(),
                                          tone: "danger" as const,
                                          keys: chordLabel({ key: "Backspace" }, keys),
                                          keyShortcuts: PANEL_REMOVE_KEYS,
                                          onSelect: () => askToRemove(id),
                                        },
                                      ]
                                    : []),
                                ]}
                              />
                            </>
                          )}
                        </li>
                      );
                      const rows = [row];
                      if (shared)
                        rows.push(
                          <li
                            key={`${id}:share`}
                            data-panels-share={id}
                            style={{
                              paddingBlock: "0 var(--space-2)",
                              paddingInlineStart: UNDER_ROW_START,
                              paddingInlineEnd: "var(--space-3)",
                            }}
                          >
                            <ShareSaid line={shared} />
                          </li>,
                        );
                      if (picking !== id) return rows;
                      return [
                        ...rows,
                        <li
                          key={`${id}:projects`}
                          data-panels-picker={id}
                          style={{
                            paddingBlock: "var(--space-2) var(--space-3)",
                            paddingInlineStart: UNDER_ROW_START,
                            paddingInlineEnd: "var(--space-3)",
                            background: "var(--bg-2)",
                          }}
                        >
                          <ProjectsPicker
                            name={id}
                            legend={PANELS_WORDS.projectsLegend(title)}
                            projects={pickerProjects.offered}
                            saved={projects}
                            onSave={(next) => {
                              railStore.setProjects(id, next);
                              return undefined;
                            }}
                            onClose={() => {
                              setPicking(null);
                              focusRow(id);
                            }}
                          />
                        </li>,
                      ];
                    })}
                  </ul>
                </div>
              );
            })}
          </section>
        ))}
      </div>
      <p
        data-panels-keys=""
        style={{
          display: "flex",
          flexWrap: "wrap",
          alignItems: "center",
          gap: "var(--space-1) var(--space-2)",
          margin: `${ROW_GAP} 0 0`,
          fontSize: "var(--text-xs)",
          color: "var(--fg-3)",
        }}
      >
        <KeyCap>{alt("ArrowUp")}</KeyCap>
        <KeyCap>{alt("ArrowDown")}</KeyCap>
        <span>{PANELS_WORDS.keys.move}</span>
        <KeyCap>{alt("ArrowLeft")}</KeyCap>
        <KeyCap>{alt("ArrowRight")}</KeyCap>
        <span>{PANELS_WORDS.keys.otherRail}</span>
        <KeyCap>{chordLabel({ key: " " }, keys)}</KeyCap>
        <span>{PANELS_WORDS.keys.showOrHide}</span>
        <KeyCap>{chordLabel({ key: "Enter" }, keys)}</KeyCap>
        <span>{PANELS_WORDS.keys.openOrCollapse}</span>
        <KeyCap>{chordLabel({ key: "p" }, keys)}</KeyCap>
        <span>{PANELS_WORDS.keys.projects}</span>
        {anyMine && (
          <>
            <KeyCap>{chordLabel({ key: "s" }, keys)}</KeyCap>
            <span>{PANELS_WORDS.keys.share}</span>
          </>
        )}
        <KeyCap>{chordLabel({ key: "Backspace" }, keys)}</KeyCap>
        <span>{PANELS_WORDS.keys.remove}</span>
      </p>
      <AddedPanelGroup />
      <ProjectPanelGroup />
      <CommunityDoor to="community-panels" />
      <div style={{ marginTop: SECTION_GAP }}>
        <Button
          variant={resetArmed ? "danger" : "ghost"}
          size="sm"
          data-panels-reset=""
          disabled={atDefaults && !resetArmed}
          onClick={() => {
            if (!resetArmed) {
              setResetArmed(true);
              return;
            }
            setResetArmed(false);
            railStore.resetArrangement(known);
          }}
          onBlur={() => setResetArmed(false)}
        >
          {resetArmed ? PANELS_WORDS.confirmReset : PANELS_WORDS.reset}
        </Button>
      </div>
    </div>
  );
}
