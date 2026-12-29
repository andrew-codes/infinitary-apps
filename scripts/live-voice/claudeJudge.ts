/**
 * The words judge's model asked through the computer's own Claude sign-in
 * (docs/live-voice.md, "The words judge"), as the scoring scripts ask it:
 * one question session per ask, on the app's Claude client, spending plan
 * allowance rather than a key's money.
 */

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ownClaudeClientScratch } from "../claudeClientScratch.ts";
import type { ModuleRunner } from "../moduleRunner.ts";
import type { Ask } from "./judge.ts";

/**
 * A judge item set's answer is long and the scoring call holds every
 * labelled case, so each ask may take minutes, against the question
 * session's fifteen-second default.
 */
const ASK_TIMEOUT_MS = 300_000;

export async function claudeAsk(
  runner: ModuleRunner,
  model: string,
): Promise<{ ask: Ask; close: () => void }> {
  const { QuestionTurns } = await runner.import<
    typeof import("../../src/core/session/questionTurns.ts")
  >("/src/core/session/questionTurns.ts");
  const { createClaudeSessionFactory } = await runner.import<
    typeof import("../../src/core/claude/session.ts")
  >("/src/core/claude/session.ts");
  const { defaultClaudeConfigDir } = await runner.import<
    typeof import("../../src/core/claude/claudeQuota.ts")
  >("/src/core/claude/claudeQuota.ts");
  const { CLAUDE_PROVIDER_ID } = await runner.import<typeof import("../../src/shared/providers.ts")>(
    "/src/shared/providers.ts",
  );
  ownClaudeClientScratch();
  const home = mkdtempSync(join(tmpdir(), "live-voice-judge-"));
  const named = { provider: CLAUDE_PROVIDER_ID, id: model };
  const turns = new QuestionTurns({
    homeDir: home,
    availableModels: () => [named],
    quotaModels: () => undefined,
    selectAccount: () => "claude",
    managed: () => false,
    flagshipAccountId: () => null,
    runtimeFor: async () => {
      throw new Error("No Pi runtime on a Claude binding");
    },
    sessions: { claude: createClaudeSessionFactory({ configDir: defaultClaudeConfigDir() }) },
  });
  const ask: Ask = async (system, user) => {
    const answer = await turns.turn({
      attribution: "live-voice-judge",
      timeoutMs: ASK_TIMEOUT_MS,
      instruction: system,
      text: user,
      json: true,
      named,
      signal: AbortSignal.timeout(ASK_TIMEOUT_MS + 10_000),
    });
    if ("failed" in answer) throw new Error(`The judge's Claude model answered nothing: ${answer.failed}`);
    return answer.text;
  };
  return { ask, close: () => rmSync(home, { recursive: true, force: true }) };
}
