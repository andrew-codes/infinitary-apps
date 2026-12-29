import type { SqlAnswer } from "@shared/personal/contracts";
import type { SqlRequest } from "@shared/sql";
import type { SqlForm } from "./sqlEngine";

/**
 * The tasks whose words an agents' query holds back (`READER_HOLD`), and the
 * mark of the record they were worked out from (`agentHeldMark`).
 */
export type AgentHolds = { held: Record<string, number>; mark: string };

/**
 * The core to the query process: open once, then one query at a time. An
 * agents' query carries its holds.
 */
export type SqlParentMessage =
  | { type: "open"; path: string; form?: SqlForm }
  | { type: "query"; id: number; request: SqlRequest; holds?: AgentHolds };

export type SqlChildMessage =
  | { type: "ready" }
  | { type: "failed"; message: string }
  | { type: "answer"; id: number; answer: SqlAnswer }
  /** The record moved past the holds' mark before the query's read began. */
  | { type: "stale"; id: number }
  | { type: "error"; id: number; message: string };
