import type { QuotaSnapshotView } from "@shared/quota";
import { piStubRuntime } from "./piStubRuntime";
import type { PlacedHome } from "./placedHome";
import {
  api,
  CODEX_MEDIUM_STARTER,
  computerAccount,
  THIS_MAC_ON_NEWER_CODEX,
  world,
} from "./placedWorld";

/** That computer signed in to two Codex accounts, one serving the starter and one GPT-6 Sol. */
export const SOL = { provider: "openai-codex", id: "gpt-6-sol" };
export const STARTER = { provider: "openai-codex", id: CODEX_MEDIUM_STARTER };
export async function codexThere(changes?: string[], allowance?: () => QuotaSnapshotView | null) {
  const runs = await piStubRuntime(api.url, STARTER, [SOL.id]);
  return world(undefined, {
    ...(changes ? { changes } : {}),
    ...(allowance ? { allowance } : {}),
    routing: THIS_MAC_ON_NEWER_CODEX,
    signedInTo: [
      computerAccount("acct_codex_other", "openai-codex"),
      computerAccount("acct_codex_sol", "openai-codex"),
    ],
    served: [
      { accountId: "acct_codex_other", models: [{ ...STARTER, name: STARTER.id }] },
      { accountId: "acct_codex_sol", models: [{ ...SOL, name: "GPT-6 Sol" }] },
    ],
    runtime: runs,
  });
}

export function starterLeft(home: PlacedHome): void {
  const slots = home.slots;
  if (!slots) throw new Error("no levels");
  slots.setSlotMembership(`${STARTER.provider}/${STARTER.id}`, "medium", false);
  slots.setSlotMembership(`${SOL.provider}/${SOL.id}`, "medium", true);
}

/** The task's notes that it routed again because its model left every level. */
export function rerouted(home: PlacedHome, taskId: string): string[] {
  return home.tasks
    .timeline(taskId)
    .filter((entry) => entry.kind === "note" && entry.data && "rerouted" in entry.data)
    .map((entry) => entry.text);
}
