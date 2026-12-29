import { type FmEvent, PROGRESS_TOOL_NAMES } from "@shared/events";

/** The progress a shortening of the conversation reports itself by, as Pi's does. */
const [FOLD_TOOL] = PROGRESS_TOOL_NAMES;

/** The client's own shortening of a rolling session's conversation, told as progress. */
export class ClaudeFoldProgress {
  /**
   * Where the client's own shortening of the conversation stands: running
   * from its compacting status, ended once one of its two end signals (the
   * status's result or the compact boundary) is heard and until the other.
   */
  private folding: "idle" | "running" | "ended" = "idle";

  constructor(
    private readonly taskId: string,
    private readonly emit: (event: FmEvent) => void,
  ) {}

  /**
   * The client's status says when it starts shortening the conversation
   * (`compacting`) and when it stops (another status, with or without a
   * result). Reported the way Pi reports its own: as the shortening's
   * progress.
   */
  status(record: { status?: unknown; compact_result?: unknown }): void {
    if (record.status === "compacting") {
      if (this.folding !== "running") this.progress("start");
      this.folding = "running";
      return;
    }
    if (this.folding === "running") {
      this.progress("end", record.compact_result === "failed");
      this.folding = "ended";
    } else if (this.folding === "ended" && record.compact_result !== undefined) {
      this.folding = "idle";
    }
  }

  private progress(edge: "start" | "end", failed = false): void {
    const callId = `${this.taskId}:compaction`;
    if (edge === "start")
      this.emit({ type: "tool_start", taskId: this.taskId, callId, toolName: FOLD_TOOL });
    else
      this.emit({
        type: "tool_end",
        taskId: this.taskId,
        callId,
        toolName: FOLD_TOOL,
        isError: failed,
      });
  }

  /**
   * A boundary ends a running shortening; one heard with no start is
   * reported as a start and an end together, so it still shows.
   */
  boundary(): void {
    if (this.folding === "ended") {
      this.folding = "idle";
      return;
    }
    if (this.folding === "idle") this.progress("start");
    this.progress("end");
    this.folding = "ended";
  }
}
