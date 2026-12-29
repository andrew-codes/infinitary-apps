import { randomUUID } from "node:crypto";
import { HOME } from "@shared/deviceNames";
import { invokeContract, type WorkInvokeChannel } from "@shared/ipc";
import { requestRepeatsSafely } from "@shared/work";
import { HomeLinkStoppedError, WorkRequestAbortedError } from "../devices/homeLink";
import { OutcomeUnknownError } from "../session/tools";
import { changeRecoveryCheck } from "../session/workRecovery";
import type { Held } from "./sessionHostHeld";
import type { SessionHostOptions } from "./sessionHostOptions";
import { messageOf, type SessionHostOutbox } from "./sessionHostOutbox";
import { stayOf } from "./sessionHostStay";
import type { TaskAsks } from "./toolCallbacks";
import { PLACED_REQUEST_WAIT_MS } from "./toolWait";

/**
 * How long a bare task command waits for the home's facts before it shows
 * its verbs alone: well inside the 60-second process bound and any shell's
 * cap, which would otherwise park the command and answer it busy.
 */
const TASK_COMMAND_FACTS_MS = 5_000;

/** What the requests lean on of `SessionHost`, which holds the tasks. */
type AsksHost = {
  readonly outbox: Pick<SessionHostOutbox, "flushed">;
  log(line: string): void;
};

/**
 * What a `SessionHost` asks its home for a task it holds: each request goes
 * after the events recorded before it, names the task's stay and ends at one
 * deadline. The crewmate's tools and commands here ask through `asks`.
 */
export class SessionHostAsks {
  constructor(
    private readonly options: Pick<SessionHostOptions, "ask">,
    private readonly host: AsksHost,
  ) {}

  /** One work request, after prior events reach the home, within its callback's deadline. */
  async call(
    held: Held,
    channel: WorkInvokeChannel,
    fields: object,
    signal?: AbortSignal,
  ): Promise<unknown> {
    if (!signal)
      return this.withDeadline(channel, (deadline) => this.call(held, channel, fields, deadline));
    signal.throwIfAborted();
    await this.host.outbox.flushed(held, signal);
    signal.throwIfAborted();
    try {
      return await this.options.ask(
        channel,
        [{ task: held.task, ...stayOf(held), ...fields }],
        signal,
      );
    } catch (error) {
      const finalRequest = !requestRepeatsSafely(channel);
      if (error instanceof HomeLinkStoppedError)
        throw new HomeLinkStoppedError(finalRequest && error.everSent);
      if (!(error instanceof WorkRequestAbortedError)) throw error;
      throw new WorkRequestAbortedError(finalRequest && error.everSent, error.cause);
    }
  }

  /** This task's requests of its home, which its tools and commands here ask through (`toolCallbacks`). */
  asks(held: Held): TaskAsks {
    return {
      task: held.task,
      call: (channel, fields, signal) => this.call(held, channel, fields, signal),
      // The home's stop order ends what waits here: every tool callback and
      // the files, integrations and secrets-list commands. A request no stop
      // may end, such as a refusal record, is asked through `call` alone.
      withDeadline: (channel, run, toolSignal) =>
        this.withDeadline(
          channel,
          run,
          toolSignal ? AbortSignal.any([toolSignal, held.waits.signal]) : held.waits.signal,
        ),
      log: (line) => this.host.log(line),
    };
  }

  /**
   * What a bare task command shows of its task, read from the home's record
   * (`task-command-facts.md`); with the home out of reach, the command shows
   * its command and verbs alone.
   */
  async taskCommandFacts(held: Held, command: string): Promise<Record<string, unknown>> {
    try {
      const answer = (await this.call(
        held,
        "inf:work:task-command-facts",
        { callId: randomUUID(), command },
        AbortSignal.timeout(TASK_COMMAND_FACTS_MS),
      )) as { facts: Record<string, unknown> };
      return answer.facts;
    } catch (error) {
      // i18n-exempt: a line in this computer's own log, read in English like its others
      this.host.log(`task command facts could not be read: ${messageOf(error)}`);
      return {};
    }
  }

  /**
   * One deadline spans all requests in a callback, including its asset transfers.
   * The tool's own cancellation, when it passed one, ends them too.
   */
  private async withDeadline<T>(
    channel: WorkInvokeChannel,
    run: (signal: AbortSignal) => Promise<T>,
    toolSignal?: AbortSignal,
  ): Promise<T> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), PLACED_REQUEST_WAIT_MS);
    const signal = toolSignal
      ? AbortSignal.any([controller.signal, toolSignal])
      : controller.signal;
    try {
      return await run(signal);
    } catch (error) {
      const stopped = error instanceof HomeLinkStoppedError;
      if (!signal.aborted && !stopped) throw error;
      const days = PLACED_REQUEST_WAIT_MS / (24 * 60 * 60 * 1000);
      const ended = stopped
        ? // i18n-exempt: the crewmate's tool answer, served only to a model
          `This computer stopped before ${HOME.the} answered`
        : controller.signal.aborted
          ? `The request waited ${days} days for ${HOME.the}`
          : `The conversation stopped waiting for ${HOME.the}`;
      const sent =
        (error instanceof WorkRequestAbortedError || error instanceof HomeLinkStoppedError) &&
        error.everSent;
      if (invokeContract[channel].effect === "read")
        throw new Error(
          sent
            ? `${ended}; the request was sent, but its answer did not arrive. You can ask for the read again.`
            : `${ended}; the request was not sent. It will not be sent when ${HOME.the} returns. You can ask again.`,
        );
      throw sent
        ? new OutcomeUnknownError(
            `${ended}; the change may already be done. ${changeRecoveryCheck(channel)}`,
          )
        : new Error(
            `${ended}; the change was not sent. It will not be sent when ${HOME.the} returns. You can ask again.`,
          );
    } finally {
      clearTimeout(timer);
    }
  }
}
