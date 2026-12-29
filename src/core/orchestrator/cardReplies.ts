import { randomUUID } from "node:crypto";
import { attachmentWords } from "@shared/attachments";
import { cardReplyText, replyWithSettings } from "@shared/cardAnswerLines";
import { type CardNote, noteTexts } from "@shared/cardNotes";
import {
  anythingElseOf,
  CARD_ANSWERS_MAX_BYTES,
  CARD_ANSWERS_TOO_LONG,
  CARD_REPLY_MAX_CHARS,
  type Card,
  type CardAnswer,
  type CardThread,
  cardAnswerer,
  cardAnswersBytes,
  cardAnswersSchema,
  cardTakesReplies,
  questionAnswers,
  type TurnImage,
} from "@shared/cards";
import { isFeedbackRequest } from "@shared/feedback";
import { isTurnReferencedFile, type TurnFile } from "@shared/pictureSets";
import { unknownOpenCardRefusal } from "@shared/refusalList";
import { keepFiles, keepImages } from "../attachments";
import { type MessageFile, withKeptFiles, withPastedFiles } from "../overflow";
import { TaskService } from "../tasks/taskService";
import { chromeValue, type NotePress, placedNotes } from "./cardSubmissionValue";
import type { CrewCore } from "./crewCore";
import { pictureSetRefusal, filesRefusal as taskFilesRefusal } from "./messageHandover";
import type { ProjectFilter } from "./projectFilter";
import { askedUnderCardLine } from "./threadWords";
import type { TypedWake } from "./wakes";

/**
 * The reply side of a card (docs/card-threads.md): a reply typed under a
 * card, a note's press and the refusals asked before either records anything.
 * `CardActions` keeps the entry points and delegates here.
 */
export class CardReplies {
  constructor(
    private readonly core: CrewCore,
    private readonly around: {
      captainFrom: () => { from?: string };
      browserHeldFor: (card: Card) => boolean;
    },
  ) {}

  /**
   * The captain's reply, typed under a card. A crewmate card's reply is a
   * captain steer to that crewmate - the same control-plane path a card
   * click takes, stamped `via: "thread"`. A Firstmate card's reply is a
   * captain turn about that card. It resolves nothing: the card's buttons
   * stay pinned and the decision is still his to make.
   *
   * Delivery is not awaited, exactly as a card click's round-trip is not:
   * the message is on the record the moment it is typed, and a delivery
   * failure is a feed line rather than a lost reply. Images ride where the
   * session can carry them.
   */
  replyToCard(
    cardId: string,
    rawText: string,
    images?: TurnImage[],
    submission?: unknown,
    givenAnswers?: CardAnswer[],
    files?: { text: string; name?: string }[],
    sentNotes?: CardNote[],
    /**
     * The note whose own button these words rode, which that press just
     * closed (`replyWithNotePress`); the first mate takes them when the press
     * closed its task.
     */
    pressed?: { card: Card; closesTask: boolean },
    /** The project filter the captain's window or phone sent with it; absent keeps the last one. */
    projectFilter?: ProjectFilter | null,
    attachedFiles?: readonly TurnFile[],
  ): CardThread {
    const id = cardId.trim();
    // An ended card keeps its reply field (INF-3071): the words reach its
    // author, or the first mate once its task has closed, as on an open card.
    const card = pressed?.card ?? this.core.cards.get(id) ?? this.core.cards.ended.get(id);
    if (!card) {
      if (this.core.cards.stored(id)) {
        throw new Error(`Card "${id}" is closed; its thread takes no more replies.`);
      }
      throw new Error(
        unknownOpenCardRefusal(
          id,
          this.core.cards.snapshot().map((entry) => entry.id),
        ),
      );
    }
    if (!cardTakesReplies(card)) {
      throw new Error(
        card.replies === false
          ? `Card "${id}" takes no reply.`
          : `Card "${id}" has no author to reply to.`,
      );
    }
    const typed = rawText.trim();
    const hasImages = Boolean(images?.length);
    const notes = sentNotes && placedNotes(this.core.cards.shown(id) ?? card, sentNotes);
    const answers = givenAnswers && questionAnswers(givenAnswers);
    const bare = !typed && !hasImages && !files?.length && !attachedFiles?.length;
    // Answers alone are a reply: the send key from a card's question sends them.
    if (bare && !notes?.length && !answers?.length) throw new Error("A reply needs some words.");
    if (typed.length > CARD_REPLY_MAX_CHARS) {
      throw new Error(`A reply is at most ${CARD_REPLY_MAX_CHARS} characters.`);
    }
    if (answers) {
      cardAnswersSchema.parse(answers);
      if (cardAnswersBytes(answers) > CARD_ANSWERS_MAX_BYTES) {
        throw new Error(CARD_ANSWERS_TOO_LONG);
      }
    }
    const feedback = isFeedbackRequest(typed);
    const toFirstmate = this.replyToFirstmate(card, typed, pressed?.closesTask === true);
    // Files a task's computer cannot take refuse the reply before its thread records it.
    const keptTurnFiles = (attachedFiles ?? []).filter((file) => !isTurnReferencedFile(file));
    const cannotCross = this.filesRefusal(
      card,
      typed,
      [...(files ?? []), ...keptTurnFiles],
      pressed?.closesTask === true,
    );
    if (cannotCross) throw cannotCross;
    const messageFiles: MessageFile[] = [];
    const textAttached = withPastedFiles(
      "",
      files,
      messageFiles,
      toFirstmate ? "firstmate" : "crewmate",
    );
    const keptBinary = attachedFiles?.length
      ? keepFiles(randomUUID(), attachedFiles, this.core.options.captainPlaces?.sourceComputer?.())
      : [];
    if (keptBinary.length) messageFiles.push(...keptBinary);
    const attached = toFirstmate
      ? withKeptFiles(textAttached, keptBinary, "firstmate")
      : textAttached;
    const text = [
      typed,
      toFirstmate ? attached : withKeptFiles(textAttached, keptBinary, "crewmate"),
    ]
      .filter(Boolean)
      .join("\n\n");
    const context = cardReplyText(text, notes, answers);
    // The thread names what rode along: a picture is a line, never markup.
    // The row keeps the text as the author read it; the thread reads the
    // settings back apart from his words (`CardStore.messages`, FI3-617).
    const shown = hasImages
      ? `${replyWithSettings(text, answers)}${text ? "\n" : ""}[attached ${attachmentWords(
          (images ?? []).map((image) => ({ name: image.name || image.mimeType.slice(6) })),
        )}]`
      : replyWithSettings(text, answers);
    this.refusePictureSet(toFirstmate ? undefined : card.taskId, images?.length ?? 0);
    // An accepted reply owns copies of its pictures before the thread, the
    // lane or the first mate's message records it: one copy per send, which
    // the thread line and whatever delivers it both name.
    const kept = hasImages ? keepImages(randomUUID(), images ?? []) : undefined;
    const asked = this.core.cards.addMessage(
      id,
      "captain",
      shown || (notes?.length ? "" : "sent a picture"),
      submission,
      answers,
      undefined,
      false,
      {
        notes,
        captainText: typed,
        ...(kept ? { attachments: kept } : {}),
        ...(messageFiles.length ? { files: messageFiles } : {}),
        ...(feedback ? { owesNoAnswer: true as const } : {}),
      },
    );
    if (toFirstmate) {
      // The message keeps the line it was typed as (INF-6115 piece 3), and
      // its receipt the captain's own words whenever the text the first mate
      // reads carries notes or a cut file's preview.
      const pasted = messageFiles.length ? messageFiles : undefined;
      const receipt =
        notes?.length || pasted
          ? [typed, ...noteTexts(notes ?? [])].filter(Boolean).join("\n")
          : undefined;
      const place = this.core.options.captainPlaces?.place();
      this.core
        .hooks()
        .converseAboutCard?.(
          id,
          context,
          hasImages ? images : undefined,
          pasted,
          receipt,
          asked.id,
          projectFilter,
          kept,
          ...(place ? [place] : []),
        );
      return this.core.cards.thread(id);
    }
    const taskId = card.taskId;
    if (taskId) {
      // The card stays shown with its thread while its author answers;
      // this one line is the send's record in the feed (the captain's Q2 A).
      const crewmate = this.core.tasks.get(taskId)?.crewmate ?? "the crewmate";
      this.core.options.broadcastEvent({
        type: "firstmate_note",
        text: askedUnderCardLine(crewmate, card.title),
      });
      const reply = (given?: string): TypedWake => ({
        facts: {
          kind: "thread-reply",
          card: {
            id: card.id,
            title: card.title,
            messageId: asked.id,
            ...(card.lifecycleId ? { lifecycle: card.lifecycleId } : {}),
          },
          words: typed,
          answers,
          notes,
          ...this.around.captainFrom(),
          ...(this.around.browserHeldFor(card) ? { browserHeld: true as const } : {}),
          ...(card.author === "host" ? { appCard: true as const } : {}),
          ...(this.core.cards.get(id) ? {} : { ended: true as const }),
          // A reply's files reach its crewmate apart from the captain's words.
          ...(given ? { files: given } : {}),
        },
      });
      const failed = (message: string) => this.replyNotDelivered(taskId, card.title, message);
      void this.core.steer
        .steerReplyWithFiles(
          taskId,
          reply,
          attached,
          messageFiles,
          {
            via: "thread",
            cardId: id,
            images: hasImages ? images : undefined,
            attachments: kept,
            // The Crewmate tab draws each file as a row beside their words, never its preview.
            ...(messageFiles.length ? { files: messageFiles } : {}),
          },
          failed,
        )
        .catch((caught: unknown) =>
          failed(caught instanceof Error ? caught.message : String(caught)),
        );
    }
    return this.core.cards.thread(id);
  }

  /** The feed's one line for a reply under the card titled `title` that did not reach its crewmate whole. */
  replyNotDelivered(taskId: string, title: string, why: string): void {
    this.core.options.broadcastEvent({
      type: "firstmate_note",
      text: `Could not deliver the reply on "${title}": ${why}`,
      taskId,
    });
  }

  /**
   * Whether a reply under `card` goes to the first mate rather than its author:
   * a /feedback reply is a feedback request about the card (docs/feedback.md),
   * a host card the first mate answers names it (`Card.answeredBy`), and a
   * card whose task closed, or a press that closes it, has no crewmate left.
   */
  replyToFirstmate(card: Card, typed: string, closesTask: boolean): boolean {
    const task = card.taskId ? this.core.options.tasks.get(card.taskId) : undefined;
    return (
      isFeedbackRequest(typed) ||
      closesTask ||
      cardAnswerer(card) === "firstmate" ||
      (task !== undefined && TaskService.isClosed(task))
    );
  }

  /**
   * Refuses a send whose pictures the computer of `taskId`, the crewmate they reach,
   * cannot take past those that ride, before the send is recorded or its offer
   * resolved, so the field and the offer stay as they were (`docs/task-capture.md`,
   * "Pictures stay with the task"). Pictures that reach only the first mate, or a
   * closed task, are never refused here.
   */
  refusePictureSet(taskId: string | undefined, count: number): void {
    const task = taskId ? this.core.options.tasks.get(taskId) : undefined;
    if (!task || TaskService.isClosed(task)) return;
    const refused = pictureSetRefusal(this.core, task.id, count);
    if (refused) throw new Error(refused);
  }

  /** The same refusal for a note's press, whose words go as a reply unless Done closes its task. */
  refuseNotePictures(card: Card, press: NotePress | undefined): void {
    if (!press || this.replyToFirstmate(card, press.words, this.core.cards.doneClosesTask(card)))
      return;
    this.refusePictureSet(card.taskId, press.carried?.images?.length ?? 0);
  }

  /**
   * The words left in a note's field when the captain presses its own button
   * (Done or Got it) go to its author as their reply once the press has
   * closed the note, as they ride any other button (INF-924): the first mate
   * takes them when Done closed the note's task. They are read off the
   * press's value as the `anything_else` answer, before the press, so a value
   * that does not parse refuses the press rather than drop them.
   */
  notePress(value: unknown): NotePress | undefined {
    const { answers, carried } = chromeValue(value);
    const words = anythingElseOf(answers);
    return words !== undefined || carried ? { words: words ?? "", carried } : undefined;
  }

  /** An ended card's Close: what its field held goes as the reply it already sends. */
  replyWithEndedClose(cardId: string, press: NotePress): void {
    const { words, carried } = press;
    this.replyToCard(
      cardId,
      words,
      carried?.images,
      undefined,
      undefined,
      carried?.files,
      carried?.notes,
      undefined,
      undefined,
      carried?.attachedFiles,
    );
  }

  /**
   * Why text files given with a reply on this card cannot reach its task's computer, asked before
   * anything is recorded, a note's press included, which would otherwise close the note first.
   */
  filesRefusal(
    card: Card,
    words: string,
    files: readonly unknown[] | undefined,
    closesTask: boolean,
  ): Error | undefined {
    if (!files?.length || !card.taskId) return undefined;
    if (this.replyToFirstmate(card, words.trim(), closesTask)) return undefined;
    return taskFilesRefusal(this.core, card.taskId);
  }

  /** Why what a note's press carries cannot follow it, asked before the press closes the note. */
  notePressRefusal(card: Card, press: NotePress): Error | undefined {
    const keptTurnFiles = (press.carried?.attachedFiles ?? []).filter(
      (file) => !isTurnReferencedFile(file),
    );
    return this.filesRefusal(
      card,
      press.words,
      [...(press.carried?.files ?? []), ...keptTurnFiles],
      this.core.cards.doneClosesTask(card),
    );
  }

  /** What a note's press carried, sent after that press closed the note. */
  replyWithNotePress(card: Card, press: NotePress, closesTask: boolean): void {
    const { words, carried } = press;
    this.replyToCard(
      card.id,
      words,
      carried?.images,
      undefined,
      undefined,
      carried?.files,
      carried?.notes,
      { card, closesTask },
      undefined,
      carried?.attachedFiles,
    );
  }
}
