import { readFileSync, writeFileSync } from "node:fs";
import type { Core } from "@core/index";
import { keepPlanShown, planCritiqueOf, withPlanCritique } from "@core/orchestrator/planCritiques";
import {
  keepFindingShown,
  reviewAdviceOf,
  withReviewAdvice,
} from "@core/orchestrator/reviewAdvices";
import type { EmittedAction } from "@core/session/tools";
import { seedTask } from "@core/tasks/seedTask";
import { textOf } from "@shared/cardHeadings";
import { ADVICE_LINE, CRITIQUE_LINE } from "@shared/quietRevision";
import { REVIEW_CAREFULLY_WORDS } from "@shared/vocabulary";
import { parseDocument } from "htmlparser2";
import { MOCK_MODEL_ID, MOCK_MODEL_LABEL, MOCK_PROVIDER_ID } from "../e2e/mockModels";
import { clearPhoneCards } from "./phoneCrewCards";

const seededCardIds = new WeakMap<Core, Map<string, string>>();

/** The review buttons' presses as the computer took them: each action's id, with the model picked on its menu, else none. */
const reviewPresses = new WeakMap<Core, Record<string, unknown>>();

const SIGNED_IN_PROVIDER = "openrouter";

/**
 * Signs the test home in to one account that serves the stand-in's model. Only an account's model can take a level, and
 * the home's own provider belongs to none. OpenRouter, since the app reads no allowance for it and `PI_OFFLINE` stops its
 * model list, so with its address moved to the stand-in no request leaves this process.
 */
async function signInOnce(core: Core): Promise<void> {
  const { vault } = core.services;
  if (vault.list(SIGNED_IN_PROVIDER).length > 0) return;
  const { modelsPath } = core.paths;
  const config = JSON.parse(readFileSync(modelsPath, "utf8"));
  config.providers[SIGNED_IN_PROVIDER] = config.providers[MOCK_PROVIDER_ID];
  writeFileSync(modelsPath, JSON.stringify(config));
  await vault.add(SIGNED_IN_PROVIDER, "api_key", {
    prompt: async () => "disposable-key",
    notify: () => {},
    openExternal: async () => {},
  });
}

/**
 * One model at the level a review button's menu lists it under, and a record of each press's pick as it reaches the
 * computer's own handler, which then takes the press as ever. Answers the words and rows a phone's menu shows.
 */
async function reviewMenu(core: Core): Promise<Record<string, string>> {
  await signInOnce(core);
  const key = `${SIGNED_IN_PROVIDER}/${MOCK_MODEL_ID}`;
  const { slots } = core.services;
  slots.setSlotMembership(key, "high", true);
  if (!slots.slotsOf({ provider: SIGNED_IN_PROVIDER, id: MOCK_MODEL_ID }).includes("high"))
    throw new Error("The test home could not place its model at a level");
  if (!reviewPresses.has(core)) {
    const taken: Record<string, unknown> = {};
    reviewPresses.set(core, taken);
    const actions = core.services.supervisor.cardActions;
    const act = actions.act.bind(actions);
    actions.act = (cardId, actionId, source, value, submission) => {
      taken[actionId] = (value as { reviewModel?: unknown } | undefined)?.reviewModel ?? null;
      return act(cardId, actionId, source, value, submission);
    };
  }
  return {
    model: MOCK_MODEL_LABEL,
    modelKey: key,
    levelRow: "review-model-level-high",
    modelRow: `review-model-model:high:${key}`,
  };
}

/** INF-9611: seeds six real cards for the `cards-swipe` phone journey part. */
export async function seedSwipeDecideFixture(core: Core): Promise<Record<string, string>> {
  await clearPhoneCards(core);
  const directTitle = "Confirm the harbour notice";
  const menuTitle = "Approve the morning schedule";
  const redTitle = "Clean up the test buoy";
  const onMacTitle = "Renew the harbour sign-in";
  const questionTitle = "Pick the beacon interval";
  const noteTitle = "The harbour forecast arrived";

  const cards = core.services.supervisor;
  const ids = new Map<string, string>();
  ids.set(
    "swipe-direct",
    cards.addFirstmateCard({
      id: "swipe-direct",
      title: directTitle,
      body: "<p>The morning notice is ready to post for the harbour crew.</p>",
      actions: [
        { id: "not-now", label: "Not now", declines: true },
        { id: "send-notice", label: "Send notice", default: true },
      ],
    }),
  );
  ids.set(
    "swipe-menu",
    cards.addFirstmateCard({
      id: "swipe-menu",
      title: menuTitle,
      body: "<p>The morning schedule drops the weather line and folds finished tasks.</p>",
      actions: [
        { id: "abandon", label: "Abandon", declines: true },
        { id: "defer", label: "Save and defer" },
        { id: "approve", label: "Approve and build", default: true },
      ],
    }),
  );
  ids.set(
    "swipe-red",
    cards.addFirstmateCard({
      id: "swipe-red",
      title: redTitle,
      body: "<p>The test buoy finished its run and can be removed from the channel.</p>",
      actions: [
        { id: "discard", label: "Discard", declines: true, danger: true },
        { id: "keep-buoy", label: "Keep buoy", default: true },
      ],
    }),
  );
  ids.set(
    "swipe-onmac",
    cards.addFirstmateCard({
      id: "swipe-onmac",
      title: onMacTitle,
      body: "<p>Sign in again on your computer so checks can continue.</p>",
      actions: [
        { id: "later", label: "Not now", declines: true },
        {
          id: "open-settings",
          label: "Open Settings",
          default: true,
          effect: { kind: "open", target: "settings" },
        },
      ],
    }),
  );
  ids.set(
    "swipe-question",
    cards.addFirstmateCard({
      id: "swipe-question",
      title: questionTitle,
      body: `<p>Choose how often the harbour beacon reports.</p>
      <fieldset data-inf-options-only><legend>Interval</legend>
      <label><input type="radio" required name="interval" value="short"> Every 15 minutes</label>
      <label><input type="radio" required name="interval" value="long"> Every hour</label></fieldset>`,
      actions: [{ id: "apply-interval", label: "Apply interval", default: true }],
    }),
  );
  ids.set(
    "swipe-note",
    cards.addFirstmateCard({
      id: "swipe-note",
      title: noteTitle,
      body: "<p>Light winds and clear visibility through noon.</p>",
      actions: [],
    }),
  );
  seededCardIds.set(core, ids);
  cards.cards.closeOut({ kind: "firstmate" }, "turn-end");
  cards.cards.flushBroadcast();

  return {
    direct: directTitle,
    menu: menuTitle,
    red: redTitle,
    onMac: onMacTitle,
    question: questionTitle,
    note: noteTitle,
  };
}

/**
 * INF-11143: five real cards in stack order for the deck-order steps of the `cards-swipe` journey part. The second
 * carries a diagram, which a tap opens full screen. Each throws right to its one main choice.
 */
export async function seedSwipeDeckOrderFixture(core: Core): Promise<Record<string, string>> {
  await clearPhoneCards(core);
  const titles = {
    first: "Log the tide reading",
    diagram: "Check the mooring plan",
    third: "Book the crane slot",
    fourth: "Restock the safety kit",
    last: "Sign the visitor log",
  };
  const diagram = `<figure><svg viewBox="0 0 750 120" width="100%" role="img" aria-label="Mooring plan in three berths"><rect x="20" y="30" width="200" height="60" rx="8" fill="var(--bg-2)" stroke="var(--line-2)"/><text x="120" y="66" text-anchor="middle" fill="var(--fg-1)">Berth A</text><rect x="275" y="30" width="200" height="60" rx="8" fill="var(--bg-2)" stroke="var(--line-2)"/><text x="375" y="66" text-anchor="middle" fill="var(--fg-1)">Berth B</text><rect x="530" y="30" width="200" height="60" rx="8" fill="var(--accent-dim)" stroke="var(--accent)"/><text x="630" y="66" text-anchor="middle" fill="var(--fg-1)">Berth C</text></svg><figcaption>The three berths</figcaption></figure>`;
  const cards = core.services.supervisor;
  const ids = new Map<string, string>();
  const add = (id: string, title: string, body: string, action: { id: string; label: string }) =>
    ids.set(
      id,
      cards.addFirstmateCard({
        id,
        title,
        body,
        actions: [
          { id: "not-now", label: "Not now", declines: true },
          { ...action, default: true },
        ],
      }),
    );
  add("order-first", titles.first, "<p>The noon tide reading is ready to log.</p>", {
    id: "log",
    label: "Log reading",
  });
  add("order-diagram", titles.diagram, `<p>The visiting yacht moves to berth C.</p>${diagram}`, {
    id: "confirm-plan",
    label: "Confirm plan",
  });
  add("order-third", titles.third, "<p>The crane is free on Thursday morning.</p>", {
    id: "book",
    label: "Book slot",
  });
  add("order-fourth", titles.fourth, "<p>Two flares and the first aid kit are low.</p>", {
    id: "restock",
    label: "Restock",
  });
  add("order-last", titles.last, "<p>The visiting yacht's crew signed in at the gate.</p>", {
    id: "sign",
    label: "Sign log",
  });
  seededCardIds.set(core, ids);
  cards.cards.closeOut({ kind: "firstmate" }, "turn-end");
  cards.cards.flushBroadcast();
  return { ...titles, diagramLabel: "Mooring plan in three berths" };
}

/** The held-deck steps' cards, in stack order: the card changed on the computer first, the menu card last. */
const heldDeck = {
  first: {
    id: "held-first",
    title: "Lock the fuel dock",
    body: "<p>The fuel dock closes at dusk tonight.</p>",
  },
  middle: {
    id: "held-middle",
    title: "Post the tide board",
    body: "<p>Tomorrow's tides are ready for the board.</p>",
  },
  menu: {
    id: "held-menu",
    title: "Plan the harbour clean-up",
    body: "<p>The clean-up crew can start on Saturday.</p>",
  },
  arrival: {
    id: "held-arrival",
    title: "Answer the pilot's call",
    body: "<p>The pilot asks for a berth.</p>",
  },
};

const lock = (core: Core, body: string) =>
  core.services.supervisor.addFirstmateCard({
    id: heldDeck.first.id,
    title: heldDeck.first.title,
    body,
    actions: [
      { id: "not-now", label: "Not now", declines: true },
      { id: "lock", label: "Lock dock", default: true },
    ],
  });

/**
 * INF-11143's held-deck steps of the `cards-swipe` journey part: three cards in stack order, the last with a menu of
 * two other choices, so a left throw parks it while a card arrives.
 */
export async function seedSwipeHeldDeckFixture(core: Core): Promise<Record<string, string>> {
  await clearPhoneCards(core);
  const cards = core.services.supervisor;
  const ids = new Map<string, string>();
  ids.set(heldDeck.first.id, lock(core, heldDeck.first.body));
  ids.set(
    heldDeck.middle.id,
    cards.addFirstmateCard({
      id: heldDeck.middle.id,
      title: heldDeck.middle.title,
      body: heldDeck.middle.body,
      actions: [
        { id: "not-now", label: "Not now", declines: true },
        { id: "post", label: "Post board", default: true },
      ],
    }),
  );
  ids.set(
    heldDeck.menu.id,
    cards.addFirstmateCard({
      id: heldDeck.menu.id,
      title: heldDeck.menu.title,
      body: heldDeck.menu.body,
      actions: [
        { id: "abandon", label: "Abandon", declines: true },
        { id: "defer", label: "Save and defer" },
        { id: "approve", label: "Approve and build", default: true },
      ],
    }),
  );
  seededCardIds.set(core, ids);
  cards.cards.closeOut({ kind: "firstmate" }, "turn-end");
  cards.cards.flushBroadcast();
  return {
    first: heldDeck.first.title,
    middle: heldDeck.middle.title,
    menu: heldDeck.menu.title,
    arrival: heldDeck.arrival.title,
  };
}

/** A new card, with no mark to come forward, arrives at the end of the stack while the phone's deck is held. */
function raiseHeldDeckArrival(core: Core): Record<string, string> {
  const cards = core.services.supervisor;
  const id = cards.addFirstmateCard({
    id: heldDeck.arrival.id,
    title: heldDeck.arrival.title,
    body: heldDeck.arrival.body,
    actions: [
      { id: "not-now", label: "Not now", declines: true },
      { id: "answer", label: "Answer", default: true },
    ],
  });
  seededCardIds.get(core)?.set(heldDeck.arrival.id, id);
  cards.cards.closeOut({ kind: "firstmate" }, "turn-end");
  cards.cards.flushBroadcast();
  return { arrival: heldDeck.arrival.title };
}

/** The first card's body changes on the computer, in place under its id, while the phone holds its thrown choice. */
function changeHeldDeckFirst(core: Core): Record<string, string> {
  lock(core, "<p>The fuel dock closes at noon tomorrow instead.</p>");
  core.services.supervisor.cards.closeOut({ kind: "firstmate" }, "turn-end");
  core.services.supervisor.cards.flushBroadcast();
  return { changed: heldDeck.first.title };
}

const planner = {
  id: "phone-planner",
  cardId: "swipe-plan",
  title: "Plan: post the tide board each morning",
  body: "<p>The plan posts the next day's tides on the harbour board every morning at six.</p>",
  behind: {
    id: "swipe-plan-behind",
    title: "Moor the visiting ketch",
    body: "<p>A visiting ketch asks for a mooring tonight.</p>",
  },
};

/**
 * A planning task's ready plan card, which the computer gives Critique just before Approve and build (#426, "Critique
 * on plan cards"), raised through the same steps a planner's emit takes, with a card behind it, which comes up when a
 * Critique tap takes the plan off the deck until its critique ends (INF-16580).
 */
export async function seedSwipePlanFixture(core: Core): Promise<Record<string, string>> {
  await clearPhoneCards(core);
  const tasks = core.services.tasks;
  seedTask(tasks, {
    id: planner.id,
    title: "Plan the tide board",
    status: "idle",
    shape: { kind: "plan", kind_source: "classifier:test", deliverable: "answer" },
  });
  const declared = {
    id: planner.cardId,
    title: planner.title,
    body: planner.body,
    actions: [
      { id: "abandon", label: "Abandon", declines: true as const },
      { id: "approve", label: "Approve and build", default: true },
    ],
  };
  const cards = core.services.supervisor.cards;
  const id = cards.emitCrewmateCard(
    planner.id,
    withPlanCritique(tasks, planner.id, declared, declared),
    "Plan the tide board",
    "Opus 5.5",
    "on Mac mini",
  );
  keepPlanShown(tasks, planner.id, id, declared);
  const behind = core.services.supervisor.addFirstmateCard({
    ...planner.behind,
    actions: [
      { id: "not-now", label: "Not now", declines: true },
      { id: "moor", label: "Moor her", default: true },
    ],
  });
  seededCardIds.set(
    core,
    new Map([
      [planner.cardId, id],
      [planner.behind.id, behind],
    ]),
  );
  cards.closeOut({ kind: "crewmate", taskId: planner.id }, "idle");
  cards.closeOut({ kind: "firstmate" }, "turn-end");
  cards.flushBroadcast();
  return { plan: planner.title, behind: planner.behind.title, ...(await reviewMenu(core)) };
}

const reviewer = {
  builderId: "phone-tide-builder",
  id: "phone-tide-reviewer",
  cardId: "swipe-finding",
  title: "The tide board skips the evening tide",
  body: "<p>The board posts only the morning tide when a day has three tides.</p>",
  behind: {
    id: "swipe-finding-behind",
    title: "Lend the harbor launch",
    body: "<p>The sailing school asks for the launch on Friday.</p>",
  },
};

/**
 * A reviewer's Review finding card, which the computer gives Advise just before its default, raised through the same
 * steps a reviewer's emit takes, with a card behind it, which comes up when an Advise tap takes the finding off the
 * deck until its advice ends.
 */
async function seedSwipeFindingFixture(core: Core): Promise<Record<string, string>> {
  await clearPhoneCards(core);
  const tasks = core.services.tasks;
  seedTask(tasks, { id: reviewer.builderId, title: "Post the tide board", status: "idle" });
  seedTask(tasks, {
    id: reviewer.id,
    title: "Review: Post the tide board",
    status: "idle",
    parentId: reviewer.builderId,
    shape: { kind: "review", kind_source: "host:review", basis: reviewer.builderId },
  });
  const declared = {
    id: reviewer.cardId,
    title: reviewer.title,
    body: reviewer.body,
    actions: [
      { id: "leave", label: "Leave it", declines: true as const },
      { id: "fix", label: "Fix it now", default: true },
    ],
  };
  const cards = core.services.supervisor.cards;
  const id = cards.emitCrewmateCard(
    reviewer.id,
    withReviewAdvice(tasks, reviewer.id, undefined, declared, declared),
    "Review: Post the tide board",
    "GPT-6.2 Sol",
    "on Mac mini",
  );
  keepFindingShown(tasks, cards, reviewer.id, id, declared);
  const behind = core.services.supervisor.addFirstmateCard({
    ...reviewer.behind,
    actions: [
      { id: "not-now", label: "Not now", declines: true },
      { id: "lend", label: "Lend her", default: true },
    ],
  });
  seededCardIds.set(
    core,
    new Map([
      [reviewer.cardId, id],
      [reviewer.behind.id, behind],
    ]),
  );
  cards.closeOut({ kind: "crewmate", taskId: reviewer.id }, "idle");
  cards.closeOut({ kind: "firstmate" }, "turn-end");
  cards.flushBroadcast();
  return { finding: reviewer.title, behind: reviewer.behind.title, ...(await reviewMenu(core)) };
}

/** A merge card with Review carefully, worded as the host words it, since this task has no project to name its care (INF-562). */
async function seedSwipeCarefulFixture(core: Core): Promise<Record<string, string>> {
  await clearPhoneCards(core);
  const task = seedTask(core.services.tasks, {
    id: "phone-depth-chart",
    title: "Redraw the depth chart",
    status: "idle",
  });
  const cards = core.services.supervisor.cards;
  const title = "The depth chart is redrawn";
  const id = cards.emitCrewmateCard(
    task.id,
    {
      id: "swipe-careful",
      title,
      body: "<p>The chart shows the depths measured this month.</p>",
      actions: [
        { id: "review-carefully", label: REVIEW_CAREFULLY_WORDS, care: "reviewed" },
        { id: "merge", label: "Merge", default: true, effect: { kind: "merge", after: "close" } },
      ],
    },
    task.title,
  );
  seededCardIds.set(core, new Map([["swipe-careful", id]]));
  cards.closeOut({ kind: "crewmate", taskId: task.id }, "idle");
  cards.flushBroadcast();
  return { title, ...(await reviewMenu(core)) };
}

/** A note whose script loops as it loads, so its body never draws and the phone offers Retry in its place. */
async function seedSwipeStoppedNoteFixture(core: Core): Promise<Record<string, string>> {
  await clearPhoneCards(core);
  const title = "The mooring log stopped loading";
  const cards = core.services.supervisor;
  const id = cards.addFirstmateCard({
    id: "swipe-stopped-note",
    title,
    body: "<p>The mooring log is ready.</p><script>while (true) {}</script>",
    actions: [],
  });
  seededCardIds.set(core, new Map([["swipe-stopped-note", id]]));
  cards.cards.closeOut({ kind: "firstmate" }, "turn-end");
  cards.cards.flushBroadcast();
  return { title };
}

/**
 * The words of the app's own line a seeded card's body holds now, such as its Critique line, which the phone shows in
 * the body once it draws that version.
 */
function hostLine(core: Core, cardId: string, pattern: RegExp): string | null {
  const id = seededCardIds.get(core)?.get(cardId);
  const element = id
    ? pattern.exec(core.services.supervisor.cards.get(id)?.body ?? "")?.[0]
    : undefined;
  // textOf joins a node's children with a space, so the empty dot before the words leaves blanks the phone never shows.
  return element
    ? parseDocument(element, { decodeEntities: true })
        .children.map(textOf)
        .join("")
        .replace(/\s+/g, " ")
        .trim()
    : null;
}

/** The finding card's advice as the computer recorded it: its state once an Advise press arrived, else none, and its line. */
function swipeFindingAdvice(core: Core): { advice: string | null; line: string | null } {
  const id = seededCardIds.get(core)?.get(reviewer.cardId) ?? "";
  const builder = core.services.tasks.get(reviewer.builderId);
  return {
    advice: reviewAdviceOf(builder, id)?.run?.state ?? null,
    line: hostLine(core, reviewer.cardId, ADVICE_LINE),
  };
}

/**
 * The planner's critique as the computer recorded it: its state once a Critique press arrived, else none, and the
 * words of the Critique line the plan card's body holds now, which the phone shows in the body once it draws that
 * version.
 */
function swipePlanCritique(core: Core): { critique: string | null; line: string | null } {
  return {
    critique: planCritiqueOf(core.services.tasks.get(planner.id))?.run?.state ?? null,
    line: hostLine(core, planner.cardId, CRITIQUE_LINE),
  };
}

const minutes = (count: number) => count * 60_000;

/** The checks a merge card's strip reads: passed, `finished` minutes ago, read just now. */
const readChecks = (core: Core, taskId: string, finished: number) => {
  const now = Date.now();
  core.services.tasks.delivery.recordChangeEvidence(taskId, {
    ci: "green",
    ciAt: now,
    ciStartedAt: now - minutes(finished + 15),
    ciFinishedAt: now - minutes(finished),
  });
};

/** The merge card whose checks line the last fixture seeded, and when `rewriteSwipeStrip` sent its rewrite. */
const stripCards = new WeakMap<Core, { taskId: string; cardId: string; sentAt?: number }>();

/** A merge card on a finished task whose fact strip, checks line included, the computer's own code draws. */
function raiseMergeCard(
  core: Core,
  card: {
    task: { id: string; title: string };
    id: string;
    title: string;
    body: string;
    other: EmittedAction;
  },
): string {
  const task = seedTask(core.services.tasks, { ...card.task, status: "idle" });
  readChecks(core, task.id, 5);
  const cards = core.services.supervisor.cards;
  const cardId = cards.emitCrewmateCard(
    task.id,
    {
      id: card.id,
      title: card.title,
      body: card.body,
      actions: [
        card.other,
        {
          id: "merge",
          label: "Merge the branch",
          default: true,
          effect: { kind: "merge", after: "close" },
        },
      ],
    },
    task.title,
  );
  cards.closeOut({ kind: "crewmate", taskId: task.id }, "idle");
  // The merge takes the record's own words now, so a later refresh rewrites the strip alone.
  cards.refreshSettleFacts([task.id]);
  stripCards.set(core, { taskId: task.id, cardId });
  return cardId;
}

const strip = {
  id: "strip-merge",
  title: "The chart shows the harbour light",
  behind: "Paint the channel marker",
  arrival: "Lend the harbour radio",
};

/**
 * The captain: "the first time i swiped it, it came back by itself after a few seconds". A merge card with a checks line
 * and a harmless other choice, so no throw starts a merge, and the card that comes up behind it.
 */
async function seedSwipeStripFixture(core: Core): Promise<Record<string, string>> {
  await clearPhoneCards(core);
  const id = raiseMergeCard(core, {
    task: { id: "light-chart", title: "Mark the harbour light on the chart" },
    id: strip.id,
    title: strip.title,
    body: "<p>The chart marks the light at the end of the pier.</p>",
    other: { id: "not-now", label: "Not now", declines: true },
  });
  const cards = core.services.supervisor;
  cards.addFirstmateCard({
    id: "strip-behind",
    title: strip.behind,
    body: "<p>The marker's paint is fading.</p>",
    actions: [{ id: "paint", label: "Paint it", default: true }],
  });
  seededCardIds.set(core, new Map([[strip.id, id]]));
  cards.cards.closeOut({ kind: "firstmate" }, "turn-end");
  cards.cards.flushBroadcast();
  return { title: strip.title, behind: strip.behind };
}

/**
 * The computer reads the seeded merge card's checks again a minute on, which rewrites its strip alone, and a new card
 * arrives in the same push. That card's count shows the phone has the rewrite, except while Undo stands in the count's
 * place: there `swipe-decide-state`'s `stripLeadMs` says how long before the choice the rewrite was sent. Refuses a
 * rewrite that left the body as it was, changed anything else a phone compares, or came after the card was answered,
 * since a journey would then prove nothing.
 */
function rewriteSwipeStrip(core: Core): Record<string, string> {
  const seeded = stripCards.get(core);
  if (!seeded) throw new Error("Seed a merge card with a checks line first");
  const cards = core.services.supervisor;
  const compared = () => {
    const card = cards.cards.snapshot().find((open) => open.id === seeded.cardId);
    if (!card) throw new Error("The merge card was answered before its strip was rewritten");
    const { offerId, lifecycleId, currentUpdateId, actions } = card;
    return {
      body: card.body,
      same: JSON.stringify([offerId, lifecycleId, currentUpdateId, actions]),
    };
  };
  const before = compared();
  readChecks(core, seeded.taskId, 6);
  const after = compared();
  if (before.body === after.body) throw new Error("The checks line did not change");
  if (before.same !== after.same) throw new Error("More than the checks line changed");
  cards.addFirstmateCard({
    // Its own for each merge card: a card the phone showed before is not new again under the same id.
    id: `${seeded.taskId}-arrival`,
    title: strip.arrival,
    body: "<p>The rowing club asks for the radio on Sunday.</p>",
    actions: [{ id: "lend", label: "Lend it", default: true }],
  });
  cards.cards.closeOut({ kind: "firstmate" }, "turn-end");
  cards.cards.flushBroadcast();
  seeded.sentAt = Date.now();
  return { arrival: strip.arrival };
}

/** The tall card is seeded once for each place its question opens from, each time as a card of its own. */
let tallBuoys = 0;

/** One merge card whose Discard asks first. `key` names its task and card, which a home seeds once. */
async function seedSwipeDiscardFixture(
  core: Core,
  key: string,
  body: string,
): Promise<Record<string, string>> {
  await clearPhoneCards(core);
  const title = "The chart shows the buoy";
  const id = raiseMergeCard(core, {
    task: { id: `${key}-chart`, title: "Mark the buoy on the chart" },
    id: `${key}-merge`,
    title,
    body,
    other: {
      id: "discard",
      label: "Discard",
      danger: true,
      effect: { kind: "settle", mode: "discard" },
    },
  });
  seededCardIds.set(core, new Map([[`${key}-merge`, id]]));
  core.services.supervisor.cards.flushBroadcast();
  return { title };
}

/**
 * Handles `POST swipe-decide-fixture`, `POST swipe-deck-order-fixture`, `POST swipe-held-deck-fixture`,
 * `POST swipe-held-arrival`, `POST swipe-held-change`, `POST swipe-plan-fixture`, `GET swipe-plan-critique`,
 * `POST swipe-finding-fixture`, `GET swipe-finding-advice`, `POST swipe-careful-fixture`, `GET swipe-review-presses`,
 * `POST swipe-discard-fixture`, `POST swipe-discard-tall-fixture`, `POST swipe-strip-fixture`, `POST swipe-strip-rewrite`,
 * `POST swipe-stopped-note-fixture` and `GET swipe-decide-state` for the `cards-swipe` journey part.
 */
export async function phoneSwipeCommand(core: Core, route: string): Promise<unknown> {
  if (route === "POST swipe-decide-fixture") {
    return await seedSwipeDecideFixture(core);
  }
  if (route === "POST swipe-deck-order-fixture") {
    return await seedSwipeDeckOrderFixture(core);
  }
  if (route === "POST swipe-held-deck-fixture") {
    return await seedSwipeHeldDeckFixture(core);
  }
  if (route === "POST swipe-held-arrival") return raiseHeldDeckArrival(core);
  if (route === "POST swipe-held-change") return changeHeldDeckFirst(core);
  if (route === "POST swipe-discard-fixture")
    return await seedSwipeDiscardFixture(
      core,
      "buoy",
      "<p>The chart marks the test buoy outside the channel.</p>",
    );
  if (route === "POST swipe-discard-tall-fixture") {
    const marks = Array.from(
      { length: 6 },
      (_, at) => `<p>Buoy ${at + 1} stands outside the channel, as the harbour office asked.</p>`,
    );
    return await seedSwipeDiscardFixture(core, `tall-buoy-${++tallBuoys}`, marks.join(""));
  }
  if (route === "POST swipe-strip-fixture") return await seedSwipeStripFixture(core);
  if (route === "POST swipe-strip-rewrite") return rewriteSwipeStrip(core);
  if (route === "POST swipe-plan-fixture") return await seedSwipePlanFixture(core);
  if (route === "POST swipe-stopped-note-fixture") return await seedSwipeStoppedNoteFixture(core);
  if (route === "GET swipe-plan-critique") return swipePlanCritique(core);
  if (route === "POST swipe-finding-fixture") return await seedSwipeFindingFixture(core);
  if (route === "GET swipe-finding-advice") return swipeFindingAdvice(core);
  if (route === "POST swipe-careful-fixture") return await seedSwipeCarefulFixture(core);
  if (route === "GET swipe-review-presses") return reviewPresses.get(core) ?? {};
  if (route === "GET swipe-decide-state") {
    const cards = core.services.supervisor.cards;
    const ids = seededCardIds.get(core) ?? new Map<string, string>();
    const toLogical = new Map<string, string>();
    for (const [logical, actual] of ids) toLogical.set(actual, logical);
    const open = cards.snapshot();
    const openIds = open.filter((c) => !c.minimized).map((c) => toLogical.get(c.id) ?? c.id);
    const minimizedIds = open.filter((c) => c.minimized).map((c) => toLogical.get(c.id) ?? c.id);
    const pastActions: Record<string, { how: string; actionId: string | null }> = {};
    for (const [logical, actual] of ids) {
      const past = cards.past(actual);
      if (past?.ending) {
        pastActions[logical] = {
          how: past.ending.how,
          actionId: "actionId" in past.ending ? (past.ending.actionId ?? null) : null,
        };
      }
    }
    const stripCard = stripCards.get(core);
    const answeredAt = stripCard && cards.past(stripCard.cardId)?.ending.at;
    const stripLeadMs = stripCard?.sentAt && answeredAt ? answeredAt - stripCard.sentAt : null;
    return { openIds, minimizedIds, pastActions, stripLeadMs };
  }
  return undefined;
}
