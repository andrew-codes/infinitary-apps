import { encode } from "@toon-format/toon";
import { AxiError } from "axi-sdk-js";
import type { ChannelReply } from "./protocol";

type Answer = {
  data?: Record<string, unknown>;
  text?: string;
  refused?: "refused" | "invalid";
};

/** The command a reply is for: its name, and which of its commands reads a kept answer, as `command` names it and as the shell runs it. */
export type ReplyTool = { name: string; reader: string; runs?: string };

function refusal(answer: Answer, lead = ""): never {
  throw new AxiError(
    `${lead}${answer.text ?? "Refused."}`,
    answer.refused === "invalid" ? "VALIDATION_ERROR" : "REFUSED",
  );
}

function answerOutput(answer: Answer, help: string[]): string {
  const body = answer.data ? encode(answer.data) : (answer.text ?? "");
  return `${body}\n${encode({ help })}\n`;
}

/**
 * What one command prints for the app's reply: the answer, or how one kept
 * past the shell's limit stands (docs/axi-commands.md, "A shell's limit").
 * A kept answer is always said to be another run's, even for the same
 * command: a second draft that read the first one's answer never ran.
 */
export function renderReply(
  { name, reader, runs = name }: ReplyTool,
  command: string,
  reply: ChannelReply<Answer>,
  help: string[],
): string {
  // i18n-exempt: a task's commands answer in English
  switch (reply.kind) {
    case "answer":
      if (reply.answer.refused) refusal(reply.answer);
      return answerOutput(reply.answer, help);
    case "running":
      return `${encode({
        running: command,
        note: `The ${command} is still running past this shell's time limit; its answer is kept for your next \`${name}\` command.`,
        help: [
          `Run \`${runs}\` to read its answer once it finishes`,
          ...(command === reader
            ? []
            : [`Never run ${command} again for it: that would do it twice`]),
        ],
      })}\n`;
    case "earlier": {
      // i18n-exempt: a task's commands answer in English
      const lead = `Your earlier ${reply.command} finished, so this command was not run; run it again if you still need it`;
      if (reply.answer.refused) refusal(reply.answer, `${lead}: `);
      return `${encode({ earlier: lead })}\n${answerOutput(reply.answer, help)}`;
    }
    case "busy":
      throw new AxiError(
        `Your earlier ${reply.command} is still running, so this command was not run`,
        "BUSY",
        [`Run \`${runs}\` to read the earlier answer once it finishes, then run this again`],
      );
  }
}
