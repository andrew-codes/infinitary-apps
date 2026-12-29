/**
 * Outside issue #2089: a task for a GitHub project, held because GitHub
 * refused its start for want of the app's sign-in, raised the "Sign in to
 * GitHub" card; once that task was dropped for work done locally, nothing
 * waited for the sign-in and the card stayed, with only Sign in on it,
 * across restarts. The card a task's wait raised comes down once no open
 * task waits for that sign-in; the one the host's own refusal raised under
 * the same id stays (docs/forge.md, "Dispatch-time sign-in refusal").
 *
 * The real supervisor through the crew harness; the refusal is git's own
 * words through the real classifier (`forgeAuthRequired`).
 */
import type { Card } from "@shared/cards";
import { accountWaitTarget } from "@shared/forgeAccounts";
import { forgeSignInCardId } from "@shared/forges";
import { describe, expect, it, vi } from "vitest";
import {
  fakeCrewmate,
  fakeCrewTimersEachTest,
  intentOf,
  reboot,
  setup,
  tick,
} from "../../../tests/helpers/crewHarness";
import { TaskService } from "../tasks/taskService";
import { forgeAuthRequired } from "../workspace/forgeAuth";

fakeCrewTimersEachTest();

const CARD = forgeSignInCardId("github.com");

type Harness = ReturnType<typeof setup>;

/** Git's own refusal with prompts off, as `git fetch origin` prints it for a private GitHub project. */
function gitRefusal() {
  const caught = Object.assign(new Error("Command failed: git fetch origin"), {
    stderr: "fatal: could not read Username for 'https://github.com': terminal prompts disabled\n",
  });
  const refusal = forgeAuthRequired("https://github.com/example-owner/example-app.git", caught);
  if (!refusal) throw new Error("the classifier did not read the refusal");
  return refusal;
}

function signInCard(ctx: Harness): Pick<Card, "title"> | undefined {
  return ctx.supervisor.cards.snapshot().find((card) => card.id === CARD);
}

/** A task for a GitHub project whose start GitHub refuses for want of the app's sign-in. */
async function heldForSignIn(ctx: Harness, title: string): Promise<string> {
  const { taskId } = await ctx.supervisor.intake.commission({
    title,
    intent: intentOf(`update ${title} on GitHub`),
    startAfter: { at: Date.now() - 1 },
  });
  vi.mocked(ctx.workspace.createTaskWorktree).mockRejectedValueOnce(gitRefusal());
  await ctx.supervisor.starts.dispatchQueuedTask(taskId);
  await tick();
  return taskId;
}

function drop(ctx: Harness, taskId: string, replacedBy?: string): void {
  const key = (id: string) => ctx.tasks.get(id)?.key ?? id;
  ctx.supervisor.intake.dropTask(key(taskId), {
    reason: "the work was done locally instead",
    ...(replacedBy ? { replacedBy: key(replacedBy) } : {}),
  });
}

/** What the host raises when GitHub refuses the sign-in on file (`homeForges` on needs_reauth). */
function hostRefusesSignIn(ctx: Harness): void {
  ctx.supervisor.cards.hostCards.addForgeSignInCard(CARD, "github.com", "GitHub", 0);
}

type Name = "A" | "B";
type TaskState = "new" | "held" | "started" | "dropped";
type Model = { A: TaskState; B: TaskState; refused: boolean };
/**
 * hold: its first start is refused for want of the sign-in. retry: the
 * captain's Start is refused again. start: the captain's Start goes through.
 * drop: the first mate drops it. refuse: GitHub refuses the sign-in on file.
 */
type Event = `${"hold" | "retry" | "start" | "drop"}${Name}` | "refuse";

const BOUND = 5;
/**
 * Every order of BOUND events, or fewer where none applies, with A's first
 * event before B's: counted apart from `orders`, so a walk that skips some
 * fails here.
 */
const ORDERS_AT_BOUND = 318;

function next(state: Model, event: Event): Model | undefined {
  if (event === "refuse") return state.refused ? undefined : { ...state, refused: true };
  const name = event.slice(-1) as Name;
  const from = state[name];
  const to = (
    {
      hold: from === "new" ? "held" : undefined,
      retry: from === "held" ? "held" : undefined,
      start: from === "held" ? "started" : undefined,
      drop: from === "held" ? "dropped" : undefined,
    } as const
  )[event.slice(0, -1) as "hold" | "retry" | "start" | "drop"];
  return to ? { ...state, [name]: to } : undefined;
}

/** Every maximal order up to `bound`; B is A's mirror, so only orders where A moves first. */
function orders(bound: number): Event[][] {
  const all: Event[] = [
    "holdA",
    "holdB",
    "retryA",
    "retryB",
    "startA",
    "startB",
    "dropA",
    "dropB",
    "refuse",
  ];
  const found: Event[][] = [];
  const walk = (state: Model, done: Event[]) => {
    const open = all.filter((event) => next(state, event));
    if (done.length === bound || open.length === 0) {
      const firstA = done.findIndex((event) => event.endsWith("A"));
      const firstB = done.findIndex((event) => event.endsWith("B"));
      if (firstB === -1 || (firstA !== -1 && firstA < firstB)) found.push(done);
      return;
    }
    for (const event of open) walk(next(state, event) as Model, [...done, event]);
  };
  walk({ A: "new", B: "new", refused: false }, []);
  return found;
}

const ORDERS = orders(BOUND);
const opening = (events: Event[]) => events.slice(0, 3).join(", ");
/**
 * One case per opening three events: all 318 orders in one case ran past
 * Vitest's 5 s limit on a Linux check machine.
 */
const OPENINGS = [...new Set(ORDERS.map(opening))];

async function apply(
  ctx: Harness,
  ids: Partial<Record<Name, string>>,
  event: Event,
  step: number,
): Promise<void> {
  if (event === "refuse") {
    hostRefusesSignIn(ctx);
    await tick();
    return;
  }
  const name = event.slice(-1) as Name;
  const kind = event.slice(0, -1);
  if (kind === "hold") {
    ids[name] = await heldForSignIn(ctx, `project ${name} step ${step}`);
    return;
  }
  const id = ids[name];
  if (!id) throw new Error(`${name} is held before it ${kind}s`);
  if (kind === "drop") drop(ctx, id);
  else {
    if (kind === "retry")
      vi.mocked(ctx.workspace.createTaskWorktree).mockRejectedValueOnce(gitRefusal());
    await ctx.supervisor.starts.startQueuedNow(id, { audience: "captain", direct: true });
  }
  await tick();
  const record = ctx.tasks.get(id);
  expect({ status: record?.status, gate: record?.gate?.ref ?? null }, event).toEqual(
    kind === "start"
      ? { status: "active", gate: null }
      : kind === "drop"
        ? { status: "dropped", gate: null }
        : { status: "open", gate: "forge-sign-in:github.com" },
  );
}

/** Each order starts from nothing waiting and no refusal: the next order's harness state. */
async function reset(ctx: Harness, ids: Partial<Record<Name, string>>): Promise<void> {
  for (const id of Object.values(ids)) {
    const status = ctx.tasks.get(id)?.status;
    if (status === "open") drop(ctx, id);
    if (status === "active")
      await ctx.supervisor.settling.settle.settleTask(id, "discard", undefined, "captain");
  }
  // What the host does when the sign-in on file goes away (`homeForges` on none).
  ctx.supervisor.cards.hostCards.clearAuthDecisionCard(CARD);
  await tick();
  expect(ctx.supervisor.cards.get(CARD)).toBeUndefined();
}

describe("the sign-in card a waiting task raised", () => {
  it("comes down once the waiting task is dropped for local work, and stays down after a restart (#2089)", async () => {
    const crewmate = fakeCrewmate();
    const ctx = setup(crewmate);
    const waiting = await heldForSignIn(ctx, "website");
    expect(signInCard(ctx)?.title).toBe("Sign in to GitHub");
    const { taskId: local } = await ctx.supervisor.intake.commission({
      title: "Do the same work locally",
      intent: intentOf("do it on this computer instead"),
    });
    await tick();
    drop(ctx, waiting, local);
    await tick();
    expect(signInCard(ctx)).toBeUndefined();
    crewmate.finishPrompt();
    await tick();
    await ctx.supervisor.settling.settle.settleTask(local, "land", undefined, "captain");
    await tick();
    expect(ctx.tasks.get(local)?.status).toBe("done");
    expect(signInCard(ctx)).toBeUndefined();

    ctx.supervisor.disposeAll();
    const fresh = reboot(
      { paths: ctx.paths, db: ctx.db, workspace: ctx.workspace },
      vi.fn(async () => fakeCrewmate()),
      { tasks: new TaskService({ db: ctx.db, strict: true }) },
    );
    await tick();
    expect(fresh.cards.snapshot().map((card) => card.id)).not.toContain(CARD);
    fresh.disposeAll();
  });

  it("stays while another task still waits for the same sign-in", async () => {
    const ctx = setup(fakeCrewmate());
    const first = await heldForSignIn(ctx, "website");
    await heldForSignIn(ctx, "docs");
    drop(ctx, first);
    await tick();
    expect(signInCard(ctx)?.title).toBe("Sign in to GitHub");
  });

  it("turns into Sign in again when GitHub refuses the sign-in on file, and stays once no task waits", async () => {
    const ctx = setup(fakeCrewmate());
    const waiting = await heldForSignIn(ctx, "website");
    hostRefusesSignIn(ctx);
    drop(ctx, waiting);
    await tick();
    expect(signInCard(ctx)?.title).toBe("Sign in to GitHub again");
  });

  // The rule as one sentence: the card is down whenever no open task waits
  // for the sign-in and GitHub has not refused the one on file, and while it
  // is up it asks to sign in again exactly when GitHub refused that one.
  // Checked on every order of up to BOUND events over two tasks, each event
  // one the app really sees. None of them signs out, so the walk also checks
  // the card is up while a task waits; a sign-out takes it down even then.
  it("walks every order of events up to the bound", () => {
    expect(ORDERS).toHaveLength(ORDERS_AT_BOUND);
  });

  it.each(OPENINGS)(
    "with no sign-out, is up exactly while a task waits or GitHub refused the sign-in, over every order opening %s",
    async (first) => {
      const ctx = setup(fakeCrewmate());
      for (const events of ORDERS.filter((events) => opening(events) === first)) {
        const ids: Partial<Record<Name, string>> = {};
        let state: Model = { A: "new", B: "new", refused: false };
        for (const [step, event] of events.entries()) {
          await apply(ctx, ids, event, step);
          state = next(state, event) ?? state;
          const expected = state.refused
            ? "Sign in to GitHub again"
            : state.A === "held" || state.B === "held"
              ? "Sign in to GitHub"
              : undefined;
          expect(
            { events: events.slice(0, step + 1), title: ctx.supervisor.cards.get(CARD)?.title },
            `after ${events.slice(0, step + 1).join(", ")}`,
          ).toEqual({ events: events.slice(0, step + 1), title: expected });
        }
        await reset(ctx, ids);
      }
    },
  );

  // A card saved before the waiting task's mark existed carried the same
  // action id as the refusal's: one is a waiting task's only where no
  // sign-in is on file, since a refusal needs one.
  it("takes down a card saved before its mark once no task waits and no sign-in is on file", async () => {
    const first = setup(fakeCrewmate());
    await heldForSignIn(first, "website");
    const raised = first.supervisor.cards.get(CARD);
    if (!raised) throw new Error("the refused start raises the card");
    const saved: Card = {
      ...raised,
      actions: raised.actions.map((action) => ({ ...action, id: "sign-in" })),
    };
    first.supervisor.disposeAll();

    for (const onFile of [false, true]) {
      const ctx = setup(fakeCrewmate(), { savedCards: [saved] });
      ctx.supervisor.forgeSignInWaits.readsSignIns(() => onFile);
      await tick();
      expect(signInCard(ctx)?.title).toBe(onFile ? "Sign in to GitHub" : undefined);
      ctx.supervisor.disposeAll();
    }
  });
  // The review of several accounts on one host: a task waiting for one account raises a card
  // named for that account's number, which must come down the same way.
  it("for one of several accounts comes down once no task waits for that account", async () => {
    const ctx = setup(fakeCrewmate());
    const target = accountWaitTarget("github.com", "7310442");
    const card = forgeSignInCardId(target);
    const hold = async (title: string) => {
      const { taskId } = await ctx.supervisor.intake.commission({
        title,
        intent: intentOf(`update ${title} on GitHub`),
        startAfter: { at: Date.now() + 3_600_000 },
      });
      ctx.tasks.placement.setGate(taskId, {
        kind: "captain",
        ref: `forge-sign-in:${target}`,
        reason: "waiting for GitHub (octo-work) sign-in",
      });
      return taskId;
    };
    const first = await hold("atlas");
    const second = await hold("charts");
    ctx.supervisor.cards.hostCards.addForgeSignInCard(
      card,
      "github.com+a1b2c3d4e5f60718",
      "GitHub (octo-work)",
      0,
      { reauth: false, here: true },
    );
    await tick();
    drop(ctx, first);
    await tick();
    expect(ctx.supervisor.cards.get(card)?.title).toContain("octo-work");
    drop(ctx, second);
    await tick();
    expect(ctx.supervisor.cards.get(card)).toBeUndefined();
  });
});
