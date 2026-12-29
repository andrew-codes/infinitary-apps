import { type SaidPart, said, saidLine } from "./i18n/said";
import type { PrivacyWait } from "./load";
import { isMacosQuestion, MACOS_QUESTIONS } from "./macosQuestions";

/** A question's program and permission, as a reading or a prompt names them. */
export type AskedQuestion = Pick<PrivacyWait, "question" | "program">;

function programOf({ program }: { program: string }): string | SaidPart {
  return program || { m: "feedMacosSomeProgram" };
}

function placeOf(question: string): SaidPart | undefined {
  return isMacosQuestion(question) ? { m: MACOS_QUESTIONS[question].place } : undefined;
}

/** A task's waiting line, which stands as its Now. */
export function macosAsksLine(computer: string, asked: AskedQuestion) {
  const place = placeOf(asked.question);
  const program = programOf(asked);
  return saidLine(
    place
      ? said("feedMacosAsks", { computer, place, program })
      : said("feedMacosAsksAny", { computer, program }),
  );
}

/** A task's closing line; a wait the reading names no more, or ended in a way this build cannot name, is unheard. */
export function macosAnswerLine(computer: string, wait: PrivacyWait | undefined) {
  const program = wait ? programOf(wait) : "";
  switch (wait?.state) {
    case "allowed":
      return saidLine(said("feedMacosAllowed", { computer, program }));
    case "refused":
      return saidLine(said("feedMacosRefused", { computer, program }));
    case "other":
      return saidLine(said("feedMacosAnswered", { computer, program }));
    case "stopped":
      return saidLine(said("feedMacosEnded", { computer, program }));
    case "ended": {
      const place = placeOf(wait.question);
      return saidLine(
        place
          ? said("feedMacosUnanswered", { computer, place, program })
          : said("feedMacosUnansweredAny", { computer, program }),
      );
    }
    default:
      return saidLine(said("feedMacosUnheard"));
  }
}

/** The window's words for a question that stands, on its task and in Settings, Devices. */
export function macosQuestionSaid(computer: string, asked: AskedQuestion) {
  const place = placeOf(asked.question);
  const program = programOf(asked);
  return place
    ? said("accountsMacAsks", { computer, place, program })
    : said("accountsMacAsksAny", { computer, program });
}
