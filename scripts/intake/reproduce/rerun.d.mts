export const SEEN_EXIT: number;
export const RERUN_TIMEOUT_MS: number;
export function folderProblem(folder: string): string | null;
export function sawFailure(ran: { code: number | null; output: string; failureLine: unknown }): boolean;
export function rerun(input: { folder: string; app: string; env?: NodeJS.ProcessEnv; timeout?: number }): Promise<{ code: number | null; output: string }>;
