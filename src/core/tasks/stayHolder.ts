import { AsyncLocalStorage } from "node:async_hooks";
import { atDoor, STAY_ACTORS, type StayActor, type StayDoorAnswer } from "@shared/stayDoors";
import type { StayHold, StayTaker } from "@shared/workStay";
import { KeyedTurns } from "../keyedTurns";
import type { TaskPlacement } from "./taskPlacement";

/** One run of what holds a task's stay: `live` until it ends, which `over` waits for. */
type Holder = { readonly taskId: string; live: boolean; readonly over: Promise<void> };

/**
 * The home's holder of each task's stay (docs/helper/stay-holder.md): the one
 * place every door asks (`door`), and the queue, per task, that an actor whose
 * row says `queue` waits in behind what took the stay (`enter`). The stay's
 * state itself is the task record's (`TaskPlacement.stayHold`), written by
 * `take` and by the steps that give it back or end it; each of those calls
 * `settle`, which lets the queue go once the stay is no longer ending.
 */
export class StayHolder {
  private readonly turns = new KeyedTurns();
  /** Each ending stay's release, which its queue's first slot waits on; settled by `settle`. */
  private readonly gates = new Map<string, () => void>();
  /** The task whose stay's holder runs the code under way, so its own steps pass their doors (`asHolder`). */
  private readonly holding = new AsyncLocalStorage<Holder>();
  /** Each task's run that took its stay (`asHolder`), until its last step: those after a move's commit too. */
  private readonly runs = new Map<string, Holder>();

  constructor(private readonly placement: Pick<TaskPlacement, "stayHold" | "takeStay">) {}

  hold(taskId: string): StayHold {
    return this.placement.stayHold(taskId);
  }

  /**
   * What `actor` meets at its door for the task now (`atDoor`). What holds
   * the stay passes the doors of its own ending stay whose rows say
   * `holder`: the working copy is the move's to pack, carry and undo and the
   * close's to save. Any other actor its steps reach, such as an account
   * switch a listener starts, meets the door as any other caller does, and
   * so does a close once a move's stay is open again.
   */
  door(taskId: string, actor: StayActor): StayDoorAnswer {
    const hold = this.hold(taskId);
    const holder = this.holding.getStore();
    const own = "holder" in STAY_ACTORS[actor] && holder?.live && holder.taskId === taskId;
    if (hold.state === "ending" && own) return { kind: "pass" };
    // A landed move still reopens the task and retires the copy it left: a
    // close before that would leave the copy there. The move's own context
    // does not pass: the turn and the conversation it starts there keep that
    // context, and their failure closes the task. So no step of a move may
    // await a close of its task, which would wait for that step.
    if (actor === "close" && hold.state === "open" && this.runs.has(taskId))
      return atDoor(taskId, { ...hold, state: "ending", taker: "move" }, actor);
    return atDoor(taskId, hold, actor);
  }

  /**
   * Passes the door, waiting behind what took the stay while the actor's
   * row says it queues (`KeyedTurns`, per task), and answers the door once
   * it no longer says wait: `pass`, or the refusal of a stay that ended or
   * of a row that drops.
   */
  async enter(taskId: string, actor: StayActor): Promise<StayDoorAnswer> {
    for (;;) {
      const answer = this.door(taskId, actor);
      if (answer.kind !== "wait") return answer;
      if (this.hold(taskId).state === "open") {
        await this.runs.get(taskId)?.over;
        continue;
      }
      // A stay saved ending, as a restart finds one, has no slot yet: its
      // release is whichever step gives it back or ends it.
      if (!this.gates.has(taskId)) this.gate(taskId);
      await this.turns.run(taskId, async () => {});
    }
  }

  /** `taker` takes the task's stay (`TaskPlacement.takeStay`); true when it was open and is taken now. */
  take(taskId: string, taker: StayTaker): boolean {
    if (!this.placement.takeStay(taskId, taker)) return false;
    this.gate(taskId);
    const holder = this.holding.getStore();
    if (holder?.live && holder.taskId === taskId) this.runs.set(taskId, holder);
    return true;
  }

  /**
   * The stay's state may have changed: once it is no longer ending, every
   * actor queued behind what took it goes on, each asking its door again.
   */
  settle(taskId: string): void {
    if (this.hold(taskId).state === "ending") return;
    const release = this.gates.get(taskId);
    this.gates.delete(taskId);
    release?.();
  }

  /**
   * Runs `run` as what takes or holds the task's stay - its move, its close
   * - whose own steps pass the doors of the stay it holds whose rows say
   * `holder` (`door`). That ends with `run`: a conversation it opened keeps
   * its async context, and passes no later holder's doors by it.
   */
  async asHolder<T>(taskId: string, run: () => Promise<T>): Promise<T> {
    let ended: () => void = () => {};
    const over = new Promise<void>((resolve) => {
      ended = resolve;
    });
    const holder: Holder = { taskId, live: true, over };
    try {
      return await this.holding.run(holder, run);
    } finally {
      holder.live = false;
      if (this.runs.get(taskId) === holder) this.runs.delete(taskId);
      ended();
    }
  }

  private gate(taskId: string): void {
    if (this.gates.has(taskId)) return;
    let release: () => void = () => {};
    const released = new Promise<void>((resolve) => {
      release = resolve;
    });
    this.gates.set(taskId, release);
    void this.turns.run(taskId, () => released);
  }
}
