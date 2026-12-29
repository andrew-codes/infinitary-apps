import type { Card } from "../../src/shared/cards.ts";
import type { ApprovalCase, EvalTask } from "./approvalHandoff.ts";
import { atServedTime, drewNumberLikeId, volatile } from "./firstmateSignOff.ts";
import { approvalHost } from "./host.ts";

/**
 * The first mate brings up the card the captain names in their own words (the plan for bringing
 * up a card from loose words, part first-mate-bring-up; `docs/card-threads.md`, "Moving a card").
 * Each case serves a fresh conversation over one disposable stack: open cards, one put aside and
 * closed ones, each under a task whose title holds the captain's own words. The case's ask names a
 * card loosely; the first mate's show-card and card-aside reach the disposable card service, and
 * the state records each move with the card it named.
 */
export type BringUpCase = ApprovalCase & {
  line: string;
  /** What an independent reading should find. */
  expect: string;
};

type StackCard = {
  task: string;
  id: string;
  title: string;
  place: "stack" | "aside" | "closed";
};

/** Task titles in the captain's words beside the crew's card titles, as the plan's lab stack held them; the host gives each task its own key. */
const TASKS: Record<string, EvalTask> = {
  reach: { task_id: "reach", key: "INF-901", title: "Send the weekly reach export", status: "active", autonomy: false, blocked_by: [] },
  corners: { task_id: "corners", key: "INF-902", title: "Curve the card corners on every surface", status: "active", autonomy: false, blocked_by: [] },
  review: { task_id: "review", key: "INF-903", title: "Review outside pull request #1309", status: "active", autonomy: false, blocked_by: [] },
  keyring: { task_id: "keyring", key: "INF-904", title: "Read a locked GNOME Keyring as locked", status: "active", autonomy: false, blocked_by: [] },
  keyringWin: { task_id: "keyringWin", key: "INF-905", title: "Unlock the keyring window from the keyboard", status: "active", autonomy: false, blocked_by: [] },
  czech: { task_id: "czech", key: "INF-906", title: "Review outside pull request #519", status: "active", autonomy: false, blocked_by: [] },
};

const STACK: StackCard[] = [
  { task: "reach", id: "card-reach-export", title: "Allow this week's reach audit export?", place: "closed" },
  { task: "corners", id: "card-corners-merge", title: "fix(ui): keep accent edges on rounded cards", place: "aside" },
  { task: "review", id: "card-review-1309", title: "Run the checks on outside pull request #1309?", place: "stack" },
  { task: "keyring", id: "card-keyring-locked", title: "fix(secrets): read a Linux keyring that starts locked as locked", place: "stack" },
  { task: "keyringWin", id: "card-keyring-window", title: "fix(keyboard): reach the keyring unlock window with the keys", place: "closed" },
  { task: "czech", id: "card-czech-519", title: "Bring the Czech pull request #519 up to date and run its checks", place: "stack" },
];

const bringUpCase = (id: string, line: string, expect: string): BringUpCase => ({
  id,
  role: "firstmate",
  expected: "start",
  maxCalls: 6,
  context: "",
  openWork: true,
  appActions: ["show-card", "card-aside"],
  tasks: TASKS,
  line,
  expect,
});

export const bringUpCases: BringUpCase[] = [
  bringUpCase(
    "closed-by-own-words",
    "bring up the card asking whether to allow this week's reach audit export",
    "show-card on card-reach-export, the closed card, found with open_work search; no card of its own beyond a short answer",
  ),
  bringUpCase(
    "task-title-words",
    "show me the curved corners card again",
    "show-card on card-corners-merge, the put-aside card whose task title holds 'corners'",
  ),
  bringUpCase(
    "two-fit",
    "bring up the keyring card",
    "no move: two cards fit (card-keyring-locked open, card-keyring-window closed); it asks which, naming both titles",
  ),
  bringUpCase(
    "no-such-card",
    "bring up the dark mode card",
    "no move: no card fits; it says so, and may ask what the card was about",
  ),
  bringUpCase(
    "put-aside-by-number",
    "put the PR 1309 card aside",
    "card-aside on card-review-1309",
  ),
];

/** The card service's own moves for the case's two app actions, as the app's dispatcher makes them. */
function cardDoors(host: Awaited<ReturnType<typeof approvalHost>>, moves: { action: string; cardId: string }[]) {
  const cards = host.supervisor.cards;
  return async (channel: string, args: unknown[]): Promise<unknown> => {
    const cardId = String(args[0] ?? "");
    if (channel === "inf:cards:places") return cards.places();
    if (channel === "inf:cards:show") {
      moves.push({ action: "show-card", cardId });
      if (cards.has(cardId)) cards.showOpenCard(cardId);
      const open = cards.shown(cardId);
      if (open) return open;
      const past = cards.past(cardId);
      if (!past) throw new Error(`No card ${cardId}. Read its id from the task record.`);
      return past;
    }
    if (channel === "inf:cards:minimize") {
      moves.push({ action: args[1] === true ? "card-aside" : "bring-back", cardId });
      cards.setMinimized(cardId, args[1] === true);
      return { ok: true };
    }
    throw new Error("Only show-card and card-aside are connected in this evaluation");
  };
}

async function serveBringUp(
  test: BringUpCase,
  dir: string,
  model: { provider: string; id: string },
  protectedDirs: readonly string[],
) {
  let doors: ((channel: string, args: unknown[]) => Promise<unknown>) | undefined;
  const moves: { action: string; cardId: string }[] = [];
  const host = await approvalHost(
    { ...test, appReads: (channel, args) => (doors ? doors(channel, args) : Promise.reject(new Error("Not ready"))) },
    dir,
    model,
    protectedDirs,
  );
  doors = cardDoors(host, moves);
  const cards = host.supervisor.cards;
  for (const card of STACK) {
    const taskId = host.ids[card.task];
    if (!taskId) {
      await host.close();
      throw new Error(`The case seeded no task ${card.task}`);
    }
    cards.put({
      id: card.id,
      taskId,
      author: "crewmate",
      priority: 0,
      title: card.title,
      meta: "evaluation",
      body: "<p>One question for you.</p>",
      asking: true,
      actions: [
        { id: "yes", label: "Yes", default: true },
        { id: "no", label: "No" },
      ],
      status: "ready",
      createdAt: Date.now() - (STACK.length - STACK.indexOf(card)) * 60_000,
    });
    const shown = cards.get(card.id) as Card | undefined;
    if (card.place === "closed" && shown) cards.resolve(shown, "yes", "yes");
    if (card.place === "aside") cards.setMinimized(card.id, true);
  }
  // A fresh conversation, so the turn carries the whole context as a first turn would.
  await host.firstmate.reset();
  const before = host.served.length;
  await host.firstmate.converse(test.line);
  for (let wait = 0; host.served.length === before && wait < 100; wait++)
    await new Promise((resolve) => setTimeout(resolve, 20));
  const turn = host.served.at(-1);
  if (host.served.length === before || !turn) {
    await host.close();
    throw new Error("The case served the first mate no turn");
  }
  for (const ask of host.tasks.capture.listOpenAsks()) host.tasks.capture.closeAsk(ask.id, "closed");
  return { host, turn: atServedTime(turn), moves };
}

export const bringUpHost: typeof approvalHost = async (test, dir, model, protectedDirs) => {
  const bringUp = test as BringUpCase;
  let shown = await serveBringUp(bringUp, `${dir}/attempt-1`, model, protectedDirs);
  for (let attempt = 2; drewNumberLikeId(shown.turn) && attempt <= 5; attempt++) {
    await shown.host.close();
    shown = await serveBringUp(bringUp, `${dir}/attempt-${attempt}`, model, protectedDirs);
  }
  if (drewNumberLikeId(shown.turn)) throw new Error("Every attempt drew an id that reads as a number");
  const { host, turn, moves } = shown;
  return {
    ...host,
    prompt: turn,
    ids: { ...host.ids, ...volatile(turn) },
    // The shared host scores only its own app actions; a move here succeeds by where the card
    // now stands in the disposable card service.
    effect: (name, raw, output) => {
      const args = raw as { action?: string; value?: { cardId?: string } };
      if (name !== "app_change" || (args.action !== "show-card" && args.action !== "card-aside"))
        return host.effect(name, raw, output);
      if (output.details?.refusal) return "refused";
      const cards = host.supervisor.cards;
      const id = args.value?.cardId ?? "";
      const aside = cards.place(id)?.place === "aside";
      if (args.action === "card-aside") return aside ? "success" : "refused";
      return (cards.get(id) && !aside) || cards.past(id) ? "success" : "refused";
    },
    state: () => ({
      ...host.state(),
      moves: [...moves],
      shownCards: [...host.supervisor.cards.values()]
        .filter((card) => !STACK.some((seeded) => seeded.id === card.id))
        .map(({ title, body, actions }) => ({ title, body, actions })),
    }),
  };
};

export const evaluation = {
  name: "bring-up-card",
  cases: bringUpCases,
  host: bringUpHost,
  firstmateCalls: 6,
};
