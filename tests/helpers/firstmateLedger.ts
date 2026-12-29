import type { WakeFacts } from "../../src/core/orchestrator/wakes";
import {
  crewmateOwesCompletionRefusal,
  NOTE_NAMES_TASK_REFUSAL,
  steerNotAnswerRefusal,
} from "../../src/core/pi/cardLint";
import type { FirstmateGuideName } from "../../src/core/prompts/firstmateGuides";

/**
 * Where a rule the trim removed from one text is still said. `rule` names
 * what the removed sentence governed; `home` is the text it is still served
 * in - the Firstmate's fixed context, a guide it reads whole when the
 * guide's moment comes (INF-10098), the wake it arises on, the refusal
 * that answers the call breaking it - and
 * `says` the words that carry it there.
 */
export type Home =
  | "prompt"
  | "core"
  | "authoring"
  | "replies"
  | "handoff"
  | "sequences"
  | { guide: FirstmateGuideName }
  | { wake: keyof typeof WAKES }
  | { refusal: keyof typeof REFUSALS }
  | { tool: string; parameter?: string };

const BUILDER = { id: "t1", title: "Fix the pin" };
const REVIEW = { id: "r1", title: "Review: Fix the pin" };
const verdictFacts = (): WakeFacts => ({
  kind: "review-verdict",
  task: REVIEW,
  builder: BUILDER,
  crewmate: "crewmate 2",
  verdict: "findings",
  excerpt: "verdict: findings",
  cards: [],
});

const LINE_WAIT = {
  kind: "line-wait",
  computerId: "mac-mini",
  label: "Mac mini",
  card: "line-move-mac-mini",
  movable: [
    {
      taskId: BUILDER.id,
      key: "INF-2413",
      ageMs: 1_800_000,
      to: [{ computerId: null, label: "This computer", moveTo: "this-mac" }],
    },
  ],
} satisfies WakeFacts;

/** The wakes a ledger rule lives on, as the host serves them (FI3-566 cut C, INF-490). */
export const WAKES = {
  findings: verdictFacts(),
  "line wait": LINE_WAIT,
  // Session audit finding E: the fixer preamble now reaches the builder directly.
  "builder findings": {
    kind: "review-handoff",
    from: REVIEW.id,
    head: "0123456789abcdef0123456789abcdef01234567",
    stage: "fix",
    excerpt: "The read races its flush.",
    findings: ["F1 error await the flush - auto-fix"],
  },
  "builder report": {
    kind: "report",
    task: BUILDER,
    crewmate: "crewmate 1",
    excerpt: "Fixed F1.",
    filed: [],
    cards: [],
    review: { key: "FI3-9", verdict: "findings", head: "0123456789ab", returned: "returned" },
  },
  "reviewer acknowledgment": {
    kind: "review-unstated",
    task: REVIEW,
    builder: BUILDER,
    crewmate: "crewmate 2",
    excerpt: "Standing by.",
  },
  pass: {
    kind: "review-handoff",
    from: "FI3-9",
    head: "0123456789abcdef0123456789abcdef01234567",
    stage: "ship",
    excerpt: "verdict: pass",
  },
  // INF-490: the wakes that carry what the core no longer repeats.
  "captain start": {
    kind: "captain-start",
    task: { ...BUILDER, key: "FI3-8" },
    move: "start",
    at: 0,
  },
  "captain queue": {
    kind: "captain-start",
    task: { ...BUILDER, key: "FI3-8" },
    move: "queue",
    at: 0,
  },
  // INF-9500's plan, part queued-start-go: the ready sweep's first start asks for the go.
  "ready start": {
    kind: "ready-start",
    task: { ...BUILDER, key: "FI3-8" },
    at: 0,
  },
  "ci cap": { kind: "ci-cap", task: BUILDER, rounds: 3, cap: 3, head: "0123456789ab" },
  // INF-6987's approved plan, piece P: the one ask to confirm the directions
  // saved before heard marks were kept.
  "directions to confirm": { kind: "directions-to-confirm", directions: ["d:squash-merges"] },
  // Since the trim that followed the direction-text trim, these wakes alone say what
  // update_task unstick and correction_case's offer fields carry.
  "provider stuck": {
    kind: "provider-stuck",
    task: BUILDER,
    crewmate: "crewmate 61",
    key: "INF-3570",
    error: "Bad Request",
    since: Date.UTC(2026, 10, 11, 0, 55),
    refusals: 3,
    moveTo: "Claude Opus 5.5",
    provider: "OpenAI",
  },
  "flagged correction": {
    kind: "correction-review",
    inputId: 1,
    source: { key: "ask:source-one", kind: "composer", askId: "source-one", at: 1_000 },
  },
  // This wake alone says whose card asks what update_task captain_part records.
  "next move": {
    kind: "next-move",
    task: BUILDER,
    key: "FI3-8",
    stands: "on-request",
    begun: { why: "part", task: { id: "p1", key: "FI3-7", title: "Steady the pins" } },
    standingMs: 3_600_000,
    wake: 1,
    repeatMs: 1_800_000,
  },
} satisfies Record<string, WakeFacts>;

/**
 * The refusals that hold an enforced rule, served when a call breaks it
 * (INF-490: a rule the host enforces is said once, as its refusal's text).
 */
export const REFUSALS = {
  "a note naming a task": NOTE_NAMES_TASK_REFUSAL,
  "a second card beside a crewmate's": steerNotAnswerRefusal(BUILDER.id, {
    id: "card-t1",
    title: "Fixed the pin",
  }),
  "a merge card its crewmate owes": crewmateOwesCompletionRefusal(BUILDER.id),
};

/** One moved rule: what it governed, the text that still serves it and the words that carry it. */
export type LedgerEntry = { rule: string; home: Home; says: string };
