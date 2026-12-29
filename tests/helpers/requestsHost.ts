import type { HostedPresentationDestination } from "@shared/presentationDestination";
import {
  type ForgeChange,
  ForgeError,
  type ForgePull,
  ForgeWriteError,
  type WhichChange,
} from "../../src/core/forge";
import { FakeForge } from "./prCiHarness";

/** One pull request as the host holds it. */
export type HeldRequest = ForgeChange & {
  number: number;
  base: string;
  title: string;
  body: string;
  state: "open" | "closed";
  merged: boolean;
};

/**
 * A host that holds every pull request of a project, as GitHub and the others do: one open at a
 * time for each head and base pair, each with a description of its own, the newest listed first.
 * `FakeForge` holds a single change; this one is for work that opens several from one branch.
 */
export class RequestsHost extends FakeForge {
  readonly requests: HeldRequest[] = [];
  /** The pushed branch's version, the same for every request from it. */
  head: string;
  readonly attachments;

  constructor(head: string, destination: HostedPresentationDestination) {
    super();
    this.change = null;
    this.head = head;
    this.attachments = {
      destination: async () => destination,
      upload: async (): Promise<never> => {
        throw new Error("No upload expected");
      },
      download: async (): Promise<never> => {
        throw new Error("No download expected");
      },
    };
  }

  /** A request as a person or another tool leaves it on the host. */
  hold(
    fields: Pick<HeldRequest, "number" | "branch" | "base"> & Partial<HeldRequest>,
  ): HeldRequest {
    const request: HeldRequest = {
      url: `https://github.com/x/y/pull/${fields.number}`,
      headSha: this.head,
      title: "fix: ship it",
      body: "",
      state: "open",
      merged: false,
      ...fields,
    };
    this.requests.push(request);
    return request;
  }

  held(number: number): HeldRequest {
    const request = this.requests.find((item) => item.number === number);
    if (!request) throw new ForgeError("refused", `No pull request #${number}`);
    return request;
  }

  private shown({ state: _state, merged: _merged, ...change }: HeldRequest): ForgeChange {
    return { ...change, headSha: this.head };
  }

  private openFrom(branch: string): HeldRequest[] {
    return this.requests
      .filter((item) => item.branch === branch && item.state === "open")
      .sort((a, b) => b.number - a.number);
  }

  async branchHead(): Promise<string> {
    return this.head;
  }

  override async changeFor(branch: string, which?: WhichChange): Promise<ForgeChange | null> {
    const asked = !which ? "" : "base" in which ? ` onto ${which.base}` : ` #${which.number}`;
    this.calls.push(`changeFor ${branch}${asked}`);
    const open = this.openFrom(branch);
    const found =
      which && "base" in which
        ? open.find((item) => item.base === which.base)
        : (open.find((item) => which && item.number === which.number) ?? open[0]);
    return found ? this.shown(found) : null;
  }

  override async openChange(input: {
    branch: string;
    title: string;
    body: string;
    draft?: boolean;
    base?: string;
  }): Promise<ForgeChange> {
    const base = input.base ?? (await this.defaultBranch());
    this.calls.push(`openChange ${input.branch} onto ${base}`);
    if (this.openFrom(input.branch).some((item) => item.base === base))
      throw new ForgeError("refused", `A pull request already exists for x:${input.branch}.`);
    const number = Math.max(23, ...this.requests.map((item) => item.number)) + 1;
    return this.shown(
      this.hold({ number, branch: input.branch, base, title: input.title, body: input.body }),
    );
  }

  override async updateChangeBody(
    change: ForgeChange,
    body: string,
    title?: string,
  ): Promise<void> {
    this.calls.push(`updateChangeBody ${this.label(change)}`);
    const request = this.held(change.number ?? 0);
    if (request.state !== "open" || request.body !== change.body || this.head !== change.headSha)
      throw new ForgeWriteError("failed", "refused", "The pull request changed after it was read.");
    request.body = body;
    if (title !== undefined) request.title = title;
  }

  async pull(number: number): Promise<ForgePull> {
    const { state, merged, base, branch, title, url } = this.held(number);
    return {
      number,
      state,
      merged,
      base,
      branch,
      title,
      ...(url ? { url } : {}),
      headSha: this.head,
      readiness: "clean",
    };
  }

  override async close(change: ForgeChange): Promise<void> {
    this.calls.push(`close ${this.label(change)}`);
    this.held(change.number ?? 0).state = "closed";
  }

  /** A person merges or closes a request where the project lives. */
  settle(number: number, merged: boolean): void {
    Object.assign(this.held(number), { state: "closed", merged });
  }
}
