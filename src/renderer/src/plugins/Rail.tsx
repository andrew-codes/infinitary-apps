import { formatNumber } from "@shared/i18n/format";
import * as m from "@shared/i18n/messages.generated";
import { offForFocus } from "@shared/panelProjects";
import type { FrameTheme } from "@shared/plugins/frameDocument";
import type { RailSide } from "@shared/plugins/manifest";
import { feedRelativeAge } from "@shared/relativeAge";
import {
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { useHeldFocus } from "../app/projectFocus";
import { FOOT_COUNT, HEADER_COUNT, HEADERS_ONLY } from "../app/promptFoot";
import { useAtRest } from "../app/stage/atRest";
import { RowMenu } from "../design/core/RowMenu";
import { focusWithRing } from "../design/focus";
import { hasShellPainted } from "../design/reveals";
import { CreatePanelSlot } from "./CreatePanelSlot";
import type { PanelSource, SidePanelContribution } from "./contributions";
import { FrameMount } from "./frames/FrameMount";
import { knownArrangedPanels, pluginHost } from "./host";
import { PanelHeaderButtons } from "./PanelHeaderButtons";
import { askToRemovePanel } from "./PanelRemoveBar";
import { pushPanelFocus } from "./panelCards";
import { pressPanel, promptRemoveZone, railTargets, railZones, shownOnRail } from "./panelDrag";
import { noteEndedReads, PANEL_LET_GO_MS, usePanelLetGo } from "./panelLetGo";
import { isPanelRemoveKey, PANEL_MOVE_KEYS, PANEL_REMOVE_KEYS, panelStepOf } from "./panelMoveKeys";
import { panelRail, type RailSaid, shortParts, summaryLine, useRailSaid } from "./panelRail";
import { removablePanel } from "./panelRemoveQuestion";
import { railFolds, useRailFolds } from "./railFolds";
import { headersOnlyRoom, heldByLift, type RailRoom, railRoom } from "./railRoom";
import { railStore, useBodyFocusAsk, usePanelCollapsed, useRailLayout } from "./railStore";
import { SaidLine } from "./SaidLine";
import { SaidParts } from "./SaidParts";
import { SidePanelChrome } from "./SidePanelChrome";

/**
 * One of the two dock rails (D5). The rail renders only its mounted
 * panels, and a panel whose source says `null` renders nothing at all - so
 * an empty rail is an empty element, and the stylesheet gives a rail with
 * no shown panel zero width, no padding, and no paint (design/styles.css).
 * That is the whole of "empty means invisible": no measurement, no flag, no
 * frame of chrome before the first data arrives. A panel whose own code
 * took it off its rail (piece 5), or one the window's project focus takes
 * off (docs/project-focus.md), stays in it, hidden, so its page runs on
 * until it is let go;
 * a hidden panel is not a shown one, so it docks nothing. The left rail
 * opens with the create-your-own-panel slot while it shows (./CreatePanelSlot).
 * Behind Settings the rail is `away`: folded out of sight and inert, so no
 * key, F6 or pointer reaches its panels while their pages run on.
 */
export function Rail({
  side,
  panels,
  theme,
  away = false,
}: {
  side: RailSide;
  panels: readonly SidePanelContribution[];
  theme: FrameTheme;
  away?: boolean;
}) {
  const root = useRef<HTMLDivElement>(null);
  const layout = useRailLayout();
  const [, setSaidVersion] = useState(0);
  useEffect(() => panelRail.subscribe(() => setSaidVersion((version) => version + 1)), []);
  // The ladder's folds live in one store, which the window's answer about
  // its panels reads too (./railFolds.ts); a rail no longer drawn folds nothing.
  const room = useRailFolds(side);
  useEffect(() => () => railFolds.clear(side), [side]);
  const bodyHeights = useRef(new Map<string, number>());
  useLayoutEffect(() => {
    const rail = root.current;
    if (!rail) return;
    let frame = 0;
    const measure = () => {
      const style = getComputedStyle(rail);
      const px = (name: string) => Number.parseFloat(style.getPropertyValue(name)) || 0;
      const gap = px("row-gap");
      // Resolve design tokens through a physical probe, including calc() and zoom.
      const probe = document.createElement("div");
      probe.style.cssText =
        "position:absolute;visibility:hidden;height:var(--rail-body-min-height);width:var(--rail-header-height);" +
        // The rail's own padding when it does not end above the input (design/styles.css).
        "margin-top:var(--space-8);margin-bottom:max(var(--space-4),env(safe-area-inset-bottom))";
      rail.append(probe);
      const minimum = probe.getBoundingClientRect().height;
      const header = probe.getBoundingClientRect().width;
      const probed = getComputedStyle(probe);
      const ownPadding =
        Number.parseFloat(probed.marginTop) + Number.parseFloat(probed.marginBottom);
      probe.remove();
      const shown = panels.flatMap((panel) => {
        const node = rail.querySelector<HTMLElement>(`[data-side-panel="${CSS.escape(panel.id)}"]`);
        if (!node || node.hasAttribute("data-side-panel-off-rail")) return [];
        const body = node.querySelector<HTMLElement>("[data-side-panel-body]");
        if (body && !body.hidden && !node.hidden)
          bodyHeights.current.set(panel.id, body.scrollHeight);
        const natural = bodyHeights.current.get(panel.id) ?? minimum;
        return [
          {
            id: panel.id,
            end: panel.preferredPlacement.y,
            header,
            body: Math.min(natural, minimum + px("--space-4")),
            collapsed: railStore.isCollapsed(panel.id),
            pinned: layout.collapsedPanels[panel.id] === false,
          },
        ];
      });
      const newest = railStore.newestExpanded(shown.map((panel) => panel.id));
      const readings = shown.map((panel) => ({ ...panel, newest: panel.id === newest }));
      const slot = rail.querySelector<HTMLElement>("[data-create-panel-slot]:not([hidden])");
      const slotRoom = slot ? slot.offsetHeight + gap : 0;
      const height = rail.clientHeight - px("padding-top") - px("padding-bottom") - slotRoom;
      // A lifted rail's margin is the composer's growth: unlifted, it has none.
      // Read from tokens, not the current padding, which folding the rails zeroes.
      // The row's height, not the rail's: a rail is never shorter than its
      // padding, which under a tall main message passes the row's.
      const row = rail.parentElement?.clientHeight ?? 0;
      const unlifted = row - ownPadding - slotRoom;
      for (const element of rail.querySelectorAll(
        "[data-side-panel-body], [data-side-panel-body] > *, [data-side-panel-body] iframe",
      ))
        observer.observe(element);
      // Before the core writes the arrangement, the newest More pick still
      // leads the saved priority list.
      const picked = layout.morePick ?? layout.panelOrder?.[0];
      const ladder = rail.hasAttribute(HEADERS_ONLY) ? headersOnlyRoom : railRoom;
      const now = ladder(readings, height, gap, header, picked);
      const full = railRoom(readings, unlifted, gap, header, picked);
      const held = heldByLift(now, full);
      const alone = headersOnlyRoom(readings, unlifted, gap, header, picked);
      const atFoot = readings.filter(
        (panel) =>
          panel.end === "bottom" &&
          !full.hidden.has(panel.id) &&
          (panel.collapsed || full.folded.has(panel.id)),
      ).length;
      const more = (room: RailRoom) => (room.hidden.size ? 1 : 0);
      rail.setAttribute(FOOT_COUNT, String(atFoot + more(full)));
      rail.setAttribute(HEADER_COUNT, String(readings.length - alone.hidden.size + more(alone)));
      railFolds.note(side, { ...now, held });
    };
    const schedule = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(measure);
    };
    const observer = new ResizeObserver(schedule);
    observer.observe(rail);
    // A rail held taller than its row keeps its box as the row resizes.
    if (rail.parentElement) observer.observe(rail.parentElement);
    const mutations = new MutationObserver((changes) => {
      if (changes.some((change) => change.target !== rail || change.attributeName === HEADERS_ONLY))
        schedule();
    });
    mutations.observe(rail, {
      childList: true,
      subtree: true,
      characterData: true,
      attributes: true,
      attributeFilter: ["data-side-panel-off-rail", HEADERS_ONLY],
    });
    measure();
    return () => {
      observer.disconnect();
      mutations.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [panels, layout, side]);
  const hidden = panels.filter((panel) => room.hidden.has(panel.id));
  const resting = useAtRest(PANEL_LET_GO_MS);
  return (
    <div data-rail={side} ref={root} inert={away}>
      {side === "left" && <CreatePanelSlot />}
      {panels.map((panel) => (
        <PanelMount
          key={panel.id}
          panel={panel}
          theme={theme}
          resting={resting}
          folded={room.folded.has(panel.id)}
          held={room.held?.has(panel.id) === true}
          overflow={room.hidden.has(panel.id)}
        />
      ))}
      {hidden.length > 0 && (
        <div data-rail-more="" data-window-region="panel">
          <RowMenu
            label={m.panelRailFolded()}
            word={m.panelRailMore({ count: formatNumber(hidden.length) })}
            items={hidden.map((panel) => ({
              id: panel.id,
              label: panel.title,
              detail: moreDetail(panelRail.get(panel.id).summary),
              onSelect: () => {
                railStore.promote(panel.id, knownArrangedPanels(pluginHost.sidePanels.list()));
                requestAnimationFrame(() =>
                  document
                    .querySelector<HTMLButtonElement>(
                      `[data-side-panel="${CSS.escape(panel.id)}"] header [data-side-panel-chevron]`,
                    )
                    ?.focus(),
                );
              },
            }))}
          />
          <span data-rail-more-titles="">{hidden.map((panel) => panel.title).join(" · ")}</span>
          <svg
            aria-hidden="true"
            width="14"
            height="14"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            style={{ flexShrink: 0, marginInlineStart: "auto", color: "var(--fg-3)" }}
          >
            <path d="m9 6 6 6-6 6" />
          </svg>
        </div>
      )}
    </div>
  );
}

const notRunning: PanelSource<boolean> = { subscribe: () => () => {}, get: () => false };

/**
 * Gives a panel's frame focus, as a click on it would, before its document
 * is asked to put focus somewhere inside: a frame's own script cannot take
 * focus from elsewhere in the window (FRAME_ALLOW, docs/ui-plugins.md
 * "Focus and the frames"), but it may move focus inside a frame that holds it.
 */
function focusPanelFrame(id: string): void {
  document
    .querySelector<HTMLIFrameElement>(`[data-side-panel="${CSS.escape(id)}"] iframe`)
    ?.focus({ preventScroll: true });
}

/** One panel under its header, on a rail or in the phone layout's column (`../phone/PhonePanels.tsx`). */
export function PanelMount({
  panel,
  theme,
  resting,
  folded,
  held,
  overflow,
  column = false,
  whole = false,
}: {
  panel: SidePanelContribution;
  theme: FrameTheme;
  /** The window has gone `PANEL_LET_GO_MS` untouched (`useAtRest`). */
  resting: boolean;
  folded: boolean;
  held: boolean;
  overflow: boolean;
  /** In the phone layout's column, where a header folds its panel and never moves or removes it. */
  column?: boolean;
  /** A page of its own there, always open whatever its rail's fold. */
  whole?: boolean;
}) {
  const content = useSyncExternalStore(panel.source.subscribe, panel.source.get, panel.source.get);
  const running = panel.running ?? notRunning;
  const busy = useSyncExternalStore(running.subscribe, running.get, running.get) === true;
  const chosenCollapsed = usePanelCollapsed(panel.id);
  const collapsed = !whole && (chosenCollapsed || folded);
  const [reveal, setReveal] = useState(hasShellPainted);
  // Asked by F6 to take focus (railStore.askBodyFocus): the window gives
  // the panel's frame focus, as a click on it would, and asks the panel
  // (`asks.onFocus`) to put focus where a person starts in it. Asks from
  // before this mount are not this mount's.
  const focusAsked = useBodyFocusAsk(panel.id);
  const focusAnswered = useRef(focusAsked);
  useEffect(() => {
    if (focusAsked === focusAnswered.current) return;
    focusAnswered.current = focusAsked;
    focusPanelFrame(panel.id);
    pushPanelFocus(panel.id);
  }, [focusAsked, panel.id]);
  // A panel that speaks for itself (piece 5): what it said it holds, and
  // whether its own code has it on its rail. Off it, the chrome stays in
  // place, hidden, so its page runs on until it is let go and comes back
  // as it was.
  const said = useRailSaid(panel.id);
  const speaks = panel.rail !== undefined;
  // Off for the window's project focus (docs/project-focus.md, "Panels and
  // the focus"): the same out-of-sight place, so it keeps its page until
  // it is let go, its place, its collapse and the More pick, and comes back
  // as it was.
  const offForProject = offForFocus(useRailLayout(), panel.id, useHeldFocus());
  const offRail = (panel.rail?.decides === true && said.shown !== true) || offForProject;
  // Out of sight 15 seconds in a window at rest, its page is let go and
  // born again when it shows ("A panel let go", docs/ui-plugins.md). Only
  // a body kept out of sight has a page to let go: a collapsed panel that
  // does not speak has none.
  const keepBody = speaks || folded || overflow;
  const outOfSight = collapsed || offRail || overflow;
  const bodyHidden = outOfSight && (keepBody || !collapsed) && content !== null;
  const letGo = usePanelLetGo(panel.id, bodyHidden, resting);
  useKeptScroll(panel.id, letGo, content !== null);
  const summary = collapsed && speaks ? said.summary : null;
  const toggle = () => {
    setReveal(true);
    if (folded) railStore.expand(panel.id);
    else railStore.toggleCollapsed(panel.id);
  };
  // The header is the panel's handle (INF-2344): a press that travels
  // picks it up, ⌥ and an arrow on its controls moves it one place.
  const removable = column ? undefined : removablePanel(panel);
  const onHeaderPointerDown = (event: ReactPointerEvent<HTMLElement>) => {
    const section = event.currentTarget.closest<HTMLElement>("[data-side-panel]");
    if (!section) return;
    pressPanel(event.nativeEvent, {
      panelId: panel.id,
      handle: event.currentTarget,
      source: section,
      title: panel.title,
      targets: () => railTargets(panel.id),
      zones: railZones,
      drop: (move) =>
        railStore.move(panel.id, move, knownArrangedPanels(pluginHost.sidePanels.list())),
      // Only a panel the captain may remove offers the remove zone.
      ...(removable
        ? {
            remove: {
              box: promptRemoveZone,
              rest: m.panelRemoveZone(),
              lit: m.panelRemoveNamed({ title: panel.title }),
              ask: () => askToRemovePanel(removable),
            },
          }
        : {}),
    });
  };
  const onHeaderKeyDown = (event: ReactKeyboardEvent<HTMLElement>) => {
    const onChevron = (event.target as HTMLElement).hasAttribute("data-side-panel-chevron");
    if (onChevron && isPanelRemoveKey(event)) {
      // On the app's own panels and a runbook's, ⌫ does nothing.
      if (!removable) return;
      event.preventDefault();
      askToRemovePanel(removable);
      return;
    }
    const step = panelStepOf(event);
    if (!step) return;
    event.preventDefault();
    const moved = railStore.step(
      panel.id,
      step,
      knownArrangedPanels(pluginHost.sidePanels.list()),
      shownOnRail,
    );
    // The chevron is drawn again in its new place: focus follows it there.
    if (!moved) return;
    requestAnimationFrame(() => {
      const chevron = document.querySelector<HTMLButtonElement>(
        `[data-side-panel="${CSS.escape(panel.id)}"] header [data-side-panel-chevron]`,
      );
      if (chevron) focusWithRing(chevron);
    });
  };
  if (content === null) return null;
  return (
    <SidePanelChrome
      id={panel.id}
      {...(column
        ? {}
        : {
            onHeaderPointerDown,
            onHeaderKeyDown,
            moveKeys: removable ? `${PANEL_MOVE_KEYS} ${PANEL_REMOVE_KEYS}` : PANEL_MOVE_KEYS,
          })}
      hidden={offRail || overflow}
      offRail={offRail}
      folded={folded}
      held={held}
      keepBody={keepBody}
      title={panel.title}
      attribution={panel.attribution}
      running={busy}
      status={panel.Status ? <panel.Status content={content} title={panel.title} /> : undefined}
      size={panel.size}
      newestLast={panel.newestLast}
      placementY={panel.preferredPlacement.y}
      collapsed={collapsed}
      onToggleCollapsed={toggle}
      compact={
        summary ? (
          <SaidSummary summary={summary} panelTitle={panel.title} onOpen={toggle} />
        ) : undefined
      }
      compactReplacesTitle={summary !== null && summaryLine(summary) !== null}
      headerTool={
        panel.header?.length ? (
          <PanelHeaderButtons panel={panel} collapsed={collapsed} />
        ) : undefined
      }
    >
      {letGo ? null : panel.frame ? (
        <TemplatePanelBody panel={panel} theme={theme} reveal={reveal} />
      ) : (
        panel.Body && <panel.Body content={content} />
      )}
    </SidePanelChrome>
  );
}

/**
 * How long a page born again has, once its body shows, to grow tall enough
 * for its kept scroll place: one that draws shorter than it was never fits, and putting the
 * place back much later would jump a body the person is reading.
 */
const KEPT_SCROLL_WAIT_MS = 5_000;

/**
 * Brings a panel's body back to the scroll place it had when its page was
 * let go: the page born again draws from nothing, so the body is put back
 * once it is tall enough to hold that place, unless the person scrolls,
 * presses or types in the body first. A body laid out from its end
 * (`newestLast`) counts its place from the end, so the sign is kept. The
 * body is observed only while a place waits to be put back.
 */
function useKeptScroll(id: string, letGo: boolean, mounted: boolean): void {
  const place = useRef(0);
  const [pending, setPending] = useState<number | null>(null);
  useEffect(() => {
    if (letGo) setPending(place.current);
  }, [letGo]);
  useEffect(() => {
    if (!mounted || pending !== null) return;
    const section = panelSection(id);
    if (!section) return;
    const onScroll = (event: Event) => {
      if (event.target !== panelBody(section)) return;
      place.current = (event.target as HTMLElement).scrollTop;
    };
    section.addEventListener("scroll", onScroll, { capture: true, passive: true });
    return () => section.removeEventListener("scroll", onScroll, { capture: true });
  }, [id, mounted, pending]);
  useEffect(() => {
    if (!mounted || letGo || pending === null) return;
    const section = panelSection(id);
    if (!section) return;
    const done = () => setPending(null);
    // The wait starts when the body shows: a touch of the window brings a
    // page back while its panel may still be collapsed or off its rail.
    let giveUp: number | undefined;
    const restore = () => {
      const element = panelBody(section);
      if (!element || element.hidden || section.hidden) return;
      giveUp ??= window.setTimeout(done, KEPT_SCROLL_WAIT_MS);
      if (element.scrollHeight - element.clientHeight < Math.abs(pending)) return;
      element.scrollTop = pending;
      done();
    };
    const ownMove = (event: Event) => {
      if (panelBody(section)?.contains(event.target as Node)) done();
    };
    const resize = new ResizeObserver(restore);
    const observeBody = () => {
      resize.disconnect();
      const element = panelBody(section);
      if (!element) return;
      resize.observe(element);
      for (const child of element.children) resize.observe(child);
    };
    const mutations = new MutationObserver(() => {
      observeBody();
      restore();
    });
    mutations.observe(section, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["hidden"],
    });
    observeBody();
    restore();
    section.addEventListener("wheel", ownMove, { capture: true, passive: true });
    section.addEventListener("pointerdown", ownMove, { capture: true });
    section.addEventListener("keydown", ownMove, { capture: true });
    return () => {
      window.clearTimeout(giveUp);
      resize.disconnect();
      mutations.disconnect();
      section.removeEventListener("wheel", ownMove, { capture: true });
      section.removeEventListener("pointerdown", ownMove, { capture: true });
      section.removeEventListener("keydown", ownMove, { capture: true });
    };
  }, [id, letGo, mounted, pending]);
}

function panelSection(id: string): HTMLElement | null {
  return document.querySelector<HTMLElement>(`[data-side-panel="${CSS.escape(id)}"]`);
}

function panelBody(section: HTMLElement): HTMLElement | null {
  return section.querySelector<HTMLElement>(":scope > [data-side-panel-body]");
}

/**
 * A Tier-2 panel's template in the frame vehicle, inside the host's chrome
 * (docs/ui-plugins.md, phase 2). The mount lives as long as the panel has
 * something to show and is not let go; its data is pushed over the bridge
 * from the reads the plugin declared, and it raises no action: a template
 * is display. A `fill` panel's frame takes the body's height; a `content` panel's
 * follows the document's own height as the bridge reports it, from zero,
 * rounded up to fit its viewport, with scrolling owned by the host.
 */
function TemplatePanelBody({
  panel,
  theme,
  reveal,
}: {
  panel: SidePanelContribution;
  theme: FrameTheme;
  reveal: boolean;
}) {
  if (!panel.frame) return null;
  return (
    <FrameMount
      title={panel.title}
      reveal={reveal}
      template={panel.frame}
      spec={{
        pluginId: panel.pluginId,
        reads: pluginHost.declaredReads(panel.pluginId),
        grant: pluginHost.grantOf(panel.pluginId),
        actions: [],
        onAction: () => undefined,
        onEnd: (reads) => noteEndedReads(panel.id, reads),
      }}
      theme={theme}
      layout={panel.size === "fill" ? "fill" : "auto"}
      minAutoHeight={0}
      maxAutoHeight={FRAME_PANEL_MAX_AUTO_HEIGHT}
    />
  );
}

/**
 * What a collapsed panel said it holds (`rail.summarize`), drawn as the
 * app's own chrome: its parts in a row, whole (./SaidParts.tsx), the one
 * that matters in the primary color, as the Tasks panel's waiting count
 * is. A line among them
 * (`PanelSummaryLine`) leads in the title's place (./SaidLine.tsx), and
 * the short parts follow it at the right.
 */
function SaidSummary({
  summary,
  panelTitle,
  onOpen,
}: {
  summary: NonNullable<RailSaid["summary"]>;
  panelTitle: string;
  onOpen: () => void;
}) {
  const line = summaryLine(summary);
  const now = useMinuteClock(summary.some((part) => "since" in part));
  const parts = shortParts(summary, now);
  if (!line) return <SaidParts parts={parts} fit />;
  return (
    <>
      <SaidLine line={line} panelTitle={panelTitle} onOpen={onOpen} />
      {parts.length > 0 && (
        <SaidParts
          parts={parts}
          fit={false}
          style={{
            fontFamily: "var(--font-mono)",
            fontSize: "var(--text-xs)",
            color: "var(--fg-3)",
            whiteSpace: "nowrap",
            flexShrink: 0,
            // Trimmed to its x-height, as the line's words are (FeedLine).
            textBox: "trim-both ex alphabetic",
          }}
        />
      )}
    </>
  );
}

/** A collapsed panel's summary in the More row's words: its line and short parts, in order. */
function moreDetail(summary: RailSaid["summary"]): string | undefined {
  if (!summary) return undefined;
  const now = Date.now();
  return summary
    .map((part) =>
      "line" in part ? part.line : "since" in part ? feedRelativeAge(part.since, now) : part.text,
    )
    .join(" · ");
}

/**
 * The time a summary's ages are drawn at, a new value each minute while
 * `ticks`, as the feed's own ages move: the page that said them may be let go.
 */
function useMinuteClock(ticks: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!ticks) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, [ticks]);
  return now;
}

/** Content panels may consume all of the rail height their siblings leave. */
export const FRAME_PANEL_MAX_AUTO_HEIGHT = Number.POSITIVE_INFINITY;
