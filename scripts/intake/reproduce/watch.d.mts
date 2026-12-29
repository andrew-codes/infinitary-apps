export function readLog(path: string): unknown;
export function pause(input: {
  repository: string;
  token: string;
  workflow: string;
  run: string;
  fetchImpl?: (url: string, init: { method: string; headers: Record<string, string> }) => Promise<{ ok: boolean; status: number; json?: () => Promise<unknown> }>;
}): Promise<void>;
