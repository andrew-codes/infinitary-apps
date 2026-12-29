import type { ServedSequences } from "../personal/sequencesSkill";
import type { SessionEvent, WritingModel } from "../session/session";
import type { buildFirstmateTools } from "./firstmateTools";

/** What the first mate's seat borrows from the agent, which runs its turns. */
export type FirstmateSeatHost = {
  now(): number;
  /** A turn is running: a change waits for its idle boundary. */
  running(): boolean;
  /** The typed tools its commands run, their answers unpaged (`seatServing`). */
  tools(
    writingModel: () => WritingModel | undefined,
    /** The captain stopped the turn of the session these tools go to: it runs nothing more. */
    over: () => boolean,
  ): ReturnType<typeof buildFirstmateTools>;
  sequences(): ServedSequences;
  /** The app command the running turn waits on, for the line its time limit cuts it with. */
  waitingOn(): string | undefined;
  /** What the conversation read is no longer vouched for: the next input is complete. */
  contextChanged(): void;
  /**
   * A session opened on this conversation (`seatIdentity`): the same
   * conversation keeps what it read, and another one reads it all again.
   */
  sessionOpened(conversation: string): void;
  /**
   * The conversation goes on in a cut copy, `conversation`: the next input is
   * complete. Settles once what that input reads ahead is read.
   */
  conversationCut(conversation: string): Promise<void>;
  /** The conversation is whole again, under `conversation`; what was read stays read. */
  conversationWhole(conversation: string): void;
  onSessionEvent(event: SessionEvent): void;
  /** The attached session is let go: none of its events arrive any more. */
  sessionReleased(): void;
  /** One delivery attempt of the first mate's inbox lane. */
  drain(): Promise<void>;
};
