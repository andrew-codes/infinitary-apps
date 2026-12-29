import type { HomeRead } from "../browserFreshHome";
import stack, { asked as threads } from "./focus-recovery-stack";

/** The notes' threads, and what the phone's Settings pages read. */
export const asked: HomeRead[] = threads;

/** The same three notes the focus test stacks. */
export default stack;
