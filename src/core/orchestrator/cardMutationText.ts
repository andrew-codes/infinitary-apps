import type { CardMessage, CardMutation } from "@shared/cards";
import type { OwnCardWrite } from "./cardEmit";

/**
 * The tool text of one shared-card write (docs/card-threads.md, "Shared
 * cards"), read from the typed result the host saved, so the words never
 * claim more than the write did: a refusal says nothing changed, a held
 * write says when the captain sees it, and no receipt says it was read.
 */
export function cardMutationText(mutation: CardMutation): string {
  const card = mutation.title ? `"${mutation.title}" (${mutation.cardId})` : mutation.cardId;
  const reference = [
    mutation.revision
      ? `Its current revision is ${mutation.revision}${mutation.lifecycleId ? ` in lifecycle ${mutation.lifecycleId}` : ""}.`
      : "",
    mutation.generation !== undefined
      ? `Its required action is at generation ${mutation.generation}.`
      : "",
  ]
    .filter(Boolean)
    .join(" ");
  const tail = (parts: string[]) => parts.filter(Boolean).join(" ");
  const repeated = mutation.repeated
    ? "This operation identity already ran; this is its earlier result."
    : "";
  switch (mutation.effect) {
    case "refused":
      return tail([
        `Nothing changed on card ${card}: ${mutation.refusal ?? "refused."}`,
        reference,
      ]);
    case "unchanged":
      return tail([repeated, `Card ${card} is unchanged: it already says that.`, reference]);
    case "created":
      return tail([repeated, `Card shown: ${card}.`, reference]);
    case "revised":
      return tail([
        repeated,
        `Revised card ${card} as ${mutation.contributor.label}.`,
        reference,
        mutation.unchanged?.length ? `Kept as they were: ${mutation.unchanged.join(", ")}.` : "",
        lineWords(mutation),
        mutation.display === "held"
          ? "The captain sees the new version when your turn ends."
          : "The captain can see it now.",
      ]);
    case "reply-only":
      return tail([
        repeated,
        `Wrote on the thread of card ${card} as ${mutation.contributor.label}.`,
        lineWords(mutation) + heldLineWords(mutation),
        mutation.unchanged?.length
          ? `The card itself is unchanged (${mutation.unchanged.join(", ")}).`
          : "",
        leftOutWords(mutation.leftOut ?? []),
      ]);
  }
}

/**
 * Who wrote a thread line, as the crewmate or first mate reading a receipt
 * or refusal about it is told: its contributor's label, or, for a line its
 * card's own answerer wrote, which carries none, the first mate or the
 * card's author.
 */
export function lineWriterWords(line: CardMessage): string {
  // i18n-exempt: served only to the agent reading the receipt or refusal
  return (
    line.contributor?.label ?? (line.who === "firstmate" ? "your first mate" : "the card's author")
  );
}

export function heldLineWords(mutation: CardMutation): string {
  // i18n-exempt: a receipt served only to the agent that wrote the line
  return mutation.display === "held"
    ? " The captain cannot see your line until the card shows on their stack."
    : "";
}

/**
 * What the first mate's thread line on its own card did (INF-5202), so it
 * never writes the same answer twice: empty when the write added no line.
 */
export function ownCardLineWords(write: OwnCardWrite): string {
  return write.line ? lineWords(write.line, write.stillOpen) : "";
}

/**
 * Whether a write added a thread line alone that ends no question: on someone
 * else's card, a comment (INF-8644), or a clarification once that card closed.
 */
export function isCommentLine(mutation: CardMutation): boolean {
  return (
    mutation.effect === "reply-only" &&
    mutation.replyId !== undefined &&
    mutation.answered === undefined &&
    mutation.alreadyAnswered === undefined
  );
}

// i18n-exempt: a receipt served only to the agent that wrote the line
const ANSWERING_DID_NOTHING =
  "Your answering true did nothing: a line on someone else's card marks no answer.";

/**
 * What a line on someone else's card was sent with and left out
 * (`CardMutation.leftOut`), so its writer never takes the card for changed
 * or the captain's question for answered.
 */
function leftOutWords(leftOut: readonly string[]): string {
  const parts = leftOut.filter((part) => part !== "answering");
  // i18n-exempt: a receipt served only to the agent that wrote the line
  return [
    parts.length
      ? `Without expected_revision a write on someone else's card adds only its line, so the ${parts.join(", ")} you sent were left out; to change the card, read it and send it again naming expected_revision, the revision you read.`
      : "",
    leftOut.includes("answering")
      ? `${ANSWERING_DID_NOTHING} Name answers_message when your line answers the captain's message in this thread.`
      : "",
  ]
    .filter(Boolean)
    .join(" ");
}

/**
 * What answering true did on the first mate's comment line on someone else's
 * card, and the messages typed to it in the main message box that the line
 * leaves open, each with no answering card up and no work running. Told only
 * "a comment; it ends no question", a first mate took such a line for its
 * answer, and the message got its retry (INF-16917). `markSaid` leaves out
 * what the host's own receipt already says (`leftOutWords`).
 */
export function answeringOnCommentWords(
  open: readonly { id: string; excerpt: string }[],
  markSaid = false,
): string {
  const mark = markSaid ? "" : ANSWERING_DID_NOTHING;
  const left = open.map(
    (ask) =>
      // i18n-exempt: a receipt served only to the first mate
      ` Your line does not answer the captain's message ${ask.id} ("${ask.excerpt}"), typed to you in the main message box, which is still open: send your own card with answering true to answer it.`,
  );
  return `${mark}${left.join("")}`.trim();
}

/** What the thread line a write added does to the captain's questions. */
function lineWords(
  mutation: Pick<
    CardMutation,
    "replyId" | "answered" | "alreadyAnswered" | "clarification" | "responseId"
  >,
  stillOpen?: number,
): string {
  if (mutation.replyId === undefined) return "";
  const line = `Your line is message ${mutation.replyId}`;
  const response = mutation.responseId
    ? ` It carries response ${mutation.responseId}; the first mate hears it once.`
    : "";
  if (mutation.clarification) {
    return `${line}, a dated clarification on the closed card; it reopens nothing and changes no choice.${response}`;
  }
  if (mutation.answered !== undefined) {
    return `${line}; it answers the captain's message ${mutation.answered} and ends that question.${response}`;
  }
  if (mutation.alreadyAnswered) {
    return `${line}, added as a comment: ${mutation.alreadyAnswered.by} had already answered the captain's message ${mutation.alreadyAnswered.messageId} ("${mutation.alreadyAnswered.text}").${response}`;
  }
  if (stillOpen !== undefined) {
    return `${line}, a comment: it named no message in answers_message, so the captain's message ${stillOpen} is still open.${response}`;
  }
  return `${line}, a comment; it ends no question.${response}`;
}
