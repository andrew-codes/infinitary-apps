import { setImmediate } from "node:timers";

/** The pieces waiting for a turn, first asked first. */
const line = new Set<() => void>();
let moving = false;

/** A turn that has already run this long, in ms, holds other work: a due board push, say. */
const SHARED_TURN_MS = 5;
/** The most turns in a row a piece leaves to such work, so a loop that stays busy cannot hold a close open. */
const MOST_TURNS_LEFT = 20;

/**
 * Runs `run` on a turn of the event loop that no other piece asked for here
 * shares, past every timer due when it was asked for; answers how to call it
 * off. The parts of a task's close wait on short timers, and a busy computer
 * makes those late together. A timer and then an immediate each does not hold
 * the parts apart there: the new timers come due while the late ones still
 * run, and Node runs every immediate they set in one go. So the parts form
 * one line, and between two of them the loop runs the timers due by then, the
 * freeze recorder's beat among them (`docs/freeze-recorder.md`, "A task's
 * close"). A piece whose turn already ran other work takes the next one.
 */
export function runOnOwnTurn(run: () => void): () => void {
  const piece = () => run();
  line.add(piece);
  if (!moving) {
    moving = true;
    moveOn();
  }
  return () => {
    line.delete(piece);
  };
}

/** `runOnOwnTurn` as a wait: what follows it starts on that turn. */
export function takeOwnTurn(): Promise<void> {
  return new Promise((resolve) => {
    runOnOwnTurn(resolve);
  });
}

function moveOn(left = 0): void {
  // The first immediate still belongs to the turn of the timers that asked;
  // the second runs a turn later, once the timers due by then have run.
  setImmediate(() => {
    const from = performance.now();
    setImmediate(() => {
      const [piece] = line;
      if (!piece) {
        moving = false;
        return;
      }
      if (left < MOST_TURNS_LEFT && performance.now() - from >= SHARED_TURN_MS) {
        moveOn(left + 1);
        return;
      }
      line.delete(piece);
      // Before the piece runs, so one that throws leaves the next its turn.
      moveOn();
      piece();
    });
  });
}
