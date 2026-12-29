import { CLAUDE_PROVIDER_ID } from "@shared/providers";
import type { ComputerSignIns } from "@shared/signIns";
import { expect, it } from "vitest";
import { computerSelectors } from "../../../tests/helpers/accountSelectors";
import { freshDatabase } from "../../../tests/helpers/database";
import { signInsNowOf } from "../computers/deviceComputer";
import type { CoreServices } from "../coreServices";
import { accountHandlers } from "../dispatcher/accountHandlers";
import { renderWake, type TypedWake } from "../orchestrator/wakes";
import { accountKeyOn } from "../placed/accountKeys";
import { seedTask } from "../tasks/seedTask";
import { TaskService } from "../tasks/taskService";
import { startClaudeAccountCards } from "./claudeAccountCardsHost";

// Disconnect finding 1: move only the selected computer's work, within Use on, before sign-out.
it("orders eligible switches before removal, then tells the first mate which tasks moved", async () => {
  const other = "6f1c2a1e-5b7d-4c55-9a43-1f0e2d3c4b5a";
  const model = { provider: CLAUDE_PROVIDER_ID, id: "claude-opus-5-5" };
  const db = freshDatabase();
  try {
    const tasks = new TaskService({ db, strict: true, now: Date.now });
    const records = [null, other].map((deviceId, i) =>
      seedTask(tasks, {
        id: `t${i}`,
        title: `Fix the importer, part ${i + 1}`,
        status: "running",
        deviceId: deviceId ?? undefined,
        accountId: deviceId ? null : "max",
        model,
      }),
    );
    for (const computer of [null, other])
      for (const allowed of [true, false])
        for (const spent of [false, true]) {
          const now = Date.now();
          const report: ComputerSignIns = {
            providers: [],
            quota: null,
            accounts: ["max", "pro"].map((id) => ({
              id,
              providerId: CLAUDE_PROVIDER_ID,
              kind: "subscription_oauth",
              label: `${id}@example.com`,
              enabled: true,
              pinned: false,
              connected: true,
              createdAt: 1,
              claudeLogin: "own-folder",
              ...(id === "pro"
                ? {
                    useOn: [allowed ? "site" : "finance"],
                    ...(spent
                      ? {
                          cutOff: {
                            class: "no_headroom" as const,
                            since: now - 1000,
                            resetsAt: now + 60000,
                          },
                        }
                      : {}),
                  }
                : {}),
            })),
          };
          const order: string[] = [];
          const selectors = computerSelectors(() => report, {
            home: () => report,
            projectOf: () => "site",
            now: () => now,
          });
          const host = startClaudeAccountCards({
            computerIds: () => [other],
            computers: () => ({
              at: (id) => ({ id, place: null, signIns: { now: () => signInsNowOf(report, now) } }),
            }),
            selectors: () => selectors,
            tasks,
            boundAccount: (r) => accountKeyOn(r.deviceId ?? null, "max"),
            waitsToRun: () => true,
            servedModel: () => model,
            switchAccount: async (id, to, opts) => {
              await Promise.resolve();
              order.push(`${id}:${to}:${opts.disconnect}:${opts.queueIfBusy}`);
              return { ok: true, said: { m: "crewmateSwitchDone" } };
            },
            couldNotMove: (_id, _label, error) => {
              throw error;
            },
            cards: { raiseHostCard: () => {}, withdrawHostCard: () => {} },
            ticker: { register: () => () => {} },
          });
          const services = {
            moveBeforeDisconnect: (key: string) =>
              host.disconnect(key, (id) => order.push(`mark:${id}`)),
            computerPort: {
              at: (id: string | null) => ({
                signIns: {
                  set: async (change: { kind: string; accountId: string }) => {
                    order.push(`${change.kind}:${accountKeyOn(id, change.accountId)}`);
                  },
                },
              }),
            },
            firstmate: {
              notifyOp: (wake: TypedWake) => {
                order.push(renderWake(wake));
              },
            },
          } as unknown as CoreServices;
          await accountHandlers(services)["inf:accounts:remove"]("max", computer ?? undefined);
          const task = records[computer ? 1 : 0];
          if (!task) throw new Error("Missing task on the selected computer");
          const wake = order.pop();
          expect(order).toEqual([
            `mark:${task.id}`,
            ...(allowed && !spent ? [`${task.id}:${accountKeyOn(computer, "pro")}:true:true`] : []),
            `remove:${accountKeyOn(computer, "max")}`,
          ]);
          expect(wake).toContain("disconnected the Claude account max@example.com");
          expect(wake).toContain(task.key || task.id);
          expect(wake).toContain(allowed && !spent ? "moved or queued" : "did not move");
        }
  } finally {
    db.close();
  }
});
