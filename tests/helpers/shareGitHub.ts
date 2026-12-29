import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { entryComment, RECORD_TITLE } from "../../scripts/contributor-agreement.mjs";
import type { ForgeApiResponse } from "../../src/core/forge/api";
import type { Listing } from "../../src/shared/listings";

/**
 * GitHub as a share reaches it (docs/listing-share.md): bare repositories on
 * disk behind git's own `insteadOf`, and the few REST answers a share asks
 * for, in GitHub's own shapes. A write may be stopped before it lands or
 * after it lands with its answer lost, as a dropped connection does.
 */

export const AUTHOR = { id: 583231, login: "octocat" };
export const REGISTRY = "infinitary-labs/infinitary-apps";
/** The locked issue that holds who accepted the agreement. */
const RECORD = 7;
const BOT = { id: 41898282, login: "github-actions[bot]" };

type Repo = { id: number; private: boolean; owner: { id: number; login: string }; fork?: string };
export type StandInPull = {
  number: number;
  title: string;
  body: string;
  head: string;
  owner: string;
  state: "open" | "closed";
  merged: boolean;
  createdAt: string;
};
type Answer = { status: number; body: unknown };

export class ShareGitHubStandIn {
  readonly repos = new Map<string, Repo>();
  readonly pulls: StandInPull[] = [];
  readonly comments: { issue: number; user: { id: number; login: string }; body: string }[] = [];
  /** Every write that landed, in order, as `METHOD /path`. */
  readonly landed: string[] = [];
  /** The write to stop, counted from 0 over every write asked for, and on which side of landing. */
  stop: { at: number; when: "before" | "after" } | undefined;
  asked = 0;
  /** How many reads still answer before the connection drops for reads too. */
  readsLeft = Number.POSITIVE_INFINITY;
  private numbers = 1000;

  constructor(
    readonly root: string,
    readonly now: () => number = Date.now,
    readonly author = AUTHOR,
  ) {
    // A copied folder already holds its registry, so a test can prepare one and copy it for each case.
    const prepared = existsSync(this.dir(REGISTRY));
    this.make(REGISTRY, { id: 1, login: "infinitary-labs" });
    if (prepared) return;
    this.commit(REGISTRY, "main", {
      "CLA.md": "# Contributor License Agreement\n\nVersion 1\n\nWords.\n",
    });
    this.commit(REGISTRY, "registry", {
      "index.json": '{\n  "version": 1,\n  "listings": []\n}\n',
    });
  }

  /** Where git goes for `https://github.com/`: a git config a test or an app names as its global one. */
  gitConfig(): string {
    const file = join(this.root, "gitconfig");
    writeFileSync(file, `[url "file://${this.root}/"]\n\tinsteadOf = https://github.com/\n`);
    return file;
  }

  dir(fullName: string): string {
    return join(this.root, `${fullName}.git`);
  }

  git(fullName: string, ...args: string[]): string {
    return execFileSync("git", args, {
      cwd: this.dir(fullName),
      encoding: "utf8",
      env: {
        PATH: process.env.PATH,
        GIT_CONFIG_GLOBAL: "/dev/null",
        GIT_CONFIG_NOSYSTEM: "1",
        GIT_AUTHOR_NAME: "octo",
        GIT_AUTHOR_EMAIL: "octo@example.com",
        GIT_COMMITTER_NAME: "octo",
        GIT_COMMITTER_EMAIL: "octo@example.com",
      },
    }).trim();
  }

  make(fullName: string, owner: { id: number; login: string }, more: Partial<Repo> = {}): Repo {
    if (!existsSync(this.dir(fullName))) {
      mkdirSync(this.dir(fullName), { recursive: true });
      this.git(fullName, "init", "--quiet", "--bare", "--initial-branch=main", ".");
    }
    const repo = { id: ++this.numbers, private: false, owner, ...more };
    this.repos.set(fullName.toLowerCase(), repo);
    return repo;
  }

  /** Its owner renaming a repository, which keeps its number. */
  rename(from: string, to: string): void {
    renameSync(this.dir(from), this.dir(to));
    this.repos.set(to.toLowerCase(), this.repos.get(from.toLowerCase()) as Repo);
    this.repos.delete(from.toLowerCase());
  }

  /** One commit on a branch holding exactly these files beside the branch's own. */
  commit(fullName: string, branch: string, files: Record<string, string>): string {
    const work = mkdtempSync(join(this.root, "work-"));
    try {
      for (const [path, text] of Object.entries(files)) {
        mkdirSync(join(work, path, ".."), { recursive: true });
        writeFileSync(join(work, path), text);
      }
      const at = ["--work-tree", work];
      const held = this.branches(fullName).has(branch);
      this.git(fullName, "read-tree", ...(held ? [branch] : ["--empty"]));
      this.git(fullName, ...at, "add", "--", ...Object.keys(files));
      const tree = this.git(fullName, "write-tree");
      const parent = held ? ["-p", this.git(fullName, "rev-parse", branch)] : [];
      const commit = this.git(fullName, "commit-tree", tree, ...parent, "-m", "stand-in");
      this.git(fullName, "update-ref", `refs/heads/${branch}`, commit);
      return commit;
    } finally {
      rmSync(work, { recursive: true, force: true });
    }
  }

  branches(fullName: string): Map<string, string> {
    const said = this.git(fullName, "for-each-ref", "--format=%(refname:short) %(objectname)");
    return new Map(
      said
        .split("\n")
        .filter(Boolean)
        .map((line) => line.split(" ") as [string, string])
        .filter(([ref]) => !ref.startsWith("refs/")),
    );
  }

  /** The files of a commit, by path. */
  files(fullName: string, at: string): Record<string, string> {
    const paths = this.git(fullName, "ls-tree", "-r", "--name-only", at)
      .split("\n")
      .filter(Boolean);
    return Object.fromEntries(
      paths.map((path) => [
        path,
        execFileSync("git", ["cat-file", "blob", `${at}:${path}`], {
          cwd: this.dir(fullName),
          encoding: "utf8",
        }),
      ]),
    );
  }

  /** The registry's workflow accepting a pull request: its listing lands on the registry branch. */
  accept(number: number): Listing {
    const pull = this.pull(number);
    const files = this.files(`${pull.owner}/infinitary-apps`, pull.head);
    const [path] = Object.keys(files).filter((name) => name.startsWith("listings/"));
    if (!path) throw new Error("the pull request holds no listing");
    this.commit(REGISTRY, "registry", { [path]: files[path] as string });
    pull.state = "closed";
    pull.merged = true;
    return JSON.parse(files[path] as string) as Listing;
  }

  refuse(number: number, words: string): void {
    this.pull(number).state = "closed";
    this.say(number, words);
  }

  /** The agreement's own check writing one account's acceptance to its record. */
  recordAcceptance(entry: { id: number; login: string; version: number; pull: number }): void {
    const at = new Date(this.now()).toISOString();
    const link = `https://github.com/${REGISTRY}/pull/${entry.pull}#issuecomment-1`;
    this.comments.push({ issue: RECORD, user: BOT, body: entryComment({ ...entry, link, at }) });
  }

  say(number: number, words: string): void {
    this.comments.push({
      issue: number,
      user: BOT,
      body: `<!-- registry-listing -->\n${words}`,
    });
  }

  pull(number: number): StandInPull {
    const pull = this.pulls.find((one) => one.number === number);
    if (!pull) throw new Error(`no pull request ${number}`);
    return pull;
  }

  readonly call = async (
    method: string,
    path: string,
    body?: string,
  ): Promise<ForgeApiResponse> => {
    const answer = (): ForgeApiResponse => {
      const { status, body: said } = this.answer(method, path, body ? JSON.parse(body) : {});
      return {
        status,
        body: JSON.stringify(said),
        requestId: null,
        rateLimit: null,
        retryAfterSeconds: null,
        link: null,
      };
    };
    if (method === "GET") {
      if (this.readsLeft-- <= 0) throw new Error("the connection dropped");
      return answer();
    }
    const stop = this.stop?.at === this.asked++ ? this.stop.when : undefined;
    if (stop === "before") throw new Error("the connection dropped");
    const said = answer();
    if (said.status < 300) this.landed.push(`${method} ${path}`);
    if (stop === "after") throw new Error("the connection dropped");
    return said;
  };

  answer(method: string, address: string, body: Record<string, unknown>): Answer {
    const url = new URL(address, "https://api.github.com");
    const path = url.pathname;
    const none = { status: 404, body: { message: "Not Found" } };
    if (path === "/user" && method === "GET") return { status: 200, body: this.author };
    if (path === "/user/repos" && method === "POST") {
      const fullName = `${this.author.login}/${body.name}`;
      if (this.repos.has(fullName.toLowerCase()))
        return {
          status: 422,
          body: {
            message: "Repository creation failed.",
            errors: [{ message: "name already exists on this account" }],
          },
        };
      this.make(fullName, this.author, { private: body.private === true });
      return { status: 201, body: this.view(fullName) };
    }
    if (path === "/search/issues")
      return {
        status: 200,
        body: { items: [{ number: RECORD, title: RECORD_TITLE, locked: true }] },
      };
    const byId = /^\/repositories\/(\d+)$/.exec(path)?.[1];
    if (byId) {
      const found = [...this.repos].find(([, repo]) => repo.id === Number(byId));
      return found ? { status: 200, body: this.view(found[0]) } : none;
    }
    const [, owner, name, rest = ""] = /^\/repos\/([^/]+)\/([^/]+)(\/.*)?$/.exec(path) ?? [];
    const fullName = `${owner}/${name}`;
    if (!this.repos.has(fullName.toLowerCase())) return none;
    if (rest === "" && method === "GET") return { status: 200, body: this.view(fullName) };
    if (rest === "/contents/CLA.md") {
      const text = this.files(fullName, "main")["CLA.md"] as string;
      return { status: 200, body: { content: Buffer.from(text).toString("base64") } };
    }
    if (rest === "/forks" && method === "POST") {
      const fork = `${this.author.login}/${name}`;
      if (!this.repos.has(fork.toLowerCase())) {
        this.make(fork, this.author, { fork: fullName });
        this.git(fork, "fetch", "--quiet", this.dir(fullName), "main:main");
      }
      return { status: 202, body: this.view(fork) };
    }
    if (rest === "/pulls" && method === "GET") {
      const [headOwner, branch] = (url.searchParams.get("head") ?? "").split(":");
      return {
        status: 200,
        body: this.pulls
          .filter((pull) => pull.owner === headOwner && this.branchOf(pull) === branch)
          .map((pull) => this.pullView(pull)),
      };
    }
    if (rest === "/pulls" && method === "POST") return this.openPull(body);
    const patched = /^\/pulls\/(\d+)$/.exec(rest)?.[1];
    if (patched && method === "PATCH") {
      Object.assign(this.pull(Number(patched)), body);
      return { status: 200, body: this.pullView(this.pull(Number(patched))) };
    }
    const issue = /^\/issues\/(\d+)\/comments$/.exec(rest)?.[1];
    if (issue && method === "GET")
      return { status: 200, body: this.comments.filter((said) => said.issue === Number(issue)) };
    if (issue && method === "POST") {
      const said = { issue: Number(issue), user: this.author, body: String(body.body) };
      this.comments.push(said);
      return { status: 201, body: said };
    }
    return none;
  }

  private readonly pullBranches = new Map<number, string>();

  private branchOf(pull: StandInPull): string {
    return this.pullBranches.get(pull.number) as string;
  }

  private openPull(body: Record<string, unknown>): Answer {
    const [owner = "", branch = ""] = String(body.head).split(":");
    const head = this.branches(`${owner}/infinitary-apps`).get(branch);
    const twin = this.pulls.some(
      (pull) => pull.state === "open" && pull.owner === owner && this.branchOf(pull) === branch,
    );
    if (!head || twin || body.base !== "registry")
      return { status: 422, body: { message: "Validation Failed" } };
    const number = 100 + this.pulls.length;
    const pull: StandInPull = {
      number,
      title: String(body.title),
      body: String(body.body),
      head,
      owner,
      state: "open",
      merged: false,
      createdAt: new Date(this.now()).toISOString(),
    };
    this.pulls.push(pull);
    this.pullBranches.set(number, branch);
    return { status: 201, body: this.pullView(pull) };
  }

  /** As GitHub shows it: an open pull request's head follows its branch. */
  private pullView(pull: StandInPull) {
    if (pull.state === "open")
      pull.head =
        this.branches(`${pull.owner}/infinitary-apps`).get(this.branchOf(pull)) ?? pull.head;
    return {
      number: pull.number,
      title: pull.title,
      html_url: `https://github.com/${REGISTRY}/pull/${pull.number}`,
      state: pull.state,
      merged_at: pull.merged ? pull.createdAt : null,
      created_at: pull.createdAt,
      head: { ref: this.branchOf(pull), sha: pull.head },
    };
  }

  private view(fullName: string) {
    const repo = this.repos.get(fullName.toLowerCase()) as Repo;
    return {
      id: repo.id,
      full_name: fullName,
      name: fullName.split("/")[1],
      owner: repo.owner,
      private: repo.private,
      default_branch: "main",
      fork: repo.fork !== undefined,
      ...(repo.fork ? { source: { full_name: repo.fork } } : {}),
    };
  }
}
