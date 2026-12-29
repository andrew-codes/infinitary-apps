import { callers } from "../../helpers/readRecorder.ts";

/** Stands where a shared helper reads a file: the recorder looks at the stack from here. */
export const readForCaller = () => callers();
