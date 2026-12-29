import { join } from "node:path";
import { PROTOCOL_VERSION } from "@shared/ipc";
import { type PlacedRosterTask, type PlacedState, workOrders } from "@shared/work";
import { describe, expect, it } from "vitest";
import { computerSelectors } from "../../../tests/helpers/accountSelectors";
import { freshDatabase } from "../../../tests/helpers/database";
import { fakeBinding } from "../../../tests/helpers/fakeSession";
import { DeviceOutOfReachError } from "../connection/connection";
import { crewmateSessionSpec } from "../orchestrator/crewSession";
import { appPathsFor } from "../paths";
import { PI_CONTROL_PROFILE } from "../pi/controlProfile";
import type { ModelSession } from "../session/session";
import { seedTask } from "../tasks/seedTask";
import { TaskService } from "../tasks/taskService";
import { parseAccountKey } from "./accountKeys";
import { PlacedSessions } from "./placedSessions";
import { WorkDevices } from "./workDevices";

/**
 * The rule (docs/helper.md, "Its own sign-ins"): while a computer that runs
 * work is in reach, in any order of switches to another of its accounts,
 * resumes, let-gos, contacts and switches a dropped connection cut off, the
 * account the home reads for a task there (`accountOf`) is the one the task's
 * conversation is bound to there. Its source is a defect: after a run-out
 * switch moved a conversation and the home let it go, the home read the
 * roster row from the contact's start, which still named the spent account,
 * so the run-out switch fired again at every message.
 *
 * Bounded: every order of four steps, read after each step that leaves the
 * computer in reach, so every shorter order is read too, from a contact
 * whose roster finds the conversation open there and from one that finds it
 * closed. The home is the real `PlacedSessions`; the computer answers its
 * orders at the connection in the contract's shapes (src/shared/work.ts) and
 * binds the account an open names.
 */

const THERE = "work-computer";
const MODEL = { provider: "anthropic-claude", id: "claude-fable-5-2" };

/** Two of that computer's own Claude accounts, by their ids there; the first ran out. */
const ACCOUNTS = ["acct_e4845125", "acct_7b1d90c3"] as const;

/**
 * `switch` lets go of the conversation and opens it on the other account;
 * `lost switch` does the same, but the connection drops after that computer
 * bound the account and before its answer arrives; `resume` opens a
 * conversation the home let go; `contact` is the connection going and
 * coming back, which reads that computer's roster.
 */
type Step = "switch" | "lost switch" | "resume" | "let go" | "contact";
const STEPS: readonly Step[] = ["switch", "lost switch", "resume", "let go", "contact"];
const LENGTH = 4;

function orders(length: number): Step[][] {
  if (length === 0) return [[]];
  return orders(length - 1).flatMap((order) => STEPS.map((step) => [...order, step]));
}

/** The computer that runs work, as the home's orders reach it. */
function computer(task: string, startsOpen: boolean) {
  let bound: string = ACCOUNTS[0];
  let open = startsOpen;
  let opened = 0;
  let losing = false;
  const state = (): PlacedState => ({
    sessionId: `session-${opened}`,
    backend: "pi",
    controlProfile: PI_CONTROL_PROFILE,
    streaming: false,
    accountId: bound,
  });
  const row = (): PlacedRosterTask => ({
    task,
    open,
    closed: false,
    seq: 0,
    ...(open ? { state: state() } : {}),
    accountId: bound,
  });
  return {
    bound: () => bound,
    other: () => ACCOUNTS.find((account) => account !== bound),
    loseNextOpen: () => {
      losing = true;
    },
    answer(channel: string, args: unknown): Promise<unknown> {
      if (channel === "inf:session:roster")
        return Promise.resolve(
          workOrders["inf:session:roster"].response.parse({
            tasksDir: join("/there", "tasks"),
            tasks: [row()],
          }),
        );
      if (channel === "inf:session:open") {
        const [{ spec }] = workOrders["inf:session:open"].request.parse(args);
        // An open that names no account keeps the one the conversation last ran on there.
        if (spec.binding.accountId) bound = spec.binding.accountId;
        open = true;
        opened += 1;
        if (losing) {
          losing = false;
          return Promise.reject(new DeviceOutOfReachError());
        }
        return Promise.resolve(workOrders["inf:session:open"].response.parse({ state: state() }));
      }
      if (channel === "inf:session:detach") {
        open = false;
        return Promise.resolve(
          workOrders["inf:session:detach"].response.parse({ ok: true, letGo: true }),
        );
      }
      // The record's copy and the rest go unanswered: none moves the account.
      return new Promise(() => {});
    },
  };
}

async function settle(): Promise<void> {
  for (let turn = 0; turn < 5; turn += 1) await new Promise((resolve) => setImmediate(resolve));
}

/** Each read, after the order's steps so far, that named another account than the conversation is bound to there. */
async function misreads(order: readonly Step[], startsOpen: boolean): Promise<string[]> {
  const task = "t-skill-packs";
  const paths = appPathsFor("/nowhere/infinitary-placed-account-of");
  const db = freshDatabase();
  const tasks = new TaskService({ db, now: () => Date.now() });
  seedTask(tasks, { id: task, title: "Skill packs", status: "running", deviceId: THERE });
  const there = computer(task, startsOpen);
  const devices = new WorkDevices();
  let contact: (heard: { deviceId: string; contact: "in-reach" | "gone" }) => void = () => {};
  devices.attach({
    ask: (_deviceId, channel, args) => there.answer(channel, args),
    onWorkDevice: (listener) => {
      contact = listener;
      return () => {};
    },
    onViewDevice: () => () => {},
    welcomedNow: () => ({
      versions: [
        [THERE, { contract: PROTOCOL_VERSION, takesWork: true, changes: ["app-command-tool"] }],
      ],
      work: [],
      views: [],
    }),
  });
  const accountSelectors = computerSelectors(() => null);
  const placed = new PlacedSessions({
    selectors: () => accountSelectors,
    tasks,
    paths,
    devices,
    profiles: { pi: PI_CONTROL_PROFILE },
    deviceName: () => "Work computer",
    projectName: () => undefined,
    broadcastEvent: () => {},
    now: () => Date.now(),
    log: () => {},
  });
  const factory = placed.factories(THERE)?.pi;
  if (!factory) throw new Error("no factory for that computer");
  let held: ModelSession | undefined;
  // Out of reach, or dropped on the way, nothing opens: the crew's lane waits for that computer.
  const open = async (accountId: string | undefined) => {
    held = await factory
      .open(
        crewmateSessionSpec(
          paths,
          {
            taskId: task,
            machineId: THERE,
            cwd: `/there/${task}`,
            model: MODEL,
            appCommandTool: true,
          },
          fakeBinding(accountId),
        ),
      )
      .catch((caught: unknown) => {
        if (caught instanceof DeviceOutOfReachError) return undefined;
        throw caught;
      });
  };
  const letGo = () => {
    held?.dispose();
    held = undefined;
  };
  const wrong: string[] = [];
  // Out of reach, the home holds no roster, and reads only a conversation it still holds.
  const look = (done: readonly Step[]) => {
    if (!devices.inReach(THERE)) return;
    const reads = placed.accountOf(THERE, task);
    const holds = `${there.bound()}@${THERE}`;
    if (reads !== holds)
      wrong.push(`${["start", ...done].join(" > ")}: read ${reads}, holds ${holds}`);
  };
  try {
    contact({ deviceId: THERE, contact: "in-reach" });
    await settle();
    look([]);
    for (const [index, step] of order.entries()) {
      if (step === "switch") {
        letGo();
        await open(there.other());
      } else if (step === "lost switch") {
        letGo();
        if (devices.inReach(THERE)) {
          there.loseNextOpen();
          await open(there.other());
          contact({ deviceId: THERE, contact: "gone" });
        }
      } else if (step === "resume") {
        // A resume keeps the account the home reads it last ran on (`CrewSessions.accountThere`).
        const ranOn = placed.accountOf(THERE, task);
        if (!held) await open(ranOn ? parseAccountKey(ranOn)?.accountId : undefined);
      } else if (step === "let go") letGo();
      else {
        contact({ deviceId: THERE, contact: "gone" });
        contact({ deviceId: THERE, contact: "in-reach" });
        await settle();
      }
      look(order.slice(0, index + 1));
    }
  } finally {
    letGo();
    db.close();
  }
  return wrong;
}

describe("the account the home reads for a task on a computer that runs work", () => {
  describe.each([
    ["finds the conversation open there", true],
    ["finds it closed there", false],
  ])("from a contact whose roster %s", (_where, startsOpen) => {
    it.each(STEPS)(
      `is the one its conversation is bound to there, in every order of ${LENGTH} steps starting with %s`,
      async (first) => {
        const wrong: string[] = [];
        for (const rest of orders(LENGTH - 1))
          for (const line of await misreads([first, ...rest], startsOpen))
            if (!wrong.includes(line)) wrong.push(line);
        expect(wrong).toEqual([]);
      },
    );
  });
});
