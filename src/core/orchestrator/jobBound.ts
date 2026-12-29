/** A background job counts as moving for a turn's own wall-clock bound and no longer. */
export const JOB_BOUND_MS = 2 * 60 * 60 * 1000;
/** How long after its turn ended a crewmate is asked about a job it left running (INF-1244, INF-19876). */
export const JOB_ASK_MS = 15 * 60 * 1000;
