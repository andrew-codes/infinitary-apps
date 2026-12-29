/**
 * A call's voice pressing a card button for the captain (INF-15546, part
 * voice-held-presses of INF-15533's approved plan): every gate in
 * `CardActions.act` that reads the captain's source either lets the voice
 * through explicitly or keeps it refused, with a test per gate. Let through,
 * a voice's press does what the captain's click does; kept refused
 * (`clickOnlyForVoice`), it throws before anything runs and the card stays.
 * Each case drives a real CrewSupervisor through the crew harness
 * (tests/helpers/crewHarness.ts), presses as production does - inside
 * `asTheVoice`, with the submission `voiceCardActs` builds from the card in
 * front - and reads the record, the task and what was called.
 */
import { randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DECLINE_ACTION_ID } from "@shared/cardLeave";
import { type Card, FIRSTMATE_CARD_META } from "@shared/cards";
import { FSEVENTSD_AUTO_OFF_OP } from "@shared/hostOps";
import { checkYesCovers, type ValidationScenario } from "@shared/liveValidation";
import type { TaskBrowserFact } from "@shared/taskBrowser";
import { TERMINAL_STEP_OP } from "@shared/terminalStep";

import { buildRowAlwaysFieldOf, type IntegrationAsk, type WriteAsk } from "@shared/writeAsk";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  completionBody,
  endTurn,
  type FakeCrewmate,
  fakeCrewmate,
  fakeCrewTimersEachTest,
  intentOf,
  SETTLE_DISCARD,
  SETTLE_MERGE,
  type SetupExtras,
  setup,
  tick,
} from "../../../tests/helpers/crewHarness";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { seedDelivery } from "../../../tests/helpers/taskDelivery";
import { asTheVoice } from "../askedFromTheCommand";
import { crewmateCardPicturesDir } from "../paths";
import { BROWSER_SIGN_IN_STEP, EMIT_CARD_TOOL } from "../pi/cardTool";
import { bindTool } from "../session/tools";
import type { TaskDelivery } from "../storage/taskRecords";
import { seedTask } from "../tasks/seedTask";
import { seedProject } from "../workspace/seedProject";
import { CardChoiceUnavailableError } from "./cardActions";
import { STANDING_YES_ACTION_ID } from "./cardYeses";
import type { CrewmateSpec } from "./crewSession";
import { integrationApprovalCard } from "./integrationApprovalCard";
import { REQUIRED_ACTION_TERMINAL } from "./requiredActionCard";

fakeCrewTimersEachTest();

type Supervisor = ReturnType<typeof setup>["supervisor"];

const CLICK_ONLY =
  "This choice stays the captain's own click on the screen, even after a spoken yes.";

/** What `voiceCardActs` press() sends for the card in front, at the version it read. */
function voiceSubmission(card: Card | undefined) {
  return {
    id: `voice-${randomUUID()}`,
    ...(card?.offerId ? { offerId: card.offerId } : {}),
    ...(card?.lifecycleId ? { lifecycleId: card.lifecycleId } : {}),
    input: { kind: "voice" },
  };
}

function pressByVoice(supervisor: Supervisor, cardId: string, actionId: string) {
  return asTheVoice(() =>
    supervisor.cardActions.act(
      cardId,
      actionId,
      "voice",
      null,
      voiceSubmission(supervisor.cards.shown(cardId)),
    ),
  );
}

/** A crewmate's done card with Land locally and Discard, waiting for the captain. */
async function settleCard() {
  const crewmate = fakeCrewmate();
  const h = setup(crewmate);
  (h.workspace.taskWorkStatus as ReturnType<typeof vi.fn>).mockResolvedValue({
    dirty: false,
    unlandedCommits: 1,
  });
  const { taskId } = await h.supervisor.intake.commission({
    title: "Ship it",
    intent: intentOf("done work"),
    shape: { rigor_ask: "quick" },
  });
  await tick();
  vi.spyOn(h.supervisor.facts, "taskAutonomy").mockReturnValue(false);
  h.specs[0]?.onCard?.({
    requiredActions: [],
    title: "firstmate-3000 fm/task-ready is done",
    body: completionBody(
      "<p>The work is ready to land.</p><p>Keep leaves the worktree; discard drops it.</p>",
    ),
    actions: [
      { id: "land", label: "Land locally", default: true, effect: SETTLE_MERGE },
      { id: "discard", label: "Discard", danger: true, effect: SETTLE_DISCARD },
    ],
  });
  crewmate.finishPrompt();
  await tick();
  const card = h.cards().find((entry) => entry.title.includes("is done")) as Card;
  return { ...h, crewmate, taskId, card };
}

const ASK: WriteAsk = {
  id: "ask-1",
  kind: "github",
  host: "github.com",
  place: "GitHub",
  via: "project",
  method: "POST",
  path: "/repos/meter-co/meter/issues",
  body: '{"title":"The meter skips presses"}',
  at: 1,
};

function sentWrite(ask: WriteAsk) {
  return {
    ok: true as const,
    ask: { ...ask, sentAt: 2 },
    call: "POST /repos/meter-co/meter/issues",
    place: "GitHub",
    outcome: { kind: "answered" as const, status: 201, requestId: null },
    answer: "201 Created",
  };
}

/** A crewmate's card asking to send its kept write (cardActions.test.ts `askedWrite`). */
async function askedWrite(extras: SetupExtras = {}) {
  const crewmate: FakeCrewmate = fakeCrewmate();
  const h = setup(crewmate, extras);
  const { taskId } = await h.supervisor.intake.commission({
    title: "File the meter bug",
    intent: intentOf("file the meter bug upstream"),
  });
  await tick();
  h.tasks.delivery.keepWriteAsk(taskId, ASK);
  await h.specs[0]?.onCard?.({
    title: "Send the bug report",
    body: "<p>I need your click to file the issue upstream.</p>",
    actions: [
      { id: "send", label: "Send it", effect: { kind: "request_write", ask: "ask-1" } },
      { id: "not-now", label: "Not now" },
    ],
  });
  await endTurn(crewmate, taskId, "The bug report is ready to file.");
  const card = h.supervisor.cards.snapshot().find((entry) => entry.taskId === taskId) as Card;
  return { ...h, crewmate, taskId, card };
}

const REPLY: WriteAsk = {
  ...ASK,
  own: true,
  id: "ask-reply",
  path: "/repos/meter-co/meter/issues/141/comments",
  body: '{"body":"Thanks for the report. The fix is in the next alpha."}',
};

/** A crewmate's kept write offering Yes, and make it standing (cardActions.test.ts `askedStanding`). */
async function askedStanding(sendWriteAsk: SetupExtras["sendWriteAsk"]) {
  const crewmate: FakeCrewmate = fakeCrewmate();
  const h = setup(crewmate, { sendWriteAsk });
  seedProject(h.db, {
    id: "meter",
    name: "meter",
    path: scratchDir("infinitary-meter-"),
    origin: "https://github.com/meter-co/meter.git",
    delivery: "direct-pr",
  });
  const { taskId } = await h.supervisor.intake.commission({
    title: "Answer the reporter on issue 141",
    intent: intentOf("answer the reporter on issue 141"),
    repoId: "meter",
  });
  await tick();
  h.tasks.delivery.keepWriteAsk(taskId, REPLY);
  await h.specs[0]?.onCard?.({
    title: "Post the reply on issue 141?",
    body: "<p>You approved the last reply to a reporter, so I offer to make this kind standing.</p>",
    actions: [
      { id: "", label: "", effect: { kind: "request_write", ask: REPLY.id } },
      { id: "not-now", label: "Not now" },
    ],
    standing: { covers: "Post replies to reporters on this project's issues" },
  });
  await endTurn(crewmate, taskId, "The reply waits on your click.");
  const card = h.supervisor.cards.snapshot().find((entry) => entry.taskId === taskId) as Card;
  return { ...h, taskId, card };
}

const SCOPE = {
  key: "changes /repos/octo/queue-proof-4ca5",
  words: "adds and changes in octo/queue-proof-4ca5",
};

function integrationAsk(id: string): IntegrationAsk {
  return {
    id,
    kind: "integration",
    integration: "github",
    connection: "c-github",
    place: "GitHub",
    action: "write",
    label: "Change something on GitHub",
    description: "POST, PATCH, PUT or DELETE one path through the captain's GitHub sign-in.",
    effect: "changes",
    reason: `Open ${id} for the proof the task asks for.`,
    signature: '["POST, PATCH, PUT or DELETE one path","changes"]',
    input: JSON.stringify({
      method: "POST",
      path: "/repos/octo/queue-proof-4ca5/pulls",
      body: "{}",
    }),
    scope: SCOPE,
    at: 1,
  };
}

/** A crewmate's integration approval card (cardActions.test.ts, INF-2993), with its runs recorded. */
async function integrationCard() {
  const send = vi.fn(async (_taskId: string, taken: { ask?: IntegrationAsk }, _choice: string) => {
    const ask = taken.ask as IntegrationAsk;
    return {
      ok: true as const,
      ask,
      call: ask.action,
      place: ask.place,
      outcome: { kind: "ran" as const },
      answer: `{"opened":"${ask.id}"}`,
    };
  });
  const crewmate = fakeCrewmate();
  const h = setup(crewmate, {
    sendTakenIntegrationAsk: send as unknown as SetupExtras["sendTakenIntegrationAsk"],
  });
  const { taskId } = await h.supervisor.intake.commission({
    title: "Open the proof pull request",
    intent: intentOf("open the proof pull request"),
  });
  await tick();
  const ask = integrationAsk("pr-a");
  h.tasks.delivery.keepWriteAsk(taskId, ask);
  h.supervisor.cards.put(
    integrationApprovalCard(ask, { id: taskId, title: "Open the proof pull request" }),
  );
  await endTurn(crewmate, taskId, "The proof pull request waits on the captain's click.");
  const ran = () => send.mock.calls.map(([, taken, choice]) => `${taken.ask?.id ?? "-"} ${choice}`);
  return { ...h, taskId, cardId: "integration-ask-pr-a", send, ran };
}

const CONSENT_COVERS =
  "Signing in with your own GitHub account to run the sign-in check against it";

const OWN_ACCOUNT: ValidationScenario = {
  id: "own-account",
  source: "Fix the sign-in check.",
  importance: "required",
  action: "Run the sign-in check against your own GitHub account.",
  expected: "The check signs in and reads the account's name.",
  adverse: "A stand-in account would not show the real sign-in.",
  environment: "The app, signed in with your own GitHub account",
  signal: "The check's transcript names the account.",
  boundary: "Your real GitHub account",
  resources: "Your own GitHub account, signed in through the app",
  cost: "One sign-in check; it changes nothing on the account",
};

/** A started task (captainAllowances.test.ts `startedTask`); with `change`, a pull request's. */
async function startedTask(change = false) {
  const crewmate = fakeCrewmate();
  const h = setup(crewmate);
  if (change)
    seedProject(h.db, {
      id: "sign-in",
      name: "sign-in",
      path: scratchDir("infinitary-sign-in-"),
      origin: "https://github.com/octo/sign-in.git",
      delivery: "direct-pr",
    });
  const { taskId } = await h.supervisor.intake.commission({
    title: "Fix the sign-in check",
    intent: intentOf("fix the sign-in check"),
    ...(change ? { repoId: "sign-in" } : {}),
  });
  await vi.waitFor(() => expect(crewmate.promptCalls).toHaveLength(1));
  return { ...h, crewmate, taskId };
}

/** The crewmate's planned live check and its request for the captain's approval. */
async function requestedCheck(h: Awaited<ReturnType<typeof startedTask>>, request: string) {
  const head = "a".repeat(40);
  vi.mocked(h.workspace.branchHead).mockResolvedValue(head);
  const report = h.specs[0]?.onReport;
  if (!report) throw new Error("the crewmate's report is not bound");
  await report("Planned before the checks.", undefined, {
    validation: {
      kind: "plan",
      previousRevision: 0,
      reason: "The sign-in checks run against the captain's own account.",
      scenarios: [OWN_ACCOUNT],
    },
  });
  const transcript = "signed in as the account's owner\n";
  const dir = crewmateCardPicturesDir(h.paths, h.taskId);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, `${h.taskId}-sign-in.txt`), transcript);
  await report("The check's approval.", undefined, {
    validation: {
      kind: "request",
      request: { kind: "check", id: request, head, scenario: OWN_ACCOUNT.id },
    },
  });
}

/** A step only the captain can do, and its card (cardActions.thread.test.ts `withRequiredAction`). */
function withRequiredAction(terminal = false) {
  const h = setup(fakeCrewmate());
  seedTask(h.tasks, {
    id: "required-source",
    title: "Update the setup files",
    status: "completed",
  });
  h.tasks.delivery.declareRequiredActions(
    "required-source",
    {
      cardId: "card-source",
      offerId: "offer-source",
      actions: [
        {
          id: "rebuild",
          target: "the computer",
          title: "Rebuild the setup",
          consequence: "The new setup is not running yet.",
          instructions: ["Rebuild using the updated files."],
          criterion: "The rebuild succeeds.",
          prerequisites: [],
          ...(terminal
            ? {
                completion: { kind: "terminal" as const },
                terminal: {
                  command: "darwin-rebuild switch",
                  on: ["this-mac"],
                  folder: "/Users/sam/nix-config",
                  version: "0123456789abcdef0123456789abcdef01234567",
                },
              }
            : { completion: { kind: "manual" as const, label: "The rebuild succeeded" } }),
        },
      ],
    },
    true,
  );
  const row = h.tasks.listOpen().find((task) => task.delivery?.captainAction);
  const taskId = row?.id ?? "missing";
  h.supervisor.cards.presentRequiredAction(taskId);
  const card = h.supervisor.cards.snapshot().find((entry) => entry.taskId === taskId) as Card;
  return { h, taskId, card };
}

describe("a call's voice pressing for the captain: the gates it passes", () => {
  it("lands from a crewmate merge card, the resolution marked through the voice", async () => {
    const h = await settleCard();
    expect(h.workspace.landTaskWork).not.toHaveBeenCalled();

    pressByVoice(h.supervisor, h.card.id, "merge");
    await tick();

    expect(h.workspace.landTaskWork).toHaveBeenCalled();
    expect(h.tasks.get(h.taskId)).toMatchObject({ status: "done", closedReason: "landed" });
    expect(h.cardStore.resolutionOf(h.card.id)).toMatchObject({ through: "voice" });
    expect(h.crewmate.steer).not.toHaveBeenCalled();
  });

  it("discards from a crewmate settle card", async () => {
    const h = await settleCard();

    pressByVoice(h.supervisor, h.card.id, "discard");
    await tick();

    expect(h.workspace.removeTaskWorktree).toHaveBeenCalled();
    expect(h.workspace.landTaskWork).not.toHaveBeenCalled();
    expect(h.tasks.get(h.taskId)).toMatchObject({ status: "dropped", closedReason: "discarded" });
  });

  it("sends a crewmate's kept write once", async () => {
    const sendWriteAsk = vi.fn(async () => sentWrite(ASK));
    const h = await askedWrite({ sendWriteAsk });

    expect(pressByVoice(h.supervisor, h.card.id, "send")).toEqual({});
    await tick();

    expect(sendWriteAsk).toHaveBeenCalledTimes(1);
    expect(sendWriteAsk).toHaveBeenCalledWith(h.taskId, "ask-1");
  });

  it("brings a first mate decision's answer to the first mate as the captain's words", async () => {
    const h = setup(fakeCrewmate());
    const id = h.supervisor.addFirstmateCard({
      title: "Which project?",
      body: "Two match.",
      actions: [
        { id: "meter-scan", label: "meter-scan" },
        { id: "gh-axi", label: "gh-axi" },
      ],
    });
    await tick();

    pressByVoice(h.supervisor, id, "meter-scan");
    await tick();

    expect(h.ops.at(-1)).toContain('[user]\nmeter-scan\nChoice on card "Which project?"');
  });

  it("puts a card off on its put-off button, which a body's script cannot press", async () => {
    const h = setup(fakeCrewmate());
    const id = h.supervisor.addFirstmateCard({
      title: "Turn protected storage on?",
      body: "<p>Moving the secrets needs protected storage on.</p>",
      actions: [
        { id: "yes", label: "Turn it on", default: true },
        { id: "later", label: "Not until I ask", until: { kind: "word" } },
      ],
    });
    await tick();
    expect(() => h.supervisor.cardActions.act(id, "later", "frame")).toThrow(
      CardChoiceUnavailableError,
    );
    expect(h.supervisor.cards.putOffs.kept(id)).toBeUndefined();

    pressByVoice(h.supervisor, id, "later");

    expect(h.supervisor.cards.putOffs.kept(id)).toMatchObject({
      action: "later",
      until: { kind: "word" },
    });
    expect(h.cardStore.resolutionOf(id)).toMatchObject({ action: "later", through: "voice" });
  });

  it("keeps a crewmate's marked yes as what the captain allowed", async () => {
    const h = await startedTask();
    await h.specs[0]?.onCard?.({
      title: "Run the sign-in check on your account",
      body: "<p>The check needs your own account; it changes nothing on it.</p>",
      actions: [
        { id: "yes", label: "Use my account", default: true },
        { id: "no", label: "Not now" },
      ],
      allows: { action: "yes", covers: CONSENT_COVERS },
    });
    await endTurn(h.crewmate, h.taskId, "The sign-in check waits on your consent.");
    const card = h.supervisor.cards.snapshot().find((entry) => entry.taskId === h.taskId) as Card;

    pressByVoice(h.supervisor, card.id, "yes");
    await tick();

    expect(h.tasks.get(h.taskId)?.delivery?.captainAllowances).toEqual([
      expect.objectContaining({ covers: CONSENT_COVERS, card: card.id }),
    ]);
  });

  it("records the captain's approval of a live check on its validation card", async () => {
    const h = await startedTask(true);
    await requestedCheck(h, "own-account-ask");
    const title = "Approve the sign-in check on your account?";
    await h.specs[0]?.onCard?.({
      title,
      body: "<p>The check signs in with your own account and changes nothing on it.</p>",
      actions: [
        { id: "approve", label: "Approve the check", default: true },
        { id: "hold", label: "Not now" },
      ],
      validationDecision: { request: "own-account-ask", action: "approve" },
    });
    await endTurn(h.crewmate, h.taskId, "The sign-in check waits on your approval.");
    const card = h.supervisor.cards.snapshot().find((entry) => entry.title === title) as Card;

    pressByVoice(h.supervisor, card.id, "approve");
    await tick();

    expect(h.tasks.get(h.taskId)?.delivery?.captainAllowances).toEqual([
      expect.objectContaining({ covers: checkYesCovers(OWN_ACCOUNT), card: card.id }),
    ]);
    expect(
      h.tasks
        .get(h.taskId)
        ?.delivery?.liveValidation?.permissions.find((item) => item.decision?.card === card.id)
        ?.state,
    ).not.toBe("requested");
  });

  it("drops a step only the captain can do on the app's Decline, closing its card", async () => {
    const { h, taskId, card } = withRequiredAction();

    pressByVoice(h.supervisor, card.id, DECLINE_ACTION_ID);

    expect(h.supervisor.cards.snapshot().find((entry) => entry.id === card.id)).toBeUndefined();
    expect(h.tasks.get(taskId)).toMatchObject({ status: "dropped", closedReason: "cancelled" });
    expect(h.tasks.get(taskId)?.delivery?.captainAction?.state).toBe("cancelled");
    await tick();
  });

  it("confirms a step only the captain can do", async () => {
    const { h, taskId, card } = withRequiredAction();

    pressByVoice(h.supervisor, card.id, "confirm");

    expect(h.tasks.get(taskId)?.delivery?.captainAction?.state).toBe("confirmed");
    await tick();
  });

  it("hands a Secrets use card's Allow once to the same Secrets decision a click reaches", async () => {
    const h = setup(fakeCrewmate());
    const decide = vi.fn(async () => {});
    h.supervisor.hostOps.setSecretsDecision(decide);
    const offer = `allow-once:${randomUUID()}`;
    const cardId = "card-secrets-use-confirmation";
    h.supervisor.cards.hostCards.raiseHostCard({
      id: cardId,
      title: "Allow this use of your secrets?",
      body: "<p>Give the staging key to the checked deployment recipient once?</p>",
      meta: FIRSTMATE_CARD_META,
      actions: [
        {
          id: "allow",
          label: "Allow once",
          effect: { kind: "host", op: "secrets-decision", arg: offer },
        },
      ],
    });

    pressByVoice(h.supervisor, cardId, "allow");

    expect(decide).toHaveBeenCalledExactlyOnceWith(offer, undefined);
  });

  it("turns off fseventsd's automatic restart from its host card, which a body's script cannot press", async () => {
    const h = setup(fakeCrewmate());
    const check = vi.fn();
    const start = vi.fn();
    h.supervisor.hostOps.setFseventsdOff({ check, start });
    const cardId = "card-fseventsd-auto-off";
    h.supervisor.cards.hostCards.raiseHostCard({
      id: cardId,
      title: "Turn off fseventsd's automatic restart?",
      body: "<p>Infinitary restarts fseventsd by itself when it uses too much processor time.</p>",
      meta: FIRSTMATE_CARD_META,
      actions: [
        {
          id: "off",
          label: "Turn it off",
          effect: { kind: "host", op: FSEVENTSD_AUTO_OFF_OP, arg: cardId },
        },
      ],
    });

    expect(() => h.supervisor.cardActions.act(cardId, "off", "frame")).toThrow(
      CardChoiceUnavailableError,
    );
    expect(check).not.toHaveBeenCalled();

    pressByVoice(h.supervisor, cardId, "off");

    expect(check).toHaveBeenCalledExactlyOnceWith(cardId);
    expect(start).toHaveBeenCalledExactlyOnceWith(cardId);
  });

  it("runs an integration approval card's Only this time", async () => {
    const h = await integrationCard();

    expect(pressByVoice(h.supervisor, h.cardId, "once")).toEqual({});
    await tick();
    await tick();

    expect(h.ran()).toEqual(["pr-a once"]);
  });
});

describe("a call's voice pressing for the captain: a request card's browser hand-off", () => {
  let hostNow = 0;
  beforeEach(() => {
    vi.useRealTimers();
    hostNow = Date.now();
  });
  const settle = () => new Promise<void>((resolve) => setImmediate(resolve));
  const OPEN: TaskBrowserFact = {
    state: "open",
    site: "aurora.example",
    url: "http://aurora.example/signin",
    title: "Sign in",
    session: "run-1",
    generation: 2,
  };
  const HANDOFF = {
    site: "aurora.example",
    reason: "Aurora needs your account to hold the fare",
    after: "fill in the passenger details",
  };

  it("opens the browser beside the card and leaves the card up (cardActions.browser.test.ts)", async () => {
    const crewmate = fakeCrewmate();
    const held = { current: false };
    const browsers = {
      forTask: () => ({
        navigate: vi.fn(async () => ({ text: "opened" })),
        inspect: vi.fn(async () => ({ text: "read" })),
        act: vi.fn(async () => ({ text: "used" })),
        capture: vi.fn(async () => ({ text: "photographed" })),
        close: vi.fn(async () => ({ text: "stopped" })),
        pages: vi.fn(async () => ({ text: "one page" })),
      }),
      fact: () => OPEN,
      withCaptain: () => held.current,
      requestHelp: vi.fn(async () => {
        held.current = true;
        return { ok: true as const, handle: { session: "run-1", generation: 2 } };
      }),
      takeControl: vi.fn(
        async (): Promise<{ ok: true } | { ok: false; text: string }> => ({ ok: true }),
      ),
      savedSignInFor: vi.fn(() => undefined),
      markSavedSignInFailed: vi.fn(() => false),
      grantSavedSignIn: vi.fn(
        async (): Promise<{ ok: true } | { ok: false; text: string }> => ({ ok: true }),
      ),
    };
    const h = setup(crewmate, { now: () => hostNow, browsers });
    const { taskId } = await h.supervisor.intake.commission({
      title: "Help me book a flight to Lisbon",
      intent: intentOf("help me book a flight to Lisbon"),
    });
    await settle();
    const emitCard = bindTool(EMIT_CARD_TOOL, h.specs.at(-1) as CrewmateSpec);
    await emitCard.run({
      title: "Sign in to aurora.example to continue the booking",
      body: "<p>Aurora needs your account to hold the fare, so I paused the browser on its sign-in page.</p>",
      browser_handoff: HANDOFF,
      actions: [
        { id: "leave", label: "Leave waiting" },
        {
          id: "sign-in",
          label: BROWSER_SIGN_IN_STEP,
          default: true,
          effect: { kind: "open" as const, target: "browser" as const },
        },
      ],
    });
    crewmate.emit({ type: "turn_end", taskId });
    crewmate.finishPrompt();
    await settle();
    const card = h.cardStore.listOpen().find((entry) => entry.taskId === taskId) as Card;

    expect(pressByVoice(h.supervisor, card.id, "sign-in")).toEqual({
      effect: {
        kind: "open",
        target: "browser",
        browser: { taskId, session: "run-1", generation: 2, cardId: card.id, docked: true },
      },
    });
    expect(browsers.takeControl).toHaveBeenCalledWith(taskId, { session: "run-1", generation: 2 });
    await settle();
    expect(h.supervisor.cards.snapshot().map((shown) => shown.id)).toContain(card.id);
    expect(crewmate.steer).not.toHaveBeenCalled();
  });
});

describe("a call's voice pressing for the captain: the buttons held for the click", () => {
  it("refuses an integration approval card's Always allow and runs nothing", async () => {
    const h = await integrationCard();

    expect(() => pressByVoice(h.supervisor, h.cardId, "always")).toThrow(CLICK_ONLY);
    await tick();

    expect(h.send).not.toHaveBeenCalled();
    expect(h.supervisor.cards.shown(h.cardId)).toBeDefined();
    expect(h.cardStore.resolutionOf(h.cardId)).toBeUndefined();
  });

  it("refuses Yes, and make it standing on a crewmate's kept write and sends nothing", async () => {
    const sendWriteAsk = vi.fn(async () => sentWrite(REPLY));
    const h = await askedStanding(sendWriteAsk);
    expect(h.card.actions.some((action) => action.id === STANDING_YES_ACTION_ID)).toBe(true);

    expect(() => pressByVoice(h.supervisor, h.card.id, STANDING_YES_ACTION_ID)).toThrow(CLICK_ONLY);
    await tick();

    expect(sendWriteAsk).not.toHaveBeenCalled();
    expect(h.supervisor.cards.shown(h.card.id)).toBeDefined();
  });

  it("refuses a merge past the branch rules, naming a merge review that skips them", async () => {
    const h = setup(fakeCrewmate());
    seedTask(h.tasks, { id: "skipping", title: "Ship past the rules", status: "idle" });
    seedDelivery(h.tasks, "skipping", {
      mergeReviews: [
        { id: "review-skips", skips: { rules: ["Require a review"] } },
      ] as unknown as TaskDelivery["mergeReviews"],
    });
    const id = h.supervisor.addFirstmateCard({
      taskId: "skipping",
      requiredActions: [],
      title: "Merge past the branch rules",
      body: "<p>The merge skips the project's review rule.</p>",
      actions: [
        {
          id: "merge",
          label: "Merge past the rules",
          default: true,
          effect: { kind: "merge", review: "review-skips", after: "close" },
        },
        { id: "not-now", label: "Not now" },
      ],
    });
    const approvals = vi.spyOn(h.supervisor.settling.approvals, "authorizeMerge");

    expect(() => pressByVoice(h.supervisor, id, "merge")).toThrow(CLICK_ONLY);

    expect(approvals).not.toHaveBeenCalled();
    expect(h.tasks.get("skipping")?.delivery?.mergeAuthorization).toBeUndefined();
    expect(h.supervisor.cards.shown(id)).toBeDefined();
  });

  it("refuses a button that opens Settings, which a voice has no window to open in", async () => {
    const h = setup(fakeCrewmate());
    const id = h.supervisor.addFirstmateCard({
      title: "Choose",
      body: "<p>Choose one.</p>",
      actions: [
        {
          id: "go",
          label: "Open Settings",
          default: true,
          effect: { kind: "open", target: "settings" },
        },
        { id: "no", label: "Not now" },
      ],
    });
    await tick();

    expect(() => pressByVoice(h.supervisor, id, "go")).toThrow(CLICK_ONLY);

    expect(h.supervisor.cards.shown(id)).toBeDefined();
    expect(h.cardStore.resolutionOf(id)).toBeUndefined();
  });

  it.each([
    ["Always allow", "allow-always", "which keeps a rule until removed in Settings"],
    ["one Allow on a hand-over", "allow-give", "which gives a connection its key at every start"],
  ])("refuses a Secrets use card's %s (%s), %s", async (label, answer) => {
    const h = setup(fakeCrewmate());
    const decide = vi.fn(async () => {});
    h.supervisor.hostOps.setSecretsDecision(decide);
    const cardId = "card-secrets-use-lasting";
    h.supervisor.cards.hostCards.raiseHostCard({
      id: cardId,
      title: "Allow this use of your secrets?",
      body: "<p>Give the staging key to the checked deployment recipient?</p>",
      meta: FIRSTMATE_CARD_META,
      actions: [
        {
          id: "deny",
          label: "Not now",
          effect: { kind: "host", op: "secrets-decision", arg: `deny:${randomUUID()}` },
        },
        {
          id: "lasting",
          label,
          effect: { kind: "host", op: "secrets-decision", arg: `${answer}:${randomUUID()}` },
        },
      ],
    });

    expect(() => pressByVoice(h.supervisor, cardId, "lasting")).toThrow(CLICK_ONLY);
    await tick();

    expect(decide).not.toHaveBeenCalled();
    expect(h.supervisor.cards.shown(cardId)).toBeDefined();
  });

  it("refuses a press with a row's From now on ticked, which keeps the pick as a standing answer", async () => {
    const h = await integrationCard();
    const ticked = {
      answers: [{ name: buildRowAlwaysFieldOf("pr-a"), values: ["always"], changed: true }],
    };

    expect(() =>
      asTheVoice(() =>
        h.supervisor.cardActions.act(
          h.cardId,
          "once",
          "voice",
          ticked,
          voiceSubmission(h.supervisor.cards.shown(h.cardId)),
        ),
      ),
    ).toThrow(CLICK_ONLY);
    await tick();

    expect(h.send).not.toHaveBeenCalled();
    expect(h.supervisor.cards.shown(h.cardId)).toBeDefined();
  });

  it("refuses Run in Terminal on a step only the captain can do", async () => {
    const { h, taskId, card } = withRequiredAction(true);
    const run = card.actions.find((action) => action.id === REQUIRED_ACTION_TERMINAL);
    expect(run?.effect).toMatchObject({ kind: "host", op: TERMINAL_STEP_OP });

    expect(() => pressByVoice(h.supervisor, card.id, REQUIRED_ACTION_TERMINAL)).toThrow(CLICK_ONLY);

    expect(h.tasks.get(taskId)?.delivery?.captainAction?.state).toBe("ready");
    expect(h.supervisor.cards.shown(card.id)).toBeDefined();
    await tick();
  });
});
