import type { Scenario } from "../mockProvider";
import { isTaskRequest } from "../providerRequest";

export const FILED_REPAIR_TITLE = "Fix the unit tests batch 31 is held on";

/** INF-19750: the crewmate of a repair the first mate files goes on working, reporting nothing. */
export const filedRepair: Scenario =
  () =>
  ({ body, isFirstmate }) =>
    !isFirstmate && isTaskRequest(body, FILED_REPAIR_TITLE) ? { held: true } : undefined;
