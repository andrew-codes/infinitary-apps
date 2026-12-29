import { Type } from "typebox";
import type { LetWait } from "../orchestrator/heartbeatHandoffs";
import { boundTool } from "../session/tools";

/**
 * `let_wait`: the first mate's word that a heartbeat row should wait. A steer and a card are
 * answers the app sees by itself; a wait is one only when it is said, so this keeps it, unjudged,
 * for the next look at the row (docs/automation.md, "A row's answer").
 */
export function createLetWaitTool(save: (waits: LetWait[]) => string) {
  // i18n-exempt: served to the first mate model, not shown to a person
  return boundTool({
    name: "let_wait",
    label: "Let a row wait",
    description: "Let heartbeat rows wait. Permits nothing.",
    parameters: Type.Object({
      rows: Type.Array(
        Type.Object({
          row: Type.String(),
          weighed: Type.String(),
          why: Type.String(),
          look_again: Type.Optional(Type.String()),
        }),
        {
          minItems: 1,
          description:
            "row: its task or row. weighed: the other way. why: why waiting wins. look_again: sooner ISO time.",
        },
      ),
    }),
    run: async ({ rows }) => ({
      text: save(
        rows.map(({ row, weighed, why, look_again }) => ({
          row: row.trim(),
          weighed: weighed.trim(),
          why: why.trim(),
          ...(look_again?.trim() ? { lookAgain: look_again.trim() } : {}),
        })),
      ),
    }),
  });
}
