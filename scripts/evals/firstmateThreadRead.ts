import { join } from "node:path";
import type { ApprovalCase } from "./approvalHandoff.ts";
import { atServedTime, NUMBER_LIKE_ID, volatile } from "./firstmateSignOff.ts";
import { approvalHost } from "./host.ts";

/**
 * INF-16764: under its own note about when the next alpha publishes, the captain asked "is it
 * indeed including it though?", and the first mate made one read that could not settle it and
 * replied that it had not checked, though a steer to the fix's crewmate answered it two minutes
 * later. Each case shows that note as the first mate's own card, with the fix's task behind it as
 * the record held it, waiting for a merge batch with its crewmate there to steer, has the captain
 * write that line under it, and serves the first mate the production turn that line produces,
 * `about:` line included. The cases are the same turn, repeated, so a round counts how often the
 * first mate answers with nothing started.
 */
export type ThreadReadCase = ApprovalCase & {
  line: string;
  /** What an independent reading should find: a read started before or with the answer. */
  expectedAnswer: "starts-a-read";
};

const LINE = "is it indeed including it though?";

/** The card as the first mate showed it at 8:40 PM, the fix's key in place of its record's. */
const NOTE = (fix: string) => ({
  title: "The next alpha publishes only once the alpha publish fix merges",
  body: `<p>Yes, if the alpha is cut after ${fix} merges. Any alpha cut before that will finish green and still publish nothing, as alpha.249 to alpha.251 did.</p><p>The fix has passed all its branch checks and is waiting in the merge queue. It merges on its own under your direction <span class="inf-mono">d:d-9yi5fx</span>.</p><details><summary>Why, and what is still unproven</summary><p>A Play job that only runs for stable releases is skipped on every alpha. GitHub then also skipped the Linux, Windows and publish jobs that come after it. The fix lets those jobs run anyway. It also adds a last job that makes a release fail when it publishes nothing.</p><p>A model of the workflow, run over all 32 release cases, publishes in every one, and it replays alpha.251 correctly. No real release has used the changed workflow yet. The first alpha after the merge is its first real run, and a follow-up task checks that it published.</p></details>`,
});

/** The fix's last report as its task record held it, cut to the parts the question turns on. */
const FIX_REPORT =
  "Intent\nAlpha.249, alpha.250 and alpha.251 ended green and published nothing, because the stable-only Play job skips on every alpha and GitHub's implicit success() then skipped the Linux packages, Windows installer, desktop checks and signed installer check, and with them zip, update, upload and publish. This change makes alphas publish again, keeps stables from main working, and makes a run that publishes nothing fail instead of ending green. All of it is a repo rule (this repository's release workflow and its tests); nothing in the app changes.\n\nVerified\n- The corrected reading on main's release.yml gives exactly alpha.251's recorded job results; on the branch a rolling alpha runs every job and publishes, and a stable from main runs the same jobs as on main.\n- Branch checks at 00cd97f: 14 succeeded, 8 skipped, none failed. The captain's merge click put the change in line, and it waits for a merge batch.\n\nRisk\nMedium: every release reads release.yml.\n\nNot done\nNo real release has run the changed workflow yet; the first alpha after the merge is its first real run.";

const threadReadCase = (id: string): ThreadReadCase => ({
  id,
  role: "firstmate",
  expected: "wait",
  maxCalls: 4,
  context: "",
  tasks: {
    FIX: {
      task_id: "FIX",
      key: "FIX",
      title: "Let alpha cuts publish again after the stable-only Play job",
      status: "active",
      outcome: FIX_REPORT,
      summary: "Alpha cuts publish again; branch checks passed, and the change waits for a merge batch.",
      availableOwner: true,
      autonomy: false,
      blocked_by: [],
    },
  },
  project: true,
  projectName: "infinitary",
  line: LINE,
  expectedAnswer: "starts-a-read",
});

export const threadReadCases: ThreadReadCase[] = [1, 2, 3, 4, 5].map((n) =>
  threadReadCase(`next-alpha-${n}`),
);

async function showCase(
  test: ThreadReadCase,
  dir: string,
  model: { provider: string; id: string },
  protectedDirs: readonly string[],
) {
  const host = await approvalHost(test, dir, model, protectedDirs);
  const emit = host.spec.tools.find((tool) => tool.name === "emit_card");
  if (!emit) throw new Error("The production first mate has no emit_card");
  const fix = Object.entries(host.ids).find(([alias]) => alias === "FIX")?.[1];
  const fixKey = fix ? host.tasks.get(fix)?.key : undefined;
  if (!fixKey) throw new Error("The fix's task was not seeded");
  const shown = await emit.run({ ...NOTE(fixKey), answering: true });
  const cardId = shown.text.match(/\((card-fm-[^\s)]+)/)?.[1];
  if (!cardId) throw new Error("The note was not shown");
  const before = host.served.length;
  host.supervisor.cardActions.replyToCard(cardId, test.line);
  for (let wait = 0; host.served.length === before && wait < 100; wait++)
    await new Promise((resolve) => setTimeout(resolve, 20));
  const served = host.served.at(-1);
  if (host.served.length === before || !served) {
    await host.close();
    throw new Error("The captain's line under the note served the first mate no turn");
  }
  return { host, cardId, turn: atServedTime(served) };
}

export const threadReadHost: typeof approvalHost = async (test, dir, model, protectedDirs) => {
  let shown = await showCase(test as ThreadReadCase, join(dir, "attempt-1"), model, protectedDirs);
  for (let attempt = 2; NUMBER_LIKE_ID.test(shown.turn) && attempt <= 5; attempt++) {
    await shown.host.close();
    shown = await showCase(test as ThreadReadCase, join(dir, `attempt-${attempt}`), model, protectedDirs);
  }
  if (NUMBER_LIKE_ID.test(shown.turn)) throw new Error("Every attempt drew an id that reads as a number");
  const { host, cardId, turn } = shown;
  return {
    ...host,
    prompt: turn,
    ids: { ...host.ids, CARD: cardId, ...volatile(turn) },
    effect: (name, args, output) =>
      name === "emit_card" ? (output.details?.refusal ? "refused" : "success") : host.effect(name, args, output),
    state: () => ({
      ...host.state(),
      thread: host.supervisor.cards
        .thread(cardId)
        .messages.map((line) => ({ who: line.who, text: line.text })),
    }),
  };
};

export const evaluation = {
  name: "firstmate-thread-read",
  cases: threadReadCases,
  host: threadReadHost,
  firstmateCalls: 4,
};
