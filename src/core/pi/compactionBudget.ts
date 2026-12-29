import {
  type AgentSession,
  DEFAULT_COMPACTION_SETTINGS,
  estimateTokens,
} from "@earendil-works/pi-coding-agent";
import { isCustomApiProvider } from "@shared/customApi";
import { COPILOT_PROVIDER_ID } from "@shared/providers";
import { compactionTrigger } from "../session/compaction";
import type { SessionCompaction } from "../session/session";
import { customCompaction } from "./customCompaction";

/**
 * Budget compaction in Pi's own token count. Kept turns are a quarter of the
 * history room and never more than Pi's default; the reserve is sized so the
 * summary is that quarter, and never more than Pi's default. A connection's
 * stated values replace those within the history room, kept turns within
 * what the reserve Pi is given leaves of it. The spec's app-owned rule
 * lowers the trigger further (`compactionCeiling`). Rebudget at
 * each prompt boundary so a resumed session uses the current model. Overflow
 * still uses Pi's real compactor and its single retry. `roomless`: a custom
 * model's instructions, tool schemas and output limit leave no history room.
 */
export function budgetCustomCompaction(
  session: AgentSession,
  compaction: SessionCompaction | undefined,
  summaryBudget: { maxTokens: number | undefined },
  defaultReserve = DEFAULT_COMPACTION_SETTINGS.reserveTokens,
): { reserve: number; roomless: boolean } {
  summaryBudget.maxTokens = undefined;
  const model = session.model;
  if (!model) return { reserve: defaultReserve, roomless: false };
  const custom = isCustomApiProvider(model.provider);
  if (!custom && !compaction) return { reserve: defaultReserve, roomless: false };
  const historyRoom = custom
    ? Math.max(0, model.contextWindow - model.maxTokens - piPrefixTokens(session))
    : 0;
  const quarter = Math.max(1, Math.floor(historyRoom / 4));
  const stated = custom ? customCompaction(model.provider, model.id) : undefined;
  const within = (tokens: number) => Math.max(1, Math.min(tokens, historyRoom));
  const summaryShare = 0.8;
  const reserve = custom
    ? stated?.reserveTokens
      ? within(stated.reserveTokens)
      : Math.min(DEFAULT_COMPACTION_SETTINGS.reserveTokens, Math.ceil(quarter / summaryShare))
    : defaultReserve;
  const ceiling = compactionCeiling(session, model, compaction, reserve);
  // Pi triggers above window - reserve. Recompute rather than retaining a
  // previous large-window reserve when the next attachment uses a smaller model.
  const reserveTokens = Math.max(
    reserve,
    ceiling === undefined ? 0 : model.contextWindow - ceiling,
  );
  session.settingsManager.applyOverrides({
    compaction: {
      ...(custom
        ? {
            // Kept turns and the summary share the history room below Pi's trigger:
            // keeping more leaves the session above it right after compacting.
            keepRecentTokens: stated?.keepRecentTokens
              ? Math.max(1, Math.min(stated.keepRecentTokens, historyRoom - reserveTokens))
              : Math.min(DEFAULT_COMPACTION_SETTINGS.keepRecentTokens, quarter),
          }
        : {}),
      reserveTokens,
    },
  });
  // Size the first summary attempt from the history reserve, not from an
  // earlier trigger for price. The request observer handles a failed attempt.
  summaryBudget.maxTokens = custom ? Math.max(1, Math.floor(reserve * summaryShare)) : undefined;
  return { reserve, roomless: custom && historyRoom === 0 };
}

/**
 * The context an app-owned rule keeps a session under, when it states one.
 * Past a price step every input token costs more, so a session asked to stay
 * below one treats it as Pi treats the window: it summarizes once the context
 * passes the step less the same reserve, which leaves room for the incoming
 * prompt and the error in Pi's estimate.
 *
 * A step counts only when that trigger sits a reserve above what a summary
 * keeps (the instructions, tool schemas and Pi's kept turns); below it Pi
 * would summarize before every request and never get under, so the rule
 * takes the model's next step, or leaves Pi's own trigger. Copilot's plan
 * counts premium requests, not tokens (docs/quota.md), so its listed prices
 * are no cost a summary saves.
 */
function compactionCeiling(
  session: AgentSession,
  model: NonNullable<AgentSession["model"]>,
  compaction: SessionCompaction | undefined,
  reserve: number,
): number | undefined {
  const tiers = model.provider === COPILOT_PROVIDER_ID ? [] : (model.cost.tiers ?? []);
  if (tiers.length === 0) return compactionTrigger(compaction, [], 0, reserve);
  return compactionTrigger(
    compaction,
    tiers.map((tier) => tier.inputTokensAbove),
    piPrefixTokens(session) + session.settingsManager.getCompactionKeepRecentTokens(model),
    reserve,
  );
}

/** Instructions and tool schemas, counted the way Pi's compactor counts them. */
function piPrefixTokens(session: AgentSession): number {
  const prompt = estimateTokens({ role: "system", content: session.systemPrompt, timestamp: 0 });
  const tools = session.agent.state.tools;
  return prompt + (tools.length > 0 ? Math.ceil(JSON.stringify(tools).length / 4) : 0);
}
