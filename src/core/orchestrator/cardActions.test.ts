/**
 * A click on a card as `CardActions` takes it (docs/cards.md; FI3-1571
 * piece 4 for a crewmate's kept write): the choices it refuses before any
 * bookkeeping, a settle or merge button that names no task, and a
 * crewmate's kept write sent once on the captain's click, with the
 * crewmate hearing what came of it. These cases pin the behaviour no other
 * test reaches. Each case clicks a card through the card actions' public
 * door and reads its answer, the record and what the crewmate heard.
 */

import { cardAnswerer, type HostEffect, withAnythingElse } from "@shared/cards";
import * as m from "@shared/i18n/messages.generated";
import {
  allowFieldOf,
  INTEGRATION_APPROVAL_WORDS,
  type IntegrationApprovalChoice,
  integrationApprovalsTitle,
  NOT_ALLOWED_WHY,
} from "@shared/integrations";
import type { IntegrationAllowance, IntegrationAsk, WriteAsk } from "@shared/writeAsk";
import type { AxiError } from "axi-sdk-js";
import { describe, expect, it, vi } from "vitest";
import {
  endTurn,
  type FakeCrewmate,
  fakeCrewmate,
  fakeCrewTimersEachTest,
  intentOf,
  type SetupExtras,
  setup,
  tick,
} from "../../../tests/helpers/crewHarness";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { type CaptainConnection, captainAxi } from "../axi/captainCommands";
import { parseAxiArguments } from "../axi/cli";
import type { IntegrationAskTaken } from "../integrations";
import { KnowledgeService } from "../knowledge/knowledgeService";
import { CARRIED_OUT_ASKER_WORDS } from "../prompts/choiceCarried";
import { seedProject } from "../workspace/seedProject";
import { THREAD_APP_CARD_PREAMBLE } from "./captainWakes";
import { type CardActions, CardChoiceUnavailableError, forgeHostOfSignIn } from "./cardActions";
import { STANDING_YES_ACTION_ID } from "./cardYeses";
import type { CrewSupervisorOptions } from "./crewSupervisorOptions";
import { integrationApprovalCard } from "./integrationApprovalCard";
import { writeSentLine } from "./integrationAsks";

fakeCrewTimersEachTest();

type Harness = ReturnType<typeof setup>;
type WriteAskSent = Awaited<ReturnType<NonNullable<CrewSupervisorOptions["sendWriteAsk"]>>>;

const CALL = "POST /repos/meter-co/meter/issues";
const PLACE = "GitHub";

const ASK: WriteAsk = {
  id: "ask-1",
  kind: "github",
  host: "github.com",
  place: PLACE,
  via: "project",
  method: "POST",
  path: "/repos/meter-co/meter/issues",
  body: '{"title":"The meter skips presses"}',
  at: 1,
};

async function askedWrite(extras: SetupExtras = {}) {
  const crewmate: FakeCrewmate = fakeCrewmate();
  const h = setup(crewmate, extras);
  const { taskId } = await h.supervisor.intake.commission({
    title: "File the meter bug",
    intent: intentOf("file the meter bug upstream"),
  });
  await tick();
  h.tasks.delivery.keepWriteAsk(taskId, ASK);
  const emitted = await h.specs[0]?.onCard?.({
    title: "Send the bug report",
    body: "<p>I need your click to file the issue upstream.</p>",
    actions: [
      { id: "send", label: "Send it", effect: { kind: "request_write", ask: "ask-1" } },
      { id: "not-now", label: "Not now" },
    ],
  });
  // A card asked mid-turn goes up when its turn ends.
  await endTurn(crewmate, taskId, "The bug report is ready to file.");
  const card = h.supervisor.cards.snapshot().find((entry) => entry.taskId === taskId);
  if (!card) throw new Error(`the crewmate's card did not go up: ${JSON.stringify(emitted)}`);
  return { ...h, crewmate, taskId, cardId: card.id };
}

function sent(): WriteAskSent {
  return {
    ok: true,
    ask: { ...ASK, sentAt: 2 },
    call: CALL,
    place: PLACE,
    outcome: { kind: "answered", status: 201, requestId: null },
    answer: "201 Created",
  };
}

function taskless(
  h: Harness,
  id: string,
  effect: HostEffect | { kind: string; [k: string]: unknown },
) {
  h.supervisor.cards.hostCards.raiseHostCard({
    id,
    title: "A question the app asks",
    meta: "the app",
    body: "<p>Go ahead?</p>",
    actions: [{ id: "go", label: "Go", effect: effect as HostEffect }],
  });
  return id;
}

describe("a click on a card, as CardActions takes it", () => {
  it("sends a crewmate's kept write once on the captain's click, notes it, and tells the crewmate what came of it", async () => {
    const sendWriteAsk = vi.fn(async () => sent());
    const h = await askedWrite({ sendWriteAsk });
    const prompts = h.crewmate.promptCalls.length;

    expect(h.supervisor.cardActions.act(h.cardId, "send")).toEqual({});
    await tick();

    expect(sendWriteAsk).toHaveBeenCalledTimes(1);
    expect(sendWriteAsk).toHaveBeenCalledWith(h.taskId, "ask-1");
    expect(
      h.tasks
        .timeline(h.taskId)
        .filter((event) => event.kind === "note")
        .map((event) => event.text),
    ).toContain(writeSentLine(sent()));
    expect(h.crewmate.promptCalls).toHaveLength(prompts + 1);
    const heard = h.crewmate.promptCalls.at(-1) ?? "";
    expect(heard).toContain(CALL);
    expect(heard).toContain("201");
  });

  it("sends nothing when the app cannot send a kept write, and tells a closed task nothing", async () => {
    const none = await askedWrite();
    const prompts = none.crewmate.promptCalls.length;
    expect(none.supervisor.cardActions.act(none.cardId, "send")).toEqual({});
    await tick();
    expect(none.crewmate.promptCalls).toHaveLength(prompts);

    // The task closes while the send is under way: its note and its crewmate's turn never come.
    let answer: (value: WriteAskSent) => void = () => {};
    const sendWriteAsk = vi.fn(
      () =>
        new Promise<WriteAskSent>((resolve) => {
          answer = resolve;
        }),
    );
    const closing = await askedWrite({ sendWriteAsk });
    const before = closing.crewmate.promptCalls.length;
    closing.supervisor.cardActions.act(closing.cardId, "send");
    closing.tasks.close(closing.taskId, {
      status: "dropped",
      reason: "cancelled",
      actor: "captain",
    });
    answer(sent());
    await tick();
    expect(sendWriteAsk).toHaveBeenCalledTimes(1);
    expect(
      closing.tasks
        .timeline(closing.taskId)
        .filter((event) => event.kind === "note")
        .map((event) => event.text),
    ).not.toContain(writeSentLine(sent()));
    expect(closing.crewmate.promptCalls).toHaveLength(before);
  });

  it("refuses a choice the card never offered, a frame's oversized value and a frame's click on an effect", async () => {
    const sendWriteAsk = vi.fn(async () => sent());
    const h = await askedWrite({ sendWriteAsk });

    expect(() => h.supervisor.cardActions.act(h.cardId, "delete-repo")).toThrow(
      CardChoiceUnavailableError,
    );
    expect(() =>
      h.supervisor.cardActions.act(h.cardId, "not-now", "frame", { note: "x".repeat(5000) }),
    ).toThrow("Card settings must be JSON no larger than 4,096 bytes.");
    // cardActions.browser.test.ts owns the refusal's words.
    expect(() => h.supervisor.cardActions.act(h.cardId, "send", "frame")).toThrow(
      "available only from the card controls",
    );
    expect(sendWriteAsk).not.toHaveBeenCalled();
    expect(h.cards().some((card) => card.id === h.cardId)).toBe(true);
  });

  it("does nothing for a settle, merge or write button on a card that names no task", () => {
    const h = setup(fakeCrewmate());
    const settle = vi.spyOn(h.supervisor.settling.settle, "reportCardSettle");
    const merge = vi.spyOn(h.supervisor.settling.kept, "requestMerge");

    expect(
      h.supervisor.cardActions.act(
        taskless(h, "c-settle", { kind: "settle", mode: "discard" }),
        "go",
      ),
    ).toEqual({});
    expect(
      h.supervisor.cardActions.act(
        taskless(h, "c-merge", { kind: "merge", review: "r-1", after: "continue" }),
        "go",
      ),
    ).toEqual({});
    expect(
      h.supervisor.cardActions.act(
        taskless(h, "c-write", { kind: "request_write", ask: "ask-1" }),
        "go",
      ),
    ).toEqual({});
    expect(settle).not.toHaveBeenCalled();
    expect(merge).not.toHaveBeenCalled();
  });
});

// INF-2993, the captain's picks: Allow for this task covers one place of one
// action (adds and changes in one repository since INF-7339 piece 1), and
// "Every ask that arrives while the card waits" joins that card (piece 2), so
// one click answers them all.
describe("a crewmate's integration approval card (INF-2993)", () => {
  const SCOPE = {
    key: "changes /repos/octo/queue-proof-4ca5",
    words: "adds and changes in octo/queue-proof-4ca5",
  };
  const SIGNATURE = '["POST, PATCH, PUT or DELETE one path","changes"]';
  function integrationAsk(id: string, path: string, scope = SCOPE, at = 1): IntegrationAsk {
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
      signature: SIGNATURE,
      input: JSON.stringify({ method: "POST", path, body: "{}" }),
      scope,
      at,
    };
  }
  /** The service's run of a taken ask, as the integration answers it, with the allowance a task choice keeps. */
  function sendTaken() {
    return vi.fn(
      async (
        _taskId: string,
        taken: IntegrationAskTaken,
        choice: IntegrationApprovalChoice,
      ): Promise<WriteAskSent> => {
        if (!("ask" in taken) || taken.ask.kind !== "integration")
          return { ok: false, call: "", place: "", outcome: { kind: "refused", why: "taken" } };
        const ask = taken.ask;
        return {
          ok: true,
          ask,
          call: ask.action,
          place: ask.place,
          outcome: { kind: "ran" },
          answer: `{"opened":"${ask.id}"}`,
          ...(choice === "task" && ask.scope
            ? {
                allowance: {
                  connection: "c-github",
                  action: ask.action,
                  signature: SIGNATURE,
                  scope: ask.scope.key,
                  words: ask.scope.words,
                  mark: "",
                  at: 2,
                  card: `integration-ask-${ask.id}`,
                } satisfies IntegrationAllowance,
              }
            : {}),
        };
      },
    );
  }
  async function started(sendTakenIntegrationAsk: ReturnType<typeof sendTaken>) {
    const crewmate = fakeCrewmate();
    const h = setup(crewmate, { sendTakenIntegrationAsk });
    const { taskId } = await h.supervisor.intake.commission({
      title: "Open the proof pull request",
      intent: intentOf("open the proof pull request"),
    });
    await tick();
    return { h, crewmate, taskId };
  }
  const ran = (send: ReturnType<typeof sendTaken>) =>
    send.mock.calls.map(([, taken, choice]) => `${"ask" in taken ? taken.ask.id : "-"} ${choice}`);

  it("runs a waiting call kept on its own card before cards listed several, when an allowance covers it, and leaves any other waiting", async () => {
    const send = sendTaken();
    const { h, crewmate, taskId } = await started(send);
    const task = { id: taskId, title: "Open the proof pull request" };
    // Asks kept before cards listed several each have a card of their own.
    for (const ask of [
      integrationAsk("pulls", "/repos/octo/queue-proof-4ca5/pulls"),
      integrationAsk("statuses", "/repos/octo/queue-proof-4ca5/statuses/0be4f05"),
      integrationAsk("meter", "/repos/octo/meter/pulls", {
        key: "POST /repos/octo/meter",
        words: "POST requests to octo/meter",
      }),
    ]) {
      h.tasks.delivery.keepWriteAsk(taskId, ask);
      h.supervisor.cards.put(integrationApprovalCard(ask, task));
    }
    await endTurn(crewmate, taskId, "The proof pull request waits on the captain's click.");
    const prompts = crewmate.promptCalls.length;

    expect(
      h.supervisor.cardActions.act("integration-ask-pulls", "task", "chrome", undefined, {
        id: "gesture-0001",
        offerId: h.supervisor.cards.get("integration-ask-pulls")?.offerId,
      }),
    ).toEqual({});
    await tick();
    await tick();

    expect(ran(send)).toEqual(["pulls task", "statuses once"]);
    const up = h.supervisor.cards
      .snapshot()
      .filter((card) => card.taskId === taskId)
      .map((card) => card.id);
    expect(up).toContain("integration-ask-meter");
    expect(up).not.toContain("integration-ask-statuses");
    expect(
      h.tasks
        .timeline(taskId)
        .filter((event) => event.kind === "note")
        .map((event) => event.text),
    ).toContain(
      "The captain allowed write on GitHub for the rest of this task, for adds and changes in octo/queue-proof-4ca5.",
    );
    // One click, one message naming both outcomes.
    const heard = crewmate.promptCalls.slice(prompts);
    expect(heard).toHaveLength(1);
    expect(heard[0]).toContain(
      `${INTEGRATION_APPROVAL_WORDS.task}: your later calls of write on GitHub for adds and changes in octo/queue-proof-4ca5 run at once`,
    );
    expect(heard[0]).toContain('{"opened":"statuses"}');
  });

  // The review of INF-14373 (finding sweep-runs-once-ask), from the plan's
  // R9: under Ask first no outside change or send goes without the
  // captain's click on it, so an allowance given on another card leaves a
  // call kept under Ask first waiting on its own card.
  it("leaves a waiting call kept under Ask first on its own card when an allowance on another card covers it", async () => {
    const send = sendTaken();
    const { h, crewmate, taskId } = await started(send);
    const task = { id: taskId, title: "Open the proof pull request" };
    const kept = {
      ...integrationAsk("statuses", "/repos/octo/queue-proof-4ca5/statuses/0be4f05"),
      once: true as const,
    };
    for (const ask of [integrationAsk("pulls", "/repos/octo/queue-proof-4ca5/pulls"), kept]) {
      h.tasks.delivery.keepWriteAsk(taskId, ask);
      h.supervisor.cards.put(integrationApprovalCard(ask, task));
    }
    await endTurn(crewmate, taskId, "The proof pull request waits on the captain's click.");

    h.supervisor.cardActions.act("integration-ask-pulls", "task", "chrome", undefined, {
      id: "gesture-0001",
      offerId: h.supervisor.cards.get("integration-ask-pulls")?.offerId,
    });
    await tick();
    await tick();

    expect(ran(send)).toEqual(["pulls task"]);
    expect(
      h.supervisor.cards.get("integration-ask-statuses")?.actions.map((action) => action.id),
    ).toEqual(["deny", "once"]);
  });

  it("folds the asks that arrive while the card waits into it, and a row the captain unticks is refused while the allowed ones run", async () => {
    const send = sendTaken();
    const { h, crewmate, taskId } = await started(send);
    const asks = [
      integrationAsk("pr-a", "/repos/octo/queue-proof-4ca5/pulls", SCOPE, 1),
      integrationAsk("pr-b", "/repos/octo/queue-proof-4ca5/pulls", SCOPE, 2),
      integrationAsk("pr-c", "/repos/octo/queue-proof-4ca5/pulls", SCOPE, 3),
    ];
    const joined = asks.map((ask) => {
      h.tasks.delivery.keepWriteAsk(taskId, ask);
      return h.supervisor.integrationAsks.askIntegration(taskId, ask);
    });
    expect(joined).toEqual([false, true, true]);
    // Another connection's ask raises its own card.
    const other = { ...integrationAsk("notes", "/x", SCOPE, 4), connection: "c-notes" };
    h.tasks.delivery.keepWriteAsk(taskId, other);
    expect(h.supervisor.integrationAsks.askIntegration(taskId, other)).toBe(false);
    await endTurn(crewmate, taskId, "The proof pull requests wait on the captain's click.");
    const cards = h.supervisor.cards.snapshot().filter((card) => card.taskId === taskId);
    expect(cards.map((card) => card.id).sort()).toEqual([
      "integration-ask-notes",
      "integration-ask-pr-a",
    ]);
    const folded = cards.find((card) => card.id === "integration-ask-pr-a");
    expect(folded?.title).toBe(integrationApprovalsTitle(3, "GitHub"));
    expect(folded?.actions.map((action) => action.label)).toEqual([
      INTEGRATION_APPROVAL_WORDS.deny,
      INTEGRATION_APPROVAL_WORDS.once,
      INTEGRATION_APPROVAL_WORDS.always,
      INTEGRATION_APPROVAL_WORDS.task,
    ]);
    for (const ask of asks) expect(folded?.body).toContain(`data-inf-ask-row="${ask.id}"`);
    // The last revision marks the row that joined in it.
    expect(folded?.body.split(m.secretsRowsJoined())).toHaveLength(2);
    const prompts = crewmate.promptCalls.length;

    expect(
      h.supervisor.cardActions.act(
        "integration-ask-pr-a",
        "once",
        "chrome",
        {
          answers: [
            { name: allowFieldOf("pr-a"), values: ["allow"], changed: false },
            { name: allowFieldOf("pr-b"), values: [], changed: true },
          ],
        },
        { id: "gesture-0001", lifecycleId: folded?.lifecycleId, offerId: folded?.offerId },
      ),
    ).toEqual({});
    await tick();
    await tick();

    expect(ran(send)).toEqual(["pr-a once", "pr-c once"]);
    const left = h.tasks.get(taskId)?.delivery?.writeAsks?.find((ask) => ask.id === "pr-b");
    expect(left?.sentAt).toBeDefined();
    expect(left?.outcome).toEqual({ kind: "refused", why: NOT_ALLOWED_WHY, declined: true });
    const heard = crewmate.promptCalls.slice(prompts);
    expect(heard).toHaveLength(1);
    const order = ["pr-a", "pr-b", "pr-c"].map((id) => heard[0]?.indexOf(`ask ${id}`) ?? -1);
    expect(
      order.every((at, index) => at >= 0 && (index === 0 || at > (order[index - 1] ?? 0))),
    ).toBe(true);
    expect(heard[0]).toContain(NOT_ALLOWED_WHY);
    expect(h.supervisor.cards.get("integration-ask-notes")).toBeDefined();
  });

  /**
   * `infinitary-axi` as the captain runs it, reaching this harness's card
   * actions the way the app's door does: a typed refusal is the press's
   * `refusal`, any other throw the request's refused words.
   */
  function theCommand(h: Harness) {
    const connection: CaptainConnection = {
      call: async (_command, _op, input) => {
        const { channel, args } = input as { channel: string; args: unknown[] };
        try {
          const value =
            channel === "inf:cards:list"
              ? h.supervisor.cards.ended.stack()
              : channel === "inf:tasks:board"
                ? { tasks: [], projects: [] }
                : channel === "inf:cards:act"
                  ? (() => {
                      try {
                        return h.supervisor.cardActions.act(
                          ...(args as Parameters<CardActions["act"]>),
                        );
                      } catch (error) {
                        if (error instanceof CardChoiceUnavailableError)
                          return { refusal: error.message };
                        throw error;
                      }
                    })()
                  : undefined;
          return { kind: "answer", answer: { data: { value } } };
        } catch (error) {
          return {
            kind: "answer",
            answer: { refused: "refused", text: (error as Error).message },
          };
        }
      },
    };
    const card = captainAxi("0.0.0", async () => connection).commands.card;
    if (!card) throw new Error("the command has no card noun");
    return (argv: string[]) =>
      card.run(parseAxiArguments(argv, card.flags), connection).then(
        (printed) => ({ printed, refused: undefined }),
        (error: AxiError) => ({ printed: undefined, refused: error }),
      );
  }

  // INF-7814: an empty answer for an Allow box was sent as one empty value,
  // which the click read as ticked, so the write the captain meant to leave
  // out ran.
  it("leaves a row unticked when the command answers its Allow box with nothing, and refuses any other value before a row is taken", async () => {
    const send = sendTaken();
    const { h, crewmate, taskId } = await started(send);
    for (const [id, at] of [
      ["pr-a", 1],
      ["pr-b", 2],
      ["pr-c", 3],
    ] as const) {
      const ask = integrationAsk(id, "/repos/octo/queue-proof-4ca5/pulls", SCOPE, at);
      h.tasks.delivery.keepWriteAsk(taskId, ask);
      h.supervisor.integrationAsks.askIntegration(taskId, ask);
    }
    await endTurn(crewmate, taskId, "The proof pull requests wait on the captain's click.");
    const card = h.supervisor.cards.get("integration-ask-pr-a");
    const version = `${card?.offerId ?? ""}/${card?.lifecycleId ?? ""}`;
    const command = theCommand(h);
    const act = (...answers: string[]) =>
      command([
        "act",
        "integration-ask-pr-a",
        "once",
        "--version",
        version,
        ...answers.flatMap((answer) => ["--answer", answer]),
      ]);

    // A value that is not the box's own, or an empty one beside a tick, is
    // refused by the command, which sends nothing.
    for (const answers of [
      [`${allowFieldOf("pr-b")}=no`],
      [`${allowFieldOf("pr-b")}=`, `${allowFieldOf("pr-b")}=allow`],
    ]) {
      const refused = (await act(...answers)).refused;
      expect(refused?.code).toBe("VALIDATION_ERROR");
      expect(refused?.message).toContain(allowFieldOf("pr-b"));
    }
    // The app refuses a click whose box reads neither ticked nor unticked,
    // whatever sent it, before any row is taken; the card stays up.
    expect(() =>
      h.supervisor.cardActions.act(
        "integration-ask-pr-a",
        "once",
        "chrome",
        { answers: [{ name: allowFieldOf("pr-b"), values: [""], changed: true }] },
        { id: "gesture-0001", offerId: card?.offerId, lifecycleId: card?.lifecycleId },
      ),
    ).toThrow(allowFieldOf("pr-b"));
    await tick();
    expect(ran(send)).toEqual([]);
    expect(h.supervisor.cards.get("integration-ask-pr-a")?.status).toBe("ready");
    expect(
      h.tasks.get(taskId)?.delivery?.writeAsks?.filter((ask) => ask.sentAt !== undefined),
    ).toEqual([]);

    const pressed = await act(`${allowFieldOf("pr-b")}=`);
    expect(pressed.refused).toBeUndefined();
    await tick();
    await tick();
    expect(ran(send)).toEqual(["pr-a once", "pr-c once"]);
    expect(
      h.tasks.get(taskId)?.delivery?.writeAsks?.find((ask) => ask.id === "pr-b")?.outcome,
    ).toEqual({ kind: "refused", why: NOT_ALLOWED_WHY, declined: true });
  });

  it("INF-3307 audit: a later Allow for the rest of this task never runs an ask whose card its crewmate withdrew", async () => {
    const send = sendTaken();
    const { h, crewmate, taskId } = await started(send);
    const withdrawn = integrationAsk("pr-a", "/repos/octo/queue-proof-4ca5/pulls", SCOPE, 1);
    h.tasks.delivery.keepWriteAsk(taskId, withdrawn);
    h.supervisor.integrationAsks.askIntegration(taskId, withdrawn);
    h.supervisor.closeCard(
      "integration-ask-pr-a",
      { kind: "crewmate", taskId },
      "The proof no longer needs that pull request.",
    );
    const later = integrationAsk("pr-b", "/repos/octo/queue-proof-4ca5/pulls", SCOPE, 2);
    h.tasks.delivery.keepWriteAsk(taskId, later);
    expect(h.supervisor.integrationAsks.askIntegration(taskId, later)).toBe(false);
    await endTurn(crewmate, taskId, "The proof pull request waits on the captain's click.");

    expect(
      h.supervisor.cardActions.act("integration-ask-pr-b", "task", "chrome", undefined, {
        id: "gesture-0001",
        offerId: h.supervisor.cards.get("integration-ask-pr-b")?.offerId,
      }),
    ).toEqual({});
    await tick();
    await tick();

    expect(ran(send)).toEqual(["pr-b task"]);
    const kept = h.tasks.get(taskId)?.delivery?.writeAsks?.find((ask) => ask.id === "pr-a");
    expect(kept?.outcome).toEqual({
      kind: "refused",
      why: "You withdrew the approval card this write waited on, so the app never sent it.",
    });
  });

  // INF-6265 piece 1: the captain could not talk with the crewmate on the
  // app's own card for its ask; now the card names that crewmate, its thread
  // reaches it, and words left in the field at Not now ride the outcome to it.
  it("names its crewmate, brings a reply in its thread to that crewmate, and brings the words left at Not now there too", async () => {
    const send = sendTaken();
    const { h, crewmate, taskId } = await started(send);
    const ask = integrationAsk("pr-a", "/repos/octo/queue-proof-4ca5/pulls", SCOPE, 1);
    h.tasks.delivery.keepWriteAsk(taskId, ask);
    h.supervisor.integrationAsks.askIntegration(taskId, ask);
    await endTurn(crewmate, taskId, "The proof pull request waits on the captain's click.");
    const shown = h.supervisor.cards.get("integration-ask-pr-a");
    expect(shown?.meta).toBe("Open the proof pull request");
    expect(shown && cardAnswerer(shown)).toBe("crewmate");

    h.supervisor.cardActions.replyToCard(
      "integration-ask-pr-a",
      "Why does the proof need a pull request?",
    );
    await tick();
    const heardAll = () =>
      [...crewmate.promptCalls, ...crewmate.steer.mock.calls.map(([text]) => text)].join("\n");
    const replied = heardAll();
    expect(replied).toContain(THREAD_APP_CARD_PREAMBLE);
    expect(replied).toContain("Why does the proof need a pull request?");
    await endTurn(crewmate, taskId, "Answered in the thread.");

    const firstmateBefore = h.ops.length;
    expect(
      h.supervisor.cardActions.act("integration-ask-pr-a", "deny", "chrome", {
        answers: withAnythingElse([], "Use the draft pull request you opened yesterday."),
      }),
    ).toEqual({});
    await tick();
    await tick();
    // Not now is kept with the click and sends nothing (docs/integrations.md).
    expect(ran(send)).toEqual([]);
    expect(h.tasks.get(taskId)?.delivery?.writeAsks?.[0]?.outcome).toEqual({
      kind: "refused",
      why: "The captain chose Not now. Nothing ran.",
      declined: true,
    });
    const heard = heardAll();
    expect(heard).toContain(CARRIED_OUT_ASKER_WORDS);
    expect(heard).toContain("Use the draft pull request you opened yesterday.");
    expect(h.ops.slice(firstmateBefore).join("\n")).not.toContain("the draft pull request");
  });

  // INF-4190: what pressed the button never changes what the press does, so
  // an input this home cannot read - a key label past its bound, or a kind a
  // later window adds - never refuses a consequential press on the current offer.
  it("takes an approval pressed on the current offer whatever input it names, readable or not", async () => {
    const send = sendTaken();
    const { h, crewmate, taskId } = await started(send);
    const ask = integrationAsk("pr-a", "/repos/octo/queue-proof-4ca5/pulls", SCOPE, 1);
    h.tasks.delivery.keepWriteAsk(taskId, ask);
    h.supervisor.integrationAsks.askIntegration(taskId, ask);
    await endTurn(crewmate, taskId, "The proof pull request waits on the captain's click.");
    const shown = h.supervisor.cards.get("integration-ask-pr-a");

    expect(
      h.supervisor.cardActions.act("integration-ask-pr-a", "once", "chrome", undefined, {
        id: "gesture-0003",
        lifecycleId: shown?.lifecycleId,
        offerId: shown?.offerId,
        // A Linux two-key binding's label, past the input's 32-character bound.
        input: {
          kind: "key",
          command: "cards.choice-1",
          keys: ["Ctrl+Alt+Shift+K Ctrl+Alt+Shift+S"],
        },
      }),
    ).toEqual({});
    await tick();
    await tick();
    expect(ran(send)).toEqual(["pr-a once"]);
  });

  it("refuses a click on an offer the card showed before an ask joined, and shows the current list", async () => {
    const send = sendTaken();
    const { h, crewmate, taskId } = await started(send);
    const first = integrationAsk("pr-a", "/repos/octo/queue-proof-4ca5/pulls", SCOPE, 1);
    h.tasks.delivery.keepWriteAsk(taskId, first);
    h.supervisor.integrationAsks.askIntegration(taskId, first);
    await endTurn(crewmate, taskId, "The proof pull request waits on the captain's click.");
    const shown = h.supervisor.cards.get("integration-ask-pr-a");
    const second = integrationAsk("pr-b", "/repos/octo/queue-proof-4ca5/pulls", SCOPE, 2);
    h.tasks.delivery.keepWriteAsk(taskId, second);
    h.supervisor.integrationAsks.askIntegration(taskId, second);
    const revised = h.supervisor.cards.get("integration-ask-pr-a");
    expect(revised?.offerId).not.toBe(shown?.offerId);

    expect(() =>
      h.supervisor.cardActions.act("integration-ask-pr-a", "once", "chrome", undefined, {
        id: "gesture-0002",
        lifecycleId: shown?.lifecycleId,
        offerId: shown?.offerId,
      }),
    ).toThrow(CardChoiceUnavailableError);
    await tick();
    expect(send).not.toHaveBeenCalled();
    expect(h.supervisor.cards.get("integration-ask-pr-a")?.title).toBe(
      integrationApprovalsTitle(2, "GitHub"),
    );
  });
});

describe('Yes, and make it standing on a crewmate\'s kept write (docs/forge.md, "A yes that still stands")', () => {
  // INF-7712's plan, part 3: a reply the captain approved before could have
  // been made standing, so the next ones would go with no card.
  const COVERS = "Post replies to reporters on this project's issues";
  const REPLY: WriteAsk = {
    ...ASK,
    own: true,
    id: "ask-reply",
    path: "/repos/meter-co/meter/issues/141/comments",
    body: '{"body":"Thanks for the report. The fix is in the next alpha."}',
  };

  async function askedStanding(
    sendWriteAsk: SetupExtras["sendWriteAsk"],
    knowledge?: SetupExtras["knowledge"],
  ) {
    const crewmate: FakeCrewmate = fakeCrewmate();
    const h = setup(crewmate, { sendWriteAsk, ...(knowledge ? { knowledge } : {}) });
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
    const emitted = await h.specs[0]?.onCard?.({
      title: "Post the reply on issue 141?",
      body: "<p>You approved the last reply to a reporter, so I offer to make this kind standing.</p>",
      actions: [
        { id: "", label: "", effect: { kind: "request_write", ask: REPLY.id } },
        { id: "not-now", label: "Not now" },
      ],
      standing: { covers: COVERS },
    });
    await endTurn(crewmate, taskId, "The reply waits on your click.");
    const card = h.supervisor.cards.snapshot().find((entry) => entry.taskId === taskId);
    if (!card) throw new Error(`the crewmate's card did not go up: ${JSON.stringify(emitted)}`);
    return { ...h, taskId, card };
  }

  it("adds the host's second send carrying the direction's words, and shows those words under the body", async () => {
    const h = await askedStanding(vi.fn(async () => sent()));
    const sends = h.card.actions.filter((action) => action.effect?.kind === "request_write");
    expect(sends).toHaveLength(2);
    expect(sends).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: "send",
          default: true,
          effect: { kind: "request_write", ask: REPLY.id },
        }),
        expect.objectContaining({
          id: STANDING_YES_ACTION_ID,
          label: "Yes, and make it standing",
          effect: { kind: "request_write", ask: REPLY.id, standing: COVERS },
        }),
      ]),
    );
    expect(h.card.body).toContain(`data-inf-call="standing"`);
    expect(h.card.body).toContain(COVERS);
  });

  it("sends the write once, then tells the first mate how it went and to keep the words as the project's direction, heard from the card", async () => {
    const sendWriteAsk = vi.fn(async () => sent());
    const h = await askedStanding(sendWriteAsk);
    const before = h.ops.length;

    expect(h.supervisor.cardActions.act(h.card.id, STANDING_YES_ACTION_ID)).toEqual({});
    await tick();

    expect(sendWriteAsk).toHaveBeenCalledTimes(1);
    expect(sendWriteAsk).toHaveBeenCalledWith(h.taskId, REPLY.id);
    const told = h.ops.slice(before);
    expect(told).toHaveLength(1);
    expect(told[0]).toContain("sent the task's write, which where the project lives answered 201");
    expect(told[0]).toContain(`"${COVERS}"`);
    expect(told[0]).toContain("infinitary-app-axi change direction, op add, scope meter");
    expect(told[0]).toContain(`from ${h.card.id}`);
    // The click is the captain's words on that card, so the first mate's
    // citation of it is heard there, for the card's own words and project.
    expect(
      h.supervisor.overrides.directionWords(h.card.id, undefined, undefined, {
        text: COVERS,
        scope: "meter",
      }),
    ).toEqual({
      ok: true,
      heard: { from: "card", card: h.card.id, title: "Post the reply on issue 141?" },
    });
    for (const saved of [
      { text: "Post anything on this project", scope: "meter" },
      { text: COVERS, scope: "another-project" },
      { text: COVERS },
    ])
      expect(h.supervisor.overrides.directionWords(h.card.id, undefined, undefined, saved).ok).toBe(
        false,
      );
  });

  it("hears a revision of the project's direction in the card's words, which keeps that direction's project", async () => {
    let knowledge: KnowledgeService | undefined;
    const h = await askedStanding(
      vi.fn(async () => sent()),
      (repos) => {
        knowledge = new KnowledgeService({
          projects: { get: (id) => repos.get(id), list: () => repos.list() },
        });
        return knowledge;
      },
    );
    if (!knowledge) throw new Error("No knowledge.");
    seedProject(h.db, {
      id: "other",
      name: "other",
      path: scratchDir("infinitary-other-"),
      origin: "https://github.com/meter-co/other.git",
      delivery: "direct-pr",
    });
    for (const [id, scope] of [
      ["post-replies", "meter"],
      ["other-replies", "other"],
    ] as const)
      knowledge.directions.change({
        op: "add",
        id,
        scope,
        text: "Post replies to reporters",
        reason: "The captain said so.",
        heard: { from: "turn" },
      });
    h.supervisor.cardActions.act(h.card.id, STANDING_YES_ACTION_ID);
    await tick();

    const revise = (id: string) =>
      h.supervisor.overrides.directionWords(h.card.id, h.taskId, id, { text: COVERS }).ok;
    expect(revise("d:post-replies")).toBe(true);
    expect(revise("d:other-replies")).toBe(false);
  });

  it("tells the first mate a refused send was not sent, and still asks it to keep the words", async () => {
    const h = await askedStanding(
      vi.fn(async () => ({
        ...sent(),
        ok: false,
        outcome: { kind: "refused" as const, why: "The sign-in can no longer write there." },
      })),
    );
    const before = h.ops.length;

    h.supervisor.cardActions.act(h.card.id, STANDING_YES_ACTION_ID);
    await tick();

    const told = h.ops.slice(before);
    expect(told).toHaveLength(1);
    expect(told[0]).toContain(
      "asked to send the task's write, which was not sent (The sign-in can no longer write there.)",
    );
    expect(told[0]).not.toContain("which where the project lives answered");
    expect(told[0]).toContain(`"${COVERS}"`);
  });

  it("drops standing words a crewmate's own send declares, so its click keeps no direction", async () => {
    const crewmate: FakeCrewmate = fakeCrewmate();
    const sendWriteAsk = vi.fn(async () => sent());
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
      body: "<p>The reply to the reporter is ready.</p>",
      actions: [
        { id: "", label: "", effect: { kind: "request_write", ask: REPLY.id, standing: COVERS } },
        { id: "not-now", label: "Not now" },
      ],
    });
    await endTurn(crewmate, taskId, "The reply waits on your click.");
    const card = h.supervisor.cards.snapshot().find((entry) => entry.taskId === taskId);
    expect(
      card?.actions.flatMap((action) =>
        action.effect?.kind === "request_write" ? [action.effect] : [],
      ),
    ).toEqual([{ kind: "request_write", ask: REPLY.id }]);
    const before = h.ops.length;

    h.supervisor.cardActions.act(card?.id ?? "", "send");
    await tick();

    expect(sendWriteAsk).toHaveBeenCalledTimes(1);
    expect(h.ops.slice(before).join("\n")).not.toContain(COVERS);
  });

  it("refuses a crewmate's own action that takes the host's standing yes's id", async () => {
    const crewmate: FakeCrewmate = fakeCrewmate();
    const h = setup(crewmate, { sendWriteAsk: vi.fn(async () => sent()) });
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
    const emit = () =>
      h.specs[0]?.onCard?.({
        title: "Post the reply on issue 141?",
        body: "<p>You approved the last reply to a reporter, so I offer to make this kind standing.</p>",
        actions: [
          { id: "", label: "", effect: { kind: "request_write", ask: REPLY.id } },
          { id: STANDING_YES_ACTION_ID, label: "Not now" },
        ],
        standing: { covers: COVERS },
      });
    expect(emit).toThrow(`${STANDING_YES_ACTION_ID} is the host's own button's id`);
  });

  it("refuses to offer a standing yes on a write that is not to the task's own repository, an integration's ask, or words the direction could not keep as shown", async () => {
    const crewmate: FakeCrewmate = fakeCrewmate();
    const h = setup(crewmate, { sendWriteAsk: vi.fn(async () => sent()) });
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
    // Another repository through the project's sign-in: the host reads it as not its own.
    const elsewhere: WriteAsk = {
      ...REPLY,
      id: "ask-elsewhere",
      own: undefined,
      path: "/repos/meter-co/other/issues/3/comments",
    };
    const integration: WriteAsk = {
      kind: "integration",
      id: "ask-integration",
      integration: "Linear",
      place: "Linear",
      action: "create_comment",
      input: '{"body":"Thanks"}',
      at: 1,
    } as unknown as WriteAsk;
    for (const ask of [REPLY, elsewhere, integration]) h.tasks.delivery.keepWriteAsk(taskId, ask);
    const offer = (ask: string, covers: string) => () =>
      h.specs[0]?.onCard?.({
        title: "Post the reply on issue 141?",
        body: "<p>You approved the last reply to a reporter, so I offer to make this kind standing.</p>",
        actions: [
          { id: "", label: "", effect: { kind: "request_write", ask } },
          { id: "not-now", label: "Not now" },
        ],
        standing: { covers },
      });
    expect(offer(elsewhere.id, COVERS)).toThrow(
      "standing rides only a write on your task's own repository",
    );
    expect(offer(integration.id, COVERS)).toThrow();
    expect(offer(REPLY.id, ` ${COVERS} `)).toThrow("covers must be the direction's exact words");
    expect(offer(REPLY.id, "x".repeat(4001))).toThrow("covers is at most 4000 characters");
  });

  it("sends the write with no word to the first mate on the plain send", async () => {
    const sendWriteAsk = vi.fn(async () => sent());
    const h = await askedStanding(sendWriteAsk);
    const before = h.ops.length;

    h.supervisor.cardActions.act(h.card.id, "send");
    await tick();

    expect(sendWriteAsk).toHaveBeenCalledTimes(1);
    expect(h.ops.slice(before).join("\n")).not.toContain(COVERS);
    // A one-time send is no standing yes: the first mate cannot cite it.
    expect(
      h.supervisor.overrides.directionWords(h.card.id, undefined, undefined, {
        text: COVERS,
        scope: "meter",
      }).ok,
    ).toBe(false);
  });

  // INF-9094 part 4: replying to an unknown card lists open cards.
  it("lists open cards when replyToCard names an unknown card", async () => {
    const h = await askedStanding(vi.fn(async () => sent()));
    expect(() => h.supervisor.cardActions.replyToCard("card-missing", "Hello")).toThrow(
      `Unknown card "card-missing". Open cards: "${h.card.id}".`,
    );
    h.supervisor.cards.close(h.card.id, { kind: "crewmate", taskId: h.taskId });
    expect(() => h.supervisor.cardActions.replyToCard("card-missing", "Hello")).toThrow(
      'Unknown card "card-missing". No cards are open.',
    );
  });

  // Issue #613 / INF-9680 finding 3: kind-name signIn values map to their
  // public forge host, while non-forge integration names are ignored.
  it("resolves forge host names and server-integration kind names for card sign-ins", () => {
    expect(forgeHostOfSignIn("github")).toBe("github.com");
    expect(forgeHostOfSignIn("github.com")).toBe("github.com");
    expect(forgeHostOfSignIn("gitlab")).toBe("gitlab.com");
    expect(forgeHostOfSignIn("bitbucket")).toBe("bitbucket.org");
    expect(forgeHostOfSignIn("gitlab:git.corp.example")).toBe("git.corp.example");
    expect(forgeHostOfSignIn("github-enterprise:ghe.corp.example")).toBe("ghe.corp.example");
    expect(forgeHostOfSignIn("ghe.corp.example")).toBe("ghe.corp.example");
    expect(forgeHostOfSignIn("github-enterprise")).toBeUndefined();
    expect(forgeHostOfSignIn("google")).toBeUndefined();
    expect(forgeHostOfSignIn("inbox")).toBeUndefined();
  });
});
