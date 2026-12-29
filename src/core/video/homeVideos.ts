import { GROK_PROVIDER_ID } from "@shared/providers";
import {
  type VideoAccount,
  type VideoGenerationChoice,
  type VideoGenerationView,
  videoAccountServes,
  videoAllowed,
  videoModelOf,
} from "@shared/videoGeneration";
import type { AccountNow } from "../computers/computers";
import { PlanRefusals } from "../image/imageService";
import { LOCAL_MACHINE_ID, type SessionBinding } from "../session/session";
import type { ToolOutput } from "../session/tools";
import {
  type GenerateVideoInput,
  generateVideo,
  type VideoCaller,
  type VideoServiceOptions,
  type VideoSpent,
} from "./videoService";

/**
 * The home's video generation (docs/video-generation.md): the switch and
 * the model are the home's, a crewmate here makes clips on this home's Grok
 * subscriptions, and a crewmate on a computer that runs work makes them
 * there (`besideVideos`), asking the home only those two.
 */

export type HomeVideosOptions = Pick<
  VideoServiceOptions,
  "requests" | "probe" | "grokUrl" | "meterUrl" | "fetch" | "sleep"
> & {
  choice(): VideoGenerationChoice;
  /** A computer's sign-ins as it last said them, null while it has said nothing (`SignInsNow`). */
  signIns(machineId: string): { accounts: readonly GrokSignIn[] } | null;
  /** Whether an account on a computer may serve the task's project (Use on, `AccountSelector.allows`). */
  allows(machineId: string, accountId: string, taskId: string): boolean;
  /** The device ids of the computers that run work. */
  workComputers(): readonly string[];
  bindAccount(accountId: string, providerId: string): Promise<SessionBinding>;
  recordUsage(spent: VideoSpent): void;
};

type GrokSignIn = Pick<AccountNow, "id" | "providerId" | "enabled" | "kind">;

/** The Grok subscription sign-ins among a computer's accounts; an API key bills each clip in dollars. */
export function videoAccountsOf(accounts: readonly GrokSignIn[]): VideoAccount[] {
  return accounts
    .filter(
      (account) => account.providerId === GROK_PROVIDER_ID && account.kind === "subscription_oauth",
    )
    .map(({ id, enabled }) => ({ id, enabled }));
}

export class HomeVideos {
  /** This home's accounts a request met xAI's refusal for the plan on. */
  private readonly refusals = new PlanRefusals();

  constructor(private readonly options: HomeVideosOptions) {}

  private accountsOn(machineId: string): VideoAccount[] {
    // Only this home's own requests mark an account, so another computer's
    // carry no refusal here; that computer keeps its own.
    return this.refusals.apply(videoAccountsOf(this.options.signIns(machineId)?.accounts ?? []));
  }

  /** The same accounts as the task's videos may use them, each its Use on leaves out marked. */
  private accountsFor(machineId: string, taskId: string): VideoAccount[] {
    return this.accountsOn(machineId).map((account) =>
      this.options.allows(machineId, account.id, taskId) ? account : { ...account, leftOut: true },
    );
  }

  /** Whether the task's crewmate session opening now on a computer is served `generate_video`. */
  served(machineId: string, taskId: string): boolean {
    const choice = this.options.choice();
    return this.accountsFor(machineId, taskId).some((account) =>
      videoAccountServes(choice, account),
    );
  }

  view(): VideoGenerationView {
    const choice = this.options.choice();
    return {
      shown: [LOCAL_MACHINE_ID, ...this.options.workComputers()].some((machineId) =>
        this.accountsOn(machineId).some((account) => videoAccountServes({}, account)),
      ),
      allowed: videoAllowed(choice),
      model: videoModelOf(choice),
    };
  }

  /** A clip for a crewmate here, on this home's Grok subscriptions. */
  generate(
    caller: VideoCaller,
    input: GenerateVideoInput,
    signal?: AbortSignal,
  ): Promise<ToolOutput & { isError?: true }> {
    return generateVideo(
      {
        ...this.options,
        accounts: () => this.accountsFor(LOCAL_MACHINE_ID, caller.taskId),
        bind: (accountId) => this.options.bindAccount(accountId, GROK_PROVIDER_ID),
        onPlanRefused: (account) => this.refusals.mark(account),
      },
      caller,
      input,
      signal,
    );
  }

  /** What a computer that runs work is answered (`inf:work:video-choice`), nothing left to a default. */
  answer(): Required<VideoGenerationChoice> {
    const choice = this.options.choice();
    return { grok: videoAllowed(choice), model: videoModelOf(choice) };
  }

  /** A clip a computer that runs work made, booked here on the account it ran on there. */
  book(spent: VideoSpent): void {
    this.options.recordUsage(spent);
  }
}
