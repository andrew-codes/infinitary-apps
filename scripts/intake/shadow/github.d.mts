export type GitHubReader = {
  readonly calls: number;
  // biome-ignore lint/suspicious/noExplicitAny: GitHub's answers are its own JSON.
  read(path: string): Promise<any>;
  // biome-ignore lint/suspicious/noExplicitAny: GitHub's answers are its own JSON.
  readAll(path: string, options?: { key?: string; maxPages?: number }): Promise<any[]>;
};
export function gitHubReader(options: { repository?: string; token?: string; fetchImpl?: typeof fetch }): GitHubReader;
