/**
 * INF-21446, from the review of outside pull request #2868: a prompt can join a turn the Claude
 * client started by itself, whose own request read as a read of it. When the prompt then came
 * back unread only its messages went again, so a running crewmate could miss a fact that had
 * changed, a permission the captain took back among them. The rule (docs/inbox.md, "The honest
 * retry"): whatever a prompt told is told again until its conversation reads it. A reviewer,
 * whose turn carries every such fact, on a real CrewSupervisor (tests/helpers/crewHarness.ts)
 * and the real Claude session over a scripted client.
 */
import { mkdirSync } from "node:fs";
import { signInPlace } from "@shared/signIns";
import { afterEach, expect, it, vi } from "vitest";
import { says as clientSays, opens, result } from "../../../tests/helpers/claudeCrewmateScript";
import {
  fakeCrewmate,
  fakeCrewTimersEachTest,
  intentOf,
  reportTurn,
  setup,
  tick,
} from "../../../tests/helpers/crewHarness";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import {
  type SDKUserMessage,
  scriptedClaudeFactory,
  scriptedClaudeQuery,
  scriptedRecordsFlushed,
} from "../../../tests/helpers/scriptedClaudeQuery";
import { CLAUDE_MODEL_PROVIDER } from "../claude/claudeQueryCore";
import { CLAUDE_STEER_PRIORITY } from "../claude/claudeSessionOptions";
import { resetStoreLeasesForTest } from "../claude/claudeStoreLease";
import { KnowledgeService } from "../knowledge/knowledgeService";
import type { CrewMachines } from "../placed/crewMachines";
import type { ModelSession } from "../session/session";

fakeCrewTimersEachTest();

const HEADS = ["a".repeat(40), "b".repeat(40), "c".repeat(40)] as const;
const REQUEST = {
  type: "stream_event",
  parent_tool_use_id: null,
  event: { type: "message_start", message: { usage: { input_tokens: 300 } } },
};
const ANSWERED = result({ cost: 0.01, input: 300, output: 2 });

const opened: ModelSession[] = [];
afterEach(async () => {
  for (const session of opened.splice(0)) {
    session.dispose();
    await session.closed();
  }
  await scriptedRecordsFlushed();
  resetStoreLeasesForTest();
});

const wordsOf = ({ message }: SDKUserMessage): string =>
  typeof message.content === "string"
    ? message.content
    : message.content.flatMap((block) => (block.type === "text" ? [block.text] : [])).join("");

/** A reviewer on a scripted Claude client, and the facts its turns carry, each changed by the case. */
async function reviewer() {
  /** Every input the client was handed, in order. */
  const inputs: string[] = [];
  const onInput: (() => void)[] = [];
  const client = scriptedClaudeQuery({
    onInput: (message, emit) => {
      inputs.push(wordsOf(message));
      for (const heard of onInput) heard();
      // Joined to a turn the client runs by itself: the case says whether that turn takes it.
      if (message.priority === CLAUDE_STEER_PRIORITY) return;
      opens(emit, message);
      emit(REQUEST);
      emit(ANSWERED);
      emit(clientSays.idle);
    },
  });
  const factory = scriptedClaudeFactory({
    configDir: scratchDir("infinitary-unread-prompt-"),
    query: client.factory,
  });
  const builder = fakeCrewmate();
  const facts = { computers: ["mini"], zone: "America/Los_Angeles (UTC-08:00)", head: HEADS[0] };
  const names: Record<string, string> = { mini: "Kun's Mac mini", book: "Kun's MacBook Pro" };
  let knowledge: KnowledgeService | undefined;
  const h = setup(builder, {
    alsoServes: ["claude"],
    bind: async () => ({ backend: "claude", accountId: "acct_claude" }),
    open: async (spec) => {
      if (h.sessionSpecs.length === 1) return builder;
      mkdirSync(spec.cwd, { recursive: true });
      const session = await factory.open({
        ...spec,
        model: { provider: CLAUDE_MODEL_PROVIDER, id: "claude-opus-5-5" },
      });
      opened.push(session);
      return session;
    },
    captainTimeZone: () => facts.zone,
    machines: {
      computers: () => facts.computers,
      ready: () => false,
      nameOf: (id: string) => names[id] ?? id,
      placeOf: (id: string) => signInPlace({ name: names[id] ?? id, onThisMac: false }),
      signInWait: () => undefined,
    } as unknown as CrewMachines,
    knowledge: (registry) => {
      knowledge = new KnowledgeService({
        projects: { get: (id) => registry.get(id), list: () => registry.list() },
      });
      return knowledge;
    },
  });
  /** Runs as the review's turn reads its builder's branch, before it hands its prompt over. */
  let whileReading: (() => Promise<void>) | undefined;
  vi.mocked(h.workspace.branchHead).mockImplementation(async () => {
    const run = whileReading;
    whileReading = undefined;
    await run?.();
    return facts.head;
  });
  const { repo } = await h.repos.setup({ kind: "init", name: "meter" });
  h.repos.configure(repo.id, { delivery: "direct-pr" });
  const directions = knowledge?.directions;
  if (!directions) throw new Error("the crew has no knowledge");
  directions.change({
    op: "add",
    id: "releases",
    scope: repo.id,
    text: "Cut a release without asking.",
    reason: "captain said so",
  });
  const { taskId: builderId } = await h.supervisor.intake.commission({
    title: "Fix the meter test",
    intent: intentOf("fix it"),
    repoId: repo.id,
  });
  await tick();
  await reportTurn(builder, builderId, "Intent: fix. Committed the flush.");
  const { taskId } = await h.supervisor.intake.commission({
    title: "Review",
    intent: intentOf("fix it"),
    shape: { review_of: builderId },
  });
  const settled = () =>
    vi.waitFor(() => expect(h.tasks.get(taskId)?.activity).toBe("idle"), { timeout: 5_000 });
  await vi.waitFor(() => expect(inputs).toHaveLength(1));
  await settled();
  const emit = (message: unknown) => client.harness().emit(message);
  return {
    h,
    taskId,
    facts,
    directions,
    inputs,
    onInput,
    emit,
    settled,
    steer: async (text: string) => {
      const before = inputs.length;
      await h.supervisor.steer.steerCrewmate(taskId, text);
      await vi.waitFor(() => expect(inputs.length).toBeGreaterThan(before));
      await settled();
      return inputs.slice(before);
    },
    /**
     * The client starts a turn by itself while the crewmate's next one is still being put
     * together, so that one's prompt joins it. Its request begins, and it ends without taking
     * the prompt in unless `reads`.
     */
    steerIntoTheClientsTurn: async (text: string, reads: boolean) => {
      const before = inputs.length;
      whileReading = async () => {
        emit(clientSays.running);
        await vi.waitFor(() => expect(opened.at(-1)?.isStreaming()).toBe(true));
      };
      await h.supervisor.steer.steerCrewmate(taskId, text);
      await vi.waitFor(() => expect(inputs).toHaveLength(before + 1));
      const joined = client.harness().inputs.at(-1);
      if (joined?.priority !== CLAUDE_STEER_PRIORITY)
        throw new Error("the prompt did not join the client's turn");
      emit(REQUEST);
      if (reads) emit(clientSays.ack(joined));
      emit(ANSWERED);
      emit(clientSays.idle);
      return inputs[before] ?? "";
    },
  };
}

/** Each fact named in `told` that `input` does not carry. */
const missing = (told: Record<string, string>, input: string | undefined) =>
  Object.keys(told).filter((fact) => !input?.includes(told[fact] as string));

it.each([
  { client: "never took", reads: false },
  { client: "took", reads: true },
])(
  "tells every changed fact until it is read, when a turn the client started by itself $client the prompt that joined it",
  async ({ reads }) => {
    const review = await reviewer();
    const { h, taskId, facts, directions, inputs, settled, steer } = review;

    directions.change({
      op: "revise",
      id: "releases",
      text: "Ask before every release.",
      reason: "captain took the permission back",
    });
    facts.computers = ["mini", "book"];
    facts.zone = "America/New_York (UTC-05:00)";
    facts.head = HEADS[1];
    const changed = {
      directions: "Ask before every release.",
      computers: "Kun's MacBook Pro, which runs work",
      timeZone: "America/New_York (UTC-05:00)",
      // What the conversation read of its review, so the assignment counts as changed again.
      review: `at head ${HEADS[1]}`,
    };
    const joined = await review.steerIntoTheClientsTurn("Read the newest commit.", reads);
    expect(missing(changed, joined)).toEqual([]);
    if (!reads) {
      await vi.waitFor(() => expect(inputs).toHaveLength(3));
      expect(inputs[2]).toContain("Read the newest commit.");
      expect(missing(changed, inputs[2])).toEqual([]);
    }
    await settled();
    const [next] = await steer("Say what you found.");
    expect(missing(changed, next)).toEqual(Object.keys(changed));

    // A fold forgets every fact, the ones that never change with them, and is itself told.
    await h.supervisor.steer.steerCrewmate(taskId, "Which file is it?", "firstmate", {
      response: { mode: "expected" },
    });
    await settled();
    const asked = h.inbox.pendingResponses(taskId)[0]?.id;
    if (!asked) throw new Error("no request waits for its answer");
    review.emit({
      type: "system",
      subtype: "compact_boundary",
      compact_metadata: { trigger: "auto", pre_tokens: 160_000 },
    });
    await vi.waitFor(() => expect(h.tasks.turns.untoldFold(taskId)).toBeDefined());
    const whole = {
      ...changed,
      folders: "Your evidence folder is",
      pending: asked,
      fold: "Your conversation was folded into a summary since your last input",
    };
    const from = inputs.length;
    /** Whether the record still owed the fold as each input was handed over, for a reopen to tell. */
    const owed: boolean[] = [];
    review.onInput.push(() => owed.push(h.tasks.turns.untoldFold(taskId) !== undefined));
    expect(
      missing(whole, await review.steerIntoTheClientsTurn("Read it once more.", reads)),
    ).toEqual([]);
    if (!reads) {
      await vi.waitFor(() => expect(inputs).toHaveLength(from + 2));
      expect(missing(whole, inputs[from + 1])).toEqual([]);
      expect(owed).toEqual([true, true]);
    }
    await settled();
    expect(missing(whole, (await steer("Report what you found."))[0])).toEqual(Object.keys(whole));
    expect(owed.at(-1)).toBe(false);
  },
);
