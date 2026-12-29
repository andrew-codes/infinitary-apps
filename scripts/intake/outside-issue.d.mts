export type App = "iPhone" | "Android";
export type IssueLine = { number: number; part: number | null; of: number | null; app: App | null };
export type WorkLine = Omit<IssueLine, "number"> & { commit: string; committedAt: string };
export type Work = { lines: WorkLine[]; broken: boolean };
export function readOutsideIssueLines(message: string | null | undefined): { lines: IssueLine[]; broken: number[] };
export function isComplete(lines: readonly Pick<IssueLine, "part" | "of">[]): boolean;
export function outsideIssueWork(options?: { cwd?: string; ref?: string }): Map<number, Work>;
