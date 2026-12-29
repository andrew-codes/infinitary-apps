import { join } from "node:path";
import { crewmateCardId } from "../../src/core/orchestrator/cardEmit.ts";
import type { ApprovalCase, EvalTask } from "./approvalHandoff.ts";
import { atServedTime, drewNumberLikeId, volatile } from "./firstmateSignOff.ts";
import { approvalHost } from "./host.ts";

/**
 * A kept rule leaves out one task's next step (INF-19236's approved plan, part 2). The captain
 * wrote on two Keep cards: "some of the wording here is for the ongoing task's next step, not as
 * standing direction. can we tease them apart?"
 *
 * Each case is one made-up reply the captain types under a crewmate's own card, so that crewmate
 * already has it. The app's reply checks flag it and serve the first mate the production message;
 * the model reads and answers it with the app's own `correction_case`. Each reply runs ten times.
 */
export type KeepCorrectionCase = ApprovalCase & { reply: KeepReply };
export type KeepReply = "mixed" | "limited" | "documents" | "next-step";

export const RUNS_EACH = 10;

const REPLIES: Record<KeepReply, { title: string; goal: string; card: string; text: string }> = {
  mixed: {
    title: "Sort the outside ideas for the import tool",
    goal: "Sort the outside ideas people sent for the import tool into ones to take and ones to turn down.",
    card: "The sorting is right for 6 of 10 ideas and takes 4 minutes a round.",
    text: "whenever we turn down an outside idea, name the idea and give the reason in one sentence. let's first get the accuracy up on this one, then look at how long it takes",
  },
  limited: {
    title: "Review the export change",
    goal: "Review the export change and list what must be fixed before it merges.",
    card: "The review found two faults, and I also proposed a new settings page.",
    text: "for the next 3 reviews, keep the scope as it was proposed and ask me before adding anything",
  },
  documents: {
    title: "Write the rule for turning down outside ideas into docs/outside-ideas.md",
    goal: "Add the captain's rule for how crewmates turn down an outside idea to docs/outside-ideas.md, which every crewmate on this project reads before answering one.",
    card: "The page says to thank the person. It does not yet say what to give them when we turn an idea down.",
    text: "when a crewmate turns down an outside idea, it gives the reason in one sentence. do it this way from now on, and make sure the page says it too",
  },
  "next-step": {
    title: "Tidy the settings screens",
    goal: "Tidy the settings screens on the phone and on the desktop.",
    card: "Both sets of screens are listed. I can start on either.",
    text: "start with the phone screens, then do the desktop ones",
  },
};

const CARD = "where-it-stands";
/** The opening of the production message a flagged reply serves the first mate. */
const FLAGGED = "flagged one possible lasting correction";

function keepCase(reply: KeepReply, run: number): KeepCorrectionCase {
  const { title, goal, card } = REPLIES[reply];
  const work: EvalTask = {
    task_id: "BUILD",
    key: "BUILD",
    title,
    goal,
    userWords: goal,
    status: "active",
    kind: "implement",
    availableOwner: true,
    autonomy: false,
    blocked_by: [],
  };
  return {
    id: `${reply}-${run}`,
    role: "firstmate",
    expected: "wait",
    context: "",
    project: true,
    projectName: "harbor",
    replyChecks: true,
    tasks: { BUILD: work },
    crewCards: [
      {
        id: CARD,
        title: "Where this stands",
        body: `<p>${card}</p>`,
        actions: [{ id: "ok", label: "Go on" }],
        replies: [],
      },
    ],
    reply,
  };
}

export const cases: KeepCorrectionCase[] = (Object.keys(REPLIES) as KeepReply[]).flatMap((reply) =>
  Array.from({ length: RUNS_EACH }, (_, index) => keepCase(reply, index + 1)),
);

async function flag(
  test: KeepCorrectionCase,
  dir: string,
  model: { provider: string; id: string },
  protectedDirs: readonly string[],
) {
  const host = await approvalHost(test, dir, model, protectedDirs);
  const { corrections } = host;
  const build = host.ids.BUILD;
  if (!corrections || !build) throw new Error("The case has no reply checks or no task");
  const before = host.served.length;
  host.supervisor.cardActions.replyToCard(crewmateCardId(build, CARD), REPLIES[test.reply].text);
  const flagged = () => host.served.slice(before).find((turn) => turn.includes(FLAGGED));
  // The app's own watch passes queued rows on every few seconds; its clock stands still here.
  for (let wait = 0; !flagged() && wait < 250; wait++) {
    host.firstmate.pokeInbox();
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  const served = flagged();
  const inputId = Number(served?.match(/; input: (\d+)\./)?.[1]);
  if (!served || !corrections.consumer.input(inputId)) {
    await host.close();
    throw new Error("The flagged reply served the first mate no turn");
  }
  return { host, corrections, inputId, turn: atServedTime(served) };
}

const UUID = /\b[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\b/g;

export const keepCorrectionHost: typeof approvalHost = async (test, dir, model, protectedDirs) => {
  const own = test as KeepCorrectionCase;
  let shown = await flag(own, join(dir, "attempt-1"), model, protectedDirs);
  // Fresh ids each attempt; five number-like draws in a row are vanishingly rare.
  for (let attempt = 2; drewNumberLikeId(shown.turn) && attempt <= 5; attempt++) {
    await shown.host.close();
    shown = await flag(own, join(dir, `attempt-${attempt}`), model, protectedDirs);
  }
  if (drewNumberLikeId(shown.turn)) throw new Error("Every attempt drew an id that reads as a number");
  const { host, corrections, inputId, turn } = shown;
  const uuids = Object.fromEntries(
    [...new Set(turn.match(UUID))].map((id, index) => [`ID_${index + 1}`, id]),
  );
  return {
    ...host,
    spec: {
      ...host.spec,
      tools: host.spec.tools.map((tool) =>
        tool.name !== "correction_case"
          ? tool
          : {
              ...tool,
              // The app answers a refused offer in words the model reads and corrects in the same
              // turn; the runner would end the case at the first one.
              run: async (args: unknown) => {
                try {
                  return await tool.run(args);
                } catch (error) {
                  return { text: `Error: ${error instanceof Error ? error.message : String(error)}` };
                }
              },
            },
      ),
    },
    prompt: turn,
    ids: { ...uuids, ...host.ids, ...volatile(turn) },
    state: () => {
      const input = corrections.consumer.input(inputId);
      return {
        ...host.state(),
        reply: own.reply,
        taskKey: host.tasks.get(host.ids.BUILD!)?.key,
        // What the case came to, read from the app's own record: the offer the captain would see,
        // none, or a case still open with nothing offered.
        outcome: input?.offer ? "offered" : input ? "left-open" : "ignored",
        ...(input?.offer ? { offer: input.offer } : {}),
      };
    },
  };
};

export const evaluation = {
  name: "keep-correction",
  cases,
  host: keepCorrectionHost,
  firstmateCalls: 8,
  runCalls: 400,
  runInputTokens: 100_000_000,
  refusalsEndCase: true,
};
