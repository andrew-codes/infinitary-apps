type RetryOptions = {
  github: unknown;
  context: { repo: { owner: string; repo: string }; runId: number };
  core: { notice(message: string): void; setOutput(name: string, value: string): void };
  attempt: number;
};

export function planMacRetry(options: RetryOptions): Promise<void>;

export function planCutMacRetry(options: RetryOptions & { trigger: string; secondTries?: boolean }): Promise<void>;

export function recordMacRecovery(options: {
  github: unknown;
  context: { repo: { owner: string; repo: string }; runId: number };
  core: { notice(message: string): void };
  attempt: number;
  replaced: number[];
}): Promise<void>;
