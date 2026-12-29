import { randomUUID } from "node:crypto";
import type { WorkInvokeChannel } from "@shared/ipc";
import { persistentAskSchema } from "@shared/reasoning";
import type { SessionSpec } from "../session/session";
import { messageOf } from "./sessionHostOutbox";

/**
 * A work computer's Persistent policy for one crew session: the home holds
 * the task's Persistent choice and its time budget, and this computer's own
 * list says whether its account offers it (`persistentRuntime`).
 */
export function persistentThere(
  call: (channel: WorkInvokeChannel, fields: object) => Promise<unknown>,
  log: (line: string) => void,
): NonNullable<SessionSpec["persistent"]> {
  return {
    ask: async (model) =>
      persistentAskSchema.parse(
        await call("inf:work:persistent", {
          callId: randomUUID(),
          model: { provider: model.provider, id: model.id },
        }),
      ) ?? undefined,
    record: (model, selection) => {
      void call("inf:work:persistent-note", {
        callId: randomUUID(),
        model: { provider: model.provider, id: model.id },
        selection,
      }).catch((error: unknown) =>
        // i18n-exempt: a line in the developer log
        log(`Persistent could not be recorded: ${messageOf(error)}`),
      );
    },
  };
}
