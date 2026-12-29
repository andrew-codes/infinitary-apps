import { askedFromAView } from "../../askedFromAView";
import { tryExclusiveStoreTask } from "../../claude/claudeStoreLease";
import { askClaudeUsage } from "../../claude/claudeUsageRead";
import { hostPlatform } from "../../platform";
import { CREDENTIAL_UNAVAILABLE, type ProviderOutcome } from "../outcome";
import { parseClaudeUsage } from "./claude";

export function usesClientMeter(atHome?: () => boolean, platform = hostPlatform()): boolean {
  return platform === "darwin" && (askedFromAView() || !atHome?.());
}

/** The client's idle read can renew a login. Never race a turn or a sign-in, or fall back to asking macOS. */
export async function readClientAllowance(
  dir: string,
  now: number,
  ask = askClaudeUsage,
): Promise<ProviderOutcome> {
  const read = await tryExclusiveStoreTask(dir, () =>
    ask({ configDir: dir, utilityQos: true }),
  ).catch(() => null);
  if (!read?.ran || !read.value.limits) return CREDENTIAL_UNAVAILABLE;
  const usage = parseClaudeUsage(read.value.limits, now);
  if (!usage.windows.length) return CREDENTIAL_UNAVAILABLE;
  return { status: "ok", ...usage, ...(read.value.plan ? { plan: read.value.plan } : {}) };
}
