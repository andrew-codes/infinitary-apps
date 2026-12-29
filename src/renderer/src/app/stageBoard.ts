import type { TaskBoard } from "@shared/tasks";
import type { ReadExecutor } from "../plugins/reads/executor";

/**
 * The board the stage follows: the first one it holds seats the crew, and
 * each one after moves them. It is the read the Tasks panel and the crew's
 * names share (`tasks.board` without its closed rows), so a window's start
 * asks the first mate for the board once, whichever of them subscribes
 * first: on a record the captain's size each board read costs the first
 * mate's main thread a build and a serialization, and the start's separate
 * seating read was answered on the same turn as the shared one (INF-16804).
 */
export function followStageBoard(
  executor: Pick<ReadExecutor, "subscribe">,
  stage: { seat: (board: TaskBoard) => void; move: (board: TaskBoard) => void },
): () => void {
  let seated = false;
  return executor.subscribe(
    "tasks.board",
    { closed: false },
    {
      onValue: (value) => {
        const board = value as TaskBoard;
        if (seated) {
          stage.move(board);
          return;
        }
        seated = true;
        stage.seat(board);
      },
      onError: () => {},
    },
  );
}
