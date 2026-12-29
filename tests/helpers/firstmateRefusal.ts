import type { ReplyRefused } from "@shared/customReplyRules";
import { vi } from "vitest";
import { FIRSTMATE_FAILURE_CARD_ID } from "../../src/core/orchestrator/hostCards";
import {
  FIRSTMATE_RECIPIENT,
  InboxStore,
  STUCK_REFUSAL_LIMIT,
} from "../../src/core/storage/inboxStore";
import {
  type FakeSession,
  fakeSession,
  type HarnessDatabase,
  setup,
  tick,
} from "./firstmateHarness";

type Model = { provider: string; id: string };

export const SOL: Model = { provider: "openai-codex", id: "gpt-6.1-sol" };
export const TERRA: Model = { provider: "openai-codex", id: "gpt-6.1-terra" };
export const LUNA: Model = { provider: "openai-codex", id: "gpt-6.1-luna" };
const NAMES: Record<string, string> = {
  [SOL.id]: "GPT-6.1 Sol",
  [TERRA.id]: "GPT-6.1 Terra",
  [LUNA.id]: "GPT-6.1 Luna",
};

/** The Codex client's own words, as the reported card showed them. */
export const notServed = (model: Model) =>
  `Codex error: The '${model.id}' model is not supported when using Codex with a ChatGPT account.`;

/**
 * A first mate on a Codex sign-in, its model the app's own pick, whose turns
 * the test refuses or fails. A caller calls `fakeClockEachTest()`; with `db`
 * it is that app, restarted.
 */
export function refusedInstall(options: { available?: Model[]; db?: HarnessDatabase } = {}) {
  const sessions: FakeSession[] = [];
  const f = setup({
    availableModels: () => options.available ?? [SOL, TERRA],
    slotsOf: () => ["low", "medium", "high"],
    modelName: (ref) => NAMES[ref.id] ?? ref.id,
    piSeat: async (spec) => {
      const opened = fakeSession(spec.model);
      sessions.push(opened);
      return opened;
    },
    ...(options.db ? { db: options.db } : {}),
  });
  const rows = () => new InboxStore(f.db).allFor(FIRSTMATE_RECIPIENT);
  const last = () => {
    const session = sessions.at(-1);
    if (!session) throw new Error("The first mate has opened no session");
    return session;
  };
  const fail = async (words: string) => {
    last().emitTurnFailed(words);
    last().resolveNextPrompt();
    await tick();
  };
  const refuse = () => fail(notServed(last().modelRef() ?? SOL));
  /** The model's own typed refusal of the conversation, as Claude's API answers one. */
  const refuseConversation = async () => {
    last().emit({
      type: "turn_failed",
      taskId: "firstmate",
      error: "The model declined to answer this conversation.",
      refused: { category: "reasoning_extraction" },
    });
    last().emit({ type: "turn_end", taskId: "firstmate" });
    last().emit({ type: "turn_closed" });
    last().resolveNextPrompt();
    await tick();
  };
  /** The app's own refusal of a custom connection's reply, in the reader's words (`CustomReplyRefusedError`). */
  const refuseReply = async (error: string, replyRefused: ReplyRefused) => {
    last().emit({ type: "turn_failed", taskId: "firstmate", error, replyRefused });
    last().emit({ type: "turn_end", taskId: "firstmate" });
    last().emit({ type: "turn_closed" });
    last().resolveNextPrompt();
    await tick();
  };
  /** Time passes the longest retry wait, and the host's tick pokes the lane. */
  const later = async () => {
    vi.setSystemTime(Date.now() + 20 * 60_000);
    f.agent.pokeInbox();
    await tick();
  };
  const refuseUntilStuck = async (model: Model) => {
    for (let refusal = 1; refusal <= STUCK_REFUSAL_LIMIT; refusal += 1) {
      if (refusal > 1) await later();
      if (last().modelRef()?.id !== model.id) throw new Error(`The turn is not on ${model.id}`);
      await refuse();
    }
  };
  return {
    ...f,
    sessions,
    rows,
    last,
    fail,
    refuse,
    refuseConversation,
    refuseReply,
    later,
    refuseUntilStuck,
    /** Every prompt sent to a model, over every session. */
    prompts: () => sessions.flatMap((session) => session.prompts),
    waitingWords: () =>
      rows().map((row) => (row.facts?.kind === "captain-turn" ? row.facts.words : row.facts?.kind)),
    card: () => f.cards().find((card) => card.id === FIRSTMATE_FAILURE_CARD_ID),
    press: (action: string) => f.supervisor.cardActions.act(FIRSTMATE_FAILURE_CARD_ID, action),
    wake: async (prompt: string) => {
      f.agent.notifyOp({ facts: { kind: "scheduled", prompt, catchUp: false } }, "scheduled");
      await tick();
    },
    answer: async (words: string) => {
      last().emitTurnEnd(words);
      last().resolveNextPrompt();
      await tick();
    },
    stuckOn: async (words: string) => {
      await f.agent.converse(words);
      await tick();
      await refuseUntilStuck(SOL);
    },
  };
}
