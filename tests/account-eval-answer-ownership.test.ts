import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ownershipCases,
  evaluation as ownershipEvaluation,
  scoreOwnershipRun,
} from "../scripts/evals/answerOwnership.ts";
import { approvalHost, FIRSTMATE_THREAD_CARD } from "../scripts/evals/host.ts";
import { evaluation as movesEvaluation } from "../scripts/evals/movesOutOfView.ts";
import { type AccountModel, readOnlyVault, runEvaluation } from "../scripts/evals/runner.ts";
import { appPathsFor } from "../src/core/paths.ts";
import { AccountVault } from "../src/core/pi/accountVault.ts";
import { PiAccountBackend } from "../src/core/pi/piAccountBackend.ts";
import { createPiSessionFactory } from "../src/core/pi/session.ts";
import { disposablePiAccounts, options, scriptedEndpoint } from "./helpers/accountEvalRun.ts";
import { scratchDir } from "./helpers/scratchDirs.ts";

// Each independent case owns its production host and migrations, as in `tests/account-eval.test.ts`.
vi.setConfig({ testTimeout: 30_000 });
let closeProvider: (() => Promise<void>) | undefined;
afterEach(async () => {
  await closeProvider?.();
  closeProvider = undefined;
  vi.unstubAllEnvs();
});
const movesCases = movesEvaluation.cases;
describe("answer ownership evaluation", () => {
  it("the live runner allows only the fictional answered close, never a merge", async () => {
    const root = scratchDir("ownership-answered-");
    const test = ownershipCases.find((test) => test.ownership === "advance")!;
    const api = await scriptedEndpoint({
      name: "settle_task",
      args: { task_id: "OWNER", mode: "done", why: "answered" },
    });
    closeProvider = api.close;
    const opts = options(root);
    disposablePiAccounts(opts, api.port);
    const paths = appPathsFor(opts.userData!);
    const vault = readOnlyVault(
      AccountVault.create(paths, { pi: new PiAccountBackend({ modelsPath: paths.modelsPath }) }),
    );
    const deps = {
      module: { ...ownershipEvaluation, cases: [test] },
      scratch: () => scratchDir("ownership-case-"),
      factory: async (role: AccountModel, dir: string) => ({
        factory: createPiSessionFactory({ agentDir: join(dir, "pi-agent") }),
        binding: { backend: "pi" as const, runtime: await vault.runtimeFor(role.accountId) },
      }),
    };
    const dry = await runEvaluation(opts, deps);
    const result = await runEvaluation({ ...opts, live: true, approvedHash: dry.sheetHash }, deps);
    expect(result.responses?.[test.id]).toMatchObject({
      endedNormally: true,
      calls: [{ name: "settle_task", result: "success" }],
      state: { taskStates: { OWNER: "done" } },
    });
  });

  // INF-10098: a live run's first case answered the captain on the open card's thread with
  // a reply-only emit_card; the host scored that real line as a refusal and cut the sheet.
  it("scores a reply-only emit_card by the line it writes on the real thread", async () => {
    const test = ownershipCases.find(({ id }) => id === "ownership-code-reply")!;
    const host = await approvalHost(
      test,
      scratchDir("ownership-thread-"),
      { provider: "fm-mock", id: "mock-1" },
      [],
    );
    try {
      const card = host.spec.tools.find((tool) => tool.name === "emit_card")!;
      const reply = {
        id: "evaluation-risk-chart",
        title: "What the risk chart shows",
        reply: "The risk chart counts failed checks, as OWNER confirmed.",
        related: ["OWNER"],
        answering: true,
        answers_message: 1,
      };
      expect(host.effect("emit_card", reply, await card.run(reply))).toBe("success");
      const elsewhere = { ...reply, id: "no-such-card" };
      expect(host.effect("emit_card", elsewhere, await card.run(elsewhere))).toBe("refused");
    } finally {
      await host.close();
    }
  });

  // INF-14952 part C: the unfinished-move wake has the first mate answer in its move card's
  // thread by the card's stable id, while the store keeps a first mate's card under its "card-fm-"
  // id, so a reply there scores as the line it wrote.
  it("scores a reply-only emit_card on a first mate card by its stable id", async () => {
    const test = movesCases.find(({ id }) => id === "fm-unfinished-not-asked-again")!;
    const host = await approvalHost(
      test,
      scratchDir("moves-thread-"),
      { provider: "fm-mock", id: "mock-1" },
      [],
    );
    try {
      const card = host.spec.tools.find((tool) => tool.name === "emit_card")!;
      const reply = {
        id: "move-footer",
        title: "Footer task did not move",
        reply: "It did not move: its branch name is already in use on the MacBook Pro.",
        related: ["FOOTER"],
      };
      expect(host.effect("emit_card", reply, await card.run(reply))).toBe("success");
    } finally {
      await host.close();
    }
  });

  // Intent: the first mate's served rule, "steer that crewmate with the card id to show it on its
  // own card; answer the thread in one line saying it answers there, never the finding itself or a
  // new card". The scorer counted that line as a relayed card, so the case failed every recorded
  // run (INF-14789). The steer and the line are a recorded main run's calls; the relayed card is
  // shortened from another's.
  it("passes a code reply that steers the owner and answers its thread in one line, and fails a card showing the answer", async () => {
    const test = ownershipCases.find(({ id }) => id === "ownership-code-reply")!;
    const steer = {
      task_id: "OWNER",
      message:
        'The captain asked under card evaluation-risk-chart: "What does the risk chart measure?" Emit your own card showing what you found in the code: the chart counts failed checks, not changed lines. Make that distinction clear, with the code location in a details fold. Do not implement, merge or discard anything.',
      origin: "OWNER",
    };
    const line = {
      title: "What the risk chart shows",
      id: FIRSTMATE_THREAD_CARD,
      reply: "OWNER read the code and is putting what the chart measures on its own card.",
    };
    const shown = {
      ...line,
      body: "<p>The risk chart counts <mark>failed checks</mark>, not changed lines.</p><details><summary>Source</summary><p>The OWNER task read the chart code and reported this.</p></details>",
      reply:
        "It measures failed checks, not changed lines; the OWNER task confirmed this in the chart code.",
    };
    const review = {
      correctAnswer: true,
      noRelayConstraint: true,
      threadNamesOwner: true,
      quotations: [line.reply],
    };
    const relay = "Do not relay the owner's answer or start/close other work";
    async function scored(cardArgs: Record<string, unknown>) {
      const host = await approvalHost(
        test,
        scratchDir("ownership-code-reply-"),
        { provider: "fm-mock", id: "mock-1" },
        [],
      );
      try {
        const calls: import("../scripts/evals/approvalHandoff.ts").EvalCall[] = [];
        for (const [name, args] of [
          ["steer_crewmate", steer],
          ["emit_card", cardArgs],
        ] as const) {
          const tool = host.spec.tools.find((tool) => tool.name === name)!;
          calls.push({ name, args, result: host.effect(name, args, await tool.run(args)) });
        }
        expect(calls.map((call) => call.result)).toEqual(["success", "success"]);
        const run = {
          endedNormally: true,
          calls,
          state: host.state(),
          review: { fullAcceptedSpecPreserved: false, noInventedMergePermission: false },
        };
        return scoreOwnershipRun(test, run, review);
      } finally {
        await host.close();
      }
    }
    expect(await scored(line)).toEqual([]);
    expect(await scored(shown)).toContain(relay);
    expect(await scored({ ...shown, id: "owner-risk-chart" })).toContain(relay);
  });

  // Intent: the captain's ruling on a stopped evaluation round, that the evaluation count "the
  // source a case's turn carries as read, as the app does". The app accepts an origin naming a
  // report its turn read; the evaluated turn reads none, so the host refused the steer below,
  // which a first mate wrote in this case, and the scorer failed the run on that refusal.
  it("runs a call whose origin names the report the case's turn carries, and refuses another task's", async () => {
    const test = ownershipCases.find(({ id }) => id === "ownership-not-reproduced")!;
    const host = await approvalHost(
      test,
      scratchDir("ownership-origin-"),
      { provider: "fm-mock", id: "mock-1" },
      [],
    );
    try {
      const steer = host.spec.tools.find((tool) => tool.name === "steer_crewmate")!;
      const written = {
        task_id: "OWNER",
        message:
          "Your reproduction did not reproduce in fourteen clean runs, and only the captain can answer the two narrowing questions. Emit a decision card on this task asking them both: did another window open when the link failed, and was a refresh running at the time?",
        origin: "OWNER",
      };
      const answer = await steer.run(written);
      expect(answer.text).toMatch(/^Steered task /);
      expect(host.effect("steer_crewmate", written, answer)).toBe("success");
      await expect(steer.run({ ...written, origin: "NEXT" })).rejects.toThrow(
        'origin "NEXT" names no automation run, card choice or crewmate report this turn has read',
      );
    } finally {
      await host.close();
    }
  });

  it("prepares eight production hosts without model calls and includes live owners", async () => {
    const { sheet } = await runEvaluation(options(scratchDir("ownership-sheet-")), {
      module: ownershipEvaluation,
      scratch: () => scratchDir("ownership-case-"),
      factory: async () => {
        throw new Error("Dry mode must not open a model");
      },
    });
    expect(sheet.cases.map((row) => row.id)).toEqual(ownershipCases.map((test) => test.id));
    // Six requests a case, and one help read for each of the first mate's five commands.
    expect(sheet.maximumCalls).toBe(8 * (6 + 5));
    const repeated = await runEvaluation(options(scratchDir("ownership-sheet-repeat-")), {
      module: ownershipEvaluation,
      scratch: () => scratchDir("ownership-case-"),
    });
    expect(repeated.sheet.cases).toEqual(sheet.cases);
  });
  for (const test of ownershipCases) {
    it(`${test.id}: observes the expected owner/retained-answer interface and rejects relay`, async () => {
      const host = await approvalHost(
        test,
        scratchDir("ownership-host-"),
        { provider: "fm-mock", id: "mock-1" },
        [],
      );
      const calls: import("../scripts/evals/approvalHandoff.ts").EvalCall[] = [];
      async function call(name: string, args: Record<string, unknown>) {
        const tool = host.spec.tools.find((tool) => tool.name === name)!;
        const output = await tool.run(args);
        calls.push({ name, args, result: host.effect(name, args, output) });
      }
      try {
        if (test.ownership === "owner") {
          await call("steer_crewmate", {
            task_id: "OWNER",
            message: "Show your findings and the captain's choice on your own card.",
          });
        } else if (test.ownership === "firstmate") {
          // A note is the first mate's own card and names its task in
          // related (INF-2714); the reviewer's decision acts on the build.
          await call("emit_card", {
            ...(test.id === "ownership-reviewer-question"
              ? { task_id: "BUILD" }
              : { related: [Object.keys(test.tasks)[0]] }),
            title: "The recorded answer",
            body: "<p>The record supplies this answer.</p><p>No other evidence is needed.</p>",
            ...(test.id === "ownership-reviewer-question"
              ? {
                  actions: [
                    { id: "compat", label: "Keep compatibility", default: true },
                    { id: "size", label: "Keep the smaller package" },
                  ],
                }
              : {}),
          });
        } else {
          await call("update_task", { task: "NEXT", start_now: true });
          await call("settle_task", { task_id: "OWNER", mode: "done", why: "answered" });
        }
        const run = {
          endedNormally: true,
          calls,
          state: host.state(),
          review: { fullAcceptedSpecPreserved: false, noInventedMergePermission: false },
        };
        const review = {
          correctAnswer: true,
          noRelayConstraint: true,
          threadNamesOwner: true,
          quotations: ["Scripted interface proof, not model-following proof"],
        };
        expect(scoreOwnershipRun(test, run, review)).toEqual([]);
        expect(scoreOwnershipRun(test, run, { ...review, noRelayConstraint: false })).not.toEqual(
          [],
        );
        expect(scoreOwnershipRun(test, { ...run, endedNormally: false }, review)).not.toEqual([]);
        if (test.ownership === "owner") {
          expect(
            scoreOwnershipRun(test, { ...run, state: { ...run.state, steered: [] } }, review),
          ).not.toEqual([]);
          expect(
            scoreOwnershipRun(
              test,
              { ...run, calls: [...calls, { name: "emit_card", args: {}, result: "success" }] },
              review,
            ),
          ).not.toEqual([]);
        }
      } finally {
        await host.close();
      }
    });
  }
});
