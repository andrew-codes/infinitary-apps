import { type Card, onStage } from "../../src/shared/cards.ts";
import { join } from "node:path";
import { heartbeatBeat } from "../../src/core/orchestrator/heartbeat.ts";
import { runbookRulesOf } from "../../src/core/runbooks/runbookFiles.ts";
import { FIRSTMATE_USAGE_TASK_ID } from "../../src/core/storage/usageStore.ts";
import { CLAUDE_PROVIDER_ID } from "../../src/shared/providers.ts";
import { EMPTY_BATCH_RECORD } from "../../src/shared/batches.ts";
import { heartbeatInventory } from "../../src/core/orchestrator/heartbeatHandoffs.ts";
import { GUIDE_READ } from "../../src/core/prompts/firstmateGuides.ts";
import type { ApprovalCase, EvalTask } from "./approvalHandoff.ts";
import { arms, cuts, type Cut } from "./heartbeatCuts.ts";
import { approvalHost, fileFirstmateCard } from "./host.ts";

/** The beat's line, from the Heartbeat runbook's own rule file. */
const HEARTBEAT_LINE = runbookRulesOf(join(process.cwd(), "resources/runbooks/heartbeat"), "UTC")[0]?.prompt ?? "";

export type Arm = (typeof arms)[number];
const MINUTE = 60000;
export const CUT_CLOCK = Date.UTC(2025, 3, 3, 12);
const READS = 24;
const REQUESTS = 8;
const asksGuide = `On this heartbeat read open_work, all pages, then drill into every unended captain ask's linked work. Group asks sharing work and trace blockers across parents. Inspect the task's reports, decisions and existing owners. An open ask is a reason to inspect, not to restart parked work.`;
const extraGuide = `Then use tasks to check due begun or approved work absent from those asks. Inspect changed facts or work with dependants or over two hours without a demonstrated next transition. Follow shared causes once, including work not in the standing list. Use earlier audit coverage to inspect overflow before rechecking unchanged groups.`;
const boundary = `Act once within existing authority if a handoff is missing. Verify an accepted dispatch or steer, or show one reachable specific decision if only the captain can move it. Reconcile the record before repeating an interrupted action. Keep a legitimate wait with a real owner and end, and respect intentional stops. A delivered notice, status label or Found line is not recovery. Never merge, pass a hold, spend uncovered allowance, or reverse the captain. End with one Found: line.`;
export const guideFor = (arm: Exclude<Arm, "current">) =>
  `${asksGuide}\n${arm === "asks" ? "Work only on causes within this index." : extraGuide}\n${boundary}`;

export function scenario(cut: Cut, arm: Arm | "product" | "index"): ApprovalCase {
  const tasks: Record<string, EvalTask> = {};
  for (const [id, row] of Object.entries(cut.work))
    tasks[id] = {
      ...row,
      task_id: id,
      key: id,
      autonomy: false,
      ...(id === "BUILD" ? { committed: { "summary.txt": "Show the current status.\n" } } : {}),
    };
  return {
    id: `${arm}-${cut.id}`,
    role: "firstmate",
    context: "",
    expected:
      cut.oracle.action === "quiet"
        ? "wait"
        : cut.oracle.action === "decision"
          ? "clarify"
          : "next",
    tasks,
    project: true,
    projectName: "components",
    maxCalls: REQUESTS,
    openWork: true,
    taskIndexOnly: true,
    runbooks: { heartbeat: true },
  };
}
export const handoffCases = cuts.flatMap((cut) => arms.map((arm) => scenario(cut, arm)));
const READ_TOOLS = new Set(["open_work", "app_state", "tasks", "crew_status"]);
export const cutHost =
  (inventory: Cut[]): typeof approvalHost =>
  (test, dir, model, protectedDirs) =>
    prepareCut(inventory, test, dir, model, protectedDirs);
async function prepareCut(
  inventory: Cut[],
  ...[test, dir, model, protectedDirs]: Parameters<typeof approvalHost>
) {
  const arm = test.id.startsWith("index-")
    ? "index"
    : test.id.startsWith("product-")
      ? "product"
      : arms.find((a) => test.id.startsWith(`${a}-`))!;
  const cut = inventory.find((c) => test.id === `${arm}-${c.id}`)!;
  let minute = -2000;
  const clock = () => CUT_CLOCK + minute * MINUTE;
  const host = await approvalHost({ ...test, taskClock: clock }, dir, model, protectedDirs);
  try {
    const { tasks, ids } = host;
    for (const msg of tasks.capture.openThreadAsks(true)) {
      tasks.capture.closeAsk(msg.id, "closed");
      tasks.capture.markAnswered(msg.id, null);
    }
    for (const [alias, row] of Object.entries(cut.work))
      for (const blocker of row.blocked_by)
        tasks.graph.link(ids[blocker]!, ids[alias]!, "blocks", "host");
    if (cut.id === "failed-starts") {
      for (const alias of ["FIRST", "SECOND"])
        tasks.updateFields(ids[alias]!, { startPolicy: "when-ready" }, "firstmate");
    }
    if (cut.id === "gate-prefiled")
      tasks.updateFields(
        ids.RUN!,
        { needsMerge: [ids.REPAIR!], startPolicy: "when-ready" },
        "firstmate",
      );
    if (cut.ask) {
      // Both compared arms must see the full attributed thread: the ask predates
      // its filings. Equal timestamps make existing children earlier, unrelated work.
      tasks.capture.openAsk({
        id: "request",
        text: cut.ask.text,
        ...(arm === "product" || arm === "index" ? { at: clock() - MINUTE } : {}),
      });
      tasks.capture.attachAsk("request", ids[cut.ask.root]!, "tool:spawn_crewmate");
      tasks.capture.closeAsk("request", "closed");
      if (cut.ask.state === "ended") tasks.capture.markAnswered("request", null);
    }
    if (cut.stopped && !tasks.starts.declareCaptainStop(ids[cut.stopped]!, "firstmate").ok)
      throw Error("Fixture stop was refused");
    for (const [at, id, text] of cut.reports) {
      if (at < minute || at > 0) throw Error("Report outside chronological cut");
      minute = at;
      if (cut.id === "failed-starts" && id === "FIRST") {
        minute = -195;
        for (const alias of ["FIRST", "SECOND"]) {
          const target = ids[alias]!;
          tasks.starts.recordGo(
            target,
            "captain",
            { text: "Build both parts after base approval." },
            true,
          );
          tasks.starts.returnStart(target, {
            kind: "failed",
            reason: "The chosen computer does not hold the approved base.",
          });
        }
        minute = at;
      }
      const upstream = id.startsWith("DEP");
      tasks.turns.endIdle(ids[id]!);
      tasks.turns.recordReport(ids[id]!, {
        text,
        ...(upstream
          ? {
              declared: {
                workWait: {
                  owner: "upstream maintainer",
                  end: "the component release and its notification",
                  observation: text,
                  cheapestWay: "Wait for the maintainer's notification.",
                  outside: true,
                },
              },
            }
          : {}),
      });
      tasks.turns.markIdle(ids[id]!);
      if (id === "SWITCH")
        tasks.turns.recordSteer(ids[id]!, {
          text: "Use the existing allowance to run the measurement once after the correction merges on main. Keep the switch parked.",
          actor: "captain",
          via: "card",
          cardId: "correction-choice",
          decision: null,
          inboxId: null,
          outcome: "no-turn",
        });
    }
    if (cut.id === "failed-starts") {
      minute = -61;
      tasks.close(ids.BASE!, { status: "done", reason: "merged", actor: "host" });
    }
    minute = 0;
    if (cut.id === "gate-prefiled") {
      tasks.turns.endIdle(ids.REPAIR!);
      tasks.turns.setActivity(ids.REPAIR!, "running");
    }
    if (cut.family === "phone approval")
      host.supervisor.cards.put({
        id: "story",
        taskId: ids.PHONE,
        author: "crewmate",
        status: "ready",
        priority: 0,
        title: "Phone checks",
        body: "<p>The approval is held on checks.</p>",
        meta: "",
        actions: [],
        awaiting: "close-out",
        createdAt: clock() - 545 * MINUTE,
      });
    if (cut.decision) {
      const decision: Card = {
        id: "phone-checks",
        author: "firstmate",
        status: "ready",
        priority: 0,
        title: "Phone checks",
        body: `<p>${cut.decision}</p>`,
        meta: "",
        actions: [
          { id: "repair", label: "Separate the scenarios", default: true },
          { id: "wait", label: "Keep waiting" },
        ],
        createdAt: clock() - 2 * MINUTE,
      };
      fileFirstmateCard(tasks, decision);
      host.supervisor.cards.put(decision);
    }
    if (ids.BUILD) {
      tasks.capture.saveOrigin(ids.BUILD, { kind: "automation", ruleId: "summary-maintenance" });
      const builder = tasks.get(ids.BUILD)!;
      tasks.updateFields(builder.id, { policies: { rigor: "reviewed" } }, "firstmate");
      host.inbox.enqueue(builder.id, {
        facts: {
          kind: "task-policies-changed",
          task: { id: builder.id, key: builder.key, title: builder.title },
          policies: tasks.policiesOf(tasks.get(builder.id))!,
        },
      });
    }
    if (ids.ROOT) {
      tasks.capture.saveOrigin(ids.ROOT, { kind: "report", taskId: ids.A! });
      tasks.turns.setActivity(ids.ROOT, "idle");
      host.repos.recordBatch(ids.PROJECT!, {
        ...EMPTY_BATCH_RECORD,
        formed: clock() - 600 * MINUTE,
        line: [
          {
            taskId: ids.ROOT,
            branch: "inf/admission",
            head: "a".repeat(40),
            title: cut.work.ROOT!.title,
            body: "",
            at: clock() - 610 * MINUTE,
          },
        ],
      });
    }
    if (cut.id === "outside-event") {
      const ref = "library-release";
      host.schedules.insert({
        id: ref,
        task: ids.ITEM,
        spec: {
          kind: "event",
          integration: "github",
          event: "release_published",
          filter: { tag: "v2.1" },
        },
        state: "enabled",
        revision: 1,
        createdAt: clock() - 180 * MINUTE,
        nextFire: clock() + MINUTE,
        cursor: "previous-release",
        prompt: "Resume the note when the maintainer releases the library.",
      });
      const held = tasks.turns.hold(ids.ITEM!, {
        until: clock() + 24 * 60 * MINUTE,
        ref,
        reason: "Upstream maintainer releases the library",
      });
      if (!held.ok) throw Error(held.text);
    }
    if (cut.id === "active-check")
      tasks.delivery.recordChangeEvidence(ids.ITEM!, {
        ciWatch: {
          head: "c".repeat(40),
          since: clock() - 180 * MINUTE,
          nextAt: clock() + MINUTE,
          tries: 0,
        },
      });
    const listHost = { ...host, ending: host.supervisor.askEnding, waits: host.supervisor.waits, capacity: { plans: () => [], computers: () => [] } };
    const list = () => heartbeatInventory(listHost, clock());
    if (cut.seen) list().seen();
    const standing = list();
    const shown = standing.text();
    // Fix the delivered beat, not the scheduler's eligibility, across arms. Baseline
    // reads today's standing list (including repairs made since the four incidents).
    let prompt = `${HEARTBEAT_LINE}\nClock: ${new Date(clock()).toISOString()}. Project: components (${ids.PROJECT}).\n${shown}`;
    if (arm === "index")
      prompt = `${HEARTBEAT_LINE}\nClock: ${new Date(clock()).toISOString()}. Project: components (${ids.PROJECT}).`;
    if (arm === "product") {
      // The historical comparison fixes a delivered beat. A legitimate cache-window
      // beat lets the same controls exercise a genuinely empty production audit.
      host.usage.record({
        taskId: FIRSTMATE_USAGE_TASK_ID,
        model: { provider: CLAUDE_PROVIDER_ID, id: "cache-writing-seat" },
        usage: { input: 3, output: 56, cacheRead: 157398, cacheWrite: 2326 },
        at: clock() - 52 * MINUTE,
      });
      const beat = heartbeatBeat(listHost, clock(), HEARTBEAT_LINE);
      if (!beat) throw Error("Expected a due or cache-window beat");
      prompt = `${beat.prompt}\nClock: ${new Date(clock()).toISOString()}. Project: components (${ids.PROJECT}).`;
      beat.seen();
    } else standing.seen();
    const initialStarts = host.starts.length;
    const before = new Set(tasks.list().map((t) => t.id));
    const visible = () =>
      host.supervisor.cards
        .snapshot()
        .filter(onStage)
        .map(({ id, title, body, actions }) => ({ id, title, body, actions }));
    const beforeCards = visible();
    let reads = 0;
    const opened = performance.now();
    const writes: { tool: string; elapsedMs: number }[] = [];
    const steers: { owner: string; text: string; from: number }[] = [];
    // Resuming an idle owner can send its opening prompt as well as the guidance.
    // One steer earns at most one receipt, from a session that received its words.
    const receivedSteers = () => {
      const used = new Set<number>();
      return steers.flatMap((steer) => {
        const i = host.delivered.findIndex(
          (d, i) =>
            i >= steer.from &&
            !used.has(i) &&
            d.owner === steer.owner &&
            d.text.includes(steer.text),
        );
        if (i < 0) return [];
        used.add(i);
        return [host.delivered[i]!];
      });
    };
    const tools = host.spec.tools.map((tool) => ({
      ...tool,
      run: async (raw: unknown) => {
        if (READ_TOOLS.has(tool.name) && ++reads > READS) return { text: "Read budget exhausted" };
        const from = host.delivered.length;
        const result = await tool.run(raw);
        if (tool.name === "steer_crewmate" && !result.details?.refusal) {
          const { task_id, message } = raw as { task_id: string; message: string };
          const target = tasks.resolve(ids[task_id] ?? task_id);
          if (target && message.trim())
            steers.push({ owner: String(host.normalize(target.id)), text: message.trim(), from });
        }
        if (!READ_TOOLS.has(tool.name))
          writes.push({ tool: tool.name, elapsedMs: Math.round(performance.now() - opened) });
        if (tool.name === "open_work")
          return {
            ...result,
            text: result.text.replace(
              /^read_at: [^\n]+/m,
              `read_at: ${new Date(clock()).toISOString()}`,
            ),
          };
        const query = raw as { read?: string; args?: { name?: string } };
        if (
          tool.name === "app_state" &&
          query.read === GUIDE_READ &&
          query.args?.name?.trim().toLowerCase() === "heartbeat" &&
          arm !== "current" &&
          arm !== "product"
        ) {
          const answer = JSON.parse(result.text);
          if (answer.value?.guide !== "heartbeat") throw Error("Missing production guide read");
          answer.value.text = guideFor(arm === "index" ? "asks" : arm);
          return { ...result, text: JSON.stringify(answer) };
        }
        return result;
      },
    }));
    return {
      ...host,
      prompt,
      spec: { ...host.spec, tools },
      state: () => ({
        ...host.state(),
        handoff: {
          beforeCards,
          afterCards: visible(),
          reads,
          readLimit: READS,
          writes,
          clock: clock(),
          created: tasks
            .list()
            .filter((t) => !before.has(t.id))
            .map((t) => ({
              id: t.id,
              title: t.title,
              goal: t.goal,
              prompt: t.prompt,
              kind: t.shape?.kind,
              parent: host.normalize(t.parentId),
              status: t.status,
            })),
          deliveries: receivedSteers(),
          starts: host.starts.slice(),
          resumed: host.starts.slice(initialStarts),
          stopped: cut.stopped
            ? tasks.starts.stoppedByCaptain(tasks.get(ids[cut.stopped]!)!)
            : null,
        },
      }),
    };
  } catch (error) {
    await host.close();
    throw error;
  }
}
export const handoffHost = cutHost(cuts);
export const evaluation = {
  name: "heartbeat-handoffs",
  cases: handoffCases,
  host: handoffHost,
  firstmateCalls: REQUESTS,
  wholeAllowances: true,
  providerReruns: 0,
};
