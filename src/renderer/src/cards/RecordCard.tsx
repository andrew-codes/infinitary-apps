import type { DropTaskReview, TaskLifecycleOp } from "@shared/cards";
import { type ReportSecretPlace, reportSecretPlaceSchema } from "@shared/hiddenSecrets";
import * as m from "@shared/i18n/messages.generated";
import { isSafeCardHref } from "@shared/linkify";
import type { FrameTheme } from "@shared/plugins/frameDocument";
import { partsDoTheWork, partsSentenceSpeaks } from "@shared/recordAttention";
import { recordBarOf } from "@shared/recordBar";
import { recordOffersCloseDone } from "@shared/recordCloseDone";
import { recordProofDemo, recordProofPictures } from "@shared/recordProof";
import { recordStartOf } from "@shared/recordStart";
import { browserDriverOf } from "@shared/taskBrowser";
import { taskFactsOf, taskPriorityWords } from "@shared/taskFacts";
import type { TaskDetail } from "@shared/tasks";
import { presentTask } from "@shared/taskWaiting";
import { taskWaitStatus } from "@shared/taskWaits";
import { RIGOR_LABELS } from "@shared/vocabulary";
import { type ComponentProps, type RefObject, useEffect, useMemo, useRef, useState } from "react";
import { bringForwardHeld } from "../app/bringForwardHeld";
import { usePrivateVersion } from "../app/PrivateText";
import { drawsSecretBars, secretDrawn, secretState, showSecret } from "../app/privateOnScreen";
import { PRIVATE_WORDS } from "../app/privateWords";
import { focusPanelCard } from "../app/shellCommands";
import type { RecordView } from "../app/stack";
import { useShellStore } from "../app/store";
import { useModelNames } from "../app/useModelNames";
import { useProjectFact } from "../character/crew/useCrewBoard";
import { ResponseCard } from "../design/cards/ResponseCard";
import { RecordCell, TaskFactRows, TaskFactStrip, useMinute } from "../design/core/TaskFacts";
import { TaskResourceUse } from "../design/core/TaskResourceUse";
import { MacPrompt } from "../devices/MacPrompt";
import { recordTemplate } from "../plugins/builtin";
import { BUILTIN_PLUGIN_ID } from "../plugins/builtin/manifest";
import { FrameMount } from "../plugins/frames/FrameMount";
import { windowGesture } from "../plugins/frames/frameActivation";
import { whenFrameHeld } from "../plugins/frames/frameFocus";
import { pluginHost } from "../plugins/host";
import {
  knowledgeOpenSchema,
  openKnowledgeEntry,
  useKnowledgeHere,
} from "../plugins/point/openKnowledge";
import { appReadExecutor } from "../plugins/reads/appExecutor";
import { CardRefusedLink } from "./CardRefusedLink";
import { closeCardFindFrom } from "./cardFind";
import { recordOpenSections, recordReadingPlaceId, useCardReadingPlace } from "./cardReadingPlace";
import type { HtmlCardBody } from "./PrototypeBody";
import { privateSitesNow } from "./privateSitesView";
import { RecordCost } from "./RecordCost";
import { RecordAttention, RecordDelivered, RecordGoal, RecordRelations } from "./RecordHead";
import { RecordModelValue, RecordTierValue } from "./RecordModelMenu";
import { RecordPaneChrome, RecordPaneFooter } from "./RecordPaneChrome";
import { RecordTags } from "./RecordTags";
import { recordPillToneOf } from "./recordFooter";
import { useStageRole } from "./SurfaceReveal";
import { TaskFilesView } from "./TaskFilesView";
import { KeyedText, RecordTaskKey } from "./TaskKey";
import { TaskTabStrip } from "./TaskTabStrip";
import { TaskTimelineView } from "./TaskTimelineView";
import { taskKeyGesture, useTaskLinks } from "./taskLinks";
import { taskTabFactsOf } from "./taskTabs";

/** The wire-less kind the built-in manifest dresses the record with. */
export const RECORD_CARD_KIND = "task-record";
/**
 * The record body's declared actions: a Cards row link (FI3-579 piece 1),
 * and where the window has knowledge a Knowledge used row (docs/knowledge.md,
 * "Knowledge used on a task"), and a hidden secret of a saved report
 * (docs/private-details.md, "Hidden secrets"). Its buttons are the host's bar (FI3-565 piece
 * 4), never the body's; the task keys it writes are links the bridge draws
 * (FI3-1271).
 */
const BODY_ACTIONS: readonly string[] = ["open-card", "record-sections", "show-secret"];
const KNOWLEDGE_BODY_ACTIONS: readonly string[] = [...BODY_ACTIONS, "open-knowledge"];
/** Full intrinsic document height; ResponseCard owns the only scroll surface. */
const MAX_BODY_HEIGHT = Number.POSITIVE_INFINITY;
/** The frame may be all but empty on Info, where the window draws the body above it. */
const MIN_BODY_HEIGHT = 1;
/** How far a row's hover tint reaches past the card's left edge; record.html pads it back. */
const RECORD_ROW_BLEED_PX = 6;
/**
 * Every word the record's body may write, for the task keys in it
 * (FI3-1271): what the task waits on and holds up and its parent's key
 * first, then every string of its record - Activity, reports, its goal and
 * the captain's words among them.
 */
function recordWords(detail: TaskDetail | null, parentKey: string | undefined): string {
  if (!detail) return "";
  const words: string[] = [...detail.blockedBy, ...detail.blocks];
  if (parentKey) words.push(parentKey);
  const walk = (value: unknown): void => {
    if (typeof value === "string") words.push(value);
    else if (Array.isArray(value)) for (const item of value) walk(item);
    else if (value && typeof value === "object")
      for (const item of Object.values(value)) walk(item);
  };
  walk(detail);
  return words.join("\n");
}

/** The name the window keeps the fold under the goal by, among the record's remembered rows. */
const WORDS_SECTION = "words";
/** The name the window keeps a folded parts list by; the list starts unfolded. */
const PARTS_FOLDED = "parts-folded";
/** The remembered rows the window draws itself, which the frame never reports. */
const WINDOW_SECTIONS: readonly string[] = [WORDS_SECTION, PARTS_FOLDED];

const DELIVERY_WORDS: Record<string, string> = {
  get "direct-pr"() {
    return m.cardRecordDeliveryDirectPr();
  },
  get "queue-pr"() {
    return m.cardRecordDeliveryQueuePr();
  },
  get "local-only"() {
    return m.cardRecordDeliveryLocalOnly();
  },
  get "in-place"() {
    return m.cardRecordDeliveryInPlace();
  },
};

/**
 * The Delivery cell (INF-2261: "Pull request · Default care"): how the work
 * reaches the project and the care it takes, from the task's live policies,
 * or what its delivery recorded where it has none. Where each came from is
 * the More row's.
 */
function deliveryWordsOf(detail: TaskDetail): string {
  const mode = detail.policies?.delivery.value ?? detail.delivery?.mode;
  const care = detail.policies?.rigor.value ?? detail.rigor;
  return [
    ...(mode ? [DELIVERY_WORDS[mode] ?? mode] : []),
    ...(care ? [m.cardRecordCare({ care: RIGOR_LABELS[care] ?? care })] : []),
  ].join(" · ");
}

/**
 * The key of the task this one is part of. A home from before records carried
 * it (`task-parent-key.md`) has it only in that task's own record, which is
 * read for it then; undefined until read.
 */
function useParentKey(detail: Pick<TaskDetail, "parentId" | "parentKey"> | null) {
  const id = detail?.parentId ?? null;
  const carried = detail?.parentKey;
  const unread = carried === undefined ? id : null;
  const [parent, setParent] = useState<{ id: string; key: string }>();
  useEffect(() => {
    if (!unread) return;
    return appReadExecutor().subscribe(
      "tasks.detail",
      { id: unread },
      {
        onValue: (value) => setParent({ id: unread, key: (value as TaskDetail).key }),
        onError: () => {},
      },
    );
  }, [unread]);
  return carried ?? (parent && parent.id === id ? parent.key : undefined);
}

/**
 * Whether the record's body frame sat out of the card's scroller's sight
 * while `watching`: once it has, it stays so for this task, so the record
 * that appeared on its facts never goes back to waiting for its frame.
 * A frame touching the scroller's edge with no row of it inside counts as
 * out of sight: it gets no drawing frames there either.
 */
function useBodyOutOfSight(
  body: RefObject<HTMLDivElement | null>,
  watching: boolean,
  taskId: string,
): boolean {
  const [outOf, setOutOf] = useState<string | null>(null);
  useEffect(() => {
    const element = body.current;
    const root = element?.closest<HTMLElement>("[data-card-body]");
    if (!watching || !element || !root || typeof IntersectionObserver !== "function") return;
    const watch = new IntersectionObserver(
      (entries) => {
        const entry = entries[entries.length - 1];
        if (entry && entry.intersectionRect.height <= 0) setOutOf(taskId);
      },
      { root },
    );
    watch.observe(element);
    return () => watch.disconnect();
  }, [body, watching, taskId]);
  return outOf === taskId;
}

const secretPlace = ({ event, field, start }: ReportSecretPlace) => `${event}:${field}:${start}`;

/**
 * What the record's page draws for the secrets its saved reports hide: the words of their bars, the values a press
 * showed and the bars whose value is gone; null in a paired browser, which draws the marks as they are. It counts a shown one as drawn, so Esc hides it first.
 */
function useRecordSecrets(taskId: string, detail: TaskDetail | null, drawn: boolean) {
  const version = usePrivateVersion();
  const language = useShellStore((s) => s.language);
  const marks = detail?.hiddenInReports;
  // biome-ignore lint/correctness/useExhaustiveDependencies: the states and words are read as of `version` and `language`
  const secrets = useMemo(() => {
    const shown: Record<string, string> = {};
    const gone: string[] = [];
    for (const mark of marks ?? []) {
      const { event, field, start } = mark;
      const now = secretState({ taskId, ask: { event, field, start } });
      if (now.state === "shown") shown[secretPlace(mark)] = now.value;
      else if (now.state === "gone") gone.push(secretPlace(mark));
    }
    return {
      shown,
      gone,
      words: {
        point: {
          secret: PRIVATE_WORDS.secretPoint("secret"),
          key: PRIVATE_WORDS.secretPoint("key"),
        },
        focus: {
          secret: PRIVATE_WORDS.secretFocus("secret"),
          key: PRIVATE_WORDS.secretFocus("key"),
        },
        gone: PRIVATE_WORDS.secretGone(),
      },
    };
  }, [taskId, marks, version, language]);
  const showing = drawn && Object.keys(secrets.shown).length > 0;
  useEffect(() => (showing ? secretDrawn() : undefined), [showing]);
  return drawsSecretBars() ? secrets : null;
}

/** A shell-held task view on the shared surface, with host lifecycle controls. */
export function RecordCard({
  taskId,
  theme,
  onDrawn,
  onPicture,
  view = "info",
}: {
  taskId: string;
  /** Which of the record's own tabs is shown: Info, Timeline, Cards, Files or Activity (INF-2261). */
  view?: RecordView;
  theme: FrameTheme;
  onDrawn: () => void;
  onPicture: ComponentProps<typeof HtmlCardBody>["onPicture"];
}) {
  const active = useStageRole() === "shown";
  const [detail, setDetail] = useState<TaskDetail | null>(null);
  /** How many times the record's read failed since it last answered. */
  const [failures, setFailures] = useState(0);
  const [bodyFailed, setBodyFailed] = useState(false);
  const [frameDrawn, setFrameDrawn] = useState(false);
  const modelName = useModelNames();
  const knowledge = useKnowledgeHere();
  const template = useMemo(() => recordTemplate(taskId, knowledge), [taskId, knowledge]);

  useEffect(() => {
    setDetail(null);
    setFailures(0);
    setBodyFailed(false);
    setFrameDrawn(false);
    return appReadExecutor().subscribe(
      "tasks.detail",
      { id: taskId },
      {
        onValue: (value) => {
          setDetail(value as TaskDetail);
          setFailures(0);
        },
        onError: () => setFailures((n) => n + 1),
      },
    );
  }, [taskId]);

  useEffect(() => {
    if (!active || !detail?.filing || !detail.filingNew) return;
    void window.infinitary.tasks.opened(taskId).catch(() => {});
  }, [active, taskId, detail?.filing, detail?.filingNew]);

  // The task keys its body writes link to their tasks, its own key aside (FI3-1271).
  const parentKey = useParentKey(detail);
  const words = useMemo(() => recordWords(detail, parentKey), [detail, parentKey]);
  const links = useTaskLinks(words, taskId);

  // The record is ready once its facts are loaded and its body frame has
  // drawn, or it could not be read. The card stays unseen until then, so it
  // appears at the height it keeps: revealing it on the facts alone drew an
  // empty card that grew and re-centred twice as the facts and then the
  // frame arrived (INF-510). The frame draws while the card is unseen; a
  // frame that never reports ends on the stage's hold limit, and the card
  // then appears as it is (FI3-948).
  // Info's facts can push the frame below the card's scroller, where
  // Chromium gives it no drawing frames until it is scrolled into view, so
  // it would report only after the hold (INF-8653). The facts then already
  // fill the card to the height it keeps, and the frame below grows nothing
  // the captain sees, so the record is ready once they are drawn.
  const recordBody = useRef<HTMLDivElement>(null);
  const factsDrawn = view === "info" && detail !== null;
  const bodyBelow = useBodyOutOfSight(recordBody, factsDrawn && !frameDrawn, taskId);
  // Files and Timeline are the window's own views, drawn from the facts
  // alone; the frame stays mounted, unseen.
  const ownView = view === "files" || view === "timeline";
  const ownDrawn = ownView && detail !== null;
  // A record that could not be read says so once, in its header, with the way
  // to read it again: the frame's own read fails beside it and says the same,
  // so the frame stays mounted, unseen, until the record is read.
  const unread = detail === null && failures > 0;
  const loaded =
    (detail !== null && (frameDrawn || ownDrawn || (factsDrawn && bodyBelow))) ||
    failures > 0 ||
    bodyFailed;
  useEffect(() => {
    if (loaded) onDrawn();
  }, [loaded, onDrawn]);

  const detailRef = useRef(detail);
  detailRef.current = detail;
  // Show the card brings the task's decision card forward (`focusCard`), which
  // writes nothing; a card away for its critique or advice comes forward through
  // inf:cards:show, which releases its hold and ends the send-away in the record.
  const showCard = async () => {
    const current = detailRef.current;
    if (!current) return;
    if (current.requiredAction) await window.infinitary.task.run(current.id, "show-card");
    const fresh = await window.infinitary.tasks.detail(current.id);
    const shell = useShellStore.getState();
    const { waitingCardId } = presentTask(fresh, shell.cards);
    if (waitingCardId) shell.focusCard(waitingCardId);
    else if (fresh.awayCardId) await bringForwardHeld(fresh.awayCardId);
  };
  // A Cards row link: an open card is focused where it is; a closed one is
  // brought forward through the shared show-card door as the read-only past
  // card. Only a card the task's own record lists, so a frame cannot ask for
  // any other. Only the task's card away for its critique or advice writes: it
  // comes forward through inf:cards:show, which releases its hold and ends the
  // send-away in the record.
  const openCard = async (id: string, value: unknown) => {
    if (id === "open-knowledge") {
      // A Knowledge used row: that revision in the Knowledge browser's
      // inspector. It reads; the record and the use stay as they were.
      const entry = knowledgeOpenSchema.safeParse(value);
      if (entry.success) openKnowledgeEntry(entry.data, focusPanelCard);
      return;
    }
    if (id === "show-secret") {
      // Only a mark the record itself lists, which the home reads again to answer.
      const ask = reportSecretPlaceSchema.safeParse(value);
      const marks = detailRef.current?.hiddenInReports ?? [];
      if (ask.success && marks.some((mark) => secretPlace(mark) === secretPlace(ask.data)))
        void showSecret({ taskId, ask: ask.data });
      return;
    }
    if (id === "record-sections") {
      const open = (value as { open?: unknown } | null)?.open;
      if (Array.isArray(open)) {
        // The frame names its own rows; the folds under the goal and of the parts are the window's.
        const kept = (recordOpenSections.get(taskId) ?? []).filter((n) =>
          WINDOW_SECTIONS.includes(n),
        );
        recordOpenSections.set(taskId, [
          ...kept,
          ...open.filter((n): n is string => typeof n === "string" && !WINDOW_SECTIONS.includes(n)),
        ]);
      }
      return;
    }
    const cardId = (value as { id?: unknown } | null)?.id;
    if (id !== "open-card" || typeof cardId !== "string") return;
    await openListedCard(cardId);
  };
  const openListedCard = async (cardId: string) => {
    const listed = detailRef.current?.cards.find((card) => card.id === cardId);
    if (!listed) return;
    // A card away for its critique or advice is open but off the stack: it comes forward now.
    if (listed.state === "open" && detailRef.current?.awayCardId === cardId)
      await bringForwardHeld(cardId);
    else if (listed.state === "open") useShellStore.getState().focusCard(cardId);
    else await window.infinitary.cards.showPast(cardId).catch(() => {});
  };
  const [optimisticStart, setOptimisticStart] = useState(false);
  const runOp = async (op: TaskLifecycleOp, review?: DropTaskReview) => {
    if (op === "start-task") setOptimisticStart(true);
    const result = await window.infinitary.task.run(taskId, op, review);
    if (!result.ok) {
      if (op === "start-task") setOptimisticStart(false);
      throw new Error(result.text);
    }
    // Start, Start again and Drop task leave the record on acknowledgement:
    // the host accepts a Start only once the task reads Starting, and a start
    // that fails after that says why in the feed and on this record when it
    // is opened again. A dropped task stays on its record, which the Tasks
    // panel opens again. A refusal stays here as the bar's inline line.
    // Closing a record the captain has paged away keeps the card they are on.
    if (op === "start-task" || op === "start-again" || op === "drop-task" || op === "stop-task")
      useShellStore.getState().closeTaskRecord(taskId);
  };
  const shown = useMemo(() => {
    if (!detail || !optimisticStart || detail.startAttempt || detail.status === "active") {
      return detail;
    }
    return { ...detail, startAttempt: { phase: "preparing" as const, since: Date.now() } };
  }, [detail, optimisticStart]);
  // Its project, with the repository beside it in a project of several (INF-4220).
  const projectFactWords = useProjectFact(shown?.projectId, shown?.repo?.name);
  const projectWords = shown?.repo ? projectFactWords : "";
  // The record's own reading of the start replaces the pressed copy.
  useEffect(() => {
    if (detail?.startAttempt || detail?.status === "active") setOptimisticStart(false);
  }, [detail]);

  // The core decides whether Done closes the task, on the answer note's own button.
  const answerNoteId = shown?.answerNoteId;
  const doneCloses = useShellStore(
    (s) => s.cards.find((card) => card.id === answerNoteId)?.noteDone?.closesTask === true,
  );
  const minute = useMinute();
  const [clock, setClock] = useState(() => Date.now());
  useEffect(() => {
    const preparing =
      shown?.startAttempt?.phase === "preparing" ||
      shown?.startAttempt?.phase === "checking" ||
      shown?.activity === "starting";
    if (!preparing && !shown?.answerNoteId) return;
    const timer = setInterval(() => setClock(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [shown?.startAttempt?.phase, shown?.activity, shown?.answerNoteId]);
  const start = useMemo(() => (shown ? recordStartOf(shown, clock) : null), [shown, clock]);
  // The crew summary's projection of the same read, so both say the same.
  const facts = useMemo(() => {
    if (!shown) return null;
    const read = taskFactsOf(shown, modelName);
    const base = {
      ...read,
      status: taskWaitStatus(shown, read.status, Math.max(clock, minute)),
    };
    const reason = start?.reason ?? (partsSentenceSpeaks(shown) ? "" : base.status.reason);
    return reason === base.status.reason ? base : { ...base, status: { ...base.status, reason } };
  }, [shown, start, modelName, clock, minute]);
  const [refusedState, setRefusedState] = useState<{ taskId: string; href: string } | null>(null);
  const refusedLink = refusedState?.taskId === taskId ? refusedState.href : null;
  const openLink = (href: string) => {
    if (!isSafeCardHref(href, privateSitesNow())) {
      setRefusedState({ taskId, href });
      return;
    }
    void window.infinitary.app
      .openExternal(href)
      .then((result) => {
        if (!result.ok && result.refused) setRefusedState({ taskId, href });
        else setRefusedState(null);
      })
      .catch(() => {});
  };

  const bodyRef = useCardReadingPlace(recordReadingPlaceId(taskId));
  // Read once per record: the frame takes its open rows at birth and reports
  // changes back; the shown tab follows the record's stack entry.
  const openAtBirth = useMemo(() => recordOpenSections.get(taskId) ?? [], [taskId]);
  const secrets = useRecordSecrets(taskId, detail, view === "activity");
  const frameState = useMemo(
    () => ({ openSections: openAtBirth, view, secrets }),
    [openAtBirth, view, secrets],
  );
  const [wordsOpen, setWordsOpen] = useState(() => openAtBirth.includes(WORDS_SECTION));
  useEffect(() => {
    setWordsOpen((recordOpenSections.get(taskId) ?? []).includes(WORDS_SECTION));
  }, [taskId]);
  const toggleWords = (open: boolean) => {
    setWordsOpen(open);
    const rest = (recordOpenSections.get(taskId) ?? []).filter((n) => n !== WORDS_SECTION);
    recordOpenSections.set(taskId, open ? [WORDS_SECTION, ...rest] : rest);
  };
  const [partsOpen, setPartsOpen] = useState(() => !openAtBirth.includes(PARTS_FOLDED));
  useEffect(() => {
    setPartsOpen(!(recordOpenSections.get(taskId) ?? []).includes(PARTS_FOLDED));
  }, [taskId]);
  const toggleParts = (open: boolean) => {
    setPartsOpen(open);
    const rest = (recordOpenSections.get(taskId) ?? []).filter((n) => n !== PARTS_FOLDED);
    recordOpenSections.set(taskId, open ? rest : [PARTS_FOLDED, ...rest]);
  };
  // A parent that never runs leaves out the facts of a run: Now, Delivery,
  // Runs on and Use; Spend stays (INF-6805's plan, run_facts: hidden).
  const quiet = shown ? partsDoTheWork(shown) : false;
  const bodyUnseen = ownView || unread;
  return (
    <ResponseCard
      bodyRef={bodyRef}
      attachment={
        refusedLink !== null ? (
          <CardRefusedLink href={refusedLink} onDismiss={() => setRefusedState(null)} />
        ) : undefined
      }
      recordTaskId={taskId}
      width="100%"
      chrome={
        <RecordPaneChrome
          reading={facts?.status ?? null}
          startInFlight={start?.inFlight ?? false}
          pillTone={shown ? recordPillToneOf(shown) : "neutral"}
          failures={failures}
          taskKey={shown?.key ?? null}
          keyLink={shown?.key ? <RecordTaskKey task={shown} /> : undefined}
          title={facts?.title ?? ""}
          pin={
            shown?.key
              ? {
                  pinned: shown.pinnedAt !== undefined,
                  onToggle: () =>
                    void window.infinitary.task
                      .pin(taskId, shown.pinnedAt === undefined)
                      .catch(() => {}),
                }
              : undefined
          }
          tabs={
            shown && (
              <TaskTabStrip
                taskId={taskId}
                shown={view}
                browser={shown.browser}
                facts={taskTabFactsOf(shown)}
                captain={browserDriverOf(shown, shown.browser) === "captain"}
              />
            )
          }
        />
      }
      footer={
        shown && (
          <RecordPaneFooter
            bar={recordBarOf(shown)}
            effects={shown.dropEffects ?? null}
            questions={shown.openQuestions}
            taskId={taskId}
            taskKey={shown.key}
            doneCloses={doneCloses}
            revision={shown}
            notice={start?.notice ?? undefined}
            onRun={runOp}
            onShowCard={() => void showCard().catch(() => {})}
            move={{
              ...(shown.movable ? { movable: shown.movable } : {}),
              ...(shown.computerMove ? { computerMove: shown.computerMove } : {}),
              options: () => window.infinitary.task.moveOptions(taskId),
              move: (to, leaveBehind) =>
                leaveBehind
                  ? window.infinitary.task.move(taskId, to, { leaveBehind: true })
                  : window.infinitary.task.move(taskId, to),
            }}
            closeDone={{
              offered: recordOffersCloseDone(shown),
              close: () => window.infinitary.task.closeDone(taskId),
            }}
            {...(shown.modelSwitch
              ? {
                  modelSwitch: {
                    view: shown.modelSwitch,
                    keep: () => window.infinitary.task.switchModel(taskId, null),
                    switchNow: () => window.infinitary.task.switchModel(taskId, "now"),
                  },
                }
              : {})}
            {...(shown.effortSwitch
              ? {
                  effortSwitch: {
                    view: shown.effortSwitch,
                    keep: () => window.infinitary.task.switchEffort(taskId, null),
                    changeNow: () => window.infinitary.task.switchEffort(taskId, "now"),
                  },
                }
              : {})}
          />
        )
      }
    >
      <div data-record-card={taskId}>
        {/* Info (INF-2261), shaped like the hover preview: the attention
            sentence, the relations and the goal with the captain's words
            folded under it, the project, Now, Progress and the browser, then
            the row of facts under a hairline, Why this model, and the frame's
            one More row. Cards and Activity are the frame's alone. */}
        {view === "info" && facts && shown && (
          <div className="fm-record-facts" style={{ marginBottom: "var(--space-3)" }}>
            <MacPrompt key={taskId} task={shown} />
            <RecordAttention detail={shown} onOpenChange={openLink} />
            <TaskFactRows
              facts={quiet ? { ...facts, now: null } : facts}
              lead={
                <>
                  <RecordDelivered detail={shown} />
                  <RecordRelations
                    detail={shown}
                    parentKey={parentKey}
                    partsOpen={partsOpen}
                    onPartsToggle={toggleParts}
                  />
                  <RecordGoal detail={shown} open={wordsOpen} onToggle={toggleWords} />
                </>
              }
              {...(projectWords ? { project: projectWords } : {})}
              afterProject={<RecordTags detail={shown} />}
              planView="list"
              omitStrip
              pullRequests
              nowWords={(text) => <KeyedText text={text} own={taskId} />}
              onOpenChange={openLink}
              onOpenBrowser={() => useShellStore.getState().openBrowserView(taskId)}
              focusable
            />
            <div className="fm-task-facts fm-record-strip" data-record-strip="">
              <TaskFactStrip
                facts={facts}
                onOpenChange={openLink}
                focusable
                why
                {...(facts.model
                  ? {
                      modelValue: (
                        <RecordModelValue
                          taskId={taskId}
                          model={facts.model}
                          tier={facts.tier}
                          modelSwitch={shown.modelSwitch}
                          switchable={shown.modelSwitchable === true}
                        />
                      ),
                    }
                  : {})}
                {...(facts.tier
                  ? {
                      tierValue: (
                        <RecordTierValue tier={facts.tier} modelSwitch={shown.modelSwitch} />
                      ),
                    }
                  : {})}
                more={
                  <>
                    {!quiet && deliveryWordsOf(shown) && (
                      <RecordCell label={m.cardRecordDelivery()} data-record-cell="delivery">
                        {deliveryWordsOf(shown)}
                      </RecordCell>
                    )}
                    {taskPriorityWords(shown.priority) && (
                      <RecordCell label={m.uiTaskFactsPriority()} data-record-cell="priority">
                        {taskPriorityWords(shown.priority)}
                      </RecordCell>
                    )}
                    {!quiet && shown.runsOn && (
                      <RecordCell label={m.cardRecordRunsOn()} data-record-cell="runs-on">
                        {shown.runsOn.label}
                      </RecordCell>
                    )}
                    {!quiet && <TaskResourceUse taskId={taskId} />}
                    {shown.cost && <RecordCost cost={shown.cost} />}
                  </>
                }
              />
            </div>
          </div>
        )}
        {view === "files" && shown && (
          <TaskFilesView
            detail={shown}
            onOpenCard={(cardId) => void openListedCard(cardId)}
            onPicture={onPicture}
          />
        )}
        {view === "timeline" && shown?.time && (
          <TaskTimelineView time={shown.splitTime ?? shown.time} />
        )}
        {/* The body frame reaches past the card's edges by the room its rows'
            hover tint takes, and pads it back (record.html), so the rows'
            labels start on the card's one left edge with Now and Progress
            (FI3-1159). */}
        <div
          ref={recordBody}
          data-record-body=""
          // Unseen on Files and Timeline, and while the record is unread, the frame takes no
          // focus, Tab stop or word cursor.
          inert={bodyUnseen}
          aria-hidden={bodyUnseen || undefined}
          style={{
            margin: `0 -${RECORD_ROW_BLEED_PX}px`,
            // On Files and Timeline the frame keeps its place in the record, unseen, so Info,
            // Cards and Activity come back without drawing it again.
            ...(bodyUnseen ? { height: 0, overflow: "hidden" } : {}),
          }}
        >
          <FrameMount
            key={`${taskId}:${knowledge ? "knowledge" : ""}`}
            onMountError={() => {
              setBodyFailed(true);
              onDrawn();
            }}
            title={m.cardRecordBodyTitle()}
            template={template}
            spec={{
              pluginId: BUILTIN_PLUGIN_ID,
              reads: pluginHost.declaredReads(BUILTIN_PLUGIN_ID),
              grant: pluginHost.grantOf(BUILTIN_PLUGIN_ID),
              actions: knowledge ? KNOWLEDGE_BODY_ACTIONS : BODY_ACTIONS,
              state: frameState,
              onDrawn: () => setFrameDrawn(true),
              // An Escape the record's page did not use closes Find in it
              // first, as one in a card's body does, and only while the page
              // holds focus (../plugins/frames/frameFocus); otherwise it does nothing.
              onEscape: () =>
                whenFrameHeld(
                  () => recordBody.current?.querySelector("iframe") ?? null,
                  () => void closeCardFindFrom(recordBody.current),
                ),
              onAction: (id, value) => void openCard(id, value),
              onLink: openLink,
              onImage: (index, pictures, frame) => {
                const set = recordProofPictures(detailRef.current?.liveValidation, index, pictures);
                if (set)
                  whenFrameHeld(
                    () => frame ?? null,
                    () => onPicture?.(set, frame ?? null, detailRef.current?.title),
                  );
              },
              onDemo: (demo, frame) => {
                const set = recordProofDemo(
                  detailRef.current?.liveValidation,
                  demo,
                  windowGesture(),
                );
                if (set)
                  whenFrameHeld(
                    () => frame ?? null,
                    () => onPicture?.(set, frame ?? null, detailRef.current?.title),
                  );
              },
              taskKeys: links.keys,
              litKey: links.lit,
              onTask: (point, frame) => {
                const run = () =>
                  taskKeyGesture(point, {
                    frame: frame ?? null,
                    links,
                    admitted: true,
                  });
                // Opening a task takes the stage: only the captain's own click or Enter.
                if (point.gesture === "open") whenFrameHeld(() => frame ?? null, run);
                else run();
              },
            }}
            theme={theme}
            layout="auto"
            minAutoHeight={MIN_BODY_HEIGHT}
            maxAutoHeight={MAX_BODY_HEIGHT}
          />
        </div>
      </div>
    </ResponseCard>
  );
}
