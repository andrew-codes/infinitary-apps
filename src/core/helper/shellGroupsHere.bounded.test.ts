import { afterEach, describe, expect, it } from "vitest";
import { fakeSessionFactory } from "../../../tests/helpers/fakeSession";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { ShellGroups } from "../placed/shellGroups";
import { PlacedTasks } from "./placedTasks";
import { SessionHost } from "./sessionHost";

/**
 * Formal verification, bounded check (INF-17279's report, piece 2;
 * docs/axi-commands.md, "Never the crew's"): on a computer that runs work, a
 * crewmate shell's group stays the crew's until its task closes, and is then
 * forgotten. Only a clean-up order says the task closed, since the home sends
 * one for no other task: a close there alone may be a move, whose task is
 * still open on another computer.
 *
 * Every sequence of `BOUND` events runs on one real `SessionHost`, one after
 * the other, so each also starts from what the last one left. After every
 * event the groups kept are compared with those the events alone leave, for
 * the task and for a second one that stays open throughout.
 */
const BOUND = 3;
const TASK = "task-hull";
const OTHER = "task-keel";
const OTHER_SHELL = 59297;
const SPEC = {
  binding: { backend: "claude" },
  thinking: { level: "off" },
  tools: [],
  appCommandTool: true,
  instructions: "Build the hull.",
};

let host: SessionHost | undefined;
afterEach(() => host?.close());

describe("a crewmate shell's group on a computer that runs work", () => {
  it(`stays the crew's until its task's clean-up, in every order of ${BOUND} commands and orders`, async () => {
    const groups = new ShellGroups();
    const at = new SessionHost({
      tasks: new PlacedTasks(scratchDir("groups-helper-")),
      factories: { claude: fakeSessionFactory("claude") },
      bind: async () => ({ backend: "claude", accountId: "test-account" }),
      ask: async () => ({}),
      shellGroups: groups,
    });
    host = at;
    let orders = 0;
    let shell = 60000;
    let stay = 1;
    groups.add(OTHER_SHELL, OTHER);

    // What the events alone say: the task's groups, and whether its conversation here is closed.
    let kept: number[] = [];
    let closed = false;
    const order = () => ({ orderId: `order-${++orders}`, task: TASK, stay });
    const cleanUp = async (channel: "inf:session:clean-temp" | "inf:session:clean-files") => {
      const answered = at.answer(channel, [order()]);
      if (closed) {
        await answered;
        kept = [];
      } else await expect(answered).rejects.toThrow("not closed here yet");
    };
    const events: Record<string, () => Promise<unknown>> = {
      "command runs": async () => {
        groups.add(++shell, TASK);
        kept.push(shell);
      },
      "conversation closes": async () => {
        await at.answer("inf:session:close", [order()]);
        closed = true;
      },
      "temporary folder cleaned": () => cleanUp("inf:session:clean-temp"),
      "files cleaned": () => cleanUp("inf:session:clean-files"),
      "comes back in a later stay": async () => {
        stay += 1;
        await at.answer("inf:session:open", [{ ...order(), spec: SPEC }]);
        closed = false;
      },
    };
    const names = Object.keys(events);
    let cases = 0;
    let forgot = 0;
    let broken: string | undefined;
    for (let nth = 0; nth < names.length ** BOUND; nth += 1) {
      cases += 1;
      const sequence = Array.from(
        { length: BOUND },
        (_, place) => names[Math.floor(nth / names.length ** place) % names.length] as string,
      );
      for (const name of sequence) {
        const had = [...kept];
        await events[name]?.();
        const gone = had.filter((group) => !kept.includes(group));
        forgot += gone.length;
        const wrong =
          kept.some((group) => groups.of(group)?.owner !== TASK) ||
          gone.some((group) => groups.of(group) !== undefined) ||
          groups.of(OTHER_SHELL)?.owner !== OTHER;
        if (wrong) broken ??= `${sequence.join(", ")}: after ${name}`;
      }
    }
    expect(broken).toBeUndefined();
    expect(cases).toBe(names.length ** BOUND);
    expect(forgot).toBeGreaterThan(0);
  });
});
