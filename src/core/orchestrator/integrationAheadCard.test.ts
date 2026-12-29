/**
 * The card for rows a crewmate asked ahead (INF-7339 piece 3; the captain's
 * pick "Answer in the footer"; docs/integrations.md, "Asking ahead"): drawn
 * from asks the real integrations service kept, then clicked through the
 * crew harness's card actions.
 */
import {
  AHEAD_CARD_WORDS,
  allowFieldOf,
  INTEGRATION_APPROVAL_WORDS,
  type IntegrationApprovalChoice,
  NOT_ALLOWED_WHY,
} from "@shared/integrations";
import {
  APPROVAL_ROW_LIMIT,
  type IntegrationAllowance,
  type IntegrationAsk,
} from "@shared/writeAsk";
import { describe, expect, it, vi } from "vitest";
import { askingAhead } from "../../../tests/helpers/askAheadService";
import {
  endTurn,
  fakeCrewmate,
  fakeCrewTimersEachTest,
  intentOf,
  setup,
  tick,
} from "../../../tests/helpers/crewHarness";
import type { IntegrationAskTaken } from "../integrations";
import type { WriteAskSent } from "./githubGateway";
import { integrationAheadCard } from "./integrationAheadCard";

fakeCrewTimersEachTest();

const TASK = { id: "task-1", title: "Let approved outside pull requests join the merge batch" };

/** The rows asked ahead, as the service kept them, oldest first. */
async function keptAhead(rows: [method: string, path: string][]) {
  const f = askingAhead();
  const answer = await f.ahead(rows.map(([method, path]) => f.row(method, path)));
  return { answer, asks: [...f.kept.values()] };
}

const rowsOn = (body: string) =>
  [...body.matchAll(/<span class="inf-ask-name inf-ask-call">(.*?)<\/span><label/g)].map((match) =>
    (match[1] ?? "").replace(/<[^>]+>/g, ""),
  );

describe("the card for rows asked ahead (INF-7339 piece 3)", () => {
  // The plan's "Done when": INF-7289's recorded sequence, asked ahead, is one
  // card with five rows. It made a scratch project, forked it, added a file
  // and a branch to the fork, then deleted both projects.
  it("draws INF-7289's six calls as one card with five ticked rows, the removals marked", async () => {
    const { answer, asks } = await keptAhead([
      ["POST", "/user/repos"],
      ["POST", "/repos/octo/scratch-batch-proof/forks"],
      ["PUT", "/repos/octo-labs/scratch-batch-proof/contents/total.txt"],
      ["POST", "/repos/octo-labs/scratch-batch-proof/git/refs"],
      ["DELETE", "/repos/octo/scratch-batch-proof"],
      ["DELETE", "/repos/octo-labs/scratch-batch-proof"],
    ]);
    expect(((answer.data?.rows ?? []) as { state: string }[]).map((row) => row.state)).toEqual([
      "asking",
      "asking",
      "asking",
      "same",
      "asking",
      "asking",
    ]);
    const card = integrationAheadCard(asks, TASK);
    expect(card.title).toBe(AHEAD_CARD_WORDS.title("GitHub"));
    expect(card.title).toBe("Allow this task to use GitHub?");
    expect(rowsOn(card.body ?? "")).toEqual([
      "The same kind of request to /user/repos",
      "Any add or change in octo/scratch-batch-proof",
      "Any add or change in octo-labs/scratch-batch-proof",
      "Delete the project octo/scratch-batch-proof",
      "Delete the project octo-labs/scratch-batch-proof",
    ]);
    expect(card.body?.match(/class="inf-ask inf-ask-removes"/g)).toHaveLength(2);
    expect(card.body?.match(/<input type="checkbox"[^>]* checked>/g)).toHaveLength(5);
    // One shared reason is said once, above the lines.
    expect(card.body?.split(asks[0]?.reason ?? "-")).toHaveLength(2);
    expect(card.body).toContain(
      "Your yes covers the ticked lines for this task and any task that takes over its work. Anything else still asks.",
    );
    expect(card.actions.map((action) => [action.label, action.default === true])).toEqual([
      [INTEGRATION_APPROVAL_WORDS.deny, false],
      [INTEGRATION_APPROVAL_WORDS.task, true],
    ]);
  });

  it("gives each row its own reason when the rows differ", async () => {
    const { asks } = await keptAhead([
      ["POST", "/repos/octo/meterlab/issues"],
      ["POST", "/repos/octo/meterbox/issues"],
    ]);
    const second = { ...(asks[1] as IntegrationAsk), reason: "File the box's readings too." };
    const body = integrationAheadCard([asks[0] as IntegrationAsk, second], TASK).body ?? "";
    expect(body).not.toContain(`<dt>${"Crewmate’s reason"}</dt>`);
    expect(body).toContain(`<p class="inf-ask-why">File the box's readings too.</p>`);
  });
});

describe("rows asked ahead on the task's cards (INF-7339 piece 3)", () => {
  /** The service's click on a row asked ahead: a task yes kept, nothing run. */
  function keepsYes() {
    return vi.fn(
      async (
        _taskId: string,
        taken: IntegrationAskTaken,
        choice: IntegrationApprovalChoice,
      ): Promise<WriteAskSent> => {
        if (!("ask" in taken) || taken.ask.kind !== "integration" || choice !== "task")
          return { ok: false, call: "", place: "", outcome: { kind: "refused", why: "taken" } };
        const ask = taken.ask;
        return {
          ok: true,
          ask,
          call: ask.action,
          place: ask.place,
          outcome: { kind: "allowed" },
          allowance: {
            connection: ask.connection ?? "",
            action: ask.action,
            signature: ask.ahead?.signature ?? "",
            scope: ask.scope?.key ?? "",
            words: ask.scope?.words ?? "",
            mark: "",
            at: 2,
            card: `integration-ask-${ask.id}`,
          } satisfies IntegrationAllowance,
        };
      },
    );
  }

  // docs/integrations.md, "Asking ahead": a later request's rows are tagged as joined, the first request's never.
  it("tags every row of a later request as joined, and none of the request that raised the card", async () => {
    const h = setup(fakeCrewmate(), { sendTakenIntegrationAsk: keepsYes() });
    const { taskId } = await h.supervisor.intake.commission({
      title: TASK.title,
      intent: intentOf("run the live merge check"),
    });
    await tick();
    const { asks } = await keptAhead([
      ["POST", "/repos/octo/meterlab/issues"],
      ["PUT", "/repos/octo/meterbox/contents/total.txt"],
      ["DELETE", "/repos/octo/meterbox"],
    ]);
    const [first, ...later] = asks as IntegrationAsk[];
    const laterRequest = (first?.ahead?.request ?? 0) + 60_000;
    const rows = [
      first as IntegrationAsk,
      ...later.map((ask) => ({
        ...ask,
        ahead: { signature: ask.ahead?.signature ?? "", request: laterRequest },
      })),
    ];
    for (const ask of rows) {
      h.tasks.delivery.keepWriteAsk(taskId, ask);
      h.supervisor.integrationAsks.askIntegration(taskId, ask);
    }
    const body = h.supervisor.cards.get(`integration-ask-${first?.id}`)?.body ?? "";
    const tagged = [...body.matchAll(/data-inf-ask-row="([^"]+)"[\s\S]*?(?=data-inf-ask-row=|$)/g)]
      .filter((match) => match[0].includes("inf-ask-joined"))
      .map((match) => match[1]);
    expect(tagged).toEqual(later.map((ask) => ask.id));
  });

  // INF-7712's plan, part 5: rows past a card's limit wait in a fold that
  // counts them and come up on the next card after the answer. INF-18817's
  // plan sets that limit at 250 for every asker.
  it("folds the rows of a later request that cross the limit, keeps calls apart, and brings the rest up after one click", async () => {
    const send = keepsYes();
    const h = setup(fakeCrewmate(), { sendTakenIntegrationAsk: send });
    const { taskId } = await h.supervisor.intake.commission({
      title: TASK.title,
      intent: intentOf("run the live merge check"),
    });
    await tick();
    const f = askingAhead();
    const project = (name: string) => `/repos/octo/meter-${name}/issues`;
    await f.ahead(["a", "b", "c", "d", "e", "f"].map((name) => f.row("POST", project(name))));
    const first = [...f.kept.values()];
    await vi.advanceTimersByTimeAsync(60_000);
    await f.ahead(["g", "h", "i", "j"].map((name) => f.row("POST", project(name))));
    const second = [...f.kept.values()].filter((ask) => !first.includes(ask));
    const inArrival = (asks: IntegrationAsk[]) => [...asks].sort((x, y) => x.at - y.at);
    const rows = inArrival([...first, ...second]);
    const cardId = `integration-ask-${rows[0]?.id}`;
    // Earlier rows of the card, kept naming it already: all but eight of its places.
    const earlier = Array.from({ length: APPROVAL_ROW_LIMIT - 8 }, (_, n) => `ia-earlier-${n}`);
    for (const id of earlier)
      h.tasks.delivery.keepWriteAsk(taskId, {
        ...(rows[0] as IntegrationAsk),
        id,
        card: cardId,
      });
    for (const ask of rows) {
      h.tasks.delivery.keepWriteAsk(taskId, ask);
      h.supervisor.integrationAsks.askIntegration(taskId, ask);
    }
    const call: IntegrationAsk = {
      ...(rows[0] as IntegrationAsk),
      id: "ia-call",
      ahead: undefined,
      signature: rows[0]?.ahead?.signature,
      input: JSON.stringify({ method: "POST", path: "/repos/octo/other/issues", body: "{}" }),
      scope: { key: "changes /repos/octo/other", words: "adds and changes in octo/other" },
      at: Date.now() + 1,
    };
    h.tasks.delivery.keepWriteAsk(taskId, call);
    expect(h.supervisor.integrationAsks.askIntegration(taskId, call)).toBe(false);

    const card = h.supervisor.cards.get(cardId);
    const onCard = rows.slice(0, 8);
    const waiting = rows.slice(8);
    expect(rowsOn(card?.body ?? "")).toHaveLength(250);
    for (const ask of onCard) expect(card?.body).toContain(`data-inf-ask-row="${ask.id}"`);
    for (const ask of waiting) expect(card?.body).not.toContain(`data-inf-ask-row="${ask.id}"`);
    expect(card?.body).toContain('data-inf-asks-more="2"');
    expect(card?.body).not.toContain("octo/other");
    expect(h.supervisor.cards.get("integration-ask-ia-call")?.body).not.toContain("meter-");

    expect(
      h.supervisor.cardActions.act(
        cardId,
        "task",
        "chrome",
        {
          answers: onCard.map((ask, index) => ({
            name: allowFieldOf(ask.id),
            values: index === 7 ? [] : ["allow"],
            changed: index === 7,
          })),
        },
        { id: "gesture-0001", lifecycleId: card?.lifecycleId, offerId: card?.offerId },
      ),
    ).toEqual({});
    await tick();
    await tick();

    expect(
      send.mock.calls.map(([, taken, choice]) => `${"ask" in taken && taken.ask.id} ${choice}`),
    ).toEqual([...earlier, ...onCard.slice(0, 7).map((ask) => ask.id)].map((id) => `${id} task`));
    const saved = h.tasks.get(taskId)?.delivery?.writeAsks ?? [];
    expect(saved.find((ask) => ask.id === onCard[7]?.id)?.outcome).toEqual({
      kind: "refused",
      why: NOT_ALLOWED_WHY,
      declined: true,
    });
    const next = h.supervisor.cards.get(`integration-ask-${waiting[0]?.id}`);
    expect(rowsOn(next?.body ?? "")).toHaveLength(2);
    for (const ask of waiting) {
      expect(next?.body).toContain(`data-inf-ask-row="${ask.id}"`);
      expect(saved.find((kept) => kept.id === ask.id)?.outcome).toBeUndefined();
    }
    expect(next?.body).not.toContain("data-inf-asks-more");
    expect(h.supervisor.cards.get("integration-ask-ia-call")).toBeDefined();
  });

  it("shares one card per connection with later rows but never with a call, and one click keeps the ticked rows' yeses", async () => {
    const send = keepsYes();
    const crewmate = fakeCrewmate();
    const h = setup(crewmate, { sendTakenIntegrationAsk: send });
    const { taskId } = await h.supervisor.intake.commission({
      title: TASK.title,
      intent: intentOf("run the live merge check"),
    });
    await tick();
    const { asks } = await keptAhead([
      ["POST", "/repos/octo/meterlab/issues"],
      ["PUT", "/repos/octo/meterbox/contents/total.txt"],
      ["DELETE", "/repos/octo/meterbox"],
    ]);
    const joined = asks.map((ask) => {
      h.tasks.delivery.keepWriteAsk(taskId, ask);
      return h.supervisor.integrationAsks.askIntegration(taskId, ask);
    });
    expect(joined).toEqual([false, true, true]);
    // An ordinary call to the same connection, in a project no row names, raises a card of its own.
    const call: IntegrationAsk = {
      ...(asks[0] as IntegrationAsk),
      id: "ia-call",
      ahead: undefined,
      signature: asks[0]?.ahead?.signature,
      input: JSON.stringify({ method: "POST", path: "/repos/octo/other/issues", body: "{}" }),
      scope: { key: "changes /repos/octo/other", words: "adds and changes in octo/other" },
      at: Date.now() + 1,
    };
    h.tasks.delivery.keepWriteAsk(taskId, call);
    expect(h.supervisor.integrationAsks.askIntegration(taskId, call)).toBe(false);
    await endTurn(crewmate, taskId, "The job's calls wait on the captain's card.");
    const cardId = `integration-ask-${asks[0]?.id}`;
    const card = h.supervisor.cards.get(cardId);
    expect(card?.title).toBe("Allow this task to use GitHub?");
    expect(rowsOn(card?.body ?? "")).toHaveLength(3);
    // The three rows came in one request, so none joined while the card waited.
    expect(card?.body).not.toContain("inf-ask-joined");
    expect(h.supervisor.cards.get("integration-ask-ia-call")?.title).not.toBe(card?.title);
    const prompts = crewmate.promptCalls.length;

    expect(
      h.supervisor.cardActions.act(
        cardId,
        "task",
        "chrome",
        {
          answers: (asks as IntegrationAsk[]).map((ask, index) => ({
            name: allowFieldOf(ask.id),
            values: index === 2 ? [] : ["allow"],
            changed: index === 2,
          })),
        },
        { id: "gesture-0001", lifecycleId: card?.lifecycleId, offerId: card?.offerId },
      ),
    ).toEqual({});
    await tick();
    await tick();

    expect(
      send.mock.calls.map(([, taken, choice]) => `${"ask" in taken && taken.ask.id} ${choice}`),
    ).toEqual([`${asks[0]?.id} task`, `${asks[1]?.id} task`]);
    const third = h.tasks.get(taskId)?.delivery?.writeAsks?.find((ask) => ask.id === asks[2]?.id);
    expect(third?.outcome).toEqual({ kind: "refused", why: NOT_ALLOWED_WHY, declined: true });
    const heard = crewmate.promptCalls.slice(prompts);
    expect(heard).toHaveLength(1);
    expect(heard[0]).toContain(
      `ask ${asks[0]?.id} (write) on GitHub, asked ahead: the captain chose ${INTEGRATION_APPROVAL_WORDS.task} for adds and changes in octo/meterlab. Nothing ran.`,
    );
    expect(heard[0]).toContain(`ask ${asks[2]?.id}`);
    expect(heard[0]).toContain(NOT_ALLOWED_WHY);
    expect(h.supervisor.cards.get(cardId)).toBeUndefined();
    expect(h.supervisor.cards.get("integration-ask-ia-call")).toBeDefined();
  });
});
