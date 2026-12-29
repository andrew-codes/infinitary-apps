import { SHARE_AGREEMENT_SENTENCE } from "@shared/listingShare";
import type { ApiReadMethod, ApiWriteMethod, ForgeApiResponse } from "../forge/api";

/**
 * GitHub as a share reads and writes it, through the app's own github.com
 * sign-in (docs/listing-share.md, "What the click does"). Each answer is read
 * for the few facts a share needs; a status it does not expect throws with
 * GitHub's own words.
 */

type Method = ApiReadMethod | ApiWriteMethod;

export type ShareApi = {
  call: (method: Method, path: string, body?: string) => Promise<ForgeApiResponse>;
};

export class ShareGitHubError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = "ShareGitHubError";
  }
}

export type Account = { id: number; login: string };

export type Repository = {
  id: number;
  fullName: string;
  name: string;
  owner: Account;
  private: boolean;
  defaultBranch: string;
};

export type ListingPull = {
  number: number;
  title: string;
  url: string;
  state: "open" | "closed";
  merged: boolean;
  head: string;
  openedAt: number;
};

export type Comment = { author: Account; body: string };

const PAGE = 100;
/** Pages of one list read at most, so a list that never ends cannot hold a share. */
const PAGES_MAX = 50;

type Json = Record<string, unknown>;

export class ShareGitHub {
  /**
   * Whether a write was asked for, answered or not, a push by `publishShare`
   * among them: a share that stops after one may have left something on GitHub.
   */
  wrote = false;

  constructor(private readonly api: ShareApi) {}

  private async ask(method: Method, path: string, body?: unknown): Promise<ForgeApiResponse> {
    if (method !== "GET") this.wrote = true;
    return this.api.call(method, path, body === undefined ? undefined : JSON.stringify(body));
  }

  private async read<T = Json>(path: string): Promise<T | undefined> {
    const answer = await this.ask("GET", path);
    if (answer.status === 404) return undefined;
    return parsed<T>(answer, "GET", path);
  }

  private async list(path: string): Promise<Json[]> {
    const all: Json[] = [];
    for (let page = 1; page <= PAGES_MAX; page++) {
      const rows =
        (await this.read<Json[]>(
          `${path}${path.includes("?") ? "&" : "?"}per_page=${PAGE}&page=${page}`,
        )) ?? [];
      all.push(...rows);
      if (rows.length < PAGE) return all;
    }
    throw new ShareGitHubError("GitHub's list is longer than the app reads.", 0);
  }

  async account(): Promise<Account> {
    const user = await this.read("/user");
    if (typeof user?.id !== "number" || typeof user.login !== "string")
      throw new ShareGitHubError("GitHub did not say which account this is.", 0);
    return { id: user.id, login: user.login };
  }

  async repository(fullName: string): Promise<Repository | undefined> {
    const row = await this.read(`/repos/${fullName}`);
    return row && repositoryOf(row);
  }

  async repositoryById(id: number): Promise<Repository | undefined> {
    const row = await this.read(`/repositories/${id}`);
    return row && repositoryOf(row);
  }

  async createRepository(name: string, description: string): Promise<Repository> {
    const path = "/user/repos";
    const answer = await this.ask("POST", path, {
      name,
      description,
      private: false,
      has_wiki: false,
      has_projects: false,
      auto_init: false,
    });
    return repositoryOf(parsed(answer, "POST", path));
  }

  /** The account's own fork with only the default branch; GitHub answers the one it already has. */
  async fork(registry: string): Promise<string> {
    const path = `/repos/${registry}/forks`;
    const made = parsed<Json>(
      await this.ask("POST", path, { default_branch_only: true }),
      "POST",
      path,
    );
    return String(made.full_name);
  }

  /** The listing pull requests this branch of the author's fork ever opened, newest first. */
  async pulls(registry: string, author: string, branch: string): Promise<ListingPull[]> {
    const head = encodeURIComponent(`${author}:${branch}`);
    const rows = await this.list(`/repos/${registry}/pulls?state=all&base=registry&head=${head}`);
    return rows
      .filter((row) => (row.head as Json | undefined)?.ref === branch)
      .map(pullOf)
      .sort((a, b) => b.number - a.number);
  }

  async openPull(
    registry: string,
    pull: { title: string; body: string; head: string },
  ): Promise<ListingPull> {
    const path = `/repos/${registry}/pulls`;
    const answer = await this.ask("POST", path, { ...pull, base: "registry" });
    return pullOf(parsed(answer, "POST", path));
  }

  /** The words of a waiting pull request whose listing a newer share replaced. */
  async rewordPull(
    registry: string,
    number: number,
    words: { title: string; body: string },
  ): Promise<void> {
    const path = `/repos/${registry}/pulls/${number}`;
    parsed(await this.ask("PATCH", path, words), "PATCH", path);
  }

  async comments(registry: string, number: number): Promise<Comment[]> {
    const rows = await this.list(`/repos/${registry}/issues/${number}/comments`);
    return rows.map((row) => ({ author: accountOf(row.user), body: String(row.body ?? "") }));
  }

  async comment(registry: string, number: number, body: string): Promise<void> {
    const path = `/repos/${registry}/issues/${number}/comments`;
    parsed(await this.ask("POST", path, { body }), "POST", path);
  }

  /** The agreement's words and version, from the project's own default branch. */
  async agreement(registry: string): Promise<{ version: number; text: string }> {
    const file = await this.read(`/repos/${registry}/contents/CLA.md`);
    const text = Buffer.from(String(file?.content ?? ""), "base64").toString("utf8");
    const version = Number(/^Version (\d+)$/m.exec(text)?.[1]);
    if (!version) throw new ShareGitHubError("The contributor agreement could not be read.", 0);
    return { version, text };
  }

  /**
   * Whether the account accepted this version before, from the project's
   * public record (scripts/contributor-agreement.mjs). The record's own check
   * decides; a record that cannot be read asks the person again, which its
   * check answers without a second entry.
   */
  async accepted(registry: string, account: Account, version: number): Promise<boolean> {
    // i18n-exempt: served to the crewmate as why the share stopped
    const title = "Contributor License Agreement record";
    const query = encodeURIComponent(`repo:${registry} is:issue in:title "${title}"`);
    try {
      const found = await this.read<{ items?: Json[] }>(`/search/issues?q=${query}&per_page=20`);
      const record = (found?.items ?? []).find((row) => row.title === title && row.locked === true);
      if (typeof record?.number !== "number") return false;
      const said = await this.comments(registry, record.number);
      return said.some(({ author, body }) => {
        if (author.login !== "github-actions[bot]") return false;
        const entry = /<!-- contributor-license-agreement:entry (\{.*\}) -->/.exec(body)?.[1];
        try {
          const facts = JSON.parse(entry ?? "null") as Json | null;
          return facts?.id === account.id && facts.version === version;
        } catch {
          return false;
        }
      });
    } catch {
      return false;
    }
  }

  /** The author's acceptance on one pull request, sent once however often it is asked. */
  async accept(registry: string, number: number, account: Account): Promise<void> {
    const said = await this.comments(registry, number);
    if (
      said.some(({ author, body }) => author.id === account.id && body === SHARE_AGREEMENT_SENTENCE)
    )
      return;
    await this.comment(registry, number, SHARE_AGREEMENT_SENTENCE);
  }
}

function parsed<T = Json>(answer: ForgeApiResponse, method: string, path: string): T {
  if (answer.status >= 300) {
    let said = "";
    try {
      const body = JSON.parse(answer.body) as { message?: string; errors?: { message?: string }[] };
      said = [body.message, ...(body.errors ?? []).map((error) => error.message)]
        .filter(Boolean)
        .join(" ");
    } catch {
      // The status alone says what happened.
    }
    const where = path.split("?")[0];
    throw new ShareGitHubError(
      `GitHub answered ${answer.status} to ${method} ${where}${said ? `: ${said}` : ""}`,
      answer.status,
    );
  }
  return JSON.parse(answer.body) as T;
}

function accountOf(value: unknown): Account {
  const row = (value ?? {}) as Json;
  return { id: Number(row.id ?? 0), login: String(row.login ?? "") };
}

function repositoryOf(row: Json): Repository {
  return {
    id: Number(row.id),
    fullName: String(row.full_name),
    name: String(row.name ?? String(row.full_name).split("/")[1]),
    owner: accountOf(row.owner),
    private: row.private === true,
    defaultBranch: String(row.default_branch ?? "main"),
  };
}

function pullOf(row: Json): ListingPull {
  return {
    number: Number(row.number),
    title: String(row.title ?? ""),
    url: String(row.html_url),
    state: row.state === "open" ? "open" : "closed",
    merged: typeof row.merged_at === "string" || row.merged === true,
    head: String((row.head as Json | undefined)?.sha ?? ""),
    openedAt: Date.parse(String(row.created_at ?? "")) || 0,
  };
}
