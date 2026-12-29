import type { LentDraft, MainDraft } from "@shared/overlayDraft";
import { afterEach, expect, it, vi } from "vitest";
import { DraftRelay } from "../../../main/overlayDraft";
import { followOverlayLending } from "./lendDraft";
import type { ShellGet, ShellSet, ShellState } from "./store";

// Intent: the follow-up to the card overlay's message box (docs/card-overlay.md, "The message box"),
// whose story named the gap: "If you type into an empty main window box in the instant kept words
// arrive, those kept words are dropped." The goal: preserve both unsent drafts when typing in the main
// window as the overlay's words return.
//
// Rule: whatever order the overlay's hand-back, the window's lending, the kept-words notice and
// requests, the late-lending limit and the person's typing in the window come in, once every message
// has arrived, the window's box holds each word typed there exactly once, and the overlay's words are
// in exactly one place: the window's box, or kept for the next overlay opening or an empty window box.
//
// Bounded check: every order of those steps, on the real `DraftRelay` and the real window side
// (`followOverlayLending`), with each process's messages arriving in the order sent, for every
// variant below. Not reached: a second overlay opening while the first is going, two windows, the
// native panel and Electron's own message delivery, and promise chains longer than the six microtask
// turns each step settles.

type Variant = {
  /** What the window's box holds as the overlay key is pressed; a window that opens later starts empty. */
  box: "" | "L";
  /** An earlier overlay, with no window to take them, left words kept. */
  earlier: boolean;
  /** The person changes the overlay's words before it goes, or leaves them as they came. */
  edits: boolean;
  /** The window is open as the key is pressed, or opens at some later step. */
  windowFirst: boolean;
  /** How many times the person types in the window. */
  types: number;
};

const EMPTY: MainDraft = { text: "", pastes: [], attachments: [], lastSent: null, replacing: null };
const WINDOW = { name: "main" };
const EARLIER = "K";
const OVERLAY = "O";
const typed = (n: number) => `W${n}`;

type Step = "to-window" | "to-main" | "late-limit" | "hand-back" | "type" | "window-opens";

/** Runs the steps chosen so far, then answers which steps can come next and, at the end, where the words are. */
async function run(variant: Variant, path: readonly Step[]) {
  const toWindow: (() => void)[] = [];
  const toMain: (() => void)[] = [];
  // Held in an object: closures set these, and TypeScript narrows a local `let` to its first value.
  const live: { late: (() => void) | null; overlayHas: LentDraft | null } = {
    late: null,
    overlayHas: null,
  };
  let opened = false;
  const heard: {
    lendAsk?: (ask: number) => void;
    handBack?: (lent: LentDraft) => void;
    kept?: () => void;
  } = {};
  const relay = new DraftRelay<typeof WINDOW>({
    lender: () => (opened ? WINDOW : null),
    ask: (_window, ask) => toWindow.push(() => heard.lendAsk?.(ask)),
    handBack: (_window, lent) => toWindow.push(() => heard.handBack?.(lent)),
    kept: () => {
      if (opened) toWindow.push(() => heard.kept?.());
    },
    later: (run) => {
      live.late = run;
      return run;
    },
    cancel: () => {
      live.late = null;
    },
  });
  vi.stubGlobal("window", {
    infinitary: {
      cardOverlay: {
        onLendAsk: (listener: (ask: number) => void) => {
          heard.lendAsk = listener;
          return () => {};
        },
        onHandBack: (listener: (lent: LentDraft) => void) => {
          heard.handBack = listener;
          return () => {};
        },
        onKept: (listener: () => void) => {
          heard.kept = listener;
          return () => {};
        },
        lend: (lent: LentDraft) => {
          toMain.push(() => relay.lent(WINDOW, lent));
          return Promise.resolve({ ok: true });
        },
        takeKept: () =>
          new Promise<MainDraft | null>((resolve) =>
            toMain.push(() => {
              const kept = relay.takeKept();
              toWindow.push(() => resolve(kept));
            }),
          ),
        keep: (draft: MainDraft) => {
          toMain.push(() => relay.keep(draft));
          return Promise.resolve({ ok: true });
        },
      },
    },
  });

  let state = {
    inputText: "",
    pastes: [],
    attachments: [],
    lastSent: null,
    replacing: null,
    inputCaret: null,
  } as unknown as ShellState;
  const get: ShellGet = () => state;
  const set = ((next: Partial<ShellState>) => {
    state = { ...state, ...next };
  }) as ShellSet;
  const openWindow = () => {
    opened = true;
    followOverlayLending(get, set);
  };
  // Microtasks run before the next message or key reaches a process, as in Electron.
  const settle = async () => {
    for (let i = 0; i < 6; i++) await Promise.resolve();
  };

  if (variant.earlier) {
    await relay.lend();
    relay.handBack({ ask: 1, draft: { ...EMPTY, text: EARLIER } });
  }
  if (variant.windowFirst) {
    state = { ...state, inputText: variant.box };
    openWindow();
  }
  await settle();
  void relay.lend().then((lent) => {
    live.overlayHas = lent;
  });
  await settle();

  let handedBack = false;
  let typings = 0;
  const steps = (): Step[] => {
    const next: Step[] = [];
    if (toWindow.length > 0) next.push("to-window");
    if (toMain.length > 0) next.push("to-main");
    if (live.late) next.push("late-limit");
    if (live.overlayHas && !handedBack) next.push("hand-back");
    if (opened && typings < variant.types) next.push("type");
    if (!opened) next.push("window-opens");
    return next;
  };
  for (const step of path) {
    if (step === "to-window") toWindow.shift()?.();
    else if (step === "to-main") toMain.shift()?.();
    else if (step === "late-limit") {
      const fire = live.late;
      live.late = null;
      fire?.();
    } else if (step === "hand-back" && live.overlayHas) {
      handedBack = true;
      const given = live.overlayHas;
      const words = variant.edits ? `${given.draft.text} ${OVERLAY}`.trim() : given.draft.text;
      relay.handBack({ ask: given.ask, draft: { ...given.draft, text: words } });
    } else if (step === "type") {
      typings += 1;
      set({ inputText: `${state.inputText} ${typed(typings)}`.trim() });
    } else if (step === "window-opens") openWindow();
    await settle();
  }
  const next = steps();
  if (next.length > 0) return { next, end: null };
  const kept: string[] = [];
  for (let draft = relay.takeKept(); draft !== null; draft = relay.takeKept())
    kept.push(draft.text);
  return { next, end: { box: state.inputText, kept } };
}

const VARIANTS: Variant[] = [];
for (const box of ["", "L"] as const)
  for (const earlier of [false, true])
    for (const edits of [false, true])
      for (const windowFirst of [true, false])
        if (windowFirst || box === "")
          for (const types of [1, 2]) VARIANTS.push({ box, earlier, edits, windowFirst, types });

const words = (text: string) => text.split(" ").filter((word) => word !== "");
const count = (texts: string[], word: string) =>
  texts.reduce((sum, text) => sum + words(text).filter((each) => each === word).length, 0);

afterEach(() => {
  vi.unstubAllGlobals();
});

// Steps of different processes commute: the main process's (its messages, the limit, the overlay's
// hand-back) and the window's (its messages, typing) touch only their own state and the far end of the
// other's message queue. A window opening changes what the main process sends, so it commutes with none.
// Sleep sets skip orders that differ only by swapping such steps, so each distinct order runs once.
const MAIN: ReadonlySet<Step> = new Set(["to-main", "late-limit", "hand-back"]);
const WINDOW_SIDE: ReadonlySet<Step> = new Set(["to-window", "type"]);
const commute = (a: Step, b: Step) =>
  (MAIN.has(a) && WINDOW_SIDE.has(b)) || (WINDOW_SIDE.has(a) && MAIN.has(b));

it("keeps every word typed in the window and the overlay's words in exactly one place, in every order", async () => {
  let ends = 0;
  let inBox = 0;
  let keptAside = 0;
  for (const variant of VARIANTS) {
    const explore = async (path: Step[], asleep: ReadonlySet<Step>): Promise<void> => {
      const { next, end } = await run(variant, path);
      if (end) {
        ends += 1;
        const where = { variant, path, ...end };
        for (let n = 1; n <= variant.types; n++)
          expect(count([end.box], typed(n)), JSON.stringify(where)).toBe(1);
        const places = [end.box, ...end.kept];
        if (variant.edits) {
          expect(count(places, OVERLAY), JSON.stringify(where)).toBe(1);
          if (count([end.box], OVERLAY) === 1) inBox += 1;
          else keptAside += 1;
        }
        if (variant.earlier) expect(count(places, EARLIER), JSON.stringify(where)).toBe(1);
        // The window's own words stay; an edited overlay copy of them is a second draft of its own.
        if (variant.box === "L" && variant.edits)
          expect(count(places, "L"), JSON.stringify(where)).toBeGreaterThanOrEqual(1);
        if (variant.box === "L" && !variant.edits)
          expect(count(places, "L"), JSON.stringify(where)).toBe(1);
        return;
      }
      const tried: Step[] = [];
      for (const step of next) {
        if (asleep.has(step)) continue;
        await explore(
          [...path, step],
          new Set([...asleep, ...tried].filter((other) => commute(other, step))),
        );
        tried.push(step);
      }
    };
    await explore([], new Set());
  }
  // The check reaches both endings: the overlay's words in the window's box, and kept aside.
  expect(inBox).toBeGreaterThan(0);
  expect(keptAside).toBeGreaterThan(0);
  expect(ends).toBeGreaterThan(VARIANTS.length);
});
